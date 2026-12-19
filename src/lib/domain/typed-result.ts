import { marginRefusal, marginToHoles, resolveMatch } from "@/lib/domain/match";
import type { HoleResult } from "@/lib/domain/types";
import { NO_NINES, nineFrom, type ResultOnly } from "@/lib/domain/result-only";

/**
 * A FINAL RESULT AS IT WAS TYPED: a winner, a margin, and the nines where a Nassau asks for them (19 Dec 2026).
 *
 * It is stored written out as holes (`marginToHoles`), and the screens hold that card too, because every reader of who won
 * reads it. But a result sent AGAIN must go as the result: sent as its holes it lost the mark that says nobody played them
 * (`Match.resultOnly`), and a Nassau then paid on nines that were invented. So a screen that may have to send one again, or
 * to put one back, keeps this beside the card.
 */
export interface TypedResult {
  winner: "A" | "B" | "H";
  margin: string;
  /** Who won each nine, where they were asked for; null where they were not. */
  nines: ResultOnly | null;
}

/** The result a stored match came in with, or null where its holes are real (`readResultOnly` gives `mark`). Written out from the 1st, so read from the 1st. */
export function typedResultOf(card: readonly HoleResult[], mark: ResultOnly | null | undefined): TypedResult | null {
  if (!mark) return null;
  const said = resolveMatch([...card], 1);
  if (said.winner === null) return null;
  return { winner: said.winner, margin: said.winner === "H" ? "" : said.resultText, nines: mark };
}

/**
 * IS THIS CARD A FINAL RESULT WRITTEN OUT, hole for hole as `marginToHoles` writes it (19 Dec 2026)? A phone that read one drew a
 * blank card over it, so none of its blanks is a hole somebody took off. A match played to that very card says yes too: ask
 * this only where the answer "yes" costs a question, never a hole.
 */
export function isResultWrittenOut(card: readonly HoleResult[]): boolean {
  const said = typedResultOf(card, NO_NINES);
  return said !== null && marginToHoles(said.winner, said.margin, card.length).every((h, i) => h === (card[i] ?? null));
}

/** Do two cards say one match: the same holes, and the same of whether anybody played them, with the same nines. */
export function sameMatch(
  a: { card: readonly HoleResult[]; result: TypedResult | null },
  b: { card: readonly HoleResult[]; result: TypedResult | null },
): boolean {
  const size = Math.max(a.card.length, b.card.length);
  for (let i = 0; i < size; i += 1) if ((a.card[i] ?? null) !== (b.card[i] ?? null)) return false;
  if ((a.result === null) !== (b.result === null)) return false;
  return (a.result?.nines?.front ?? null) === (b.result?.nines?.front ?? null) && (a.result?.nines?.back ?? null) === (b.result?.nines?.back ?? null);
}

/** A result as cells, for the device's copy (`useKeptTyping`): the winner, the lead, how many were left, and each nine. */
export function resultCells(result: TypedResult, card: readonly HoleResult[]): (HoleResult | number)[] {
  const said = resolveMatch([...card], 1);
  const won = result.winner !== "H";
  return [result.winner, won ? Math.abs(said.lead) : null, won ? said.remaining : null, result.nines?.front ?? null, result.nines?.back ?? null];
}

/** How many of a kept result's cells are the result; the match it was typed over follows them in what the copy had read. */
export const RESULT_CELLS = 5;

/** The result a device's copy holds and the card it writes, or null for a copy that is not one. A device can hold anything. */
export function resultFromCells(cells: readonly unknown[], holes: number): { result: TypedResult; card: HoleResult[] } | null {
  const winner = nineFrom(cells[0]);
  if (winner === null) return null;
  const margin = winner === "H" ? "" : cells[2] === 0 ? `${String(cells[1])} UP` : `${String(cells[1])}&${String(cells[2])}`;
  if (marginRefusal(winner, margin, holes) !== null) return null;
  return { result: { winner, margin, nines: { front: nineFrom(cells[3]), back: nineFrom(cells[4]) } }, card: marginToHoles(winner, margin, holes) };
}
