import { isPlayingRound } from "@/lib/stage-types";
import { onlySetAt, teesBlankWords } from "./launch-check";
import { isRatedSet } from "./handicap";
import type { TeeLike } from "./venue";

/** The sets a round may be played from, as Rounds & formats draws them. */
export interface RoundTeesView {
  /** The round's own set, or "" for the event's. */
  teeId: string;
  /** What "no set of its own" means: the event's set at this course, or "Not chosen yet". */
  blank: string;
  options: { id: string; name: string }[];
  /** What the save sends as the round's course, so a set is always kept beside the course it is on. */
  courseId: string | null;
}

/**
 * DOES THIS ROUND ASK FOR TEES OF ITS OWN, ON ROUNDS & FORMATS (RD-39)? Most never do: an event at one course is played
 * from the event's tees, chosen once on Event details. Two do, and they have a choice to make: a round of an event that
 * plays more than one course (the event's set is on one of them), and a round publishing is waiting on
 * (`teesOwedFact`, `on: "round"`). A gross round nobody is waiting on uses no handicap, and a course with fewer than two
 * rated sets, or with one set that is everybody's answer (`onlySetAt`), has nothing to choose between. A round the event's
 * own tees already answer is not asked either. A round that holds a set of its own keeps its box, so it can be changed.
 */
export function roundTeesView(input: {
  round: { type: string; scoringBasis: string; courseId: string | null; teeId: string | null };
  event: { courseId: string | null; teeId: string | null };
  /** Every set on the event's courses. */
  sets: readonly TeeLike[];
  /** Publishing waits for this round's own tees. */
  owed: boolean;
}): RoundTeesView | null {
  const { round, event, sets, owed } = input;
  if (!isPlayingRound(round.type) || (round.scoringBasis === "gross" && !owed && !round.teeId)) return null;
  const courses = [...new Set(sets.map((t) => t.courseId))];
  const playedAt = round.courseId ?? event.courseId ?? (courses.length === 1 ? courses[0] : null);
  if (!playedAt || (courses.length < 2 && !owed)) return null;
  const here = sets.filter((t) => t.courseId === playedAt);
  if (here.filter(isRatedSet).length < 2 || (onlySetAt(playedAt, here) !== null && !round.teeId)) return null;
  const events = here.find((t) => t.id === event.teeId);
  if (events && !round.teeId && !owed) return null;
  return {
    teeId: here.some((t) => t.id === round.teeId) ? (round.teeId ?? "") : "",
    blank: events ? `Same as the event (${events.name})` : teesBlankWords(here),
    options: here.map((t) => ({
      id: t.id,
      name: isRatedSet(t) ? `${t.name} — ${t.courseRating.toFixed(1)} / ${t.slopeRating}` : `${t.name} — not rated`,
    })),
    courseId: round.courseId ?? (event.courseId ? null : playedAt),
  };
}
