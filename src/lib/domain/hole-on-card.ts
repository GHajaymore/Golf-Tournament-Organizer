import { holesPlayed } from "./handicap";

/**
 * WHAT THE CARD SAYS ABOUT ONE HOLE, OR THAT IT SAYS NOTHING (P44-B1, 2026-12-06).
 *
 * A missing par or stroke index is not a number. Readers used to fill the gap
 * with one: `pars[i] ?? 0` scored a returned hole against par 0, `pars[i] ?? 4`
 * invented a par-4 into a handicap record, and `strokeIndex[i] ?? 18` placed a
 * stroke as if the hole were the easiest on the course. Each is a figure no
 * Rule produces, printed as if the card had said it. The Golf Pro's ruling
 * (uncarded-course ruling, 5 Dec 2026, B1): "fail CLOSED. A missing par or index
 * is not a number; the hole is not scored and the card says why. Never a
 * default."
 *
 * So this answers, for hole `i` (0-based, in the order the round plays it):
 *
 *   par          a whole number above nought, as the card holds it, or null.
 *                Nought is the stored "no par" marker and a fraction or NaN is
 *                not a par. The RANGE (3 to 6) is the save door's question
 *                (`cardProblems`); a reader only asks whether a par is there.
 *   strokeIndex  a whole number from 1 to the round's allocation length (9 for a
 *                nine-hole round, else 18), or null. Nought is the stored "no
 *                index" marker (`needsStrokeIndex`), and anything outside that
 *                range is a hole the allocation cannot place a stroke on
 *                (Rules of Handicapping 6.2 and Appendix E: strokes go by index).
 *
 * The two are answered SEPARATELY because a gross round needs par alone: a
 * card with pars and no index still scores gross to par (B2 ruling), and a
 * Stableford hole with no par scores nothing however good its index.
 *
 * Every argument is required, the round's hole count included: an index of 12
 * is a hole on an eighteen and not on a nine, and the caller is the one that
 * knows which round it is reading.
 */
export interface HoleOnCard {
  par: number | null;
  strokeIndex: number | null;
}

export function holeOnCard(
  card: { readonly pars: readonly number[]; readonly strokeIndex: readonly number[] },
  i: number,
  holes: number,
): HoleOnCard {
  const p = card.pars[i];
  const si = card.strokeIndex[i];
  const n = holesPlayed(holes);
  return {
    par: typeof p === "number" && Number.isInteger(p) && p > 0 ? p : null,
    strokeIndex: typeof si === "number" && Number.isInteger(si) && si >= 1 && si <= n ? si : null,
  };
}

/**
 * THE STROKES ONE HOLE OF A CARD RECEIVES, or null when nobody can say.
 *
 * `allocated` is the caller's allocation (worked off the index by
 * `strokesOnHole`); it is believed only on a hole the card has an index for.
 * On a hole with no index a round that gives strokes cannot place them there
 * (Rules of Handicapping 6.2, Appendix E: strokes go by index), so the answer is
 * null and the hole adds nothing to points (the ruling's "adds nothing to
 * points or strokes received"), whatever the caller drew there. A playing
 * handicap of 0 gives nothing anywhere, so it needs no index; `playing` null is
 * a card priced by nobody (gross), read as the caller drew it.
 */
export function strokesOnCardHole(
  card: { readonly pars: readonly number[]; readonly strokeIndex: readonly number[] },
  i: number,
  holes: number,
  playing: number | null,
  allocated: readonly number[],
): number | null {
  if (playing === null || holeOnCard(card, i, holes).strokeIndex !== null) return allocated[i] ?? 0;
  return Math.round(playing) === 0 ? 0 : null;
}
