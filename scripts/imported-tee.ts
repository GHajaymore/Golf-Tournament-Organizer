/**
 * WHAT THE DIRECTORY IMPORT WILL DO WITH ONE TEE (the Golf Pro's S5 ruling 2 and count review, 8 Dec 2026).
 *
 * Held HERE, beside the read-only count that measures it, until the import itself calls it: the import
 * lives in `src/app/actions/courses.ts` (held by #1363), and a domain export nothing in the app calls
 * is refused by `domain-is-reachable.test.ts`. The follow-up that wires `courses.ts:1446` moves this
 * file into `src/lib/domain/` unchanged. The THRESHOLDS are not here: they are `teeCheck`'s, the one
 * rule (`src/lib/domain/venue.ts`); this decides only what an import does with its answer.
 *
 * Pure: no database, no environment. `scripts/count-tee-ratings-against-par.ts` and
 * `src/lib/domain/__tests__/tee-rating-against-par.test.ts` call it.
 */
import { ratingFigure, teeCheck, type TeeFigures, type TeeReason } from "../src/lib/domain/venue";
import { scoredCardPar, teeCard } from "../src/lib/domain/tee-par";
import { parOfRatingsHoles } from "../src/lib/domain/handicap";

/** What the directory import does with one tee: what it saves, and the flag the tee list shows. */
export interface ImportedTee {
  kind: "fits" | "questioned" | "refused" | "not-judged";
  /** The figures to store: as published, except a REFUSED tee's rating and slope, which are 0/0 (not rated). */
  save: { courseRating: number; slopeRating: number; par: number };
  /** The par it was judged against: the par the round is scored from (`scoredCardPar`), a nine-hole card's for the holes its rating is for. */
  judgedPar: number;
  /** The words on the tee list, or null when there is nothing to say. */
  flag: string | null;
  /** `teeCheck`'s reasons, for a caller that counts. Empty when not judged or it fits. */
  reasons: TeeReason[];
}

/**
 * AN IMPORTED TEE IS NEVER DROPPED FOR AN ODD FIGURE.
 *
 * Judged by `teeCheck` against the par the round is SCORED from — `scoredCardPar` of the course's card,
 * the tee's own par only when there is no usable card — because that is the comparator that decides
 * strokes. Then:
 * - questioned: saved as published, flagged;
 * - refused (a rating against par no tee can be, a slope outside 55-155, one of the pair without the
 *   other): name, gender and par kept, rating and slope saved 0/0, so the round falls back to the raw
 *   index rather than pricing every player off an impossible figure; the refused figures are in the
 *   flag. A corrected figure is never invented;
 * - NO usable par: NOT JUDGED, never refused. The figures are not wrong, they cannot be checked; they are
 *   saved as published and flagged. Pricing is unchanged by it (`courseHandicapExact` drops the
 *   Course Rating - Par term when par is 0). A person TYPING a tee is still refused a par outside 27-80
 *   (`teeCheck`); this is the import's answer only.
 *
 * `card` is REQUIRED (null where the course has none): a caller that could leave it out would judge
 * against the typed par, which is the comparator the round does not use.
 */
export function importedTee(tee: TeeFigures, card: { pars: readonly number[] } | null): ImportedTee {
  const published = { courseRating: tee.courseRating, slopeRating: tee.slopeRating, par: tee.par };
  // `scoredCardPar` counts a nine-hole card twice (the par of an eighteen). Beside a nine-hole course's
  // own rating (36.3) that doubled 72 would refuse a real figure and save it 0/0; so a nine-hole card's
  // rating is judged against the par of the holes it is for (`parOfRatingsHoles`, the one answer
  // `nineHoleTee` prices from): 36 beside 36.3, 72 beside a doubled 72.6. An eighteen-hole card, or none,
  // is judged as it stands, so a nine's rating against an eighteen's par is still refused (S5).
  const cardPar = scoredCardPar(card, { par: tee.par });
  const nineHoleCard = teeCard(card?.pars, null)?.pars.length === 9;
  const judgedPar = nineHoleCard ? parOfRatingsHoles(tee.courseRating, cardPar) : cardPar;
  const check = teeCheck({ ...tee, name: tee.name || "-", par: judgedPar });
  const refusals = check.reasons.slice(0, check.refusals.length).filter((r) => r !== "name");
  const parKnown = !refusals.includes("par");
  const figureRefusals = refusals.filter((r) => r !== "par");
  const cr = ratingFigure(tee.courseRating);
  if (figureRefusals.length) {
    return {
      kind: "refused",
      save: { ...published, courseRating: 0, slopeRating: 0 },
      judgedPar,
      // The ruling's words where there is a par to name; drafted words for the UX Writer where there is not.
      flag: parKnown
        ? `Rating not used: ${cr} and slope ${tee.slopeRating} don't fit par ${judgedPar}. Type them from the scorecard.`
        : `Rating not used: ${cr} and slope ${tee.slopeRating} can't be used together. Type them from the scorecard.`,
      reasons: figureRefusals,
    };
  }
  if (!parKnown) {
    return {
      kind: "not-judged",
      save: published,
      judgedPar,
      flag: "No par for these tees yet. Add the scorecard and the rating will be checked against it.",
      reasons: [],
    };
  }
  if (check.questions.length) {
    return {
      kind: "questioned",
      save: published,
      judgedPar,
      flag: `Check the rating: ${cr} against par ${judgedPar} is unusual.`,
      reasons: check.reasons.slice(check.refusals.length),
    };
  }
  return { kind: "fits", save: published, judgedPar, flag: null, reasons: [] };
}
