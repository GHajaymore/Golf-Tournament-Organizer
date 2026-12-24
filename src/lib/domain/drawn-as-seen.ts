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
 * A KNOCKOUT TIE HAS A THIRD FACT ON IT: WHO HAS WON. A press on one says that too (`showed`), at the foot of this file; and a press
 * on a player's report says which report it was.
 *
 * Pure. Every door and page asks it; `drawn-as-seen-and-its-words.test.ts` holds it to a table worked by hand.
 */
import { cleanMargin, marginSaid } from "./score-payload";
import { clearedOverUnseen, judgePress, typedOverUnseen, type SeenFact } from "./seen-figure";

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

/* ── TWO STAFF ON THE SAME TIE (Golf Product Lead, 24 Dec 2026, thirteenth sheet, item 4) ──────────────────────────────
 *
 * The two players a page drew do not tell two desks apart: Ann v Dee stays Ann v Dee while one says Ann won and the other says
 * Dee. The second result was put over the first, or the second "Ann won" was read as taking Ann's off, and both were told yes.
 *
 * So every press on a tie says which winner its page SHOWED, a player or nobody, and is taken only while that is the result that
 * is in. Otherwise the result in stands, nothing is written, and the presser is told what stands. The first to land stands because
 * the second never saw it: whether that was minutes ago or this instant is one case, for the page is compared and not the clock.
 */

/**
 * What a page showed as the winner of a tie, made safe as an id is: a player's id, or "" for nobody. Null for anything else, a page
 * loaded before this was sent among them: it does not say, and is refused as out of date.
 */
export function cleanShowed(raw: unknown): string | null {
  return typeof raw === "string" && raw.length <= LONGEST_ID ? raw : null;
}

/**
 * WHAT THE PAGE THAT SENT A PRESS ON A TIE SAID: the press, and the winner it showed.
 *
 *   winner     a player named as the winner, on the draw or as the only player of a flight. The winner it showed, pressed again, is
 *              taken back; so a second press of the SAME winner takes nothing back unless the page showed that winner;
 *   first      a result with how it was won: the To play list, Score entry's list, a report approved. Only ever a tie's first;
 *   take back  Undo and Change result, a lone winner's record taken back, and the play-off for third's Clear the result;
 *   margin     typed beside the winner the page showed. `seen`: the margins its box showed, the newest first, "" for none: one, or after
 *              an answer that never came every one the club may hold. A margin has no first and second press: the one a desk replaces
 *              has to be one it could read (fourteenth and seventeenth sheets).
 */
export type PressedAs =
  | { press: "winner"; winnerId: string; showed: string }
  | { press: "first" | "take back"; showed: string }
  | { press: "margin"; showed: string; seen: readonly [string, ...string[]]; typed: string };

/** What a press that is taken does: "in already" is answered yes and writes nothing. */
export type TieDoes = "record" | "change" | "take back" | "in already";
type TieRefused = "has a result" | "has changed" | "was taken back" | "nothing to take back" | "margin not kept";

/** THE TABLE of the ruling. `now`: who has won as the tie stands under the event's lock, or "". Of a margin, the winner's half of it. */
export function resultAsShown(now: string, pressed: PressedAs): TieDoes | TieRefused {
  const { showed } = pressed;
  if (pressed.press === "margin") return now !== "" && now === showed ? "change" : "margin not kept";
  if (pressed.press === "first") return now !== "" ? "has a result" : showed === "" ? "record" : "was taken back";
  if (pressed.press !== "winner" || (showed !== "" && pressed.winnerId === showed)) {
    if (now === "") return "nothing to take back";
    return now === showed ? "take back" : "has changed";
  }
  if (now === pressed.winnerId) return "in already";
  if (now === showed) return now === "" ? "record" : "change";
  return now === "" ? "was taken back" : "has a result";
}

const TO_SEE_THE_DRAW = "Reload to see the draw as it is.";
export const NOTHING_TO_TAKE_BACK = "That tie has no result to take back.";

/** The ruling's sentences, word for word. `stands`: the result that is in, "Ann beat Dee"; "" where nobody has won. */
function refusedWords(why: TieRefused, stands: string): string {
  if (why === "has a result") return `That tie already has a result: ${stands}, so nothing was recorded. ${TO_SEE_THE_DRAW}`;
  if (why === "has changed") return `That result has changed since this page was loaded${stands ? `: ${stands}` : ""}, so nothing was taken back. ${TO_SEE_THE_DRAW}`;
  if (why === "was taken back") return `That result was taken back since this page was loaded, so nothing was recorded. ${TO_SEE_THE_DRAW}`;
  if (why === "nothing to take back") return NOTHING_TO_TAKE_BACK;
  return "That tie's winner was changed or taken back after this page was drawn, so this margin was not kept. Reload the draw and type it again.";
}

/**
 * THE ONE CHECK, for every door: asked on the transaction that holds the event's lock, of the result read there. The answer is what the
 * press does, or why it is refused.
 */
export function asThePageShowed(tie: Standing, pressed: PressedAs): AsShown {
  const does = resultAsShown(tie.now, pressed);
  if (does !== "record" && does !== "change" && does !== "take back" && does !== "in already") return { ok: false, error: refusedWords(does, tie.stands) };
  return pressed.press === "margin" ? marginAsShown({ margin: tie.margin ?? "" }, pressed) : { ok: true, does };
}

/** A tie as it stands under the event's lock: who has won, or "", and "Ann beat Dee"; and of a margin's press, the margin that is in. */
type Standing = { now: string; stands: string; margin?: string };
/** `changed`, on the refusal of a margin alone: the one that is in, for the box to show. */
type AsShown = { ok: true; does: TieDoes } | { ok: false; error: string; changed?: { result: string } };

/** A margin decides the result, so it is judged as every figure that decides is (`seen-figure.ts`, rules 2 and 4), as the club keeps one. */
const MARGIN: readonly SeenFact[] = [{ name: "result", parts: ["result"], decides: true, clean: (_part, value) => cleanMargin(value) }];

/**
 * The margin's half, once the winner is the one the page showed. The margin that is in, typed again, is a yes that writes nothing;
 * otherwise the one that is in has to be one the page showed, or it is named, and the next press is judged like a first one.
 */
function marginAsShown(tie: { margin: string }, { seen, typed }: { seen: readonly [string, ...string[]]; typed: string }): AsShown {
  const judged = judgePress(MARGIN, { result: tie.margin }, { result: typed }, seen.map((result) => ({ result })));
  if (judged.ok) return { ok: true, does: judged.write.length === 0 ? "in already" : "change" };
  const held = marginSaid(tie.margin);
  return { ok: false, error: typed ? typedOverUnseen(held, typed) : clearedOverUnseen(held), changed: { result: tie.margin } };
}

/* ── A PLAYER'S REPORT THAT WAITS (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 1) ─────────────────────────────
 *
 * A tie holds one report, and a second is written over the first. So Approve and Turn down say which report their page showed, and are
 * taken only while the report that waits is that one. Compared with what the page showed and never with the clock: replaced, and then
 * filed again exactly as it was, it is the one the page showed.
 */

/** A report as a page showed it: who reported it, who won, and the margin AS THE ROW HOLDS IT ("3 and 2", and never the "3&2" it is drawn as). */
export type ReportShown = { by: string; winnerId: string; margin: string };

/** The ONE reader of a report's row for that: the two screens that send it and the club that compares it. */
export function reportShown(row: { reportedById: string; winnerId: string; result: string }): ReportShown {
  return { by: row.reportedById, winnerId: row.winnerId, margin: row.result };
}

/** What a door was sent, made safe. Null where any of the three is not said: a page loaded before this was sent, refused as out of date. */
export function cleanReportShowed(raw: unknown): ReportShown | null {
  if (typeof raw !== "object" || raw === null) return null;
  const sent = raw as Record<string, unknown>;
  const [by, winnerId, margin] = [cleanShowed(sent.by), cleanShowed(sent.winnerId), cleanShowed(sent.margin)];
  return by === null || winnerId === null || margin === null ? null : { by, winnerId, margin };
}

/**
 * THE ONE COMPARISON, for Approve and Turn down: asked on the transaction that holds the event's lock, of the report read there.
 * `said`: what the report waiting says, "Dee reported beating Ann 1 up".
 */
export function reportAsThePageShowed(waiting: ReportShown & { said: string }, showed: ReportShown, press: "approve" | "turn down"): { ok: true } | { ok: false; error: string } {
  if (waiting.by === showed.by && waiting.winnerId === showed.winnerId && waiting.margin === showed.margin) return { ok: true };
  const not = press === "approve" ? "nothing was recorded" : "nothing was turned down";
  return { ok: false, error: `That report has changed since this page was loaded: ${waiting.said}, so ${not}. Reload to see the report as it is.` };
}
