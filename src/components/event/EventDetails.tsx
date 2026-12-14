"use client";
import { startTransition, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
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
  NO_ANSWER_CAME,
  NO_COURSE_NOW,
  OLD_COURSE_STAYS,
  SAVED_WORDS,
  SAVE_WORDS,
  TEES_AND_STANDARD,
  TEES_BUT_NOT_STANDARD,
  TWO_COURSES,
  customiseTitle,
  eventLocks,
  manyDays,
  rowAskedFor,
  type EventDock,
  type EventRowId,
  type EventRows,
  type EventRowsInput,
  type StoredEvent,
} from "@/lib/domain/event-rows";
import type { Mark } from "@/lib/domain/setup-field";
import { pressFailure } from "@/lib/domain/shown-event";
import type { CorrectionFacts, ScopeLock } from "@/lib/domain/tournament-status";
import { usesAccessCodes, type TournamentSettings } from "@/lib/tournament-settings";
import { CORRECTION_BUTTON, CorrectionDialog, CorrectionOpenLine } from "@/components/CommitteeCorrection";
import { useGolfRegister } from "@/components/GolfTermsProvider";
import { FormattingFields } from "@/components/TournamentFormatting";
import { EntriesHowIn, EntriesWeeklySignUp } from "@/components/players/EntriesHowIn";
import { Customise } from "../room/Customise";
import { Dock, type DockPress } from "../room/Dock";
import { RoomCard, useRoom, type Room, type RowSave } from "../room/RoomCard";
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
import "../create/create.css";

export interface EventDetailsProps {
  /** "Set up · step 1 of 5", and "Done", "Now" or null (`eventBand`). */
  band: { kicker: string; state: string | null };
  /** Every line's words (`eventRows`), read by the page from what is stored. */
  rows: EventRows;
  /** The event as it is stored: each line sends the rest of it back as it was. */
  event: StoredEvent;
  /** The details are locked: `saveEvent` would be refused. Why is `locks`. */
  locked: boolean;
  locks: readonly ScopeLock[];
  correction: CorrectionFacts | null;
  /** Why the tees cannot change now (the rounds rule's sentence), or null. */
  teesDoor: string | null;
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

type Answer = { ok: boolean; error?: string; said?: string };

/**
 * A LINK TO A LINE OF THIS CARD OPENS THE LINE: arriving with `#default-tee` (the tees refusal's way out), and a press, while the card
 * is on the screen, on any link to a line of it. Drawn inside the card, because which line is open is the card's.
 */
function LinksOpenLines({ lineFor }: { lineFor: (asked: string) => EventRowId | null }) {
  const room = useRoom();
  const go = useRef<(asked: string) => boolean>(() => false);
  useEffect(() => {
    go.current = (asked) => {
      const row = lineFor(asked);
      if (row) room.openRow(row);
      return row !== null;
    };
  });
  useEffect(() => {
    const here = window.location;
    if (here?.hash) go.current(here.hash);
    const pressed = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank") return;
      const to = new URL(link.href, window.location.href);
      if (to.origin !== window.location.origin || to.pathname !== window.location.pathname) return;
      const asked = to.searchParams.get("open") ?? to.hash;
      if (asked && go.current(asked)) e.preventDefault();
    };
    // Before the link's own press, which would load the page again over an open line.
    document.addEventListener("click", pressed, true);
    return () => document.removeEventListener("click", pressed, true);
  }, []);
  return null;
}

/**
 * EVENT DETAILS, IN THE NEW LOOK (RD-07; behind the Event room's switch): one card with the name, the date, the course and the tees,
 * each answered with its source and one Change, and everything else under the one closed Customise.
 *
 * What each line says is `event-rows.ts`, read from what is stored; what is fixed, and why, is the machine's. This holds only what is
 * being chosen. One line is open at a time (`RoomCard`), and its Save keeps that line alone, through the action the old screen uses
 * for it: the days go through `setTournamentDates`, because they outlive the lock on the details; the name, the course, the kind and
 * the overall result go through `saveEvent`, which is sent everything else as it is stored.
 */
export function EventDetails(p: EventDetailsProps) {
  const { rows, event: e, settings, standard, isAdmin, locked } = p;
  const { faces, tees, where } = rows;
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

  const { notes, lockOf } = eventLocks({ locks: p.locks, teesDoor: p.teesDoor, isAdmin });
  const days = { start: e.startOn, end: e.endOn };
  const stays = datesStayBehindWords({ regDeadline: p.regDeadline, hasKnockout: p.hasKnockout, locale: p.locale });
  const ownName = p.courses.find((c) => c.id === e.courseId)?.name ?? (e.course || (p.venueIds.length === 1 ? (p.courses.find((c) => c.id === p.venueIds[0])?.name ?? "") : ""));

  // ---- what is being chosen, one copy a line
  const name = useDraft(e.name);
  const date = useDraft(daysFromStored(e.startOn, e.endOn));
  const more = useDraft({ days: daysFromStored(e.startOn, e.endOn), many: manyDays(e), tentative: e.datesTentative });
  const course = useDraft({
    select: e.courseId || (e.course === "" ? "" : (p.courses.find((c) => c.name === e.course)?.id ?? "__other")),
    course: e.course,
    courseId: e.courseId,
    city: e.city,
    address: e.address,
  });
  const tee = useDraft<TeesDraft>({ teeId: tees.chosenId, standard: tees.asks && p.mayKeepTees && !tees.standard && tees.course !== null });
  const kind = useDraft(e.playKind);
  const courses = useDraft<{ how: HowMany; picked: string[] }>({ how: where === "several" || where === "open" ? where : "one", picked: p.venueIds.filter((id) => id !== e.courseId) });
  const policy = useDraft(settings.teePolicy);
  const result = useDraft(e.format);
  const scores = useDraft(scoreSettingsOf(settings));
  const board = useDraft(settings.leaderboardVisibility);
  const signIn = useDraft({ playerAccess: settings.playerAccess, attendanceMode: settings.attendanceMode });
  const money = useDraft({ loc: p.money.localeOverride, cur: p.money.currencyOverride });

  /** A new choice: the last refusal was about the one before it. */
  const choose =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setRefused(null);
      set(v);
    };

  // ---- saving
  /** Sends one line. What is refused stays chosen, its line stays open, and the screen is read again: what changed elsewhere shows. */
  const keep = async (row: EventRowId, room: Room, reset: () => void, send: () => Promise<Answer>, words: string = SAVED_WORDS[row]) => {
    setSaving(row);
    setRefused(null);
    let answer: Answer;
    try {
      answer = await send();
    } catch (thrown) {
      setSaving(null);
      setRefused({ row, says: pressFailure(thrown, NO_ANSWER_CAME) });
      return;
    }
    if (!answer.ok) {
      setSaving(null);
      setRefused({ row, says: answer.error ?? "That didn't save." });
      router.refresh();
      return;
    }
    // With the new answer, which the same press brought back: the line never shows the old one again on its way to closing.
    startTransition(() => {
      setSaving(null);
      reset();
      room.saved([words, answer.said].filter(Boolean).join(" "));
    });
  };

  /** The details as they are stored, with this line's change. */
  const details = (change: Partial<Omit<StoredEvent, "startOn" | "endOn" | "dates" | "datesTentative" | "playKind">> & { playKind?: string }): Promise<Answer> =>
    saveEvent({ name: e.name, format: e.format, course: e.course, courseId: e.courseId, courseMode: e.courseMode, city: e.city, address: e.address, playerCountMode: e.playerCountMode, ...change });

  const keepCourse = async (): Promise<Answer> => {
    const { course: called, courseId, city, address } = course.draft;
    const kept = await details({ course: called.trim(), courseId, city, address, courseMode: "fixed" });
    if (!kept.ok) return kept;
    // One course is one course: the one it was on is not left behind as a second.
    const now = courseId ? [courseId] : [];
    if (p.venueIds.every((id) => now.includes(id))) return kept;
    // With no other course named, the old one staying is the whole answer: nothing was changed, so it is a refusal.
    const oldStays = (why: string): Answer => (called.trim() ? { ok: true, said: OLD_COURSE_STAYS(why) } : { ok: false, error: why });
    try {
      const moved = await setEventCourses(now);
      return moved.ok ? kept : oldStays(moved.error ?? "");
    } catch (thrown) {
      return oldStays(pressFailure(thrown, "Change it on Courses, under Customise."));
    }
  };

  const keepCourses = async (): Promise<Answer> => {
    const { how, picked } = courses.draft;
    if (how === "open") return details({ courseMode: "open", course: "", courseId: "", city: "", address: "" });
    if (where === "open") {
      const kept = await details({ courseMode: "fixed" });
      if (!kept.ok) return kept;
    }
    const own = e.courseId ? [e.courseId] : [];
    if (how === "several") return setEventCourses([...own, ...picked]);
    return p.venueIds.length > 1 ? setEventCourses(own) : { ok: true };
  };

  const keepTees = async ({ teeId, standard: too }: TeesDraft): Promise<Answer> => {
    const kept = await setEventDefaultTee(teeId);
    if (!kept.ok || !too || !tees.course) return kept;
    try {
      const club = await setStandingTees(tees.course.id, teeId);
      return club.ok ? club : { ok: false, error: TEES_BUT_NOT_STANDARD(club.error ?? "") };
    } catch (thrown) {
      return { ok: false, error: TEES_BUT_NOT_STANDARD(pressFailure(thrown, NO_ANSWER_CAME)) };
    }
  };

  const settingsTo = (change: Partial<TournamentSettings>): Promise<Answer> => saveTournamentSettings(change);

  /** What the dock does while a line is open. `check` is what this line must hold before anything is sent. */
  const save = (row: EventRowId, draft: { dirty: boolean; reset: () => void }, send: () => Promise<Answer>, check?: () => string | null, words?: string): RowSave => ({
    label: SAVE_WORDS[row],
    dirty: draft.dirty,
    busy: saving === row ? "Saving…" : row === "course" && adding ? "Adding the course…" : null,
    problem: refused?.row === row ? refused.says : null,
    onSave: (room) => {
      const missing = check?.() ?? null;
      if (missing) setRefused({ row, says: missing });
      else void keep(row, room, draft.reset, send, words);
    },
    onCancel: () => {
      draft.reset();
      setRefused(null);
    },
  });

  const picked = courses.draft.picked.length + (e.courseId ? 1 : 0);
  const saves: Record<string, RowSave> = {
    name: save("name", name, () => details({ name: name.draft.trim() }), () => (name.draft.trim() ? null : NAME_IT)),
    date: save("date", date, () => setTournamentDates(date.draft.start, date.draft.end || date.draft.start, e.datesTentative), () => (date.draft.start ? null : NO_FIRST_DAY)),
    // A name still to be typed is not "no course": sent blank it would take every course, and every round's tees, off the event.
    course: save("course", course, keepCourse, () => (course.draft.select === "__other" && !course.draft.course.trim() ? NAME_THE_COURSE : null), course.draft.select === "" ? NO_COURSE_NOW : undefined),
    tees: save("tees", tee, () => keepTees(tee.draft), () => (tee.draft.teeId ? null : CHOOSE_A_TEE), tee.draft.standard && tees.course ? TEES_AND_STANDARD(tees.course.name) : undefined),
    kind: save("kind", kind, () => details({ playKind: kind.draft })),
    days: save(
      "days",
      more,
      () => setTournamentDates(more.draft.days.start, more.draft.many ? more.draft.days.end : more.draft.days.start, more.draft.tentative),
      () => (more.draft.many && more.draft.days.end <= more.draft.days.start ? CHOOSE_LAST_DAY : null),
    ),
    courses: save("courses", courses, keepCourses, () => (courses.draft.how === "several" && picked < 2 ? TWO_COURSES : null)),
    "other-tees": save("other-tees", policy, () => settingsTo(blockSave({ ...settings, teePolicy: policy.draft }, "tees"))),
    result: save("result", result, () => details({ format: result.draft })),
    scores: save("scores", scores, () => settingsTo(scores.draft)),
    leaderboard: save("leaderboard", board, () => settingsTo(blockSave({ ...settings, leaderboardVisibility: board.draft }, "share"))),
    "sign-in": save("sign-in", signIn, () => settingsTo(blockSave({ ...settings, ...signIn.draft }, "howIn"))),
    money: save("money", money, () => setEventFormatting(money.draft.loc, money.draft.cur)),
  };

  // ---- the editors
  const onSelectCourse = (val: string, taken?: { name: string; city: string }) => {
    const found = p.courses.find((c) => c.id === val) ?? (taken ? { id: val, ...taken, address: "" } : null);
    if (val === "__other") choose(course.set)({ ...course.draft, select: val, course: "", courseId: "" });
    else if (found) choose(course.set)({ select: val, course: found.name, courseId: found.id, city: found.city, address: found.address });
    else choose(course.set)({ select: "", course: "", courseId: "", city: "", address: "" });
  };
  const courseEditor = (
    <EventWhere
      offerOpen={false}
      courses={p.courses}
      courseSelect={course.draft.select}
      course={course.draft.course}
      city={course.draft.city}
      address={course.draft.address}
      onSelectCourse={onSelectCourse}
      onBusyChange={setAdding}
      onEnterNew={(called) => choose(course.set)({ ...course.draft, select: "__other", course: called, courseId: "" })}
      onCourseName={(v) => choose(course.set)({ ...course.draft, course: v })}
      onCity={(v) => choose(course.set)({ ...course.draft, city: v })}
      onAddress={(v) => choose(course.set)({ ...course.draft, address: v })}
      onPlaceFound={(city, addressIfEmpty) => choose(course.set)({ ...course.draft, city, address: course.draft.address.trim() ? course.draft.address : addressIfEmpty })}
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
  const signInForm = { ...settings, ...signIn.draft };
  const editors: Record<EventRowId, ReactNode> = {
    name: <NameEditor value={name.draft} onChange={choose(name.set)} />,
    date: <DateEditor draft={date.draft} onPick={choose(date.set)} today={p.today} kept={days} stays={stays} many={manyDays(e)} />,
    course: where === "several" || where === "open" ? null : courseEditor,
    tees: teesOffered ? <TeesEditor tees={tees} draft={tee.draft} onPick={choose(tee.set)} mayKeep={p.mayKeepTees} /> : null,
    kind: <KindEditor value={kind.draft} onPick={choose(kind.set)} />,
    days: (
      <DaysEditor
        draft={more.draft.many ? more.draft.days : { ...more.draft.days, end: more.draft.days.start }}
        onPick={(d) => choose(more.set)({ ...more.draft, days: d })}
        today={p.today}
        kept={days}
        stays={stays}
        many={more.draft.many}
        onMany={(many) => choose(more.set)({ ...more.draft, many })}
        tentative={more.draft.tentative}
        onTentative={(tentative) => choose(more.set)({ ...more.draft, tentative })}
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
        dropsOthers={!e.courseId && p.venueIds.length > 1}
        onHow={(how) => choose(courses.set)({ ...courses.draft, how })}
        onPicked={(ids) => choose(courses.set)({ ...courses.draft, picked: ids })}
      />
    ),
    "other-tees": <OtherTeesEditor value={policy.draft} standard={standard.teePolicy} onPick={choose(policy.set)} />,
    result: <ResultEditor value={result.draft} onPick={choose(result.set)} />,
    scores: <ScoresEditor draft={scores.draft} standard={standard} onPick={choose(scores.set)} />,
    leaderboard: (
      <LeaderboardEditor value={board.draft} standard={standard.leaderboardVisibility} onPick={choose(board.set)}>
        {sharing}
      </LeaderboardEditor>
    ),
    "sign-in": (
      <>
        {signInAsked && <EntriesHowIn form={signInForm} strandedCount={p.strandedCount} disabled={false} onPlayerAccess={(v) => choose(signIn.set)({ ...signIn.draft, playerAccess: v })} />}
        <EntriesWeeklySignUp form={signInForm} saved={settings} asked={p.asksWeekly} disabled={false} onAttendanceMode={(v) => choose(signIn.set)({ ...signIn.draft, attendanceMode: v })} />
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
  const backTo = (row: EventRowId, send: () => Promise<Answer>, reset: () => void) => (room: Room) => void keep(row, room, reset, send);
  const line = (id: Exclude<EventRowId, "tees">, label: string, question: string, way: ((room: Room) => void) | null = null, press?: RowPress, mark: Mark | null = null) => {
    const face = faces[id];
    return (
      <SetupRow
        id={id}
        label={label}
        value={face.value}
        answer={face.answer || undefined}
        detail={face.detail}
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
        <LinksOpenLines lineFor={lineFor} />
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
          mark={p.marks.tees}
          dflt={tees.dflt}
          asks={tees.asks}
          question={tees.question}
          locked={lockOf("tees")}
          editor={isAdmin ? editors.tees : null}
          press={isAdmin ? (tees.press ?? undefined) : undefined}
          {...(standing && isAdmin && teesOffered
            ? { onUseStandard: backTo("tees", () => setEventDefaultTee(standing.id), tee.reset), standardSays: tees.standardSays }
            : { onUseStandard: null })}
        />
        <Customise title={customiseTitle(register)} holds={CUSTOMISE_HOLDS} opened={CUSTOMISE_OPENED} changed={rows.changed} rows={MORE_ROWS}>
          {line("kind", "Kind", "What kind is this?")}
          {line("days", "Days", "How many days is it?")}
          {line("courses", "Courses", "How many courses?")}
          {line("other-tees", "Other tees", "Who may play other tees?", backTo("other-tees", () => settingsTo({ teePolicy: standard.teePolicy }), policy.reset))}
          {p.roundFormats.length > 0 && line("result", "Result", "How is the overall result decided?")}
          {line("scores", "Scores", "Can players enter scores?", backTo("scores", () => settingsTo(scoreSettingsOf(standard)), scores.reset))}
          {line("leaderboard", "Leaderboard", "Who can see the leaderboard?", backTo("leaderboard", () => settingsTo({ leaderboardVisibility: standard.leaderboardVisibility }), board.reset))}
          {p.howInHere && (signInAsked || p.asksWeekly) && line("sign-in", "Sign-in", "How do players sign in?")}
          {line("money", "Money", "How are dates and money written?", backTo("money", () => setEventFormatting("", ""), money.reset))}
        </Customise>
      </RoomCard>
      <CorrectionDialog scopes={p.locks.filter((l) => l.correctable).map((l) => l.scope)} open={correcting} onClose={() => setCorrecting(false)} />
    </div>
  );
}
