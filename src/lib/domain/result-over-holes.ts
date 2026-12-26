import { cardRevision, MATCH_CHANGED_ELSEWHERE, MAX_STARTING_CARDS } from "@/lib/domain/pending-card";
import { NO_NINES, readResultOnly, resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import { cleanHoleResults, cleanStartingCards } from "@/lib/domain/score-payload";
import type { RefusalMarks } from "@/lib/domain/match-card-base";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A FINAL RESULT REPLACES A WHOLE MATCH, SO IT SAYS WHAT IT HAD SEEN (H9 F6, 13 Dec 2026).
 *
 * Saving "3&2" writes the match whole. Two phones hold one match, and a result typed on one replaced every hole tapped on
 * the other with nobody asked: the screen counted only its own holes. So a result names the match it was typed over, as a
 * tap does, and where the club holds anything else the person is asked, told how many holes are there or what result.
 */
export type ResultOver = {
  holes: HoleResult[];
  result: boolean;
  /** Of a result that stands instead, or of this same one with other nines (`stoodInstead`, and `resultOver` of one nobody pressed), who won each nine. */
  nines?: ResultOnly;
  /** Somebody conceded it, which its holes do not say: a screen that words this from the holes cannot ask about it. */
  conceded?: true;
};

/** A Final result as it is stored: written out as a card, with its mark. */
type ResultWritten = { holes: HoleResult[]; resultOnly: string };

/** A result's refusal where the club holds something the person has not seen. `changed` is for a screen that can ask. */
export type ResultSaved = {
  ok: boolean;
  error?: string;
  changed?: ResultOver;
  /** Who won each nine as the club holds it, to a save that was taken and gave some (`ninesOnIt`): what the screen says of them, never what it sent. */
  nines?: ResultOnly;
  /** What the save did to a knockout's draw, for staff alone: "" where it was asked and has no words, absent where it was not (`drawForStaff`). */
  said?: string;
  /** The match's number now (`OrderAnswer`, `domain/save-order.ts`). */
  writeNo?: number;
  /** Taken with nothing written: a later press of that page is in, and these holes say something else (`domain/save-order.ts`). */
  notIn?: number[];
} & RefusalMarks;
/** The match shown with a result has none now. One sentence for every way it went and every screen (Golf's words, 24 Dec 2026). */
export const RESULT_TAKEN_OFF =
  "The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";
/** "Not saved." only here, where a save is refused. A screen that finds the result gone some other way says the sentence alone. */
export const refusedOver = (changed: ResultOver): ResultSaved => ({
  ok: false,
  error: changed.holes.every((h) => h === null) ? `Not saved. ${RESULT_TAKEN_OFF}` : MATCH_CHANGED_ELSEWHERE,
  changed,
});

/** A row's holes; none where it holds no card. */
function holesOf(row: { holes: string }, total: number): HoleResult[] {
  let raw: unknown = [];
  try {
    raw = JSON.parse(row.holes);
  } catch {
    raw = [];
  }
  return cleanHoleResults(raw, total) ?? [];
}

/**
 *   "write"    nothing here the person has not seen, or a page from before this, which does not say. A blank match takes a
 *              result somebody PRESSED and no other: a Clear is ended by a person, never by a screen still showing the old one
 *   "already"  the club holds this very result: its answer was lost, and writing it again would undo the other side's signature.
 *              Never over a concession this save takes off: the same 3&2 typed again is how a wrong one is put right
 *   otherwise  what the club holds, for the person to be asked about
 */
export function resultOver(input: {
  row: { holes: string; resultOnly?: string | null };
  /** The round's length. */
  total: number;
  writing: ResultWritten;
  /** The match as the screen had it: any of these. Whatever was posted; what is no list of cards is a match nobody read. */
  startedFrom: unknown;
  /** The row holds a concession, and this save takes it off. */
  undoesConcession?: boolean;
  /** Somebody pressed this result. False: a screen put back, by itself, the one it was showing (`MatchKeeper`). */
  pressed: boolean;
}): "write" | "already" | ResultOver {
  const { row, total, writing, startedFrom, undoesConcession = false, pressed } = input;
  if (startedFrom === undefined) return "write";
  const stored = holesOf(row, total);
  if (stored.every((h) => h === null)) return pressed ? "write" : { holes: stored, result: false };
  const held = cardRevision(stored);
  if (!undoesConcession && held === cardRevision(writing.holes)) {
    if ((row.resultOnly ?? "") === writing.resultOnly) return "already";
    // Put back by itself, and the club holds this very result with other nines: given since, they stand, and are named for the screen to take.
    const nines = pressed ? null : readResultOnly(row);
    if (nines) return { holes: stored, result: true, nines };
  }
  const from = cleanStartingCards(startedFrom, total, MAX_STARTING_CARDS);
  if (from?.some((card) => cardRevision(card) === held)) return "write";
  return { holes: stored, result: readResultOnly(row) !== null };
}

/**
 * A RESULT PUT BACK BY ITSELF GOES BACK AS THE CLUB HAD IT, NINES AND ALL (26 Dec 2026). A hole tapped over a Final result takes it off, and
 * the nines somebody at the desk had given it with it; the phone that puts it back names the nines it knew, which may be older ones. The
 * row still has them: a tap leaves the result's mark there, lapsed (`readResultOnly`). So the club's own nines are written, and the
 * answer names them (`ninesOnIt`), whether or not the phone ever heard that its tap had landed. Pressed, a person's nines are what is
 * written; and where the last result typed on the match is another, or there is none, there are no others to keep.
 */
export function asTheClubHadIt(row: { resultOnly?: string | null }, writing: ResultWritten, pressed: boolean): ResultWritten {
  const kept = pressed ? null : readResultOnly({ holes: writing.holes, resultOnly: row.resultOnly });
  return kept ? { ...writing, resultOnly: resultOnlyColumn(writing.holes, kept) } : writing;
}

/** The same refusal where the match has been written since the person looked, though it may hold what it held (`domain/save-order.ts`). Cleared since, there is nothing to replace: the words alone. */
export function changedSince(row: { holes: string; resultOnly?: string | null }, total: number): ResultSaved {
  const holes = holesOf(row, total);
  return holes.every((h) => h === null) ? { ok: false, error: MATCH_CHANGED_ELSEWHERE } : refusedOver({ holes, result: readResultOnly(row) !== null });
}

/**
 * Taken, and not written, for that press or a later one of its page is in (`notIn`): what stands instead, for a screen to draw. Nothing
 * where the match says the same: its holes, and each nine that was given (Golf's ruling d3, 25 Dec 2026). A nine left out disagrees with none.
 */
export function stoodInstead(row: { holes: string; resultOnly?: string | null }, total: number, notIn: readonly number[], writing: ResultWritten): Pick<ResultSaved, "changed"> {
  const nines = readResultOnly(row);
  const given = readResultOnly(writing) ?? NO_NINES;
  const other = nines !== null && (["front", "back"] as const).some((nine) => given[nine] !== null && given[nine] !== nines[nine]);
  if (notIn.length === 0 && !other) return {};
  return { changed: { holes: holesOf(row, total), result: nines !== null, ...(nines ? { nines } : {}) } };
}

/** `ResultSaved.nines`, off the row that stands or the one just written. Nothing to a save that gave none, nor where the match is a card by now. */
export function ninesOnIt(given: unknown, on: { holes: string | readonly HoleResult[]; resultOnly?: string | null }): Pick<ResultSaved, "nines"> {
  const nines = given ? readResultOnly(on) : null;
  return nines ? { nines } : {};
}

/**
 * The match as the person had seen it when they pressed: hole by hole, what the club had said, or what they had tapped
 * themselves where that has reached the club since. Anything else the club holds by then is not theirs to have agreed to.
 */
export function seenAtThePress(pressed: { cells: readonly HoleResult[]; base: readonly HoleResult[] }, clubNow: readonly HoleResult[]): HoleResult[] {
  return clubNow.map((h, i) => (h === (pressed.cells[i] ?? null) ? h : (pressed.base[i] ?? null)));
}

/** The question, and what is said when the answer is no. `standing` is the other result in words; `mine`, this one. */
export function resultOverWords(over: ResultOver, standing: string, mine: string): { ask: string; kept: string } {
  if (over.result) {
    return {
      ask: `This match has been entered somewhere else since you opened it: ${standing}. Replace that with ${mine}?`,
      kept: `Not saved. The club has ${standing}, entered somewhere else. Reload to see it.`,
    };
  }
  const n = over.holes.filter((h) => h !== null).length;
  // Cleared since: there is nothing to replace, and it said "0 holes" (Golf's ruling d3, 25 Dec 2026). A concession over a blank card is a result, above.
  if (n === 0) {
    return {
      ask: `The club has no score for this match now. Save ${mine}?`,
      kept: "Not saved. The club has no score for this match. Press Save result to enter it.",
    };
  }
  const holes = `${n} hole${n === 1 ? "" : "s"}`;
  return {
    ask: `${holes} of this match ${n === 1 ? "has" : "have"} been entered somewhere else since you opened it: ${standing}. Replace ${n === 1 ? "it" : "them"} with ${mine}?`,
    kept: `Not saved. The ${holes} entered somewhere else ${n === 1 ? "is" : "are"} on the card. Press Hole by hole to see ${n === 1 ? "it" : "them"}.`,
  };
}
