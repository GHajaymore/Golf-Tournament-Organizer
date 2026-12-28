import type { Where } from "./event-where";
import { formatDay, formatDayRange } from "./locale";
import { isPlayKind, playKindsFor, type PlayKind } from "./play-kind";
import { addDays, cleanIsoDate, proposedRoundDays } from "./round-dates";
import type { GolfRegister } from "./golf-terms";
import { shapeToOpenOn } from "./start-from";
import { isKnockoutRound } from "../stage-types";
import { TOURNAMENT_TEMPLATES, type TournamentTemplate } from "../tournament-templates";
import { standardTeesFor, standingChoices, standingTeeRefusal, teesAnswer, type CourseStanding, type StandardTee, type StandardTees } from "./standard-tees";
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
 * THE CREATE'S ANSWERS, as data (R5; the UX Writer's wording, panel answers UX §3; RD-06, 14 Dec 2026):
 *
 *   What   one round, more than one, a knockout or a league (`create-rows.ts` words them)
 *   When   the first day; "More than one day" opens the count
 *   Where  one course (the home course, already chosen), with the other answers on Change
 *   Tees   the club's standing set, or the question
 *
 * Pure. It decides nothing that is stored a second way: the answers become the `SetupAnswers` the questionnaire's
 * writer already takes (`createEventFromAnswers`), and the rows the create draws (`create-rows.ts`) are read from the same
 * draft and the same event defaults that writer uses, so a row and the stored event cannot disagree.
 *
 * THE DRAFT IS `createDraft` (RD-05): the questionnaire's draft, with the tees and the closing date for entries.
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
  /**
   * "Something else? Start from a template": a starting point's own key (`startFromGroups`), in place of the four answers. It decides the
   * rounds and the settings; the day, the course and the tees stay the card's. `days` is how many days its rounds are played over.
   */
  template?: string;
  /**
   * The set the men's (or open) field plays from, one of the home course's. Left out: the club's standing set, else the
   * only one there is. Nothing is sent or stored for the women's tees: they are the card's.
   */
  teeId?: string;
  /** "Use these for every new event at <course>": keep `teeId` as the course's standing set too. Never assumed. */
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

/** The starting point an answer names, or null: none was chosen, or it is not one this app offers. */
export function startingPoint(key: unknown): TournamentTemplate | null {
  return TOURNAMENT_TEMPLATES.find((t) => t.key === key) ?? null;
}

/** The days a starting point opens on: one for one round, and a team cup's usual two (`countQuestion`) for one of several. */
export function startingDays(t: TournamentTemplate): number {
  return t.rounds.length > 1 ? countQuestion("cup")!.fallback : 1;
}

/** The kind's label in the club's own word, as it reads in a sentence. */
export function kindLabel(kind: PlayKind, register: GolfRegister): string {
  return playKindsFor(register, kind).find((o) => o.key === kind)?.label ?? "Tournament";
}

/**
 * THE NAME THE BOX STARTS WITH, so the first look is never blank: the questionnaire's own suggestion for the two
 * kinds it knows ("Saturday Stableford", "Stroke Play League"), and the kind's word for the rest ("Charity day"). The
 * organizer changes it. Not a rule anything reads again.
 */
export function startingName(a: Pick<CreateAnswers, "kind" | "days" | "shape" | "firstDay" | "template">, register: GolfRegister, scoring: SetupAnswers["scoring"]): string {
  const from = startingPoint(a.template);
  // The golf it plays ("Foursomes"), without the words after the dash that tell two of them apart in a list.
  if (from) {
    if (from.rounds.some((r) => r.type === "Team Session")) return suggestedName({ running: "cup", scoring, sides: "own", count: a.days, firstDay: a.firstDay }, register);
    return from.blank ? kindLabel(a.kind, register) : from.name.split(" — ")[0];
  }
  if (a.kind === "tournament" || a.kind === "league") {
    return suggestedName({ running: runningFor(a.kind, a.days, a.shape), scoring, sides: "own", count: a.days, firstDay: a.firstDay }, register);
  }
  return kindLabel(a.kind, register);
}

/**
 * THE QUESTIONNAIRE'S ANSWERS the three questions stand for. Everything the three do not ask is the questionnaire's
 * usual choice (`defaultAnswers`): that is "set for you", and it is said on the screen, not hidden.
 *
 * The format is the country's own first choice (stroke play in the US, Stableford elsewhere: the Golf Product Lead,
 * 14 Dec 2026). The tees go with the course: `fixCard` is the questionnaire's word for "nobody has ticked this card", so the
 * writer links the course and the set and marks nothing as checked.
 */
export function setupAnswersFor(a: CreateAnswers, register: GolfRegister, clubToday: string, home: CreateCourse | null = null): SetupAnswers {
  const base = defaultAnswers(register, clubToday);
  const running = runningFor(a.kind, a.days, a.shape);
  const tees = teesForCreate(a, home);
  const course = home && tees?.state === "set" ? { courseId: home.id, teeId: tees.tee.id, cardChecked: false, fixCard: true } : {};
  return reconcile({ ...base, running, firstDay: a.firstDay, count: a.days, name: a.name, ...course }, register);
}

/**
 * Where the tees on the create came from: the club's standing answer, the only set there is to play, this event alone, or
 * this event and from now on.
 */
export type TeesSource = "standard" | "only" | "event" | "keep";

export type CreateTees =
  | { state: "set"; tee: StandardTee; women: StandardTee | null; source: TeesSource }
  /** Nobody has said, or what was said no longer holds. `said` is the question or the reason, in words. */
  | { state: "ask"; said: string; women: StandardTee | null };

/**
 * THE TEES A CREATE STORES (the Golf Pro's ruling GP-2; the Golf Product Lead, 14 Dec 2026): the set sent, else the club's
 * standing set for the course, else the only usable set where nobody has said and there is nothing to choose between, else
 * "ask". Never the first of several. The event keeps its own copy (`Event.defaultTeeId`): a later change to the standing
 * set moves no event. Null where there is no one course to have tees: no home course, or another
 * answer to "Where is it played?".
 */
export function teesForCreate(a: Pick<CreateAnswers, "where" | "teeId" | "keepTees">, home: CreateCourse | null): CreateTees | null {
  if (a.where !== "one" || !home) return null;
  const { standard } = home;
  const { women } = standard;
  if (!a.teeId) {
    if (standard.state === "set") return { state: "set", tee: standard.tee, women, source: "standard" };
    const choices = standingChoices({ id: home.id, tees: home.sets });
    // A standing set that stopped being usable is asked about again, even with one left: the club said something else.
    if (standard.why === "not-said" && choices.length === 1) return { state: "set", tee: choices[0], women, source: "only" };
    return { state: "ask", said: choices.length ? standard.said : "Add this course's tees, with their rating, on Courses", women };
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
  everyEvent: (course: string) => `Use these for every new event at ${course}`,
  justThisEvent: "Just this event",
  makeStandard: "Make this our standard for this course",
} as const;

/**
 * THE TEES LINE: who plays what, and where that came from. "White for men, Red for women" over "Your standard for this
 * course". `policy` is the draft's own, so one set for the whole field is never described as two.
 */
export function teesLine(tees: CreateTees, policy: string, course: string): { answer: string; source: string } {
  if (tees.state === "ask") return { answer: "Not chosen yet", source: tees.said };
  const { tee, women } = tees;
  const from: Record<TeesSource, string> = {
    standard: women ? "Your standard for this course" : "This card has no women's rating",
    only: "The only men's or open tees on this card",
    event: TEES_WORDS.justThisEvent,
    keep: `Every new event at ${course}`,
  };
  return { answer: teesAnswer(policy, tee, women), source: policy === "one" ? "One set for the whole field" : from[tees.source] };
}

/**
 * WHEN ENTRIES CLOSE: the day before the first day, so the draw is made from a settled field; the first day itself when
 * that day is before `earliest`: the club's own today, or the later day its entries open. All are the CLUB's days
 * (`clubToday`), so a club a day ahead of the server closes on its own.
 */
export function closingDayFor(firstDay: string, earliest: string): string {
  const before = addDays(firstDay, -1);
  return before < earliest ? firstDay : before;
}

/**
 * WHEN ENTRIES CLOSE FOR AN EVENT MADE WITHOUT A DAY (Q5): the old create asks no day, so the closing day is kept by the Save
 * that gives the event its FIRST one, by the same rule as the new create. "" leaves it alone: the event had a day already, the
 * organizer set a closing day or opened entries themselves, it is launched, its day has gone by at the club, or its entries
 * open after it. Entries NEVER close before they open (`regOpens`, "" for none): `saveEntryTerms` refuses exactly that.
 */
export function closingDayWithFirstDay(
  event: { startOn: string; regOpens: string; regDeadline: string; registrationOpen: boolean; launched: boolean },
  firstDay: string,
  clubToday: string,
): string {
  if (event.startOn || event.regDeadline || event.registrationOpen || event.launched) return "";
  const earliest = event.regOpens > clubToday ? event.regOpens : clubToday;
  return !firstDay || firstDay < earliest ? "" : closingDayFor(firstDay, earliest);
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
 * THE DRAFT OF A STARTING POINT: its own rounds and settings, filed as the old form files it (`shapeToOpenOn`), on the day chosen. Several
 * rounds are laid over the days by the rule every new event's are (`proposedRoundDays`); a bracket has none, as `draftFromAnswers` has it.
 */
function draftOfTemplate(t: TournamentTemplate, a: CreateAnswers, draft: SetupDraft): SetupDraft {
  const days = proposedRoundDays(a.firstDay, addDays(a.firstDay, a.days - 1), t.rounds.length, false);
  const rounds = t.rounds.map((r, i) => ({ ...r, playedOn: isKnockoutRound(r.type) ? "" : (days[i] ?? "") }));
  return {
    ...draft,
    shape: shapeToOpenOn(t.key) as SetupDraft["shape"],
    templateKey: t.key,
    settings: t.settings,
    rounds,
    startOn: a.firstDay,
    endOn: rounds[rounds.length - 1]?.playedOn || a.firstDay,
  };
}

/** THE ONE DRAFT. The screen's four rows read it (`create-rows.ts`) and the writer stores it. */
export function createDraft(a: CreateAnswers, register: GolfRegister, clubToday: string, home: CreateCourse | null): CreateDraft {
  const answers = setupAnswersFor(a, register, clubToday, home);
  const tees = teesForCreate(a, home);
  const setup = draftFromAnswers(answers);
  const from = startingPoint(a.template);
  return {
    answers,
    setup: from ? draftOfTemplate(from, a, setup) : setup,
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
  template?: unknown;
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
  // In place of the four answers, never beside one: a league or a knockout of ours is not also somebody's scramble.
  if (o.template !== undefined && (!startingPoint(o.template) || o.kind === "league" || o.shape !== undefined)) return "Choose one of the starting points.";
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

/** What the app does with a knockout's draw unless somebody chooses: the arrangement locks when the event is published. */
export const KNOCKOUT_DRAW_LINE = "The draw: by handicap, lowest first, unless you choose another way on Bracket before you publish";

/** A format as it reads in a sentence. Stableford and Four-Ball are names; the two ways of playing are not. */
export function formatWords(format: string): string {
  return format === "Stroke Play" || format === "Match Play" ? format.toLowerCase() : format;
}

/** WHEN, as the draft holds it: the one day, the first to the last, or "from" the first day of a knockout. */
export function whenOf(draft: Pick<SetupDraft, "rounds" | "shape" | "startOn">, locale: string): string {
  const days = draft.rounds.map((r) => r.playedOn).filter(Boolean);
  const knockout = draft.shape === "knockout";
  return days.length === 0
    ? `${knockout ? "from " : ""}${formatDay(draft.startOn, locale)}`
    : days.length === 1
      ? formatDay(days[0], locale)
      : formatDayRange(days[0], days[days.length - 1], locale);
}
