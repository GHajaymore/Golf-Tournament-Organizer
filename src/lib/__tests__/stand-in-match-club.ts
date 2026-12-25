import { cardConflictWords, writeWhatChanged } from "@/lib/domain/card-write";
import { heldAs, leftOnTheRow, putBack, rulingOnACard, rulingOnTappedHoles, underOnceWorked, type HeldMatch, type RowHeld } from "@/lib/domain/entry-under";
import {
  RESULT_STANDS_MEANWHILE, holesIn, holesWithScores, notClearedWords, resultInWords, scoresNotClearedWords, standsKey, strokesNotSavedOverHolesWords, strokesNotSavedWords, unnamedByClear,
} from "@/lib/domain/match-started-from";
import { storedMatchIsOver } from "@/lib/domain/match";
import { MATCH_CHANGED_ELSEWHERE, cardRevision, overwritesUnseenFromAll } from "@/lib/domain/pending-card";
import { refusedOver, resultOver } from "@/lib/domain/result-over-holes";
import { NO_NINES, resultOnlyColumn, workedFromCardsColumn, type ResultOnly } from "@/lib/domain/result-only";
import type { HoleResult } from "@/lib/domain/types";

/**
 * THE CLUB'S HALF OF A MATCH BETWEEN TWO PLAYERS, WITH NO DATABASE (19 Dec 2026): for the tests of Score entry.
 *
 * One record, changed in the order `saveMatchHoles`, `applyMatchResult`, `saveMatchScorecard` and `clearMatch` change it, by
 * the rulings those ask (`domain/entry-under.ts` and its neighbours), and every answer carries the match, as theirs do. It
 * is no proof of the club's half: the real one is pressed against a real database in `an-entry-comes-back.audit.test.ts`.
 */
type Strokes = (number | null)[];
export interface ClubMatch {
  holes: HoleResult[];
  /** `Match.resultOnly`: what says a Final result from holes that were played. */
  mark: string;
  sides: { A: Strokes; B: Strokes };
  /** `Match.under`: the entry kept under what went over it. */
  under?: string;
  /** `Match.scoreStatus`, where a row sets it. No save here changes it, so it is for a match the save is to leave alone. */
  status?: string;
  /** `Match.forfeitedBy`, where a row says that somebody conceded. No save here changes it either. */
  forfeitedBy?: string;
}
export interface ClubAnswer {
  ok: boolean;
  error?: string;
  theirs?: Strokes;
  match: HeldMatch;
}
export type Works = (a: Strokes, b: Strokes) => HoleResult[];
type Names = { a: string; b: string };

const SIDES = { teamAId: "", teamBId: "" };
const FIRST = 1;
export const clubRow = (m: ClubMatch): RowHeld => ({
  holes: JSON.stringify(m.holes), resultOnly: m.mark, under: m.under ?? "", scoreStatus: m.status ?? "pending", forfeitedBy: m.forfeitedBy ?? "", absentSide: "", enteredBy: "", enteredById: "",
});
const write = (m: ClubMatch, row: { holes: string; resultOnly: string; under: string }) => void Object.assign(m, { holes: holesIn(row.holes), mark: row.resultOnly, under: row.under || undefined });
const answer = (m: ClubMatch, said: Omit<ClubAnswer, "match">): ClubAnswer => ({ ...said, match: heldAs(clubRow(m)) });

/** Holes tapped at the desk: `saveMatchHoles`. */
export function clubTakesHoles(m: ClubMatch, sent: HoleResult[], from: HoleResult[][]): ClubAnswer {
  const ruling = rulingOnTappedHoles(clubRow(m), JSON.stringify(sent), from, m.holes.length);
  if (ruling.then === "leave") return answer(m, { ok: true });
  if (overwritesUnseenFromAll(from.map(cardRevision), cardRevision(m.holes), cardRevision(sent))) return answer(m, { ok: false, error: MATCH_CHANGED_ELSEWHERE });
  if (cardRevision(m.holes) === cardRevision(sent)) return answer(m, { ok: true });
  write(m, ruling.then === "back" ? putBack(ruling.entry, new Date(), FIRST) : { holes: JSON.stringify(sent), resultOnly: "", under: ruling.under });
  return answer(m, { ok: true });
}

/** A Final result: `applyMatchResult`. `pressed`: somebody entered it, which is what ends a Clear (`resultOver`). */
export function clubTakesResult(m: ClubMatch, card: HoleResult[], nines: ResultOnly | null, from: HoleResult[][], pressed: boolean): ClubAnswer {
  const writing = { holes: card, resultOnly: resultOnlyColumn(card, nines ?? NO_NINES) };
  const over = resultOver({ row: clubRow(m), total: m.holes.length, writing, startedFrom: from, pressed });
  if (over === "already") return answer(m, { ok: true });
  if (over !== "write") return answer(m, refusedOver(over));
  write(m, { holes: JSON.stringify(card), resultOnly: writing.resultOnly, under: "" });
  return answer(m, { ok: true });
}

/** One side's card: `saveMatchScorecard`. The card and what becomes of the match first, then the match worked from the two cards. */
export function clubTakesCard(
  m: ClubMatch,
  slot: "A" | "B",
  { sent, read, from, stands, works, names }: { sent: Strokes; read: Strokes; from: HoleResult[][] | undefined; stands: boolean; works: Works; names: Names },
): ClubAnswer {
  const total = m.holes.length;
  const wrote = writeWhatChanged<number | null>({ read, sent, stored: m.sides[slot] });
  if (!wrote.ok) return answer(m, { ok: false, error: cardConflictWords(wrote.conflicts), theirs: [...m.sides[slot]] });
  const row = clubRow(m);
  const ruling = rulingOnACard({ row, sides: SIDES, cards: m.sides, key: slot, now: wrote.card, total, startHole: FIRST, startedFrom: from, seen: standsKey(row), stands });
  if (ruling.may === "no") {
    const words = {
      signed: RESULT_STANDS_MEANWHILE,
      holes: strokesNotSavedOverHolesWords(holesWithScores(row.holes, [])),
      result: strokesNotSavedWords(resultInWords(row.holes, FIRST, names), "players"),
    };
    return answer(m, { ok: false, error: words[ruling.why] });
  }
  m.sides = { ...m.sides, [slot]: wrote.card };
  if (ruling.then === "back") write(m, putBack(ruling.entry, new Date(), FIRST));
  else write(m, { ...row, ...leftOnTheRow(row, ruling) });
  if (ruling.then === "work") clubWorksTheCards(m, works);
  return answer(m, { ok: true });
}

/** The match worked from the two cards as they are, unless somebody entered it: `deriveMatchFromItsCards`. */
export function clubWorksTheCards(m: ClubMatch, works: Works): void {
  const row = clubRow(m);
  const made = works(m.sides.A, m.sides.B);
  const under = underOnceWorked({ row, sides: SIDES, cards: m.sides, holes: JSON.stringify(made), total: m.holes.length, judged: new Set([standsKey(row)]) });
  if (under !== null) write(m, { holes: JSON.stringify(made), resultOnly: workedFromCardsColumn(made), under });
}

/** Clear: `clearMatch`. The match and both its cards, where it names all that is on them. */
export function clubClears(m: ClubMatch, from: HoleResult[][] | undefined, strokes: unknown, names: Names): ClubAnswer {
  const row = clubRow(m);
  const cards = (["A", "B"] as const).map((slot) => ({ slot, strokes: JSON.stringify(m.sides[slot]), pickedUp: "[]" }));
  if (unnamedByClear(row, cards, { startedFrom: from, concession: "", strokes }, m.holes.length) !== null) {
    const over = storedMatchIsOver({ holes: row.holes }, FIRST);
    return answer(m, { ok: false, error: over ? notClearedWords(resultInWords(row.holes, FIRST, names)) : scoresNotClearedWords(holesWithScores(row.holes, cards), "players") });
  }
  const none = m.holes.map(() => null);
  write(m, { holes: JSON.stringify(none), resultOnly: "", under: "" });
  m.sides = { A: none, B: none };
  return answer(m, { ok: true });
}
