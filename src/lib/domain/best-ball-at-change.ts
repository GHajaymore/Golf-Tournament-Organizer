import { isHeadToHead } from "../stage-types";
import { BEST_BALL_BEFORE_PER_SIDE, BEST_BALL_KEPT, BEST_BALL_MOVED, bestBallFiguresBySize } from "../round-allowance";

/**
 * AN EVENT UNDER WAY WHEN BEST BALL WENT PER SIDE KEEPS ITS STARTING FIGURE (Golf Product Lead ruling 9,
 * 9 Dec 2026) — what the organizer is told, and which rounds the committee's one press moves.
 *
 * The allowance is a term of the competition and belongs to the committee. A 36-hole event with round 1
 * played at 85% must not play round 2 at 75% because a release landed between the rounds; a lower allowance
 * favours the low handicaps and moves the balance of an aggregate or a league table. So migration A061 marked,
 * once, every unplayed Best Ball round of an event under way (any round of it played, in any format) "kept" (it
 * plays 85%, 90% in a match:
 * `roundKeepsTheFigureItBeganAt`), and every Best Ball round of an event with nothing played "moved" (it takes
 * the per-side figure). Following the Rules is still offered, as the committee's decision and never as ours:
 *
 *   kept   "This event keeps 85% for its remaining Best Ball rounds, the figure it started at. The Rules'
 *          figure is 75% for sides of 4 with 1 ball counting."   [Use the Rules' figure from Round 2]
 *   moved  "Best Ball handicaps now follow the Rules: 75% for sides of 4 with 1 ball counting. It was 85%. If
 *          you have handed out the rules sheet, print it again."   [Keep 85%]
 *
 * Neither is a What's next job; both are notices on the Rounds screen. A round whose figure would not change
 * (a four counting two at stroke play is 85% either way; a four in a match is 90% either way) says nothing,
 * and a round with the committee's own figure says nothing, because that figure wins flat.
 *
 * Pure: the service (`services/best-ball-at-change.ts`) reads the rounds, this decides. The figures are asked of
 * `bestBallFiguresBySize` and `BEST_BALL_BEFORE_PER_SIDE` and of nothing else, so no second table exists here.
 */

/** One Best Ball round of the event, as the notice and the press need it. In play order. */
export interface BestBallRoundAtChange {
  id: string;
  /** "Round 2", or "Week 2" in a club league (`roundOrWeekLabel`). */
  label: string;
  /** The stage type: a head-to-head round began at 90, any other at 85. */
  type: string;
  /** The round's EFFECTIVE count (`effectiveCountBest`). */
  countBest: number;
  /** The committee's own figure, 0 for none (`Stage.handicapAllowance`). */
  handicapAllowance: number;
  /** `Stage.bestBallAtChange`: "kept", "moved" or "". */
  atChange: string;
  /** Any result in it: a frozen row, a returned card, a match hole decided or a forfeit. */
  played: boolean;
  /** The size of each side as drawn; empty before the sides are drawn. */
  sizes: readonly number[];
}

export interface BestBallChangeNotice {
  kind: "kept" | "moved";
  /** One line, what the notice is about. */
  title: string;
  /** The notice's words, exactly. */
  text: string;
  /** The one press it offers. */
  press: string;
  /** The rounds the press would change. */
  roundIds: string[];
}

/** The figure a Best Ball round played at before it was worked per side: 85, or 90 in a match. */
export function figureItBeganAt(type: string): number {
  return isHeadToHead(type) ? BEST_BALL_BEFORE_PER_SIDE.match : BEST_BALL_BEFORE_PER_SIDE.stroke;
}

/** Each size of side the round has, with its per-side figure, largest side first. */
function figuresBySize(r: BestBallRoundAtChange): { size: number; counting: number; pct: number; rules: boolean }[] {
  return bestBallFiguresBySize(r.sizes, r.countBest, isHeadToHead(r.type));
}

/** Whether moving the round to its per-side figure would change any side's handicap. Unknown sides: it may. */
function wouldChange(r: BestBallRoundAtChange): boolean {
  const figures = figuresBySize(r);
  if (figures.length === 0) return true;
  return figures.some((f) => f.pct !== figureItBeganAt(r.type));
}

/** "75% for sides of 4 with 1 ball counting", or one clause per size of side. Empty before the draw. */
export function perSideFiguresSaid(r: BestBallRoundAtChange): string {
  return figuresBySize(r)
    .map((f) => `${f.pct}% for sides of ${f.size} with ${f.counting} ${f.counting === 1 ? "ball" : "balls"} counting`)
    .join(", ");
}

/** "85%", or "85% (90% in a match)" where the rounds began at both. */
function beganAtSaid(rounds: readonly BestBallRoundAtChange[]): string {
  const figures = [...new Set(rounds.map((r) => figureItBeganAt(r.type)))].sort((a, b) => a - b);
  return figures.length === 1 ? `${figures[0]}%` : `${BEST_BALL_BEFORE_PER_SIDE.stroke}% (${BEST_BALL_BEFORE_PER_SIDE.match}% in a match)`;
}

/** The second sentence of the "kept" notice: what the per-side figure would be, and whose it is. */
function rulesFigureSentence(r: BestBallRoundAtChange): string {
  const figures = figuresBySize(r);
  if (figures.length === 0) return "The Rules' figure depends on the size of each side and how many balls count.";
  const said = perSideFiguresSaid(r);
  if (figures.every((f) => f.rules)) return `The Rules' figure is ${said}.`;
  if (figures.every((f) => !f.rules)) return `The figure for its sides is ${said}, a club convention where the Rules give none.`;
  return `The figure for its sides is ${said}: the Rules' where they give one, a club convention where they do not.`;
}

/**
 * THE ROUNDS THE PRESS "Use the Rules' figure" MOVES: every round still kept at the figure the event began at
 * that has not been played. A played round is never touched: it keeps the figure it was played at.
 */
export function roundsToMoveToTheRules(rounds: readonly BestBallRoundAtChange[]): BestBallRoundAtChange[] {
  return rounds.filter((r) => r.atChange === BEST_BALL_KEPT && !r.played);
}

/**
 * THE ROUNDS THE PRESS "Keep 85%" KEEPS: an event with nothing played, whose rounds were set up at 85% (90%)
 * and moved by the release. None once a Best Ball round of the event has been played — that round was played
 * at the new figure, and keeping 85% for the rest would itself change the terms mid-event.
 */
export function roundsToKeepAtTheFigureTheyBeganAt(rounds: readonly BestBallRoundAtChange[]): BestBallRoundAtChange[] {
  if (rounds.some((r) => r.played)) return [];
  return rounds.filter((r) => r.atChange === BEST_BALL_MOVED);
}

/**
 * THE ONE NOTICE THE ROUNDS SCREEN SHOWS, or null. `league` words the rounds as a season's weeks. A round that
 * would not change, or carries the committee's own figure, is not a reason to show anything.
 */
export function bestBallChangeNotice(rounds: readonly BestBallRoundAtChange[], league: boolean): BestBallChangeNotice | null {
  const what = league ? "league" : "event";
  const kept = roundsToMoveToTheRules(rounds).filter((r) => r.handicapAllowance === 0 && wouldChange(r));
  if (kept.length > 0) {
    const first = kept[0];
    const began = beganAtSaid(kept);
    return {
      kind: "kept",
      title: `This ${what} keeps ${began} for Best Ball`,
      text: `This ${what} keeps ${began} for its remaining Best Ball ${league ? "weeks" : "rounds"}, the figure it started at. ${rulesFigureSentence(first)}`,
      press: `Use the Rules' figure from ${first.label}`,
      roundIds: roundsToMoveToTheRules(rounds).map((r) => r.id),
    };
  }
  const moved = roundsToKeepAtTheFigureTheyBeganAt(rounds).filter((r) => r.handicapAllowance === 0 && r.sizes.length > 0 && wouldChange(r));
  if (moved.length > 0) {
    const first = moved[0];
    const began = beganAtSaid(moved);
    const allRules = figuresBySize(first).every((f) => f.rules);
    return {
      kind: "moved",
      title: allRules ? "Best Ball handicaps now follow the Rules" : "Best Ball handicaps are now set for each side",
      text: `${allRules ? "Best Ball handicaps now follow the Rules" : "Best Ball handicaps are now set for each side"}: ${perSideFiguresSaid(first)}. It was ${began}. If you have handed out the rules sheet, print it again.`,
      press: `Keep ${began}`,
      roundIds: roundsToKeepAtTheFigureTheyBeganAt(rounds).map((r) => r.id),
    };
  }
  return null;
}

/** Said when the press finds no round to move (another organizer pressed first, or the round has been played). */
export const NOTHING_TO_MOVE = "No Best Ball round of this event is waiting to move to the Rules' figure.";
/** Said when "Keep" finds nothing to keep: a round has been played at the new figure, or nothing was moved. */
export const NOTHING_TO_KEEP =
  "A Best Ball round of this event has been played at the new figure, or none was moved, so there is nothing to keep.";

/** Said after "Use the Rules' figure": from which round, at what, and that nothing played moved. */
export function movedToTheRulesSaid(moved: readonly BestBallRoundAtChange[]): string {
  if (moved.length === 0) return NOTHING_TO_MOVE;
  const figures = perSideFiguresSaid(moved[0]);
  return `From ${moved[0].label}, Best Ball handicaps follow the Rules${figures ? `: ${figures}` : ", side by side"}. Rounds already played keep the figure they were played at.`;
}

/** Said after "Keep 85%". */
export function keptAtTheFigureSaid(kept: readonly BestBallRoundAtChange[]): string {
  if (kept.length === 0) return NOTHING_TO_KEEP;
  return `Best Ball rounds keep ${beganAtSaid(kept)}, the figure this event was set up with.`;
}

/** Which press the committee's record is of: to the Rules' figure, or kept at the figure the rounds began at. */
export const BEST_BALL_TO_THE_RULES = "rules";

/**
 * The committee's record of the press: which rounds, from what, to what. Filed as `round.recomputed`, the heading for
 * "a term of a round changed", beside a changed allowance.
 */
export function bestBallChangeAuditLine(
  kind: typeof BEST_BALL_TO_THE_RULES | typeof BEST_BALL_KEPT,
  rounds: readonly BestBallRoundAtChange[],
): string {
  const labels = rounds.map((r) => r.label).join(", ");
  const began = beganAtSaid(rounds);
  return kind === BEST_BALL_TO_THE_RULES
    ? `Best Ball: ${labels} moved from ${began} to the Rules' figure for each side`
    : `Best Ball: ${labels} kept at ${began}, the figure the event was set up with`;
}
