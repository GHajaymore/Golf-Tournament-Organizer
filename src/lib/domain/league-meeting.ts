import { lostByAbsence } from "./concession-stands";
import { matchIsOver, resolveMatch, storedMatchStart, type MatchResolution } from "./match";
import { PLAY_ORDER_CORRECTED } from "./match-start";
import { nassauIsDecided, ninesWaiting, playNassau } from "./nassau";
import { nassauPointsWaitingWords, readResultOnly, type ResultOnly } from "./result-only";
import { completedBefore, LEAGUE_POINTS_TO_CLOSEOUT_FROM, MATCH_ENDINGS_FROM, type CompletedOn } from "./rule-dates";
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
    "The common Thursday-league system. A point for every hole a side wins, up to the hole the match was won on, and a further bonus to whoever wins the match — so a thrashing is worth more than a one-hole win. Holes played on afterwards count for nobody. A four-ball's points go into the table when it is finished, not hole by hole.",
  holes:
    "Holes won and nothing else. Every hole counts equally, up to the hole the match was won on: closing a match out early costs a side the holes it never played, and holes played on afterwards count for nobody. A four-ball's points go into the table when it is finished, not hole by hole.",
  nassau:
    "Three points a pairing: the front nine, the back nine, and the match overall. Each is its own match, and halves split each one. A pairing's points go into the table once all three are decided; a final result scores the match at once, and each nine once it is known. If the match is won early, play on: the holes left still count for the nine they are on. If the players walk in instead, a nine still undecided is halved when the round is closed. A nine-hole week is one point — there is only the nine.",
};

/** What the bonus is worth when the system has one. A club may change it. */
export const DEFAULT_MATCH_BONUS = 2;

/** One side of a pairing, as `HoleResult` names them. */
export type PairingSide = "A" | "B";

/**
 * ONE FOUR-BALL AS THE TABLES READ IT: its holes, and everything about the round that decides what they are worth.
 * Every field is REQUIRED, so a table written later cannot forget one, and the league's table, the meeting card and
 * the pairs' own table cannot answer differently about one four-ball.
 */
export interface PairingCard {
  /** Per-hole winner, hole 1 first, as `matchHolesOffTheLow` returns it. */
  holes: HoleResult[];
  /**
   * The position on the card the match went off, 1 for the first tee (`startHoleOfMatch`, the tee sheet). A match is
   * over when the lead is more than the holes LEFT TO PLAY (Rule 3.2a(3)), so a pair sent off the 10th or anywhere
   * in a shotgun is read in the order it played.
   */
  startHole: number;
  /** Which holes count (`leagueHolesRuleFor` the tournament): one finished before the correction keeps its figures. */
  rule: LeagueHolesRule;
  /** The organizer has closed the round (`Stage.closedAt`), which settles a Nassau whose players walked in. */
  roundClosed: boolean;
  /** The side that forfeited (`Match.forfeitedBy`, whichever side's id it names), or null. */
  forfeitedBy: PairingSide | null;
  /**
   * How many holes the week is played over. A match nobody has started holds no hole to count them by, and a pair that
   * did not come to the tee of a nine-hole week concedes nine, not eighteen (`forfeitPoints`).
   */
  weekHoles: number;
  /**
   * The match came in as a Final result, and the nines its caller gave (`readResultOnly`); null for a card. Its holes
   * are a margin written out (QS2), so nothing here may read a nine off them.
   */
  resultOnly: ResultOnly | null;
  /** The tournament's results are final (`isFinished`): a nine nobody gave can no longer be added, so nothing waits for it. */
  resultsFinal: boolean;
}

export interface PairingResult extends PairingCard {
  /** The club team each side plays for. */
  parentA: string;
  parentB: string;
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

/**
 * Which holes of a four-ball a league's points are worked on. `nines-wait` is to the closeout too, as it was read before
 * `MATCH_ENDINGS_FROM`: under a Nassau nothing of a Final result counted until both its nines were given.
 */
export type LeagueHolesRule = "to-the-closeout" | "nines-wait" | "whole-card";

/**
 * LEAGUE POINTS STOP AT THE CLOSEOUT FROM `LEAGUE_POINTS_TO_CLOSEOUT_FROM`
 * (rule-dates.ts, where every such day is), in every tournament not
 * already completed (the Golf Product Lead, 12 Dec 2026). One completed before
 * it keeps the whole card, the rule its table and its prizes were decided on:
 * points are worked from the cards on every read, so correcting the rule for
 * everybody would silently re-order a finished season. The same shape as
 * `NET_COUNTBACK_FRACTIONS_FROM`, asked of the COMPLETION rather than the
 * creation because a season still being played should finish on the Rules, and
 * its table says its points were corrected (`LeagueTable.corrected`).
 * Reopening a finished one clears its day, so it then reads the Rules.
 *
 * One completed since, but before `MATCH_ENDINGS_FROM`, was read out with nothing for a match whose Nassau nines nobody had given, and
 * keeps that (the Golf Pro, 25 Dec 2026): `nines-wait`.
 */
export function leagueHolesRuleFor(event: CompletedOn): LeagueHolesRule {
  if (completedBefore(event, LEAGUE_POINTS_TO_CLOSEOUT_FROM)) return "whole-card";
  return completedBefore(event, MATCH_ENDINGS_FROM) ? "nines-wait" : "to-the-closeout";
}

/** A corrected rule that can move points already on a league's table, in the order the table names them. */
const POINTS_CORRECTIONS = {
  "final-result": "a match entered as a final result scores its overall point",
  "gross": "a gross match gives no strokes",
  "no-show": "holes sent after a pair did not turn up no longer count",
  "own-tees": "a pair that played off its own tees takes those tees' strokes",
  "play-order": PLAY_ORDER_CORRECTED,
  "side-pars": "a side takes the strokes for tees of a higher par",
  "to-the-closeout": "holes played after a match was won no longer count",
  "unopposed": "a pair whose opponents were not put up wins its match",
} as const;

export type PointsCorrection = keyof typeof POINTS_CORRECTIONS;

/** Under a league table with a walkover in it (ruling 7 of RD-08, 14 Dec 2026): why its points moved and its Holes did not. */
export const WALKOVER_NOTE = "A walkover scores its points. Its holes are not counted when clubs are level.";

/** The one line under a table whose points moved when a rule was corrected, or null. */
export function pointsCorrectedLine(corrected: readonly PointsCorrection[]): string | null {
  const why = (Object.keys(POINTS_CORRECTIONS) as PointsCorrection[]).filter((c) => corrected.includes(c));
  return why.length === 0 ? null : `Points corrected: ${why.map((c) => POINTS_CORRECTIONS[c]).join("; ")}.`;
}

/** Which side of a stored match `Match.forfeitedBy` names, or null. The one reading of it for a match between sides. */
export function forfeitingSide(m: { teamAId: string; teamBId: string; forfeitedBy: string }): PairingSide | null {
  if (!m.forfeitedBy) return null;
  return m.forfeitedBy === m.teamAId ? "A" : m.forfeitedBy === m.teamBId ? "B" : null;
}

/**
 * THE HOLES A TABLE READS OFF A MATCH: none of them where a pair did not turn up and lost (Rule 5.3a; Golf's ruling, 24 Dec 2026).
 * It was marked before a hole was played (`markAbsentPair` refuses any other), so what a phone sent afterwards is on the card and
 * the match is worth what one conceded before play is, until the committee scores it or puts it back. Counted, those holes gave
 * the points to the pair every other screen said had lost.
 *
 * `event` is REQUIRED: a league completed before `MATCH_ENDINGS_FROM` was read out with those holes counted, and keeps its table (Golf,
 * 25 Dec 2026: a final result never moves by itself). Opened again and made final again, it reads none of them, and says so (`no-show`).
 */
export function holesForTheTable(m: { forfeitedBy: string; absentSide: string }, holes: HoleResult[], event: CompletedOn): HoleResult[] {
  return !completedBefore(event, MATCH_ENDINGS_FROM) && lostByAbsence(m) ? [] : holes;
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
  p: Pick<PairingCard, "holes" | "startHole" | "rule" | "resultOnly">,
): { a: number; b: number; halved: number; playedOn: number } {
  const { holes } = p;
  if (p.rule === "whole-card") {
    const count = (who: HoleResult) => holes.filter((h) => h === who).length;
    return { a: count("A"), b: count("B"), halved: count("H"), playedOn: 0 };
  }
  const r = matchResult(p);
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

/** Where its match is read from. The old rule knew nothing of the start; a Final result is written out from the 1st. */
function readFrom({ startHole, rule, resultOnly }: Omit<Pick<PairingCard, "holes" | "startHole" | "rule" | "resultOnly">, "holes">): number {
  return rule === "whole-card" || resultOnly ? 1 : startHole;
}

/** Whether the pairing's match, over all its holes, is decided. */
function matchOver(p: Pick<PairingCard, "holes" | "startHole" | "rule" | "resultOnly">): boolean {
  return matchIsOver(p.holes, readFrom(p));
}

/** Who won it, in the order it was played. Asked once it is over. */
function matchResult(p: Pick<PairingCard, "holes" | "startHole" | "rule" | "resultOnly">): MatchResolution {
  return resolveMatch(p.holes, readFrom(p));
}

/**
 * A Nassau whose overall match is won with a nine still undecided, and WHICH nine. Off the first tee it can only be
 * the back: the earliest an eighteen is won is the 10th hole played (10&8). Off the 10th it is the front, and in a
 * shotgun it is the nine they were still playing or the one they had not gone back to. The meeting card says it
 * beside the result (N-F4), since a point nobody has yet is a figure nobody can see. Never so under the whole-card
 * rule, which paid a nine on whatever had been played of it. Never so of a Final result either: its nines were played
 * and not reported, which is not walking in, so they WAIT (`nassauPointsWaiting`) and no close halves them.
 */
export function nineUnfinished({ holes, startHole, rule, resultOnly }: Pick<PairingCard, "holes" | "startHole" | "rule" | "resultOnly">): "front" | "back" | "both" | null {
  if (rule === "whole-card" || resultOnly) return null;
  const { segments } = playNassau(holes, startHole);
  const over = (key: "front" | "back" | "overall") => segments.find((x) => x.key === key)?.result?.complete ?? false;
  if (segments.length === 1 || !over("overall")) return null;
  if (!over("front")) return over("back") ? "front" : "both";
  return over("back") ? null : "back";
}

/**
 * THE NASSAU POINTS STILL WAITING: the nines of a Final result nobody has given and the result does not prove (`ninesKnown`). Nothing
 * waits under another system, on a card, or under the whole-card rule, which paid the card.
 */
export function nassauPointsWaiting(p: PairingCard, system: LeaguePointsSystem): { front: boolean; back: boolean } {
  if (system !== "nassau" || !p.resultOnly || p.rule === "whole-card") return { front: false, back: false };
  return ninesWaiting(playNassau(p.holes, 1, p.resultOnly, asPublished(p)));
}

/** Before `MATCH_ENDINGS_FROM` a nine was the one given and nothing was proved: such a table keeps its figures. */
function asPublished(p: Pick<PairingCard, "rule">): boolean {
  return p.rule !== "to-the-closeout";
}

/** What a table says beside a pairing with a nine nobody gave, or null. The one answer, for the pairs' table and the clubs'. */
export function ninesNotGivenLine(p: PairingCard, system: LeaguePointsSystem): string | null {
  return nassauPointsWaitingWords(nassauPointsWaiting(p, system), asPublished(p) ? "not-counted" : p.resultsFinal ? "final" : "open");
}

/** `nineUnfinished` of a stored result, for the round being closed. One that cannot be read halves nothing. */
export function storedNineUnfinished(m: { holes: string; resultOnly: string }, startHole: number): boolean {
  try {
    const holes = JSON.parse(m.holes) as HoleResult[];
    return (
      nineUnfinished({
        holes,
        startHole: storedMatchStart(holes, startHole),
        rule: "to-the-closeout",
        resultOnly: readResultOnly(m),
      }) !== null
    );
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
 *
 * A Final result's nines are the ones its caller gave. One halved with none given is level, half a point a nine: both
 * were halved or they won one each, and either way it is 1½ apiece. A nine nobody has given, and the result does not prove, is
 * nobody's: worth nothing to either side, now or once the results are final.
 */
function nassauPoints(p: PairingCard): [number, number] {
  const walkedIn = p.roundClosed && nineUnfinished(p) !== null;
  let a = 0;
  let b = 0;
  for (const { result, source } of playNassau(p.holes, p.startHole, p.resultOnly, asPublished(p)).segments) {
    const halved = source === "level" || walkedIn;
    const [pa, pb]: [number, number] = result?.complete ? matchPoint(result) : halved ? [0.5, 0.5] : [0, 0];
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
    const won = pairingHolesWon({ holes: segment, startHole: 1, rule: "whole-card", resultOnly: null });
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
 * This is the pairing AS IT STANDS. A table asks `finishedPairingPoints`.
 */
export function pairingPoints(
  p: PairingCard,
  system: LeaguePointsSystem,
  matchBonus: number = DEFAULT_MATCH_BONUS,
): [number, number] {
  const won = pairingHolesWon(p);
  // `matchIsOver`, not `resolved.complete`: an empty card has no holes left
  // to play, so `resolveMatch` calls it complete — and a halved one.
  const over = matchOver(p);

  if (system === "holes") {
    return split(won.a, won.b, won.halved, 1);
  }

  if (system === "holes-and-match") {
    const [a, b] = split(won.a, won.b, won.halved, 1);
    if (!over) return [a, b];
    const [pa, pb] = matchPoint(matchResult(p));
    return [a + pa * matchBonus, b + pb * matchBonus];
  }

  if (system === "nassau") return p.rule === "whole-card" ? wholeCardNassauPoints(p.holes) : nassauPoints(p);

  // "match": one point, and an unfinished pairing is worth nothing yet.
  return over ? matchPoint(matchResult(p)) : [0, 0];
}

/** Decided on its card alone: the match over, and under Nassau all three of its matches. No forfeit, no close. */
function decidedOnTheCard(p: PairingCard, system: LeaguePointsSystem): boolean {
  if (p.rule === "whole-card" || system !== "nassau") return matchOver(p);
  return nassauIsDecided(p.holes, p.startHole, p.resultOnly, asPublished(p));
}

/**
 * THE FORFEIT A TABLE HONOURS, or null (Golf Pro, 8 Dec 2026).
 *
 * A match may be conceded only before its result is decided (Rule 3.2b(1)), so a forfeit stored on a pairing already
 * decided on its card is IGNORED, whichever side it names, and the card's result stands. A Nassau with a nine still
 * live is not decided: a forfeit there counts, and concedes only what is undecided (`forfeitPoints`). A Final result
 * IS a decided match, its nines played and only not reported, so a forfeit never hands a waiting nine to the other side.
 */
export function forfeitThatCounts(p: PairingCard, system: LeaguePointsSystem): PairingSide | null {
  return p.rule === "whole-card" || p.resultOnly || decidedOnTheCard(p, system) ? null : p.forfeitedBy;
}

/**
 * WHETHER A PAIRING IS FINISHED — the one test a TABLE asks before it counts anything (Golf Pro, 8 Dec 2026).
 *
 * `pairingPoints` is the arithmetic of a pairing as it stands: under "holes" it pays the holes won so far, under
 * "nassau" a nine already decided. Right for a live line, wrong for a table: a four-ball on the 7th green showed
 * Points 5 beside Played 0. So every column (Played, W, H, L, holes, points) moves together, at the finish:
 *
 *   - "match", "holes", "holes-and-match": the match is over (`matchIsOver`: won, or every hole played);
 *   - "nassau": all three of its matches are. The eighteen's closeout ends only the overall, so a 6&5 at the 13th is
 *     not finished until its other nine is, or until the ROUND IS CLOSED: the players walked in, and that nine is
 *     halved. One whose overall match is itself undecided stays unfinished at the close, for the committee;
 *   - any of them: it was forfeited before it was decided (Rule 3.2b(1)).
 *
 * A FINAL RESULT is over at once, under Nassau too (the Golf Pro, 25 Dec 2026): who won and by how much cannot be lost, so its overall
 * point counts as it does in the money. A nine nobody has given adds nothing until it is, whether the round is closed or not.
 *
 * A tournament finished before a correction keeps its old answer: the match over, a Nassau's nines or not (`whole-card`), or nothing
 * of a Final result until both its nines were given (`nines-wait`).
 */
export function pairingFinished(p: PairingCard, system: LeaguePointsSystem): boolean {
  if (forfeitThatCounts(p, system) || decidedOnTheCard(p, system)) return true;
  return system === "nassau" && matchOver(p) && (p.resultOnly ? !asPublished(p) : p.roundClosed);
}

/**
 * WHETHER A CLUB MEETING CAN READ IT AS DONE: finished, and no nine of it still to come. A nine can turn a meeting round, so the
 * clubs' Played, Won and head-to-head wait for it, until the results are final and nobody can add one.
 */
export function pairingSettled(p: PairingCard, system: LeaguePointsSystem): boolean {
  if (!pairingFinished(p, system)) return false;
  const waits = nassauPointsWaiting(p, system);
  return p.resultsFinal || (!waits.front && !waits.back);
}

/**
 * A FORFEITED PAIRING'S POINTS (Golf Pro, 8 Dec 2026), and the ONE answer to what a forfeited match pays: one conceded,
 * one whose pair did not turn up, and one whose opponents were never put up (`unopposedPoints`). The holes on the card
 * stand, and every hole not played is conceded to the side that did not forfeit (a conceded hole is a hole won, Rule
 * 3.2b(1)), so a no-show is 18-0, and under Nassau a nine decided on the card stands and the rest go to the winner, 3-0
 * for a no-show. `weekHoles` is REQUIRED: an untouched card says nothing about how long the round is, so a nine-hole
 * week was paid eighteen holes (14 Dec 2026).
 */
export function forfeitPoints(
  p: Pick<PairingCard, "holes" | "startHole" | "rule" | "resultOnly">,
  weekHoles: number,
  system: LeaguePointsSystem,
  loser: PairingSide,
  matchBonus: number = DEFAULT_MATCH_BONUS,
): [number, number] {
  const winner: PairingSide = loser === "A" ? "B" : "A";
  const toSides = (w: number, l: number): [number, number] => (winner === "A" ? [w, l] : [l, w]);
  if (system === "match") return toSides(1, 0);

  const holes = Array.from({ length: weekHoles }, (_, i): HoleResult => p.holes[i] ?? null);
  if (system === "nassau") {
    let a = 0;
    let b = 0;
    for (const { result } of playNassau(holes, p.startHole).segments) {
      const [pa, pb] = result?.complete ? matchPoint(result) : toSides(1, 0);
      a += pa;
      b += pb;
    }
    return [a, b];
  }

  const won = pairingHolesWon({ ...p, holes });
  const notPlayed = holes.length - won.a - won.b - won.halved;
  const [a, b] = split(won.a, won.b, won.halved, 1);
  const [ca, cb] = toSides(notPlayed + (system === "holes-and-match" ? matchBonus : 0), 0);
  return [a + ca, b + cb];
}

/**
 * A PAIR WHOSE OPPONENTS WERE NOT PUT UP (ruling 10(a), 14 Dec 2026): a side that is not there loses (Rule 5.3a), so the
 * pair that is wins, by exactly what a match conceded before play pays. Who they are is `unopposedPairs`.
 */
export function unopposedPoints(weekHoles: number, system: LeaguePointsSystem, matchBonus: number = DEFAULT_MATCH_BONUS): number {
  return forfeitPoints({ holes: [], startHole: 1, rule: "to-the-closeout", resultOnly: null }, weekHoles, system, "B", matchBonus)[0];
}

/**
 * WHO WON A FINISHED PAIRING, for the Won, Lost and Halved columns: the side that did not forfeit, or the card's. One
 * answer, so a table's W cannot disagree with its points.
 */
export function pairingWinner(p: PairingCard, system: LeaguePointsSystem): "A" | "B" | "H" | null {
  const loser = forfeitThatCounts(p, system);
  return loser ? (loser === "A" ? "B" : "A") : matchResult(p).winner;
}

/**
 * WHAT A PAIRING PUTS INTO A TABLE, its points: nothing until it is finished. The one door the meeting, the league
 * table and the pairs' table go through. One finished before the correction keeps what it was paid, finished or not.
 */
export function finishedPairingPoints(
  p: PairingCard,
  system: LeaguePointsSystem,
  matchBonus: number = DEFAULT_MATCH_BONUS,
): [number, number] {
  if (p.rule === "whole-card") return pairingPoints(p, system, matchBonus);
  if (!pairingFinished(p, system)) return [0, 0];
  const loser = forfeitThatCounts(p, system);
  return loser ? forfeitPoints(p, p.weekHoles, system, loser, matchBonus) : pairingPoints(p, system, matchBonus);
}

/** The same of its holes won and lost, the committee's countback, so the two move together. */
export function finishedPairingHoles(p: PairingCard, system: LeaguePointsSystem): ReturnType<typeof pairingHolesWon> {
  if (p.rule === "whole-card" || pairingFinished(p, system)) return pairingHolesWon(p);
  return { a: 0, b: 0, halved: 0, playedOn: 0 };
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
  matchBonus: number = DEFAULT_MATCH_BONUS,
): MeetingPoints[] {
  const totals = new Map<string, number>();
  const add = (teamId: string, n: number) => {
    if (!teamId) return;
    totals.set(teamId, (totals.get(teamId) ?? 0) + n);
  };

  for (const p of pairings) {
    // One still on the course is worth nothing to the meeting yet; both clubs are still listed.
    const [a, b] = finishedPairingPoints(p, system, matchBonus);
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

/** A cut on a league's week: each week is drawn from the pairs the clubs nominate, so nothing would make one (H7). */
export const LEAGUE_CUT_REFUSAL = "An interclub league's weeks are drawn from the pairs its clubs nominate, so there is no cut between them.";

/**
 * A LEAGUE'S SIDES HAVE ONE DOOR, THE LEAGUE SECTION (B115b). The generic side controls (add a team, remove one, add or
 * remove a member, draw) refuse a league in these words; tests read the constant rather than retyping the sentence.
 */
export const LEAGUE_SIDES_REFUSAL =
  "This tournament is run as a league. Nominate or withdraw pairs, and draw the week, in the League section.";
