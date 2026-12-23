"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { overCapacity } from "@/lib/registration";
import { saveEvent, applyManualCount, setTournamentDates } from "@/app/actions/tournament";
import { DEFAULT_LOCALE } from "@/lib/domain/locale";
import FieldInfo from "@/components/FieldInfo";
import { Icon } from "./Icon";
import { EventWhat } from "./event/EventWhat";
import { EventWhen } from "./event/EventWhen";
import { datesStayBehindWords } from "@/lib/domain/dates-stay-behind";
import { onlyDays, useEventDays } from "./event/use-event-days";
import { EventWhere, type CourseOption } from "./event/EventWhere";
import { useCaughtUp } from "./useAction";
import { useSeenFigures } from "./useStoredFacts";
import { SeenLine } from "./SeenLine";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { typedCardIsKept } from "@/lib/courses";
import { StickySave } from "./StickySave";
import { overallResultLabel } from "@/lib/domain/overall-result";
import { bringIntoView } from "@/lib/bring-into-view";
import { inWords } from "@/lib/press-in-words";
import Link from "@/components/RoomLink";

/** What the club holds of each decision on Event details, as stored (`stored`). */
export interface EventStored {
  course: string;
  courseId: string;
  courseMode: string;
  /** The event's own card, as stored (JSON text). */
  card?: { pars: string; strokeIndex: string };
  startOn: string;
  endOn: string;
  format: string;
  playerCountMode: string;
}

/** The fact each box of the form is (D19-UNTOUCHED-BOX): the course's id, name and mode are one choice. */
const FACT_OF: Partial<Record<keyof EventForm, string>> = {
  name: "name", playKind: "playKind", datesTentative: "datesTentative", format: "format", course: "course", courseId: "course",
  courseMode: "course", city: "city", address: "address", playerCountMode: "playerCountMode",
};
/** The boxes that follow the club when nobody here changed them (the days follow by `useEventDays`). */
const FOLLOWS = ["name", "playKind", "datesTentative", "format", "course", "courseId", "courseMode", "city", "address", "playerCountMode"] as const;

interface EventForm {
  name: string;
  /** Outing, charity day, league… — copy only. See domain/play-kind.ts. */
  playKind: string;
  /** The first and last day played, `yyyy-mm-dd`. The stored truth. */
  startOn: string;
  endOn: string;
  /** Those dates as a sentence, derived from them — never typed. */
  dates: string;
  /** Whether the club has fixed those dates, or is still proposing them. */
  datesTentative: boolean;
  format: string;
  course: string;
  /** The club course this points at, or "" — see the note on Event.courseId. */
  courseId: string;
  courseMode: string;
  city: string;
  address: string;
  regDeadline: string;
  /** First day entries are taken (ISO), or "". */
  regOpens: string;
  capacity: number;
  playerCountMode: string;
  manualPlayerCount: number;
}

/**
 * THE DATES THIS SCREEN WRITES, IN THE CLUB'S OWN CONVENTIONS.
 *
 * These were four hardcoded `"en-US"` calls and a hand-assembled range, so a
 * club in Surrey typing 14 and 16 May got "May 14–16, 2026" written into
 * `Event.dates` — and because that column is free text, the American shape was
 * then the stored data rather than a rendering of it, on every screen and on
 * the public board.
 *
 * The hand-built range is gone with them. `Intl.formatRange` is the only thing
 * that knows where each locale puts the dash and which parts it will drop:
 * English collapses the repeated month, German does not, Japanese leads with
 * the year. A range assembled by hand is correct in the language it was
 * written in and nowhere else, which is precisely how this one was American
 * without anybody deciding it should be.
 */

export function EventSetupClient({
  initial,
  playersCount,
  courses,
  roundFormats = [],
  locale = DEFAULT_LOCALE,
  today,
  hasKnockout,
  locked = false,
  fieldCap = null,
  stored,
}: {
  /**
   * What the club holds of each decision on this form, as stored (D19-UNTOUCHED-BOX): the course with the event's own card, the
   * days, the format, how the field is counted. `initial` may show a venue the event only inherits; a press says what was SEEN of
   * the stored one. Absent (a test), the decisions are taken from `initial` and the card is not said.
   */
  stored?: EventStored;
  /**
   * The plan's field cap where one is enforced (`fieldCapFor`) — ten on Free
   * for a club on the published terms, null otherwise. The save stores at most
   * this, so the field says so rather than handing back a smaller number.
   */
  fieldCap?: number | null;
  /** The playing rounds' formats, so the summary can say "Stableford points" (`overallResultLabel`). */
  roundFormats?: string[];
  /**
   * Setup is locked. `saveEvent` and `applyManualCount` refuse a locked
   * tournament by THROWING, so "Save event" on a live tournament took the page
   * down to "Application error" (walked 2026-09-27). Their buttons follow the
   * lock; the dates keep their own save, which is not behind it.
   */
  locked?: boolean;
  initial: EventForm;
  playersCount: number;
  courses: CourseOption[];
  /**
   * How this club writes a date, resolved by the page from the club and this
   * tournament's own override. See domain/locale.ts.
   *
   * Defaults to US English rather than to the browser's, because the dates
   * this screen writes go into `Event.dates` — a free-text column read by
   * every other screen and by the public board. A default that varied by
   * whoever was typing would make the stored value depend on the laptop.
   */
  locale?: string;
  /** The club's day, passed in: a day long gone is asked about beside its box (`yearCheck`). */
  today: string;
  /** The event holds a knockout: its play-by dates stay when the days move, and the screen says so. */
  hasKnockout: boolean;
}) {
  const [f, setF] = useState<EventForm>(initial);
  /**
   * ONLY WHAT WAS CHANGED HERE IS SENT (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026). Each fact the person
   * changes is marked, with what the club held of it as this screen showed it (`saw`); Save event sends those facts alone, and the
   * figures seen of every decision, so a course or days another organizer saved meanwhile are kept (and said), never put back, and a
   * decision changed over one nobody here saw is refused once in words. `known`: what the club said yes to, until the screen
   * catches up with it.
   */
  const seen = useSeenFigures();
  const held: EventStored = stored ?? {
    course: initial.course, courseId: initial.courseId, courseMode: initial.courseMode,
    startOn: initial.startOn, endOn: initial.endOn, format: initial.format, playerCountMode: initial.playerCountMode,
  };
  const [known, setKnown] = useState<Partial<EventStored>>({});
  const heldNow: EventStored = { ...held, ...known };
  const shownOf = (fact: string): unknown =>
    fact === "course"
      ? { course: heldNow.course, courseId: heldNow.courseId, courseMode: heldNow.courseMode, ...(heldNow.card ? { card: heldNow.card } : {}) }
      : fact === "days"
        ? { startOn: heldNow.startOn, endOn: heldNow.endOn }
        : fact === "format" || fact === "playerCountMode"
          ? heldNow[fact]
          : null;
  const typing = (...facts: string[]) => {
    for (const fact of facts) seen.typed(fact, shownOf(fact));
  };
  /** A refusal said by the club because something here was changed over a figure another screen changed: information (rule 6). */
  const [seenWords, setSeenWords] = useState<string | null>(null);
  // Captions below are real <label>s for their controls (a screen reader said
  // an unnamed "edit text" for the name, dates, course and deadline).
  const fid = useId();
  const [manualTarget, setManualTarget] = useState(initial.manualPlayerCount);
  /** Scored matches a resize would destroy, once the action refuses. */
  const [resizeScored, setResizeScored] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  /** A refused "Save event", said beside it. */
  const [saveError, setSaveError] = useState("");
  // The button reflects real dirty state against the last-saved snapshot,
  // not a timed flash — it only reads "Save event" when something has
  // actually changed since the last save (or since load).
  const [savedSnapshot, setSavedSnapshot] = useState<EventForm>(initial);
  // And after a save whose answer never came, the form OWES the club what it sent (`seen.unsure`): "unchanged" from the last
  // snapshot is not what the club holds, so a figure put back is still to be saved (the Golf Product Lead's ruling of 23 Dec, R6).
  const isDirty = JSON.stringify(f) !== JSON.stringify(savedSnapshot) || seen.unsure();

  // Course selector: a preset name, "__other" (manual entry), "__open" (no
  // fixed course), or "" (none yet). The open mode is checked first because
  // it is the one case with no course name to recognise — reading the name
  // alone would show it as "no course selected yet" and quietly lose it.
  /**
   * Which row the picker starts on — an id now, not a name.
   *
   * Open mode is read first because it is the one case with no course to
   * recognise; reading the name alone showed it as "nothing selected yet"
   * and quietly lost it. Then the stored id. A tournament saved before this
   * column existed has no id, so its NAME is matched once to find the row —
   * that is the migration path for anything the backfill could not resolve,
   * and it costs nothing to keep.
   */
  const byName = new Map(courses.map((c) => [c.name, c.id]));
  const initialSelect =
    initial.courseMode === "open"
      ? "__open"
      : initial.courseId
        ? initial.courseId
        : initial.course === ""
          ? ""
          : (byName.get(initial.course) ?? "__other");
  const [courseSelect, setCourseSelect] = useState(initialSelect);
  /**
   * The dates save on their own — see the button below the field for why.
   * Tracked separately so "unsaved dates" is not confused with "unsaved
   * everything else", which is what the sticky bar is about.
   */
  const [savedDates, setSavedDates] = useState({
    startOn: initial.startOn,
    endOn: initial.endOn,
    datesTentative: initial.datesTentative,
  });
  const [datesPending, startDatesTransition] = useTransition();
  const datesDirty =
    f.startOn !== savedDates.startOn ||
    f.endOn !== savedDates.endOn ||
    f.datesTentative !== savedDates.datesTentative ||
    seen.unsure("days");

  const set = <K extends keyof EventForm>(k: K, v: EventForm[K]) => {
    const fact = FACT_OF[k];
    if (fact) typing(fact);
    setF((prev) => ({ ...prev, [k]: v }));
  };

  /**
   * THE DATES, AS DATES (2026-09-19). The picker used to write only a display
   * string into `f.dates` and keep the ISO values in local state that was
   * thrown away on reload — so the app held a sentence and nothing that could
   * be sorted, grouped or compared. `startOn`/`endOn` are now the stored
   * truth and this is filled from them; `f.dates` is derived for screens.
   *
   * A row saved before those columns existed opens with empty pickers and its
   * old sentence still showing, because "Spring meeting, first week" cannot be
   * reverse-parsed and is the only record of when that tournament was played.
   */
  const days = useEventDays(initial, locale, setF);
  /**
   * A BOX NOBODY TYPED IN FOLLOWS THE CLUB (D19-UNTOUCHED-BOX, rule 1): when the screen is drawn again with a figure another screen
   * saved, a fact not changed here takes it, and so does what the form counts as saved.
   */
  const drawnWith = useRef({ initial, held });
  const storedKey = JSON.stringify([initial, held]);
  useEffect(() => {
    const was = drawnWith.current;
    drawnWith.current = { initial, held };
    setKnown((k) => (Object.keys(k).length ? {} : k));
    const moved = (FOLLOWS as readonly (keyof EventForm)[]).filter((k) => !seen.isTyped(FACT_OF[k] ?? k) && was.initial[k] !== initial[k]);
    if (moved.length > 0) {
      const now = Object.fromEntries(moved.map((k) => [k, initial[k]])) as Partial<EventForm>;
      setF((prev) => ({ ...prev, ...now }));
      setSavedSnapshot((prev) => ({ ...prev, ...now }));
      if (moved.includes("courseId") || moved.includes("course") || moved.includes("courseMode")) setCourseSelect(initialSelect);
    }
    if (!seen.isTyped("days") && (was.initial.startOn !== initial.startOn || was.initial.endOn !== initial.endOn)) {
      days.keep({ ...initial, startOn: f.startOn, endOn: f.endOn }, initial);
      setSavedDates((prev) => ({ ...prev, startOn: initial.startOn, endOn: initial.endOn }));
      setSavedSnapshot((prev) => ({ ...prev, ...onlyDays(initial) }));
    }
    // Only a screen drawn with other figures; what was typed here stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey]);
  /** What the last save of the days said: a refusal, or what happened to the rounds. Said beside the button that was pressed. */
  const [datesSaid, setDatesSaid] = useState<{ refused: boolean; words: string } | null>(null);
  /** What "Save event" said about the rounds, when the days moved with it. */
  const [saveSaid, setSaveSaid] = useState("");
  /**
   * One choice writes both fields.
   *
   * The id is what was picked; the name is that course's name kept beside
   * it, because `resolveCourse` and a dozen screens still resolve a card by
   * name. Set together and never separately, so they cannot come to
   * disagree — the failure that makes two sources of truth worse than one.
   */
  /**
   * A course from the search is being added. Save waits for it: until it is
   * in, nothing is chosen, and saving in that second stored the tournament
   * with no course while the box still showed the name typed (2026-10-04).
   */
  const [courseAdding, setCourseAdding] = useState(false);

  const onSelectCourse = (val: string, taken?: { name: string; city: string }) => {
    typing("course", "city", "address");
    setCourseSelect(val);
    if (val === "") {
      setF((prev) => ({ ...prev, course: "", city: "", address: "", courseId: "", courseMode: "fixed" }));
    } else if (val === "__open") {
      // Deliberately clears the venue: an open tournament has no course
      // until a card is entered, and a stale name here would score every
      // match against a venue nobody played.
      setF((prev) => ({ ...prev, course: "", city: "", address: "", courseId: "", courseMode: "open" }));
    } else if (val === "__other") {
      // Typed in by hand, so there is no club course to point at.
      setF((prev) => ({ ...prev, course: "", courseId: "", courseMode: "fixed" }));
    } else {
      /**
       * A COURSE FOUND BY SEARCH IS NOT IN `courses` — the list was read when
       * the page loaded and the course was imported a moment ago. This looked
       * only there, found nothing and set nothing, so the box showed the
       * course, "Save event" stayed greyed as "Saved", and the tournament had
       * no venue: a new club's first act, silently dropped (found by the
       * organizer e2e spec, 2026-10-04). The picker hands over the name now.
       */
      const c = courses.find((x) => x.id === val) ?? (taken ? { id: val, ...taken, address: "" } : null);
      if (c) {
        setF((prev) => ({
          ...prev,
          course: c.name,
          city: c.city,
          address: c.address,
          courseId: c.id,
          courseMode: "fixed",
        }));
      }
    }
  };

  /**
   * MORE PEOPLE CONFIRMED THAN THE FIELD HOLDS, said on the screen that sets
   * the number.
   *
   * The summary printed "Capacity 32 players" and "Confirmed 33" one line
   * apart and drew no conclusion, so the fact sat in plain sight as two
   * unrelated numbers. `RegistrationClient` has said it out loud for a while —
   * "33 of 32 capacity · 1 over" — under a comment about the organizer
   * drawing a tee sheet for thirty-two and thirty-three people arriving.
   *
   * And that screen's own remedy is a link reading "change on Tournament
   * details", which sent somebody here: to the one screen holding both numbers
   * and the field that fixes it, and the only one that did not mention the
   * problem.
   *
   * Through `overCapacity` rather than `playersCount > f.capacity`, because a
   * cap of zero means UNLIMITED and a second copy of that rule is how one of
   * them ends up reporting a 40-player open event as eight over.
   */
  const over = overCapacity(f.capacity, playersCount);
  const summary = [
    /**
     * "Overall result", not "Format" — the name the control on this same
     * screen now uses.
     *
     * This row read "Format", which is the word that was taken OFF that
     * control precisely because every round also has one. So the card asked
     * the question under one name and then summarised the answer under the
     * old one, a few inches apart.
     */
    { k: "Overall result", v: overallResultLabel(f.format, roundFormats) },
    { k: "Course", v: f.courseMode === "open" ? "Players choose" : f.course || "—" },
    // The field the plan actually lets in: an open or larger field on a capped
    // plan holds the cap, and the summary says so rather than "Open".
    {
      k: "Capacity",
      v:
        fieldCap !== null && (f.capacity <= 0 || f.capacity > fieldCap)
          ? `${fieldCap} players (your plan's limit)`
          : f.capacity > 0
            ? `${f.capacity} players`
            : "Open / unlimited",
    },
    {
      k: "Confirmed",
      v: `${playersCount}`,
      // Named on the row that carries the number it contradicts, not as a
      // banner somewhere else on the screen.
      note: over > 0 ? `${over} over the field` : "",
    },
    { k: "Player count", v: f.playerCountMode === "manual" ? "Manual target" : "From registrations" },
  ];

  return (
    <div className="page-split" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
      <div className="card elev-sm" style={{ gap: 12 }}>
        <span className="card-kicker">Tournament identity</span>
        <EventWhat
          name={f.name}
          playKind={f.playKind}
          onName={(v) => set("name", v)}
          onPlayKind={(v) => set("playKind", v)}
        />
        <EventWhen
          playKind={f.playKind}
          label={f.dates}
          startOn={f.startOn}
          endOn={f.endOn}
          tentative={f.datesTentative}
          dirty={datesDirty}
          saving={datesPending}
          onStart={(v) => {
            typing("days");
            days.onStart(v);
          }}
          onEnd={(v) => {
            typing("days");
            days.onEnd(v);
          }}
          said={datesSaid}
          today={today}
          stays={datesStayBehindWords({ regDeadline: initial.regDeadline, hasKnockout, locale })}
          kept={{ start: initial.startOn, end: initial.endOn }}
          onTentative={(v) => set("datesTentative", v)}
          onSaveDates={() =>
            startDatesTransition(async () => {
              setDatesSaid(null);
              setSaveSaid("");
              const sent = f;
              // The days decide the event: the hook hands the door what the person saw of them (D19-UNTOUCHED-BOX), and hears the answer.
              const result: Awaited<ReturnType<typeof setTournamentDates>> = await seen.press(
                // As the club will hold them: a blank last day is a one-day event, no first day is no days (`daysToKeep`).
                {
                  sent: { days: sent.startOn ? { startOn: sent.startOn, endOn: sent.endOn || sent.startOn } : { startOn: "", endOn: "" } },
                  shown: { days: shownOf("days") },
                },
                (saw) => setTournamentDates(sent.startOn, sent.endOn, sent.datesTentative, { saw }),
              );
              if (!result.ok || !result.kept) {
                setDatesSaid({ refused: true, words: result.error ?? "Those dates weren't saved. Try again." });
                return;
              }
              setKnown((was) => ({ ...was, startOn: result.kept!.startOn, endOn: result.kept!.endOn }));
              // The boxes, the sentence and "what is stored" all take what the SERVER kept, never what was sent.
              const kept = onlyDays(result.kept);
              days.keep(sent, kept);
              setSavedDates({ startOn: kept.startOn, endOn: kept.endOn, datesTentative: sent.datesTentative });
              setSavedSnapshot((prev) => ({ ...prev, ...kept, datesTentative: sent.datesTentative }));
              if (result.said) setDatesSaid({ refused: false, words: result.said });
            })
          }
        />

        {/* Neither of the two questions below is IDENTITY, and both used to sit
            under that heading — "Scoring" beside the dates, and "How do people
            play?" straight after it. A name and a date say which tournament
            this is; match-versus-stroke and singles-versus-sides say what kind
            of golf it is. Somebody looking for either would not look under
            "Tournament identity", and the file already carries the scar of that
            confusion: the comment below records "Scoring" being renamed from
            "Format" for the same reason. */}
        {/* "THE KIND OF GOLF" is what this heading used to say, and it was the
            other half of the confusion Ajay reported: it names what the ROUNDS
            decide. The label under it said "Scoring", which is no better — a
            round has a scoring basis too.

            It went Format → Scoring because every round also has a format, and
            then "How the overall result is decided" because every round also
            has scoring. SINCE 14 DEC 2026 IT DECIDES NO RESULT: which rounds
            make the total, and whether cards or match points decide, are read
            off the rounds (`overallRounds`, `decidedBy`), so the same rounds
            have the same winner whichever is picked. The words under the
            question say that rather than what it used to do. */}
        <span className="card-kicker" style={{ marginTop: 8, borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>How the tournament is decided</span>
        <div>
          <div className="field">
            <span className="field-caption">
              Overall result
              <FieldInfo label="overall result">
                <p>
                  The <b>rounds decide who wins</b>, whichever you pick here: the total of the cards
                  where a medal or a Stableford was played last, the match points where singles
                  matches were.
                </p>
                <p>
                  In a <i>season</i> it is the way most of its rounds are scored, counting the ones
                  still to play, so a match-play league that runs one medal night is still decided
                  on match points.
                </p>
                <p>
                  This names the result here and when you publish. What each round <i>plays</i>{" "}
                  (four-ball, foursomes, a scramble, Stableford) is set per round on Rounds &amp;
                  formats, and can differ from one round to the next.
                </p>
              </FieldInfo>
            </span>
            {/* ASKED ONLY ONCE THERE IS A ROUND (setup audit item 6, 5 Nov).
                With no rounds the answer was overwritten by the first one
                (`addStage` decides a round with no opponents on strokes), so
                the secretary watched their choice change underneath them. A
                choice made with rounds in place is never overwritten. */}
            {roundFormats.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Decided by your first round: a medal or Stableford round makes this stroke play; a head-to-head
                first round leaves it as it is, match play to begin with. Add rounds on Rounds &amp; formats; you can change it here afterwards.
              </p>
            ) : (
              <div className="seg">
                <label className="seg-opt"><input type="radio" name="fmt" checked={f.format === "match"} onChange={() => set("format", "match")} />Match play</label>
                <label className="seg-opt"><input type="radio" name="fmt" checked={f.format === "stroke"} onChange={() => set("format", "stroke")} />Stroke play</label>
              </div>
            )}
          </div>
        </div>

        {/* "How do people play?" — individually, in pairs, in teams — USED TO
            STAND HERE, and it is gone rather than moved.

            It was the second of the two questions that made this screen read
            as though it decided how the golf is played, which is the confusion
            this change is about: an organizer answered it, reasonably believed
            they had said what the tournament plays, and never went to Rounds &
            formats, where it actually lives.

            Its own help text conceded the point — "a starting point, not a
            rule", and "team golf lives on the round, not the tournament,
            because it genuinely changes: a member-guest plays four-ball on
            Saturday and foursomes on Sunday". A setting that describes itself
            that way is a default wearing a decision, and the two things it fed
            are both better read from the rounds:

              a new round's format     now repeats the PREVIOUS round's, which
                                       is what a club does. Both add-a-round
                                       screens require a format anyway, so this
                                       was already only a backstop.
              Teams & pairs in the nav now appears when a round HAS a team
                                       format — the fact it was standing in for.

            `Event.sideStyle` is left in the schema and no longer written.
            Dropping a column is a migration; this change is about what the
            screen asks. */}
        <span className="card-kicker" style={{ marginTop: 8, borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>Venue</span>
        <EventWhere
          courses={courses}
          courseSelect={courseSelect}
          course={f.course}
          city={f.city}
          address={f.address}
          onSelectCourse={onSelectCourse}
          onBusyChange={setCourseAdding}
          onEnterNew={(name) => {
            typing("course");
            setCourseSelect("__other");
            setF((prev) => ({ ...prev, course: name, courseId: "", courseMode: "fixed" }));
          }}
          onCourseName={(v) => set("course", v)}
          onCity={(v) => set("city", v)}
          onAddress={(v) => set("address", v)}
          onPlaceFound={(city, addressIfEmpty) => {
            typing("city", "address");
            setF((prev) => ({ ...prev, city, address: prev.address.trim() ? prev.address : addressIfEmpty }));
          }}
        />

        {/* THE ENTRY TERMS LIVE ON ENTRIES (the entries cleanup, 2026-11-05).
            When entries open and close, how many places, and approval were set
            here while the sign-up link was on Entries, which showed the deadline
            read-only and sent the organizer back to this page. A tournament
            office decides them together, so they are one card on Entries; this
            page keeps the event's facts and says where the rest went. */}
        <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          When entries open and close, how many places there are, and whether you approve each one are set on{" "}
          <Link href="/registration">Entries</Link>.
        </p>
        <span className="card-kicker" style={{ marginTop: 8, borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>Where the field size comes from</span>
        <div className="field">
          <span className="field-caption" id={`${fid}-pcmode`}>Player count</span>
          <div className="seg" role="group" aria-labelledby={`${fid}-pcmode`}>
            <label className="seg-opt"><input type="radio" name="pcmode" checked={f.playerCountMode === "registration"} onChange={() => set("playerCountMode", "registration")} />From registrations</label>
            <label className="seg-opt"><input type="radio" name="pcmode" checked={f.playerCountMode === "manual"} onChange={() => set("playerCountMode", "manual")} />Manual</label>
          </div>
        </div>
        {f.playerCountMode === "manual" ? (
          <>
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor={`${fid}-target`}>Target player count</label>
                <input id={`${fid}-target`} className="input" type="number" value={manualTarget} onChange={(e) => setManualTarget(figureOr(readWhole(e.target.value), 0))} />
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={pending || locked}
                onClick={() =>
                  startTransition(async () => {
                    setSaveError("");
                    const res: Awaited<ReturnType<typeof applyManualCount>> = await inWords(async () =>
                      caughtUp(await applyManualCount(manualTarget)),
                    );
                    setSaveSaid(res.ok ? (res.said ?? "") : "");
                    if (res.needsConfirm) setResizeScored(res.scoredMatches ?? 0);
                    else if (!res.ok) setSaveError(res.error ?? "That didn't save. Try again.");
                  })
                }
              >
                Apply
              </button>
            </div>
            {resizeScored !== null && (
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: "var(--radius-md)",
                  border: "1px solid var(--color-danger)",
                  background: "color-mix(in srgb, var(--color-danger) 10%, transparent)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13 }}>
                  <b>
                    <Icon name="warning" /> This will delete {resizeScored} scored match
                    {resizeScored === 1 ? "" : "es"}.
                  </b>
                  <div className="text-muted" style={{ marginTop: 4 }}>
                    Resizing the field rebuilds the round-robin schedule, discarding results already entered.
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const res: Awaited<ReturnType<typeof applyManualCount>> = await inWords(async () =>
                          caughtUp(await applyManualCount(manualTarget, true)),
                        );
                        setResizeScored(null);
                        setSaveSaid(res.ok ? (res.said ?? "") : "");
                        if (!res.ok) setSaveError(res.error ?? "That didn't save. Try again.");
                      })
                    }
                  >
                    Delete and resize
                  </button>
                  <button type="button" className="btn" disabled={pending} onClick={() => setResizeScored(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <p className="text-muted" style={{ fontSize: 13, margin: "-6px 0 0" }}>
              Pads with waitlist/placeholder entries or trims the roster to this exact count, then regroups.
            </p>
          </>
        ) : (
          <p className="text-muted" style={{ fontSize: 13, margin: "-6px 0 0" }}>
            Player count tracks confirmed registrations live — currently {playersCount}.
          </p>
        )}
        {/* The same treatment as the settings form below, from the same
            component. This card is 1,898px with 1,125px between the
            tournament's name — the first field — and the only button that
            keeps it. Fixing one of the two Saves on a screen that has two
            would have been a worse inconsistency than the distance. */}
        <StickySave
          dirty={isDirty}
          // Still NAMES the form when locked: the note is what tells this save
          // from the settings save below once one floats away from its heading
          // (organizer.spec "each form's save follows only its own form").
          note={
            locked
              ? "Unsaved changes to the tournament — the details are locked, so make a committee correction at the top to save them"
              : "Unsaved changes to the tournament"
          }
        >
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !isDirty || locked || courseAdding}
            onClick={() => {
              setSaveError("");
              setSaveSaid("");
              setSeenWords(null);
              setDatesSaid(null);
              // Said here, beside the press, rather than sent: the name box is a
              // thousand pixels up the card (the text-box crawl, 2026-10-21).
              const name = f.name.trim();
              if (!name) {
                setSaveError("Name the tournament before saving.");
                return;
              }
              const sent = f;
              /**
               * The facts changed here, and what was seen of every decision. A venue this form shows only because the event
               * inherits it from its club is sent, as it always was: saving the form heals the old shape. A line drawn EMPTY over a
               * course that has left the club's list (P-COPY-CARD) shows nothing to send: it asks, and is sent when somebody answers it.
               */
              const inherited = !stored ? false : initial.courseId !== stored.courseId || (initial.course !== "" && initial.course !== stored.course);
              const mine = (fact: string) => seen.isTyped(fact) || (fact === "course" && inherited);
              const sentFacts = ["name", "playKind", "datesTentative", "format", "course", "city", "address", "playerCountMode", "days"].filter(mine);
              /** The event's own card once this is stored: kept or dropped by the club's one rule (`typedCardIsKept`), the venue as the door reads it. */
              const cardStored = !heldNow.card || typedCardIsKept(
                { course: heldNow.course, courseId: heldNow.courseId || null, customPars: heldNow.card.pars, customStrokeIndex: heldNow.card.strokeIndex },
                { course: sent.courseMode === "open" ? "" : sent.course, courseId: sent.courseMode === "open" ? null : sent.courseId || null, open: sent.courseMode === "open" },
              ) ? heldNow.card : { pars: "", strokeIndex: "" };
              const asStored: Record<string, unknown> = {
                name, playKind: sent.playKind, datesTentative: sent.datesTentative, format: sent.format, city: sent.city, address: sent.address,
                playerCountMode: sent.playerCountMode,
                course: { course: sent.course, courseId: sent.courseId, courseMode: sent.courseMode, ...(cardStored ? { card: cardStored } : {}) },
                // As the club will hold them: a blank last day is a one-day event, no first day is no days (`daysToKeep`).
                days: sent.startOn ? { startOn: sent.startOn, endOn: sent.endOn || sent.startOn } : { startOn: "", endOn: "" },
              };
              const what = {
                sent: Object.fromEntries(sentFacts.map((fact) => [fact, asStored[fact]])),
                shown: { course: shownOf("course"), days: shownOf("days"), format: shownOf("format"), playerCountMode: shownOf("playerCountMode") },
              };
              startTransition(async () => {
                // The hook hands the door what was seen of every decision, and hears the answer.
                const result: Awaited<ReturnType<typeof saveEvent>> = await seen.press(what, async (saw) => caughtUp(await saveEvent({
                  ...(mine("name") ? { name } : {}),
                  ...(mine("playKind") ? { playKind: sent.playKind } : {}),
                  ...(mine("datesTentative") ? { datesTentative: sent.datesTentative } : {}),
                  // The calendar days; their sentence is written from them on the server (`eventDaysToSave`).
                  ...(mine("days") ? { startOn: sent.startOn, endOn: sent.endOn } : {}),
                  ...(mine("format") ? { format: sent.format } : {}),
                  ...(mine("course") ? { course: sent.course, courseId: sent.courseId, courseMode: sent.courseMode } : {}),
                  ...(mine("city") ? { city: sent.city } : {}),
                  ...(mine("address") ? { address: sent.address } : {}),
                  ...(mine("playerCountMode") ? { playerCountMode: sent.playerCountMode } : {}),
                  saw,
                })));
                if (!result.ok) {
                  const changed = "changed" in result ? result.changed : undefined;
                  if (changed || saysChangedElsewhere(result.error)) {
                    // What the club named is what the person has now seen (the hook took it); what they changed stays on the form.
                    setSeenWords(result.error ?? null);
                    return;
                  }
                  setSaveError(result.error ?? "That didn't save. Try again.");
                  return;
                }
                // What was SENT, as it was before the press: the hook's yes has already forgotten what was typed, so `mine` is false now.
                setKnown((was) => ({
                  ...was,
                  ...(sentFacts.includes("course")
                    ? { course: sent.course, courseId: sent.courseId, courseMode: sent.courseMode, ...(cardStored ? { card: cardStored } : {}) }
                    : {}),
                  ...(sentFacts.includes("days") && result.kept ? { startOn: result.kept.startOn, endOn: result.kept.endOn } : {}),
                  ...(sentFacts.includes("format") ? { format: sent.format } : {}),
                  ...(sentFacts.includes("playerCountMode") ? { playerCountMode: sent.playerCountMode } : {}),
                }));
                const kept = onlyDays(result.kept ?? sent);
                days.keep(sent, kept);
                setSavedSnapshot({ ...sent, ...kept });
                // Saved with the rest, so "Save dates" has nothing left to save.
                setSavedDates({ startOn: kept.startOn, endOn: kept.endOn, datesTentative: sent.datesTentative });
                setSaveSaid(result.said ?? "");
              });
            }}
          >
            <Icon name="check" /> {courseAdding ? "Adding the course…" : isDirty ? "Save event" : "Saved"}
          </button>
          {saveError && (
            <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
              {saveError}
            </p>
          )}
          <SeenLine words={seenWords} />
          {saveSaid && (
            <p role="status" data-rounds-said style={{ margin: 0, fontSize: 13 }} ref={bringIntoView}>
              {saveSaid}
            </p>
          )}
        </StickySave>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="card elev-sm">
          <span className="card-kicker">Summary</span>
          {summary.map((s) => (
            <div key={s.k} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "5px 0", borderBottom: "1px solid var(--color-divider)" }}>
              <span className="text-muted">{s.k}</span>
              <span style={{ fontWeight: 500 }}>
                {s.v}
                {s.note && (
                  <span style={{ color: "var(--color-danger)", fontWeight: 500 }}> · {s.note}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
