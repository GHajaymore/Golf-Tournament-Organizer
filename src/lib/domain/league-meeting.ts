import { countedHoles, matchIsOver, resolveMatch } from "./match";
import { nassauIsDecided, ninesWaiting, playNassau } from "./nassau";
import type { ResultOnly } from "./result-only";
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
    "The common Thursday-league system. A point for every hole a side wins, and a further bonus to whoever wins the match — so a thrashing is worth more than a one-hole win. A four-ball's points go into the table when it is finished, not hole by hole.",
  holes:
    "Holes won and nothing else. Every hole counts equally, up to the hole the match was won on: closing a match out early costs a side the holes it never played, and holes played on afterwards count for nobody. A four-ball's holes go into the table when it is finished, not hole by hole.",
  nassau:
    "Three points a pairing: the front nine, the back nine, and the match overall. Each is its own match, and halves split each one. A nine is decided once one side leads by more holes than are left in it, or all its holes are played. If the match is won before the 18th, play on: the remaining holes still count for the back nine. A pairing's points go into the table when all three are decided. If the players walk in once the match is won, a nine still undecided is halved when the round is closed. A nine-hole week is one point — there is only the nine.",
};

/** What the bonus is worth when the system has one. A club may change it. */
export const DEFAULT_MATCH_BONUS = 2;

export interface PairingResult {
  /** The club team each side plays for. */
  parentA: string;
  parentB: string;
  /** Per-hole winner, as `teamMatchHoles` returns it. */
  holes: HoleResult[];
  /**
   * The side that forfeited the pairing, if one did: "A" or "B", read off
   * `Match.forfeitedBy` by the caller (which side's id it names). Absent or
   * null is no forfeit. See `pairingFinished` and `forfeitPoints`.
   */
  forfeitedBy?: PairingSide | null;
  /**
   * A Final result rather than a card (`readResultOnly`); null for a card.
   * The interclub league builds its holes from the players' cards and passes
   * null; the team-match table reads it off `Match.resultOnly`. REQUIRED, as
   * `roundClosed` is, so a table written later cannot forget it and read the
   * card `marginToHoles` invented (QS2).
   */
  resultOnly: ResultOnly | null;
}

/** One side of a pairing, as `HoleResult` names them. */
export type PairingSide = "A" | "B";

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

/** Holes won by each side, ignoring the ones nobody has played. */
function holesWon(holes: HoleResult[]): { a: number; b: number; halved: number } {
  let a = 0;
  let b = 0;
  let halved = 0;
  for (const h of holes) {
    if (h === "A") a += 1;
    else if (h === "B") b += 1;
    else if (h === "H") halved += 1;
  }
  return { a, b, halved };
}

/**
 * One pairing's points to each side, under one system.
 *
 * A match that is OVER is scored on the holes that were actually played —
 * `resolveMatch` counts a closeout, so 6&4 leaves four holes nobody walked and
 * they are worth nothing to anybody. That is the difference between "holes
 * won" and "holes available", and a system that paid for unplayed holes would
 * reward conceding.
 */
export function pairingPoints(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  matchBonus: number = DEFAULT_MATCH_BONUS,
  /**
   * The pairing came in as a Final result (`readResultOnly`). Every system but
   * Nassau reads only the margin and holes played, which the stored card gives
   * exactly: "holes" is (played ± lead) / 2 on any card. Nassau's front and
   * back are HOLE readers, so they are the nines its caller gave, or they wait
   * (worth nothing yet, `nassauPointsWaiting`). Never the invented card (QS2).
   * This is the arithmetic AS IT STANDS; a table asks `finishedPairingPoints`.
   */
  resultOnly: ResultOnly | null = null,
): [number, number] {
  const resolved = resolveMatch(holes);
  // Only the holes up to the closeout: what is played on after a match is won
  // (Rule 3.2a(3)) is not part of it, and must not be paid to either side.
  const counted = countedHoles(holes);
  const won = holesWon(counted);
  // `matchIsOver`, not `resolved.complete`: an empty card has no holes left
  // to play, so `resolveMatch` calls it complete — and a halved one.
  const over = matchIsOver(holes);

  if (system === "holes") {
    return split(won.a, won.b, won.halved, 1);
  }

  if (system === "holes-and-match") {
    const [a, b] = split(won.a, won.b, won.halved, 1);
    if (!over) return [a, b];
    if (resolved.winner === "A") return [a + matchBonus, b];
    if (resolved.winner === "B") return [a, b + matchBonus];
    return [a + matchBonus / 2, b + matchBonus / 2];
  }

  if (system === "nassau") {
    /**
     * Three segments, each worth a point — over EIGHTEEN holes. Over nine
     * there is one nine and so one point: slicing it as "front" and again as
     * "overall" paid whoever won a nine-hole week two points for the same
     * nine. `playNassau`, which settles the money game, has always made the
     * same cut at the same place ("a Nassau needs eighteen holes to be three
     * bets"), so a league's points and a fourball's money now agree about
     * what a nine is worth.
     */
    // A Nassau is THREE matches (Golf Pro ruling, 6 Dec 2026): the eighteen's
    // closeout ends the overall match only, and the back nine stays live until
    // it is decided or its own nine holes are played. So the segments are read
    // off the STORED card by `playNassau` - the one rule the money game uses -
    // and each stops at its own closeout inside `resolveMatch`. A segment
    // scores only when it is over (`complete`; never a lead): a nine nobody
    // finished is pending, not halved (until the round is closed: see
    // `finishedPairingPoints`). A Final result's nines are the ones given.
    return nassauSegmentPoints(holes, "pending", resultOnly);
  }

  // "match": one point, and an unfinished pairing is worth nothing yet.
  if (!over) return [0, 0];
  if (resolved.winner === "A") return [1, 0];
  if (resolved.winner === "B") return [0, 1];
  return [0.5, 0.5];
}

/**
 * The Nassau points a pairing is still WAITING on: the nines of a Final result
 * nobody has given. Nothing waits under any other system, or on a card.
 * While any waits the pairing is not finished (`pairingFinished`), so a table
 * says it against the pairing instead (`nassauPointsWaitingWords`).
 */
export function nassauPointsWaiting(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  resultOnly: ResultOnly | null,
): { front: boolean; back: boolean } {
  if (system !== "nassau" || !resultOnly || holes.length <= 9) return { front: false, back: false };
  return ninesWaiting(playNassau(holes, resultOnly));
}

/**
 * A Nassau's three matches (one over nine holes), a point each, halves split.
 * A match not yet decided is worth nothing while it is `"pending"`; once the
 * round is closed on a walk-in it is `"halved"`, half each (Golf Pro ruling,
 * 8 Dec 2026) — never given to the side that closed out the eighteen.
 *
 * A Final result (`resultOnly`) gives its nines as its caller said them
 * (`playNassau`): a nine given is decided; a halved match with no nines given
 * is `"level"`, settled at half a point a nine (QS2 case 5). A nine still
 * waiting is never reached in `"halved"`: `pairingFinished` does not finish a
 * pairing with one.
 */
function nassauSegmentPoints(
  holes: HoleResult[],
  undecided: "pending" | "halved",
  resultOnly: ResultOnly | null,
): [number, number] {
  let a = 0;
  let b = 0;
  for (const seg of playNassau(holes, resultOnly).segments) {
    if (seg.source === "level") {
      a += 0.5;
      b += 0.5;
      continue;
    }
    const decided = !!seg.result && seg.result.complete;
    if (!decided && undecided === "pending") continue;
    if (decided && seg.result!.winner === "A") a += 1;
    else if (decided && seg.result!.winner === "B") b += 1;
    else {
      a += 0.5;
      b += 0.5;
    }
  }
  return [a, b];
}

/**
 * WHETHER THE PAIRING IS DECIDED ON ITS CARD ALONE: closed out or every hole
 * played (`matchIsOver`), and under Nassau all three of its matches decided.
 * No forfeit, no close of the round — the card. For a Final result the card
 * is the margin written out (`marginToHoles`), always over, and its Nassau
 * nines are the ones given (`nassauIsDecided(holes, resultOnly)`): a nine
 * nobody has given is not decided.
 */
function decidedOnTheCard(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  resultOnly: ResultOnly | null,
): boolean {
  return system === "nassau" ? nassauIsDecided(holes, resultOnly) : matchIsOver(holes);
}

/**
 * THE FORFEIT A TABLE HONOURS, or null (Golf Pro ruling, 8 Dec 2026).
 *
 * A match may be conceded only before its result is decided (Rule 3.2b(1));
 * once a side leads by more holes than remain it is decided (Rule 3.2a(3)) and
 * there is nothing left to concede. So a forfeit stored on a pairing already
 * decided on its card — an older row, or one written before the door refused
 * it — is IGNORED, whichever side it names, and the card's result stands.
 * Under Nassau a pairing with a nine still live is not decided, so a forfeit
 * there still counts and concedes only what is undecided (`forfeitPoints`).
 *
 * The ONE answer for the points (`finishedPairingPoints`, `forfeitPoints`) and
 * for who won (`teamMatchStandings`), so the two cannot disagree.
 */
export function forfeitThatCounts(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  forfeitedBy: PairingSide | null,
  resultOnly: ResultOnly | null,
): PairingSide | null {
  if (forfeitedBy !== "A" && forfeitedBy !== "B") return null;
  // A FINAL RESULT IS A DECIDED MATCH, and so were its nines: they were played,
  // only not reported. A later forfeit concedes nothing (Rule 3.2b(1)) and never
  // hands a waiting nine to the other side (Golf Pro ruling, 9 Dec 2026).
  if (resultOnly) return null;
  if (decidedOnTheCard(holes, system, resultOnly)) return null;
  return forfeitedBy;
}

/**
 * WHETHER A PAIRING IS FINISHED — the one test a TABLE asks before it counts
 * anything (Golf Pro ruling, 8 Dec 2026).
 *
 * `pairingPoints` above is the arithmetic of a pairing as it STANDS: under
 * "holes" and "holes-and-match" it pays the holes won so far, and under
 * "nassau" a nine already decided. That is right for a live "as it stands"
 * line and wrong for a table. The team-match table and the interclub meeting
 * both called it for every pairing, so a four-ball on the 7th green showed
 * Points 5 beside Played 0, and a meeting total moved hole by hole. No points
 * system puts a match still being played into the table: every column
 * (Played, W, H, L, Holes, Points) moves together, at the finish.
 *
 * Finished means:
 *   - the pairing was forfeited before it was decided (a match is conceded
 *     under Rule 3.2b(1), and won by the opponent), whatever the card says —
 *     as `storedMatchIsOver` and the cup already treat it. A forfeit on a
 *     pairing already decided changes nothing (`forfeitThatCounts`);
 *   - "match", "holes", "holes-and-match": `matchIsOver` — closed out (Rule
 *     3.2a(3)), or all its holes played (never `resolveMatch().complete`,
 *     which calls an empty card a finished half);
 *   - "nassau": all three of its matches decided (`nassauIsDecided`). The
 *     eighteen's closeout ends only the overall match: the back nine is still
 *     live, so a 6&5 at the 13th is not finished until the back nine is —
 *   - or, under "nassau", the ROUND IS CLOSED and the overall match is over:
 *     the players walked in, and the nine still undecided is halved
 *     (Golf Pro ruling, 8 Dec 2026). A pairing whose overall match is still
 *     live at the close stays unfinished for the committee to resolve.
 *
 * A FINAL RESULT (`resultOnly`, QS2) is over by definition. Under Nassau it is
 * finished once its nines are given (or it was halved, which needs none). A
 * nine nobody has given was played and not reported — it is not a walk-in —
 * so closing the round does NOT halve it: the pairing waits for "Add the
 * nines", and puts nothing in the table until then.
 *
 * `forfeitedBy`, `roundClosed` and `resultOnly` are REQUIRED (null / false for
 * none) so a caller cannot forget that any of them decides a pairing.
 */
export function pairingFinished(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  forfeitedBy: PairingSide | null,
  roundClosed: boolean,
  resultOnly: ResultOnly | null,
): boolean {
  if (forfeitThatCounts(holes, system, forfeitedBy, resultOnly)) return true;
  if (decidedOnTheCard(holes, system, resultOnly)) return true;
  return system === "nassau" && roundClosed && resultOnly === null && matchIsOver(holes);
}

/**
 * A FORFEITED PAIRING'S POINTS (Golf Pro ruling, 8 Dec 2026).
 *
 * The side that did not forfeit wins the match. Holes already on the card
 * stand for both sides — up to a closeout, as `pairingPoints` counts them —
 * and every hole not played is conceded to the winner (Rule 3.2b(1): a
 * conceded hole is a hole won). So the side that forfeited never scores more
 * than its card, and a no-show walkover is 18-0 (9-0 on a nine-hole card).
 *
 * A pairing already decided on its card has nothing left to concede: the
 * forfeit is ignored and the card's points stand (`forfeitThatCounts`).
 *
 *   "match":           1-0.
 *   "holes":           the holes, as above.
 *   "holes-and-match": the holes, plus the whole match bonus to the winner.
 *   "nassau":          a nine (or the overall) already decided on the card
 *                      stands; each one not yet decided goes to the winner.
 *                      A walkover is 3-0.
 *
 * An empty stored card (`"[]"`) says nothing about how long the round is; it
 * is read as an untouched eighteen, which is how a match row is made.
 */
export function forfeitPoints(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  forfeitedBy: PairingSide,
  matchBonus: number = DEFAULT_MATCH_BONUS,
  resultOnly: ResultOnly | null,
): [number, number] {
  if (!forfeitThatCounts(holes, system, forfeitedBy, resultOnly)) {
    return pairingPoints(holes, system, matchBonus, resultOnly);
  }
  const winner: PairingSide = forfeitedBy === "A" ? "B" : "A";
  const toSides = (w: number, l: number): [number, number] => (winner === "A" ? [w, l] : [l, w]);
  const card: HoleResult[] = holes.length > 0 ? holes : new Array<HoleResult>(18).fill(null);

  if (system === "match") return toSides(1, 0);

  if (system === "nassau") {
    let w = 0;
    let l = 0;
    // A Final result's given nines stand like decided ones; a waiting nine is
    // undecided, so it goes to the winner like any other.
    for (const seg of playNassau(card, resultOnly).segments) {
      if (seg.result && seg.result.complete) {
        if (seg.result.winner === winner) w += 1;
        else if (seg.result.winner === forfeitedBy) l += 1;
        else {
          w += 0.5;
          l += 0.5;
        }
      } else {
        w += 1;
      }
    }
    return toSides(w, l);
  }

  const counted = countedHoles(card);
  const won = holesWon(counted);
  const played = won.a + won.b + won.halved;
  const notPlayed = card.length - played;
  const [a, b] = split(won.a, won.b, won.halved, 1);
  const [w, l] = winner === "A" ? [a + notPlayed, b] : [b + notPlayed, a];
  if (system === "holes") return toSides(w, l);
  return toSides(w + matchBonus, l);
}

/**
 * What a pairing puts into a TABLE: nothing until it is finished
 * (`pairingFinished`), then its points — a forfeit that counts by
 * `forfeitPoints`, a Nassau finished by the close of the round with its
 * undecided nine halved, anything else by `pairingPoints`. The one door both
 * tables go through. A Final result (`resultOnly`) is read by its given
 * nines, never the card `marginToHoles` invented for it (QS2).
 */
export function finishedPairingPoints(
  holes: HoleResult[],
  system: LeaguePointsSystem,
  forfeitedBy: PairingSide | null,
  roundClosed: boolean,
  matchBonus: number = DEFAULT_MATCH_BONUS,
  resultOnly: ResultOnly | null,
): [number, number] {
  if (!pairingFinished(holes, system, forfeitedBy, roundClosed, resultOnly)) return [0, 0];
  const forfeit = forfeitThatCounts(holes, system, forfeitedBy, resultOnly);
  if (forfeit) return forfeitPoints(holes, system, forfeit, matchBonus, resultOnly);
  // Decided nines stand; on a walk-in at the close the one left is halved.
  if (system === "nassau") return nassauSegmentPoints(holes, "halved", resultOnly);
  return pairingPoints(holes, system, matchBonus, resultOnly);
}

/**
 * A whole meeting — every pairing between two club teams — reduced to a point
 * each side.
 *
 * Takes the pairings rather than finding them, so the caller decides what a
 * meeting IS. That keeps the rule above — matches sharing a pair of parents —
 * in one place and out of the arithmetic.
 *
 * `roundClosed` is REQUIRED: whether the organizer has closed the round the
 * meeting was played in (`Stage.closedAt`), which finishes a Nassau walk-in.
 */
export function meetingPoints(
  pairings: readonly PairingResult[],
  system: LeaguePointsSystem,
  roundClosed: boolean,
  matchBonus: number = DEFAULT_MATCH_BONUS,
): MeetingPoints[] {
  const totals = new Map<string, number>();
  const add = (teamId: string, n: number) => {
    if (!teamId) return;
    totals.set(teamId, (totals.get(teamId) ?? 0) + n);
  };

  for (const p of pairings) {
    // A pairing still on the course is worth nothing to the meeting yet; both
    // clubs are still listed, on what their finished pairings have earned.
    const [a, b] = finishedPairingPoints(
      p.holes,
      system,
      p.forfeitedBy ?? null,
      roundClosed,
      matchBonus,
      p.resultOnly,
    );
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
