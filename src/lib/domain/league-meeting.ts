import { isFinished } from "./lifecycle-state";
import { matchIsOver, resolveMatch, type MatchResolution } from "./match";
import { playNassau } from "./nassau";
import type { HoleResult } from "./types";

/**
 * A WEEK OF AN INTERCLUB LEAGUE: twelve club teams, six four-balls each.
 *
 * The shape this exists for, described by a club running it on 2026-09-17:
 * twelve teams with a roster of ten or more, each nominating SIX PAIRS a week
 * — different pairs week to week — every pair playing a four-ball against an
 * opposing pair, shotgun across eighteen holes, round robin so every team
 * plays every other once, then a play-off.
 *
 * NONE OF THE GOLF HERE IS NEW. A pairing is an ordinary four-ball match:
 * `aggregateTeamCard` already takes each side's better ball per hole,
 * `teamMatchHoles` already decides who won each hole from those, and
 * `resolveMatch` already turns that into "2 up" and knows a closeout ends a
 * match. What was missing is only the layer ABOVE: six of those results
 * belonging to one meeting between two club teams, and a rule turning them
 * into league points.
 *
 * THE MEETING IS DERIVED, NOT STORED. `Team.clubGroupId` says which club — a
 * flight — a pair plays for, so the matches in one round whose two sides play
 * for the same two clubs ARE the meeting. (`parentA`/`parentB` below are those
 * club ids; this file is pure and does not care what kind of row they name.) That is why a six-match tie needs no model of its
 * own, and why nothing about the existing formats changes.
 *
 * Pure: it takes resolved matches and returns numbers. No Prisma, no clock —
 * every combination below can be swept without a database, which is what
 * `matrix.test.ts` asks of anything that scores.
 */

/**
 * How a league turns four-ball results into points.
 *
 * These are the systems club software offers, not an invention. A league picks
 * one; the engine does not care which, and the same six results score
 * differently under each — which is the whole reason it is a setting rather
 * than a constant.
 */
export const LEAGUE_POINTS_SYSTEMS = [
  "match",
  "holes-and-match",
  "holes",
  "nassau",
] as const;

export type LeaguePointsSystem = (typeof LEAGUE_POINTS_SYSTEMS)[number];

/**
 * Whether a stored value names a system this app knows.
 *
 * `Event.leaguePoints` is free text and defaults to empty, so a reader has to
 * ask rather than cast — the same shape `isBracketMode` and `isAttendanceMode`
 * use, and for the same reason: a column holds whatever was written to it.
 */
export function isLeaguePointsSystem(v: unknown): v is LeaguePointsSystem {
  return (LEAGUE_POINTS_SYSTEMS as readonly string[]).includes(v as string);
}

export const LEAGUE_POINTS_LABEL: Record<LeaguePointsSystem, string> = {
  match: "Match play — 1 point a win, ½ a half",
  "holes-and-match": "Holes won, plus a bonus for the match",
  holes: "Holes won only",
  nassau: "Nassau — front nine, back nine, overall",
};

export const LEAGUE_POINTS_HELP: Record<LeaguePointsSystem, string> = {
  match:
    "The simplest. Each four-ball is worth one point, shared when it is halved, so a six-pair meeting puts six points up.",
  "holes-and-match":
    "The common Thursday-league system. A point for every hole a side wins, up to the hole the match was won on, and a further bonus to whoever wins the match — so a thrashing is worth more than a one-hole win. Holes played on afterwards count for nobody.",
  holes:
    "Holes won and nothing else. Every hole counts equally, up to the hole the match was won on: closing a match out early costs a side the holes it never played, and holes played on afterwards count for nobody.",
  nassau:
    "Three points a pairing: the front nine, the back nine, and the match overall. Each is its own match, and halves split each one. Each scores once it is decided or all its holes are played. If the match is won before the 18th, play on: the remaining holes still count for the back nine. If the players walk in instead, a back nine still undecided is halved when the round is closed. A nine-hole week is one point — there is only the nine.",
};

/** What the bonus is worth when the system has one. A club may change it. */
export const DEFAULT_MATCH_BONUS = 2;

export interface PairingResult {
  /** The club team each side plays for. */
  parentA: string;
  parentB: string;
  /** Per-hole winner, as `teamMatchHoles` returns it. */
  holes: HoleResult[];
}

export interface MeetingPoints {
  /** Club team id. */
  teamId: string;
  points: number;
}

/**
 * Halves are worth half to each side, which is why league tables are full of
 * numbers like 187.50 rather than whole points.
 */
function split(aWon: number, bWon: number, halved: number, stake: number): [number, number] {
  return [aWon * stake + (halved * stake) / 2, bWon * stake + (halved * stake) / 2];
}

/** Which holes of a four-ball a league's points are worked on. */
export type LeagueHolesRule = "to-the-closeout" | "whole-card";

/**
 * LEAGUE POINTS STOP AT THE CLOSEOUT FROM THIS MOMENT, in every tournament not
 * already completed (the Golf Product Lead, 12 Dec 2026). One completed before
 * it keeps the whole card, the rule its table and its prizes were decided on:
 * points are worked from the cards on every read, so correcting the rule for
 * everybody would silently re-order a finished season. The same shape as
 * `NET_COUNTBACK_FRACTIONS_FROM`, asked of the COMPLETION rather than the
 * creation because a season still being played should finish on the Rules, and
 * its table says its points were corrected (`LeagueTable.corrected`).
 * Reopening a finished one clears its day, so it then reads the Rules.
 */
export const LEAGUE_POINTS_TO_CLOSEOUT_FROM = new Date("2026-12-12T00:00:00Z");

/** The rule one tournament's points are worked on. Completed with no day kept means long before this one. */
export function leagueHolesRuleFor(event: { status: string; completedAt: Date | null }): LeagueHolesRule {
  if (!isFinished(event.status)) return "to-the-closeout";
  return event.completedAt && event.completedAt.getTime() >= LEAGUE_POINTS_TO_CLOSEOUT_FROM.getTime()
    ? "to-the-closeout"
    : "whole-card";
}

/**
 * THE HOLES OF ONE PAIRING THAT COUNT: won by each side and halved, up to and
 * including the hole the match was won on.
 *
 * Rule 3.2a(3): a match is over when one side leads by more holes than remain,
 * so what is played on after that is not part of it. These were counted off the
 * raw card until 11 Dec 2026, so a four-ball closed out 4&3 whose four played
 * on, the beaten side taking 16-18, was given three points it did not win (the
 * Golf Pro, 6 Dec 2026: count only to the closeout; a league that pays every
 * hole whatever the match is a different format, and nobody has asked for it).
 *
 * Holes nobody played count for nobody either. `playedOn` is how many holes were
 * played after the match was won, so a screen can say they were not counted.
 *
 * The ONE answer, for the points below and for the league table's holes won and
 * lost: `a-league-pairing-is-read-only-up-to-its-closeout.test.ts` refuses a
 * reader that walks the card itself. `rule` is REQUIRED, so no reader can
 * forget that a tournament finished before the correction keeps its figures.
 */
export function pairingHolesWon(
  holes: HoleResult[],
  rule: LeagueHolesRule,
): { a: number; b: number; halved: number; playedOn: number } {
  if (rule === "whole-card") {
    const count = (who: HoleResult) => holes.filter((h) => h === who).length;
    return { a: count("A"), b: count("B"), halved: count("H"), playedOn: 0 };
  }
  const r = resolveMatch(holes);
  return {
    a: r.holesWonA,
    b: r.holesWonB,
    halved: r.played - r.holesWonA - r.holesWonB,
    playedOn: holes.filter((h) => h !== null).length - r.played,
  };
}

/** One match's point: to whoever won it, half each when it was halved. */
function matchPoint(result: MatchResolution): [number, number] {
  if (result.winner === "A") return [1, 0];
  if (result.winner === "B") return [0, 1];
  return [0.5, 0.5];
}

/**
 * A Nassau whose overall match is won with its back nine still undecided. The
 * front nine cannot be the one left: the earliest an eighteen is won is the
 * 10th (10&8). The meeting card says it beside the result (N-F4), since a point
 * nobody has yet is a figure nobody can see. Never so under the whole-card rule,
 * which paid a nine on whatever had been played of it.
 */
export function backNineUnfinished(holes: HoleResult[], rule: LeagueHolesRule): boolean {
  if (rule === "whole-card") return false;
  const { segments } = playNassau(holes);
  const over = (key: "back" | "overall") => segments.find((s) => s.key === key)?.result?.complete ?? false;
  return segments.length > 1 && over("overall") && !over("back");
}

/** The same question of a stored result, for the round being closed. One that cannot be read halves nothing. */
export function storedBackNineUnfinished(holes: string): boolean {
  try {
    return backNineUnfinished(JSON.parse(holes) as HoleResult[], "to-the-closeout");
  } catch {
    return false;
  }
}

/**
 * A NASSAU IS THREE MATCHES (one over nine holes), a point each (the Golf Pro,
 * 6 Dec 2026). The eighteen's closeout ends the overall match only; the back
 * nine stays live until IT is decided or its own nine holes are played, so holes
 * played on do count, for the back nine. `playNassau`, which settles the money
 * game, cuts the same three and stops each at its own closeout, so a league's
 * points and a fourball's money agree about what a nine is worth.
 *
 * A match scores when it is over, never on a lead: a nine still being played is
 * pending. When the ROUND IS CLOSED and the overall match is over, the players
 * walked in, and a nine still undecided is halved (the Golf Pro, 8 Dec 2026):
 * not to the side that won the eighteen, which may be losing that nine. A
 * pairing whose overall match is itself undecided stays pending at the close,
 * for the committee.
 */
function nassauPoints(holes: HoleResult[], roundClosed: boolean): [number, number] {
  const walkedIn = roundClosed && backNineUnfinished(holes, "to-the-closeout");
  let a = 0;
  let b = 0;
  for (const { result } of playNassau(holes).segments) {
    const [pa, pb]: [number, number] = result?.complete ? matchPoint(result) : walkedIn ? [0.5, 0.5] : [0, 0];
    a += pa;
    b += pb;
  }
  return [a, b];
}

/** A Nassau as it was paid before `LEAGUE_POINTS_TO_CLOSEOUT_FROM`: each nine, and the card, to whoever led it. */
function wholeCardNassauPoints(holes: HoleResult[]): [number, number] {
  let a = 0;
  let b = 0;
  for (const segment of holes.length > 9 ? [holes.slice(0, 9), holes.slice(9, 18), holes] : [holes]) {
    if (!segment.some((h) => h !== null)) continue;
    const won = pairingHolesWon(segment, "whole-card");
    a += won.a > won.b ? 1 : won.a === won.b ? 0.5 : 0;
    b += won.b > won.a ? 1 : won.a === won.b ? 0.5 : 0;
  }
  return [a, b];
}

/**
 * One pairing's points to each side, under one system.
 *
 *   match            the result only: nothing until the match is over.
 *   holes            the holes that count (`pairingHolesWon`): up to the
 *                    closeout, so 6&4 is worth fourteen holes whether or not
 *                    the four played the last four in.
 *   holes-and-match  the same, and the bonus once the match is over.
 *   nassau           three matches, each to its own closeout (`nassauPoints`).
 *
 * `rule` is REQUIRED (`leagueHolesRuleFor` the tournament): the above is the
 * corrected rule, and one finished before it keeps the whole card.
 *
 * `roundClosed` is REQUIRED (whether the organizer has closed the round,
 * `Stage.closedAt`), so a reader cannot forget that a close settles a Nassau
 * whose players walked in, and two screens cannot disagree about one four-ball.
 */
export function pairingPoints(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  rule: LeagueHolesRule,
  roundClosed: boolean,
  matchBonus: number = DEFAULT_MATCH_BONUS,
): [number, number] {
  const won = pairingHolesWon(holes, rule);
  // `matchIsOver`, not `resolved.complete`: an empty card has no holes left
  // to play, so `resolveMatch` calls it complete — and a halved one.
  const over = matchIsOver(holes);

  if (system === "holes") {
    return split(won.a, won.b, won.halved, 1);
  }

  if (system === "holes-and-match") {
    const [a, b] = split(won.a, won.b, won.halved, 1);
    if (!over) return [a, b];
    const [pa, pb] = matchPoint(resolveMatch(holes));
    return [a + pa * matchBonus, b + pb * matchBonus];
  }

  if (system === "nassau") return rule === "whole-card" ? wholeCardNassauPoints(holes) : nassauPoints(holes, roundClosed);

  // "match": one point, and an unfinished pairing is worth nothing yet.
  return over ? matchPoint(resolveMatch(holes)) : [0, 0];
}

/**
 * A whole meeting — every pairing between two club teams — reduced to a point
 * each side.
 *
 * Takes the pairings rather than finding them, so the caller decides what a
 * meeting IS. That keeps the rule above — matches sharing a pair of parents —
 * in one place and out of the arithmetic.
 *
 * Nothing here is stored: a meeting's points are worked from its cards each time
 * they are read, on the rule its tournament reads (`leagueHolesRuleFor`).
 */
export function meetingPoints(
  pairings: readonly PairingResult[],
  system: LeaguePointsSystem,
  rule: LeagueHolesRule,
  roundClosed: boolean,
  matchBonus: number = DEFAULT_MATCH_BONUS,
): MeetingPoints[] {
  const totals = new Map<string, number>();
  const add = (teamId: string, n: number) => {
    if (!teamId) return;
    totals.set(teamId, (totals.get(teamId) ?? 0) + n);
  };

  for (const p of pairings) {
    const [a, b] = pairingPoints(p.holes, system, rule, roundClosed, matchBonus);
    add(p.parentA, a);
    add(p.parentB, b);
  }

  return [...totals.entries()]
    .map(([teamId, points]) => ({ teamId, points }))
    .sort((x, y) => y.points - x.points || x.teamId.localeCompare(y.teamId));
}

/**
 * Which club teams met in a round, from the pairs that played.
 *
 * The meeting is the pair of parents, so this is the whole of "who played
 * whom" — and a pairing whose sides have no parent is not league play at all
 * and is left out rather than invented into a meeting of nobody.
 */
/**
 * The key for one meeting, spelled the way this codebase spells a composite
 * key — see `roundHandicapKey`, which joins on a colon for the same reason.
 *
 * Sorted, so Schmit-versus-Carter and Carter-versus-Schmit are one meeting
 * rather than two. A colon cannot appear in a cuid, so the pair cannot be
 * ambiguous.
 *
 * It was written with a NUL byte as the separator and `no-control-bytes.test`
 * caught it, which is what that guard is for: invisible in a diff, makes grep
 * treat the file as binary, and vanishes the first time somebody sanitises the
 * file.
 */
function meetingKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

export function meetingsIn(pairings: readonly PairingResult[]): [string, string][] {
  const seen = new Map<string, [string, string]>();
  for (const p of pairings) {
    if (!p.parentA || !p.parentB || p.parentA === p.parentB) continue;
    const key = meetingKey(p.parentA, p.parentB);
    if (!seen.has(key)) seen.set(key, [p.parentA, p.parentB]);
  }
  return [...seen.values()];
}

/**
 * What the League settings form sends for its two number boxes.
 *
 * Each box is on screen only some of the time: the match bonus for the one
 * scoring system that has one, the pairs count while the league is on at
 * all. The form sent both regardless, an emptied box as not-a-number — so a
 * bonus emptied and then HIDDEN by a change of scoring refused the save over
 * a box nobody could see.
 *
 * A hidden box sends what is stored. A visible one sends what was typed, and
 * an emptied visible one still goes as not-a-number, so the server names it
 * rather than reading it as zero.
 */
export function leagueSettingsToSend(
  form: { system: LeaguePointsSystem | ""; bonus: string; pairs: string },
  stored: { matchBonus: number; pairs: number },
): { matchBonus: number; pairs: number } {
  const typed = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
  return {
    matchBonus: form.system === "holes-and-match" ? typed(form.bonus) : stored.matchBonus,
    pairs: form.system !== "" ? typed(form.pairs) : stored.pairs,
  };
}

/**
 * A LEAGUE'S SIDES HAVE ONE DOOR, THE LEAGUE SECTION (B115b). The generic side controls (add a team, remove one, add or
 * remove a member, draw) refuse a league in these words; tests read the constant rather than retyping the sentence.
 */
export const LEAGUE_SIDES_REFUSAL =
  "This tournament is run as a league. Nominate or withdraw pairs, and draw the week, in the League section.";
