import type { GolfRegister } from "./golf-terms";
import { whereOf } from "./event-where";
import { roundWindowRefusal, wipesOnClose } from "./close-terms";
import { formatDay, formatWeekday } from "./locale";
import { runsOverWeeks } from "./runs-over-weeks";
import { nextSaturday } from "./setup-questions";
import { startFromGroups, type StartFromGroup } from "./start-from";
import { standingChoices, womensLine, type StandardTee } from "./standard-tees";
import {
  KNOCKOUT_DRAW_LINE,
  WHERE_WORDS,
  createDraft,
  daysQuestion,
  formatWords,
  startingPoint,
  teesForCreate,
  teesLine,
  whenOf,
  whereFacts,
  type CreateAnswers,
  type CreateCourse,
  type CreateTees,
  type HomeCourse,
} from "./create-answers";

/**
 * THE CREATE'S FOUR ANSWERS, EACH WITH ITS SOURCE (RD-06; the UI/UX Lead's RD-01 spec, section 4, 14 Dec 2026):
 *
 *   What   One round of stroke play        · the standard one-day event
 *   When   Sat 19 Dec 2026                 · the next Saturday. Entries close Fri 18 Dec
 *   Where  Hollow Pines GC, North          · your home course
 *   Tees   White for men, Red for women    · your standard for this course
 *
 * The event's name is the card's own title, with its own Change (`CreateRowId` "name"); it is no line of the four.
 *
 * Pure. Every row is READ from the draft the writer stores (`createDraft`) and from the Where read back through `whereOf`,
 * so a row and the stored event cannot say different things, and nothing here decides a golf figure. The screen draws what
 * this returns; the words are the Golf Product Lead's and the Golf Pro's (14 Dec 2026), the rest the UX Writer's once.
 */

/** What the create makes: one round, more than one, one bracket, or a season of weeks. */
export type WhatChoice = "one" | "more" | "knockout" | "league";

/** The four answers to "What are you running?", the standard first and marked. */
export const WHAT_OPTIONS: ReadonlyArray<{ value: WhatChoice; says: string; note?: string; standard?: boolean }> = [
  { value: "one", says: "One round", standard: true },
  { value: "more", says: "More than one round", note: "One a day, over two or three days" },
  { value: "knockout", says: "A knockout", note: "One bracket: win and play on" },
  { value: "league", says: "A league", note: "One round a week" },
];

/**
 * THE TWO QUIET LINKS UNDER THE FOUR (the Golf Product Lead, 27 Dec 2026): not a fifth and a sixth answer. The first opens the list of
 * starting points the old form offers; the second is today's own door to a casual round, which is no event of the club's.
 */
export const ELSE_WORDS = {
  template: { before: "Something else?", press: "Start from a template", after: ": team cup, four-ball, foursomes, scramble, skins." },
  casual: { before: "Just playing with friends?", press: "Start a casual round", after: ".", href: "/match/new" },
} as const;

/** The starting points, by the one rule that groups them. No copy of an event: that is "Copy last event" on Home and Copy on Events. */
export const startingPoints = (orgKind: string): StartFromGroup[] => startFromGroups({ orgKind });

/**
 * The kind, the days and the shape each choice stands for. The kind is the questionnaire's own word for the event ("tournament";
 * a league's is "league"); the club's other words for it are chosen later, on Event details.
 */
export function whatAnswers(choice: WhatChoice, days: number): Pick<CreateAnswers, "kind" | "days" | "shape"> {
  if (choice === "knockout") return { kind: "tournament", days: 1, shape: "knockout" };
  const q = daysQuestion(choice === "league" ? "league" : "tournament");
  if (choice === "league") return { kind: "league", days: Math.min(q.max, Math.max(q.min, days)) };
  if (choice === "more") return { kind: "tournament", days: Math.min(q.max, Math.max(q.min, days)) };
  return { kind: "tournament", days: 1 };
}

/**
 * WHAT MAY STILL BE STARTED AT THE PLAN'S LIMIT (ruling 6, 14 Dec 2026): the choices whose event runs over weeks and so does not
 * count. Asked of the draft each choice would store (a league at its usual number of weeks), by the one rule the server asks of it
 * (`runsOverWeeks`), never a second list.
 */
export function longOptions(a: CreateAnswers, ctx: Pick<RowsContext, "register" | "today" | "home">): typeof WHAT_OPTIONS {
  return WHAT_OPTIONS.filter(({ value }) => {
    const { shape, settings, rounds } = createDraft({ ...a, shape: undefined, template: undefined, ...whatAnswers(value, value === "league" ? daysQuestion("league").fallback : a.days) }, ctx.register, ctx.today, ctx.home).setup;
    return runsOverWeeks({ shape, leaguePoints: "", attendanceMode: settings.attendanceMode, published: false, rounds });
  });
}

/**
 * THE DAYS CHOSEN, AGAINST THE CLUB'S PLAN (ruling 13, 14 Dec 2026): where the Par terms hold, a season of weeks is refused on the
 * line its weeks are chosen on, before anything is sent. The same two rules the writer asks (`wipesOnClose`, `roundWindowRefusal`),
 * of the same draft, in the same words. Null is "the days stand".
 */
export function createDaysRefusal(a: CreateAnswers, ctx: Pick<RowsContext, "register" | "today" | "home">, club: { plan: string; termsApply: boolean }): string | null {
  const { shape, rounds } = createDraft(a, ctx.register, ctx.today, ctx.home).setup;
  if (!wipesOnClose({ planTermsApply: club.termsApply, plan: club.plan, shape, retainUntil: null, archivedAt: null })) return null;
  const days = rounds.map((r) => r.playedOn).filter(Boolean);
  return days.length > 1 ? roundWindowRefusal(days[0], days.slice(1)) : null;
}

/** One row as `SetupRow` draws it. */
export interface RowFace {
  /** What the field holds, as the text the row compares with the standard. "" is no answer. */
  value: string;
  answer: string;
  /** A fact under the answer that is not its source. */
  detail: string;
  /** The app's proposal and where it came from, or null when it proposes none. */
  dflt: { value: string; source: string } | null;
  /** "The standard is …": the words beside "Use the standard" while the answer is changed. */
  standardSays: string;
}

/** What the create reads its rows from. */
export interface RowsContext {
  register: GolfRegister;
  /** The club's today, in its own time zone. */
  today: string;
  locale: string;
  home: CreateCourse | null;
  /** Every course of the club, by name. */
  courses: HomeCourse[];
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const lowered = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** "71.4 / 128": the rating and slope under a set's name. */
export function teeFigures(t: Pick<StandardTee, "courseRating" | "slopeRating">): string {
  return `${t.courseRating.toFixed(1)} / ${t.slopeRating}`;
}

/** The standard one-day event, in words: the same draft the writer stores for it. */
function standardWhat(a: CreateAnswers, ctx: RowsContext): string {
  const one = createDraft({ ...a, kind: "tournament", days: 1, shape: undefined, template: undefined }, ctx.register, ctx.today, ctx.home).setup;
  return `One round of ${formatWords(one.rounds[0].format)}`;
}

/**
 * THE ROUND AS IT WILL BE MADE, in the words Rounds & formats says it in: "Stroke play, 18 holes. Net". The create makes Round 1
 * with the event, so the card says it BEFORE the press and nobody visits Rounds & formats only to read it (UI/UX Lead, 4b, 28 Dec 2026).
 */
export function madeRoundWords(r: { format: string; holes: number; scoringBasis: string }): string {
  return `${capital(formatWords(r.format))}, ${r.holes} holes. ${capital(r.scoringBasis)}`;
}

function whatFace(a: CreateAnswers, ctx: RowsContext): RowFace {
  const standard = standardWhat(a, ctx);
  const draft = createDraft(a, ctx.register, ctx.today, ctx.home).setup;
  const n = draft.rounds.length;
  const format = formatWords(draft.rounds[0]?.format ?? "");
  let answer = standard;
  // One round and nothing else: the round itself is the detail. Every other answer says its own shape under it.
  let detail = n === 1 ? madeRoundWords(draft.rounds[0]) : "";
  const from = startingPoint(a.template);
  if (from) {
    answer = from.name;
    detail = n > 1 ? `${n} rounds` : n === 0 ? "No rounds yet. Add them on Rounds & formats" : draft.shape === "knockout" ? KNOCKOUT_DRAW_LINE : "";
  } else if (draft.shape === "knockout") {
    answer = `A knockout, ${format}`;
    detail = KNOCKOUT_DRAW_LINE;
  } else if (a.kind === "league") {
    answer = `A league of ${n} weeks of ${format}`;
    detail = "One round a week";
  } else if (n > 1) {
    answer = `${n} rounds of ${format}`;
    detail = "One round a day";
  }
  return { value: answer, answer, detail, dflt: { value: standard, source: "the standard one-day event" }, standardSays: `The standard is ${lowered(standard)}` };
}

/**
 * The next Saturday is proposed, with its source. Any other day is as ordinary: it is no change from a standard, so it has none to go
 * back to, and it says which day of the week it is, as "the next Saturday" does.
 */
function whenFace(a: CreateAnswers, ctx: RowsContext): RowFace {
  const made = createDraft(a, ctx.register, ctx.today, ctx.home);
  const proposed = a.firstDay === nextSaturday(ctx.today);
  const closes = `Entries close ${formatDay(made.regDeadline, ctx.locale)}`;
  return {
    value: a.firstDay,
    answer: capital(whenOf(made.setup, ctx.locale)),
    detail: proposed ? closes : [formatWeekday(a.firstDay, ctx.locale), closes].filter(Boolean).join(". "),
    dflt: proposed ? { value: a.firstDay, source: "the next Saturday" } : null,
    standardSays: "",
  };
}

/** The courses chosen for "two or more", in the order the club lists them. */
export function chosenCourses(courseIds: readonly string[] | undefined, courses: readonly HomeCourse[]): HomeCourse[] {
  return courses.filter((c) => courseIds?.includes(c.id));
}

function whereFace(a: CreateAnswers, ctx: RowsContext): RowFace {
  const { home } = ctx;
  // What the create stores for this answer, read back the one way an event's Where is read.
  const facts = whereFacts(a.where, home);
  const read = whereOf(facts.event, facts.venueCount);
  const chosen = chosenCourses(a.courseIds, ctx.courses);
  const answer =
    read === "one"
      ? (home?.name ?? "")
      : read === "several"
        ? chosen.length >= 2
          ? chosen.map((c) => c.name).join(", ")
          : WHERE_WORDS.several
        : read === "open"
          ? WHERE_WORDS.open
          : WHERE_WORDS.unset;
  const standard = home ? "one" : "unset";
  return {
    value: a.where,
    answer,
    detail: read === "several" && chosen.length < 2 ? "Choose two or more of the club's courses" : "",
    dflt: { value: standard, source: home ? "your home course" : "you have no home course yet. Add it on Courses" },
    standardSays: home ? `Your home course is ${home.name}` : "The standard is to decide later",
  };
}

/** The tees row: the answer, and what the editor needs to ask it. */
export interface TeesFace extends RowFace {
  /**
   *   none    there is no one course to have tees (two or more, the players' own, or no course yet): nothing to ask here
   *   nocard  the home course has no set that can be chosen: the row says so and points to Courses
   *   asks    nobody has said which: the question, and nothing chosen for them
   *   set     the set the event will hold
   */
  mode: "none" | "nocard" | "asks" | "set";
  /** The editor's heading: the machine's question, or its reason. */
  question: string;
  /** The sets that may be chosen, in the order the card gives them. */
  choices: StandardTee[];
  /** "Women: Red, the women's tees on this card", or "". Shown, never stored. */
  women: string;
  /** The club's standing set, when it has said one. */
  standardId: string | null;
  /** The set the event will hold, or "". */
  chosenId: string;
  /** Where the row sends the person when what it needs is on another screen; null where there is nothing to fetch. */
  press: { word: string; href: string } | null;
}

/** Why no tees are asked here, in words, for a create with no one course. */
function noTeesYet(a: CreateAnswers, home: CreateCourse | null): { answer: string; source: string; press: TeesFace["press"] } {
  if (a.where === "several") return { answer: "Chosen course by course", source: "On Rounds & formats", press: null };
  const answer = "Chosen once there is a course";
  return home ? { answer, source: "On Event details", press: null } : { answer, source: "Add your course first", press: { word: "Add course", href: "/courses" } };
}

export function teesFace(a: CreateAnswers, ctx: RowsContext, later: boolean): TeesFace {
  const { home } = ctx;
  const blank = { value: "", detail: "", dflt: null, standardSays: "", question: "", choices: [] as StandardTee[], women: "", standardId: null, chosenId: "", press: null };
  const tees: CreateTees | null = teesForCreate(a, home);
  if (!tees || !home) {
    const said = noTeesYet(a, home);
    return { ...blank, mode: "none", answer: said.answer, detail: said.source, press: said.press };
  }
  const course = { id: home.id, tees: home.sets };
  const choices = standingChoices(course);
  const women = womensLine(course);
  const standardId = home.standard.state === "set" ? home.standard.tee.id : null;
  const base = { ...blank, choices, women, standardId };
  if (tees.state === "ask") {
    if (choices.length === 0) return { ...base, mode: "nocard", answer: "Not chosen yet", detail: tees.said, press: { word: "Add tees", href: "/courses" } };
    if (later) return { ...base, mode: "asks", value: "later", answer: "Decide later", detail: "Choose them on Event details before you publish", question: tees.said };
    return { ...base, mode: "asks", question: tees.said, answer: "" };
  }
  const policy = createDraft(a, ctx.register, ctx.today, home).setup.settings.teePolicy;
  const said = teesLine(tees, policy, home.name);
  const standard = home.standard.state === "set" ? home.standard.tee : null;
  // The set is the club's standard, or the only one there is: its source is the answer's own line. Chosen for this event, or for every
  // new one: the row says "Changed for this event" itself where a standard was changed, so only a kept answer adds its line.
  const asProposed = tees.source === "standard" || tees.source === "only";
  return {
    ...base,
    mode: "set",
    value: tees.tee.id,
    answer: said.answer,
    detail: asProposed ? "" : tees.source === "keep" || !standard ? said.source : "",
    dflt: asProposed ? { value: tees.tee.id, source: lowered(said.source) } : standard ? { value: standard.id, source: "your standard for this course" } : null,
    standardSays: standard ? `Your standard is ${standard.name}` : "",
    question: "Which tees do your men play from?",
    chosenId: tees.tee.id,
  };
}

/** The four rows, each with its answer and its source. */
export interface CreateRows {
  what: RowFace;
  when: RowFace;
  where: RowFace;
  tees: TeesFace;
}

export function createRows(a: CreateAnswers, ctx: RowsContext, later: boolean): CreateRows {
  return { what: whatFace(a, ctx), when: whenFace(a, ctx), where: whereFace(a, ctx), tees: teesFace(a, ctx, later) };
}

/** The words over the button: the one line that says what is next. */
export const CREATE_DOCK_LINE = "Players see nothing until you publish.";
export const TEES_LEFT_LINE = "One question left: the tees.";
/** Pressed with the tees still unanswered: nothing is made, and this is said. */
export const CHOOSE_TEES = "Choose the tees, or Decide later.";
/** Said where an empty name is saved, and by the button if one ever reaches it. */
export const NAME_IT = "Give it a name.";
/** The same, for an empty first day. */
export const NO_FIRST_DAY = "Choose the first day.";

/** The row a refusal belongs to, so the press can open it. "name" is the card's title: its row is drawn only while it is open. */
export type CreateRowId = "name" | "what" | "when" | "where" | "tees" | "club";

/**
 * WHAT STANDS BETWEEN THE PERSON AND A MADE EVENT, in the order the card reads, or null. The button is never drawn off for
 * it: it is pressed, and says this where it was pressed, and the row it belongs to opens (RD-01, section 4).
 */
export function createNeeds(x: {
  name: string;
  firstDay: string;
  where: CreateAnswers["where"];
  chosenCourses: number;
  teesAsked: boolean;
  clubNameOwed: boolean;
  noun: string;
}): { says: string; row: CreateRowId } | null {
  if (!x.name.trim()) return { says: NAME_IT, row: "name" };
  if (!x.firstDay) return { says: NO_FIRST_DAY, row: "when" };
  if (x.where === "several" && x.chosenCourses < 2) return { says: "Choose two or more of the club's courses.", row: "where" };
  if (x.teesAsked) return { says: CHOOSE_TEES, row: "tees" };
  if (x.clubNameOwed) return { says: `Name your ${x.noun} above: it is set once, for every tournament you will ever run.`, row: "club" };
  return null;
}

/** What the plan's limit says before anything is typed (RD-01, section 4): the club's running event and the way on. */
export interface CreateLimit {
  planName: string;
  /** How many tournaments at a time the plan runs. */
  max: number;
  /** May this club run an event over weeks? Then a knockout and a league may still be started, and the card says so. */
  long: boolean;
  running: { id: string; name: string; state: string };
}

/** Where the plans are. */
export const SEE_PLANS = { says: "See plans", href: "/organization#plan" } as const;

/**
 * Two lines and the way to the event in the way; and, for a club that may run an event over weeks, what does not count: the create
 * below stays open for those alone (`longOptions`). To any other club it names no event that could still be started.
 */
export function limitFace(l: CreateLimit) {
  return {
    kicker: `${l.planName} plan`,
    title: l.max === 1 ? "One event at a time" : `${l.max} events at a time`,
    running: { label: "Running", answer: l.running.name, detail: l.running.state },
    plans: { label: "Plans", answer: "Run as many as you need", press: SEE_PLANS.says, href: SEE_PLANS.href },
    line: "Finish or delete it to start another.",
    button: `Go to ${l.running.name}`,
    below: l.long ? "A knockout or a league does not count. Start one below." : null,
    /** The server's own sentence is the second lock; this is the one before any typing. */
    loading: "Checking what your plan allows",
  };
}
