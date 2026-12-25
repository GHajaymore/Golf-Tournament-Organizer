/**
 * The boundary for the club's course library (R2a, Security Lead S5).
 *
 * Every action in `actions/courses.ts` is typed, and every type is ERASED at
 * runtime: a `"use server"` export is a public endpoint, so what arrives is
 * whatever the caller sent. Three things were found that way:
 *
 *   `played`   read as `input.played ?? "ask"` and handed on as given. Any
 *              string that was not "ask" or "keep-history" fell through
 *              `settlePlayedCards` and RE-SCORED the played rounds with no
 *              question asked.
 *   numbers    `par: NaN` slipped past `teeCheck` (both comparisons are
 *              false) and `slopeRating: NaN` beside a real course rating
 *              cleared the "rating without slope" refusal and was stored as
 *              slope 0 — the state that refusal exists to prevent.
 *   strings    `input.name.trim()` threw on a non-string, and a name, a town
 *              or a pasted row had no length.
 *
 * Same discipline as `score-payload.ts`: parse rather than trust, refuse in
 * words rather than repair, and write nothing for a bad payload.
 */

import type { CannotKeep, CardCorrected, TournamentLeft } from "./card-corrected-words";
import type { HoleResult } from "./types";

/** With `CardCorrected`: what a corrected card left unfinished, and what became of the completed and archived tournaments scored on it. */
export interface CourseResult extends CardCorrected {
  ok: boolean;
  error?: string;
  /** Set when the change would re-score a round that already holds cards.
   *  Not an error: the organizer may well mean it, and comes back with
   *  force once they have been told what it costs. */
  needsConfirm?: boolean;
  cards?: number;
  /** Every tournament of the club's those cards belong to, so the question names them. Never a casual round. */
  events?: string[];
  /** The ones whose old card cannot be kept. Both lists are on every question, and Keep is offered only when both are empty. */
  cannotKeep?: CannotKeep;
  /** The live ones, which Re-score moves. Names repeat in a club, so the screen is told and never works one list out from another. */
  rescores?: string[];
  /** The completed and archived ones. */
  stays?: TournamentLeft[];
  courseId?: string;
  /** A figure changed over one another screen saved since it was seen: what the club holds now (D19-UNTOUCHED-BOX). */
  changed?: Record<string, unknown>;
  /** The match's holes, worked again from its saved cards because the course they are scored on moved (F5). */
  reworked?: HoleResult[];
  /** Taking the directory's card, which has no stroke index: the club's own was kept, and is not marked checked. */
  keptOwnIndex?: boolean;
  /** Taking the directory's card: the directory's own card moved since the check, nothing was taken, and the check is to be made again (D22). */
  checkAgain?: boolean;
  /**
   * What a press that was taken has to say beside "Saved": the figures it did not send, kept because another screen changed them
   * (D19-UNTOUCHED-BOX, Q1); or the tournament's tees chosen while a round keeps its own (n6): "Saved: Yellow from Round 2. Round 1
   * keeps White, because it has started."
   */
  said?: string;
  /**
   * The club already held exactly the card this press sent (rule 4), by Save course or by Take the directory's card: nothing was
   * written, stamped, or kept for a scored round. The door cannot tell a resend from another organizer who saved it first, so the
   * screen claims neither (Golf, "Check source wording, 23 Dec").
   */
  already?: boolean;
}

export type PlayedCardChoice = "ask" | "keep-history" | "rescore";

const PLAYED: readonly string[] = ["ask", "keep-history", "rescore"];

/** What to do about rounds already scored. Anything unrecognised is the question, never the answer. */
export function playedChoice(value: unknown): PlayedCardChoice {
  return typeof value === "string" && PLAYED.includes(value) ? (value as PlayedCardChoice) : "ask";
}

export const MAX_NAME = 120;
export const MAX_TOWN = 120;
export const MAX_ROW = 600;
export const MAX_URL = 500;

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isOptionalText = (v: unknown, max: number) => v === undefined || v === null || isText(v, max);

/** A hole row typed into the editor: numbers, blanks allowed (NaN), at most eighteen. */
function isHoleRow(v: unknown): boolean {
  return Array.isArray(v) && v.length <= 18 && v.every((n) => typeof n === "number");
}

const SHAPE = "That course didn't arrive in the shape it should. Reload the page and try again.";

/** A course typed into the editor: `saveClubCourse`. Null when it is fit to read. */
export function courseInputProblem(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return SHAPE;
  const c = input as Record<string, unknown>;
  if (typeof c.name !== "string") return "Enter a course name.";
  if (c.name.length > MAX_NAME) return `A course name is at most ${MAX_NAME} letters.`;
  if (!isOptionalText(c.city, MAX_TOWN)) return `A town is at most ${MAX_TOWN} letters.`;
  if (!isHoleRow(c.pars) || !isHoleRow(c.yards) || !isHoleRow(c.strokeIndex)) return SHAPE;
  if (c.id !== undefined && typeof c.id !== "string") return SHAPE;
  if (c.distanceUnit !== undefined && typeof c.distanceUnit !== "string") return SHAPE;
  return null;
}

/** A set of tees: `saveTee`. Every number must be a real one before `teeCheck` reads it. */
export function teeInputProblem(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return SHAPE;
  const t = input as Record<string, unknown>;
  if (typeof t.name !== "string") return "Give the tees a name — Blue, White, Red.";
  if (t.name.length > 60) return "A tees name is at most 60 letters.";
  if (typeof t.gender !== "string") return SHAPE;
  for (const key of ["courseRating", "slopeRating", "par"] as const) {
    if (typeof t[key] !== "number" || !Number.isFinite(t[key])) {
      return "Course Rating, Slope Rating and Par must be numbers. Leave a rating at 0 if you don't have it yet.";
    }
  }
  return null;
}

/** A card pasted from a club's website: `importClubCourseCard`. */
export function cardImportProblem(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return SHAPE;
  const c = input as Record<string, unknown>;
  if (typeof c.name !== "string") return "Enter a course name.";
  if (c.name.length > MAX_NAME) return `A course name is at most ${MAX_NAME} letters.`;
  if (!isOptionalText(c.city, MAX_TOWN)) return `A town is at most ${MAX_TOWN} letters.`;
  if (!isText(c.pars, MAX_ROW) || !isText(c.strokeIndex, MAX_ROW) || !isOptionalText(c.yards, MAX_ROW)) {
    return "Paste the card's rows as text — the pars, the stroke index and, if you have them, the yards.";
  }
  if (c.holes !== undefined && c.holes !== null && typeof c.holes !== "number") return SHAPE;
  if (!isOptionalText(c.sourceUrl, MAX_URL * 4)) return SHAPE;
  return null;
}
