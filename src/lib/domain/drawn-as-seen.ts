/**
 * A WRITE IS FOR THE DRAW ITS PAGE SAW (n13, n14; design-redraw-race-final, section 1, 23 Dec 2026). THE ONE RULE.
 *
 * A place in a draw, or a kept match, can hold another pair by the time a press lands: a card corrected in a closed
 * round makes a knockout's draw again, Draw again gives a final new sides. A press that names only the PLACE then
 * writes onto whoever holds it now: "Ann won" pressed on Ann v Dee was recorded as Ann beat Cal, a match nobody
 * played. So every save carries the two sides its page drew (`seen`), and is taken only while they still hold it.
 *
 *   a pair sent, SLOTTED (a match):         the same ids in the same slots, so a redraw that only swaps them refuses;
 *   a pair sent, NOT slotted (a knockout):  the same two ids in either order;
 *   no pair:                                taken only while it has never been drawn again;
 *   a pair the door cannot read:            "bad", refused at the door, never read as none.
 *
 * Pure. Every door and page asks it; `drawn-as-seen-and-its-words.test.ts` holds it to a table worked by hand.
 */

/** Two sides in slot order [A, B]: team ids on a match of sides, else player ids. */
export type Sides = readonly [string, string];

/** The ONE reader of a row's sides: pages, doors and the results file all name a match's sides this way. */
export function sidesOf(row: { teamAId: string; teamBId: string; playerAId: string; playerBId: string }): Sides {
  return row.teamAId || row.teamBId ? [row.teamAId, row.teamBId] : [row.playerAId, row.playerBId];
}

/** The longest id a page can send: a cuid is 25, a test's invented id a little more. */
const LONGEST_ID = 64;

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

/** Whether a write sent with `seen` is for the draw as it is `now`. See the table at the top. */
export function drawnAsSeen(input: { now: Sides; seen: Sides | null; slotted: boolean; drawnAgain: boolean }): boolean {
  const { now, seen } = input;
  if (seen === null) return !input.drawnAgain;
  if (!now[0] || !now[1]) return false;
  if (input.slotted) return seen[0] === now[0] && seen[1] === now[1];
  return [seen[0], seen[1]].sort().join("|") === [now[0], now[1]].sort().join("|");
}

/** "a|b", as a tie is written down beside its result or report (`BracketWinner.players`, `BracketReport.players`). */
export function sidesWritten(sides: Sides): string {
  return `${sides[0]}|${sides[1]}`;
}

/** The sides a row wrote down ("a|b"), or null for "" (a row from before A074) and anything unreadable. */
export function sidesRead(written: string): Sides | null {
  const seen = cleanSeen(written ? written.split("|") : null);
  return seen === "bad" ? null : seen;
}
