import type { PickUpMark } from "./pick-up-mark";

/**
 * A HOLE AS A CARD SCREEN HOLDS IT: its figure, and what the scorer said of it (A063, 11 Dec 2026).
 *
 * The phone used to hold and send the number alone, so a pick-up and a score holed in the same figure were one
 * thing, and the app guessed which. One value a hole now says both, so the two can never come apart on their way
 * through the queue, the copy on the device and the chooser:
 *
 *   - `"P7"`  Picked up was pressed; 7 is the figure recorded for the hole (`stablefordPickUp`);
 *   - `"H7"`  the scorer put in a 7: the hole was holed out in 7;
 *   - `7`     a 7 nobody has said anything about: a card saved before the mark, or one this phone kept while it was
 *             still on an older version of the page. It is sent with nothing said (`marksOf`), exactly as it came;
 *   - `null`  no score.
 *
 * A plain list of numbers is therefore already a valid card, which is what lets an older copy land.
 */
export type KeptHole = number | `P${number}` | `H${number}` | null;

/** What two keepers of one hole are compared on: "P" for a pick-up whatever its figure, else the figure (`cardCells`). */
export type HoleAnswer = number | "P" | null;

/** The figure and the mark in a value; anything that is not one reads as no score (a device copy is never trusted). */
function read(hole: unknown): { figure: number | null; mark: PickUpMark } {
  if (typeof hole === "number") return { figure: Number.isFinite(hole) ? hole : null, mark: null };
  if (typeof hole !== "string" || (hole[0] !== "P" && hole[0] !== "H") || hole.length < 2) return { figure: null, mark: null };
  const figure = Number(hole.slice(1));
  return Number.isInteger(figure) ? { figure, mark: hole[0] === "P" } : { figure: null, mark: null };
}

/** A score somebody put in: the hole was holed out in it. Null clears the hole. */
export const holedIn = (figure: number | null): KeptHole => (figure === null ? null : `H${figure}`);

/** Picked up was pressed, and this is the figure recorded for it. No figure (no par on the card): nothing recorded. */
export const pickedUpAt = (figure: number | null): KeptHole => (figure === null ? null : `P${figure}`);

/** The strokes and the marks of a stored card, as one card of `holes` holes. */
export function keptCard(
  strokes: readonly (number | null)[] | null | undefined,
  marks: readonly PickUpMark[] | null | undefined,
  holes: number,
): KeptHole[] {
  return Array.from({ length: holes }, (_, i) => {
    const figure = strokes?.[i] ?? null;
    if (typeof figure !== "number") return null;
    const mark = marks?.[i] ?? null;
    return mark === true ? pickedUpAt(figure) : mark === false ? holedIn(figure) : figure;
  });
}

/** The number on a hole, whatever was said of it: what is added up and what is sent as `strokes`. */
export const figureOf = (hole: KeptHole | "P" | undefined): number | null => read(hole).figure;
export const figuresOf = (card: readonly (KeptHole | undefined)[]): (number | null)[] => Array.from(card, figureOf);

/** What was said of each hole, sent beside the figures: true picked up, false holed out, null nothing said. */
export const marksOf = (card: readonly (KeptHole | undefined)[]): PickUpMark[] => Array.from(card, (h) => read(h).mark);

/** A hole as two cards are compared on it. Takes a server's "P" as well as a phone's. */
export function answerOf(hole: KeptHole | "P" | undefined): HoleAnswer {
  if (hole === "P") return "P";
  const { figure, mark } = read(hole);
  return figure !== null && mark === true ? "P" : figure;
}
export const answersOf = (card: readonly (KeptHole | undefined)[]): HoleAnswer[] => Array.from(card, answerOf);

/** Two values say the same of a hole. A 7 nobody spoke of and a 7 holed do; a 7 holed and a pick-up at 7 do not. */
export const sameAnswer = (a: KeptHole | "P" | undefined, b: KeptHole | "P" | undefined): boolean => answerOf(a) === answerOf(b);

/**
 * `mine` says something of a hole `theirs` holds at the same figure with nothing said: a 7 pressed over a 7 from before
 * the mark. Nothing for a person to choose between, and still something to send.
 */
export const saysMore = (mine: readonly KeptHole[], theirs: readonly KeptHole[]): boolean =>
  mine.some((hole, i) => read(hole).mark !== null && figureOf(hole) === figureOf(theirs[i]) && read(theirs[i]).mark === null);

/** A hole in words, for a sentence about it. */
export function holeWords(hole: KeptHole | "P" | undefined): string {
  const answer = answerOf(hole);
  return answer === "P" ? "picked up" : answer === null ? "blank" : String(answer);
}
