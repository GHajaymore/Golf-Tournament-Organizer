/**
 * WHICH ROUND'S CARD MY CARD SHOWS, AND WHEN IT MOVES ON (H9 F1, 13 Dec 2026).
 *
 * The player's round moves on when their card is full and the next round is ready, and the page is drawn again by every
 * save. So the save of the 18th hole of Round 1 drew Round 2's heading over Round 1's scores, and Certify stored and signed
 * them as Round 2. A card is returned once its player has certified the hole scores (Rule 3.3b), and not before: so on the
 * day it is played, My card stays on the last card the player began until it is signed, or until they choose the next one,
 * or have begun it.
 *
 * ONLY ON ITS DAY (the review of #1777). In week 5 of a league, nine holes left over from week 2 took the page, and the
 * next score went on them; a player who never signs met last week's card every week. A card of another day, or of a round
 * nobody dated, never takes the page: this week's is shown, and the earlier one is named over it with the way to it. While
 * a player is ON a card the address names its round, so no save or signature moves them off it, whatever the day.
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
  /** Every hole of it is in: it can be signed. */
  finished: boolean;
  /** Its day of play is today, at the club. False where the round has no day. */
  playedToday: boolean;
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
  /** An earlier card of theirs not signed: the last they could sign now, or else the last they began. */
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
    at = lastBegun >= 0 && waiting(reached[lastBegun]) && reached[lastBegun].playedToday ? lastBegun : now;
  }
  const earlier = reached.slice(0, at);
  const toSign = lastOf(earlier, (r) => waiting(r) && r.finished);
  const before = toSign >= 0 ? toSign : lastOf(earlier, waiting);
  return { shown: reached[at].id, onward: at < now ? current : null, unsigned: before >= 0 ? reached[before].id : null };
}

/**
 * The words over each, and the button's. `finished` is of the card not signed (the one shown, or for `unsigned` the other):
 * a card with a hole missing cannot be signed, so nobody is asked to. `signs` is false on a casual round, never signed.
 */
export function otherRoundWords(
  kind: "onward" | "unsigned",
  input: { shown: string; other: string; shownSigned: boolean; finished: boolean; signs: boolean },
): { text: string; press: string } {
  const { shown, other, shownSigned, finished, signs } = input;
  const not = finished ? "isn't signed yet" : "isn't finished yet";
  if (kind === "unsigned") {
    return { text: signs ? `${other}: your card ${not}.` : `${other}: your card is still open.`, press: `Open the ${other} card` };
  }
  return {
    text: signs && !shownSigned ? `This is your ${shown} card, and it ${not}. ${other} is ready.` : `${other} is ready.`,
    press: `Open the ${other} card`,
  };
}

/**
 * AN EARLIER CARD NOT SIGNED, NAMED WITH THE WAY TO IT: over the page on My card, whatever that page holds, and on Today.
 * Today asks only for what the player can do now, so only for a card with every hole in. Null where there is nothing to say.
 */
export function earlierCard(
  left: { stageId: string; name: string; finished: boolean } | null,
  on: "today" | "my card",
  signs: boolean,
): { text: string; press: string; href: string } | null {
  if (!left || (on === "today" && !(left.finished && signs))) return null;
  const words = otherRoundWords("unsigned", { shown: "", other: left.name, shownSigned: false, finished: left.finished, signs });
  return { text: words.text, press: on === "today" ? "Check it and sign it" : words.press, href: `/me/card?round=${encodeURIComponent(left.stageId)}` };
}
