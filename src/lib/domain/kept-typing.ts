import { holeNumber } from "@/lib/domain/hole-number";
import { sameHole, type AnyHole, type CardCell } from "@/lib/domain/card-write";
import { memoryFound, type Unheard, type UnheardValue } from "@/lib/domain/club-card";
import type { Sides } from "@/lib/domain/drawn-as-seen";
import { holeWords, type KeptHole } from "@/lib/domain/phone-card";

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
  /** The holes a Clear with no answer was to take off, and not typed again since: never put back (`sinceTheClear`). */
  off?: number[];
  /** A match's card: the pair it was typed for, by id in slot order. Draw again keeps the match's id, so the id alone cannot say (n13). */
  seen?: Sides;
  /** The same two by name, for the sentence about typing that is not put back. */
  names?: readonly [string, string];
  /** The order of its presses, as it was found: whether it is one is asked where the copy is taken up (`takeUp`, `domain/page-presses.ts`). */
  from?: unknown;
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

/**
 * A card on the screen, with what decides what of it is kept: the card it was read as, and every score sent and not heard about
 * (`ClubCard`; null where nothing is said of them). `held` is the card the club last said it held, where `read` already names a
 * score in doubt: a match kept by tapping, or its result.
 */
export interface ToKeep<C extends KeptCell = CardCell> {
  now: readonly (C | null)[];
  read: readonly (C | null)[];
  unheard: Unheard<C> | null;
  held?: readonly (C | null)[];
  off?: readonly number[];
}

/** What a card on the screen is compared with: its read, or the score in doubt; and where a Clear was to take a hole off, the club's own word. */
function comparedWith<C extends KeptCell>({ now, read, unheard, held = read, off = [] }: ToKeep<C>, cleared: boolean): (C | null)[] {
  const doubt = unheard ? readInDoubt<C>(now, read, unheard) : read;
  const size = Math.max(now.length, read.length);
  return Array.from({ length: size }, (_, i) => (cleared && off.includes(i) ? held[i] : doubt[i]) ?? null);
}
/** The holes of a card that wait for the club, the ones an older save may still change, and the ones a Clear may not have taken off, included. */
export const waitsOnTheClub = <C extends KeptCell>(card: ToKeep<C>): number[] => notAtTheClub<C | null>(card.now, comparedWith<C>(card, false));

/**
 * WHAT THE DEVICE KEEPS OF A CARD, or null for nothing (19 Dec 2026). A hole Clear was to take off is kept only where the club
 * was never known to have what was on it, so that it can be said; it is read as the club last held it, and not as in doubt.
 */
export function keptCopy<C extends KeptCell>(card: ToKeep<C>): KeptTyping<C> | null {
  const { now, read, unheard, held = read, off = [] } = card;
  if (notAtTheClub<C | null>(now, comparedWith<C>(card, true)).length === 0) return null;
  return {
    cells: [...now],
    read: Array.from({ length: Math.max(now.length, read.length) }, (_, i) => (off.includes(i) ? held[i] : read[i]) ?? null),
    ...(unheard ? { unheard } : {}),
    ...(off.length > 0 ? { off: [...off] } : {}),
  };
}

/** What the store holds, if it is two cards; anything else is nothing kept. */
export function readKeptTyping<C extends KeptCell = CardCell>(raw: string | null): KeptTyping<C> | null {
  if (!raw) return null;
  try {
    const kept = JSON.parse(raw) as (Omit<Partial<KeptTyping<C>>, "unheard"> & { unheard?: unknown }) | null;
    if (!kept || !Array.isArray(kept.cells) || !Array.isArray(kept.read)) return null;
    const off = Array.isArray(kept.off) ? kept.off.filter((i) => Number.isInteger(i)) : [];
    return {
      cells: kept.cells,
      read: kept.read,
      ...(Array.isArray(kept.unheard) ? { unheard: memoryFound<C>(kept.unheard) } : {}),
      ...(off.length > 0 ? { off } : {}),
      // As they were found: whether they say a pair is asked of them by whoever reads them (`cleanSeen`, `namesOnTheCopy`).
      ...(kept.seen ? { seen: kept.seen } : {}),
      ...(kept.names ? { names: kept.names } : {}),
      ...(kept.from ? { from: kept.from } : {}),
    };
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
 * Where the club holds what a save of this device with no answer left, nobody else has changed it: it is read as the club's. What
 * was sent and not heard about stays in doubt, except on a hole the Clear was to take off: nothing of that hole goes from here again.
 */
export function sinceTheClear<C extends KeptCell>(kept: KeptTyping<C>, stored: readonly (C | null)[], holes: number): KeptTyping<C> & { asked: number[] } {
  const club = (i: number) => stored[i] ?? null;
  const every = Array.from({ length: holes }, (_, i) => i);
  const off = new Set(kept.off ?? []);
  const own = (i: number) => [kept.read[i] ?? null, ...(kept.unheard?.get(i) ?? []).map((sent) => sent.v)].some((v) => sameHole(v, club(i)));
  return {
    cells: every.map((i) => (off.has(i) ? club(i) : (kept.cells[i] ?? null))),
    read: every.map((i) => (off.has(i) || own(i) ? club(i) : (kept.read[i] ?? null))),
    ...(kept.unheard ? { unheard: new Map([...kept.unheard].filter(([i]) => !off.has(i))) } : {}),
    asked: every.filter((i) => off.has(i) && !sameHole(kept.cells[i], kept.read[i]) && !sameHole(kept.cells[i], club(i))),
  };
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
export function leaveChangedSince<C extends KeptCell>(back: Pick<KeptTyping<C>, "cells" | "read"> & { holes: number[] }, stored: readonly (C | null)[]): { cells: (C | null)[]; read: (C | null)[]; holes: number[]; left: number[] } {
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
      ? "These were being cleared. Reload to see what is saved."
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

/**
 * THE HOLES OF ONE KEPT COPY THAT THE CLUB MAY NOT HOLD, for a copy that is only read out, never put back or sent: one entered for a
 * pair the match no longer has. A score put back over one sent and never answered for counts as entered, as it does on a card. One a
 * Clear was to take off counts only where the club was never known to have it.
 */
export const waitingOnTheCopy = <C extends KeptCell>({ cells, read, unheard, off }: KeptTyping<C>): number[] =>
  notAtTheClub<C | null>(cells, comparedWith<C>({ now: cells, read, unheard: unheard ?? null, off }, true));
