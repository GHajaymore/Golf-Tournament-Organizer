/**
 * THE WORDS FOR TEES A TOURNAMENT HOLDS (round E, the tees group; the Golf Product Lead's ruling of 22 Dec 2026). Pure, so the
 * sentences are tested without a database; the facts are gathered by `services/tees-in-use.ts`.
 *
 * Three presses speak here, each in the words ruled for it:
 *   - Remove these tees (`deleteTee`), refused while a tournament plays or played from them (H13-12);
 *   - the tournament's tees chosen (`setEventDefaultTee`) while a round that has started, or one at another course, keeps
 *     the tees it had (n6);
 *   - the tees typed for a match (`nameMatchVenue`) under a name the club already holds with other figures (H13-9).
 */

/** "A", "A and B", "A, B and C". */
function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** One round a tournament PLAYED off the set: its label ("Round 1") and the tournament's name. */
export interface PlayedOff {
  round: string;
  event: string;
}

/**
 * WHY A SET CANNOT BE REMOVED, or null where nothing holds it. `played`: the rounds already played off it. `named`: the
 * tournaments that are set to play off it (a link names it, or the field is priced off it), by name, each once. Where both
 * apply, the played sentence only. A set is never removed in silence from under a tournament (the Golf Product Lead, 22 Dec, 2).
 */
export function removalRefusal(played: readonly PlayedOff[], named: readonly string[]): string | null {
  if (played.length === 1) {
    return `${played[0].round} of ${played[0].event} was played off these tees, so they cannot be removed. You can rename them.`;
  }
  if (played.length > 1) {
    const events = [...new Set(played.map((p) => p.event))];
    return `${played.length} rounds of ${listed(events)} were played off these tees, so they cannot be removed. You can rename them.`;
  }
  const events = [...new Set(named)];
  if (events.length === 1) {
    return `${events[0]} is set to play off these tees, so they cannot be removed. Choose other tees for ${events[0]} first.`;
  }
  if (events.length > 1) {
    return `${listed(events)} are set to play off these tees, so they cannot be removed. Choose other tees for them first.`;
  }
  return null;
}

/** The remove question's note, true of every set: what it once said ("their tee reference is cleared") is no longer what happens. */
export const REMOVE_TEES_NOTE = "Tees a tournament plays from, or was played from, cannot be removed.";

/** Added to the note where the set is the course's standard (`Course.standingTeeId`), which alone holds nothing. */
export const STANDARD_TEES_NOTE = (course: string) => `These are ${course}'s standard tees. New tournaments here will ask which tees to play from.`;

/** Why a round keeps the tees it had when the tournament's are changed. */
export type KeptBecause = { started: true } | { started: false; course: string };

/** One round that keeps its tees: "Round 1 keeps White, because it has started." */
export function keepsLine(round: string, set: string, because: KeptBecause): string {
  return because.started
    ? `${round} keeps ${set}, because it has started.`
    : `${round} keeps ${set}, because it is played at ${because.course}.`;
}

/**
 * THE ANSWER TO THE TOURNAMENT'S TEES PRESS where a round keeps its own: "Saved: Yellow from Round 2." and one line per round
 * that keeps them. `set` is the new set's name, null where the choice was cleared; `from` the first round that takes it, null
 * where every round there is keeps its own: then no round is named that does not exist ("Saved: Yellow.", the second read of
 * 22 Dec, 4a).
 */
export function teesSavedFrom(set: string | null, from: string | null, kept: readonly string[]): string {
  const what = set ?? "no tees chosen";
  const head = from ? `Saved: ${what} from ${from}.` : `Saved: ${what}.`;
  return [head, ...kept].join(" ");
}

/** The figures as the club holds them and as they were typed agree: the same Course Rating to a tenth, the same Slope. */
export function sameFigures(stored: { courseRating: number; slopeRating: number }, typed: { courseRating: number; slopeRating: number }): boolean {
  return Math.round(stored.courseRating * 10) === Math.round(typed.courseRating * 10) && Math.round(stored.slopeRating) === Math.round(typed.slopeRating);
}

/** A figure as a person typed it: a rating to a tenth ("70.1", "72"), a slope whole. */
const tenth = (n: number) => String(Math.round(n * 10) / 10);

/**
 * TEES TYPED UNDER A NAME THE CLUB ALREADY HOLDS, WITH OTHER FIGURES (H13-9, the Golf Product Lead, 22 Dec, 1). One sentence for
 * every difference, the club's figures first, under the club's own name for the set, never the name as typed.
 */
export function typedTeesRefusal(
  course: string,
  stored: { name: string; courseRating: number; slopeRating: number },
  typed: { courseRating: number; slopeRating: number },
): string {
  return (
    `${course} already has ${stored.name} tees, Course Rating ${tenth(stored.courseRating)} and Slope ${Math.round(stored.slopeRating)}. ` +
    `You typed ${tenth(typed.courseRating)} and ${Math.round(typed.slopeRating)}. Type the club's figures, or give these tees another name.`
  );
}
