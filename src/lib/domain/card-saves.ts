import { adoptStored, sameHole, twoAnswers, type SaidOver } from "@/lib/domain/card-write";
import { cardAnswered, cardSent, cardToSend, clubAgreed, clubHolds, clubNow, clubsChosen, forgottenOn, heardLate, readWherePutBack, type ClubCard, type Unheard } from "@/lib/domain/club-card";
import type { KeptCell } from "@/lib/domain/kept-typing";
import { speaksForAll, type PressesOnACard } from "@/lib/domain/page-presses";
import type { SaveFrom } from "@/lib/domain/save-order";

/**
 * A SCREEN THAT SAVES SEVERAL CARDS (20 Dec 2026): the stroke cards and the side cards at the desk, and a casual round's.
 *
 * `club-card.ts` says what a card knows the club has. This is what such a screen does with it, card by card: each has its OWN
 * memory and its OWN numbered saves, so an answer goes to the card it was asked about and to no other. Both screens ask these
 * six, so neither holds a rule of its own:
 *
 *   firstDrawn   the card as the page drew it
 *   foundHere    a copy left on this phone is put back on the card
 *   cardGoes     a save goes: what it names as read, and its number
 *   cardCame     its answer: what the card knows now, what the screen shows, and what is to be done next
 *   cardChosen   the person answered "which score do you keep"
 *   theirsChosen the same, with the club's score: which holes are a press of their own. Asked before `cardChosen`
 *
 * AND THE ORDER OF THE PRESSES (24 Dec 2026, `domain/page-presses.ts`): a save goes with the order its card says (`orderOnCard`),
 * and the club judges it by that. So what the club refused is a hole somebody else has written since, and is asked about however it
 * looks; the others pressed here were judged, and go again over what the club has there; and a press the club has already, with
 * somebody else's score over it since, is told (`over`). A card that says no order is judged and answered as it was.
 *
 * Pure: the screen keeps the result in a ref, one for each card. A match card has its queue and its own sender
 * (`matchCardSender`), and a player's own card and a partner's have `useClubCard`.
 */
export interface CardOnSave<C extends KeptCell> {
  readonly club: ClubCard<C>;
  /** The card as the club last SAID it, which `club.read` is not while a question is open: the choice is judged on it (`clubAgreed`). */
  readonly said: readonly (C | null)[];
  /** The number of the last save that went, and of the newest one answered for. */
  readonly out: number;
  readonly answered: number;
}

/** One save as it went. */
export interface SaveGone<C extends KeptCell> {
  readonly sent: readonly (C | null)[];
  readonly read: (C | null)[];
  readonly n: number;
  readonly from?: SaveFrom;
}

/**
 * Its answer. `theirs`: the club's card as it stands, beside a refusal. By index (`holesNamed`), `disputed`: the holes it was refused
 * over; `notIn`: the holes whose press here is an older one than what the card holds.
 */
export type SaveAnswer<C extends KeptCell> =
  | { is: "taken"; stored: readonly (C | null)[]; notIn?: readonly number[] }
  | { is: "refused" | "lost"; theirs?: readonly (C | null)[]; disputed?: readonly number[] };

/**
 * THE HOLES OF AN ANSWER, BY INDEX, AND THE ONE PLACE THAT READS THEM. The club names a hole by its ROUND's nine: 10 and up on a round
 * of the back nine. The card may be drawn by another: a match arranged on the other nine, or a course of nine holes. So the first hole
 * the page draws is never taken off (24 Dec 2026): 3 and 12 are both the third hole of a card of nine.
 */
export const holesNamed = (named: readonly number[] | undefined, holes: number): number[] =>
  (named ?? []).map((hole) => (holes <= 9 && hole > 9 ? hole - 10 : hole - 1)).filter((i) => i >= 0 && i < holes);

/** The order a card goes with, and is kept with: none, where it does not speak for every hole that needs it. */
export const orderOnCard = <C extends KeptCell>(card: CardOnSave<C>, presses: Pick<PressesOnACard<C>, "orderAsOf">, cells: readonly (C | null)[]): SaveFrom | undefined =>
  speaksForAll<C>(presses.orderAsOf(cells), cells, [cardToSend<C>(cells, card.club).read], (a, b) => sameHole(a, b));

/**
 *   saved       the club holds the card. Also a refusal with nothing left to ask and nothing left to send
 *   again       send the card as it is NOW, once more, in the same press (R2b). Never a second time
 *   ask         the club and this screen have different scores for a hole: the person chooses
 *   not saved   refused, or no answer came
 *   old news    a newer save was answered first: the screen does not move
 */
export type SaveCameTo = "saved" | "again" | "ask" | "not saved" | "old news";

export const firstDrawn = <C extends KeptCell>(read: readonly (C | null)[]): CardOnSave<C> => ({ club: clubHolds<C>(read), said: read, out: 0, answered: 0 });

/**
 * A copy found on this phone, with EVERY score it had sent and not heard about (QA's ruling, 20 Dec 2026): put back to the club's
 * own score, such a hole still goes. A score that was typed and never sent is in no doubt, so putting it back says nothing.
 *
 * `unheard` null: an older page made the copy, and it does not say what had been sent. All of it may have been, so what it changed is
 * in doubt, numbered 0 for the first save taken to answer.
 */
export const foundHere = <C extends KeptCell>(
  card: CardOnSave<C>,
  copy: { cells: readonly (C | null)[]; read: readonly (C | null)[]; unheard: Unheard<C> | null },
): CardOnSave<C> =>
  copy.unheard === null
    ? { ...card, club: cardSent<C>(clubNow<C>(card.club, copy.read), { sent: copy.cells, read: copy.read, n: 0 }) }
    : { ...card, club: { read: copy.read, unheard: copy.unheard }, said: copy.read };

/** A save goes. From here until it is answered the club may hold it. */
export function cardGoes<C extends KeptCell>(card: CardOnSave<C>, sent: readonly (C | null)[], from?: SaveFrom): { card: CardOnSave<C>; save: SaveGone<C> } {
  const save: SaveGone<C> = { sent, read: cardToSend<C>(sent, card.club).read, n: card.out + 1, ...(from ? { from } : {}) };
  return { card: { ...card, club: cardSent<C>(card.club, save), out: save.n }, save };
}

/** Refused over the holes the club named: is this one of the others pressed here and still to go? Nobody has written it since. */
function judgedAndFine<C extends KeptCell>(save: SaveGone<C>, shown: readonly (C | null)[], disputed: readonly number[] | undefined): (hole: number) => boolean {
  if (!save.from || !disputed || disputed.length === 0) return () => false;
  const { n: numbers } = save.from;
  return (hole) => numbers[hole] !== null && !disputed.includes(hole) && !sameHole(save.sent[hole], save.read[hole]) && sameHole(shown[hole], save.sent[hole]);
}

/**
 * A save's answer, with the card as the screen shows it now. `show` is what the screen shows next, and `over` the holes where that
 * is somebody else's score over a press of this page the club already had.
 *
 * Every hole is compared with what THIS save and this card had read (R4), so a hole typed while it was out stays typed.
 *
 * REFUSED WITH THE CLUB'S CARD. A hole put back over this phone's own unheard score counts as read at that score
 * (`readWherePutBack`), so nobody is asked about it. A hole still disputed is asked about, and the screen stays as it is until
 * it is answered. With none, the club's card is taken in, and what is left here goes again.
 *
 * AN ANSWER THAT COMES AFTER A NEWER ONE moves nothing, and may put its holes in doubt once more (`heardLate`): the screen then
 * says they wait. One that said its order went over nothing newer, so it puts nothing in doubt.
 */
export function cardCame<C extends KeptCell>(
  card: CardOnSave<C>,
  save: SaveGone<C>,
  answer: SaveAnswer<C>,
  shown: readonly (C | null)[],
): { card: CardOnSave<C>; show: (now: readonly (C | null)[]) => (C | null)[]; then: SaveCameTo; over: SaidOver[] } {
  const asItIs = (now: readonly (C | null)[]) => [...now];
  if (save.n < card.answered) {
    const club = save.from ? null : heardLate<C>(card.club, save, answer);
    return { card: club ? { ...card, club } : card, show: asItIs, then: "old news", over: [] };
  }
  const asItWas = card.club;
  if (answer.is === "taken") {
    const known = asItWas.read.map((held, i) => (sameHole(save.sent[i], save.read[i]) ? held : (save.sent[i] ?? null)));
    const older = (answer.notIn ?? []).filter((i) => sameHole(shown[i], save.sent[i]) && !sameHole(save.sent[i], answer.stored[i]));
    return {
      card: { ...card, club: cardAnswered<C>(asItWas, save.n, answer), said: answer.stored, answered: save.n },
      show: (now) => adoptStored<C | null>(now, known, answer.stored),
      then: "saved",
      over: older.map((index): SaidOver => ({ index, mine: save.sent[index] ?? null, now: answer.stored[index] ?? null })),
    };
  }
  const heard = cardAnswered<C>(asItWas, save.n, answer.is === "refused" ? { is: "refused" } : { is: "lost" });
  const numbered = answer.is === "refused" ? { ...card, answered: save.n } : card;
  const stored = answer.theirs;
  if (!stored) return { card: { ...numbered, club: heard }, show: asItIs, then: "not saved", over: [] };
  const fine = judgedAndFine<C>(save, shown, answer.disputed);
  const base = readWherePutBack<C>(asItWas, { sent: save.sent, shown, base: asItWas.read, stored }).map((was, i) => (fine(i) ? (stored[i] ?? null) : was));
  const doubted = clubNow<C>(heard, base);
  // Somebody has written these since, so an older save of this page's is refused there too: nothing of them is in doubt.
  const club: ClubCard<C> = answer.disputed && answer.disputed.length > 0 ? { ...doubted, unheard: forgottenOn<C>(doubted.unheard, answer.disputed) } : doubted;
  const asked = cardToSend<C>(shown, club).read;
  if (twoAnswers<C | null>({ shown, base: asked, stored, disputed: answer.disputed })) return { card: { ...numbered, club }, show: asItIs, then: "ask", over: [] };
  const agreed = clubAgreed<C>(club, stored, club.read, card.said);
  const show = (now: readonly (C | null)[]) => adoptStored<C | null>(now, asked, stored);
  return { card: { ...numbered, club: agreed, said: stored }, show, then: cardToSend<C>(show(shown), agreed).waits.length > 0 ? "again" : "saved", over: [] };
}

/** Use theirs (`clubsChosen`): the holes that are a press of their own, and the card that remembers what this page had there. Before `cardChosen`. */
export const theirsChosen = <C extends KeptCell>(
  card: CardOnSave<C>,
  chosen: { holes: readonly number[]; mine: readonly (C | null)[]; theirs: readonly (C | null)[] },
): { card: CardOnSave<C>; goes: number[] } => {
  const picked = clubsChosen<C>(card.club, { ...chosen, base: card.club.read, said: card.said });
  return { card: { ...card, club: { ...card.club, unheard: picked.unheard } }, goes: picked.goes };
};

/** Keep mine, or Use theirs: either way this card has now read the club's (`clubAgreed`). */
export const cardChosen = <C extends KeptCell>(card: CardOnSave<C>, theirs: readonly (C | null)[]): CardOnSave<C> => ({
  ...card,
  club: clubAgreed<C>(card.club, theirs, card.club.read, card.said),
  said: theirs,
});
