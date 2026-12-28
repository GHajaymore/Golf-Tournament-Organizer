import { parseDeadlineIso } from "../registration";
import {
  ATTEST_BY_LABEL,
  LEADERBOARD_VISIBILITY_LABEL,
  PLAYER_ACCESS_LABEL,
  SCORE_APPROVAL_LABEL,
  SCORE_ENTRY_BY_LABEL,
  SCORE_ENTRY_WINDOW_LABEL,
  TEE_POLICY_LABEL,
  type TournamentSettings,
} from "../tournament-settings";
import { teesLine, WHERE_WORDS } from "./create-answers";
import { teeFigures, type RowFace } from "./create-rows";
import type { EventNext } from "./event-next";
import { whereOf, type Where } from "./event-where";
import { COPY_WORDS } from "./copied-course";
import { golfTermsFor, type GolfRegister } from "./golf-terms";
import { pathOf } from "../shell-here";
import { isRatedSet, teeIsForWomen } from "./handicap";
import { LOCALES, formatDay, formatDayRange, formatWeekday, resolveCurrency, resolveLocale } from "./locale";
import { CURRENCIES } from "./money-format";
import { overallResultLabel } from "./overall-result";
import { playKindsFor } from "./play-kind";
import { daysBetween, shortDate } from "./round-dates";
import type { Mark } from "./setup-field";
import { defaultAnswers, draftFromAnswers, type Scoring } from "./setup-questions";
import { standardTeesFor, standingChoices, standingTeeRefusal, womensLine, womensTeesOn, type CourseStanding, type StandardTee, type StandardTees } from "./standard-tees";
import { wayOutIsOrganizers, type Family, type ScopeLock } from "./tournament-status";

/**
 * EVENT DETAILS, AS ROWS (RD-07; the UI/UX Lead's RD-01 spec, section 5, 14 Dec 2026): four answers, each with its source, and
 * everything else under the one Customise.
 *
 *   Name     Saturday Stroke Play
 *   Date     Sat 19 Dec 2026                · entries close Fri 18 Dec
 *   Course   Hollow Pines GC, North          · your home course
 *   Tees     White for men, Red for women    · your standard for this course
 *
 * Pure. Every row is READ from what is stored, through the rule that already answers it (`whereOf`, `standardTeesFor`,
 * `teesLine`, the settings' own labels), so a row cannot say what the event does not hold. What is fixed is the machine's
 * (`screenLocksFor`, `acrossRoundsRefusal`): this only says which row wears which reason. It decides no golf figure.
 */

export const CORE_ROWS = ["name", "date", "course", "tees"] as const;
/** Under Customise, in this order. "sign-in" is drawn only while Players is not shown, "result" only once there is a round. */
export const MORE_ROWS = ["kind", "days", "courses", "other-tees", "result", "scores", "leaderboard", "sign-in", "money"] as const;
export type EventRowId = (typeof CORE_ROWS)[number] | (typeof MORE_ROWS)[number];

const IDS: ReadonlySet<string> = new Set([...CORE_ROWS, ...MORE_ROWS]);

/** The places older links name on this screen: where the tees refusal's way out lands, and where the courses were. */
const PLACES: ReadonlyMap<string, EventRowId> = new Map<string, EventRowId>([["#default-tee", "tees"], ["#courses", "course"]]);

/** THE ROW ANOTHER SCREEN ASKED FOR: `tees` (from `?open=tees`), or one of those places with its `#`. Null for anything else. */
export function rowAskedFor(asked: string | null | undefined): EventRowId | null {
  const word = asked ?? "";
  return PLACES.get(word) ?? (IDS.has(word) ? (word as EventRowId) : null);
}

/** The event as it is stored. */
export interface StoredEvent {
  name: string;
  playKind: string;
  startOn: string;
  endOn: string;
  /** The days as a sentence: the only record an event older than its two days has. */
  dates: string;
  datesTentative: boolean;
  format: string;
  course: string;
  courseId: string;
  courseMode: string;
  city: string;
  address: string;
  playerCountMode: string;
}

export interface EventRowsInput {
  event: StoredEvent;
  /** The course it was last played at, no longer in the club's courses (`courseGoneFrom`): the Course line asks for one. */
  courseGone?: string | null;
  register: GolfRegister;
  locale: string;
  /** The club's day. */
  today: string;
  /** The day entries close, as stored. */
  regDeadline: string;
  /** Publishing has happened. */
  published: boolean;
  /** Every course of the club, by name. */
  courses: readonly { id: string; name: string }[];
  /** The courses the event is played on (`EventCourse`). */
  venueIds: readonly string[];
  homeCourseId: string | null;
  /** The event's own courses, with every set on each card and the club's standing one. */
  teeCourses: readonly (CourseStanding & { name: string })[];
  /** What a course would be asked as if the club had said nothing yet (`standardTeesAsked`): the one reader of the stored column is not this file. */
  askedOf: (course: CourseStanding) => StandardTees;
  defaultTeeId: string | null;
  /** The tournament keeps no set (`keepsNoSet`): its tees are each round's own, and a round where no set is rated plays off the index. */
  keepsNoSet: boolean;
  /** The one set an unnamed round is priced off where the card offers no other (`onlySetAt`), or null. */
  onlyTeeId: string | null;
  /** Publishing waits for the tees (`markOf("tees", ...)`). */
  teesOwed: boolean;
  /** The rounds rule's sentence, where the tees cannot change. */
  teesDoor: string | null;
  /** Why Played from cannot change now whatever is chosen (`playedFromDoor`), or null: a started medal keeps its tees (N6f). */
  playedFromDoor: string | null;
  settings: TournamentSettings;
  /** The settings a standard event of this kind starts with (`standardSettings`). */
  standard: TournamentSettings;
  /** The playing rounds' formats. */
  roundFormats: readonly string[];
  money: { localeOverride: string; currencyOverride: string; clubLocale: string; clubCurrency: string };
  /** Where the club adds a course or its tees. */
  coursesHref: string;
  /** What this club's menu calls the room entries are set in (`screenName("/registration")`): told, never typed here. */
  entriesName: string;
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const lowered = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);
const sentences = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(". ");
const own = (value: string, answer: string, detail = ""): RowFace => ({ value, answer, detail, dflt: null, standardSays: "" });

export const PUBLISHED_DATES = "Players' schedules follow a change";
/**
 * Played from, open on a published event (the Golf Product Lead, 23 Dec): true before any score and after one, for cards and for
 * matches. No row promises when it will shut ("Open until the first score" is retired); a shut control says why.
 */
export const STARTED_ROUND_KEEPS_TEES = "A round that has started keeps its tees";
/** The card has sets, and none of them may be the event's. */
export const NO_TEES_TO_CHOOSE = "This course has no rated tees that men can play. Add a set, or add the rating to one";
export const NOT_CHOSEN = "Not chosen yet";
export const NO_TEES_HERE = "No tees are set up for this course. Until they are, players get strokes off their raw Handicap Index";
/**
 * The Tees row of a tournament that keeps no set (the Golf Product Lead, 23 Dec, "Keeps no set", 1): a Course Handicap comes from the
 * tees of the round played (Rules of Handicapping 6.1), and some rounds are at a course with no tees, so there is no one set for it.
 * The same before and after a set is chosen: the set goes on the rounds at its course, and the box holds none.
 */
export const EACH_ROUNDS_OWN = "Each round's own";
export const KEEPS_NO_SET_DETAIL =
  "A round at a course with no tees uses the Handicap Index as it is. Tees for the other courses go on the rounds played there";

/** Is the event more than the one day? */
export const manyDays = (e: Pick<StoredEvent, "startOn" | "endOn">): boolean => Boolean(e.startOn && e.endOn && e.endOn !== e.startOn);

function dateFace(x: EventRowsInput): RowFace {
  const { event: e, locale } = x;
  // An event older than its two days has only the sentence somebody typed.
  if (!e.startOn) return own(e.dates, e.dates);
  const closes = parseDeadlineIso(x.regDeadline);
  const many = manyDays(e);
  const detail = sentences(
    !many && formatWeekday(e.startOn, locale),
    e.datesTentative && "Tentative",
    x.published ? PUBLISHED_DATES : closes && closes >= x.today && `Entries close ${shortDate(closes, locale)}`,
  );
  return own(`${e.startOn}|${e.endOn}`, many ? formatDayRange(e.startOn, e.endOn, locale) : formatDay(e.startOn, locale), detail);
}

const courseNames = (x: EventRowsInput) => x.courses.filter((c) => x.venueIds.includes(c.id)).map((c) => c.name);

function courseFace(x: EventRowsInput, where: Where): RowFace {
  const { event: e } = x;
  if (where === "open") return own("open", "Chosen by the players");
  if (where === "unset") return own("", x.courseGone != null ? COPY_WORDS.lastPlayedAt(x.courseGone) : NOT_CHOSEN);
  if (where === "several") return own(x.venueIds.join(","), courseNames(x).join(", ") || e.course);
  const name = e.course || courseNames(x)[0] || "";
  // The home course is the proposal, and said as one. Another course is as ordinary: no change from a standard.
  if (e.courseId && e.courseId === x.homeCourseId) return { ...own(e.courseId, name), dflt: { value: e.courseId, source: "your home course" } };
  return own(e.courseId || name, name, e.city);
}

/** One set that may be chosen, with the course it is on where the event has more than one. */
export interface TeeChoice {
  id: string;
  name: string;
  note: string;
}

export interface TeesRowFace extends RowFace {
  /** The app needs it answered: the row is lit. */
  asks: boolean;
  question: string;
  choices: TeeChoice[];
  /** "Women: Red, the women's tees on this card", or "". Shown, never stored. */
  women: string;
  /** The card rates two sets for women or more: where another is chosen is said. */
  otherWomen: boolean;
  /** The club's standing set for the one course, and the course a standard would be kept on (null where none may be). */
  standard: StandardTee | null;
  course: { id: string; name: string } | null;
  /** The set the event holds, or "". */
  chosenId: string;
  /** The line is still to be chosen: it reads "Not chosen yet". A fact of the face, so nothing asks it of the sentence. */
  open: boolean;
  /** What the row needs is on another screen. */
  press: { word: string; href: string } | null;
}

/**
 * ARE THE EVENT'S TEES STILL TO BE CHOSEN (RD-39)? Before publishing it is the mark: what Publish refuses. After it there is no mark,
 * and a committee correction may have moved the event to a course its tees are not on: then it is the machine's own fact
 * (`teesOwedFact`), asked of the event. `on` is null where nothing is owed, and "round" where a round's own line answers it.
 */
export function teesStillOwed(x: { mark: Mark | null; published: boolean; on: "event" | "round" | null }): boolean {
  return x.mark === "required-before-launch" || (x.published && x.on === "event");
}

const teesQuestion = (c: CourseStanding | undefined, asked: EventRowsInput["askedOf"]): string => {
  const said = c ? asked(c) : null;
  return said?.state === "ask" ? said.said : "Which tees do you play from?";
};

function teesFace(x: EventRowsInput, where: Where): TeesRowFace {
  const blank: TeesRowFace = { ...own("", ""), asks: false, question: "", choices: [], women: "", otherWomen: false, standard: null, course: null, chosenId: "", open: false, press: null };
  /** "Not chosen yet", and the fact that goes with the words: never one without the other. */
  const notChosen = { answer: NOT_CHOSEN, open: true };
  if (where === "open") return { ...blank, answer: "From the course on each card" };
  if (where === "unset") return { ...blank, answer: "Chosen once there is a course" };
  const policy = x.settings.teePolicy;
  // Under one set for the whole field the women's set is never read, so any rated set may be that one (the Golf Product Lead, 14 Dec).
  const choicesOn = (c: CourseStanding) => (policy === "one" ? c.tees.filter(isRatedSet) : standingChoices(c));
  const several = x.teeCourses.length > 1;
  const choices = x.teeCourses.flatMap((c) => choicesOn(c).map((t) => ({ id: t.id, name: t.name, note: several ? `${teeFigures(t)} · ${c.name}` : teeFigures(t) })));
  const [first] = x.teeCourses;
  const asks = x.teesOwed && !x.teesDoor;
  // Played from's own door, not the policy's: after a medal's first card the box is open and the sentence is still true.
  const stays = x.published && !x.playedFromDoor ? STARTED_ROUND_KEEPS_TEES : "";
  if (x.keepsNoSet) {
    // Never "Not chosen yet": nothing is owed for the rounds with no tees. The other courses' sets stay offered, each named with its
    // course, as a short cut for every round there; publishing asks (`asks`) only for a round that names a course and has no tees.
    const named = x.teeCourses.flatMap((c) => choicesOn(c).map((t) => ({ id: t.id, name: t.name, note: `${teeFigures(t)} · ${c.name}` })));
    return { ...blank, asks, question: teesQuestion(first, x.askedOf), choices: named, answer: EACH_ROUNDS_OWN, detail: sentences(KEEPS_NO_SET_DETAIL, stays) };
  }
  if (!first) return { ...blank, ...notChosen, detail: "This course is not one of your Courses, so it has no tees to choose", press: { word: "Add course", href: x.coursesHref } };
  const base = { ...blank, asks, question: teesQuestion(first, x.askedOf), choices };
  const at = x.teeCourses.find((c) => c.tees.some((t) => t.id === x.defaultTeeId));
  const stored = at?.tees.find((t) => t.id === x.defaultTeeId);

  if (several) {
    if (!stored || !at) return { ...base, ...notChosen, detail: "Each round's own are on Rounds & formats" };
    return { ...base, asks: false, value: stored.id, chosenId: stored.id, answer: `${stored.name} at ${at.name}`, detail: sentences("The other courses' are on Rounds & formats", stays) };
  }

  const women = womensTeesOn(first);
  const standing = standardTeesFor(first);
  const standard = standing.state === "set" && policy !== "one" ? standing.tee : null;
  const card = {
    ...base,
    women: policy === "one" ? "" : womensLine(first),
    otherWomen: policy !== "one" && first.tees.filter((t) => teeIsForWomen(t.gender) && isRatedSet(t)).length > 1,
    standard,
    // One set for everybody is this event's own arrangement: never offered as the course's standard.
    course: policy === "one" ? null : { id: first.id, name: first.name },
  };
  const tee = stored ?? first.tees.find((t) => t.id === x.onlyTeeId);
  if (!tee) {
    return choices.length === 0 ? { ...card, ...notChosen, asks: false, detail: first.tees.length === 0 ? NO_TEES_HERE : NO_TEES_TO_CHOOSE, press: { word: "Add tees", href: x.coursesHref } } : { ...card, ...notChosen };
  }
  const refused = policy === "one" ? (isRatedSet(tee) ? null : standingTeeRefusal(first, tee.id)) : standingTeeRefusal(first, tee.id);
  const held = { ...card, asks: false, value: tee.id, chosenId: tee.id };
  if (refused) return { ...held, answer: tee.name, detail: refused };
  const only = !stored || choices.length === 1;
  const source = standard?.id === tee.id ? "standard" : only ? "only" : "event";
  const said = teesLine({ state: "set", tee, women, source }, policy, first.name);
  if (policy === "one") return { ...held, answer: said.answer, detail: sentences(said.source, stays) };
  const proposed = source !== "event";
  return {
    ...held,
    answer: said.answer,
    detail: sentences(!proposed && !standard && said.source, stays),
    dflt: proposed ? { value: tee.id, source: lowered(said.source) } : standard ? { value: standard.id, source: "your standard for this course" } : null,
    standardSays: standard ? `Your standard is ${standard.name}` : "",
  };
}

function daysFace(x: EventRowsInput): RowFace {
  const { event: e } = x;
  if (!manyDays(e)) return own("one", "One day");
  const n = (daysBetween(e.startOn, e.endOn) ?? 0) + 1;
  // A season of weeks is not counted in days.
  return own("more", n <= 7 ? `${n} days` : "More than one day");
}

function coursesFace(x: EventRowsInput, where: Where): RowFace {
  if (where === "several") return own("several", `${x.venueIds.length} courses`);
  return own(where === "open" ? "open" : "one", where === "open" ? WHERE_WORDS.open : WHERE_WORDS.one);
}

/** The scores' settings as one value: what does not apply under the others is left out, so it is never "changed". */
function scoresValue(s: TournamentSettings): string {
  return [s.scoreEntryBy, s.scoreEntryBy === "players" ? `${s.scoreEntryWindow}/${s.voiceEntry}` : "", s.scoreApproval, s.scoreApproval === "players" ? s.attestBy : ""].join("|");
}

const DICTATED = (on: boolean) => (on ? "Scores may be dictated" : "Scores are typed, not dictated");

/** The parts of the standard this event does not keep, and no others: a line marked changed always says what changed. */
function scoresStandard(s: TournamentSettings, std: TournamentSettings): string {
  const players = std.scoreEntryBy === "players";
  const both = players && s.scoreEntryBy === "players";
  const parts = [
    s.scoreEntryBy !== std.scoreEntryBy && SCORE_ENTRY_BY_LABEL[std.scoreEntryBy],
    players && (!both || s.scoreEntryWindow !== std.scoreEntryWindow) && SCORE_ENTRY_WINDOW_LABEL[std.scoreEntryWindow],
    both && s.voiceEntry !== std.voiceEntry && DICTATED(std.voiceEntry),
    s.scoreApproval !== std.scoreApproval && SCORE_APPROVAL_LABEL[std.scoreApproval],
    std.scoreApproval === "players" && (s.scoreApproval !== "players" || s.attestBy !== std.attestBy) && ATTEST_BY_LABEL[std.attestBy],
  ].filter((p): p is string => Boolean(p));
  return `The standard: ${parts.map(lowered).join(", ")}`;
}

function scoresFace(x: EventRowsInput): RowFace {
  const { settings: s, standard } = x;
  return {
    value: scoresValue(s),
    answer: SCORE_ENTRY_BY_LABEL[s.scoreEntryBy],
    detail: sentences(
      s.scoreEntryBy === "players" && SCORE_ENTRY_WINDOW_LABEL[s.scoreEntryWindow],
      s.scoreEntryBy === "players" && standard.scoreEntryBy === "players" && s.voiceEntry !== standard.voiceEntry && DICTATED(s.voiceEntry),
      SCORE_APPROVAL_LABEL[s.scoreApproval],
      s.scoreApproval === "players" && ATTEST_BY_LABEL[s.attestBy],
    ),
    dflt: { value: scoresValue(standard), source: "" },
    standardSays: scoresStandard(s, standard),
  };
}

/** One setting with a standard: its own words for both. */
function settingFace<T extends string>(value: T, standard: T, words: Record<T, string>): RowFace {
  return { value, answer: words[value], detail: "", dflt: { value: standard, source: "" }, standardSays: `The standard is ${lowered(words[standard])}` };
}

const localeName = (tag: string) => LOCALES.find((l) => l.tag === tag)?.label.split(" — ")[0] ?? tag;
const currencyName = (code: string) => CURRENCIES.find((c) => c.code === code)?.label ?? code;

function moneyFace({ money: m }: EventRowsInput): RowFace {
  const club = { locale: m.clubLocale, currency: m.clubCurrency };
  const said = (over: { localeOverride: string; currencyOverride: string }) => ({ currency: currencyName(resolveCurrency(club, over)), dates: `Dates as in ${localeName(resolveLocale(club, over))}` });
  const now = said(m);
  const usual = said({ localeOverride: "", currencyOverride: "" });
  return { value: `${m.localeOverride}|${m.currencyOverride}`, answer: now.currency, detail: now.dates, dflt: { value: "|", source: "" }, standardSays: `Yours is ${usual.currency}. ${usual.dates}` };
}

/**
 * WHERE THE ENTRY DATES AND THE PLACES ARE SET (UI/UX Lead, 28 Dec 2026): one line, last on the card, and a door, not a note. The
 * room's name is the link and is the menu's own, so the sentence can never name a room the menu calls something else.
 */
export interface EntriesDoor {
  before: string;
  name: string;
  href: string;
  after: string;
}
export const entriesDoor = (name: string): EntriesDoor => ({ before: "Entry dates and places are set on ", name, href: "/registration", after: "." });

/**
 * WHAT AN OPEN LINE SHOWS OF EACH OF ITS ANSWERS (the Principal Engineer's L3, ruled by the UI/UX Lead 28 Dec 2026). A draft opens
 * holding every answer of its line. Once the page is read again (a refusal) an answer nobody changed here reads what the club holds
 * NOW: Save will not send it, so a person must never read it as chosen. Only an answer changed here keeps what was chosen.
 */
export function lineShows<S extends object>(draft: S, held: S, changedHere: (part: keyof S & string) => boolean): S {
  return Object.fromEntries((Object.keys(draft) as (keyof S & string)[]).map((part) => [part, changedHere(part) ? draft[part] : held[part]])) as S;
}

export interface EventRows {
  where: Where;
  /** The last line of the card: where the entry dates and the places are set. */
  entries: EntriesDoor;
  faces: Record<Exclude<EventRowId, "tees">, RowFace>;
  tees: TeesRowFace;
  /** How many rows under Customise are not at the standard. */
  changed: number;
}

export function eventRows(x: EventRowsInput): EventRows {
  const { event: e, settings, register } = x;
  const where = whereOf(e, x.venueIds.length);
  const faces: EventRows["faces"] = {
    name: own(e.name, e.name),
    date: dateFace(x),
    course: courseFace(x, where),
    kind: own(e.playKind, playKindsFor(register, e.playKind).find((k) => k.key === e.playKind)?.label ?? e.playKind),
    days: daysFace(x),
    courses: coursesFace(x, where),
    "other-tees": settingFace(settings.teePolicy, x.standard.teePolicy, TEE_POLICY_LABEL),
    result: own(e.format, overallResultLabel(e.format, x.roundFormats)),
    scores: scoresFace(x),
    leaderboard: settingFace(settings.leaderboardVisibility, x.standard.leaderboardVisibility, LEADERBOARD_VISIBILITY_LABEL),
    "sign-in": own(settings.playerAccess, PLAYER_ACCESS_LABEL[settings.playerAccess]),
    money: moneyFace(x),
  };
  return { where, entries: entriesDoor(x.entriesName), faces, tees: teesFace(x, where), changed: Object.values(faces).filter((f) => f.dflt && f.dflt.source === "" && f.dflt.value !== f.value).length };
}

const SCORINGS: readonly Scoring[] = ["stableford", "four-ball", "foursomes", "greensomes", "scramble"];
const MATCHES: readonly Family[] = ["match", "roundRobinFlights"];

/**
 * WHAT AN EVENT OF THIS KIND STARTS WITH: the settings the create stores for it (`draftFromAnswers`), so a league is not read as a
 * medal somebody changed. `today` is the club's day, told: no setting depends on it.
 */
export function standardSettings(family: Family, firstFormat: string, register: GolfRegister, today: string): TournamentSettings {
  const named = firstFormat.toLowerCase();
  const running = family === "league" ? "league" : family === "teamCup" ? "cup" : family === "knockout" || family === "flightedKnockout" ? "knockout" : "day";
  const scoring = SCORINGS.find((s) => named.includes(s)) ?? (MATCHES.includes(family) ? "match" : "stroke");
  return draftFromAnswers({ ...defaultAnswers(register, today), running, scoring }).settings;
}

/* ------------------------------------------------------------------ what is fixed, and why */

export interface EventNote {
  id: "details" | "tees" | "staff";
  says: string;
  /** "correction" opens the room's own dialog. */
  wayOut: "correction" | { says: string; href: string } | null;
}

export const PUBLISHED_NOTE = "The name and the course were fixed when you published. A correction is kept on the record.";
/** Said once the results are final. It names what is fixed and no more: the date and the settings below it still have their Change. */
export const COMPLETED_NOTE = "The name, the course and the tees were fixed when the results were made final.";
export const TEES_FIXED = "The tees are fixed. Change them only if they are wrong.";
/** Said where only the policy is shut: the tournament's tees still change, for the rounds not yet started (N6f). */
export const OTHER_TEES_FIXED = "Who may play other tees is fixed.";
export const STAFF_NOTE = "Only the organizer can change these.";

/** The rows the details lock holds, as `saveEvent` refuses them. The days are not among them: they outlive it. */
const DETAILS_ROWS: readonly EventRowId[] = ["name", "course", "kind", "courses", "result"];

/**
 * EACH REASON ONCE, AND WHICH ROWS WEAR IT. The lock is the machine's; launch's is said in the room's own words (the spec's), any
 * other in the machine's. A completed event says one reason for both: its tees are shut by the same press.
 *
 * TWO DOORS, NOT ONE (N6f, the Golf Product Lead, 22 Dec). `playedFromDoor` shuts the Tees line: what `setEventDefaultTee` would
 * still refuse whatever is chosen (`playedFromDoor` in `tees-in-use.ts`), which a started medal no longer is, since it keeps its
 * set. `teesDoor` shuts Other tees: the rounds rule with nothing excused, which `saveTournamentSettings` still refuses a policy
 * change with after a round's first card.
 */
export function eventLocks(x: {
  locks: readonly ScopeLock[];
  teesDoor: string | null;
  playedFromDoor: string | null;
  isAdmin: boolean;
}): { notes: EventNote[]; lockOf: (row: EventRowId) => string | null } {
  const details = x.locks.find((l) => l.scope === "details") ?? null;
  const oneReason = details?.by === "completed";
  const notes: EventNote[] = [];
  if (details) {
    const reason = details.by === "launch" ? PUBLISHED_NOTE : oneReason ? COMPLETED_NOTE : details.because;
    const doesIt = details.correctable ? "make a committee correction" : lowered(details.wayOut.says);
    if (!x.isAdmin && wayOutIsOrganizers(details)) notes.push({ id: "details", says: `${reason} Only the Organizer can ${doesIt}.`, wayOut: null });
    else notes.push({ id: "details", says: reason, wayOut: details.correctable ? "correction" : details.wayOut });
  }
  if (!oneReason) {
    if (x.playedFromDoor) notes.push({ id: "tees", says: `${TEES_FIXED} ${x.playedFromDoor}`, wayOut: null });
    else if (x.teesDoor) notes.push({ id: "tees", says: `${OTHER_TEES_FIXED} ${x.teesDoor}`, wayOut: null });
  }
  if (!x.isAdmin) notes.push({ id: "staff", says: STAFF_NOTE, wayOut: null });
  const shutBy = (door: string | null) => (door ? (oneReason ? "details" : "tees") : null);
  return {
    notes,
    lockOf: (row) =>
      details && DETAILS_ROWS.includes(row) ? "details" : row === "tees" ? shutBy(x.playedFromDoor) : row === "other-tees" ? shutBy(x.teesDoor) : null,
  };
}

/* ------------------------------------------------------------------ the band and the dock */

/** Is a line of the card still to be chosen: the course, or tees that read "Not chosen yet" whether or not publishing waits for them? */
export const stillOpen = (rows: Pick<EventRows, "where" | "tees">): boolean => rows.where === "unset" || rows.tees.open;

/**
 * "Set up · step 1 of 5": this event's required set-up stops, so a knockout counts its own. `stop` is the room's own (`setup-rounds`).
 *
 * "Done" IS SAID ONLY WHERE NOTHING ON THE SCREEN SAYS OTHERWISE: not over a line still to be chosen (`open`), and not for a stop the
 * rail beside it calls Locked. Then the band says no word at all: the line, or the rail, has said it.
 */
export function eventBand(next: EventNext | null, stop: string, open: boolean): { kicker: string; state: string | null } {
  const setup = next?.stops.filter((s) => s.group === "setup") ?? [];
  const here = setup.find((s) => s.key === stop);
  if (!next || !here) return { kicker: "Set up", state: null };
  const state = here.state === "now" ? "Now" : here.state === "done" && !open ? "Done" : null;
  if (next.phase !== "setting-up" && next.phase !== "ready") return { kicker: "Set up · published", state };
  if (!here.required) return { kicker: "Set up · optional", state };
  const required = setup.filter((s) => s.required);
  return { kicker: `Set up · step ${required.indexOf(here) + 1} of ${required.length}`, state };
}

/** What is pressed on Home, said on the way there. */
const ON_HOME = { publish: "Go to Home to publish", final: "Go to Home to make results final", reopen: "Go to Home to reopen it" } as const;

/** A room's dock. `Row` is which of its own lines a press may open. */
export interface EventDock<Row extends string = EventRowId> {
  line: { lead?: string; says: string; waiting?: boolean } | null;
  press: { label: string; href: string } | { label: string; row: Row } | null;
}

/** THE MACHINE'S ONE JOB, AS ANY ROOM'S DOCK DRAWS IT. A job done in the room she is in is that room's to open first. */
export function dockFor(next: EventNext, x: { isAdmin: boolean; shut: readonly string[] }): EventDock<never> {
  const { job } = next;
  const wayOut = job.wayOut && !x.shut.includes(pathOf(job.wayOut.href)) ? { label: job.wayOut.says, href: job.wayOut.href } : null;
  if (job.action === null) return { line: { says: job.text, waiting: next.phase !== "complete" }, press: null };
  const line = { lead: "Next:", says: job.text };
  if (job.door.kind === "go") return { line, press: job.enabled ? (x.shut.includes(pathOf(job.door.href)) ? null : { label: job.action, href: job.door.href }) : wayOut };
  // The line is where the event stands, so it has no "Next:"; the press says what it goes there for.
  if (job.door.kind === "press" && job.enabled && x.isAdmin) return { line: { says: job.text }, press: { label: ON_HOME[job.door.act], href: "/dashboard" } };
  return { line, press: job.enabled || !job.wayOut ? { label: "Go to Home", href: "/dashboard" } : wayOut };
}

/**
 * WHAT IS NEXT, FROM THE MACHINE'S ONE JOB (`eventNext(...).job`), word for word. A job on this very screen opens its row; one
 * somewhere else is a link; with nothing to press there is the line alone, and no filled button (the Golf Product Lead, 14 Dec).
 *
 * Publishing, the final results and reopening are pressed on Home, where what each needs is listed: here the press goes there.
 */
export function eventDock(next: EventNext | null, x: { dated: boolean; courseOwed: boolean; isAdmin: boolean; shut: readonly string[]; teesPress: TeesRowFace["press"]; teesElsewhere: { says: string; href: string } | null }): EventDock {
  if (!next) return { line: null, press: null };
  const { job } = next;
  if (job.action !== null && job.door.kind === "go" && job.door.href.split(/[?#]/)[0] === "/event") {
    const line = { lead: "Next:", says: job.text };
    if (!x.isAdmin) return { line, press: null };
    if (!x.dated) return { line, press: { label: "Set the date", row: "date" } };
    if (x.courseOwed) return { line, press: { label: "Choose the course", row: "course" } };
    if (x.teesElsewhere) return { line, press: { label: x.teesElsewhere.says, href: x.teesElsewhere.href } };
    return { line, press: x.teesPress ? { label: x.teesPress.word, href: x.teesPress.href } : { label: "Choose the tees", row: "tees" } };
  }
  return dockFor(next, x);
}

/** "Customize this event", in the country's own spelling. */
export function customiseTitle(register: GolfRegister): string {
  return `${capital(golfTermsFor(register).customize)} this event`;
}
export const CUSTOMISE_HOLDS = "Days, courses, other tees, scores, leaderboard";
export const CUSTOMISE_OPENED = "All at the standard. Change only what you need.";

/* ------------------------------------------------------------------ what each row says as it is saved */

/** The dock's word for each row's own Save: it names what it keeps, and never "the event". */
export const SAVE_WORDS: Record<EventRowId, string> = {
  name: "Save name",
  date: "Save date",
  course: "Save course",
  tees: "Save tees",
  kind: "Save kind",
  days: "Save days",
  courses: "Save courses",
  "other-tees": "Save choice",
  result: "Save choice",
  scores: "Save scores",
  leaderboard: "Save leaderboard",
  "sign-in": "Save sign-in",
  money: "Save money",
};

export const SAVED_WORDS: Record<EventRowId, string> = {
  name: "Name saved for this event.",
  date: "Date saved for this event.",
  course: "Course saved for this event.",
  tees: "Tees saved for this event.",
  kind: "Kind saved for this event.",
  days: "Days saved for this event.",
  courses: "Courses saved for this event.",
  "other-tees": "Other tees saved for this event.",
  result: "Overall result saved for this event.",
  scores: "Scores saved for this event.",
  leaderboard: "Leaderboard saved for this event.",
  "sign-in": "Sign-in saved for this event.",
  money: "Money saved for this event.",
};

/** The tees were kept for the event, and then as the course's standard, or not. */
export const TEES_AND_STANDARD = (course: string) => `Tees saved for this event, and as your standard for ${course}.`;
export const TEES_BUT_NOT_STANDARD = (why: string) => `The tees were saved for this event, but not as your standard. ${why}`;
export const CHOOSE_A_TEE = "Choose the tees.";
export const CHOOSE_LAST_DAY = "Choose the last day, after the first.";
export const NAME_THE_COURSE = "Type the course's name, or choose one of your courses.";
export const NO_COURSE_NOW = "No course is set for this event.";
/** Said after "Course saved": the old one could not be taken off the event. */
export const OLD_COURSE_STAYS = (why: string) => `The old course is still on it. ${why}`;
export const TWO_COURSES = "Choose two or more of the club's courses.";
