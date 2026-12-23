import { holeNumber } from "@/lib/domain/hole-number";
import { figureOf, holeWords, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";

/**
 * SAVE ONLY WHAT THIS SCREEN CHANGED, AND ONLY IF THE STORED VALUE IS THE ONE
 * THIS SCREEN READ (6 Dec 2026, the data audit's item 2).
 *
 * A stroke card used to be written WHOLE by the console and by the round code.
 * A screen that loaded a card at ten o'clock and saved it at eleven therefore
 * wrote its ten-o'clock copy of every hole over whatever a phone had saved in
 * between, and nobody was told. This is the one rule that replaces that, for a
 * stroke card, a match's side card and a team's card alike: a caller that says
 * what it READ gets back what its change did, hole by hole.
 *
 *   - a hole the screen did not change is not written: whatever is stored for
 *     it stays (a phone's hole 5 survives a staff save of hole 14);
 *   - a hole the screen changed is written only where the stored value is still
 *     the one the screen read, or already what the screen is sending;
 *   - any other changed hole is a CONFLICT: nothing is written, and the person
 *     is shown the newer value and chooses (`CardConflict`).
 *
 * It is not a merge that picks a winner: two people disagreeing about the SAME
 * hole is always refused and put to a person. Holes nobody disputes simply keep
 * what they had.
 *
 * Pure and given the three cards, so it is the same answer wherever it is asked
 * and the audit test can work it by hand.
 */
export type CardCell = number | "P" | null;

/** A hole as any card screen holds it: a stroke card's `KeptHole`, or a match or side card's cell. Compared with `sameAnswer`. */
export type CardHole = CardCell | KeptHole;

/** Who won a hole, on a match kept by tapping. "H" is halved, never a 'holed' mark: only a mark with a figure is one. */
export type HoleWon = "A" | "B" | "H";
/** A hole of any card a person keeps. */
export type AnyHole = CardHole | HoleWon;

const isWon = (c: AnyHole | undefined): c is HoleWon => c === "A" || c === "B" || c === "H";

/** Do two holes say the same: who won it, letter for letter; a score or a pick-up by what is said of it (`sameAnswer`). */
export const sameHole = (a: AnyHole | undefined, b: AnyHole | undefined): boolean => (isWon(a) || isWon(b) ? a === b : sameAnswer(a, b));

export type HoleConflict<C extends AnyHole = CardCell> = { index: number; read: C | null; theirs: C | null; mine: C | null };

/** `C` is what the caller's cells can be: plain strokes, or strokes and "P" (a hole said to be picked up, `cardCells`). */
export type CardWrite<C extends CardCell | HoleWon = number | null> =
  | { ok: true; card: (C | null)[]; wrote: number[] }
  | { ok: false; conflicts: HoleConflict<C>[] };

export function writeWhatChanged<C extends CardCell | HoleWon = number | null>(input: {
  /** The card the screen read before the person changed anything. */
  read: readonly C[];
  /** The card the screen now holds. */
  sent: readonly C[];
  /** The card the database holds right now. */
  stored: readonly C[];
}): CardWrite<C> {
  const size = Math.max(input.read.length, input.sent.length, input.stored.length);
  const at = (c: readonly C[], i: number): C | null => c[i] ?? null;
  const card: (C | null)[] = Array.from({ length: size }, (_, i) => at(input.stored, i));
  const wrote: number[] = [];
  const conflicts: HoleConflict<C>[] = [];
  for (let i = 0; i < size; i += 1) {
    const read = at(input.read, i);
    const mine = at(input.sent, i);
    if (mine === read) continue; // not this screen's change: the stored hole stands
    const theirs = at(input.stored, i);
    if (theirs === mine) continue; // already what is stored
    if (theirs !== read) {
      conflicts.push({ index: i, read, theirs, mine });
      continue;
    }
    card[i] = mine;
    wrote.push(i);
  }
  return conflicts.length ? { ok: false, conflicts } : { ok: true, card, wrote };
}

/** The same, for a match kept by tapping who won each hole: the holes, not who each phone says won them (the screen asks that). */
export function tapConflictWords(conflicts: readonly { index: number }[], firstHole = 1): string {
  const holes = conflicts.map((c) => holeNumber(c.index, firstHole)).join(", ");
  return `${conflicts.length === 1 ? `Hole ${holes} was` : `Holes ${holes} were`} given a different result somewhere else. Nothing was overwritten.`;
}

/**
 * A PAGE TOO OLD TO SAY WHICH DRAW IT SAW (n13 / n14, 7-b and 1-m, Golf Product Lead, 23 Dec 2026). A press that sends
 * no pair, or one the door cannot read (`cleanSeen` "bad"), on a door that must know which tie or match it was for:
 * nothing is written and no line is kept (the door does not know which it was for), so the club is not said to be told.
 *   press   the draw's own press on a knockout tie
 *   report  a player's report of a knockout tie
 *   match   a match door sent a pair it cannot read
 */
export function outOfDateWords(door: "press" | "report" | "match"): string {
  if (door === "press") return "This page is out of date, so nothing was recorded. Reload it to see the draw as it is.";
  if (door === "report") return "This page is out of date, so your result was not sent on. Reload it to see your match as it is.";
  return "This page is out of date, so nothing was saved. Reload it to see the match as it is.";
}

/** What a refusal says, in words, naming each hole and both numbers (or "picked up"). `firstHole` is 10 on a back nine. */
export function cardConflictWords(conflicts: readonly HoleConflict[], firstHole = 1): string {
  const part = (c: HoleConflict) =>
    `hole ${holeNumber(c.index, firstHole)} is now ${holeWords(c.theirs)}, you have ${holeWords(c.mine)}`;
  return `This card was changed elsewhere since you opened it (${conflicts.map(part).join("; ")}). Nothing was overwritten.`;
}

/**
 * AFTER A SAVE: what the screen holds now. The holes the person has not touched
 * since the save was sent take the server's value (a phone's hole 5 appears);
 * a hole they have typed since keeps what they typed, and goes with the next save.
 * Compared on what is SAID of the hole (`sameAnswer`): a 7 holed and a pick-up at 7 differ. Where the server only
 * repeats the figure with nothing said of it, what this screen says of the hole stands.
 */
export function adoptStored<C extends AnyHole>(
  current: readonly C[],
  sent: readonly C[],
  stored: readonly C[],
): (C | null)[] {
  const size = Math.max(current.length, stored.length);
  return Array.from({ length: size }, (_, i) => {
    const here = current[i] ?? null;
    const there = stored[i] ?? null;
    if (!sameHole(here, sent[i])) return here;
    return typeof there === "number" && there === figureOf(here as CardHole) ? here : there;
  });
}

/**
 * TWO PEOPLE PUT DIFFERENT SCORES ON ONE HOLE: the two cards put in front of the person (`CardConflict`), 12 Dec 2026.
 *
 * They differ ONLY on the holes both changed. A hole only the club changed takes the club's on both, and a hole only this
 * screen changed keeps its score on both, so neither answer loses a score nobody disputes: "Keep mine" used to send the
 * whole screen, blank where a phone had since saved a hole, and "Use theirs" used to drop every hole typed here.
 *
 * Whichever is chosen, the screen has now read `stored`. Null: no hole was changed by both, so there is nothing to ask.
 */
export function twoAnswers<C extends AnyHole>(input: {
  shown: readonly C[];
  /** The card this screen had read. */
  base: readonly C[];
  stored: readonly C[];
}): { mine: (C | null)[]; theirs: (C | null)[] } | null {
  const { shown, base, stored } = input;
  const adopted = adoptStored<C>(shown, base, stored);
  const both = adopted.map((mine, i) => !sameHole(mine, stored[i]) && !sameHole(stored[i], base[i]));
  if (!both.some(Boolean)) return null;
  return { mine: adopted, theirs: adopted.map((mine, i) => (both[i] ? (stored[i] ?? null) : mine)) };
}

/**
 * A question still open, with this phone's figures as they are NOW on the holes it asks about: one scored again under it
 * is what Keep mine sends, so it is what is shown. Null: nothing asked about differs any more.
 */
export function askedNow<C extends AnyHole>(question: { mine: readonly C[]; theirs: readonly C[] }, shown: readonly C[]): { mine: C[]; theirs: C[] } | null {
  const mine = question.mine.map((was, i) => (sameHole(was, question.theirs[i]) ? was : shown[i]));
  return mine.some((m, i) => !sameHole(m, question.theirs[i])) ? { mine, theirs: [...question.theirs] } : null;
}

export type TakenIn<C extends KeptHole = KeptHole> = {
  /** The card the screen holds now. Where it differs from the club's, it is this phone's and still to be sent. */
  card: (C | null)[];
  /** Holes whose score on the screen is now another one: each is said. `ours`: this phone sent it, from a page since left. */
  changed: { index: number; now: KeptHole; had: KeptHole; both: boolean; ours?: boolean }[];
  /** Of those, the holes BOTH changed. The club's figure is on `card`; the person may still ask for theirs. */
  both: number[];
};

/**
 * HOW A PHONE TAKES IN WHAT THE CLUB HOLDS (11 Dec 2026): the one rule, for a partner's card, a player's own, a retry,
 * and a copy found on the phone.
 *
 * `base` is the card `shown` was built on. A hole only the club changed takes the club's figure, a hole only this phone
 * changed keeps it (`adoptStored`), and where both did the CLUB'S STANDS and is named in `both`: this phone's figure was
 * pressed by somebody who had not seen the other one.
 *
 * Whoever calls this moves what the phone has READ on to `stored` in the same breath as the screen takes `card`.
 * Moving the read alone is the fault this was written for: the old figure still on the screen then looks like a change,
 * and the next save puts it back over the committee's.
 */
type Takes<C extends KeptHole> = { shown: readonly (C | null)[]; base: readonly (C | null)[]; stored: readonly (C | null)[] };
/** A card that holds figures and nothing else (the console's side cards) gets figures back. */
export function takeInStored(input: Takes<number>): TakenIn<number>;
export function takeInStored(input: Takes<KeptHole>): TakenIn;
export function takeInStored(input: Takes<KeptHole>): TakenIn {
  const { shown, base, stored } = input;
  const adopted = adoptStored<KeptHole>(shown, base, stored);
  const both = adopted.flatMap((mine, i) => {
    const club = stored[i] ?? null;
    return !sameAnswer(mine, club) && !sameAnswer(club, base[i]) ? [i] : [];
  });
  const card = adopted.map((mine, i) => (both.includes(i) ? (stored[i] ?? null) : mine));
  const changed = card.flatMap((now, i) => {
    const had = shown[i] ?? null;
    return sameAnswer(now, had) ? [] : [{ index: i, now, had, both: both.includes(i) }];
  });
  return { card, changed, both };
}

/**
 * What `takeInStored` changed, said at the card: each hole, its figure now, and the one this phone had where both changed it.
 * A score this phone sent itself, just before the page was loaded again, is nobody else's change and is not called one.
 */
export function takenInWords(whose: string, changed: TakenIn["changed"], firstHole = 1, then = "Check it."): string {
  const said = (holes: TakenIn["changed"], why: string): string[] => {
    if (holes.length === 0) return [];
    const each = holes
      .map((c) => `hole ${holeNumber(c.index, firstHole)} is now ${holeWords(c.now)}${c.both ? `, you had ${holeWords(c.had)}` : ""}`)
      .join("; ");
    return [`${whose} card ${why}. ${each.charAt(0).toUpperCase()}${each.slice(1)}.`];
  };
  const parts = [
    ...said(changed.filter((c) => c.ours), "now has what this phone sent before the page was loaded again"),
    ...said(changed.filter((c) => !c.ours), "was changed at the club or on another phone"),
  ];
  return parts.length ? [...parts, then].join(" ") : "";
}
