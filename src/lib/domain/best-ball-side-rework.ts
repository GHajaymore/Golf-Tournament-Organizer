import { isHeadToHead } from "../stage-types";
import { bestBallFigureWhose, keptFigureLine, shapeFigureWhereKept, sideShapeSaid } from "../round-allowance";

/**
 * "RE-WORK THIS SIDE'S ALLOWANCE" (F-1515-2; PE design of 10 Dec 2026, Golf Pro check of 10 Dec, owed item 2).
 *
 * A Best Ball side that has BEGUN keeps the figure it began at (golfpro-f1515-1): a lone member who saves hole 1
 * before the desk has typed his three partners freezes the side at a side of one's figure, and the four then plays
 * 85 where a four counting one is Appendix C's 75 — six strokes over every other four. The app cannot tell that
 * case from a three that truly played holes as a three, so it never re-prices on its own. The handicap strokes are
 * the Committee's to get right (Rule 3.3b(4)) and a committee's own error may be corrected (Rule 20.2d): this is
 * the committee's press. It writes the figure for the side's shape AS DRAWN NOW on every frozen member's row of
 * that one round. Nothing else moves: gross is untouched, net is worked at read from the row.
 *
 * Whether a side holds a figure other than its shape's is asked of `keptFigureLine` (the join's own comparison,
 * `round-allowance.ts`) for each figure its frozen members hold, so the join's notice, the team row's line, the
 * button and the action cannot disagree about which side keeps another figure. Null where it says nothing: any
 * format but Best Ball, a committee's flat figure, a round kept at the figure it began at (`pinned`), no frozen
 * member, or every held figure the shape's.
 *
 * Pure: the service (`services/round-handicap.ts`, `sideReworksOn` / `reworkSide`) reads the round, this decides
 * and words. The action is `reworkSideAllowance` (`actions/teams.ts`).
 */

/** The round as the re-work needs it. `countBest` is the EFFECTIVE count (`effectiveCountBest`). */
export interface SideReworkRound {
  format: string;
  type: string;
  scoringBasis: string;
  countBest: number;
  handicapAllowance: number;
}

/** What re-working one side does. */
export interface SideRework {
  name: string;
  /** The side as drawn, every member, withdrawn or not: the size its figure is priced at. */
  size: number;
  /** The distinct figures its FROZEN members' rows carry now, lowest first. */
  from: number[];
  /** The figure for its shape now: what every frozen member's row is given. */
  to: number;
  /** The line the team row states while the gap stands (before the way out, which the screen adds). */
  kept: string;
}

const listed = (pcts: readonly number[]) =>
  pcts.length <= 1 ? `${pcts[0] ?? 0}%` : `${pcts.slice(0, -1).map((p) => `${p}%`).join(", ")} and ${pcts[pcts.length - 1]}%`;

/**
 * WHAT RE-WORKING THIS SIDE WOULD DO, or null where there is nothing to re-work. `held` is the figure on each of the
 * side's FROZEN members' rows (`RoundHandicap.frozenAllowance`), `pinned` is `roundKeepsTheFigureItBeganAt` for the
 * round. Every argument REQUIRED.
 *
 * A side whose members hold two figures (one side, two figures: a join that raced the press, or a draw that left
 * players at the no-side figure) is re-worked too, whichever figure is its shape's: after the press it holds one.
 */
export function sideRework(round: SideReworkRound, side: { name: string; size: number }, held: readonly number[], pinned: boolean): SideRework | null {
  const from = [...new Set(held)].sort((a, b) => a - b);
  const headToHead = isHeadToHead(round.type);
  for (const figure of from) {
    const line = keptFigureLine(round, side, figure, pinned);
    if (line === null) continue;
    const to = shapeFigureWhereKept(figure, side.size, round.countBest, headToHead);
    if (to === null) continue;
    const kept = from.length === 1 ? line : `${side.name}’s players hold ${listed(from)}. A ${sideShapeSaid(side.size, round.countBest, headToHead)} plays ${to}%.`;
    return { name: side.name, size: side.size, from, to, kept };
  }
  return null;
}

/** One side's line on Teams & pairs, and whether its "Re-work this side's allowance" is drawn (`sideReworkLinesFor`). */
export interface SideReworkLine {
  line: string;
  offered: boolean;
}

/**
 * The way out the team row adds to the line, where the press would be taken (Golf Product Lead and Golf Pro, 11 Dec
 * 2026). Both sentences every time: the app cannot tell a name put in the wrong side from a withdrawal (both are a
 * removal), nor a partner typed in late from one added during the round, so the words are true after a join, a removal
 * or both, and say when to leave it. What counts is who was ON THE SIDE when it started, not who was on the tee: Rule
 * 23.4 lets a partner arrive late, and his side plays its full shape’s figure throughout.
 */
export const REWORK_WAY_OUT =
  "If these were the side’s players when it started the round, re-work this side’s allowance, even if one of them arrived late. If a partner withdrew or a player was added to the side during the round, leave it: the side keeps its figure.";

/** Added to the confirm where the press GIVES strokes (the same ruling): the withdrawal is the case it must not reach. */
export const REWORK_GIVES_STROKES = "This gives the side more strokes. A side that lost a partner during the round keeps its figure.";

/** The button's words. */
export const REWORK_PRESS = "Re-work this side’s allowance";

/**
 * THE TEAM ROW'S LINE: the kept figure and the shape's, and the way out only where the press would be taken
 * (`offered`: staff, the round neither finished nor refused by the rounds rule, the tournament not completed). Where
 * the press would refuse, the line states the two figures and stops (Golf Pro, 4.4: it never points at a press that
 * refuses).
 */
export function reworkRowLine(plan: SideRework, offered: boolean): string {
  return offered ? `${plan.kept} ${REWORK_WAY_OUT}` : plan.kept;
}

const cardsWord = (cards: number) => `${cards} card${cards === 1 ? "" : "s"}`;

/**
 * Said in a re-work's confirm ONLY when the round holds a low net pot with a stake (T5): the pot is worked from the net
 * scores, and a re-work moves them. Nothing is said for a round with no such pot, so the line is never a guess.
 */
export interface StakedNetPots {
  lowNet: boolean;
  netSkins: boolean;
}
export const NO_STAKED_NET_POTS: StakedNetPots = { lowNet: false, netSkins: false };

/** The sentence, with its leading space; "" where the round has no such pot. */
export function netPotsMayChange({ lowNet, netSkins }: StakedNetPots): string {
  if (!lowNet && !netSkins) return "";
  return lowNet && netSkins
    ? " The low net and net skins pots with a stake on this round may change."
    : ` The ${lowNet ? "low net" : "net skins"} pot with a stake on this round may change.`;
}

/**
 * THE ONE CONFIRM, before the press writes: the side, both figures, whose the new one is, what happens to the cards
 * and that the board will change; and, where the new figure is higher than the one kept, that the side gains strokes
 * (`REWORK_GIVES_STROKES`). A side holding two figures gains only where none of its players comes down. `cards` is
 * THIS side's cards in the round, never the round's count.
 */
export function reworkAsk(
  round: SideReworkRound,
  plan: SideRework,
  cards: number,
  netPots: StakedNetPots,
): { headline: string; says: string; confirmLabel: string; keepLabel: string } {
  const headToHead = isHeadToHead(round.type);
  const stableford = /stableford/i.test(round.scoringBasis) || /stableford/i.test(round.format);
  const whose = bestBallFigureWhose(plan.size, round.countBest, headToHead, stableford);
  const shape = `a ${sideShapeSaid(plan.size, round.countBest, headToHead)}`;
  const says =
    cards > 0
      ? `${cardsWord(cards)} ${cards === 1 ? "is" : "are"} in for ${plan.name}. Its net scores will be worked again at ${plan.to}%, ${whose} for ${shape}. Gross scores stay as entered. The board will change.`
      : `${plan.name} has no card in yet. Its players will play ${plan.to}%, ${whose} for ${shape}. The board will change.`;
  const pot = netPotsMayChange(netPots);
  const gives = plan.to >= Math.max(...plan.from) ? ` ${REWORK_GIVES_STROKES}` : "";
  return { headline: `Re-work ${plan.name} at ${plan.to}%?`, says: `${says}${pot}${gives}`, confirmLabel: `Re-work at ${plan.to}%`, keepLabel: listed(plan.from) };
}

/** Said once the press is made: "Team 7 now plays 75%. 3 cards re-scored." */
export function reworkDone(plan: SideRework, cards: number): string {
  return cards > 0 ? `${plan.name} now plays ${plan.to}%. ${cardsWord(cards)} re-scored.` : `${plan.name} now plays ${plan.to}%.`;
}

/**
 * THE COMMITTEE'S RECORD (`recomputedLine` adds "after play", the cards and whose playing handicap moved; the audit
 * row holds who and when): the side, the figure it held, the figure it now plays, and its shape.
 */
export function reworkAuditLine(label: string, round: SideReworkRound, plan: SideRework): string {
  return `${label}: ${plan.name}’s allowance re-worked ${listed(plan.from)} → ${plan.to}% (${sideShapeSaid(plan.size, round.countBest, isHeadToHead(round.type))})`;
}

/** A finished round's handicaps, refused (the count's words for the same rule), said where the press was. */
export function reworkFinishedRefusal(label: string): string {
  return `${label} is finished, so its handicaps cannot change. Untick “This round is finished” on ${label} first.`;
}

/** A committee's flat figure wins where the ball is priced, so a side's own figure would change nothing anybody sees. */
export function reworkFlatRefusal(label: string, pct: number): string {
  return `${label} plays ${pct}% on every side, the figure you set. Change it on Rounds & formats.`;
}

/** A round kept at the figure it began at: every side plays that one figure, so no side has its own to re-work. */
export function reworkPinnedRefusal(label: string, pct: number): string {
  return `${label} keeps the figure it began at (${pct}%) on every side, so no side has a figure of its own to re-work.`;
}

export const REWORK_NOT_BEST_BALL = "Only a Best Ball round works its allowance by side.";
export const REWORK_NOT_A_SIDE = "That side isn’t in this round.";
/** Asked of a side with nothing to re-work (a second press, or the figures already agree): nothing was written. */
export const REWORK_NOTHING = "This side already plays the figure for its shape, so there is nothing to re-work.";
