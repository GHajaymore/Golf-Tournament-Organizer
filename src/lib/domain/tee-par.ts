/**
 * THE PAR A COURSE HANDICAP IS WORKED FROM: the par of the card the holes are scored on.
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
 * at 72 left every player a stroke short; a tee stored at 70 on a 72 card made its players' nets two
 * strokes too good, and with Rule 6.2b on it made EVERY player's net too good by the gap between the
 * card and the lowest stored par (the GP-1a ruling, 6 Dec 2026, and the Golf Pro's check).
 *
 * So the par is DERIVED from the card, here, and `Tee.par` is only the fallback for a course with no
 * usable card (where nothing can be counted against par anyway). Rule 6.2b (par-difference strokes) is
 * untouched: it still gives the difference between tees counted against DIFFERENT pars. Sets that share
 * the course's card share its par and get nothing; a set with a card of its own (`teeCard`) of a higher
 * par gets the difference.
 *
 * A NINE takes half of this (`nineHoleTee`), as it takes half the Course Rating: the app holds no
 * nine-hole ratings, and halving the rating and the par together is the Rules' approximation. A par-71
 * card gives 35.5 for either nine, and that is right (the Golf Pro's follow-up (a)).
 *
 * Required arguments throughout: a caller that could leave the card out would be the old defect.
 */

/** Hole pars that can be counted against: a nine or an eighteen of whole numbers a hole can be. */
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
 * THE CARD THESE TEES ARE PLAYED ON: the set's own hole pars where it has a usable card (`Tee.pars`,
 * "empty inherits from the course"), else the course's. A ladies' set whose card is par 72 on a par-71
 * course is a par-72 set, and Rule 6.2b gives its players the difference from the field's lowest par:
 * with her Course Handicap worked from 72 and the stroke added, her net counted against the round's
 * par-71 card is still gross - Course Rating - Index x Slope / 113. Null when neither card is usable.
 */
export function teeCard(
  own: readonly number[] | null | undefined,
  course: readonly number[] | null | undefined,
): { pars: readonly number[] } | null {
  const pars = usablePars(own) ?? usablePars(course);
  return pars ? { pars } : null;
}

/**
 * True when a typed tee par is not the card's: the warning on the tee editor. Never a refusal: the
 * strokes are worked from the card either way, and the warning says so.
 */
export function teeParDisagrees(stored: { par: number }, card: { pars: readonly number[] } | null): boolean {
  if (!usablePars(card?.pars)) return false;
  return scoredCardPar(card, stored) !== stored.par;
}

/**
 * THE DAY STROKES BEGAN TO BE WORKED FROM THE CARD'S PAR. A round whose handicaps were FROZEN before it
 * was priced off the typed tee par, and stays so: the freeze records what the field was told on the
 * first tee and played off, and re-pricing a played match invents results nobody played (the Golf Pro's
 * follow-up (b)). Nothing re-scores those rounds; `frozenParWords` tells the committee.
 * Set to the hour GP-1a was built, so every round frozen in CI or on a preview by this code is after it.
 * Production rounds frozen between then and the deploy, by the old code, are not named: before launch
 * every event is test data, and naming a round that WAS priced off the card would be the worse error.
 */
export const CARD_PAR_FROM = new Date("2026-12-06T07:00:00Z");
export const CARD_PAR_FROM_WORDS = "6 December 2026";

/**
 * The committee's notice for rounds frozen before `CARD_PAR_FROM` off a set of tees whose typed par is
 * not the card's. Read-only and calm: it gives the facts and changes nothing; whether to reopen a
 * closed result is the committee's decision, not the software's. Null when no set disagrees.
 * Words drafted for the UX Writer.
 */
export function frozenParWords(tees: readonly { name: string; storedPar: number; cardPar: number }[]): string | null {
  const off = tees.filter((t) => t.storedPar !== t.cardPar);
  if (off.length === 0) return null;
  const list = off.map((t) => `${t.name} ${t.storedPar} (the card adds up to ${t.cardPar})`).join(", ");
  return (
    `Rounds whose handicaps were set before ${CARD_PAR_FROM_WORDS} keep the strokes their players were given. ` +
    `Those strokes were worked out from the par typed for the tees, not the course card's: ${list}. ` +
    `Rounds set from now on use the card's par. Nothing already played has been changed.`
  );
}
