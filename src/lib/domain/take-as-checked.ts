import { needsStrokeIndex } from "./card-trust";

/**
 * TAKING THE DIRECTORY'S CARD TAKES WHAT WAS CHECKED (D22-TAKE-AS-CHECKED, the Golf Product Lead's ruling of 22 Dec 2026, section
 * 3), and asked of the door, `applySourceCard`.
 *
 * "Take the directory's card" may change exactly what the check showed, on that one course, and nothing else. It is allowed only
 * while BOTH sides are still what was compared:
 *   - the club's scoring card (pars and stroke index) is the one the check read, compared FIRST, before the directory is asked. That
 *     half is D19-UNTOUCHED-BOX's too (`saw`, 23 Dec), so it is said in that ruling's Check source sentence (`checkSourceAgain`);
 *   - the directory's scoring card is the one the check showed (`shown`), said in `DIRECTORY_CARD_CHANGED`.
 * Yardage alone moving does not refuse: nothing scores off it (`course-cards.md`). A refusal writes nothing at all.
 *
 * A TAKE PRESSED AGAIN IS THE SAME TAKE (23 Dec 2026). One that could not finish (H13-2: a match, a prize) says to press Take again,
 * and by then the club's card IS the one taken (`onceTaken`). Refused as changed since the check, what it still owed was never finished.
 */

/** A scoring card: pars and stroke index, hole by hole. */
export interface ScoringCard {
  pars: number[];
  strokeIndex: number[];
}

/** What the secretary had in front of them when they pressed Take, both sides as the check compared them and handed them back. */
export interface TakePress {
  /** The club's card. */
  saw: ScoringCard;
  /** The directory's. */
  shown: ScoringCard;
}

/** The ruling's words, shown where Take was pressed. */
export const DIRECTORY_CARD_CHANGED = "The directory's card has changed since you checked it, so nothing was taken. Check source again to see the new differences.";

/** The club's card once this take is made: the directory's, with the club's own index where the directory has none (S2b). */
export const onceTaken = ({ saw, shown }: TakePress): ScoringCard => ({
  pars: shown.pars,
  strokeIndex: needsStrokeIndex(shown.strokeIndex) ? saw.strokeIndex : shown.strokeIndex,
});
