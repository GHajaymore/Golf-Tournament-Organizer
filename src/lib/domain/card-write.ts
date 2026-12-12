import { holeNumber } from "@/lib/domain/hole-number";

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

export type HoleConflict = { index: number; read: CardCell; theirs: CardCell; mine: CardCell };

/** `C` is what the caller's cells can be: plain strokes, or strokes and "P" (a hole said to be picked up, `cardCells`). */
export type CardWrite<C extends CardCell = number | null> =
  | { ok: true; card: (C | null)[]; wrote: number[] }
  | { ok: false; conflicts: HoleConflict[] };

export function writeWhatChanged<C extends CardCell = number | null>(input: {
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
  const conflicts: HoleConflict[] = [];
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

/** What a refusal says, in words, naming each hole and both numbers (or "picked up"). `firstHole` is 10 on a back nine. */
export function cardConflictWords(conflicts: readonly HoleConflict[], firstHole = 1): string {
  const said = (cell: CardCell) => (cell === "P" ? "picked up" : (cell ?? "blank"));
  const part = (c: HoleConflict) =>
    `hole ${holeNumber(c.index, firstHole)} is now ${said(c.theirs)}, you have ${said(c.mine)}`;
  return `This card was changed elsewhere since you opened it (${conflicts.map(part).join("; ")}). Nothing was overwritten.`;
}

/**
 * AFTER A SAVE: what the screen holds now. The holes the person has not touched
 * since the save was sent take the server's value (a phone's hole 5 appears);
 * a hole they have typed since keeps what they typed, and goes with the next save.
 */
export function adoptStored(
  current: readonly (number | null)[],
  sent: readonly (number | null)[],
  stored: readonly (number | null)[],
): (number | null)[] {
  const size = Math.max(current.length, stored.length);
  return Array.from({ length: size }, (_, i) =>
    (current[i] ?? null) === (sent[i] ?? null) ? (stored[i] ?? null) : (current[i] ?? null),
  );
}
