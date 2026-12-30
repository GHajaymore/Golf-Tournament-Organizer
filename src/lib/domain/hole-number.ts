/**
 * THE NUMBER THE COURSE GIVES A HOLE — which is not always its position on
 * the card being scored.
 *
 * A nine-hole round played over the BACK nine is narrowed by `applyNine` to
 * holes 10-18, stored at indexes 0-8, and every screen printed `index + 1`. A
 * member standing on the 10th tee read "Hole 1"; the printed card headed its
 * columns 1-9 under a course name reading "(back nine)"; a shotgun group told
 * it was "starting on hole 3" walked to the 3rd rather than the 12th. Found
 * 2026-09-29, and never seen before because the seeded club has no back-nine
 * round — a US league alternating nines week to week lives in it half the
 * season.
 *
 * `applyNine` stamps `firstHole: 10` on the card it narrows to the back nine,
 * and every screen reads it through `firstHoleOf`. DISPLAY ONLY: every score,
 * stroke and pin is still stored and scored by index.
 *
 * Below those, the INDEX the course gives a hole on a nine: `rankNine` (one nine
 * ranked 1..9) and `nineTwiceStrokeIndex` (a nine played as eighteen).
 */

import { needsStrokeIndex } from "./no-stroke-index";
import { onceEach } from "./tee-index";

export function firstHoleOf(card: object | null | undefined): number {
  const n = (card as { firstHole?: unknown } | null | undefined)?.firstHole;
  return n === 10 ? 10 : 1;
}

/** The number to print for the hole at `index` (0-based) on a card whose first hole is `firstHole`. */
export function holeNumber(index: number, firstHole = 1): number {
  return index + firstHole;
}

/**
 * The same answer from the ROUND, for the screens that hold a round and no
 * card — a tee time, a push notice. A nine-hole round set to the back nine
 * starts at 10; anything else at 1. Agrees with `applyNine` for every round
 * that can be set up: the back nine is only offered on an eighteen-hole card.
 *
 * BOTH ARE ASKED FOR (24 Dec 2026): a back-nine round made eighteen keeps `nine: "back"`, so the nine alone named
 * its 3rd the 12th, and a round read without its length would name a true back nine from 1. Neither key may be left out.
 */
export function firstHoleForRound(stage: { holes: number | null | undefined; nine: string | null | undefined } | null | undefined): number {
  return stage?.holes === 9 && stage.nine === "back" ? 10 : 1;
}

/**
 * THE HOLES OF AN ANSWER, BY INDEX, AND THE ONE PLACE THAT READS THEM. The club names a hole by its ROUND's nine: 10 and up on a round
 * of the back nine. The card may be drawn by another: a match arranged on the other nine, or a course of nine holes. So the first hole
 * the page draws is never taken off (24 Dec 2026): 3 and 12 are both the third hole of a card of nine.
 */
export const holesNamed = (named: readonly number[] | undefined, holes: number): number[] =>
  (named ?? []).map((hole) => (holes <= 9 && hole > 9 ? hole - 10 : hole - 1)).filter((i) => i >= 0 && i < holes);

/**
 * A tee sheet's start hole — stored as a POSITION on the round's card, 1..n —
 * as the number on the course. "Hole 3" on a back-nine shotgun is the 12th.
 */
export function startHoleNumber(startHole: number, firstHole = 1): number {
  return startHole - 1 + firstHole;
}

/**
 * Rank nine stroke-index values 1..9, keeping their relative difficulty.
 *
 * An 18-hole card's stroke indexes are ranked across eighteen holes, so one
 * nine of it holds nine values scattered through 1..18 — the odds on one half,
 * the evens on the other, at most clubs. Handicap strokes are allocated by
 * comparing the index against the strokes to give (see holeStrokesReceived),
 * which assumes the indexes run 1..n over the holes being played.
 *
 * Slicing without re-ranking is what made a nine-hole round hand out roughly
 * half the strokes owed. A back nine of [2,4,6,8,10,12,14,16,18] gives a
 * five-stroke player strokes only where the index is <= 5 — two holes, not
 * five. Ranked to [1..9] he gets the five he is due, on the five hardest of
 * the nine he is actually playing, which is what the Rules of Handicapping
 * require.
 *
 * Ties keep their original order, so a card with duplicate indexes still
 * produces a stable 1..9; a figure that is not a number ranks last.
 *
 * THE ONE RANKING (12 Dec 2026): `rankStrokeIndex` (stroke.ts), a second copy
 * written for the pots, is now this function under its old name.
 */
export function rankNine(strokeIndex: readonly number[]): number[] {
  const byDifficulty = strokeIndex
    .map((value, hole) => ({ value: Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER, hole }))
    .sort((a, b) => a.value - b.value || a.hole - b.hole);
  const ranked = new Array<number>(strokeIndex.length);
  byDifficulty.forEach((entry, i) => {
    ranked[entry.hole] = i + 1;
  });
  return ranked;
}

/**
 * A NINE-HOLE CARD'S INDEX FOR A NINE-HOLE ROUND, ranked 1..9 (row 10, 12 Dec 2026).
 *
 * A nine-hole club that plays eighteen as two loops prints odd numbers on its
 * nine (1, 3, ..., 17), and a nine stored that way was handed on as it was. A
 * stroke falls where the index is at most the strokes received (Rules of
 * Handicapping, Appendix E), so a player receiving 5 over nine was dealt three
 * (on the holes printed 1, 3 and 5), and one receiving 10 was dealt six. The
 * nine of an eighteen-hole card has been ranked for years (`rankNine`); the
 * card that IS a nine was the one left out.
 *
 * Such a card may also carry the club's printed index for its TWO loops,
 * eighteen long (`nineTwiceStrokeIndex`): `loop` says whose nine figures these
 * holes are, the second loop's for a round set to the back nine.
 *
 * Ranked only when it is an order (`onceEach`, the app's one test of that):
 * ranking those keeps the club's own order exactly. Anything else is left as
 * stored and never repaired: a missing index stays missing
 * (`needsStrokeIndex`), and a figure used twice is a table the Golf Pro's
 * ruling of 9 Dec says is never mended silently; telling the committee is
 * row 9's job.
 */
export function storedNineStrokeIndex(cardIndex: readonly number[], loop: "first" | "second"): number[] {
  const nine = cardIndex.length === 18 ? cardIndex.slice(...(loop === "second" ? [9, 18] : [0, 9])) : cardIndex;
  return nine.length === 9 && onceEach(nine) ? rankNine(nine) : [...nine];
}

/**
 * THE STROKE INDEX OF A NINE PLAYED TWICE — the one place this rule lives (S6, 6 Dec 2026).
 *
 * An eighteen-hole round on a nine-hole course plays the nine twice, and the
 * eighteen-hole index of those two loops is not the nine's index and the same
 * plus nine. That put indexes 1-9 all on the first loop: a player off 9 took
 * nine strokes on holes 1-9 and none on 10-18. The net total did not move, so
 * no board showed it; the front and back of a Nassau, every match hole, net
 * skins and the countback's last nine all did.
 *
 * The Rules (Rules of Handicapping, Appendix E, and the R&A / USGA stroke
 * index guidance; the Golf Pro's ruling, 6 Dec 2026) spread strokes evenly
 * across both nines, odd numbers on one and even on the other. A hole whose
 * nine-hole index is k is 2k - 1 on the first loop and 2k on the second: off
 * 9, five strokes on loop one and four on loop two.
 *
 * `cardIndex` is the index the card carries, as stored:
 *   - EIGHTEEN long: the club's own printed index for its two loops. It wins;
 *     odd-first is only the default. Kept exactly as entered.
 *   - NINE long: ranked within the nine first (`rankNine`), because a stored
 *     nine may carry one half of an eighteen's numbers (1,3,...,17), then
 *     spread odd and even.
 *   - MISSING (all zeros, or none): stays missing, eighteen zeros. Ranking
 *     zeros would invent an index in hole order (`needsStrokeIndex`).
 * Returns eighteen indexes, loop one then loop two.
 */
export function nineTwiceStrokeIndex(cardIndex: readonly number[]): number[] {
  if (needsStrokeIndex(cardIndex)) return new Array<number>(18).fill(0);
  if (cardIndex.length === 18) return [...cardIndex];
  const nine = rankNine(cardIndex);
  return [...nine.map((k) => 2 * k - 1), ...nine.map((k) => 2 * k)];
}
