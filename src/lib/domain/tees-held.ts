/**
 * THE WORDS FOR TEES A TOURNAMENT HOLDS (round E, the tees group; the Golf Product Lead's ruling of 22 Dec 2026). Pure, so the
 * sentences are tested without a database; the facts are gathered by `services/tees-in-use.ts`.
 *
 * Three presses speak here, each in the words ruled for it:
 *   - Remove these tees (`deleteTee`), refused while a tournament plays or played from them (H13-12);
 *   - the tournament's tees chosen (`setEventDefaultTee`) while a round that has started, or one at another course, keeps
 *     the tees it had (n6), or where the tournament keeps no set and the set goes on the rounds at its course ("Keeps no
 *     set", 23 Dec);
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

/** What holds a set it was never played off, most general first: the cure is at that link (the Golf Product Lead, 22 Dec, D12). */
export type Holder =
  | { kind: "tournament"; event: string }
  | { kind: "round"; event: string; round: string }
  | { kind: "match"; event: string; round: string }
  | { kind: "flight"; event: string; flight: string }
  | { kind: "player"; event: string; player: string };

const HOLDER_ORDER: readonly Holder["kind"][] = ["tournament", "round", "match", "flight", "player"];

/** Who holds it, as the sentence names it, and what the secretary chooses other tees for. */
function holderWords(h: Holder): { who: string; cure: string } {
  switch (h.kind) {
    case "tournament":
      return { who: h.event, cure: h.event };
    case "round":
      return { who: `${h.round} of ${h.event}`, cure: h.round };
    case "match":
      return { who: `A match in ${h.round} of ${h.event}`, cure: "that match" };
    case "flight":
      return { who: `${h.flight} of ${h.event}`, cure: h.flight };
    case "player":
      return { who: `${h.player} in ${h.event}`, cure: h.player };
  }
}

/**
 * WHY A SET CANNOT BE REMOVED, or null where nothing holds it. `played`: the rounds a score was made in off it. `holders`: what
 * is set to play off it, a tournament (it names the set, or its field is priced off it), a round, a match, a flight or a
 * player. Where both apply, the played sentence only. Otherwise the sentence names the holder the cure is at, not the
 * tournament whose own tees may be quite other (the Golf Product Lead, 22 Dec, D12 and D12b); more than one, the first in
 * that order and how many more. A set is never removed in silence from under a tournament (22 Dec, 2).
 */
export function removalRefusal(played: readonly PlayedOff[], holders: readonly Holder[]): string | null {
  if (played.length === 1) {
    return `${played[0].round} of ${played[0].event} was played off these tees, so they cannot be removed. You can rename them.`;
  }
  if (played.length > 1) {
    const events = [...new Set(played.map((p) => p.event))];
    return `${played.length} rounds of ${listed(events)} were played off these tees, so they cannot be removed. You can rename them.`;
  }
  const seen = new Set<string>();
  const each = HOLDER_ORDER.flatMap((kind) => holders.filter((h) => h.kind === kind)).filter((h) => {
    const key = JSON.stringify(h);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (each.length === 0) return null;
  const { who, cure } = holderWords(each[0]);
  if (each.length === 1) return `${who} is set to play off these tees, so they cannot be removed. Choose other tees for ${cure} first.`;
  return `${who} and ${each.length - 1} more are set to play off these tees, so they cannot be removed. Choose other tees for them first.`;
}

/** The remove question's note, true of every set: what it once said ("their tee reference is cleared") is no longer what happens. */
export const REMOVE_TEES_NOTE = "Tees a tournament plays from, or was played from, cannot be removed.";

/** Added to the note where the set is the course's standard (`Course.standingTeeId`), which alone holds nothing. */
export const STANDARD_TEES_NOTE = (course: string) => `These are ${course}'s standard tees. New tournaments here will ask which tees to play from.`;

/**
 * Why a round keeps the tees it had when the tournament's are changed: it has started, it is played at another course, or (where
 * the tournament keeps no set, "Keeps no set", 23 Dec) it is played at the chosen set's course on tees of its own.
 */
export type KeptBecause = { started: true } | { started: false; course: string } | { started: false; own: true };

/** One round that keeps its tees: its label ("Round 1"), the set it keeps, and why. */
export interface KeptRound {
  round: string;
  set: string;
  because: KeptBecause;
}

/** "Rounds 1 and 2" where every label is "Round N"; otherwise the labels listed ("Round 1 and the Final"). */
function roundsNamed(labels: readonly string[]): string {
  const numbers = labels.map((l) => /^Round (\d+)$/.exec(l)?.[1] ?? null);
  return numbers.every((n) => n !== null) ? `Rounds ${listed(numbers.map((n) => n ?? ""))}` : listed(labels);
}

/**
 * The lines for the rounds that keep their tees, rounds keeping one set for one reason said together: "Round 1 keeps White,
 * because it has started." and "Rounds 1 and 2 keep White, because they have started." (the Golf Product Lead, 22 Dec, 4a).
 */
function keepsLines(kept: readonly KeptRound[]): string[] {
  const groups: { set: string; because: KeptBecause; rounds: string[] }[] = [];
  for (const k of kept) {
    const same = groups.find((g) => g.set === k.set && JSON.stringify(g.because) === JSON.stringify(k.because));
    if (same) same.rounds.push(k.round);
    else groups.push({ set: k.set, because: k.because, rounds: [k.round] });
  }
  return groups.map((g) => {
    const one = g.rounds.length === 1;
    const who = one ? g.rounds[0] : roundsNamed(g.rounds);
    const b = g.because;
    const why = b.started
      ? (one ? "it has started" : "they have started")
      : "own" in b
        ? (one ? "it has its own tees" : "they have their own tees")
        : `${one ? "it is" : "they are"} played at ${b.course}`;
    return `${who} ${one ? "keeps" : "keep"} ${g.set}, because ${why}.`;
  });
}

/** "Round 2", or "Rounds 2 and 4" where there is more than one. */
const roundOrRounds = (labels: readonly string[]): string => (labels.length === 1 ? labels[0] : roundsNamed(labels));

/**
 * THE ANSWER WHERE THE TOURNAMENT KEEPS NO SET (the Golf Product Lead, 23 Dec, "Keeps no set", 3). Rules of Handicapping 6.1: a
 * Course Handicap comes from the tees of the round played, so a tournament with rounds at a course that has no tees holds no
 * "tournament's tees"; the set chosen goes on the rounds played at its own course, and the tournament's mark is never cleared.
 *   "Saved: Blue for Round 2 at zz Second Links. Round 1 stays on the Handicap Index, because its course has no tees."
 * `taking` are the rounds there that take it (never empty: where none can, `nothingToPutOn` refuses instead), `onTheIndex` the
 * rounds at a course with no tees, and `kept` the rounds there that keep their own (on tees of their own, or started).
 */
export function teesPutOnRounds(set: string, course: string, taking: readonly string[], onTheIndex: readonly string[], kept: readonly KeptRound[]): string {
  const head = `Saved: ${set} for ${roundOrRounds(taking)} at ${course}.`;
  const index =
    onTheIndex.length === 0
      ? []
      : [`${roundOrRounds(onTheIndex)} ${onTheIndex.length === 1 ? "stays" : "stay"} on the Handicap Index, because ${onTheIndex.length === 1 ? "its" : "their"} course has no tees.`];
  return [head, ...index, ...keepsLines(kept)].join(" ");
}

/**
 * NOTHING SAVED where the tournament keeps no set and no round at the set's course can take it: none names that course, or every one
 * there has started or has tees of its own (the Golf Product Lead, 23 Dec, "Keeps no set", 3). "Saved" would be untrue: the
 * tournament has no place to hold the set without losing the mark, and a round added there later is asked for its tees by publishing.
 */
export const nothingToPutOn = (course: string, set: string): string =>
  `No round is played at ${course} yet, so there is nothing to put on ${set}. Name the course on a round first, on Rounds & formats.`;

/**
 * THE ANSWER TO THE TOURNAMENT'S TEES PRESS where a round keeps its own: "Saved: Yellow from Round 2." and a line for the rounds
 * that keep theirs. `set` is the new set's name, null where the choice was cleared; `from` the first round that takes it. Null
 * where every round there is keeps its own: then the new set changes nothing played today, and the words say what it is for,
 * "Saved: Blue, for any round added later." (never "Saved: Blue." alone, which reads as Round 1 now on Blue; 22 Dec, 4a).
 */
export function teesSavedFrom(set: string | null, from: string | null, kept: readonly KeptRound[]): string {
  const what = set ?? "no tees chosen";
  const head = from ? `Saved: ${what} from ${from}.` : `Saved: ${what}, for any round added later.`;
  return [head, ...keepsLines(kept)].join(" ");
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
