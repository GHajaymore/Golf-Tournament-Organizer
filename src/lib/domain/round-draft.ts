import type { GolfRegister } from "./golf-terms";
import { holesPlayed } from "./handicap";
import { addFormatFor } from "./round-choices";
import { cleanIsoDate } from "./round-dates";
import { matchesAndCards, type AskedRound } from "./overall-rounds";
import { isStandingsOverChoice, standingsOverAsked, standingsOverFor, standingsOverForGap } from "./standings-over";
import { figureOr, readWhole } from "./decimal-text";
import { MAX_ROUNDS_AT_ONCE, type StageTypeKey } from "../stage-types";

/**
 * WHAT IS BEING CHOSEN ON ROUNDS & FORMATS, before it is saved (RD-08): one round's own line, a cut, and the rounds still to be added.
 * Pure: what differs from what is stored, what must be answered first, and what is sent. The server asks its own rules again.
 */

/* ------------------------------------------------------------------ one round's line */

/** What changed about one round: only the parts she changed are sent, and a part left out is left as it is. */
export interface RoundChangeSent {
  format?: string;
  holes?: number;
  /** The day it is played on, or "" for none. */
  playedOn?: string;
  /**
   * Where: a course of the club's (null: the event's own), the nine, and the round's own tees there (null: the event's). Each is left
   * out where she did not change it, and then kept as it is stored NOW: a page opened an hour ago undoes nobody's course.
   */
  course?: { courseId?: string | null; nine?: string; teeId?: string | null };
}

export interface RoundDraft {
  format: string;
  holes: number;
  nine: string;
  playedOn: string;
  courseId: string | null;
  /** The round's own tees, or "" for the event's. */
  teeId: string;
}

/** A round as the screen was sent it. */
export interface StoredRound {
  format: string;
  holes: number;
  nine: string;
  playedOn: string;
  courseId: string | null;
  tees?: { teeId: string; courseId: string | null } | null;
}

export function roundDraftOf(r: StoredRound): RoundDraft {
  return { format: r.format, holes: holesPlayed(r.holes), nine: r.nine || "full", playedOn: cleanIsoDate(r.playedOn), courseId: r.courseId, teeId: r.tees?.teeId ?? "" };
}

/** Only what differs. New tees go with the course they are on; a new course leaves the old one's tees behind; a new nine goes alone. */
export function roundChangeOf(r: StoredRound, draft: RoundDraft): RoundChangeSent {
  const was = roundDraftOf(r);
  const course = draft.courseId !== was.courseId;
  const tees = !course && draft.teeId !== was.teeId;
  const nine = draft.holes === 9 && draft.nine !== was.nine;
  return {
    ...(draft.format !== was.format ? { format: draft.format } : {}),
    ...(draft.holes !== was.holes ? { holes: draft.holes } : {}),
    ...(draft.playedOn !== was.playedOn ? { playedOn: draft.playedOn } : {}),
    ...(course || tees || nine
      ? {
          course: {
            ...(course ? { courseId: draft.courseId } : {}),
            ...(tees ? { courseId: r.tees?.courseId ?? draft.courseId, teeId: draft.teeId || null } : {}),
            ...(nine ? { nine: draft.nine } : {}),
          },
        }
      : {}),
  };
}

/* ------------------------------------------------------------------ the cut */

export interface CutDraft {
  /** The round it is made into. */
  into: string;
  how: "" | "everyone" | "count" | "percent";
  count: string;
  percent: string;
  scope: string;
  ties: string;
}

export const CUT_COUNT = "How many players go through? Enter a whole number, 1 or more.";
export const CUT_SHARE = "What share of the field goes through? Enter a whole number from 1 to 99.";

/** The cut as a figure, or what is missing. A cut of everybody is no cut: "Everyone" is the answer for that. */
export function cutSent(d: CutDraft): { ok: true; enabled: boolean; mode: "count" | "percent"; figure: number } | { ok: false; error: string } {
  if (d.how === "everyone") return { ok: true, enabled: false, mode: "count", figure: 0 };
  if (d.how === "count") {
    const n = figureOr(readWhole(d.count), 0);
    return n >= 1 ? { ok: true, enabled: true, mode: "count", figure: n } : { ok: false, error: CUT_COUNT };
  }
  const n = figureOr(readWhole(d.percent), 0);
  return n >= 1 && n <= 99 ? { ok: true, enabled: true, mode: "percent", figure: n } : { ok: false, error: CUT_SHARE };
}

/* ------------------------------------------------------------------ points carried */

export interface CarryDraft {
  /** The round the points go into. */
  into: string;
  how: "fresh" | "all" | "part";
  percent: string;
}

export const CARRY_SHARE = "What share of the points carries? Enter 5 to 95, in fives.";

/** What is kept, as it is stored: `setStageCarry` keeps a share in fives, so another figure is asked about and never rounded unsaid. */
export function carrySent(d: CarryDraft): { ok: true; enabled: boolean; pct: number } | { ok: false; error: string } {
  if (d.how !== "part") return { ok: true, enabled: d.how === "all", pct: d.how === "all" ? 100 : 0 };
  const n = figureOr(readWhole(d.percent), 0);
  return n >= 5 && n <= 95 && n % 5 === 0 ? { ok: true, enabled: true, pct: n } : { ok: false, error: CARRY_SHARE };
}

/* ------------------------------------------------------------------ rounds still to be added */

/** "What is being played?": the three a club plays, and everything else. */
export type AddKind = "" | "stroke" | "stableford" | "match" | "session" | "other";

export interface AddDraft {
  kind: AddKind;
  type: StageTypeKey | "";
  format: string;
  holes: number;
  day: string;
  more: boolean;
  many: string;
  every: number;
  /** "One competition" or "A season", picked by hand; "" takes what the days suggest. */
  standings: string;
}

export const NO_ADD: AddDraft = { kind: "", type: "", format: "", holes: 18, day: "", more: false, many: "2", every: 7, standings: "" };

/** A kind brings its type and its format with it, so no round is ever left half described. */
export function withKind(d: AddDraft, kind: AddKind): AddDraft {
  if (kind === "stroke") return { ...d, kind, type: "Stroke Play Round", format: "Stroke Play" };
  if (kind === "stableford") return { ...d, kind, type: "Stroke Play Round", format: "Stableford" };
  if (kind === "session") return { ...d, kind, type: "Team Session", format: addFormatFor("Team Session", "") };
  // "Match play" asks one more thing, so it has no type until that is answered.
  return { ...d, kind, type: "", format: "" };
}

export function withType(d: AddDraft, type: StageTypeKey): AddDraft {
  return { ...d, type, format: addFormatFor(type, d.kind === "match" ? "Match Play" : d.format) };
}

/** Stableford first outside the United States: it is what a British or Australian club plays most (the spec, 14 Dec 2026). */
export const kindsFor = (register: GolfRegister, cup: boolean): AddKind[] => [...(cup ? (["session"] as const) : []), ...(register === "us" ? (["stroke", "stableford"] as const) : (["stableford", "stroke"] as const)), "match", "other"];

export const manyOf = (d: AddDraft): number => (d.more ? Math.max(1, Math.min(MAX_ROUNDS_AT_ONCE, figureOr(readWhole(d.many), 0))) : 1);

/**
 * ONE COMPETITION OR A SEASON, asked with the rounds that make it a question (`standingsOverAsked`, which `addStage` asks too) and
 * never answered. What the days suggest is shown as chosen, and what is shown is what is stored (B152-c). `mixed`: the rounds are
 * matches and cards together, where the answer says which of them decides who wins.
 */
export function standingsAsked(d: AddDraft, x: { saved: string; lastDay: string; rounds: readonly AskedRound[] }): { asks: boolean; mixed: boolean; shown: "" | "competition" | "season" } {
  const many = manyOf(d);
  const added: AskedRound[] = d.type && d.format ? Array.from({ length: many }, () => ({ type: d.type, format: d.format, scoringBasis: "" })) : [];
  const asks = x.saved === "" && standingsOverAsked(x.rounds, added);
  const mixed = asks && matchesAndCards([...x.rounds, ...added]);
  if (!asks) return { asks, mixed, shown: "" };
  if (isStandingsOverChoice(d.standings)) return { asks, mixed, shown: d.standings };
  return { asks, mixed, shown: many > 1 ? (d.day ? standingsOverFor(d.every) : "") : (standingsOverForGap(x.lastDay, d.day) ?? "") };
}

export const CHOOSE_WHAT = "Choose what is being played.";
export const CHOOSE_MATCHES = "Choose how the matches are made: a knockout, or everybody plays everybody.";
export const CHOOSE_MANY = `How many rounds? Enter a whole number from 2 to ${MAX_ROUNDS_AT_ONCE}.`;

/** What must be answered before a round can be added, or null. */
export function addMissing(d: AddDraft): string | null {
  if (d.kind === "") return CHOOSE_WHAT;
  if (d.type === "" || d.format === "") return d.kind === "match" ? CHOOSE_MATCHES : CHOOSE_WHAT;
  const many = figureOr(readWhole(d.many), 0);
  return d.more && (many < 2 || many > MAX_ROUNDS_AT_ONCE) ? CHOOSE_MANY : null;
}
