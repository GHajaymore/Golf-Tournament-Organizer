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

/** The place a copy was made at: the event on a player's own match page; the event and the round at the round code. */
type MadeAt = { eventId: string; stageId?: string };

/** What a copy kept on a phone says of where it was made. It goes with `seen`, after it, and means nothing to anything but `madeHere`. */
export function madeInOf(at: MadeAt): string {
  return at.stageId ? `${at.eventId}|${at.stageId}` : at.eventId;
}

/** Two ids and the bar between them. */
const LONGEST_MADE_IN = LONGEST_ID * 2 + 1;

/** What a door was sent, made safe. Anything it cannot read is a copy that does not say: never "bad", never thrown on. */
export function cleanMadeIn(raw: unknown): string | null {
  return typeof raw === "string" && raw.length > 0 && raw.length <= LONGEST_MADE_IN ? raw : null;
}

/** THE ONE COMPARISON, of the whole. A copy that does not say was made nowhere this can answer for. */
export function madeHere(madeIn: string | null, here: MadeAt): boolean {
  return madeIn !== null && madeIn === madeInOf(here);
}

/** Whether a write sent with `seen` is for the draw as it is `now`. See the table at the top. */
export function drawnAsSeen(input: { now: Sides; seen: Sides | null; slotted: boolean; drawnAgain: boolean }): boolean {
  const { now, seen } = input;
  if (seen === null) return !input.drawnAgain;
  if (!now[0] || !now[1]) return false;
  if (input.slotted) return seen[0] === now[0] && seen[1] === now[1];
  return [seen[0], seen[1]].sort().join("|") === [now[0], now[1]].sort().join("|");
}

/**
 * The same question asked of a match's ROW: is it still the match this write is for? A door that judges a press in its order
 * (`domain/save-order.ts`) asks it first of the very row it judges by, so a press for an old pair is never judged against the
 * new one's presses, and never kept among them.
 */
export function stillThisDraw(row: { teamAId: string; teamBId: string; playerAId: string; playerBId: string; drawnFrom: string }, seen: Sides | null): boolean {
  return drawnAsSeen({ now: sidesOf(row), seen, slotted: true, drawnAgain: !!row.drawnFrom });
}

/**
 * The sides a write holds in its WHERE, so a redraw that lands between the door's read and its write leaves it 0 rows:
 * the player ids (or a match of sides' team ids) as sent, or, with no pair, a match never drawn again.
 */
export function asDrawn(
  seen: Sides | null,
  row: { teamAId: string; teamBId: string },
): { playerAId: string; playerBId: string } | { teamAId: string; teamBId: string } | { drawnFrom: "" } {
  if (seen === null) return { drawnFrom: "" };
  if (row.teamAId || row.teamBId) return { teamAId: seen[0], teamBId: seen[1] };
  return { playerAId: seen[0], playerBId: seen[1] };
}

/** In the DATA of every write that carries `asDrawn`: the database refuses a result on a match drawn again without it. */
export const STAMPED = { writeNo: { increment: 1 } } as const;
/** Its twin for a card's first write: a row made under the rule starts at one, where a build that does not know it starts at none. */
export const STAMPED_NEW = { writeNo: 1 } as const;

/** A match's record of the sides it was drawn with before, oldest first. "" or anything unreadable is no history. */
export function readDrawnFrom(json: string): { a: string; b: string; at: string }[] {
  if (!json) return [];
  try {
    const list: unknown = JSON.parse(json);
    if (!Array.isArray(list)) return [];
    return list.flatMap((e) => {
      if (!e || typeof e !== "object") return [];
      const { a, b, at } = e as Record<string, unknown>;
      return typeof a === "string" && typeof b === "string" && typeof at === "string" ? [{ a, b, at }] : [];
    });
  } catch {
    return [];
  }
}

/** What a page does with a copy found on the device: lay it on the card only if it was made for this draw. */
export function copyIsForThisDraw(input: { copySeen: Sides | null; page: Sides; drawnAgain: boolean }): boolean {
  return drawnAsSeen({ now: input.page, seen: input.copySeen, slotted: true, drawnAgain: input.drawnAgain });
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
