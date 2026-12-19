import { readDecimal, readWhole } from "@/lib/domain/decimal-text";

/**
 * WHAT A SELF-SAVING NUMBER BOX DOES WITH WHAT WAS TYPED, ONCE IT IS LEFT (D7, 8 Dec 2026).
 *
 * The cut's box, the qualifiers' box and a round robin's points boxes save themselves when they are left.
 * Each was bound to a NUMBER and turned every key into one, with a fallback for a box that held none:
 * `setN(figureOr(readWhole(text), 1) || 1)`. A box cleared to retype was therefore the fallback for a
 * moment, React wrote that figure back into the empty box, and the next key was typed beside it. A
 * secretary who cleared the cut's 16 and typed 6 had "16" on the screen, and 16 was saved when the box
 * was left: a wrong cut, stored (the QA gate on #1544, F2, worked from React's own source).
 *
 * So the box holds the TEXT while it is being typed in (`SelfSavingNumber`) and reads it once, here, when
 * it is left. Nothing typed is ever replaced by a fallback: a box left empty, or holding something that
 * is not a figure this box takes, goes back to the figure it had and says why.
 */

/** What this box takes. `whole`: a count of players ("6.5" is not one); otherwise a decimal (a points value). */
export type FigureRule = { whole: boolean; min?: number; max?: number };

export type LeftWith =
  /** Nothing to send: the box holds the figure it had. */
  | { kind: "keep" }
  | { kind: "save"; value: number }
  /** The box goes back to the figure it had, and says why. */
  | { kind: "refuse"; why: "blank" | "unreadable" | "below" | "above" };

/**
 * The one reading of a self-saving number box, when it is left.
 *
 * `typed` is the box's text; `badInput` is the browser's word that a number box holds text it cannot
 * read (it then hands back "" for it, which is not the same as an empty box). `saved` is the figure the
 * box had before anything was typed.
 */
export function figureOnLeave(typed: string, saved: number, rule: FigureRule, badInput = false): LeftWith {
  const read = readFigure(typed, rule, badInput);
  if (read.kind === "refuse") return read;
  return read.value === saved ? { kind: "keep" } : { kind: "save", value: read.value };
}

/** Why a box's text is not a figure it takes. */
export type FigureRefused = "blank" | "unreadable" | "below" | "above";

/**
 * THE ONE READING OF A NUMBER BOX'S TEXT, against what the box takes: the figure, or why not. Never a
 * fallback. The self-saving box reads it when it is left (`figureOnLeave`); a form's box, saved by a
 * button, reads it as it is typed and again when the button is pressed (`FormNumber.tsx`).
 */
export function readFigure(typed: string, rule: FigureRule, badInput = false): { kind: "figure"; value: number } | { kind: "refuse"; why: FigureRefused } {
  if (badInput) return { kind: "refuse", why: "unreadable" };
  const read = rule.whole ? readWhole(typed) : readDecimal(typed);
  if (read.kind === "blank") return { kind: "refuse", why: "blank" };
  if (read.kind === "unreadable") return { kind: "refuse", why: "unreadable" };
  const value = read.value;
  if (rule.min !== undefined && value < rule.min) return { kind: "refuse", why: "below" };
  if (rule.max !== undefined && value > rule.max) return { kind: "refuse", why: "above" };
  return { kind: "figure", value };
}

/**
 * The words under a FORM's number box that holds nothing it takes. Unlike a self-saving box it does not go
 * back: it keeps what was typed, so the person sees it, and its button saves nothing until it is put right.
 * "The interval is empty. Type a whole number from 1 to 30."
 */
export function figureNeeded(what: string, rule: FigureRule, why: FigureRefused): string {
  const wanted = figureWanted(rule);
  return why === "blank" ? `${what} is empty. Type ${wanted}.` : `${what} takes ${wanted}.`;
}

/**
 * A form box's text, AS IT IS TYPED: the figure the screen now holds (its preview, its button's words), or null
 * to leave the screen's figure as it was. Never a fallback, and nothing is put back in the box: "" while a box
 * is cleared to retype is null, so the 10 stays the screen's figure until "8" is typed, and then it is 8.
 */
export function figureWhileTyping(typed: string, rule: FigureRule, badInput = false): number | null {
  const read = readFigure(typed, rule, badInput);
  return read.kind === "figure" ? read.value : null;
}

/** A form box's text WHEN IT IS LEFT, or its button is pressed: "" when it is a figure it takes, else the words under it. */
export function formBoxProblem(typed: string, what: string, rule: FigureRule, badInput = false): string {
  const read = readFigure(typed, rule, badInput);
  return read.kind === "figure" ? "" : figureNeeded(what, rule, read.why);
}

/**
 * WHAT A FORM'S BUTTON REFUSES FOR: each typed box still ON THE FORM that is not a figure it takes, with its
 * words (key → words). A box that has left the form — a player taken off a bill's line after their shares box
 * was emptied — is not judged: it is not on the screen, so its words could not be seen nor the box put right,
 * and the button would refuse in silence (QA gate on #1558, NO-GO 2). `onForm` absent: every box is on it.
 */
export function refusedDrafts(
  drafts: Readonly<Record<string, { text: string; bad: boolean }>>,
  what: (key: string) => string,
  rule: FigureRule,
  onForm?: readonly string[],
): Record<string, string> {
  const on = onForm ? new Set(onForm) : null;
  const out: Record<string, string> = {};
  for (const [key, d] of Object.entries(drafts)) {
    if (on && !on.has(key)) continue;
    const problem = formBoxProblem(d.text, what(key), rule, d.bad);
    if (problem) out[key] = problem;
  }
  return out;
}

/** No shares box on the form; one value, so the screen's render never sees a fresh `[]`. */
const NO_SHARE_BOXES: readonly string[] = Object.freeze([]);

/**
 * WHICH OF A BILL'S SHARES BOXES ARE ON THE FORM (MoneyClient): one per person on the line, and only while the
 * line has two or more people and is split by shares. With one person left there is nothing to divide, so the
 * Split choice and every box go, though the mode stays "shares" underneath.
 *
 * The screen draws its shares words from this answer and Save settles exactly this answer. They were two
 * different tests (the render asked for two or more people, Save asked only for the mode), so a box emptied
 * and then left alone on the line by Pick was hidden and still judged: Save refused with no words on the
 * screen (QA gate 2 on #1558). One answer for both makes that unrepresentable.
 */
export function sharesBoxesOnForm(onLine: readonly string[], splitMode: string): readonly string[] {
  return onLine.length > 1 && splitMode === "shares" ? onLine : NO_SHARE_BOXES;
}

/**
 * WHAT EACH FORM'S NUMBER BOX TAKES, in one place, so the screen, its words and its test agree. Each was a
 * box bound to a NUMBER with a fallback for a box that held none, and so refilled itself when cleared
 * (follow-up to #1544, F2): the tee interval read "108" for a cleared 10 retyped as 8.
 */
export const FORM_NUMBER_BOXES = {
  /** Minutes between groups off one tee (FoursomeMaker). The box has always said 1 to 30. */
  teeInterval: { what: "The interval", rule: { whole: true, min: 1, max: 30 } },
  /** A fixed field's places (EntryTermsCard). "Open" is the other radio, never an empty box; above the plan is the plan's. */
  places: { what: "The number of places", rule: { whole: true, min: 1 } },
  /** Rounds added at once (AddRoundPanel); the most is `MAX_ROUNDS_AT_ONCE`, passed in by the screen. */
  roundsAtOnce: (most: number) => ({ what: "The number of rounds", rule: { whole: true, min: 1, max: most } }),
  /** One player's shares of a bill (MoneyClient). The server keeps a whole number from 0 to 99 (`expenses.ts`). */
  shares: (name: string) => ({ what: `The share for ${name}`, rule: { whole: true, min: 0, max: 99 } }),
} satisfies Record<string, { what: string; rule: FigureRule } | ((...a: never[]) => { what: string; rule: FigureRule })>;

/** "a whole number from 1 to 100", "a whole number, 1 or more", "a number, like 1 or 0.5". */
export function figureWanted(rule: FigureRule): string {
  const kind = rule.whole ? "a whole number" : "a number";
  if (rule.min !== undefined && rule.max !== undefined) return `${kind} from ${rule.min} to ${rule.max}`;
  if (rule.min !== undefined) return `${kind}, ${rule.min} or more`;
  if (rule.max !== undefined) return `${kind}, ${rule.max} or less`;
  return rule.whole ? kind : `${kind}, like 1 or 0.5`;
}

/** The words under the box when what was typed is not kept: what it went back to, and what it takes. */
export function figureRefusal(what: string, saved: number, rule: FigureRule, why: "blank" | "unreadable" | "below" | "above"): string {
  const wanted = figureWanted(rule);
  return why === "blank"
    ? `${what} was left at ${saved}: an empty box is not a number. Type ${wanted}.`
    : `${what} was left at ${saved}: type ${wanted}.`;
}
