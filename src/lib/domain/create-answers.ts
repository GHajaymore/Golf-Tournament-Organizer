import { whereOf, type Where } from "./event-where";
import { formatDay, formatDayRange } from "./locale";
import { SCORE_KEEPING, scoringForNewRound } from "./round-scoring";
import { isPlayKind, playKindsFor, type PlayKind, type PlayKindOption } from "./play-kind";
import { addDays, cleanIsoDate } from "./round-dates";
import type { GolfRegister } from "./golf-terms";
import { LEADERBOARD_VISIBILITY_LABEL } from "../tournament-settings";
import { standardStartFor } from "../tournament-templates";
import { isRatedSet, standardTeesFor, standingTeeRefusal, type CourseStanding, type StandardTee, type StandardTees } from "./standard-tees";
import {
  countQuestion,
  defaultAnswers,
  draftFromAnswers,
  reconcile,
  suggestedName,
  type Running,
  type SetupAnswers,
  type SetupDraft,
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
 *
 * THE DRAFT IS `createDraft` (RD-05): the questionnaire's draft with the four things the three questions settle and it
 * does not: the standard start for the shape, the tees, the closing date for entries and who may see the board.
 */

export interface CreateAnswers {
  kind: PlayKind;
  /** The first day, as the CLUB counts days (`clubToday`). */
  firstDay: string;
  /** Days (or a league's weeks). 1 is one day. */
  days: number;
  where: Where;
  name: string;
  /** The courses chosen for "two or more courses": ids of the club's own. Empty for every other answer. */
  courseIds?: string[];
  /** A knockout: one bracket, whatever the kind is called. Left out, the kind and the days say what is played. */
  shape?: "knockout";
  /** The set the men's (or open) field plays from, one of the home course's. Left out: the club's standing set, if any. */
  teeId?: string;
  /** "Use these for every event at <course>": keep `teeId` as the course's standing set too. Never assumed. */
  keepTees?: boolean;
}

/** The home course the club plays at, or null: a society, an outing and a new club have none. */
export interface HomeCourse {
  id: string;
  name: string;
}

/** A course as the create knows it: its card's sets, and the club's standing answer (with the ladies' set the card gives). */
export interface CreateCourse extends HomeCourse {
  sets: StandardTee[];
  standard: StandardTees;
}

/** A course's rows as the create carries them. The rule is `standard-tees.ts`; nothing about tees is decided here. */
export function createCourse(course: CourseStanding & { name: string }): CreateCourse {
  return { id: course.id, name: course.name, sets: [...course.tees], standard: standardTeesFor(course) };
}

/**
 * THE WHERE ANSWERS A CREATE STORES: the one course (the club's home course, which the writer links), two or more
 * courses (the ones chosen), the players arrange their own (`courseMode: "open"`), and decide later (no course linked).
 * The ONE list: the screen offers it, the boundary (`createAnswersRefusal`) accepts it and the writer stores it, so an
 * answer is never offered that the create would drop (`one-door-creates-an-event.audit.test.ts`).
 */
export const WHERE_STORED_AT_CREATE: readonly Where[] = ["one", "several", "open", "unset"];

/** The most courses "two or more" takes at create. */
export const CREATE_MAX_COURSES = 10;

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

/** A league is weekly, a knockout is a bracket; everything else is a day, or days. */
export function runningFor(kind: PlayKind, days: number, shape?: CreateAnswers["shape"]): Running {
  if (kind === "league") return "league";
  if (shape === "knockout") return "knockout";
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
export function startingName(a: Pick<CreateAnswers, "kind" | "days" | "shape">, register: GolfRegister, scoring: SetupAnswers["scoring"]): string {
  if (a.kind === "tournament" || a.kind === "league") {
    return suggestedName({ running: runningFor(a.kind, a.days, a.shape), scoring, sides: "own", count: a.days });
  }
  return kindLabel(a.kind, register);
}

/**
 * THE QUESTIONNAIRE'S ANSWERS the three questions stand for. Everything the three do not ask is the questionnaire's
 * usual choice (`defaultAnswers`): that is "set for you", and it is said on the screen, not hidden.
 *
 * ONE ROUND IS THE STROKE PLAY MEDAL IN EVERY COUNTRY (RD-05, `standardStartFor`): the standard club event. Several
 * rounds and a league keep the questionnaire's own first choice for the country, because no one format is the usual
 * season. The tees go with the course: `fixCard` is the questionnaire's word for "nobody has ticked this card", so the
 * writer links the course and the set and marks nothing as checked.
 */
export function setupAnswersFor(a: CreateAnswers, register: GolfRegister, clubToday: string, home: CreateCourse | null = null): SetupAnswers {
  const base = defaultAnswers(register, clubToday);
  const running = runningFor(a.kind, a.days, a.shape);
  const scoring = running === "day" && standardStartFor("single")?.rounds[0].format === "Stroke Play" ? "stroke" : base.scoring;
  const tees = teesForCreate(a, home);
  const course = home && tees?.state === "set" ? { courseId: home.id, teeId: tees.tee.id, cardChecked: false, fixCard: true } : {};
  return reconcile({ ...base, running, scoring, firstDay: a.firstDay, count: a.days, name: a.name, ...course }, register);
}

/** Where the tees on the create came from: the club's standing answer, this event alone, or this event and from now on. */
export type TeesSource = "standard" | "event" | "keep";

export type CreateTees =
  | { state: "set"; tee: StandardTee; women: StandardTee | null; source: TeesSource }
  /** Nobody has said, or what was said no longer holds. `said` is the question or the reason, in words. */
  | { state: "ask"; said: string; women: StandardTee | null };

/**
 * THE TEES A CREATE STORES (the Golf Pro's ruling GP-2): the set sent, else the club's standing set for the course, else
 * "ask". Never the first set on the card. Null where there is no one course to have tees: no home course, or another
 * answer to "Where is it played?".
 */
export function teesForCreate(a: Pick<CreateAnswers, "where" | "teeId" | "keepTees">, home: CreateCourse | null): CreateTees | null {
  if (a.where !== "one" || !home) return null;
  const { standard } = home;
  const { women } = standard;
  if (!a.teeId) {
    return standard.state === "set" ? { state: "set", tee: standard.tee, women, source: "standard" } : { state: "ask", said: standard.said, women };
  }
  const refused = standingTeeRefusal({ id: home.id, tees: home.sets }, a.teeId);
  const tee = home.sets.find((t) => t.id === a.teeId);
  if (refused || !tee) return { state: "ask", said: refused ?? "", women };
  const same = standard.state === "set" && standard.tee.id === tee.id;
  return { state: "set", tee, women, source: same ? "standard" : a.keepTees ? "keep" : "event" };
}

/**
 * WHY THE TEES SENT ARE REFUSED, or null. `createAnswersRefusal` checks the payload's shape with no rows to look at; this
 * is the same boundary's second half, asked of the club's own home course: a set of another club's, another course's,
 * a women's set or one with no rating is refused in words, never dropped.
 */
export function createTeesRefusal(a: Pick<CreateAnswers, "where" | "teeId">, home: CreateCourse | null): string | null {
  if (!a.teeId) return null;
  if (a.where !== "one" || !home) return "Choose the course first. Tees belong to a course.";
  return standingTeeRefusal({ id: home.id, tees: home.sets }, a.teeId);
}

/** The create's words for the tees, for whoever draws them. The question and the women's line are `standard-tees.ts`'s. */
export const TEES_WORDS = {
  change: "Change",
  everyEvent: (course: string) => `Use these for every event at ${course}`,
  justThisEvent: "Just this event",
  makeStandard: "Make this our standard",
} as const;

/** "Tees: White for men · Red for women · your club's standard". Null where there are no tees to speak of. */
export function teesLine(tees: CreateTees | null, course: string): string | null {
  if (!tees) return null;
  if (tees.state === "ask") return "Tees: not chosen yet. Handicaps are worked from the tees played";
  const { tee, women } = tees;
  const who = women ? `${tee.name} for men · ${women.name} for women${isRatedSet(women) ? "" : " (not rated yet)"}` : `${tee.name} for men and women`;
  const source = { standard: "your club's standard", event: "just this event", keep: `every event at ${course}` }[tees.source];
  return `Tees: ${who} · ${source}`;
}

/**
 * WHEN ENTRIES CLOSE: the day before the first day, so the draw is made from a settled field; the first day itself when
 * that day has gone by. Both are the CLUB's days (`clubToday`), so a club a day ahead of the server closes on its own.
 */
export function closingDayFor(firstDay: string, clubToday: string): string {
  const before = addDays(firstDay, -1);
  return before < clubToday ? firstDay : before;
}

/** Everything a create stores that the three questions decide, ready for the one writer (`createTournament`). */
export interface CreateDraft {
  answers: SetupAnswers;
  setup: SetupDraft;
  /** `Event.regDeadline`: an ISO day. Entries are NOT opened by it. */
  regDeadline: string;
  tees: CreateTees | null;
  /** The set to keep as the course's standing one, once the event is made. Null: nothing is kept. */
  keep: { courseId: string; teeId: string } | null;
}

/**
 * THE ONE DRAFT. The screen prints "Set for you" from it and the writer stores it.
 *
 * `teePolicy` is "own" here whatever the start's bundle says: a championship's "one set for everybody" never asks for
 * the ladies' set (`teeIdFor`), so "Red for women" would be said and not played (the Golf Pro signs this).
 */
export function createDraft(a: CreateAnswers, register: GolfRegister, clubToday: string, home: CreateCourse | null): CreateDraft {
  const answers = setupAnswersFor(a, register, clubToday, home);
  const drafted = draftFromAnswers(answers);
  const tees = teesForCreate(a, home);
  return {
    answers,
    setup: { ...drafted, settings: { ...drafted.settings, teePolicy: "own" } },
    regDeadline: closingDayFor(a.firstDay, clubToday),
    tees,
    keep: home && tees?.state === "set" && tees.source === "keep" ? { courseId: home.id, teeId: tees.tee.id } : null,
  };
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
export function createAnswersRefusal(input: {
  kind?: unknown;
  firstDay?: unknown;
  days?: unknown;
  where?: unknown;
  courseIds?: unknown;
  shape?: unknown;
  teeId?: unknown;
  keepTees?: unknown;
}): string | null {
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
    return "Say where it is played, or choose Decide later.";
  }
  if (o.where === "several") {
    const ids = o.courseIds;
    const ok =
      Array.isArray(ids) &&
      ids.length >= 2 &&
      ids.length <= CREATE_MAX_COURSES &&
      ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 64) &&
      new Set(ids).size === ids.length;
    if (!ok) return "Choose two or more of the club's courses.";
  }
  if (o.shape !== undefined) {
    if (o.shape !== "knockout") return "Say how it is played first.";
    // One bracket, arranged over weeks: it has a first day and no count of days, and a league is not one.
    if (o.kind === "league" || o.days !== 1) return "A knockout has one first day. Its rounds are played by the days you set.";
  }
  if (o.teeId !== undefined && o.teeId !== "" && (typeof o.teeId !== "string" || o.teeId.length > 64)) return "Those tees could not be read.";
  if (o.teeId && o.where !== "one") return "Choose the course first. Tees belong to a course.";
  if (o.keepTees !== undefined && typeof o.keepTees !== "boolean") return "Say whether these tees are for every event.";
  if (o.keepTees === true && !o.teeId) return "Choose the tees first.";
  return null;
}

/**
 * "SET FOR YOU: …" — the lines Create prints under the three questions, each read from what the create path writes:
 * the draft's rounds and their days (`draftFromAnswers`, the same draft `createEventFromAnswers` stores), the Where read
 * back through `whereOf`, and who keeps the card from `scoringForNewRound`, R4b-2's one reader. The tees, the closing
 * date, the board and the standard start are read off the same draft (`createDraft`), each with where it came from.
 */
export function setForYou(
  a: CreateAnswers,
  register: GolfRegister,
  clubToday: string,
  home: CreateCourse | null,
  locale: string,
): string[] {
  const { setup: draft, regDeadline, tees } = createDraft(a, register, clubToday, home);
  const lines: string[] = [];
  const n = draft.rounds.length;
  const first = draft.rounds[0];
  if (first) {
    const days = draft.rounds.map((r) => r.playedOn).filter(Boolean);
    const knockout = draft.shape === "knockout";
    const when =
      days.length === 0
        ? `${knockout ? "from " : ""}${formatDay(draft.startOn, locale)}`
        : days.length === 1
          ? formatDay(days[0], locale)
          : formatDayRange(days[0], days[days.length - 1], locale);
    const start = standardStartFor(draft.shape) ? ` · the standard start for ${knockout ? "a knockout" : "one round"}` : "";
    lines.push(`${knockout ? "A knockout" : n === 1 ? "One round" : `${n} rounds`}, ${first.format}, ${first.holes} holes · ${when}${start}`);
    // What the app does until somebody chooses: the draw is stored only once there is a field to draw.
    if (knockout) lines.push("The draw: by handicap until you choose by lot on Bracket, where each round's play-by day is set");
  }
  const facts = whereFacts(a.where, home);
  const read = whereOf(facts.event, facts.venueCount);
  lines.push(
    read === "one" ? `At ${home?.name ?? "the course"}` : read === "unset" ? "Course to be confirmed" : WHERE_WORDS[read],
  );
  const played = teesLine(tees, home?.name ?? "");
  if (played) lines.push(played);
  lines.push(
    `Entries close ${formatDay(regDeadline, locale)}, ${regDeadline < a.firstDay ? "the day before" : "the day itself"} · they open when you open them`,
  );
  // Who keeps the card: the event's own answer for a new round (`scoringForNewRound`, R4b-2), said in its words.
  const keeping = scoringForNewRound({ scoreKeeping: null, shape: draft.shape }).scoreKeeping;
  lines.push(`Who keeps the card: ${SCORE_KEEPING.find((k) => k.key === keeping)?.label ?? keeping}`);
  lines.push(`Who sees the leaderboard: ${LEADERBOARD_VISIBILITY_LABEL[draft.settings.leaderboardVisibility]}`);
  lines.push("A draft: nothing is published and nobody is invited");
  return lines;
}
