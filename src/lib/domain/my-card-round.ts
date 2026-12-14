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
 * `current` is the round this player is on (`meFor`), which Today shows. On another day it is never overtaken: no round after
 * it is offered.
 *
 * ON A DAY WITH SEVERAL ROUNDS EACH IS ONE PRESS FROM THE OTHERS (the review of #1785). A player who gave up at the 17th, or
 * whose phone died, asked for Round 2 and was sent back to Round 1, so his second round went on his first card. Any round of
 * today's that is open and his to play is opened when he asks for it, whichever way and whatever is on it, and is named.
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
  /** Every hole of it is in: it can be signed. For a round with no card of their own, their part of it is in. */
  finished: boolean;
  /** Its day of play is today, at the club. False where the round has no day. */
  playedToday: boolean;
  /** It is one of several rounds today, and theirs to play now: its field is settled, and they are in it. */
  alsoToday: boolean;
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
  /** The player's own round, where the card shown is an earlier one, or else the next of today's: offered, never moved to. */
  onward: string | null;
  /** An earlier card of theirs not signed: the last they could sign now, or else the last they began. */
  unsigned: string | null;
  /** An earlier round of today's with nothing of theirs on it, or their part of it not in: the way back. */
  back: string | null;
} {
  const { rounds, current, asked } = input;
  const now = rounds.findIndex((r) => r.id === current);
  if (now < 0) return { shown: current, onward: null, unsigned: null, back: null };
  const reached = rounds.slice(0, now + 1);
  const waiting = (r: CardRound) => r.ownCard && r.open && r.begun && !r.signed;

  const today = (r: CardRound) => r.alsoToday && r.playedToday && r.open;

  let at = rounds.findIndex((r, i) => r.id === asked && (i === now || today(r) || (i < now && r.ownCard && r.begun)));
  if (at < 0) {
    const lastBegun = lastOf(reached, (r) => r.ownCard && r.begun);
    at = lastBegun >= 0 && waiting(reached[lastBegun]) && reached[lastBegun].playedToday ? lastBegun : now;
  }
  const earlier = rounds.slice(0, at);
  const toSign = lastOf(earlier, (r) => waiting(r) && r.finished);
  const before = toSign >= 0 ? toSign : lastOf(earlier, waiting);
  const notIn = lastOf(earlier, (r) => today(r) && (r.ownCard ? !r.begun : !r.finished));
  const next = rounds.find((r, i) => i > at && today(r));
  return {
    shown: rounds[at].id,
    onward: at < now ? current : (next?.id ?? null),
    unsigned: before >= 0 ? rounds[before].id : null,
    back: notIn >= 0 ? rounds[notIn].id : null,
  };
}

/**
 * The words over each, and the button's. `finished` is of the card not signed (the one shown, or for `unsigned` the other):
 * a card with a hole missing cannot be signed, so nobody is asked to. `signs` is false on a casual round, never signed.
 * `ready` is false for a round of today's the player has not reached, or with no tee sheet out: it is only "also today".
 * `otherCard` is false where the other round has no card of their own, so the press does not promise one.
 */
export function otherRoundWords(
  kind: "onward" | "unsigned" | "back",
  input: { shown: string; other: string; shownSigned: boolean; finished: boolean; signs: boolean; ready: boolean; otherCard: boolean },
): { text: string; press: string } {
  const { shown, other, shownSigned, finished, signs, ready, otherCard } = input;
  const not = finished ? "isn't signed yet" : "isn't finished yet";
  const press = otherCard ? `Open the ${other} card` : `Open ${other}`;
  if (kind === "unsigned") {
    return { text: signs ? `${other}: your card ${not}.` : `${other}: your card is still open.`, press };
  }
  if (kind === "back") return { text: otherCard ? `You have no ${other} card in.` : `${other} is also today.`, press };
  const next = ready ? `${other} is ready.` : `${other} is also today.`;
  return { text: signs && !shownSigned ? `This is your ${shown} card, and it ${not}. ${next}` : next, press };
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
  const words = otherRoundWords("unsigned", { shown: "", other: left.name, shownSigned: false, finished: left.finished, signs, ready: true, otherCard: true });
  return { text: words.text, press: on === "today" ? "Check it and sign it" : words.press, href: `/me/card?round=${encodeURIComponent(left.stageId)}` };
}
