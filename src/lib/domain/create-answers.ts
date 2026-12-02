import { whereOf, type Where } from "./event-where";
import { formatDay, formatDayRange } from "./locale";
import { isPlayKind, playKindsFor, type PlayKind, type PlayKindOption } from "./play-kind";
import { cleanIsoDate } from "./round-dates";
import type { GolfRegister } from "./golf-terms";
import {
  countQuestion,
  defaultAnswers,
  draftFromAnswers,
  reconcile,
  suggestedName,
  type Running,
  type SetupAnswers,
} from "./setup-questions";

/**
 * THE CREATE'S THREE QUESTIONS, as data (R5; the UX Writer's wording, panel answers UX §3):
 *
 *   1. What are you running?   the kind words for the club's country (`playKindsFor`, never a list of this file's)
 *   2. When is it?             the first day; "More than one day" opens the count
 *   3. Where is it played?     one course (the home course, already chosen), with "More" for the other answers
 *
 * Pure. It decides nothing that is stored a second way: the answers become the `SetupAnswers` the questionnaire's
 * writer already takes (`createEventFromAnswers`), and what Create then SAYS it set ("Set for you: …") is printed
 * from the same draft and the same event defaults that writer uses, so the line and the rows cannot disagree.
 */

export interface CreateAnswers {
  kind: PlayKind;
  /** The first day, as the CLUB counts days (`clubToday`). */
  firstDay: string;
  /** Days (or a league's weeks). 1 is one day. */
  days: number;
  where: Where;
  name: string;
}

/** The home course the club plays at, or null: a society, an outing and a new club have none. */
export interface HomeCourse {
  id: string;
  name: string;
}

/**
 * WHERE ANSWERS A CREATE CAN STORE TODAY: the one course. The writer links the club's home course to every new event,
 * so "decide later" (which must NOT link it), "two or more courses" and "the players arrange their own" are offered
 * only once the writer stores them (R5's last commit, after R4b-2 lands): the screen never offers an answer the
 * create would drop. `create-answers.test.ts` pins this list.
 */
export const WHERE_STORED_AT_CREATE: readonly Where[] = ["one"];

/** What each Where answer is called on the screen. "Decide later" is Create's word alone (`event-where.ts`). */
export const WHERE_WORDS: Readonly<Record<Where, string>> = {
  one: "One course",
  several: "Two or more courses",
  open: "The players arrange their own",
  unset: "Decide later",
};

/** The kinds a club is offered, in its country's words. A casual round is not one (it has its own door). */
export function createKinds(register: GolfRegister): PlayKindOption[] {
  return playKindsFor(register);
}

/** A league is weekly; everything else is a day, or days. */
export function runningFor(kind: PlayKind, days: number): Running {
  if (kind === "league") return "league";
  return days > 1 ? "days" : "day";
}

/**
 * The bounds of the "how many" box for a kind: days or a league's weeks. They are `countQuestion`'s, the questionnaire's
 * one list of bounds, and not a copy of them (a league's lowest is 2: a one-week league is not one).
 */
export function daysQuestion(kind: PlayKind): { label: string; unit: "days" | "weeks"; min: number; max: number; fallback: number } {
  const league = kind === "league";
  const q = countQuestion(league ? "league" : "days")!;
  return { ...q, unit: league ? "weeks" : "days" };
}

/** The button's word: "Create tournament", "Create charity day". The kind's own label, lower case. */
export function createButtonWord(kind: PlayKind, register: GolfRegister): string {
  const label = playKindsFor(register, kind).find((o) => o.key === kind)?.label ?? "tournament";
  return `Create ${label.toLowerCase()}`;
}

/** The kind's label in the club's own word, as it reads in a sentence. */
export function kindLabel(kind: PlayKind, register: GolfRegister): string {
  return playKindsFor(register, kind).find((o) => o.key === kind)?.label ?? "Tournament";
}

/**
 * THE NAME THE BOX STARTS WITH, so the first look is never blank: the questionnaire's own suggestion for the two
 * kinds it knows ("Saturday Stableford", "Medal League"), and the kind's word for the rest ("Charity day"). The
 * organizer changes it. Not a rule anything reads again.
 */
export function startingName(a: Pick<CreateAnswers, "kind" | "days">, register: GolfRegister, scoring: SetupAnswers["scoring"]): string {
  if (a.kind === "tournament" || a.kind === "league") {
    return suggestedName({ running: runningFor(a.kind, a.days), scoring, sides: "own", count: a.days });
  }
  return kindLabel(a.kind, register);
}

/**
 * THE QUESTIONNAIRE'S ANSWERS the three questions stand for. Everything the three do not ask is the questionnaire's
 * usual choice (`defaultAnswers`): that is "set for you", and it is said on the screen, not hidden.
 */
export function setupAnswersFor(a: CreateAnswers, register: GolfRegister, clubToday: string): SetupAnswers {
  const base = defaultAnswers(register, clubToday);
  const running = runningFor(a.kind, a.days);
  return reconcile({ ...base, running, firstDay: a.firstDay, count: a.days, name: a.name }, register);
}

/**
 * WHAT THE CREATE WRITES FOR EACH WHERE ANSWER, as the facts `whereOf` reads back. Create writes the answers in one
 * direction and `whereOf` is the only reader: this is the forward map, and `create-answers.test.ts` holds
 * `whereOf(whereFacts(w, home)) === w` for every answer, so a stored fact and an answer cannot drift apart. It never
 * looks at `courseMode` itself: "open" is a value it writes, and `whereOf` is the one that reads it.
 */
export function whereFacts(where: Where, home: HomeCourse | null, venues = 2): {
  event: { courseMode: string; courseId: string | null; course: string };
  venueCount: number;
} {
  switch (where) {
    case "one":
      return { event: { courseMode: "fixed", courseId: home?.id ?? null, course: home?.name ?? "" }, venueCount: home ? 1 : 0 };
    case "several":
      return { event: { courseMode: "fixed", courseId: home?.id ?? null, course: home?.name ?? "" }, venueCount: Math.max(2, venues) };
    case "open":
      return { event: { courseMode: "open", courseId: null, course: "" }, venueCount: 0 };
    case "unset":
      return { event: { courseMode: "fixed", courseId: null, course: "" }, venueCount: 0 };
  }
}

/**
 * WHAT "ONE COURSE" SHOWS when the club has none to pre-fill: "Default · to be confirmed", with zero presses to
 * continue (Q6). With a home course it is that course's name.
 */
export function oneCourseFace(home: HomeCourse | null): string {
  return home ? home.name : "Default · to be confirmed";
}

/**
 * THE BOUNDARY FOR THE THREE QUESTIONS' PAYLOAD (R5, last commit). A `"use server"` export is a public endpoint and
 * its argument is whatever the caller sent, so each part is checked against the list the screen offers: the kind
 * against the kinds this app has ever stored, the first day as an ISO calendar day, the Where against the answers the
 * writer STORES (`WHERE_STORED_AT_CREATE`: R5b widens that one list as the writer learns each answer), and the day
 * count inside `countQuestion`'s bounds. A refusal is words, never a coerced plausible value. Null is "accepted".
 *
 * Days are 1..max for a day-kind (1 is the unticked "More than one day") and `min..max` for a league (its weeks).
 */
export function createAnswersRefusal(input: { kind?: unknown; firstDay?: unknown; days?: unknown; where?: unknown }): string | null {
  const o = input && typeof input === "object" ? input : {};
  if (typeof o.kind !== "string" || !isPlayKind(o.kind)) return "Say what you are running first.";
  if (typeof o.firstDay !== "string" || cleanIsoDate(o.firstDay) === "" || cleanIsoDate(o.firstDay) !== o.firstDay) {
    return "Choose the first day.";
  }
  const q = daysQuestion(o.kind);
  const min = o.kind === "league" ? q.min : 1;
  if (typeof o.days !== "number" || !Number.isInteger(o.days) || o.days < min || o.days > q.max) {
    return `${q.label} Between ${min} and ${q.max}.`;
  }
  if (typeof o.where !== "string" || !(WHERE_STORED_AT_CREATE as readonly string[]).includes(o.where)) {
    return "Say where it is played.";
  }
  return null;
}

/**
 * "SET FOR YOU: …" — the lines Create prints under the three questions, each read from what the create path writes:
 * the draft's rounds and their days (`draftFromAnswers`, the same draft `createEventFromAnswers` stores), the bracket
 * `newEventDefaults` gives a new event, and the Where read back through `whereOf`. Until R5's last commit the
 * round-scoring line is OMITTED, not invented: it is read from `scoringForNewRound`, which R4b-2 adds.
 */
export function setForYou(
  a: CreateAnswers,
  register: GolfRegister,
  clubToday: string,
  home: HomeCourse | null,
  locale: string,
): string[] {
  const draft = draftFromAnswers(setupAnswersFor(a, register, clubToday));
  const lines: string[] = [];
  const n = draft.rounds.length;
  const first = draft.rounds[0];
  if (first) {
    const days = draft.rounds.map((r) => r.playedOn).filter(Boolean);
    const when =
      days.length === 0
        ? "no fixed day"
        : days.length === 1
          ? formatDay(days[0], locale)
          : formatDayRange(days[0], days[days.length - 1], locale);
    lines.push(`${n === 1 ? "One round" : `${n} rounds`}, ${first.format}, ${first.holes} holes · ${when}`);
  }
  const facts = whereFacts(a.where, home);
  const read = whereOf(facts.event, facts.venueCount);
  lines.push(
    read === "one" ? `At ${home?.name ?? "the course"}` : read === "unset" ? "Course to be confirmed" : WHERE_WORDS[read],
  );
  lines.push("A draft: nothing is published and nobody is invited");
  return lines;
}
