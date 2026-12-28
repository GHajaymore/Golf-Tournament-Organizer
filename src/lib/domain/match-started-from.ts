import { matchIsDone } from "./absent-pair";
import { matchIsOver, resolveMatch, sideThatConceded } from "./match";
import { cardRevision, MAX_STARTING_CARDS } from "./pending-card";
import { isWorkedFromCards, marksOtherHoles, readResultOnly } from "./result-only";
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
 *     (`namesTheMatch`). Otherwise nothing is written, and the answer says what the club holds. For a stroke card the whole
 *     rule, and what becomes of the result it goes over, is `domain/entry-under.ts`.
 *  2. The same question is asked again by the UPDATE, of the row that was read (`asRead`), so a result or a sign-off landing
 *     in between stands.
 *  3. A press that JUDGES a result (Confirm, Dispute, Approve) sends the result its screen showed (`SeenResult`), and is
 *     about that one or about none (`sawThisResult`). Read first by the server, the row was always the one the server saw, and
 *     a result changed an hour ago was signed off by somebody who had never seen it.
 *  4. A CLEAR EMPTIES ONLY WHAT ITS SCREEN NAMED (`unnamedByClear`): the holes, the concession, and every stroke card. All
 *     three, because the card of a conceded match says nothing of the concession, and strokes on one side decide no hole.
 *
 * A stroke needs no name over a match worked from the cards, or still being played: the next stroke is how it goes on. A Clear
 * does: an old one, or one sent again after its answer was lost, emptied a match somebody else had since begun again.
 */
export interface MatchStands {
  holes: string;
  resultOnly: string;
  forfeitedBy: string;
  scoreStatus: string;
  /** The entry kept under the scores on it, or "" (`domain/entry-under.ts`). */
  under: string;
}

/** The columns of `MatchStands`, for a `select`. */
export const MATCH_STANDS = { holes: true, resultOnly: true, forfeitedBy: true, scoreStatus: true, under: true } as const;

/** The `where` of a write over a match: only while the row is the one that was read. */
export const asRead = (row: MatchStands): MatchStands => ({
  holes: row.holes,
  resultOnly: row.resultOnly,
  forfeitedBy: row.forfeitedBy,
  scoreStatus: row.scoreStatus,
  under: row.under,
});

/** One result and its sign-off, as a key. A concession is not in it: it leaves the card as it was (`domain/concession-kept.ts`). */
export const standsKey = (row: Pick<MatchStands, "holes" | "resultOnly" | "scoreStatus">): string => JSON.stringify([row.holes, row.resultOnly, row.scoreStatus]);

/** Where each side has a score on its stroke cards, hole by hole. "sides": one partner's ball may win a hole alone. */
export interface CardsUnder {
  between: "players" | "sides";
  a: readonly boolean[];
  b: readonly boolean[];
}

export function holesIn(json: string): HoleResult[] {
  try {
    const raw: unknown = JSON.parse(json);
    return Array.isArray(raw) ? (cleanHoleResults(raw, raw.length) ?? []) : [];
  } catch {
    return [];
  }
}

/**
 * WHETHER SOMEBODY ENTERED WHAT IS ON THIS MATCH, finished or not, rather than the cards making it. A row whose mark says the
 * cards made other holes has been tapped since, whatever its cards now hold; one with no mark is asked of its cards, hole by hole.
 */
export function entered(row: Pick<MatchStands, "holes" | "resultOnly">, cards: CardsUnder): boolean {
  if (readResultOnly(row) !== null) return true;
  const holes = holesIn(row.holes);
  if (holes.every((h) => h === null) || isWorkedFromCards(row)) return false;
  if (marksOtherHoles(row)) return true;
  const fromTheCards = (i: number): boolean => (cards.between === "players" ? cards.a[i] === true && cards.b[i] === true : cards.a[i] === true || cards.b[i] === true);
  return holes.some((h, i) => h !== null && !fromTheCards(i));
}

/**
 * WHETHER SOMEBODY ENTERED THIS RESULT, rather than the cards making it: a Final result; never one the cards' own writer marked
 * as theirs (`isWorkedFromCards`); and of a row with neither mark, a match that is over with a hole won or halved that its
 * stroke cards cannot have given. A concession is not asked about: it is an organizer's, and has its own rule
 * (`scoreOverConcession`). Nor is a match halved by absence, which its askers know by `halvedByAbsence`.
 *
 * A match with no mark of its own, from before 19 Dec 2026, tapped over two FULL cards cannot be told from one those cards made,
 * and is read as theirs.
 */
export function enteredByHand(row: Pick<MatchStands, "holes" | "resultOnly">, cards: CardsUnder, startHole: number): boolean {
  if (readResultOnly(row) !== null) return true;
  return matchIsOver(holesIn(row.holes), startHole) && entered(row, cards);
}

/** Whether a save named this match among those it started from. Whatever was posted: what is no list of cards names nothing. */
export function namesTheMatch(startedFrom: unknown, holesJson: string, total: number): boolean {
  const from = cleanStartingCards(startedFrom, total, MAX_STARTING_CARDS);
  const held = cardRevision(cleanHoleResults(holesIn(holesJson), total) ?? []);
  return from !== null && from.some((card) => cardRevision(card) === held);
}

type Strokes = readonly (number | null)[];
/** The stroke cards a screen showed, or has sent with no answer yet, by side: every card of each that may be the club's. */
export interface StrokesSeen {
  A: Strokes[];
  B: Strokes[];
}
/** A stroke card the club holds. `slot` is "A" or "B" in a match between two players, and "" for a side's card, which no screen names. */
export interface CardHeld {
  slot: string;
  strokes: string;
  /** The holes picked up on, on a side's card; "[]" where the card has none. */
  pickedUp: string;
}

/** One card as a key, the holes after its last score left off. Null: it is no card. */
function strokesKey(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  const card = (raw as unknown[]).map((v) => (typeof v === "number" ? v : null));
  while (card.length > 0 && card[card.length - 1] === null) card.pop();
  return JSON.stringify(card);
}
const BLANK_CARD = strokesKey([]);
const jsonList = (json: string): unknown[] => {
  try {
    const raw: unknown = JSON.parse(json);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
};

/** Whether a Clear named this card, or there is nothing on it to name. Whatever was posted: what is no list of cards names nothing. */
export function namesTheStrokes(seen: unknown, { slot, strokes, pickedUp }: CardHeld): boolean {
  if (jsonList(pickedUp).some((p) => p === true)) return false;
  const held = strokesKey(jsonList(strokes));
  if (held === BLANK_CARD) return true;
  if (typeof seen !== "object" || seen === null || (slot !== "A" && slot !== "B")) return false;
  const cards = (seen as Record<string, unknown>)[slot];
  return Array.isArray(cards) && cards.length <= MAX_STARTING_CARDS && cards.some((card) => strokesKey(card) === held);
}

/** What a Clear says its screen showed, as it was posted. A page from before this rule says nothing. */
export interface SeenByClear {
  startedFrom: unknown;
  concession: unknown;
  strokes: unknown;
}
/** WHAT IS ON THIS MATCH THAT A CLEAR DID NOT NAME, or null, and it may go. The one rule for emptying one match. */
export function unnamedByClear(
  row: Pick<MatchStands, "holes" | "forfeitedBy">,
  cards: readonly CardHeld[],
  seen: SeenByClear,
  total: number,
): "concession" | "holes" | "strokes" | null {
  if (row.forfeitedBy !== "" && seen.concession !== row.forfeitedBy) return "concession";
  if (holesIn(row.holes).some((h) => h !== null) && !namesTheMatch(seen.startedFrom, row.holes, total)) return "holes";
  return cards.some((card) => !namesTheStrokes(seen.strokes, card)) ? "strokes" : null;
}

/** How many holes of a match have anything on them: who won it, a score, or a pick-up. */
export function holesWithScores(holesJson: string, cards: readonly CardHeld[]): number {
  const on = new Set<number>();
  holesIn(holesJson).forEach((h, i) => h !== null && on.add(i));
  for (const card of cards) {
    jsonList(card.strokes).forEach((s, i) => typeof s === "number" && on.add(i));
    jsonList(card.pickedUp).forEach((p, i) => p === true && on.add(i));
  }
  return on.size;
}

/** The result in words: "Ann won 3&2", or "all square". */
export function resultInWords(holesJson: string, startHole: number, names: { a: string; b: string }): string {
  const { winner, resultText } = resolveMatch(holesIn(holesJson), startHole);
  return winner === "A" || winner === "B" ? `${winner === "A" ? names.a : names.b} won ${resultText}` : "all square";
}

/** The result a screen showed when its button was pressed: the card as drawn, and the side it said had conceded, or "". */
export interface SeenResult {
  card: HoleResult[];
  forfeitedBy: string;
}
/** The same, in a list of matches. */
export interface ShownResult extends SeenResult {
  id: string;
}

/** Whether a press was shown the result that stands. Whatever was posted: what is no result was shown nothing. */
export function sawThisResult(seen: unknown, row: Pick<MatchStands, "holes" | "forfeitedBy">): boolean {
  if (typeof seen !== "object" || seen === null) return false;
  const { card, forfeitedBy } = seen as { card?: unknown; forfeitedBy?: unknown };
  return forfeitedBy === row.forfeitedBy && namesTheMatch([card], row.holes, holesIn(row.holes).length || 18);
}

/** What a list of matches was shown, by match, each as it was posted. An id by itself was shown nothing. */
export function shownMatches(raw: unknown): Map<string, unknown> {
  const shown = new Map<string, unknown>();
  for (const one of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const id = typeof one === "object" && one !== null ? (one as { id?: unknown }).id : one;
    if (typeof id === "string" && id.trim() !== "") shown.set(id.trim(), one);
  }
  return shown;
}

/** Whether an entry says what it was shown, right or wrong. One from a page before this rule is an id by itself. */
export const saysWhatItWasShown = (one: unknown): boolean => typeof one === "object" && one !== null && "card" in one;
/** An approval of results that says of none of them what its page showed. Nothing can be judged by it, so the page is the answer. */
export const APPROVED_FROM_AN_OLDER_PAGE = "Nothing was approved. This page is from before an update: reload it, then approve again.";

/** What stands at the club, in words: who won, and by concession where it was. Null where there is no result now. */
export function standingInWords(
  row: Parameters<typeof sideThatConceded>[0] & { holes: string; forfeitedBy: string },
  startHole: number,
  names: { a: string; b: string },
): string | null {
  if (row.forfeitedBy !== "") {
    const gone = sideThatConceded(row);
    return gone === null ? "a concession" : `${gone === "A" ? names.b : names.a} won by concession`;
  }
  return matchIsOver(holesIn(row.holes), startHole) ? resultInWords(row.holes, startHole, names) : null;
}

/**
 * Short sentences: a player reads them on a phone. A match between two players has its own Clear; one between sides has none, so
 * a team round names the button that does it.
 */
export const strokesNotSavedWords = (standing: string, between: CardsUnder["between"]): string => {
  const clears = between === "sides" ? "clears this match's scores first, with Clear scores" : "clears the match first";
  return `This match already has a result: ${standing}. Your strokes were not saved over it. Reload to see it. To use strokes instead, an organizer ${clears}.`;
};
/** The same over holes of a match not finished, which this screen does not show. */
export const strokesNotSavedOverHolesWords = (holes: number): string =>
  `This match has scores you have not seen, on ${holes} hole${holes === 1 ? "" : "s"}. Your strokes were not saved over them. Reload to see them.`;
/** Each press on a result nobody there had seen, and what to do once it is seen. */
const ONCE_SEEN = { cleared: "clear it if that is right", confirmed: "confirm it if it is right", disputed: "dispute it if it is wrong" } as const;
const notSeenWords = (standing: string, done: keyof typeof ONCE_SEEN): string =>
  `This match has a result you have not seen: ${standing}. Nothing was ${done}. Reload to see it, then ${ONCE_SEEN[done]}.`;
export const notClearedWords = (standing: string): string => notSeenWords(standing, "cleared");
/** The same for a match with no result yet. A match between sides has no Clear of its own to press again. */
export const scoresNotClearedWords = (holes: number, between: CardsUnder["between"]): string => {
  const then = between === "sides" ? "Reload to see them. An organizer clears this match's scores with Clear scores." : "Reload to see them, then clear it if that is right.";
  return `This match has scores you have not seen, on ${holes} hole${holes === 1 ? "" : "s"}. Nothing was cleared. ${then}`;
};
/** `standing` null: the match was opened again, or a hole taken off it, and there is no result now. */
export const notJudgedWords = (standing: string | null, done: "confirmed" | "disputed"): string =>
  standing === null
    ? `This match has changed since this page was opened, and is not finished now. Nothing was ${done}. Reload to see it.`
    : notSeenWords(standing, done);

/**
 * ONLY A MATCH THAT HAS A RESULT CAN BE CONFIRMED (Golf Product Lead, 27 Dec 2026). Won with holes left (Rule 3.2a(3)), conceded
 * at any point (Rule 3.2b), one side or neither there and recorded so (Rule 5.3a), a Final result, or level after its last hole:
 * each has one. A match still being played has none to sign, and confirmed all the same it took no more holes from either phone
 * while the board said Live.
 *
 * The one test is `matchIsDone`. The desk and a signing player ask here (`confirmMatch`, `confirmMatches`). The round code's door
 * (`play.ts`) still holds its own copy, which answers differently for a concession and for neither side came; it moves here with
 * the score release (sheet d, ruling 14).
 *
 * `staff` are told the way out as well. The first sentence is the round code's own.
 */
export const NOT_FINISHED_TO_CONFIRM = "This match isn't finished yet, so there's no result to confirm.";
export const NOT_FINISHED_TO_CONFIRM_AT_THE_DESK = `${NOT_FINISHED_TO_CONFIRM} If it ended early, record the concession or enter the final result first.`;
export function notFinishedToConfirm(row: Parameters<typeof matchIsDone>[0], startHole: number, staff: boolean): string | null {
  if (matchIsDone(row, startHole)) return null;
  return staff ? NOT_FINISHED_TO_CONFIRM_AT_THE_DESK : NOT_FINISHED_TO_CONFIRM;
}

/**
 * A match an approval left as it was, and why. `standing`: what the club holds now, where the result had changed.
 * `not-finished`: the list showed it as it is, and it has no result to confirm (`notFinishedToConfirm`).
 */
export interface LeftOut {
  id: string;
  is: "signed-off" | "disputed" | "changed" | "not-here" | "not-finished";
  standing: string | null;
}

/** For one match approved by itself. */
export function leftOutWords(left: LeftOut): string {
  if (left.is === "disputed") return "This result has been disputed since this page was opened, so it is not confirmed. Reload to see it.";
  if (left.is === "not-here") return "That match is no longer in this tournament.";
  if (left.is === "signed-off") return "This result has already been signed off.";
  if (left.is === "not-finished") return NOT_FINISHED_TO_CONFIRM_AT_THE_DESK;
  return notJudgedWords(left.standing, "confirmed");
}

/** For a list: how many were approved, and each that was not, by name, with why. */
export function approvedWords(approved: number, left: readonly { match: string; left: LeftOut }[]): string {
  if (approved === 0 && left.every((l) => l.left.is === "signed-off")) return "Nothing left to approve — those were already signed off.";
  const why = ({ is, standing }: LeftOut): string => {
    if (is === "signed-off") return "already signed off";
    if (is === "disputed") return "disputed";
    if (is === "not-here") return "no longer in this tournament";
    // The first sentence, as one of several in a line: without its capital and its full stop.
    if (is === "not-finished") return `${NOT_FINISHED_TO_CONFIRM.charAt(0).toLowerCase()}${NOT_FINISHED_TO_CONFIRM.slice(1, -1)}`;
    return standing === null ? "not finished now" : `the result is now: ${standing}`;
  };
  const done = approved === 0 ? "Nothing was approved." : `Approved ${approved} result${approved === 1 ? "" : "s"}.`;
  if (left.length === 0) return done;
  const changed = left.some((l) => l.left.is === "changed") ? " Reload to see what changed." : "";
  return `${done} Not approved: ${left.map((l) => `${l.match} (${why(l.left)})`).join("; ")}.${changed}`;
}
/** The card is kept and the result is not worked from it: another result, a sign-off or a dispute landed while it was being saved. */
export const RESULT_STANDS_MEANWHILE = "A result was entered or signed off for this match while you were saving. It stands. Reload to see it.";
export const NOT_FINISHED_TO_DISPUTE = "This match isn't finished yet, so there's no result to dispute.";

/**
 * THE MATCHES SCORE ENTRY NAMES WITH A STROKE OR A CLEAR: what the club last said it held, the entry it keeps under that, which is
 * back if a score or a hole taken off landed and its answer was lost, each card sent whose answer was lost, and each still on its way,
 * which is there by the time this arrives. Never one the club holds that nobody here was shown. Not the card on the screen either: a match drawn from strokes was never at the club. Nothing to name is undefined.
 */
export function matchesStartedFrom(now: {
  held: { card: HoleResult[]; kept?: { card: HoleResult[] } | null; laid?: { card: HoleResult[] } | null };
  unseen: boolean;
  unanswered: readonly { card: HoleResult[] }[];
  out: readonly { sent: { card: HoleResult[] } }[];
}): HoleResult[][] | undefined {
  const shownHeld = !now.unseen || now.held.card.every((h) => h === null);
  const under = now.held.laid ?? now.held.kept;
  const names = [...(shownHeld ? [now.held.card] : []), ...(under ? [under.card] : []), ...now.unanswered.map((u) => u.card), ...now.out.map((o) => o.sent.card)];
  const once = new Map(names.map((card) => [cardRevision(card), card]));
  return once.size > 0 ? [...once.values()].slice(-MAX_STARTING_CARDS) : undefined;
}

/**
 * THE STROKE CARDS SCORE ENTRY NAMES WITH A CLEAR, by the same rule: for each side, what the club last said it held, and each
 * card sent whose answer was lost. One still on its way is not here: a Clear goes after every stroke, and is asked this then.
 */
export function strokesStartedFrom(now: { unseen: boolean; sides: Readonly<Record<"A" | "B", { read: Strokes; unanswered: readonly Strokes[] }>> }): StrokesSeen {
  const of = ({ read, unanswered }: { read: Strokes; unanswered: readonly Strokes[] }): Strokes[] => {
    const names = [...(now.unseen ? [] : [read]), ...unanswered];
    return [...new Map(names.map((card) => [strokesKey(card), card])).values()].slice(-MAX_STARTING_CARDS);
  };
  return { A: of(now.sides.A), B: of(now.sides.B) };
}

/** The stroke cards a list drew a match with, as its Clear names them. */
export function strokesDrawn(cards: readonly { slot: string; strokes: string }[]): StrokesSeen {
  const of = (slot: string) => cards.filter((c) => c.slot === slot).map((c) => jsonList(c.strokes) as Strokes);
  return { A: of("A"), B: of("B") };
}
