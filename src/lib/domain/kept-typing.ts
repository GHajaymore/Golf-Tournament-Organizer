import { holeNumber } from "@/lib/domain/hole-number";
import { sameHole, type AnyHole, type CardCell } from "@/lib/domain/card-write";
import { memoryFound, type Unheard, type UnheardValue } from "@/lib/domain/club-card";
import type { Sides } from "@/lib/domain/drawn-as-seen";

/**
 * SCORES TYPED ON A STAFF OR SIDE CARD AND NOT YET AT THE CLUB (N-C2C, the safety part, 12 Dec 2026).
 *
 * Score entry held what was typed in the page's memory alone, so a reload with no signal lost it. Each hole typed is now
 * kept on the device beside the card it was typed over, until the club has it, and put back when the card is next opened.
 * It is NOT sent by itself (that is the staff queue, after launch): the screen says what is not saved and the person
 * presses Save. Kept WITH its read, because the club's card may have moved on since: the save then names what this device
 * had read, so the holes nobody else touched go and a hole changed on both is asked about (`writeWhatChanged`).
 *
 * AND WITH THE MEMORY (QA's ruling, 20 Dec 2026): `read` is the club's last word, and `unheard` every score sent from here and
 * never answered for, not only the latest. A 5 and a 6 were sent, neither was heard of, and the 4 was put back: after a reload the
 * copy knew of the 6 alone, so the club's 5 was asked about as somebody else's. Left out, an older page made the copy and does not
 * say what it had sent. Empty, nothing had been: such a score put back is not waiting for anything.
 */
export type KeptTyping<C extends KeptCell = CardCell> = {
  cells: (C | null)[];
  read: (C | null)[];
  unheard?: Unheard<C>;
  /** A match's card: the pair it was typed for, by id in slot order. Draw again keeps the match's id, so the id alone cannot say (n13). */
  seen?: Sides;
  /** The same two by name, for the sentence about typing that is not put back. */
  names?: readonly [string, string];
};
/** What a kept hole can be: a score, a pick-up, or who won the hole on a match kept by tapping. */
export type KeptCell = AnyHole;

/** Where it lives. Not `pendingKey`: that copy is sent by itself the next time a player's own card is drawn. */
export function typedKey(stageId: string, cardId: string): string {
  return `tourneyhq:typed-card:${stageId}:${cardId}`;
}

/** The holes typed and not known to be at the club. */
export function notAtTheClub<C extends KeptCell>(now: readonly C[], read: readonly C[]): number[] {
  const size = Math.max(now.length, read.length);
  return Array.from({ length: size }, (_, i) => i).filter((i) => !sameHole(now[i], read[i]));
}

/**
 * Which of the values sent for a hole and never answered for is named as read, where more than one differs from what is on the
 * screen: the latest sent. The one place this is chosen. Undefined: none differs, so the hole is not in doubt. Nor is a hole SET
 * ASIDE (`Aside`): what it shows the page put there, so it does not wait to go over what this phone sent.
 */
export const readOfTheUnheard = <C extends KeptCell>(here: C | null, values: readonly UnheardValue<C>[]): UnheardValue<C> | undefined =>
  values.filter((sent) => sent.aside === undefined && !sameHole(sent.v, here)).at(-1);

/**
 * WHAT A CARD ON THE SCREEN IS COMPARED WITH, WHERE THE CLUB MAY HOLD SOMETHING ELSE (19 Dec 2026).
 *
 * A save whose answer was lost may have landed. So a hole put back to what the club last SAID it held is not a hole the club
 * is known to hold: it was scored, the answer was lost, and it was taken off again. Read against the club's last word alone
 * it looked saved, the button that sends it again went, and the club kept a hole the scorer had removed. Such a hole is read
 * as the unanswered save left it (the latest one that differs): still waiting, and the next save says what it may be changing.
 *
 * `unheard` is by hole, and only of holes a save changed (`ClubCard`): a hole no unheard save touched is never in doubt.
 */
export function readInDoubt<C extends KeptCell>(now: readonly (C | null)[], held: readonly (C | null)[], unheard: Unheard<C>): (C | null)[] {
  const size = Math.max(now.length, held.length);
  return Array.from({ length: size }, (_, i) => {
    const here = now[i] ?? null;
    const club = held[i] ?? null;
    if (!sameHole(here, club)) return club;
    const maybe = readOfTheUnheard<C>(here, unheard.get(i) ?? []);
    return maybe ? maybe.v : club;
  });
}

/** What the store holds, if it is two cards; anything else is nothing kept. */
export function readKeptTyping<C extends KeptCell = CardCell>(raw: string | null): KeptTyping<C> | null {
  if (!raw) return null;
  try {
    const kept = JSON.parse(raw) as (Omit<Partial<KeptTyping<C>>, "unheard"> & { unheard?: unknown }) | null;
    if (!kept || !Array.isArray(kept.cells) || !Array.isArray(kept.read)) return null;
    return {
      cells: kept.cells,
      read: kept.read,
      ...(Array.isArray(kept.unheard) ? { unheard: memoryFound<C>(kept.unheard) } : {}),
      // As they were found: whether they say a pair is asked of them by whoever reads them (`cleanSeen`, `namesOnTheCopy`).
      ...(kept.seen ? { seen: kept.seen } : {}),
      ...(kept.names ? { names: kept.names } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * A KEPT CARD BACK ON THE SCREEN, over the card the club holds now. A hole typed here is shown as typed; every other hole
 * is the club's. `read` is what the next save names: the club's card, except on a hole typed here that the club has changed
 * SINCE, where it stays what this device had read, so that save is refused and the person is asked. Null: the club already
 * holds every hole typed (the save landed and its answer was lost), so there is nothing to put back.
 *
 * A hole PUT BACK over a score the club may hold was typed as well, though it is what the club had last said. Where the club's card
 * shows the same, the older save can still land: no hole is put back (`holes` is empty), and the card still waits.
 */
export function putBack<C extends KeptCell>(kept: KeptTyping<C>, stored: readonly C[], holes: number): { cells: (C | null)[]; read: (C | null)[]; holes: number[] } | null {
  const at = (c: readonly (C | null)[], i: number) => c[i] ?? null;
  const unheard: Unheard<C> = kept.unheard ?? new Map();
  const over = readInDoubt<C>(kept.cells, kept.read, unheard);
  const back = Array.from({ length: holes }, (_, i) => i).filter((i) => !sameHole(kept.cells[i], over[i]) && !sameHole(kept.cells[i], stored[i]));
  const club = Array.from({ length: holes }, (_, i) => at(stored, i));
  if (back.length === 0 && notAtTheClub<C | null>(club, readInDoubt<C>(club, club, unheard)).length === 0) return null;
  const typed = new Set(back);
  return {
    cells: Array.from({ length: holes }, (_, i) => (typed.has(i) ? at(kept.cells, i) : club[i])),
    read: Array.from({ length: holes }, (_, i) => (typed.has(i) ? at(kept.read, i) : club[i])),
    holes: back,
  };
}

/**
 * THE LINE UNDER THE CARD while anything typed is not at the club: whose, how many, where it is and what to press. Never
 * the word "Saved". `kept` false: the device refused to keep it (private browsing, a full store), so closing the page
 * would lose it, and that is said.
 */
export function notSavedWords(cards: readonly { name: string; holes: number; /** Said instead of how many holes: a final result is none. */ what?: string }[], kept: boolean, press: string): string {
  const waiting = cards.filter((c) => c.holes > 0);
  if (waiting.length === 0) return "";
  const who = waiting.map((c) => `${c.name} (${c.what ?? `${c.holes} ${c.holes === 1 ? "hole" : "holes"}`})`).join(", ");
  const where = kept
    ? "Kept on this device only."
    : "This browser cannot keep them, so do not close this page first.";
  return `Not saved yet: ${who}. ${where} ${press}`;
}

/** Said once, where a kept card is NOT put back because the club has finished with it: each score, so none goes unsaid. */
export function notPutBackWords(name: string, holes: readonly number[], cells: readonly (CardCell | string)[], firstHole: number, why: string): string {
  const said = (c: CardCell | string | undefined) => (c === "P" ? "picked up" : (c ?? "blank"));
  return `${name}: this device had scores not saved (${holes.map((i) => `hole ${holeNumber(i, firstHole)}: ${said(cells[i])}`).join(", ")}). ${why}`;
}

/**
 * THE HOLES OF ONE KEPT COPY THAT THE CLUB MAY NOT HOLD, for a copy that is only read out, never put back or sent: one entered for a
 * pair the match no longer has. A score put back over one sent and never answered for counts as entered, as it does on a card.
 */
export const waitingOnTheCopy = <C extends KeptCell>(kept: KeptTyping<C>): number[] =>
  notAtTheClub<C | null>(kept.cells, readInDoubt<C>(kept.cells, kept.read, kept.unheard ?? new Map()));
