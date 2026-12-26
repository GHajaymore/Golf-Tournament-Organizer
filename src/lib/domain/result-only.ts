import type { HoleResult } from "./types";

/**
 * A PHONED-IN RESULT HAS NO HOLES (QS2, QS3, QG2; the Golf Pro's ruling of 8 Dec 2026).
 *
 * A "Final result" is a winner and a margin. That is all the players declared
 * and all the Committee holds (Rule 3.2a: a match is won by a lead greater than
 * the holes left, or after the final hole). It is a full and proper result of
 * the match. It is not a card, and nothing may read a hole out of it.
 *
 * It is still STORED as a card (`marginToHoles`), because every MARGIN reader —
 * who won, by how much, how many holes were played: the result, W/L/H, outcome
 * points, the bracket, head-to-head, holes won less lost, league "holes"
 * points, the plain match side game, a Nassau's overall — gets exactly the
 * right answer from that card. What was wrong is the HOLE readers: a Nassau's
 * front and back nine (money and league points), fewest holes lost, every
 * toughest-N step and every all-square countback read sixteen invented halves
 * and two invented wins as golf that was played. So the match carries a mark
 * (`Match.resultOnly`), and each hole reader asks it here:
 *
 *   - a Nassau's nines are the ones the caller gave, or WAIT (never an
 *     invented split); a halved match needs none (both halved or one each: the
 *     two nines net to nothing either way);
 *   - a standings step that counts holes is not used for a tied group in which
 *     anybody has a result-only match;
 *   - a countback has nothing to count, so a halve the round wants decided
 *     goes to the Committee.
 *
 * THE MARK HOLDS ONLY WHILE THE CARD IS THE ONE IT NAMES. The column keeps the
 * card the Final result wrote; any later write of `holes` — a tap, a recompute
 * from the stroke cards, a cleared match, a result held in dispute — makes the
 * two differ and the mark lapses. So entering the card hole by hole clears it
 * without thirty writers each having to remember to, and nines typed earlier
 * are dropped in favour of the card.
 */

export type NineResult = "A" | "B" | "H";

export interface ResultOnly {
  /** Who won the front nine, as the caller said; null while nobody has said. */
  front: NineResult | null;
  /** Who won the back nine; null while nobody has said. */
  back: NineResult | null;
}

/** The two nines nobody has given. */
export const NO_NINES: ResultOnly = { front: null, back: null };

function isNine(v: unknown): v is NineResult {
  return v === "A" || v === "B" || v === "H";
}

function asHoles(v: unknown): HoleResult[] | null {
  if (!Array.isArray(v)) return null;
  return v.map((h) => (h === "A" || h === "B" || h === "H" ? h : null));
}

/** What the Final result writes into `Match.resultOnly`: the card it built, and the nines it was told. */
export function resultOnlyColumn(card: readonly HoleResult[], nines: ResultOnly): string {
  return JSON.stringify({ card: [...card], front: nines.front, back: nines.back });
}

/**
 * Whether this stored match is a result only, and the nines it was given.
 *
 * Null for a card (tapped, recomputed from strokes, or nothing yet), for an
 * unreadable mark, and for a mark whose card is no longer the match's card —
 * the card was entered since, so the holes are real now.
 */
export function readResultOnly(row: { holes: string | readonly HoleResult[]; resultOnly?: string | null }): ResultOnly | null {
  const raw = row.resultOnly ?? "";
  if (raw === "") return null;
  let mark: unknown;
  let holes: unknown;
  try {
    mark = JSON.parse(raw);
    holes = typeof row.holes === "string" ? JSON.parse(row.holes) : row.holes;
  } catch {
    return null;
  }
  if (!mark || typeof mark !== "object") return null;
  const m = mark as { card?: unknown; front?: unknown; back?: unknown };
  const card = asHoles(m.card);
  const now = asHoles(holes);
  if (!card || !now || card.length !== now.length || card.length === 0) return null;
  if (card.some((h, i) => h !== now[i])) return null;
  return { front: isNine(m.front) ? m.front : null, back: isNine(m.back) ? m.back : null };
}

/**
 * Whether a Final result was ever TYPED on this match, though holes may have replaced it since. Asked by the mark's own
 * name (`card`), never by the column being filled: a mark of another kind says nothing about a typed result.
 */
export function hasTypedResultMark(row: { resultOnly?: string | null }): boolean {
  try {
    const mark: unknown = JSON.parse(row.resultOnly || "null");
    return typeof mark === "object" && mark !== null && Array.isArray((mark as { card?: unknown }).card);
  } catch {
    return false;
  }
}

/**
 * NOBODY TYPED THIS RESULT: ITS STROKE CARDS MADE IT (19 Dec 2026). The other thing the column can say, written by the one
 * writer of a result worked from cards, over the holes it worked out.
 *
 * Whether somebody had entered a result was asked of the cards: a hole won with no score under it was taken for a tap. A side
 * whose partners have all withdrawn gives its holes away unplayed, so the match its cards had finished read as somebody's
 * result, and every later stroke was refused. The writer knows, so the writer says. Like the Final result's mark it holds only
 * while the card is the one it names; and it is no Final result to `readResultOnly`, which looks for `card`.
 */
export function workedFromCardsColumn(card: readonly HoleResult[]): string {
  return JSON.stringify({ worked: [...card] });
}

/** Whether the row says its stroke cards made holes that are not the ones on it now: somebody has tapped one since. */
export function marksOtherHoles(row: { holes: string; resultOnly: string }): boolean {
  try {
    const mark: unknown = JSON.parse(row.resultOnly || "null");
    return typeof mark === "object" && mark !== null && Array.isArray((mark as { worked?: unknown }).worked) && !isWorkedFromCards(row);
  } catch {
    return false;
  }
}

/** Whether these holes are the ones the stroke cards made. A row stored before the mark says nothing, and is not. */
export function isWorkedFromCards(row: { holes: string; resultOnly: string }): boolean {
  if (row.resultOnly === "") return false;
  try {
    const mark: unknown = JSON.parse(row.resultOnly);
    const card = typeof mark === "object" && mark !== null ? asHoles((mark as { worked?: unknown }).worked) : null;
    const now = asHoles(JSON.parse(row.holes));
    return card !== null && now !== null && card.length > 0 && card.length === now.length && card.every((h, i) => h === now[i]);
  } catch {
    return false;
  }
}

/**
 * The nines are asked only where they mean something: over eighteen holes (a
 * nine-hole match is one segment, and its result is the whole Nassau), and only
 * for a match a Nassau reads — a Nassau side game on the round, a league or
 * team table counted in Nassau points, or a round played as a Nassau.
 */
export function asksForNines(input: { holeCount: number; nassauReadsIt: boolean }): boolean {
  return input.nassauReadsIt && input.holeCount > 9;
}

/**
 * The nines as given, for a match of this result: a halved match needs none
 * (the two nines net to nothing either way, so nothing waits), and a
 * nine-hole match has none.
 */
export function ninesToKeep(overall: NineResult, holeCount: number, nines: ResultOnly): ResultOnly {
  if (holeCount <= 9 || overall === "H") return NO_NINES;
  return { front: nines.front, back: nines.back };
}

/** Where a conceded match is entered, said where a margin is refused. The phone has no such button, so one sentence serves it and the desk. Of a match between two players only: Score entry has no such place for a pairs' match. */
const IF_IT_WAS_CONCEDED = "If the match was conceded, the organizer records it under Not played out on Score entry.";

/**
 * Why these three results cannot all be true, or null when they can.
 *
 * Arithmetic, not opinion: a nine that is won leaves its winner at least 1 up on
 * those nine holes, and a halved nine leaves them level. So over the eighteen:
 *
 *   same side wins both nines            the match is that side's
 *   one side wins a nine, other halved   the match is that side's
 *   both nines halved                    the match is halved
 *   one nine each                        anything
 *
 * And a side that wins both nines is at least 2 up over the eighteen, so no match won 1 UP has one winner of both.
 *
 * Asked only when both nines are given; one nine alone fits any result.
 *
 * Two of these refusals can meet a true result, a match CONCEDED (Golf, 26 Dec 2026): 1 up after seventeen with a nine won and a nine level,
 * and the other side concedes, is every leg to the winner. That is entered as a concession and not as a margin, so both say where, of a
 * match between two players.
 */
export function ninesRefusal(
  overall: NineResult,
  nines: ResultOnly,
  names: { a: string; b: string },
  /** As typed: "3&2", "1 UP". Not read of a halve. */
  margin: string,
  /** Whose match it is: two players', or two sides'. */
  between: "players" | "sides",
): string | null {
  const { front, back } = nines;
  const conceded = between === "players" ? ` ${IF_IT_WAS_CONCEDED}` : "";
  if (front === null || back === null) return null;
  const name = (side: "A" | "B") => (side === "A" ? names.a : names.b);
  if (front === "H" && back === "H") {
    return overall === "H" ? null : "A halved front and a halved back is an all-square match. Check the three results.";
  }
  if (front === back) {
    const side = front as "A" | "B";
    if (overall === side) return /^1\s*UP$/i.test(margin.trim()) ? `${name(side)} can't win both nines and the match by only 1 up. Check the three results.${conceded}` : null;
    return overall === "H"
      ? `${name(side)} can't win both nines and halve the match. Check the three results.`
      : `${name(side)} can't win both nines and lose the match. Check the three results.${conceded}`;
  }
  if (front === "H" || back === "H") {
    const side = (front === "H" ? back : front) as "A" | "B";
    if (overall === side) return null;
    return overall === "H"
      ? `${name(side)} won a nine and halved one. That can't halve the match. Check the three results.`
      : `${name(side)} won a nine and halved one. That can't lose the match. Check the three results.`;
  }
  // One nine each: the match can have gone either way, or been halved.
  return null;
}

/**
 * THE NINES A FINAL RESULT GIVES, AND THE ONE IT PROVES (the Golf Pro, 25 Dec 2026). The one answer to which nines are known, for the
 * league's points, the money and the words: a nine still null here is nobody's, scores nothing and pays nobody.
 *
 * Whoever wins the match has won at least one nine. So where one nine was given and it is not the match winner's, the other IS the
 * winner's, whatever the margin and wherever the match began. Of a halved match, the other nine goes the other way. A nine given to
 * the winner proves nothing of the other. Both nines not given prove nothing here either: off the 1st a 6&4 or bigger proves the front,
 * off the 10th the back, but a Final result does not know the hole it began on (`storedMatchStart`), so none is worked out.
 */
export function ninesKnown(winner: NineResult, nines: ResultOnly): ResultOnly {
  const given = nines.front ?? nines.back;
  if (given === null || (winner !== "H" && given === winner)) return nines;
  const other: NineResult = winner !== "H" ? winner : given === "A" ? "B" : given === "B" ? "A" : "H";
  return { front: nines.front ?? other, back: nines.back ?? other };
}

/** Read a nine as sent from a form: "A", "B", "H", or nothing given. */
export function nineFrom(v: unknown): NineResult | null {
  return isNine(v) ? v : null;
}

/**
 * THE HOLE CARD A SCORER IS SHOWN, AND TAPS FROM (Golf Pro SHOULD 1 on #1659, 9 Dec 2026).
 *
 * A match that came in as a Final result stores the result written out —
 * sixteen halves and two wins for "2 UP" — which is not golf anybody played.
 * Drawn as holes, a scorer correcting one of them saved the rest as a real card,
 * and the Nassau, fewest holes lost and toughest-N then read invented holes. So
 * the card is BLANK while the match is a result only, as the player's card
 * (`MatchKeeper`) already is; a tap starts a real card from nothing.
 */
export function cardToTapFrom(holes: readonly HoleResult[], resultOnly: boolean): readonly HoleResult[] {
  return resultOnly ? new Array<HoleResult>(holes.length || 18).fill(null) : holes;
}

/* ── The words ───────────────────────────────────────────────────────────── */

/** On a screen that would draw the card. */
export const RESULT_ONLY_NO_CARD = "Final result only. No hole-by-hole card.";

/** Under the Nassau's line while a nine waits: the ruling's words, on the organizer's board. */
export const NINES_NO_CARD_NOTE =
  "This match came in as a final result, so there is no card to read the nines from.";

/**
 * The same on the player's board, which allows no sentence of twelve words
 * (`e2e/player-words.spec.ts`), so it is said in two.
 */
export const NINES_NO_CARD_NOTE_PLAYER = "Entered as a final result. No card to read the nines from.";

/**
 * On the player's money card while a round waits on the nines of a final
 * result (`RoundMoneyRow.ninesWaiting`): its money is not final, because a nine
 * given later moves the Nassau. Short sentences: it is the player's screen.
 */
export function ninesWaitingMoneyLine(roundLabels: readonly string[]): string {
  const its = roundLabels.length === 1 ? "Its" : "Their";
  return `Waiting on the Nassau nines: ${roundLabels.join(", ")}. ${its} money is added here once they are in.`;
}

/** The one job a waiting nine names, wherever it is said. */
export const ADD_THE_NINES = "Add the nines";

/** The heading and help of the nines in the Final result form. */
export const NINES_HEADING = "Nassau: who won each nine?";
export const NINES_HELP =
  "Leave these if you don't know yet. The match result saves now. The front and back nine wait until you add them.";

/** After a save: what the Nassau holds, what waits, and the nine the result proved (`ninesKnown`), which nobody typed. */
export function savedWithNinesWords(nines: ResultOnly, winner: NineResult, names: { a: string; b: string }): string {
  const known = ninesKnown(winner, nines);
  const waiting = [known.front === null ? "Front nine" : null, known.back === null ? "back nine" : null].filter(
    (w): w is string => w !== null,
  );
  if (waiting.length === 0) {
    const proved = nines.front === null ? "Front" : nines.back === null ? "Back" : null;
    const won = known[proved === "Front" ? "front" : "back"];
    return `Result saved. Nassau: all three recorded.${proved ? ` ${proved} nine: ${won === "A" ? names.a : won === "B" ? names.b : "halved"}. No other result fits.` : ""}`;
  }
  if (waiting.length === 2) return "Result saved. Nassau: overall recorded. Front nine and back nine waiting.";
  const one = waiting[0];
  return `Result saved. Nassau: overall recorded. ${one.charAt(0).toUpperCase()}${one.slice(1)} waiting.`;
}

/**
 * The line under a result the club had already, where the nines it holds are not the ones given here (Golf's ruling d3, 25 Dec 2026).
 * It names the club's, never the ones sent: the nines pay, and "all three recorded" was said over three nobody had stored. A nine the
 * result proves is named too (`ninesKnown`): it pays, so it is not waiting.
 */
export function ninesStoodWords(club: ResultOnly, names: { a: string; b: string }, at: "desk" | "phone", winner: NineResult): string {
  const nine = (v: NineResult | null) => (v === null ? "waiting" : v === "H" ? "halved" : v === "A" ? names.a : names.b);
  const known = ninesKnown(winner, club);
  const holds = `front nine ${nine(known.front)}, back nine ${nine(known.back)}`;
  return at === "desk"
    ? `the result was already saved. The nines typed here were not: the club holds ${holds}, entered since. Add the nines again if yours are right.`
    : `Result already saved. The nines here were not. The club has ${holds}. Enter them again if yours are right.`;
}

/** The countback on a result-only halve: nothing to count back. */
export const RESULT_ONLY_COUNTBACK =
  "All square. This match came in as a final result, so there are no holes to count back. Enter the card hole by hole, or record the winner the Committee decides.";

/**
 * A league or team table counted in Nassau points, against a pairing whose
 * nines nobody has given (the Golf Pro, 25 Dec 2026). The match is over, so its overall point is in the table at once:
 *
 *   open         the nines can still be added: "Overall counted. Waiting on the front and back nine."
 *   final        the results are final and nobody can: "Overall only. The front and back nine were not given."
 *   not-counted  a tournament made final before that rule keeps its table, where nothing of the match was counted.
 */
export function nassauPointsWaitingWords(waiting: { front: boolean; back: boolean }, is: "open" | "final" | "not-counted"): string | null {
  if (!waiting.front && !waiting.back) return null;
  const both = waiting.front && waiting.back;
  const which = both ? "the front and back nine" : waiting.front ? "the front nine" : "the back nine";
  if (is === "final") return `Overall only. T${which.slice(1)} ${both ? "were" : "was"} not given.`;
  return `${is === "open" ? "Overall counted" : "Not in the table yet"}. Waiting on ${which}.`;
}
