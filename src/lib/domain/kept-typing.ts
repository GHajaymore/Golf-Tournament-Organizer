import { holeNumber } from "@/lib/domain/hole-number";
import { sameHole, type AnyHole, type CardCell } from "@/lib/domain/card-write";
import type { Sides } from "@/lib/domain/drawn-as-seen";

/**
 * SCORES TYPED ON A STAFF OR SIDE CARD AND NOT YET AT THE CLUB (N-C2C, the safety part, 12 Dec 2026).
 *
 * Score entry held what was typed in the page's memory alone, so a reload with no signal lost it. Each hole typed is now
 * kept on the device beside the card it was typed over, until the club has it, and put back when the card is next opened.
 * It is NOT sent by itself (that is the staff queue, after launch): the screen says what is not saved and the person
 * presses Save. Kept WITH its read, because the club's card may have moved on since: the save then names what this device
 * had read, so the holes nobody else touched go and a hole changed on both is asked about (`writeWhatChanged`).
 */
export type KeptTyping<C = CardCell> = {
  cells: (C | null)[];
  read: (C | null)[];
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

/** What the store holds, if it is two cards; anything else is nothing kept. */
export function readKeptTyping<C extends KeptCell = CardCell>(raw: string | null): KeptTyping<C> | null {
  if (!raw) return null;
  try {
    const kept = JSON.parse(raw) as Partial<KeptTyping<C>> | null;
    if (!kept || !Array.isArray(kept.cells) || !Array.isArray(kept.read)) return null;
    // As they were found: whether they say a pair is asked of them by whoever reads them (`cleanSeen`, `namesOnTheCopy`).
    return { cells: kept.cells, read: kept.read, ...(kept.seen ? { seen: kept.seen } : {}), ...(kept.names ? { names: kept.names } : {}) };
  } catch {
    return null;
  }
}

/**
 * A KEPT CARD BACK ON THE SCREEN, over the card the club holds now. A hole typed here is shown as typed; every other hole
 * is the club's. `read` is what the next save names: the club's card, except on a hole typed here that the club has changed
 * SINCE, where it stays what this device had read, so that save is refused and the person is asked. Null: the club already
 * holds every hole typed (the save landed and its answer was lost), so there is nothing to put back.
 */
export function putBack<C extends KeptCell>(kept: KeptTyping<C>, stored: readonly C[], holes: number): { cells: (C | null)[]; read: (C | null)[]; holes: number[] } | null {
  const at = (c: readonly (C | null)[], i: number) => c[i] ?? null;
  const back = Array.from({ length: holes }, (_, i) => i).filter((i) => !sameHole(kept.cells[i], kept.read[i]) && !sameHole(kept.cells[i], stored[i]));
  if (back.length === 0) return null;
  const typed = new Set(back);
  return {
    cells: Array.from({ length: holes }, (_, i) => (typed.has(i) ? at(kept.cells, i) : at(stored, i))),
    read: Array.from({ length: holes }, (_, i) => (typed.has(i) ? at(kept.read, i) : at(stored, i))),
    holes: back,
  };
}

/**
 * THE LINE UNDER THE CARD while anything typed is not at the club: whose, how many, where it is and what to press. Never
 * the word "Saved". `kept` false: the device refused to keep it (private browsing, a full store), so closing the page
 * would lose it, and that is said.
 */
export function notSavedWords(cards: readonly { name: string; holes: number }[], kept: boolean, press: string): string {
  const waiting = cards.filter((c) => c.holes > 0);
  if (waiting.length === 0) return "";
  const who = waiting.map((c) => `${c.name} (${c.holes} ${c.holes === 1 ? "hole" : "holes"})`).join(", ");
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
