import { holeNumber } from "@/lib/domain/hole-number";
import { sameHole, type AnyHole, type CardCell } from "@/lib/domain/card-write";

/**
 * SCORES TYPED ON A STAFF OR SIDE CARD AND NOT YET AT THE CLUB (N-C2C, the safety part, 12 Dec 2026).
 *
 * Score entry held what was typed in the page's memory alone, so a reload with no signal lost it. Each hole typed is now
 * kept on the device beside the card it was typed over, until the club has it, and put back when the card is next opened.
 * It is NOT sent by itself (that is the staff queue, after launch): the screen says what is not saved and the person
 * presses Save. Kept WITH its read, because the club's card may have moved on since: the save then names what this device
 * had read, so the holes nobody else touched go and a hole changed on both is asked about (`writeWhatChanged`).
 */
export type KeptTyping<C = CardCell> = { cells: (C | null)[]; read: (C | null)[] };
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
 * WHAT A CARD ON THE SCREEN IS COMPARED WITH, WHERE THE CLUB MAY HOLD SOMETHING ELSE (19 Dec 2026).
 *
 * A save whose answer was lost may have landed. So a hole put back to what the club last SAID it held is not a hole the club
 * is known to hold: it was scored, the answer was lost, and it was taken off again. Read against the club's last word alone
 * it looked saved, the button that sends it again went, and the club kept a hole the scorer had removed. Such a hole is read
 * as the unanswered save left it (the latest one that differs): still waiting, and the next save says what it may be changing.
 */
export function readInDoubt<C extends KeptCell>(now: readonly (C | null)[], held: readonly (C | null)[], unanswered: readonly (readonly (C | null)[])[]): (C | null)[] {
  const size = Math.max(now.length, held.length);
  return Array.from({ length: size }, (_, i) => {
    const here = now[i] ?? null;
    const club = held[i] ?? null;
    if (!sameHole(here, club)) return club;
    const maybe = [...unanswered].reverse().find((card) => !sameHole(card[i] ?? null, here));
    return maybe ? (maybe[i] ?? null) : club;
  });
}

/** What the store holds, if it is two cards; anything else is nothing kept. */
export function readKeptTyping<C extends KeptCell = CardCell>(raw: string | null): KeptTyping<C> | null {
  if (!raw) return null;
  try {
    const kept = JSON.parse(raw) as Partial<KeptTyping<C>> | null;
    return kept && Array.isArray(kept.cells) && Array.isArray(kept.read) ? { cells: kept.cells, read: kept.read } : null;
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
 * THE SAME, WITH EVERY HOLE THE CLUB HAS CHANGED SINCE LEFT TO THE CLUB (a match between two players, on Score entry). After a
 * Clear with no answer the screen says "Reload to see what the club holds". The scores that Clear was to take off were put back
 * over the ones somebody else had entered since: the page never showed those, and no Clear could name them. `left`: the holes
 * to say (`notPutBackWords`).
 */
export function leaveChangedSince<C extends KeptCell>(back: KeptTyping<C> & { holes: number[] }, stored: readonly (C | null)[]): KeptTyping<C> & { holes: number[]; left: number[] } {
  const club = (i: number) => stored[i] ?? null;
  const left = back.holes.filter((i) => !sameHole(back.read[i], club(i)));
  const its = (card: (C | null)[]) => card.map((v, i) => (left.includes(i) ? club(i) : v));
  return { cells: its(back.cells), read: its(back.read), holes: back.holes.filter((i) => !left.includes(i)), left };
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
