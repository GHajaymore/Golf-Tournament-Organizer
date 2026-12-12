import { findFormat } from "../formats";
import { isHeadToHead } from "../stage-types";
import { STAKED_LOW_NET_MAY_CHANGE } from "./best-ball-side-rework";
import { BEST_BALL_BEFORE_PER_SIDE, bestBallFigureWhose, joinerFrozenAllowance, recommendedAllowance } from "../round-allowance";

/**
 * A BEST BALL ROUND'S COUNT CHANGED AFTER ITS FIRST CARD (Golf Product Lead ruling, point 5, 9 Dec 2026;
 * `gpl-ruling-best-ball-followups-9dec.md`, from the second read's point 5).
 *
 * On a Best Ball round the count IS what sets the allowance (Appendix C prices a shape: how many balls a side has
 * and how many count), so the count takes the allowance's row of the rounds rule (`domain/round-change.ts`):
 * open until the round has scores, then ONE confirm, then every ball in the round re-priced and the change written
 * to Recent changes; refused once the round is finished. Before this, the confirm promised a re-score and the
 * allowance stayed behind: a four frozen at best 1 (75%) changed to best 2 still played 75% on every ball while
 * the rules sheet said 85%, two answers on one round.
 *
 *   - Only the percentage moves. Each player's frozen course handicap stays as frozen; the re-price asks the one
 *     resolver the freeze asks (`joinerFrozenAllowance`), as if the first card had arrived now, so a side is priced
 *     at its shape as drawn now (a four that has lost a partner is the three it now is).
 *   - A figure the committee set by hand still wins and is not touched; the confirm says so.
 *   - A round playing the figure it began at (`roundKeepsTheFigureItBeganAt`) keeps it; the confirm says so.
 *   - Money is final-only, so nothing has been released on a round that is still open.
 *
 * Pure: the service (`services/round-handicap.ts`, `bestBallCountChange`) reads the round, this decides and words.
 */

/** One side of the round as the change needs it: its size as drawn and the figure its rows carry now. */
export interface CountChangeSide {
  size: number;
  /** The loader's figure for the side now (`sideAllowancesFor`: a frozen row's, then the shape's). */
  from: number;
}

/** What the change does to the round's figures. */
export interface CountChangePlan {
  /** The committee's own figure, 0 for none: it wins over every side's, before and after. */
  committee: number;
  /** The figure a round kept at what it began at plays (85, 90 in a match), or null where the sides' own figures apply. */
  pinned: number | null;
  /** Each different (size, figure now) among the sides, largest side first, with its figure after. */
  sides: { size: number; from: number; to: number; whose: string }[];
}

/**
 * THE FIGURE A SIDE'S ROWS ARE RE-PRICED AT: the figure the freeze would write for a side of this size at the
 * new count with nobody on it frozen yet (`joinerFrozenAllowance` with no partners), or null in a round kept at
 * the figure it began at (its rows keep the pin). The plan and the write both ask this, so the confirm cannot
 * name a figure the rows are not given. `countBest` is the NEW effective count. Every argument REQUIRED.
 */
export function repricedSideFigure(round: { format: string; type: string; countBest: number }, size: number, pinned: boolean): number | null {
  return joinerFrozenAllowance(round, [], pinned, size);
}

/**
 * THE ROWS THE RE-PRICE WRITES, AND THE FIGURE EACH TAKES: every FROZEN player of every side, at the figure for his
 * side's size as drawn now (`repricedSideFigure`); a frozen player on no side at the round's recommendation, as the
 * freeze gives him. Nothing in a round kept at the figure it began at (its rows keep the pin), and nothing for a
 * player not yet frozen: his first card freezes him at his side's figure, which is then the new one. `round.countBest`
 * is the NEW effective count. Every argument REQUIRED.
 */
export function repriceWrites(
  round: { format: string; type: string; countBest: number },
  sides: ReadonlyArray<ReadonlyArray<{ playerId: string }>>,
  frozenPlayerIds: readonly string[],
  pinned: boolean,
): { playerIds: string[]; figure: number }[] {
  if (pinned) return [];
  const frozen = new Set(frozenPlayerIds);
  const onSide = new Set(sides.flat().map((m) => m.playerId));
  const writes = sides
    .filter((s) => s.length > 0)
    .map((s) => ({ playerIds: s.map((m) => m.playerId).filter((id) => frozen.has(id)), figure: repricedSideFigure(round, s.length, false) ?? 0 }));
  writes.push({ playerIds: frozenPlayerIds.filter((id) => !onSide.has(id)), figure: recommendedAllowance(round.format, round.type) });
  return writes.filter((w) => w.playerIds.length > 0);
}

/** What the change will do, decided from the round and its sides as they stand. */
export function countChangePlan(
  round: { format: string; type: string; scoringBasis: string; handicapAllowance: number; pinned: boolean },
  sides: readonly CountChangeSide[],
  toCount: number,
): CountChangePlan {
  const headToHead = isHeadToHead(round.type);
  const stableford = /stableford/i.test(round.scoringBasis) || /stableford/i.test(round.format);
  const pinned = round.pinned ? (headToHead ? BEST_BALL_BEFORE_PER_SIDE.match : BEST_BALL_BEFORE_PER_SIDE.stroke) : null;
  const seen = new Map<string, CountChangePlan["sides"][number]>();
  for (const s of sides) {
    if (s.size <= 0 || seen.has(`${s.size}:${s.from}`)) continue;
    const to = repricedSideFigure({ format: round.format, type: round.type, countBest: toCount }, s.size, round.pinned) ?? pinned ?? s.from;
    seen.set(`${s.size}:${s.from}`, { size: s.size, from: s.from, to, whose: bestBallFigureWhose(s.size, toCount, headToHead, stableford) });
  }
  const ordered = [...seen.values()].sort((a, b) => b.size - a.size || a.from - b.from);
  return { committee: round.handicapAllowance > 0 ? round.handicapAllowance : 0, pinned, sides: ordered };
}

const cardsIn = (cards: number) => `${cards} card${cards === 1 ? " is" : "s are"} in.`;
const balls = (n: number) => `${n} ball${n === 1 ? "" : "s"}`;
const cardsWord = (cards: number) => `${cards} card${cards === 1 ? "" : "s"}`;

/** The handicap clause of the confirm: what happens to each side's figure. */
function handicapsSaid(plan: CountChangePlan): string | null {
  if (plan.sides.length === 0) return null;
  if (plan.sides.length === 1) {
    const s = plan.sides[0];
    return s.from === s.to ? `handicaps stay at ${s.to}%, ${s.whose} for sides of ${s.size}` : `handicaps move from ${s.from}% to ${s.to}%, ${s.whose} for sides of ${s.size}`;
  }
  const parts = plan.sides.map((s) =>
    s.from === s.to ? `stay at ${s.to}% for sides of ${s.size} (${s.whose})` : `move from ${s.from}% to ${s.to}% for sides of ${s.size} (${s.whose})`,
  );
  return `handicaps ${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The figure that stays put whatever the count, said as a sentence: the committee's, or the one the round began at. */
function heldSaid(plan: CountChangePlan): string | null {
  if (plan.committee > 0) return `Handicaps stay at ${plan.committee}%, the figure you set.`;
  if (plan.pinned !== null) return `Handicaps stay at ${plan.pinned}%, the figure this round began at.`;
  return null;
}

/**
 * THE ONE CONFIRM, before the press (the ruling's words): what is asked, what happens to the cards and to each
 * side's figure — both figures named — and that the board will change. One confirm, no extra screen.
 */
export function countChangeAsk(
  label: string,
  cards: number,
  fromCount: number,
  toCount: number,
  plan: CountChangePlan,
  lowNetStaked = false,
): { headline: string; says: string; confirmLabel: string; keepLabel: string } {
  const held = heldSaid(plan);
  const moves = held ? null : handicapsSaid(plan);
  const rescored = `Every card in ${label} will be re-scored with ${balls(toCount)} counting`;
  const middle = held ? `${rescored}. ${held}` : moves ? `${rescored}, and ${moves}.` : `${rescored}.`;
  return {
    headline: `Count best ${toCount} instead of best ${fromCount}?`,
    says: `${cardsIn(cards)} ${middle} The board will change.${lowNetStaked ? ` ${STAKED_LOW_NET_MAY_CHANGE}` : ""}`,
    confirmLabel: "Change and re-score",
    keepLabel: `best ${fromCount}`,
  };
}

/** The figures the round now plays, in a few words: "85%", or each by size of side. */
function figuresNow(plan: CountChangePlan): string {
  if (plan.committee > 0) return `${plan.committee}%`;
  if (plan.pinned !== null) return `${plan.pinned}%`;
  const bySize = [...new Map(plan.sides.map((s) => [`${s.size}:${s.to}`, s])).values()];
  if (new Set(bySize.map((s) => s.to)).size <= 1) return `${bySize[0]?.to ?? 0}%`;
  const parts = bySize.map((s) => `${s.to}% for sides of ${s.size}`);
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Said after the change was made on a round with cards: "Round 1 now counts best 2. 6 cards re-scored at 85%." */
export function countChangeDone(label: string, toCount: number, cards: number, plan: CountChangePlan): string {
  return `${label} now counts best ${toCount}. ${cardsWord(cards)} re-scored at ${figuresNow(plan)}.`;
}

/**
 * THE COMMITTEE'S RECORD (`recomputedLine` adds "after play", the cards and whose playing handicap moved; the
 * audit row holds who and when): the old count and figure, and the new.
 */
export function countChangeAuditLine(label: string, fromCount: number, toCount: number, plan: CountChangePlan): string {
  const counted = `${label}: count best ${fromCount} → best ${toCount}`;
  if (plan.committee > 0) return `${counted}; handicaps stay at ${plan.committee}%, the committee's figure`;
  if (plan.pinned !== null) return `${counted}; handicaps stay at ${plan.pinned}%, the figure the round began at`;
  if (plan.sides.length === 0) return counted;
  return `${counted}; handicaps ${plan.sides.map((s) => `${s.from}% → ${s.to}% for sides of ${s.size}`).join(", ")}`;
}

/** A finished round's count, refused (the ruling's words), said where the press was. */
export function countFinishedRefusal(label: string): string {
  return `${label} is finished, so its count cannot change. Untick “This round is finished” on ${label} first.`;
}

/**
 * WHICH DOOR A ROUND'S COUNT ASKS (Golf Product Lead ruling, 10 Dec 2026, "a Best Ball count under the 'rounds'
 * lock"). On a Best Ball round the count IS its allowance, and the allowance left the launch lock in J12 PR 7b
 * because launch invalidates no allowance; so a Best Ball count asks only what the allowance asks: completion
 * (`refuseIfCompleted(eventId, "rounds", …)`) and the rounds rule (`beforeTermChange`, kind `allowance`). Every other
 * format's count stays under the 'rounds' lock, refused from launch with the committee correction as its way out.
 * The action (`setStageCountBest`) and the Rounds screen (`RoundTeamScoring`) both ask this, so the control is never
 * drawn open over an action that refuses, nor shut over one that writes. `format` is the stored format or its name.
 */
export function countIsTheAllowance(format: string): boolean {
  return findFormat(format).name === "Best Ball";
}
