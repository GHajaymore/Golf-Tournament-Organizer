/**
 * THE PAR A COURSE HANDICAP IS WORKED FROM: the par of the holes actually scored.
 *
 * Rules of Handicapping 6.1: Course Handicap = Index x (Slope / 113) + (Course Rating - Par). The
 * `- Par` is there so that a player who plays to their handicap finishes level with the par they are
 * COUNTED AGAINST, and so, for every player, whatever their tees:
 *
 *     net to-par (100%) = gross - Course Rating - Index x Slope / 113     (to within rounding)
 *
 * That holds only when the par inside the Course Handicap and the par the card is counted against are
 * the same number. In this app every player in a round is scored on the round's ONE card (the course's
 * hole pars, `roundCard`), while the Course Handicap used to read `Tee.par`: a typed figure, pre-filled
 * 72 whatever the card said, that nothing compared with the card. A par-71 course whose tees were saved
 * at 72 left every player a stroke short; a tee stored at 70 on a 72 card made every net two strokes
 * too good, and in a field with Rule 6.2b on, it made EVERY player's net too good by the gap between
 * the card and the lowest stored par (the GP-1a ruling, 6 Dec 2026, and the Golf Pro's check).
 *
 * So the par is DERIVED from the card, here, and `Tee.par` is only the fallback for a course with no
 * usable card (where nothing can be counted against par anyway). Rule 6.2b (par-difference strokes)
 * is untouched: it still gives the difference between tees counted against DIFFERENT pars, and with one
 * card per round every set on the course now carries the same par, so it comes out 0 by itself.
 *
 * Required arguments throughout: a caller that could leave the card out would be the old defect.
 */

/** Hole pars that can be counted against: whole numbers a hole can be played to. */
function usablePars(pars: readonly number[] | null | undefined): readonly number[] | null {
  if (!pars) return null;
  if (pars.length !== 9 && pars.length !== 18) return null;
  return pars.every((p) => Number.isInteger(p) && p >= 3 && p <= 6) ? pars : null;
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * The par of an EIGHTEEN on this card: the sum of its hole pars, a nine-hole card doubled (you play the
 * nine twice, as `applyNine` does). The stored par when the card is missing or incomplete.
 */
export function scoredCardPar(card: { pars: readonly number[] } | null, stored: { par: number }): number {
  const pars = usablePars(card?.pars);
  if (!pars) return stored.par;
  return pars.length === 9 ? 2 * sum(pars) : sum(pars);
}

/**
 * The par of the NINE played on this card: its own par (35 or 37 on a 35/37 card, not half the
 * eighteen's 72). A nine-hole card is that nine whichever half is named, as `applyNine` plays it.
 * Null when the card cannot say, and the caller halves the eighteen's par as before.
 */
export function scoredNinePar(card: { pars: readonly number[] } | null, half: "front" | "back"): number | null {
  const pars = usablePars(card?.pars);
  if (!pars) return null;
  if (pars.length === 9) return sum(pars);
  return sum(half === "back" ? pars.slice(9, 18) : pars.slice(0, 9));
}

/**
 * True when a typed tee par is not the card's: the warning on the tee editor. Never a refusal: the
 * strokes are worked from the card either way, and the warning says so.
 */
export function teeParDisagrees(stored: { par: number }, card: { pars: readonly number[] } | null): boolean {
  const pars = usablePars(card?.pars);
  if (!pars) return false;
  return scoredCardPar(card, stored) !== stored.par;
}
