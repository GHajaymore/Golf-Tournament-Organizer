import { matchIsOver, resolveMatch } from "./match";
import { cardRevision, MAX_STARTING_CARDS } from "./pending-card";
import { readResultOnly } from "./result-only";
import { cleanHoleResults, cleanStartingCards } from "./score-payload";
import type { HoleResult } from "./types";

/**
 * A SAVE NAMES THE MATCH IT STARTED FROM (19 Dec 2026): the one rule for every writer of a match that already stands.
 *
 * Two phones held one match. One entered the result, 3&2; the other, drawn before that, saved a stroke, cleared, or sent again
 * because an answer was lost. Neither save said which match it had started from, so the result was written over and the phone
 * said Saved.
 *
 *  1. A save that would replace a result SOMEBODY ENTERED (`enteredByHand`) must name that result as one it started from
 *     (`namesTheMatch`). Otherwise nothing is written, and the answer says what the club holds.
 *  2. The same question is asked again by the UPDATE, of the row that was read (`asRead`), so a result or a sign-off landing
 *     in between stands.
 *
 * A match worked from its stroke cards, or still being played, needs no name: the next stroke, and a Clear, are how it goes on.
 */
export interface MatchStands {
  holes: string;
  resultOnly: string;
  forfeitedBy: string;
  scoreStatus: string;
}

/** The columns of `MatchStands`, for a `select`. */
export const MATCH_STANDS = { holes: true, resultOnly: true, forfeitedBy: true, scoreStatus: true } as const;

/** The `where` of a write over a match: only while the row is the one that was read. */
export const asRead = (row: MatchStands): MatchStands => ({ holes: row.holes, resultOnly: row.resultOnly, forfeitedBy: row.forfeitedBy, scoreStatus: row.scoreStatus });

/** One result and its sign-off, as a key. A concession is not in it: it leaves the card as it was (`scoreOverConcession`). */
export const standsKey = (row: Pick<MatchStands, "holes" | "resultOnly" | "scoreStatus">): string => JSON.stringify([row.holes, row.resultOnly, row.scoreStatus]);

/** Where each side has a score on its stroke cards, hole by hole. "sides": one partner's ball may win a hole alone. */
export interface CardsUnder {
  between: "players" | "sides";
  a: readonly boolean[];
  b: readonly boolean[];
}

function holesIn(json: string): HoleResult[] {
  try {
    const raw: unknown = JSON.parse(json);
    return Array.isArray(raw) ? (cleanHoleResults(raw, raw.length) ?? []) : [];
  } catch {
    return [];
  }
}

/**
 * WHETHER SOMEBODY ENTERED THIS RESULT, rather than the cards making it: a Final result, or a match that is over with a hole
 * won or halved that its stroke cards cannot have given. A concession is not asked about: it is an organizer's, and has its
 * own rule (`scoreOverConcession`).
 *
 * A finished match tapped over two FULL cards cannot be told from one those cards made, and is read as theirs.
 */
export function enteredByHand(row: Pick<MatchStands, "holes" | "resultOnly">, cards: CardsUnder, startHole: number): boolean {
  if (readResultOnly(row) !== null) return true;
  const holes = holesIn(row.holes);
  if (!matchIsOver(holes, startHole)) return false;
  const fromTheCards = (i: number): boolean => (cards.between === "players" ? cards.a[i] === true && cards.b[i] === true : cards.a[i] === true || cards.b[i] === true);
  return holes.some((h, i) => h !== null && !fromTheCards(i));
}

/** Whether a save named this match among those it started from. Whatever was posted: what is no list of cards names nothing. */
export function namesTheMatch(startedFrom: unknown, holesJson: string, total: number): boolean {
  const from = cleanStartingCards(startedFrom, total, MAX_STARTING_CARDS);
  const held = cardRevision(cleanHoleResults(holesIn(holesJson), total) ?? []);
  return from !== null && from.some((card) => cardRevision(card) === held);
}

/** The result in words: "Ann won 3&2", or "all square". */
export function resultInWords(holesJson: string, startHole: number, names: { a: string; b: string }): string {
  const { winner, resultText } = resolveMatch(holesIn(holesJson), startHole);
  return winner === "A" || winner === "B" ? `${winner === "A" ? names.a : names.b} won ${resultText}` : "all square";
}

/** Short sentences: a player reads them on a phone. */
export const strokesNotSavedWords = (standing: string): string =>
  `This match already has a result: ${standing}. Your strokes were not saved over it. Reload to see it. To use strokes instead, an organizer clears the match first.`;
export const notClearedWords = (standing: string): string =>
  `This match has a result you have not seen: ${standing}. Nothing was cleared. Reload to see it, then clear it if that is right.`;
/** The card is kept and the result is not worked from it: another result, a sign-off or a dispute landed while it was being saved. */
export const RESULT_STANDS_MEANWHILE = "A result was entered or signed off for this match while you were saving. It stands. Reload to see it.";
export const NOT_FINISHED_TO_DISPUTE = "This match isn't finished yet, so there's no result to dispute.";
export const CARD_CHANGED_BEFORE_SIGNING = "This card was changed while you were signing it, so it is not signed. Reload it, check it and sign again.";

/**
 * THE MATCHES SCORE ENTRY NAMES WITH A STROKE OR A CLEAR: what the club last said it held, each card sent whose answer was
 * lost, and each still on its way, which is there by the time this arrives. Never one the club holds that nobody here was
 * shown. Not the card on the screen either: a match drawn from strokes was never at the club. Nothing to name is undefined.
 */
export function matchesStartedFrom(now: {
  held: { card: HoleResult[] };
  unseen: boolean;
  unanswered: readonly { card: HoleResult[] }[];
  out: readonly { sent: { card: HoleResult[] } }[];
}): HoleResult[][] | undefined {
  const shownHeld = !now.unseen || now.held.card.every((h) => h === null);
  const names = [...(shownHeld ? [now.held.card] : []), ...now.unanswered.map((u) => u.card), ...now.out.map((o) => o.sent.card)];
  const once = new Map(names.map((card) => [cardRevision(card), card]));
  return once.size > 0 ? [...once.values()].slice(-MAX_STARTING_CARDS) : undefined;
}
