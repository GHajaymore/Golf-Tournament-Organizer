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
  if (badInput) return { kind: "refuse", why: "unreadable" };
  const read = rule.whole ? readWhole(typed) : readDecimal(typed);
  if (read.kind === "blank") return { kind: "refuse", why: "blank" };
  if (read.kind === "unreadable") return { kind: "refuse", why: "unreadable" };
  const value = read.value;
  if (rule.min !== undefined && value < rule.min) return { kind: "refuse", why: "below" };
  if (rule.max !== undefined && value > rule.max) return { kind: "refuse", why: "above" };
  return value === saved ? { kind: "keep" } : { kind: "save", value };
}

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
