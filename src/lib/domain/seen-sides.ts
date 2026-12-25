/**
 * THE TWO SIDES A PAGE SAYS IT DREW, READ SAFELY. Part of the rule in `drawn-as-seen.ts`, which hands it on to every door. In a file
 * of its own because the player's card reads only this of it, and that page is held to a size (`e2e/weight-budget.json`).
 */

/** Two sides in slot order [A, B]: team ids on a match of sides, else player ids. */
export type Sides = readonly [string, string];

/** The longest id a page can send: a cuid is 25, a test's invented id a little more. */
export const LONGEST_ID = 64;

/**
 * What a door was sent, made safe: nothing (undefined or null) is `null`; two different, non-empty strings of at most
 * 64 characters are the sides; ANYTHING else ("one id, the same id twice, three, a number, an object") is "bad".
 */
export function cleanSeen(raw: unknown): Sides | null | "bad" {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length !== 2) return "bad";
  const [a, b] = raw as unknown[];
  const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= LONGEST_ID;
  if (!id(a) || !id(b) || a === b) return "bad";
  return [a, b];
}
