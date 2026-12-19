import { holeNumber } from "@/lib/domain/hole-number";
import { sameHole, type AnyHole, type CardCell } from "@/lib/domain/card-write";
import { holeWords, type KeptHole } from "@/lib/domain/phone-card";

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
  /** The cards sent with no answer: the club may hold any of them, and it is then this device's own doing. */
  maybe?: (C | null)[][];
  /** The holes a Clear with no answer was to take off, and not typed again since: never put back (`sinceTheClear`). */
  off?: number[];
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

/** A card on the screen, with what decides what of it is kept: `held` is the card the club last said it held. */
export interface ToKeep<C = CardCell> {
  now: readonly (C | null)[];
  read: readonly (C | null)[];
  held?: readonly (C | null)[];
  maybe?: readonly (readonly (C | null)[])[];
  off?: readonly number[];
}

/**
 * WHAT THE DEVICE KEEPS OF A CARD, or null for nothing (19 Dec 2026). A hole Clear was to take off is kept only where the club
 * was never known to have what was on it, so that it can be said; it is read as the club last held it, and not as in doubt.
 */
export function keptCopy<C extends KeptCell>({ now, read, held = read, maybe = [], off = [] }: ToKeep<C>): KeptTyping<C> | null {
  const size = Math.max(now.length, read.length);
  const known = Array.from({ length: size }, (_, i) => (off.includes(i) ? held[i] : read[i]) ?? null);
  if (notAtTheClub(now, known).length === 0) return null;
  return {
    cells: [...now],
    read: off.length > 0 ? known : [...read],
    ...(maybe.length > 0 ? { maybe: maybe.map((card) => [...card]) } : {}),
    ...(off.length > 0 ? { off: [...off] } : {}),
  };
}

/** What the store holds, if it is two cards; anything else is nothing kept. */
export function readKeptTyping<C extends KeptCell = CardCell>(raw: string | null): KeptTyping<C> | null {
  if (!raw) return null;
  try {
    const kept = JSON.parse(raw) as Partial<KeptTyping<C>> | null;
    if (!kept || !Array.isArray(kept.cells) || !Array.isArray(kept.read)) return null;
    const maybe = Array.isArray(kept.maybe) ? kept.maybe.filter((card) => Array.isArray(card)) : [];
    const off = Array.isArray(kept.off) ? kept.off.filter((i) => Number.isInteger(i)) : [];
    return { cells: kept.cells, read: kept.read, ...(maybe.length > 0 ? { maybe } : {}), ...(off.length > 0 ? { off } : {}) };
  } catch {
    return null;
  }
}

/**
 * A KEPT COPY BESIDE WHAT THE CLUB HOLDS NOW, BEFORE ANY OF IT IS PUT BACK (19 Dec 2026).
 *
 * Clear was pressed and its answer lost, and the screen says to reload. The strokes it was to take off came back: on every hole
 * the club had blank they looked like scores typed here and not saved, and one press put them into the new match. A hole that Clear
 * was to take off is the club's, whether the Clear landed or not; what was typed after it is not such a hole. `asked`: those of them
 * that had a score the club was never known to have, to be said.
 *
 * Where the club holds what a save of this device with no answer left, nobody else has changed it: it is read as the club's.
 */
export function sinceTheClear<C extends KeptCell>(kept: KeptTyping<C>, stored: readonly (C | null)[], holes: number): KeptTyping<C> & { asked: number[] } {
  const club = (i: number) => stored[i] ?? null;
  const every = Array.from({ length: holes }, (_, i) => i);
  const off = new Set(kept.off ?? []);
  const own = (i: number) => [kept.read, ...(kept.maybe ?? [])].some((card) => sameHole(card[i] ?? null, club(i)));
  return {
    cells: every.map((i) => (off.has(i) ? club(i) : (kept.cells[i] ?? null))),
    read: every.map((i) => (off.has(i) || own(i) ? club(i) : (kept.read[i] ?? null))),
    asked: every.filter((i) => off.has(i) && !sameHole(kept.cells[i], kept.read[i]) && !sameHole(kept.cells[i], club(i))),
  };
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

/** The holes put back that the club has changed since they were typed. */
const changedSince = <C extends KeptCell>(back: { read: readonly (C | null)[]; holes: readonly number[] }, stored: readonly (C | null)[]): number[] =>
  back.holes.filter((i) => !sameHole(back.read[i], stored[i] ?? null));

/**
 * WHAT THE CLUB HOLDS UNDER A HOLE PUT BACK AS TYPED, where it is not what was typed over (19 Dec 2026). The card shows the typed
 * score, so nobody at this screen had been told of the other, and Clear scores would take it. "" where there is none.
 */
export function clubSinceWords<C extends KeptHole | "P">(name: string, back: { read: readonly (C | null)[]; holes: readonly number[] }, stored: readonly (C | null)[], firstHole: number): string {
  const since = changedSince<C>(back, stored);
  if (since.length === 0) return "";
  return `${name}: the club now holds another score than the one typed here (${since.map((i) => `hole ${holeNumber(i, firstHole)}: ${holeWords(stored[i] ?? null)}`).join(", ")}).`;
}

/**
 * THE SAME, WITH EVERY HOLE THE CLUB HAS CHANGED SINCE LEFT TO THE CLUB (a match between two players, on Score entry). After a
 * Clear with no answer the screen says "Reload to see what the club holds". The scores that Clear was to take off were put back
 * over the ones somebody else had entered since: the page never showed those, and no Clear could name them. `left`: the holes
 * to say (`notPutBackWords`).
 */
export function leaveChangedSince<C extends KeptCell>(back: KeptTyping<C> & { holes: number[] }, stored: readonly (C | null)[]): KeptTyping<C> & { holes: number[]; left: number[] } {
  const club = (i: number) => stored[i] ?? null;
  const left = changedSince(back, stored);
  const its = (card: (C | null)[]) => card.map((v, i) => (left.includes(i) ? club(i) : v));
  return { cells: its(back.cells), read: its(back.read), holes: back.holes.filter((i) => !left.includes(i)), left };
}

/**
 * THE LINE UNDER THE CARD while anything typed is not at the club: whose, how many, where it is and what to press. Never
 * the word "Saved". `kept` false: the device refused to keep it (private browsing, a full store), so closing the page
 * would lose it, and that is said. `cleared`: how many of the holes a Clear with no answer was to take off. Those are not kept.
 */
export function notSavedWords(
  cards: readonly { name: string; holes: number; cleared?: number; /** Said instead of how many holes: a final result is none. */ what?: string }[],
  kept: boolean,
  press: string,
): string {
  const waiting = cards.filter((c) => c.holes > 0);
  if (waiting.length === 0) return "";
  const who = waiting.map((c) => `${c.name} (${c.what ?? `${c.holes} ${c.holes === 1 ? "hole" : "holes"}`})`).join(", ");
  const cleared = waiting.reduce((sum, c) => sum + (c.cleared ?? 0), 0);
  const where =
    cleared === waiting.reduce((sum, c) => sum + c.holes, 0)
      ? "Clear was to take these off: a reload shows what the club holds."
      : !kept
        ? "This browser cannot keep them, so do not close this page first."
        : cleared > 0
          ? "Kept on this device only, except what Clear was to take off."
          : "Kept on this device only.";
  return `Not saved yet: ${who}. ${where} ${press}`;
}

/** Said once, where a kept card is NOT put back because the club has finished with it: each score, so none goes unsaid. */
export function notPutBackWords(name: string, holes: readonly number[], cells: readonly (CardCell | string)[], firstHole: number, why: string): string {
  const said = (c: CardCell | string | undefined) => (c === "P" ? "picked up" : (c ?? "blank"));
  return `${name}: this device had scores not saved (${holes.map((i) => `hole ${holeNumber(i, firstHole)}: ${said(cells[i])}`).join(", ")}). ${why}`;
}
