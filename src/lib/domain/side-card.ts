import { boardRulesFor, type BoardRules } from "./board-rules";
import { netCountbackMethodFor, type NetCountbackMethod } from "./stroke-countback";
import { findFormat, needsTeams } from "../formats";
import { effectiveCountBest } from "../round-allowance";
import { isHeadToHead } from "../stage-types";
import { holesPlayed } from "./handicap";
import { oneCardPerSide } from "./team-entry";
import { isStablefordRound } from "./week-basis";

/**
 * WHAT A SIDE'S CARD AMOUNTS TO: how far round it is, whether it is in, and whether it is a SCORE for the round.
 *
 * The one answer (12 Dec 2026), asked by the team board (`services/teams.ts`, which every board, sheet, report,
 * share card and phone reads) and by the round's progress (`roundProgress`, which decides FINAL and "Every side's
 * card is in"). Each used to count for itself, and they disagreed on one closed round: the team board put a side
 * with seventeen holes 1st on 65 while the round line named the side that went round in 71.
 *
 * THE RULES, for a round of strokes:
 *   - a side holes out at every hole or it has no score for the round (Rule 3.3c). In foursomes, greensomes and a
 *     scramble that is the side's one ball (Rule 22.2); in four-ball at least one partner must hole out at each
 *     hole (Rule 23.2b), so a partner's own blank is a pick-up the other's ball covers;
 *   - where the committee counts the best two or three balls, the side's score at a hole IS those balls. One ball
 *     short there is no score there, and adding the balls that are in makes a lower total than was ever returned.
 *
 * STABLEFORD is different: a hole without a score is a hole of no points and the card stands (Rule 21.1b), for a
 * side as for a player (Rule 23.2). Seventeen holes of points are a return and are ranked on the points.
 *
 * A round of MATCHES is decided on its matches, never on these cards, so nothing here refuses one a score.
 *
 * `a-short-side-has-no-score.audit.test.ts` holds every reader to it; `matrix.test.ts` sweeps it.
 */
export interface SideRound {
  type: string;
  format: string;
  scoringBasis: string | null | undefined;
  /** The committee's "Scores are entered as" (`Stage.scoreInput`): a gross two-ball round may keep one card a side. */
  scoreInput: string | null | undefined;
  /** The stored count (`Stage.countBest`), 0 where nothing was said. */
  countBest: number;
  holes: number | null | undefined;
}

export interface SideCardState {
  /** Holes with any ball holed: the live "thru", and "has this side started". */
  begun: number;
  /** Holes where every ball the side's score is made of is holed. Never more than `begun`. */
  complete: number;
  /**
   * NOTHING MORE IS COMING. Every hole holds all the balls that can still count, so a partner who has withdrawn is
   * not waited for. It is NOT "this card is a score": see `holdsAScore`.
   */
  cardIn: boolean;
  /**
   * HOLES THE SIDE HAS NO SCORE ON YET, by number, where its score must be on every hole: some of the balls it is made of
   * are in and not all, or nobody holed out and the side has played on. They are in no total, and a live board says which
   * they are. A blank that may be a hole not yet played is never listed: the longest run of blanks round the course (a
   * shotgun side starts anywhere) is the part still to come.
   */
  notCounted: number[];
  /** The card is a score for this round: every hole complete on strokes, any hole at all on Stableford. */
  holdsAScore: boolean;
}

/** Whether a side owes a score at EVERY hole: strokes do, Stableford and a round of matches do not. */
export function aSideOwesEveryHole(round: Pick<SideRound, "type" | "format" | "scoringBasis">): boolean {
  return !isHeadToHead(round.type) && !isStablefordRound(round.scoringBasis, round.format);
}

/**
 * HOW MANY BALLS MAKE THE SIDE'S SCORE AT A HOLE. One for a shared ball, for a two-ball round kept on one card a
 * side, for Stableford and for a match; otherwise the round's count, never more than the side was DRAWN with (a side
 * of two on a best-three round counts its two, as its allowance is worked: `bestBallFiguresBySize`). A partner who
 * has since withdrawn still belongs to the side as drawn, so a pair on a best-two round that lost one at the turn
 * has no score for the round.
 */
export function ballsInASidesScore(round: SideRound, drawn: number): number {
  if (!aSideOwesEveryHole(round)) return 1;
  if (findFormat(round.format).ball === "single" || oneCardPerSide(round.format, round.scoreInput, round.scoringBasis ?? "")) return 1;
  const counted = effectiveCountBest(round.format, round.countBest);
  return drawn > 0 ? Math.min(counted, drawn) : counted;
}

/**
 * HOW MANY BALLS MUST BE IN BEFORE A HOLE IS ADDED TO THE SIDE'S TOTAL (ruling 3, 12 Dec 2026): as many as make its
 * score there. One ball of a best two is not the side's score at the hole, so the hole waits for the other, or is
 * marked as having none, and adds nothing meanwhile; it was added up with whatever was in, which made a lower total
 * than anybody returned. The one figure `aggregateTeamCard` is told, so the board and the card cannot count it two ways.
 * An event completed before the line keeps the old sum: any ball at all (`BoardRules`).
 */
export function ballsAHoleNeeds(round: SideRound, drawn: number, rules: BoardRules): number {
  return rules === "as-published" ? 1 : ballsInASidesScore(round, drawn);
}

/**
 * HOW A NET CARD ON THIS ROUND IS COUNTED BACK: the event's method for a player (`netCountbackMethodFor`), and for a side
 * that plays ONE ball (foursomes, greensomes, a scramble), which has one handicap like a player: half of it off the last
 * nine, a third off the last six, a sixth, an eighteenth (Committee Procedures 5A(6)). Its net was read hole by hole, so a
 * side off 13 level with one off 12 lost a tie on 30 against 30 that the fractions settle 29.5 against 30. Where each
 * partner plays a ball the strokes belong to the ball that counted, and the net stays hole by hole. An event completed
 * before the line keeps hole by hole for every side (`BoardRules`).
 */
export function netCountbackMethodOn(
  event: { createdAt: Date | null | undefined; status: string; completedAt: Date | null },
  format: string,
): NetCountbackMethod {
  if (!needsTeams(format)) return netCountbackMethodFor(event.createdAt);
  if (findFormat(format).ball !== "single" || boardRulesFor(event) === "as-published") return "hole-by-hole";
  return netCountbackMethodFor(event.createdAt);
}

/**
 * The state of one side's card, off the cards it filed for the round. `members` is the side as drawn, `left` true
 * for a partner who has left the field by either route. A card filed by somebody no longer on the side is not read,
 * as the board does not read it; nor is a partner's own card where the round keeps one card a side.
 */
export function sideCardState(
  round: SideRound,
  members: ReadonlyArray<{ playerId: string; left: boolean }>,
  filed: ReadonlyArray<{ playerId: string; strokes: ReadonlyArray<number | null | undefined> }>,
): SideCardState {
  const holes = holesPlayed(round.holes);
  const oneCard = findFormat(round.format).ball === "single" || oneCardPerSide(round.format, round.scoreInput, round.scoringBasis ?? "");
  const owners = oneCard ? [""] : members.map((m) => m.playerId);
  const holed = (playerId: string, hole: number): boolean =>
    filed.some((c) => c.playerId === playerId && typeof c.strokes[hole] === "number" && Number.isFinite(c.strokes[hole]));
  const need = ballsInASidesScore(round, members.length);
  const stillPlaying = members.filter((m) => !m.left).length;
  const nobodyLeft = members.length > 0 && stillPlaying === 0;
  // What can still be waited for at a hole: the counting balls, less what a departed partner will never add.
  const coming = oneCard || members.length === 0 ? need : Math.max(1, Math.min(need, stillPlaying));
  let begun = 0;
  let complete = 0;
  let asFarAsItGoes = 0;
  const ballsIn: number[] = [];
  for (let h = 0; h < holes; h += 1) {
    const balls = owners.filter((id) => holed(id, h)).length;
    ballsIn.push(balls);
    if (balls > 0) begun += 1;
    if (balls >= need) complete += 1;
    if (balls >= coming) asFarAsItGoes += 1;
  }
  return {
    begun,
    complete,
    cardIn: begun > 0 && (nobodyLeft || asFarAsItGoes >= holes),
    notCounted: aSideOwesEveryHole(round) && begun > 0 ? holesNotCounted(ballsIn, need) : [],
    holdsAScore: aSideOwesEveryHole(round) ? complete >= holes : begun > 0,
  };
}

/** See `SideCardState.notCounted`: `balls` is how many are in at each hole, `need` how many make the side's score. */
function holesNotCounted(balls: readonly number[], need: number): number[] {
  const n = balls.length;
  const start = balls.findIndex((b) => b > 0);
  const runs: number[][] = [];
  let run: number[] = [];
  // Once round from a hole that was begun, so a run of blanks over the eighteenth and the first is one run.
  for (let k = 0; k <= n; k += 1) {
    const h = (start + k) % n;
    if (balls[h] === 0) run.push(h);
    else if (run.length > 0) {
      runs.push(run);
      run = [];
    }
  }
  const toCome = Math.max(0, ...runs.map((r) => r.length));
  const passed = runs.filter((r) => r.length < toCome).flat();
  return [...passed, ...balls.flatMap((b, h) => (b > 0 && b < need ? [h] : []))].map((h) => h + 1).sort((a, b) => a - b);
}

/**
 * IS THIS SIDE WITHOUT A SCORE FOR THE ROUND, so that it holds no place and no total?
 *
 * Asked only once no more is coming: the committee has closed the round or completed the tournament (`cardsReturned`),
 * or the side's own card is as full as it will get (`cardIn`). Before that a short card is a card still in play,
 * "thru 12", and keeps its provisional place.
 *
 * A side that never went out in a round others played, now closed (`missedARoundPlayed`), has no score for it either
 * (Rule 3.3a: the winner completes ALL the rounds). Its place on that round was always empty; this is what stops a
 * pairs total being added up over fewer rounds than the pair beside it.
 *
 * `rules` is REQUIRED (ruling 1, `boardRulesFor`): in an event completed before the line no side was asked this, and a
 * short side keeps the place it was published on.
 */
export function sideHasNoScore(
  round: Pick<SideRound, "type" | "format" | "scoringBasis">,
  side: SideCardState,
  when: { cardsReturned: boolean; missedARoundPlayed: boolean; rules: BoardRules },
): boolean {
  if (when.rules === "as-published") return false;
  if (!aSideOwesEveryHole(round) || side.holdsAScore) return false;
  return side.begun > 0 ? when.cardsReturned || side.cardIn : when.missedARoundPlayed;
}
