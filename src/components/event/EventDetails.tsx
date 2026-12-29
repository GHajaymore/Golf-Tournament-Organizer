"use client";
import { startTransition, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { saveEvent, setEventFormatting, setTournamentDates } from "@/app/actions/tournament";
import { setEventCourses, setEventDefaultTee } from "@/app/actions/courses";
import { saveTournamentSettings } from "@/app/actions/settings";
import { setStandingTees } from "@/app/actions/standard-tees";
import { NAME_IT, NO_FIRST_DAY } from "@/lib/domain/create-rows";
import { datesStayBehindWords } from "@/lib/domain/dates-stay-behind";
import { daysFromStored } from "@/lib/domain/event-days";
import {
  CHOOSE_A_TEE,
  CHOOSE_LAST_DAY,
  CUSTOMISE_HOLDS,
  CUSTOMISE_OPENED,
  MORE_ROWS,
  NAME_THE_COURSE,
  NO_COURSE_NOW,
  OLD_COURSE_STAYS,
  SAVED_WORDS,
  SAVE_WORDS,
  TEES_AND_STANDARD,
  TEES_BUT_NOT_STANDARD,
  TWO_COURSES,
  customiseTitle,
  eventLocks,
  lineShows,
  manyDays,
  rowAskedFor,
  type EventDock,
  type EventRowId,
  type EventRows,
  type EventRowsInput,
  type StoredEvent,
} from "@/lib/domain/event-rows";
import { whereOf } from "@/lib/domain/event-where";
import type { Mark } from "@/lib/domain/setup-field";
import { savedAlready } from "@/lib/domain/seen-figure";
import { pressFailure } from "@/lib/domain/shown-event";
import type { CorrectionFacts, ScopeLock } from "@/lib/domain/tournament-status";
import { FORM_MAY_NOT_HAVE_SAVED, PRESS_MAY_NOT_HAVE_SAVED, STILL_TO_SAVE } from "@/lib/domain/typed-box";
import { typedCardIsKept } from "@/lib/courses";
import { mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import { usesAccessCodes, type TournamentSettings } from "@/lib/tournament-settings";
import { CORRECTION_BUTTON, CorrectionDialog, CorrectionOpenLine } from "@/components/CommitteeCorrection";
import { useGolfRegister } from "@/components/GolfTermsProvider";
import Link from "@/components/RoomLink";
import { FormattingFields } from "@/components/TournamentFormatting";
import { useSeenFigures, useStoredFacts } from "@/components/useStoredFacts";
import { EntriesHowIn, EntriesWeeklySignUp } from "@/components/players/EntriesHowIn";
import { Customise } from "../room/Customise";
import { Dock, type DockPress } from "../room/Dock";
import { LinksOpenLines } from "../room/LinksOpenLines";
import { RoomCard, type Room, type RowSave } from "../room/RoomCard";
import { SetupRow, type RowPress } from "../room/SetupRow";
import { blockSave } from "./event-save-plan";
import {
  CoursesEditor,
  DateEditor,
  DaysEditor,
  KindEditor,
  LeaderboardEditor,
  NameEditor,
  OtherTeesEditor,
  ResultEditor,
  ScoresEditor,
  TeesEditor,
  scoreSettingsOf,
  useDraft,
  type HowMany,
  type TeesDraft,
} from "./EventEditors";
import { EventWhere, type CourseOption } from "./EventWhere";
import { RoundCodes, type RoundCode } from "./RoundCodes";
import { ShareLinks } from "./ShareLinks";
import "../card/card.css";
import "../room/room.css";
import "../create/create.css";

export interface EventDetailsProps {
  /** "Set up · step 1 of 5", and "Done", "Now" or null (`eventBand`). */
  band: { kicker: string; state: string | null };
  /** Every line's words (`eventRows`), read by the page from what is stored. */
  rows: EventRows;
  /** The event as its lines show it: a course it only inherits from its one venue is on it. */
  event: StoredEvent;
  /** What the club's rows hold of the course and the tees, as stored: a press says what it saw of these. */
  stored: { course: string; courseId: string; courseMode: string; card: { pars: string; strokeIndex: string }; teeId: string | null };
  /** The details are locked: `saveEvent` would be refused. Why is `locks`. */
  locked: boolean;
  locks: readonly ScopeLock[];
  correction: CorrectionFacts | null;
  /** Why who may play other tees cannot change now (the rounds rule's sentence, nothing excused), or null. */
  teesDoor: string | null;
  /** Why the tournament's tees cannot change now, whatever is chosen (`playedFromDoor`), or null: a started medal keeps its own (N6f). */
  playedFromDoor: string | null;
  isAdmin: boolean;
  /** May this person change a course's standing tees (`setStandingTees`)? */
  mayKeepTees: boolean;
  dock: EventDock;
  /** What another screen asked for: `?open=tees`, or null. */
  asked: string | null;
  marks: { name: Mark | null; date: Mark | null; course: Mark | null; tees: Mark | null };
  /** The club's day: a day long gone is asked about beside its box. */
  today: string;
  locale: string;
  regDeadline: string;
  hasKnockout: boolean;
  courses: CourseOption[];
  venueIds: readonly string[];
  addCourseHref: string;
  /** `/event#courses` lands on the Course line: the club's courses are not drawn under this card. */
  coursesAnchor: boolean;
  settings: TournamentSettings;
  standard: TournamentSettings;
  roundFormats: readonly string[];
  money: EventRowsInput["money"];
  /** How players sign in is here only while the Players rooms are not shown, and the links and codes only while Home is not. */
  howInHere: boolean;
  shareHere: boolean;
  strandedCount: number;
  asksWeekly: boolean;
  shareToken: string | null;
  rounds: RoundCode[];
}

/** `failed`: no answer of the club's own came, and why. */
type Answer = { ok: boolean; error?: string; said?: string; roundsKept?: true; failed?: PressFailure; changed?: Record<string, unknown> };
type Setting = keyof TournamentSettings;
/** What a no says: the club's own words, or, where the press may have been kept and no answer came, `lost`. */
const refusalOf = (answer: Answer, lost: string): string => (mayHaveGoneThrough(answer.failed) ? lost : (answer.error ?? "That didn't save."));

const placeOf = (e: { course: string; courseId: string; city: string; address: string }) => ({ course: e.course, courseId: e.courseId, city: e.city, address: e.address });
const signInOf = (s: TournamentSettings) => ({ playerAccess: s.playerAccess, attendanceMode: s.attendanceMode });
const inOrder = (ids: readonly string[]): string[] => [...new Set(ids)].sort();
/** What the club holds of the event, each fact as it is stored. */
const heldOf = ({ event: stored, stored: row, rows, settings, venueIds, money }: EventDetailsProps) => ({
  name: stored.name,
  format: stored.format,
  playKind: stored.playKind,
  place: placeOf(stored),
  courseMode: stored.courseMode,
  /** The course with the event's own card for it: one decision, as the club's row holds it. */
  venue: { course: row.course, courseId: row.courseId, courseMode: row.courseMode, card: row.card },
  days: { start: stored.startOn, end: stored.endOn, tentative: stored.datesTentative },
  venues: inOrder(venueIds),
  teeId: rows.tees.chosenId,
  teeHeld: row.teeId,
  standing: rows.tees.standard?.id ?? null,
  teePolicy: settings.teePolicy,
  scores: scoreSettingsOf(settings),
  board: settings.leaderboardVisibility,
  signIn: signInOf(settings),
  money: { loc: money.localeOverride, cur: money.currencyOverride },
});
type Held = ReturnType<typeof heldOf>;
/** What each line keeps. */
const FACTS_OF: Readonly<Record<EventRowId, readonly (keyof Held)[]>> = {
  name: ["name"],
  date: ["days"],
  course: ["place", "venues"],
  tees: ["teeId"],
  kind: ["playKind"],
  days: ["days"],
  courses: ["courseMode", "venues"],
  "other-tees": ["teePolicy"],
  result: ["format"],
  scores: ["scores"],
  leaderboard: ["board"],
  "sign-in": ["signIn"],
  money: ["money"],
};

/** What each line's own press may have changed, by the names the doors judge them under. */
const SEEN_BY: Readonly<Record<EventRowId, readonly string[]>> = {
  name: ["name"],
  date: ["days"],
  course: ["course", "city", "address"],
  tees: ["tees", "standing"],
  kind: ["playKind"],
  days: ["days", "datesTentative"],
  courses: ["course", "city", "address"],
  "other-tees": ["teePolicy"],
  result: ["format"],
  scores: ["scoreEntryBy", "scoreEntryWindow", "voiceEntry", "scoreApproval", "attestBy"],
  leaderboard: ["leaderboardVisibility"],
  "sign-in": ["playerAccess", "attendanceMode"],
  money: [],
};

/**
 * EVENT DETAILS, IN THE NEW LOOK (RD-07; behind the Event room's switch): one card with the name, the date, the course and the tees,
 * each answered with its source and one Change, and everything else under the one closed Customise.
 *
 * What each line says is `event-rows.ts`, read from what is stored; what is fixed, and why, is the machine's. This holds only what is
 * being chosen. One line is open at a time (`RoomCard`), and its Save keeps that line alone, through the action the old screen uses
 * for it: the days go through `setTournamentDates`, because they outlive the lock on the details; the name, the course, the kind and
 * the overall result go through `saveEvent`.
 *
 * ONLY WHAT WAS CHANGED HERE IS SENT, WITH WHAT WAS SEEN OF IT (D19-UNTOUCHED-BOX, `useSeenFigures`), so a change made on another
 * screen meanwhile is never written over: it is kept and said, or the later press is told and nothing of it is stored. What is seen is
 * what the club is KNOWN to hold (`useStoredFacts`): after a save that is not yet what the screen was drawn with.
 */
export function EventDetails(p: EventDetailsProps) {
  const { rows, standard, isAdmin, locked } = p;
  const { faces, tees } = rows;
  const facts = useStoredFacts(heldOf(p));
  const { now } = facts;
  /** What the person saw of each fact they changed: the hook keeps it, sends it with the press and hears every answer. */
  const seen = useSeenFigures();
  const e: StoredEvent = { ...p.event, name: now.name, format: now.format, playKind: now.playKind, ...now.place, courseMode: now.courseMode, startOn: now.days.start, endOn: now.days.end, datesTentative: now.days.tentative };
  const settings: TournamentSettings = { ...p.settings, teePolicy: now.teePolicy, ...now.scores, leaderboardVisibility: now.board, ...now.signIn };
  const where = whereOf(e, now.venues.length);
  const router = useRouter();
  const register = useGolfRegister();
  const [live, setLive] = useState(false);
  useEffect(() => setLive(true), []);
  const [saving, setSaving] = useState<EventRowId | null>(null);
  const [refused, setRefused] = useState<{ row: EventRowId; says: string } | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [codesPending, runCodes] = useTransition();
  const [shareError, setShareError] = useState("");

  const { notes, lockOf } = eventLocks({ locks: p.locks, teesDoor: p.teesDoor, playedFromDoor: p.playedFromDoor, isAdmin });
  const days = { start: e.startOn, end: e.endOn };
  const stays = datesStayBehindWords({ regDeadline: p.regDeadline, hasKnockout: p.hasKnockout, locale: p.locale });
  const ownName = p.courses.find((c) => c.id === e.courseId)?.name ?? (e.course || (now.venues.length === 1 ? (p.courses.find((c) => c.id === now.venues[0])?.name ?? "") : ""));

  // ---- what is being chosen, one copy a line
  const name = useDraft(e.name);
  const date = useDraft(daysFromStored(e.startOn, e.endOn));
  const moreHeld = { days: daysFromStored(e.startOn, e.endOn), many: manyDays(e), tentative: e.datesTentative };
  const more = useDraft(moreHeld);
  const courseHeld = {
    select: e.courseId || (e.course === "" ? "" : (p.courses.find((c) => c.name === e.course)?.id ?? "__other")),
    course: e.course,
    courseId: e.courseId,
    city: e.city,
    address: e.address,
  };
  const course = useDraft(courseHeld);
  const tee = useDraft<TeesDraft>({ teeId: now.teeId, standard: tees.asks && p.mayKeepTees && !tees.standard && tees.course !== null });
  const kind = useDraft(e.playKind);
  const courses = useDraft<{ how: HowMany; picked: string[] }>({ how: where === "several" || where === "open" ? where : "one", picked: now.venues.filter((id) => id !== e.courseId) });
  const policy = useDraft(settings.teePolicy);
  const result = useDraft(e.format);
  const scores = useDraft(now.scores);
  const board = useDraft(settings.leaderboardVisibility);
  const signIn = useDraft(now.signIn);
  const money = useDraft(now.money);

  /**
   * THE ANSWERS CHANGED IN THE OPEN LINE, by the names the doors judge them under (L3; the rule is `lineShows`). Kept apart from
   * `seen`, which forgets a fact the moment its press is answered though its box may have been changed again meanwhile: that
   * choice stays in the box. At a refusal only what would be SENT stays (`keep`): the page is read again then, and an answer chosen
   * back by hand reads what the club holds, as one never touched does.
   */
  const [touched, setTouched] = useState<readonly string[]>([]);
  const mine = (fact: string) => touched.includes(fact);
  const untouch = (row: EventRowId) => setTouched((was) => was.filter((fact) => !SEEN_BY[row].includes(fact)));
  const moreShown = lineShows(more.draft, moreHeld, (part) => mine(part === "tentative" ? "datesTentative" : "days"));
  const courseShown = lineShows(course.draft, courseHeld, (part) => mine(part === "city" || part === "address" ? part : "course"));
  const scoresShown = lineShows(scores.draft, now.scores, mine);
  const signInShown = lineShows(signIn.draft, now.signIn, mine);

  /** A new choice: the last refusal was about the one before it. */
  const choose =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setRefused(null);
      set(v);
    };

  /** A line put back is the club's again: nothing of it was changed here, unless a press of it was never answered. */
  const putDown = (row: EventRowId) => {
    for (const fact of SEEN_BY[row]) if (!seen.unsure(fact)) seen.forget(fact);
    untouch(row);
  };
  /** These are changed in this line now, over what it showed when the change began: kept from the first change, until it is put back. */
  const changing = (row: EventRowId, draft: { dirty: boolean }, shows: Readonly<Record<string, unknown>>, to: Readonly<Record<string, unknown>> = {}) => {
    if (!draft.dirty) putDown(row);
    for (const [fact, showing] of Object.entries(shows)) {
      seen.typed(fact, showing);
      // `to`: chosen back to what was seen of it, it is not changed here, whatever else of the line is.
      if (fact in to) seen.putBack(fact, to[fact]);
    }
    const parts = Object.keys(shows);
    setTouched((was) => [...was.filter((fact) => !parts.includes(fact)), ...parts]);
  };
  const seenDays = { startOn: e.startOn, endOn: e.endOn };
  /** Each setting the line draws that `to` has another answer for. */
  const settingsMoved = <S extends object>(from: S, to: S) => Object.fromEntries((Object.keys(to) as (keyof S & string)[]).filter((k) => from[k] !== to[k]).map((k) => [k, (settings as unknown as Record<string, unknown>)[k]]));

  // ---- saving
  const rowUnsure = (row: EventRowId) => facts.unsure(...FACTS_OF[row]);
  /** What is chosen in each line now, for an answer that comes back after it was changed again. */
  const chosen: Partial<Record<EventRowId, string>> = {};
  const chosenNow = useRef(chosen);
  useLayoutEffect(() => {
    chosenNow.current = chosen;
  });
  /**
   * Sends one line. What is refused stays chosen, its line stays open, and the screen is read again: what changed elsewhere shows.
   * `lost` is what is said where no answer came. A `send` of null had nothing to send.
   */
  const keep = async (row: EventRowId, room: Room, reset: () => void, send: () => Promise<Answer> | null, words: string = SAVED_WORDS[row], lost: string = FORM_MAY_NOT_HAVE_SAVED) => {
    const sent = chosenNow.current[row];
    setSaving(row);
    setRefused(null);
    let answer: Answer;
    try {
      const going = send();
      // Nothing of the line was changed here: nothing is sent, nothing is called saved, and the line closes over what the club holds.
      if (going === null) {
        setSaving(null);
        return room.cancel();
      }
      answer = await going;
    } catch (thrown) {
      setSaving(null);
      setRefused({ row, says: pressFailure(thrown, lost) });
      return;
    }
    if (!answer.ok) {
      setSaving(null);
      setRefused({ row, says: refusalOf(answer, lost) });
      // The page is read again: of this line, only what a Save would send keeps what was chosen (L3).
      const sends = SEEN_BY[row].filter((fact) => seen.isTyped(fact));
      setTouched((was) => was.filter((fact) => !SEEN_BY[row].includes(fact) || sends.includes(fact)));
      if (!answer.failed) router.refresh();
      return;
    }
    // With the new answer, which the same press brought back: the line never shows the old one again on its way to closing.
    startTransition(() => {
      setSaving(null);
      const says = [words, savedAlready(answer.said)].filter(Boolean).join(" ");
      // Changed again while it was on its way: that is not saved, so it stays in the box.
      if (chosenNow.current[row] !== sent) return room.say(`${says} ${STILL_TO_SAVE}`);
      reset();
      untouch(row);
      room.saved(says);
    });
  };

  /** `saveEvent` puts the event's own course among its courses. Where an answer about those was lost, only `setCourses` settles them. */
  const withOwn = (courseId: string) => (courseId ? inOrder([...now.venues, courseId]) : now.venues);
  /**
   * Was this changed here, and must it be sent? NEVER asked by comparing with what the page shows: once the page is read again (a
   * refusal, a lost answer) a draft still holds the answers it opened with, and one nobody touched would be written over another screen's.
   */
  const moved = (fact: string) => seen.isTyped(fact);
  /**
   * This line's change, and no other. A course sent carries its mode with it; the town and the street go only where they were changed, and
   * the course not at all where they are the whole change (`courseStays`).
   */
  const details = (change: Partial<Pick<Held, "name" | "format" | "playKind" | "place" | "courseMode">> & { courseStays?: boolean }): Promise<Answer> => {
    const { name: called, format, playKind, courseMode } = change;
    const open = courseMode === "open";
    const place = open ? placeOf({ course: "", courseId: "", city: "", address: "" }) : change.place;
    const venue = place && !change.courseStays && {
      course: place.course, courseId: place.courseId, courseMode: open ? "open" : "fixed",
      card: typedCardIsKept({ course: now.venue.course, courseId: now.venue.courseId || null, customPars: now.venue.card.pars, customStrokeIndex: now.venue.card.strokeIndex }, { course: place.course, courseId: place.courseId || null, open })
        ? now.venue.card
        : { pars: "", strokeIndex: "" },
    };
    const city = place && (open || moved("city")) ? { city: place.city } : {};
    const address = place && (open || moved("address")) ? { address: place.address } : {};
    const plain = { ...(called === undefined ? {} : { name: called }), ...(format === undefined ? {} : { format }), ...(playKind === undefined ? {} : { playKind }) };
    const venues = !venue || facts.unsure("venues") ? {} : { venues: withOwn(venue.courseId) };
    return seen.press(
      { sent: { ...plain, ...(venue ? { course: venue } : {}), ...city, ...address }, shown: { course: now.venue, days: seenDays, format: e.format, playerCountMode: e.playerCountMode } },
      (saw) =>
        facts.send({ ...plain, ...(place ? { place: { ...now.place, ...(venue ? { course: venue.course, courseId: venue.courseId } : {}), ...city, ...address } } : {}), ...(venue ? { courseMode: venue.courseMode, venue } : {}), ...venues }, () =>
          saveEvent({ ...plain, ...(venue ? { course: venue.course, courseId: venue.courseId, courseMode: venue.courseMode } : {}), ...city, ...address, saw }),
        ),
    );
  };
  const setCourses = (ids: string[]): Promise<Answer> => facts.send({ venues: inOrder(ids) }, () => setEventCourses(ids));
  /** Only what was changed here: the days not touched, or whether they are settled not asked, stays as the club holds it. */
  const setDays = (start: string, end: string, settled?: { tentative: boolean }): Promise<Answer> | null => {
    const days = moved("days") ? { startOn: start, endOn: end } : undefined;
    const tentative = settled && moved("datesTentative") ? settled.tentative : undefined;
    if (!days && tentative === undefined) return null;
    return seen.press({ sent: { ...(days ? { days } : {}), ...(tentative === undefined ? {} : { datesTentative: tentative }) }, shown: { days: seenDays } }, (saw) =>
      facts.send({ days: { ...(days ? { start, end } : { start: now.days.start, end: now.days.end }), tentative: tentative ?? now.days.tentative } }, () => setTournamentDates(days?.startOn, days?.endOn, tentative, { saw })),
    );
  };
  const setTee = (teeId: string): Promise<Answer> =>
    seen.press({ sent: { tees: { teeId } }, shown: { tees: { teeId: now.teeHeld } } }, (saw) => facts.send({ teeId, teeHeld: teeId }, () => setEventDefaultTee(teeId, { saw })));
  const setMoney = (loc: string, cur: string): Promise<Answer> => facts.send({ money: { loc, cur } }, () => setEventFormatting(loc, cur));

  const keepCourse = async (): Promise<Answer> => {
    const { course: called, courseId, city, address } = courseShown;
    // The town or the street alone: the course was not changed here, so it is not sent, nor are the others taken off.
    const courseStays = (seen.isTyped("city") || seen.isTyped("address")) && !seen.isTyped("course");
    const kept = await details({ place: placeOf({ course: called.trim(), courseId, city, address }), courseMode: "fixed", courseStays });
    if (!kept.ok || courseStays) return kept;
    // Rounds with scores stayed where they were played, so the tournament has both courses now, and `said` says which is where.
    if (kept.roundsKept) return kept;
    // One course is one course: the one it was on is not left behind as a second.
    const only = courseId ? [courseId] : [];
    if (!facts.unsure("venues") && now.venues.every((id) => only.includes(id))) return kept;
    // With no other course named, the old one staying is the whole answer: nothing was changed, so it is a refusal.
    const oldStays = (why: string): Answer => (called.trim() ? { ok: true, said: OLD_COURSE_STAYS(why) } : { ok: false, error: why });
    const moved = await setCourses(only);
    return moved.ok ? kept : oldStays(moved.error ?? "");
  };

  const keepCourses = async (): Promise<Answer> => {
    const { how, picked } = courses.draft;
    if (how === "open") return details({ courseMode: "open" });
    if (where === "open" || facts.unsure("courseMode")) {
      const kept = await details({ courseMode: "fixed", place: now.place });
      if (!kept.ok) return kept;
    }
    const own = e.courseId ? [e.courseId] : [];
    if (how === "several") return setCourses([...own, ...picked]);
    return now.venues.length > 1 || facts.unsure("venues") ? setCourses(own) : { ok: true };
  };

  const keepTees = async ({ teeId, standard: too }: TeesDraft): Promise<Answer> => {
    const kept = await setTee(teeId);
    if (!kept.ok || !too || !tees.course) return kept;
    const { id: courseId } = tees.course;
    const club: Answer = await seen.press({ sent: { standing: { teeId } }, shown: { standing: { teeId: now.standing } } }, (saw) =>
      facts.send({ standing: teeId }, () => setStandingTees(courseId, teeId, { saw })),
    );
    // What the tees press said where a round keeps its own (N6f) is said with the standard too, never dropped by it.
    return club.ok ? { ...club, said: kept.said } : { ok: false, error: TEES_BUT_NOT_STANDARD(refusalOf(club, FORM_MAY_NOT_HAVE_SAVED)) };
  };

  /**
   * One line's settings. Only the answers changed here are sent (nothing, where none was), with what was seen of every answer the line
   * draws: another one changed meanwhile is kept, and said.
   * `whole`: the press speaks for every answer of the line, as "Use the standard" does.
   */
  const setSettings = (of: Partial<Held>, shown: Partial<TournamentSettings>, to: Partial<TournamentSettings>, whole = false): Promise<Answer> | null => {
    const mine = whole ? (Object.keys(to) as Setting[]) : (Object.keys(to) as Setting[]).filter(moved);
    if (mine.length === 0) return null;
    const sent: Partial<TournamentSettings> = Object.fromEntries(mine.map((k) => [k, to[k]]));
    return seen.press({ sent, shown }, (saw) => facts.send(of, () => saveTournamentSettings({ ...sent, saw })));
  };
  const setPolicy = (teePolicy: Held["teePolicy"], whole = false) => setSettings({ teePolicy }, { teePolicy: now.teePolicy }, blockSave({ ...settings, teePolicy }, "tees"), whole);
  const setScores = (to: Held["scores"], whole = false) => setSettings({ scores: to }, now.scores, to, whole);
  const setBoard = (to: Held["board"], whole = false) => setSettings({ board: to }, { leaderboardVisibility: now.board }, blockSave({ ...settings, leaderboardVisibility: to }, "share"), whole);
  const setSignIn = (to: Held["signIn"]) => setSettings({ signIn: to }, now.signIn, blockSave({ ...settings, ...to }, "howIn"));

  /** What the dock does while a line is open. `check` is what this line must hold before anything is sent. */
  const save = (row: EventRowId, draft: { edit: unknown; dirty: boolean; reset: () => void }, send: () => Promise<Answer> | null, check?: () => string | null, words?: string): RowSave => {
    const unsure = rowUnsure(row);
    chosen[row] = JSON.stringify(draft.edit);
    // "Press it again" is said of a press on the shut line: here there is a Save.
    const says = refused?.row === row && refused.says !== PRESS_MAY_NOT_HAVE_SAVED ? refused.says : null;
    return {
      label: SAVE_WORDS[row],
      dirty: draft.dirty || unsure,
      unsure,
      busy: saving === row ? "Saving…" : row === "course" && adding ? "Adding the course…" : null,
      shut: saving === row,
      problem: says ?? (unsure ? FORM_MAY_NOT_HAVE_SAVED : null),
      onSave: (room) => {
        const missing = check?.() ?? null;
        if (missing) setRefused({ row, says: missing });
        else void keep(row, room, draft.reset, send, words);
      },
      onCancel: () => {
        draft.reset();
        putDown(row);
        setRefused(null);
      },
    };
  };

  const picked = courses.draft.picked.length + (e.courseId ? 1 : 0);
  const saves: Record<string, RowSave> = {
    name: save("name", name, () => details({ name: name.draft.trim() }), () => (name.draft.trim() ? null : NAME_IT)),
    date: save("date", date, () => setDays(date.draft.start, date.draft.end || date.draft.start), () => (date.draft.start ? null : NO_FIRST_DAY)),
    // A name still to be typed is not "no course": sent blank it would take every course, and every round's tees, off the event.
    // Nothing of where it is played was changed here, and no answer about it is owed: nothing is sent (L2). A draft made stale by a
    // page read again would otherwise send its course, as it was seen now, over another desk's.
    course: save(
      "course",
      course,
      () => (["course", "city", "address"].some(moved) || rowUnsure("course") ? keepCourse() : null),
      () => (courseShown.select === "__other" && !courseShown.course.trim() ? NAME_THE_COURSE : null),
      courseShown.select === "" ? NO_COURSE_NOW : undefined,
    ),
    tees: save("tees", tee, () => keepTees(tee.draft), () => (tee.draft.teeId ? null : CHOOSE_A_TEE), tee.draft.standard && tees.course ? TEES_AND_STANDARD(tees.course.name) : undefined),
    kind: save("kind", kind, () => details({ playKind: kind.draft })),
    days: save(
      "days",
      more,
      () => setDays(moreShown.days.start, moreShown.many ? moreShown.days.end : moreShown.days.start, { tentative: moreShown.tentative }),
      () => (moreShown.many && moreShown.days.end <= moreShown.days.start ? CHOOSE_LAST_DAY : null),
    ),
    courses: save("courses", courses, keepCourses, () => (courses.draft.how === "several" && picked < 2 ? TWO_COURSES : null)),
    "other-tees": save("other-tees", policy, () => setPolicy(policy.draft)),
    result: save("result", result, () => details({ format: result.draft })),
    scores: save("scores", scores, () => setScores(scoresShown)),
    leaderboard: save("leaderboard", board, () => setBoard(board.draft)),
    "sign-in": save("sign-in", signIn, () => setSignIn(signInShown)),
    money: save("money", money, () => setMoney(money.draft.loc, money.draft.cur)),
  };

  // ---- the editors
  type Where = typeof course.draft;
  const WHERE_HELD = { course: now.venue, city: now.place.city, address: now.place.address };
  /** Where it is played, changed: the course, the town or the street, each only where the change says so. */
  const pickWhere = (to: Where, ...parts: (keyof typeof WHERE_HELD)[]) =>
    choose((v: Where) => {
      changing("course", course, Object.fromEntries(parts.map((part) => [part, WHERE_HELD[part]])), parts.length === 1 ? { city: v.city, address: v.address } : {});
      course.set(v);
    })(to);
  const pickDays = (to: typeof more.draft, part: "days" | "datesTentative") =>
    choose((v: typeof more.draft) => {
      changing("days", more, part === "days" ? { days: seenDays } : { datesTentative: e.datesTentative }, { days: { startOn: v.days.start, endOn: v.many ? v.days.end : v.days.start }, datesTentative: v.tentative });
      more.set(v);
    })(to);
  const pickCourses = (to: typeof courses.draft) =>
    choose((v: typeof courses.draft) => {
      changing("courses", courses, { course: now.venue });
      courses.set(v);
    })(to);
  const pickSignIn = (to: Held["signIn"]) =>
    choose((v: Held["signIn"]) => {
      changing("sign-in", signIn, settingsMoved(signInShown, v), v);
      signIn.set(v);
    })(to);
  const onSelectCourse = (val: string, taken?: { name: string; city: string }) => {
    const found = p.courses.find((c) => c.id === val) ?? (taken ? { id: val, ...taken, address: "" } : null);
    if (val === "__other") pickWhere({ ...courseShown, select: val, course: "", courseId: "" }, "course");
    else if (found) pickWhere({ select: val, course: found.name, courseId: found.id, city: found.city, address: found.address }, "course", "city", "address");
    else pickWhere({ select: "", course: "", courseId: "", city: "", address: "" }, "course", "city", "address");
  };
  const courseEditor = (
    <EventWhere
      offerOpen={false}
      courses={p.courses}
      courseSelect={courseShown.select}
      course={courseShown.course}
      city={courseShown.city}
      address={courseShown.address}
      onSelectCourse={onSelectCourse}
      onBusyChange={setAdding}
      onEnterNew={(called) => pickWhere({ ...courseShown, select: "__other", course: called, courseId: "" }, "course")}
      onCourseName={(v) => pickWhere({ ...courseShown, course: v }, "course")}
      onCity={(v) => pickWhere({ ...courseShown, city: v }, "city")}
      onAddress={(v) => pickWhere({ ...courseShown, address: v }, "address")}
      onPlaceFound={(city, addressIfEmpty) => pickWhere({ ...courseShown, city, address: courseShown.address.trim() ? courseShown.address : addressIfEmpty }, "city", "address")}
    />
  );

  const codes = p.shareHere && usesAccessCodes(settings) && p.rounds.length > 0;
  const links = p.shareHere && settings.leaderboardVisibility === "public" && p.shareToken;
  /** The links and the round codes: here until Home is shown. Each has a press of its own. */
  const sharing =
    links || codes ? (
      <>
        {links && p.shareToken && <ShareLinks shareToken={p.shareToken} canEdit={isAdmin} />}
        {codes && <RoundCodes rounds={p.rounds} eventName={e.name} canEdit={isAdmin} pending={codesPending} run={runCodes} onError={setShareError} />}
        {shareError && (
          <p role="alert" className="cr-note">
            {shareError}
          </p>
        )}
      </>
    ) : null;

  // A choice of one, already in force, is no choice: a Change that opens nothing is a broken promise.
  const teesOffered = tees.choices.length > 1 || (tees.choices.length === 1 && tees.choices[0].id !== tees.value);
  const signInAsked = settings.scoreEntryBy === "players";
  const signInForm = { ...settings, ...signInShown };
  const editors: Record<EventRowId, ReactNode> = {
    name: <NameEditor value={name.draft} onChange={choose((v: string) => {
      changing("name", name, { name: e.name });
      name.set(v);
    })} />,
    date: <DateEditor draft={date.draft} onPick={choose((v: typeof date.draft) => {
      changing("date", date, { days: seenDays });
      date.set(v);
    })} today={p.today} kept={days} stays={stays} many={manyDays(e)} />,
    course: where === "several" || where === "open" ? null : courseEditor,
    tees: teesOffered ? <TeesEditor tees={tees} draft={tee.draft} onPick={choose((v: TeesDraft) => {
      changing("tees", tee, { tees: { teeId: now.teeHeld }, standing: { teeId: now.standing } });
      tee.set(v);
    })} mayKeep={p.mayKeepTees} /> : null,
    kind: <KindEditor value={kind.draft} onPick={choose((v: string) => {
      changing("kind", kind, { playKind: e.playKind });
      kind.set(v);
    })} />,
    days: (
      <DaysEditor
        draft={moreShown.many ? moreShown.days : { ...moreShown.days, end: moreShown.days.start }}
        onPick={(d) => pickDays({ ...moreShown, days: d }, "days")}
        today={p.today}
        kept={days}
        stays={stays}
        many={moreShown.many}
        onMany={(many) => pickDays({ ...moreShown, many }, "days")}
        tentative={moreShown.tentative}
        onTentative={(tentative) => pickDays({ ...moreShown, tentative }, "datesTentative")}
      />
    ),
    courses: (
      <CoursesEditor
        how={courses.draft.how}
        picked={courses.draft.picked}
        own={e.courseId}
        ownName={ownName}
        courses={p.courses}
        addHref={p.addCourseHref}
        dropsOthers={!e.courseId && now.venues.length > 1}
        onHow={(how) => pickCourses({ ...courses.draft, how })}
        onPicked={(ids) => pickCourses({ ...courses.draft, picked: ids })}
      />
    ),
    "other-tees": <OtherTeesEditor value={policy.draft} standard={standard.teePolicy} onPick={choose((v: Held["teePolicy"]) => {
      changing("other-tees", policy, { teePolicy: settings.teePolicy });
      policy.set(v);
    })} />,
    result: <ResultEditor value={result.draft} onPick={choose((v: string) => {
      changing("result", result, { format: e.format });
      result.set(v);
    })} />,
    scores: <ScoresEditor draft={scoresShown} standard={standard} onPick={choose((v: Held["scores"]) => {
      changing("scores", scores, settingsMoved(scoresShown, v), v);
      scores.set(v);
    })} />,
    leaderboard: (
      <LeaderboardEditor value={board.draft} standard={standard.leaderboardVisibility} onPick={choose((v: Held["board"]) => {
      changing("leaderboard", board, { leaderboardVisibility: settings.leaderboardVisibility });
      board.set(v);
    })}>
        {sharing}
      </LeaderboardEditor>
    ),
    "sign-in": (
      <>
        {signInAsked && <EntriesHowIn form={signInForm} strandedCount={p.strandedCount} disabled={false} onPlayerAccess={(v) => pickSignIn({ ...signInShown, playerAccess: v })} />}
        <EntriesWeeklySignUp form={signInForm} saved={settings} asked={p.asksWeekly} disabled={false} onAttendanceMode={(v) => pickSignIn({ ...signInShown, attendanceMode: v })} />
      </>
    ),
    money: <FormattingFields loc={money.draft.loc} cur={money.draft.cur} clubLocale={p.money.clubLocale} clubCurrency={p.money.clubCurrency} disabled={false} onChange={(loc, cur) => choose(money.set)({ loc, cur })} />,
  };

  // ---- which line another screen asked for
  /** The Course line of an event on several courses, or on none of its own, is answered on Courses. */
  const lineFor = (asked: string): EventRowId | null => {
    if (asked === "#courses" && !p.coursesAnchor) return null;
    const row = rowAskedFor(asked);
    const line = row === "course" && editors.course === null ? "courses" : row;
    return line && isAdmin && lockOf(line) === null && editors[line] !== null ? line : null;
  };
  const askedLine = p.asked ? lineFor(p.asked) : null;
  /** No course at all, and publishing waits for one: asked for on arrival, as the tees are once there is a card to choose them from. */
  const courseOwed = where === "unset" && p.marks.course === "required-before-launch";
  const owed: EventRowId | null = !isAdmin ? null : courseOwed && lockOf("course") === null ? "course" : tees.asks && teesOffered ? "tees" : null;
  const arriveOpen = askedLine ? { row: askedLine, focus: true } : owed ? { row: owed, focus: false } : null;

  // ---- the lines
  /** One press that puts the standard back and keeps it at once. */
  const backTo = (row: EventRowId, send: () => Promise<Answer> | null, reset: () => void) => (room: Room) => void keep(row, room, reset, send, SAVED_WORDS[row], PRESS_MAY_NOT_HAVE_SAVED);
  const line = (id: Exclude<EventRowId, "tees">, label: string, question: string, way: ((room: Room) => void) | null = null, press?: RowPress, mark: Mark | null = null) => {
    const face = faces[id];
    return (
      <SetupRow
        id={id}
        label={label}
        value={face.value}
        answer={face.answer || undefined}
        detail={face.detail}
        unsure={rowUnsure(id)}
        mark={mark}
        dflt={face.dflt}
        asks={id === "course" && courseOwed}
        question={question}
        locked={lockOf(id)}
        editor={isAdmin ? editors[id] : id === "leaderboard" ? sharing : null}
        press={isAdmin ? press : id === "leaderboard" && sharing ? { word: "Open", reads: true } : undefined}
        {...(way && isAdmin ? { onUseStandard: way, standardSays: face.standardSays } : { onUseStandard: null })}
      />
    );
  };

  const { press: next } = p.dock;
  // A line that cannot open is never offered: the dock would turn into a Save with no question over it.
  const nextLine = next !== null && "row" in next ? lineFor(next.row) : null;
  const press: DockPress | null = next === null ? null : !("row" in next) ? next : nextLine === null ? null : { label: next.label, onPress: (room) => room.openRow(nextLine) };
  const standing = tees.standard;

  return (
    <div data-event-screen data-event-live={live ? "true" : "false"} data-event-details={locked ? "fixed" : "open"} style={{ minWidth: 0 }}>
      <RoomCard
        kicker={p.band.kicker}
        title="Event details"
        state={p.band.state}
        saves={isAdmin ? saves : {}}
        arriveOpen={arriveOpen}
        lockNotes={notes.map((n) => ({ id: n.id, says: n.says, wayOut: n.wayOut === "correction" ? { says: CORRECTION_BUTTON, onPress: () => setCorrecting(true) } : n.wayOut }))}
        dock={<Dock line={p.dock.line} press={press} refused={refused?.says ?? null} />}
      >
        <LinksOpenLines lineFor={(to) => lineFor(to.searchParams.get("open") ?? to.hash)} />
        {p.correction && (
          <div className="cr-extra">
            <CorrectionOpenLine correction={p.correction} isAdmin={isAdmin} />
          </div>
        )}
        {line("name", "Name", "What is it called?", null, undefined, p.marks.name)}
        {line("date", "Date", "When is it?", null, undefined, p.marks.date)}
        {p.coursesAnchor && <span id="courses" className="ev-place" />}
        {line("course", "Course", "Where is it played?", null, editors.course === null ? { word: "Change", href: "/event?open=courses" } : undefined, p.marks.course)}
        <span id="default-tee" className="ev-place" />
        <SetupRow
          id="tees"
          label="Tees"
          value={tees.value}
          answer={tees.answer}
          detail={tees.detail}
          unsure={rowUnsure("tees")}
          mark={p.marks.tees}
          dflt={tees.dflt}
          asks={tees.asks}
          question={tees.question}
          locked={lockOf("tees")}
          editor={isAdmin ? editors.tees : null}
          press={isAdmin ? (tees.press ?? undefined) : undefined}
          {...(standing && isAdmin && teesOffered
            ? { onUseStandard: backTo("tees", () => setTee(standing.id), tee.reset), standardSays: tees.standardSays }
            : { onUseStandard: null })}
        />
        <Customise title={customiseTitle(register)} holds={CUSTOMISE_HOLDS} opened={CUSTOMISE_OPENED} changed={rows.changed} rows={MORE_ROWS}>
          {line("kind", "Kind", "What kind is this?")}
          {line("days", "Days", "How many days is it?")}
          {line("courses", "Courses", "How many courses?")}
          {line("other-tees", "Other tees", "Who may play other tees?", backTo("other-tees", () => setPolicy(standard.teePolicy, true), policy.reset))}
          {p.roundFormats.length > 0 && line("result", "Result", "How is the overall result decided?")}
          {line("scores", "Scores", "Can players enter scores?", backTo("scores", () => setScores(scoreSettingsOf(standard), true), scores.reset))}
          {line("leaderboard", "Leaderboard", "Who can see the leaderboard?", backTo("leaderboard", () => setBoard(standard.leaderboardVisibility, true), board.reset))}
          {p.howInHere && (signInAsked || p.asksWeekly) && line("sign-in", "Sign-in", "How do players sign in?")}
          {line("money", "Money", "How are dates and money written?", backTo("money", () => setMoney("", ""), money.reset))}
        </Customise>
        <p className="ev-entries" data-entries-door>
          {rows.entries.before}
          <Link href={rows.entries.href}>{rows.entries.name}</Link>
          {rows.entries.after}
        </p>
      </RoomCard>
      <CorrectionDialog scopes={p.locks.filter((l) => l.correctable).map((l) => l.scope)} open={correcting} onClose={() => setCorrecting(false)} />
    </div>
  );
}
