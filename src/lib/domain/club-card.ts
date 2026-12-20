import { sameHole, type AnyHole } from "@/lib/domain/card-write";
import { notAtTheClub, readInDoubt, type KeptCell } from "@/lib/domain/kept-typing";
import { refusedOnPurpose } from "@/lib/domain/score-refusal";

/**
 * WHAT A SCORE CARD KNOWS THE CLUB HAS (19 Dec 2026): the one rule for every card that sends scores.
 *
 * Each card compared a figure with what the club last SAID. So a 5 that was stored with its answer lost, and the 4 then put
 * back, read as nothing to send: the card showed 4, the club kept 5, and nobody was told. It was cured on one screen and left
 * on four, because each had a comparison of its own. A card now says only what happened to it:
 *
 *   clubHolds     the card as it was first drawn, before anything was sent
 *   cardSent      a save goes. From here until it is answered the club may hold it
 *   cardAnswered  taken (the card it read back), refused (nothing was written), or lost (it may hold it still). An answer that
 *                 was not ok is one of the last two, and the server says which (`notOkAnswer`)
 *   clubNow       the club's card is known again: beside a refusal, read back, or the one a person chose
 *
 * and asks `cardToSend` what is waiting and what a save names as read. A hole the club may have changed is always waiting,
 * so it is always sent, and the screen never calls it saved. One the club says somebody else changed is put to the person.
 *
 * THE MEMORY IS BY HOLE, AND ONLY OF THE HOLES A SAVE CHANGED (20 Dec 2026). It was whole cards. A lost card said "blank" for
 * the 9th, which it had never touched; another phone's 3 came in there, and taking that off again read as putting back the
 * lost card's blank. And it was cut at 24 cards, so after 25 tries with no signal the one value that mattered was forgotten.
 */

/** A value sent for one hole and not answered for. `first` and `last` are the numbers of the saves that carried it. */
export interface UnheardValue<C extends KeptCell> {
  readonly v: C | null;
  readonly first: number;
  readonly last: number;
}

/** By hole, each value the club may hold there, the latest sent last. A hole no unheard save changed has no entry. */
export type Unheard<C extends KeptCell> = ReadonlyMap<number, readonly UnheardValue<C>[]>;

export interface ClubCard<C extends KeptCell> {
  /** The card as the club last said it held it. */
  readonly read: readonly (C | null)[];
  readonly unheard: Unheard<C>;
}

/** What a save came to. */
export type CardAnswer<C extends KeptCell> = { is: "taken"; stored: readonly (C | null)[] } | { is: "refused" } | { is: "lost" };

/** A first draw, and nothing else: it knows of no save. Where one may be out, the club's card is `clubNow`. */
export const clubHolds = <C extends KeptCell>(read: readonly (C | null)[]): ClubCard<C> => ({ read, unheard: new Map() });

/**
 * The club's card, read again or chosen by a person. What was sent and never answered STAYS in doubt: choosing a card does not
 * stop an older save that is still on its way, and forgetting it there left the club on a score the phone had taken back.
 */
export const clubNow = <C extends KeptCell>(club: ClubCard<C>, read: readonly (C | null)[]): ClubCard<C> => ({ read, unheard: club.unheard });

/** Does the club hold, on this hole, a value this phone sent there and was never answered about? */
const mayBeOurs = <C extends KeptCell>(unheard: Unheard<C>, hole: number, held: AnyHole | undefined): boolean => (unheard.get(hole) ?? []).some((e) => sameHole(e.v, held));

/**
 * `clubNow`, where the person has the club's card in front of them: chosen, or agreed with. A hole SOMEBODY ELSE has scored since
 * `base`, the card this screen had read, is out of doubt. It holds neither what was read here nor anything sent from here, so no
 * older save can still change it (each names the score it replaced, and the club refuses it), and putting this phone's own old
 * score back would write over the one just chosen. On every other hole the older save can land, and stays in doubt.
 */
export function clubAgreed<C extends KeptCell>(club: ClubCard<C>, card: readonly (C | null)[], base: readonly (C | null)[]): ClubCard<C> {
  const theirs = (hole: number) => !sameHole(card[hole], base[hole]) && !mayBeOurs<C>(club.unheard, hole, card[hole]);
  return { read: card, unheard: new Map([...club.unheard].filter(([hole]) => !theirs(hole))) };
}

/**
 * Save `n` goes: `sent`, against the `read` that really goes with it. The club writes only the holes where the two differ, so
 * only those may change. A value sent again moves to the end, however often: none is forgotten for being old.
 */
export function cardSent<C extends KeptCell>(club: ClubCard<C>, save: { sent: readonly (C | null)[]; read: readonly (C | null)[]; n: number }): ClubCard<C> {
  const { sent, read, n } = save;
  const unheard = new Map(club.unheard);
  for (const hole of notAtTheClub<C | null>(sent, read)) {
    const v = sent[hole] ?? null;
    const before = unheard.get(hole) ?? [];
    const same = before.find((e) => sameHole(e.v, v));
    unheard.set(hole, [...before.filter((e) => e !== same), { v, first: Math.min(same?.first ?? n, n), last: Math.max(same?.last ?? n, n) }]);
  }
  return { read: club.read, unheard };
}

/** The memory without the values `gone` says are answered for. */
function without<C extends KeptCell>(unheard: Unheard<C>, gone: (e: UnheardValue<C>) => boolean): Unheard<C> {
  return new Map([...unheard].map(([hole, values]) => [hole, values.filter((e) => !gone(e))] as const).filter(([, values]) => values.length > 0));
}

/**
 * Taken, save `n` answers for every save before it too. Refused, only a value that save ALONE carried is known not to be at the
 * club: the same value in an older save that was never answered may be. Lost, nothing is known.
 */
export function cardAnswered<C extends KeptCell>(club: ClubCard<C>, n: number, answer: CardAnswer<C>): ClubCard<C> {
  if (answer.is === "lost") return club;
  if (answer.is === "refused") return { read: club.read, unheard: without(club.unheard, (e) => e.first === n && e.last === n) };
  return { read: answer.stored, unheard: without(club.unheard, (e) => e.last <= n) };
}

/**
 * R2b, A HOLE PUT BACK AFTER TWO UNHEARD SAVES (QA's ruling, 20 Dec 2026): what the question's `base` is, once the club has refused
 * a save with its card. The club said 4; a 5 landed and was not heard of, a 6 never arrived, and the 4 was put back. The save
 * named the 6, the latest. The club answers "5": this phone's own, so nobody else is being written over. That hole counts as read at
 * the 5, which keeps the 4 on the screen, asks nothing about it, and sends it once more naming the 5.
 *
 * Only where the hole was PUT BACK, to what the club had last said (`club`, as it was BEFORE this refusal), where the screen still
 * shows it, and where the club's value is one this phone remembers sending there. A hole given a NEW score is asked about: the
 * other phone may have entered the 5. It cannot happen twice: after the refusal the hole differs from the club's last word.
 * Never asked over a Final result, which is not hole scores.
 *
 * KNOWN LIMIT until Part 2 (row R7): somebody else who entered that same 5 cannot be told from this phone's own save, and the 4
 * goes over it unasked.
 */
export function readWherePutBack<C extends KeptCell>(
  club: ClubCard<C>,
  save: { sent: readonly (C | null)[]; shown: readonly (C | null)[]; base: readonly (C | null)[]; stored: readonly (C | null)[] },
): (C | null)[] {
  const { sent, shown, base, stored } = save;
  return base.map((was, hole) => {
    const putBack = sameHole(sent[hole], club.read[hole]) && sameHole(shown[hole], sent[hole]);
    const ours = mayBeOurs<C>(club.unheard, hole, stored[hole]);
    return putBack && ours ? (stored[hole] ?? null) : was;
  });
}

/** Thrown on by a sender whose save was taken, and heard after a newer one was: it may have reached the club last (`usePendingCard`). */
export class TakenLate extends Error {}

/** A save answered "not ok": nothing was written; or the club may hold it, where the server says it failed once the card was in (`notTaken`). */
export const notOkAnswer = (res: { mayHold?: boolean }): { is: "refused" } | { is: "lost" } => ({ is: res.mayHold === true ? "lost" : "refused" });

/** A save that threw: refused in words, nothing was written; anything else is an answer that never came. */
export const thrownAnswer = (e: unknown): { is: "refused" } | { is: "lost" } => ({ is: refusedOnPurpose(e) ? "refused" : "lost" });

/**
 * THIS CARD AGAINST THE CLUB'S: what a save names as read, and the holes waiting to go. Both come from here and from the one
 * card on the screen, so a card cannot name as read a score it never showed (a side drawn late was wiped that way).
 */
export function cardToSend<C extends KeptCell>(now: readonly (C | null)[], club: ClubCard<C>): { read: (C | null)[]; waits: number[] } {
  const read = readInDoubt<C>(now, club.read, club.unheard);
  return { read, waits: notAtTheClub<C | null>(now, read) };
}

/** The memory as it is written on the phone: each hole with its values, never a card with gaps in it. */
export type KeptMemory<C extends KeptCell> = [hole: number, values: (C | null)[]][];

export const memoryKept = <C extends KeptCell>(unheard: Unheard<C>): KeptMemory<C> => [...unheard].map(([hole, values]) => [hole, values.map((e) => e.v)]);

/**
 * The memory as found on the phone. Numbered 0, so the first save the club takes answers for all of it. Anything that is not
 * holes with values is nothing remembered: an older page kept a list of card revisions here.
 */
export function memoryFound<C extends KeptCell>(raw: unknown): Unheard<C> {
  const found = new Map<number, UnheardValue<C>[]>();
  if (!Array.isArray(raw)) return found;
  for (const one of raw as unknown[]) {
    if (!Array.isArray(one) || !Number.isInteger(one[0]) || one[0] < 0 || !Array.isArray(one[1])) continue;
    const values = (one[1] as unknown[]).filter((v): v is C | null => v === null || typeof v === "number" || typeof v === "string");
    if (values.length > 0) found.set(one[0] as number, values.map((v) => ({ v, first: 0, last: 0 })));
  }
  return found;
}

/** The club's card is not the one this phone read: is every hole that differs one this phone may have put there itself? */
export const onlyOurs = <C extends KeptCell>(unheard: Unheard<C>, held: readonly (C | null)[], read: readonly (C | null)[]): boolean =>
  notAtTheClub<C | null>(held, read).every((hole) => mayBeOurs<C>(unheard, hole, held[hole]));
