import { parseHoleArray } from "../courses";
import { teeCard } from "../domain/tee-par";
import { dealtIndex, type PlayedTee } from "../domain/tee-index";
import { nineTwiceStrokeIndex } from "../domain/hole-number";
import { applyNine, type Nine } from "./course-resolution";

/**
 * THE CARD A ROUND IS CAPPED ON FOR HANDICAP: the card of the TEES THE PLAYER PLAYED (Golf Pro, 11 Dec 2026).
 *
 * Rule 3.1b of the Rules of Handicapping: the most a hole counts is its par, plus two, plus the strokes the player
 * receives on it. Par and stroke index are set for each set of tees and each gender (Appendices E and F), and the
 * differential beside them is already worked from those tees' Course Rating and Slope. So a woman whose set plays a
 * hole as a par 5 is capped at 5 + 2 + her strokes there, the strokes placed by her own set's index.
 *
 * The record capped every hole on the ROUND's card until this. Where her par is one higher than the round's, a hole
 * she blew up on or picked up counted one too few; where it is lower, one too many; where her index differs, the
 * stroke sat on the wrong hole: 113 / slope a hole, about 0.9, either way. With three to five cards the record takes
 * the single lowest differential, so a new member was offered the whole of it.
 *
 * The answer, each half of the card on its own:
 *   par           the set's own, where it has a usable card, else the round's (`teeCard`, the one rule for which par
 *                 a Course Handicap is worked from, so the cap and the handicap read one par).
 *   stroke index  the set's own, where it has a published order of holes, else the round's (`dealtIndex`, the Golf
 *                 Pro's ruling 3 of 9 Dec: "the cap for handicap purposes ... on the player's own table"; a
 *                 malformed index is never dealt from). Having pars of its own does not change that (ruling 5).
 * Then narrowed to the holes played by `applyNine`, like every card: a back nine of HER card, re-ranked as hers.
 * A set with no card of its own is the round's card, and nothing moves.
 *
 * NOT A SCORING RULE. A competition is still scored on the round's one card (`roundCard`), and a pick-up is still
 * read back off that card, because that is the card it was written on. Asked once, by `memberHandicapRecord`.
 * Every argument is required: a caller that could leave the tees out would be the old defect.
 */
export function handicapCardFor(
  /** The round's course card as stored, BEFORE any nine is narrowed. */
  round: { pars: readonly number[]; strokeIndex: readonly number[] },
  /** The set this player played. Null where no set is known: the round's card. */
  tee: (PlayedTee & { pars: string }) | null,
  /** The course the round was played on, where one is named. A set from another course never prices its holes. */
  courseId: string | undefined,
  nine: Nine,
  holes: 9 | 18,
): { pars: number[]; strokeIndex: number[] } {
  const here = tee && (courseId === undefined || tee.courseId === courseId) ? tee : null;
  const pars = [...(teeCard(here ? parseHoleArray(here.pars) : null, round.pars)?.pars ?? round.pars)];
  const { strokeIndex } = dealtIndex(round.strokeIndex, here, undefined, round.pars.length, courseId);

  // Par and index may come from two cards, one printed as a nine and one as its two loops: bring both to eighteen
  // before narrowing, or the second nine would have one without the other.
  const mixed = pars.length !== strokeIndex.length;
  const card = applyNine(
    {
      name: "",
      yards: [],
      pars: mixed && pars.length === 9 ? [...pars, ...pars] : pars,
      strokeIndex: mixed && strokeIndex.length === 9 ? nineTwiceStrokeIndex(strokeIndex) : strokeIndex,
    },
    nine,
    holes,
  );
  return { pars: card.pars, strokeIndex: card.strokeIndex };
}
