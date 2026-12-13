/**
 * WHICH ROUND'S CARD MY CARD SHOWS, AND WHEN IT MOVES ON (H9 F1, 13 Dec 2026).
 *
 * The player's round moves on when their card is full and the next round is ready, and the page is drawn again by every
 * save. So the save of the 18th hole of Round 1 drew Round 2's heading over Round 1's scores, and Certify stored and signed
 * them as Round 2. A card is returned once its player has certified the hole scores (Rule 3.3b), and not before: so My card
 * stays on the last card the player began until it is signed, or until they choose the next one, or have begun it.
 *
 * `current` is the round the tournament is on for this player (`meFor`), which Today shows. It is never overtaken: no round
 * after it is offered.
 */
export type CardRound = {
  id: string;
  /** Takes scores: the committee has not closed it. */
  open: boolean;
  /** The player keeps a stroke card of their own in it. Not a side's card, and not one the organizer keeps. */
  ownCard: boolean;
  /** They have a score on it. */
  begun: boolean;
  /** Signed by the player, or approved by the committee. */
  signed: boolean;
};

/** The last round that `is`, or -1. */
const lastOf = (rounds: readonly CardRound[], is: (r: CardRound) => boolean): number =>
  rounds.reduce((found, r, i) => (is(r) ? i : found), -1);

export function cardRoundFor(input: {
  /** The rounds in the order they are played. */
  rounds: readonly CardRound[];
  current: string;
  /** The round the player pressed for, as the address has it. */
  asked: string | undefined;
}): {
  shown: string;
  /** The tournament's round for this player, where the card shown is an earlier one: offered, never moved to. */
  onward: string | null;
  /** An earlier card of theirs still to be signed. */
  unsigned: string | null;
} {
  const { rounds, current, asked } = input;
  const now = rounds.findIndex((r) => r.id === current);
  if (now < 0) return { shown: current, onward: null, unsigned: null };
  const reached = rounds.slice(0, now + 1);
  const waiting = (r: CardRound) => r.ownCard && r.open && r.begun && !r.signed;

  let at = reached.findIndex((r, i) => r.id === asked && (i === now || (r.ownCard && r.begun)));
  if (at < 0) {
    const lastBegun = lastOf(reached, (r) => r.ownCard && r.begun);
    at = lastBegun >= 0 && waiting(reached[lastBegun]) ? lastBegun : now;
  }
  const before = lastOf(reached.slice(0, at), waiting);
  return { shown: reached[at].id, onward: at < now ? current : null, unsigned: before >= 0 ? reached[before].id : null };
}

/** The words over each, and the button's. `signs` is false on a casual round, whose cards are never signed. */
export function otherRoundWords(
  kind: "onward" | "unsigned",
  input: { shown: string; other: string; shownSigned: boolean; signs: boolean },
): { text: string; press: string } {
  const { shown, other, shownSigned, signs } = input;
  if (kind === "unsigned") {
    return { text: signs ? `${other}: your card isn't signed yet.` : `${other}: your card is still open.`, press: `Open the ${other} card` };
  }
  return {
    text: signs && !shownSigned ? `This is your ${shown} card, and it isn't signed yet. ${other} is ready.` : `${other} is ready.`,
    press: `Open the ${other} card`,
  };
}
