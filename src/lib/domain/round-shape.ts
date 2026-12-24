import { isHeadToHead, isKnockoutRound } from "@/lib/stage-types";
import { lookupFormat } from "@/lib/formats";
import { isLaunched } from "./lifecycle-state";

/**
 * A round's TYPE and its FORMAT, disagreeing about whether anybody plays
 * anybody.
 *
 * Two settings on one round, and they answer different questions:
 *
 *   `Stage.type`    Round Robin, Stroke Play Round, Bracket… — whether the
 *                   scheduler draws opponents. `isHeadToHead` says which.
 *   `Stage.format`  Match Play, Stroke Play, Four-Ball… — how a hole is
 *                   scored once they are out there.
 *
 * Most pairs are fine and several are deliberate: a FOUR-BALL is played as a
 * match between two pairs and equally as a better-ball medal, and only the
 * type says which. That is the design, not an ambiguity to be resolved here,
 * and it is why this rule covers less than it could.
 *
 * WHAT IT DOES COVER is the half that is never a judgement call. Match Play
 * and a Nassau are decided hole by hole against an opponent, so a round with
 * no opponents cannot produce a result. Stroke play and the two Stablefords
 * are decided by a card, so drawing opponents produces a schedule of matches
 * nobody plays.
 *
 * MEASURED, not reasoned about. On 2026-09-10 a charity day was created from
 * its own template through the ordinary flow, eight players entered, flights
 * generated — and the app drew TWELVE head-to-head matches for a Stableford
 * outing. `stage-types.ts` has described that exact failure since the medal
 * round was added ("a round robin set to Stroke Play, which generated a full
 * set of pairings for a round in which nobody plays anybody"), and
 * `createEvent` quotes it back when explaining why "Start from scratch" no
 * longer defaults a round. Two named templates were still doing it.
 *
 * It is not only a stray schedule. `/me/card` reads `generatesPairings` to
 * decide whether a player owns their own card, so every player on that
 * charity day — a template that turns player self-scoring ON — was told
 * "Round Robin is match play, so your score is recorded against your opponent
 * rather than as your own card". The one screen they were meant to use.
 */

export interface RoundShapeMismatch {
  /** What is wrong, in the words the screen should use. Every door refuses with exactly this. */
  message: string;
  /**
   * What the round's own card adds after `message`: the way out, said where the secretary changes it, or "" when
   * the message already says it. Only the card says it; a door's refusal is the message alone.
   */
  onCard: string;
}

/**
 * A PAIRS KNOCKOUT IS REFUSED UNTIL A REAL PAIRS DRAW EXISTS (product ruling, 22 Dec 2026).
 *
 * The draw seats single players, never sides, so a Bracket in a format played by sides (Four-Ball, Rule 23;
 * Foursomes, Rule 22; the Committee's team forms) can draw two partners against each other. Asked here, so the
 * picker, every server door, the round's card and Publish say the same words. A round robin, a cup session and
 * a single match are not draws of single players and keep every side format.
 */
export const PAIRS_KNOCKOUT_REFUSAL =
  "Pairs knockouts are not ready yet: the draw could put two partners against each other. Use Match Play for a knockout of single players.";

/** What a pairs knockout's own round card adds: the way out, before Publish refuses it. */
const PAIRS_KNOCKOUT_ON_CARD = "Change this round to Match Play before you publish.";

/**
 * Whether this round is a knockout played by sides: the pairs-knockout half of `roundShapeMismatch`, exported so
 * Publish can say which rounds it is about. The catalogue's own lookup (any spelling), and its own side size.
 */
export function isPairsKnockout(type: string, format: string): boolean {
  return isKnockoutRound(type) && (lookupFormat(format)?.sideSize ?? 1) > 1;
}

/**
 * THE DRAW'S BACKSTOP FOR A PAIRS KNOCKOUT (product ruling, 22 Dec 2026, section 3). The draw seats single players, and
 * the first result freezes it, so a knockout played by sides (`isPairsKnockout`, the one rule) takes no result while it
 * is unpublished: Publish refuses it first, and this is the door behind. One published before the ruling is not touched.
 * Asked by the one write of a first result, under the event's lock (`tieWriteUnderLock`), and by `setBracketWinner`,
 * which asks it only of a winner being recorded or changed: taking a result back is never refused.
 */
export function pairsDrawRefusal(state: { event: { status: string }; stages: readonly { type: string; format: string }[] }): string | null {
  return !isLaunched(state.event.status) && state.stages.some((s) => isPairsKnockout(s.type, s.format)) ? PAIRS_KNOCKOUT_REFUSAL : null;
}

/** Formats that cannot be scored without an opponent. */
const NEEDS_OPPONENT = new Set(["match", "nassau"]);

/**
 * Formats that are scored from a card and nothing else.
 *
 * Team engines are deliberately absent: a four-ball is a match or a medal
 * depending on the type, which is the whole reason the type exists.
 *
 * Skins too (2026-10-16): a skin is won by the lowest score on a hole across
 * every card in the pot, so a knockout or a round robin of skins draws matches
 * that decide nothing. It was "no opinion" here, and so the Bracket's format
 * list offered it.
 */
const NEEDS_CARD = new Set(["stroke", "stableford", "modified-stableford", "skins"]);

/**
 * Whether this round's type and format can produce a result together.
 *
 * Null when they can, which is the ordinary case and the answer for every
 * combination this cannot be certain about.
 */
export function roundShapeMismatch(type: string, format: string): RoundShapeMismatch | null {
  // `lookupFormat`, not `findFormat`: the latter falls back to GOLF_FORMATS[0]
  // — Match Play — so an unrecognised name would be judged as a match format
  // and refused for having no opponent. Unknown means no opinion.
  const engine = lookupFormat(format)?.engine;
  if (!engine) return null;
  const headToHead = isHeadToHead(type);

  if (isPairsKnockout(type, format)) {
    return { message: PAIRS_KNOCKOUT_REFUSAL, onCard: PAIRS_KNOCKOUT_ON_CARD };
  }

  if (headToHead && NEEDS_CARD.has(engine)) {
    return {
      message:
        `${format} is scored from each player's card, and ${type} draws a full set of pairings — ` +
        `so this round schedules matches nobody plays, and a player's own card screen tells them ` +
        `their score belongs to an opponent. Use a Stroke Play Round.`,
      onCard: "",
    };
  }

  if (!headToHead && NEEDS_OPPONENT.has(engine)) {
    return {
      message:
        `${format} is decided hole by hole against an opponent, and ${type} draws none — ` +
        `so there is nothing for this round to be scored against.`,
      onCard: "",
    };
  }

  return null;
}
