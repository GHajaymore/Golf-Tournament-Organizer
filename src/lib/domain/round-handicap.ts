/**
 * What a player plays off in ONE round, and why it cannot move afterwards.
 *
 * The app derives net scores rather than storing them, which is right and which
 * the codebase says repeatedly. But a handicap that changes over time breaks the
 * assumption underneath it: `aggregateStroke` reads `handicapFor(player, round)`
 * live every time a board is drawn, so an organizer editing a handicap in round
 * three silently re-scores round one — a finished round, possibly a settled cut,
 * possibly a pot already paid out in the bar.
 *
 * The resolution is to freeze the INPUT, not the output. Net stays derived; what
 * it derives FROM stops moving. That is the same answer `settingsForNewEvent`
 * already gives at a different scale — the club's defaults are copied onto an
 * event at creation so "a club that changes its house default next month must
 * not silently rewrite the rules of an event already being played."
 *
 * Three sources, most specific first:
 *
 *   frozen   — what this round was actually scored against. Written when the
 *              round's first card arrives and never rewritten. Wins over
 *              everything, including a later override, because it is not a
 *              preference: it is what happened.
 *   override — the committee's decision for this round, set before play.
 *   member   — the handicap on the roster. The default, per the requirement,
 *              unless a GHIN interface supplies one.
 *
 * `frozen` beating `override` is the point of the whole feature. An organizer
 * who changes an override after cards are in has changed their mind, and a
 * round already played is not a thing anyone gets to change their mind about.
 */

import { wholeStrokes } from "./handicap";
import { eighteenHoleFigure } from "./stored-index";

/** Where a round's handicap came from, most specific first. */
export type HandicapSource = "frozen" | "override" | "member";

export interface RoundHandicapInput {
  /** What this round was scored against, once its first card landed. */
  frozen?: number | null;
  /**
   * The same frozen fact before it was rounded, where the round kept one.
   *
   * An allowance is taken of the UNROUNDED Course Handicap (Rule 6.2a), so a
   * round that froze only the whole number could not be priced by the Rule once
   * the roster moved. Null on a round frozen before 2026-10-13, and on one frozen
   * off a committee's own figure: the whole number is then all there is, and
   * such a round keeps exactly the strokes it was played off.
   */
  frozenExact?: number | null;
  /** The committee's decision for this round, set before play. */
  override?: number | null;
  /** The roster's handicap for this player. The default. */
  member: number;
  /**
   * The roster's handicap before rounding — `CourseHandicaps.exact(id)`.
   *
   * Optional so that a caller with only a whole number still gets an answer,
   * and that answer is the whole number. Ignored unless it rounds to `member`:
   * the two must describe one handicap.
   */
  memberExact?: number | null;
}

export interface ResolvedRoundHandicap {
  handicap: number;
  /**
   * What an ALLOWANCE is taken of: the same handicap before it was rounded.
   *
   * Equal to `handicap` wherever a whole number is all there is — a committee's
   * figure, or a round frozen without its exact one. Always rounds to
   * `handicap`, so a screen showing one and a board scoring off the other
   * cannot be describing two different players.
   */
  exact: number;
  source: HandicapSource;
  /**
   * Whether this round's handicap can still be changed.
   *
   * False once frozen. The screen needs this to say why a control is not
   * offered — "cards are in" is an answer; a disabled box is not.
   */
  editable: boolean;
  /**
   * Set when a frozen round disagrees with what would be used today.
   *
   * Not an error and not a correction to make. It is the honest explanation
   * for "why is his net different in round one" — and without it, somebody
   * eventually decides the app is wrong and re-enters the round.
   */
  differsFromCurrent: number | null;
}

const clean = (v: number | null | undefined): number | null =>
  typeof v === "number" && Number.isFinite(v) ? wholeStrokes(v) : null;

/** The unrounded figure when it is one and it rounds to `whole`; otherwise `whole` itself. */
const exactFor = (whole: number, exact: number | null | undefined): number =>
  typeof exact === "number" && Number.isFinite(exact) && wholeStrokes(exact) === whole ? exact : whole;

/**
 * The handicap for one player in one round.
 *
 * Pure, so the rule can be tested against every combination without a database
 * — and so there is exactly one place that decides it. The read path, the
 * screen and the freeze all call this.
 */
export function resolveRoundHandicap(input: RoundHandicapInput): ResolvedRoundHandicap {
  const frozen = clean(input.frozen);
  const override = clean(input.override);
  const member = clean(input.member) ?? 0;

  // What this round WOULD use if nothing were frozen — the comparison a player
  // asking "why is my net different" is actually making.
  const current = override ?? member;

  if (frozen !== null) {
    return {
      handicap: frozen,
      exact: exactFor(frozen, input.frozenExact),
      source: "frozen",
      editable: false,
      differsFromCurrent: frozen === current ? null : current,
    };
  }

  if (override !== null) {
    // A committee's figure is a whole number by decree, and the Rule's own
    // exception covers it: the allowance is taken of what they said.
    return { handicap: override, exact: override, source: "override", editable: true, differsFromCurrent: null };
  }

  return {
    handicap: member,
    exact: exactFor(member, input.memberExact ?? input.member),
    source: "member",
    editable: true,
    differsFromCurrent: null,
  };
}

/** A round's row as the scoring paths read it: the committee's figure and the frozen fact, both forms. */
export interface RoundHandicapRow {
  frozen?: number | null;
  frozenExact?: number | null;
  override?: number | null;
  /** The strokes for tees of a higher par, as they stood when the round froze. See `roundParStrokesOf`. */
  frozenParStrokes?: number | null;
  /** The eighteen-hole index the frozen figure was worked from, for a match played at its own course. See `rowForMatch`. */
  frozenIndex?: number | null;
  /**
   * WHAT THIS PLAYER'S BALL IS RECOMMENDED, where that is worked per side (Best
   * Ball, S7): the figure for the side as drawn, or the old 85/90 for a round
   * frozen before it was (`bestBallSideAllowances`). Resolved by the loader
   * (`roundHandicapRows`, `eventRoundHandicapRows`), never by a screen. Null:
   * the round's own recommendation, `recommendedAllowance(format, type)`.
   *
   * REQUIRED (PE review M1, 9 Dec 2026): while it was optional, `loadEventState`
   * built its rows without it and the player's own card, side-game money and the
   * result priced a Best Ball ball at 85 while the board said 75. A row builder
   * that leaves it out no longer compiles.
   */
  sideAllowance: number | null;
}

/**
 * The frozen fact and the committee's figure without the side figure: what the
 * readers of the HANDICAP (`roundParStrokesOf`, `roundHandicapExactOf`) need.
 * Only a reader that prices a BALL takes a whole `RoundHandicapRow`.
 */
export type RoundHandicapFacts = Omit<RoundHandicapRow, "sideAllowance">;

/**
 * WHETHER A ROUND FROZE BEFORE THE ALLOWANCE WAS WRITTEN DOWN WITH IT (S7, 2026-12-06).
 *
 * The freeze keeps the course handicap and, since `RoundHandicap.frozenAllowance`,
 * the allowance the player's ball was recommended. A frozen row WITHOUT one was
 * frozen before that column existed — the same marker `frozenExact` and
 * `frozenParStrokes` use, and no date: a date in the code is the day it was
 * written, not the day it reached the club.
 *
 * Asked of the ROUND, not of one row: a round part-played under the old figure
 * keeps it for every side, and a player frozen into it later does not start a
 * second rule beside the first.
 */
export function roundFrozenBeforeSideAllowance(
  rows: Iterable<{ frozen?: number | null; frozenAllowance?: number | null }>,
): boolean {
  for (const r of rows) {
    if (typeof r.frozen === "number" && (r.frozenAllowance === null || r.frozenAllowance === undefined)) return true;
  }
  return false;
}

/**
 * THE STROKES FOR PLAYING TEES OF A HIGHER PAR, for one player in one round
 * (Rules of Handicapping 6.2b — see `roundPlayingHandicap` in `handicap.ts`).
 *
 * `live` is the field's own answer today, `CourseHandicaps.parStrokes(id)`.
 *
 * A ROUND THAT HAS FROZEN KEEPS WHAT IT FROZE, for the reason it freezes a
 * handicap at all: a tee moved on the roster next month must not re-score a
 * medal played last week. And a round frozen before 2026-10-13 froze none —
 * it was played and published without these strokes — so it reads nought and
 * keeps exactly the nets it was given. The fault is corrected from the next
 * round on, not by moving finishing places after the prize-giving.
 */
export function roundParStrokesOf(row: RoundHandicapFacts | null | undefined, live: number): number {
  if (row && typeof row.frozen === "number") {
    return typeof row.frozenParStrokes === "number" && Number.isFinite(row.frozenParStrokes) ? row.frozenParStrokes : 0;
  }
  return Number.isFinite(live) ? live : 0;
}

/**
 * Where one match says it was played. Both empty, or no match at all, is the round's own course. `courseKept` is REQUIRED: true
 * where the app wrote the course on a match already played (`Match.courseKept`), so a reader that forgot to select it would
 * price that match twice.
 */
export interface MatchPlace {
  courseId?: string | null;
  teeId?: string | null;
  courseKept: boolean;
}

/**
 * WHETHER A PLAYER'S FROZEN FIGURE IS WORKED AGAIN FOR ONE MATCH (PE design, 13 Dec 2026).
 *
 * A round freezes a COURSE Handicap, worked at the round's course. A match that names its own course or tees is played
 * at another, so its strokes are another number (Rules of Handicapping 6.1: the index, times that course's slope, plus
 * its rating less its par). What the freeze protects is the INDEX the player held when the round began (Rule 6.1a), and
 * that is what stays fixed: 15.2 v 9.6 is 6 strokes at home and 7 at the away course, before the round's first card and after.
 *
 * Not where the committee has given a figure: it is theirs, for the round, wherever the match is played. And not where the
 * round kept no index (frozen before A065): there is nothing to work from, and such a match keeps the round's figure.
 *
 * NOR WHERE THE COURSE WAS ONLY KEPT (`courseKept`, 19 Dec 2026): that match was played where the round froze, so the frozen
 * figure is the one it was played with. Worked again it followed the tees of today: 22 strokes off White became 29 when the
 * tournament's tees were changed to Blue afterwards, which a round with cards allows because the freeze protects it.
 *
 * NOR WHERE THE MATCH NAMES THE ROUND'S OWN COURSE AND NO TEES OF ITS OWN (n7, 22 Dec 2026). A pair says where it played, and
 * that is where the round froze: the figure frozen is the one it played off. Worked again, it read the tees of TODAY: Dan 8.1
 * froze at 5 off his flight's Red, his flight's tees were then taken off, and the match he was still to play gave him 8 off the
 * tournament's White. `roundCourseId` is the round's course (`courseIdPlayed` of the round), REQUIRED so no pricer forgets it.
 */
function workedAgainForMatch(
  row: RoundHandicapFacts | null | undefined,
  match: MatchPlace | null,
  roundCourseId: string | null,
): row is RoundHandicapFacts & { frozenIndex: number } {
  if (!match || (!match.courseId && !match.teeId)) return false;
  if (match.courseKept && !match.teeId) return false;
  if (!match.teeId && !!roundCourseId && match.courseId === roundCourseId) return false;
  if (!row || typeof row.frozen !== "number" || typeof row.override === "number") return false;
  return typeof row.frozenIndex === "number" && Number.isFinite(row.frozenIndex);
}

/** One player's row as ONE MATCH reads it: without the round's own course figures where the match is worked again. */
export function rowForMatch<R extends RoundHandicapFacts>(row: R | undefined, match: MatchPlace | null, roundCourseId: string | null): R | undefined {
  return row && workedAgainForMatch(row, match, roundCourseId) ? { ...row, frozen: null, frozenExact: null, frozenParStrokes: null } : row;
}

/**
 * WHO PLAYS A MATCH, AND OFF WHAT — the one question every pricer of a match asks before it works a Course Handicap
 * (`a-match-elsewhere-is-priced-one-way.test.ts` refuses one that does not): the stored result of singles and of sides, the
 * league table, the sides on a screen, the phone and Score entry, and the printed card.
 *
 * Both halves come back together, because either alone is wrong: `players` to hand to `roundCourseHandicaps`, each at the
 * index the round froze where the match is worked again, and `rowOf`, the rows to price with. A match that names
 * neither a course nor a set of tees (`null`, or both empty) gets back exactly what it gave.
 */
export function playersInMatch<P extends { id: string; handicap: number; handicapType?: string }, R extends RoundHandicapFacts>(
  players: readonly P[],
  rowOf: (playerId: string) => R | undefined,
  match: MatchPlace | null,
  /** The course the match's ROUND is played on (`courseIdPlayed` of the round), null where it names none. */
  roundCourseId: string | null,
): { players: P[]; rowOf: (playerId: string) => R | undefined } {
  return {
    players: players.map((p) => {
      const row = rowOf(p.id);
      return workedAgainForMatch(row, match, roundCourseId) ? { ...p, handicap: row.frozenIndex, handicapType: "18" } : p;
    }),
    rowOf: (playerId) => rowForMatch(rowOf(playerId), match, roundCourseId),
  };
}

/**
 * The index to freeze beside the course figure: the player's own, as an eighteen-hole index. Kept where the committee gave the
 * figure too: no match is priced from it there (`workedAgainForMatch`), and it is what parts him from a level player at a cut
 * (ruling 9), which an index changed afterwards must not move.
 */
export function indexToFreeze(player: { handicap: number; handicapType?: string }): number | null {
  return Number.isFinite(player.handicap) ? eighteenHoleFigure(player) : null;
}

/**
 * The figure an ALLOWANCE is taken of, for one player in one round.
 *
 * `roundHandicapOf` for the paths that go on to take 95%, 85% or a share of it:
 * the same three-way choice, answered before rounding. `memberExact` is
 * `CourseHandicaps.exact(id)`; with none in hand the whole number stands.
 */
export function roundHandicapExactOf(
  row: RoundHandicapFacts | null | undefined,
  member: number,
  memberExact?: number | null,
): number {
  return resolveRoundHandicap({
    frozen: row?.frozen,
    frozenExact: row?.frozenExact,
    override: row?.override,
    member,
    memberExact,
  }).exact;
}

/**
 * The value to freeze for a round that is about to receive its first card.
 *
 * Deliberately the same resolution the board was already using, so freezing
 * changes nothing about the round it freezes — it only stops it changing
 * later. A freeze that computed something different would silently re-score
 * the very card that triggered it.
 */
export function handicapToFreeze(input: Omit<RoundHandicapInput, "frozen" | "frozenExact">): number {
  return resolveRoundHandicap({ ...input, frozen: null, frozenExact: null }).handicap;
}

/**
 * The unrounded figure to freeze beside it, or null where there is none to keep.
 *
 * Null for a committee's figure — it IS a whole number — so a frozen row says
 * honestly which kind it is. The same resolution as `handicapToFreeze`, so the
 * pair always describe one handicap.
 */
export function exactHandicapToFreeze(input: Omit<RoundHandicapInput, "frozen" | "frozenExact">): number | null {
  const resolved = resolveRoundHandicap({ ...input, frozen: null, frozenExact: null });
  return resolved.exact === resolved.handicap ? null : resolved.exact;
}

/**
 * Whether a card counts as RETURNED — the event that freezes a round.
 *
 * A card row is not the same thing as a card. A cut writes an empty card for
 * every survivor so the round has a field, and score entry saves a partial one
 * hole by hole; neither is a score. Freezing on the row would freeze rounds
 * that have not been played, which is how an organizer fixing a handicap a
 * fortnight before the round is told they are too late.
 *
 * One stroke is enough. A player standing on the second tee has returned
 * nothing under the Rules, but the app has already put that hole on the board
 * and priced it off a handicap — and it is the pricing this protects.
 */
export function isReturnedCard(strokes: readonly (number | null)[]): boolean {
  return strokes.some((s) => typeof s === "number" && s > 0);
}

/**
 * The key for a (round, player) row, in the order the database's own unique
 * constraint uses.
 *
 * Exported so every screen and service that indexes these rows spells the key
 * the same way. Two maps keyed differently is how one reader ends up finding an
 * override the other misses.
 */
export function roundHandicapKey(stageId: string, playerId: string): string {
  return `${stageId}:${playerId}`;
}

/**
 * What an organizer is told when a round's handicaps have already been frozen.
 *
 * One sentence, in one place, so the screen and the action say the same thing —
 * and it says WHY rather than "not allowed". An organizer who reads "cards are
 * in" knows what to do next; one who reads a refusal tries again.
 */
export const FROZEN_HANDICAP_REFUSAL =
  "Cards are in for this round, so it keeps the handicaps it was scored against. Clear the round's scores to score it again.";

/**
 * Whether a round still accepts handicap changes.
 *
 * One reader, so the screen that hides the control and the action that refuses
 * the write cannot disagree — hiding a control stops nobody from calling the
 * action, and the two drifting apart is how an organizer gets a silent no.
 */
export function acceptsHandicapChange(hasReturnedCard: boolean): boolean {
  return !hasReturnedCard;
}
