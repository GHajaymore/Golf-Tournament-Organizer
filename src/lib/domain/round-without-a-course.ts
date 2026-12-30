import { HAS_NO_CARD } from "./round-card-status";

/**
 * A ROUND NOBODY HAS CHOSEN A COURSE FOR, in words (the Golf Product Lead's ruling, 19 Dec 2026).
 *
 * `round` is the round as its own tournament names it: "Round 2", "Week 3". Two people read these. Whoever runs the tournament is
 * told what to do about it; a player cannot do it, so he is told who can, and to keep his scores.
 */
export type CourselessReader = "staff" | "assistant" | "player";

/** Who a refused score is explained to. An assistant is staff, and has no course library. */
export const scoreReader = (role: string): CourselessReader => (role === "player" ? "player" : role === "assistant" ? "assistant" : "staff");

/** Said where a first score is refused. Nothing has been scored, so the course can simply be chosen. */
export function scoresNeedACourse(round: string, reader: CourselessReader): string {
  return reader === "player"
    ? `Scores can't go in yet, because no course has been chosen for ${round}. Ask the organizer to choose it. Write your scores down until then.`
    : `${round} has no course yet, so scores can't go in. Choose its course on Rounds & formats first.`;
}

/**
 * Said where the first card of strokes is refused because the round's course has no card its format can be scored on (the Golf Product
 * Lead, 24 Dec 2026, thirteenth sheet, 3a). `course`: "" where the tournament's own course has no name.
 */
export function scoresNeedACard(round: string, course: string, reader: CourselessReader): string {
  const lacks = `${course || "the tournament's own course"} ${HAS_NO_CARD}`;
  if (reader === "player") return `Scores can't go in yet, because ${lacks} for ${round}. Ask the organizer to add it. Write your scores down until then.`;
  return `${round} can't take scores yet: ${lacks}. ${reader === "assistant" ? "Ask an Organizer to add its card in Event details → Courses first." : "Add the card in the course library on Event details first."}`;
}

/** Where the sentence a round is added with ends, and what it cannot do yet begins. */
const ADDED = " added. ";

/** "Round 2"; "Rounds 2, 3 and 4" where they are numbered alike; their names in a list where they are not. */
export function roundsNamed(rounds: readonly string[]): string {
  const listed = (names: readonly string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
  const parts = rounds.map((r) => /^(\S+) (\d+)$/.exec(r));
  const word = parts[0]?.[1];
  const alike = rounds.length > 1 && !!word && parts.every((p) => p?.[1] === word);
  return alike ? `${word}s ${listed(parts.map((p) => p?.[2] ?? ""))}` : listed(rounds);
}

/**
 * Said at once where a round is ADDED to a published tournament and its course has no card its format can be scored on (24o-6,
 * 27 Dec 2026): it was added in silence, and the first anybody heard was a score refused on the tee. Never a refusal: the round is
 * added. `rounds` are the ones the press made that cannot be scored, all at the one `course` ("" where the tournament's own course
 * has no name); null where there is none. Nobody but staff adds a round, so a player is not written for.
 */
export function roundAddedNeedsACard(rounds: readonly string[], course: string, reader: CourselessReader): string | null {
  if (rounds.length === 0) return null;
  const one = rounds.length === 1;
  const lacks = `${course || "the tournament's own course"} ${HAS_NO_CARD}`;
  const add = reader === "assistant" ? "Ask an Organizer to add its card in Event details → Courses" : "Add the card in the course library on Event details";
  return `${roundsNamed(rounds)} ${one ? "is" : "are"}${ADDED}${one ? "It" : "They"} can't take scores yet: ${lacks}. ${add}, or choose another course for ${one ? "the round" : "each of them"}.`;
}

/** The same, for a screen that has just said the round is added in words of its own: from "It can't take scores yet" on. */
export const afterItIsAdded = (said: string): string => said.slice(said.indexOf(ADDED) + ADDED.length);

/**
 * And said on Rounds & formats for as long as it is so, once the tournament is published (24o-6): before that the notice there is
 * launch's own refusal. Null where every round to play can be scored.
 */
export function cantTakeScoresYet(rounds: readonly string[]): string | null {
  if (rounds.length === 0) return null;
  return rounds.length === 1
    ? `${rounds[0]} ${HAS_NO_CARD}, so it can't take scores yet.`
    : `${roundsNamed(rounds)} ${HAS_NO_CARD.replace(/^has /, "have ")}, so they can't take scores yet.`;
}

/** The link beside it, which opens that round. */
export const chooseItsCourse = (round: string) => `Choose ${round}'s course`;

/** Said where the tournament has its course and tees now, and the round was scored before it had both. */
export function scoredBeforeItsCourse(round: string, gross: boolean): string {
  return `${round} was scored before its course and tees were known${gross ? "" : ", so its handicap strokes may be wrong"}. Choose the course it was played on.`;
}

/** Said of a round that has been scored without one. A gross round has no handicap strokes to be wrong. */
export function scoredWithNoCourse(round: string, gross: boolean): string {
  return `${round} was scored with no course chosen${gross ? "" : ", so its handicap strokes may be wrong"}. Choose the course it was played on.`;
}

/**
 * MAY THE COURSE OF A SCORED ROUND STILL BE CHOSEN? The one answer, for every state such a round can be in (19 Dec 2026).
 *
 * A round scored with no course comes to READ one without anybody choosing it: the tournament is given its course, or another round
 * is, and the app writes that course on it. On the round's own row the two look the same, so it is never judged by the course there.
 * Two things are read instead, both written down when they happened.
 *
 *   THE RECORD. The press writes a line when it names the round's course, and the round is then FINISHED, whatever its strokes: a
 *   round whose knockout had started keeps strokes worked from no par, and would otherwise be offered for ever. A round scored with
 *   no course has a line written when the tournament's courses change under it, and that keeps it OFFERED. The newer of the two
 *   stands, and only one written since the round's first card.
 *   THE FIGURES. With no line, a figure worked from no par, where the course has rated tees today, says the round was scored before
 *   both were known. ONE is enough: a late player priced at the course does not make the others right.
 *
 * So no round is offered for ever, since one press finishes it, and none is lost while it has not been chosen.
 */
export type CourseStanding =
  /** No score in it. Its course is chosen in the ordinary way. */
  | "unscored"
  /** The tournament has a card of its own, and the round was scored on it. */
  | "own-card"
  /** Any course of the club may be chosen for it. */
  | "offered"
  /** Its course was chosen, by the press that puts a round right. */
  | "finished"
  /** Its strokes were worked out at a course. Changed by clearing its scores. */
  | "priced";

export interface CourseStandingFacts {
  /** What the round is scored on now, as `courseAnswer` has it. */
  at: "none" | "not-chosen" | "course" | "typed-card";
  scored: boolean;
  /** The newer line on the record since the round's first card: its course was chosen, or it was scored with none. */
  record: "chosen" | "without" | null;
  /** The par each player's figure was worked from: 0 is no par, null a figure from before it was kept. A committee's own is left out. */
  pars: readonly (number | null)[];
  /** The course it is scored on has a set of tees with its ratings. */
  rated: boolean;
}

export function courseStanding({ at, scored, record, pars, rated }: CourseStandingFacts): CourseStanding {
  if (!scored) return "unscored";
  // Scored with none, and the card typed afterwards: it was typed for the tournament, and says nothing about where this round was played.
  if (at === "typed-card") return record === "without" ? "offered" : "own-card";
  if (at !== "course") return "offered";
  if (record !== null) return record === "chosen" ? "finished" : "offered";
  return rated && pars.includes(0) ? "offered" : "priced";
}
