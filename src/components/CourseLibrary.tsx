"use client";
import { useOrgProfile, leadingNoun } from "@/components/OrgProfileProvider";
import dynamic from "next/dynamic";
import { PanelLoading, orNeedsSignal } from "./LazyPanel";
import { screenName } from "@/lib/nav";
import { bringIntoView } from "@/lib/bring-into-view";
import { Fragment, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useHeldRows } from "./room/useHeldRows";
import { NEW_ACT_MS } from "./room/useJustChanged";
import type { DockPress } from "./room/Dock";
import { inWords, mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import { TeeEditor, PlaysExplainer } from "./TeeEditor";
import {
  saveClubCourse,
  deleteClubCourse,
  setEventCourses,
  setHomeCourse,
  verifyCourseCard,
  unverifyCourseCard,
  checkCourseAgainstSource,
  applySourceCard,
  type ComparedCard,
} from "@/app/actions/courses";
import { CoursePicker } from "@/components/CoursePicker";
import { parseCard, assignCardRows } from "@/lib/domain/scorecard-parse";
import { cardBoxes } from "@/lib/domain/club-course-card";
import { afterKeepWords, cannotKeepWords, leftAsTheyWereWords, notFinishedWords, staysWords } from "@/lib/domain/card-corrected-words";
import type { CourseResult } from "@/lib/domain/course-payload";
import { needsStrokeIndex } from "@/lib/domain/card-trust";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { isDirectorySource, type CardDifference } from "@/lib/domain/course-directory";
import type { ClubCourse } from "@/lib/services/courses";
import { useClubDistanceUnit } from "./DistanceUnitProvider";
import { distanceWords, type DistanceUnit } from "@/lib/domain/distance-unit";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { SeenLine } from "./SeenLine";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { MoreInfo } from "./MoreInfo";

// Behind "Look up a course" and "Paste a card": opened by a press, so neither is part of
// the screen's first load. See LazyPanel.tsx.
const CardImport = dynamic(() => orNeedsSignal(() => import("./CardImport").then((m) => m.CardImport)), {
  ssr: false,
  loading: () => <PanelLoading />,
});
const CourseSearch = dynamic(() => orNeedsSignal(() => import("./CourseSearch").then((m) => m.CourseSearch)), {
  ssr: false,
  loading: () => <PanelLoading />,
});

/** The result of asking the directory whether a course has changed. */
interface SourceCheck {
  courseId: string;
  name: string;
  /** Whether somebody at the club has confirmed the stored card. */
  confirmed: boolean;
  differences: CardDifference[];
  /** Why there was nothing to compare, when the source's card is unusable. */
  sourceProblem: string;
  /** The club's card and the directory's as the check compared them, from its answer alone: what Take the directory's card says it saw. */
  compared?: ComparedCard;
  shown?: ComparedCard;
}

const BLANK = new Array(18).fill("");
const REMOVE_NOTE = "A course with scores on it, or one a published tournament is still to play, can't be removed.";
/** How many holes this course's card has: nine on a nine-hole course, eighteen where no card is stored yet. */
const holesOn = (c: ClubCourse) => c.pars.length || BLANK.length;

/** What the list hands up to Courses in the new look (`club/CoursesRoom.tsx`), which draws the card and its one press. */
export interface CourseParts {
  totals: string;
  /** What the last press did, or the course the open form is for. */
  line: string;
  /** Another course was asked for while the open form holds a change nobody has saved. */
  blocked: boolean;
  press: DockPress | null;
  /** Closes what is open; null while nothing is, or while the question about played cards waits for its answer. */
  cancel: (() => void) | null;
  children: ReactNode;
}

/**
 * THE ONE THING A COURSE STILL OWES, in the order of the work (Golf, ruling 8 of 1 Jan 2027): no pars and nothing can be scored; the
 * stroke index comes off the same printed card; tees are a second job; unverified blocks nothing. Cured, the next one shows.
 */
export const owedWord = (c: Pick<ClubCourse, "pars" | "strokeIndex" | "tees" | "verified">): string =>
  c.pars.length === 0 ? "No card yet" : needsStrokeIndex(c.strokeIndex) ? "No stroke index yet" : c.tees.length === 0 ? "No tees yet" : c.verified ? "" : "Unverified";

/** The question as the server asked it, whole, for both ways to change a card. */
type Question = Pick<CourseResult, "cards" | "events" | "cannotKeep" | "rescores" | "stays">;

/**
 * The club's courses, and which of them this tournament is played on.
 *
 * Selecting one is the ordinary case and turns every downstream picker off.
 * Selecting several is what a multi-day event rotating venues, or a league
 * with no fixed venue, needs — and only then does anyone get asked where a
 * round or a match was played.
 */
/**
 * WHAT THIS CARD IS HOLDING UP.
 *
 * A venue is a live record and the card a round was scored against is
 * history, so overwriting the card asks which of the two this is. Inline
 * under the control that caused it, not a dialog — the same shape, and the
 * same reasoning, as `RescoreWarning`.
 *
 * One component because there are two doors: the card editor and the
 * directory's card. Two copies of a question about a club's results would
 * drift the way two copies of a rule do.
 */
function PlayedCardsQuestion({
  scored,
  pending,
  onKeep,
  onRescore,
  onCancel,
}: {
  scored: Question | null;
  pending: boolean;
  onKeep: () => void;
  onRescore: () => void;
  onCancel: () => void;
}) {
  if (!scored) return null;
  const { cards = 0, rescores = [] } = scored;
  // Why Keep cannot be offered. Empty when every card can be kept.
  const cannot = scored.cannotKeep ? cannotKeepWords(scored.cannotKeep) : "";
  return (
    <div
      style={{
        marginTop: 12,
        padding: "8px 10px",
        border: "1px solid var(--color-accent)",
        borderRadius: 8,
        fontSize: 13,
        lineHeight: 1.55,
      }}
    >
      <b>
        <Icon name="warning" /> {cards} card{cards === 1 ? " has" : "s have"} already
        been scored on this course.
      </b>
      <div className="text-muted" style={{ marginTop: 4 }}>
        Pars and stroke indexes decide to-par, net scores and which holes shots fall on
        {rescores.length > 0 ? `, so changing them re-scores ${rescores.join(", ")}` : ""}.
      </div>
      {staysWords(scored.stays).map((words) => (
        <div key={words} className="text-muted" style={{ marginTop: 4 }}>
          {words}
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        {cannot ? (
          <div className="text-muted" style={{ flexBasis: "100%" }}>
            {cannot}
          </div>
        ) : (
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={onKeep}>
            Keep those results as they were
          </button>
        )}
        {cannot || rescores.length > 0 ? (
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={onRescore}>
            Re-score them on the new card
          </button>
        ) : null}
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function CourseLibrary({
  courses,
  canEdit,
  cardScanAvailable = true,
  clubCity = "",
  homeCourse = null,
  openCourseId = null,
  eventPick,
  room,
}: {
  courses: ClubCourse[];
  /** The new look (behind the Courses room's switch): the list hands its one press up, and the room draws the card round it. */
  room?: (parts: CourseParts) => ReactNode;
  /**
   * Whether this screen picks THIS EVENT's courses (R2). Required, so a screen says which it is.
   * Tournament details passes true: each row has its "use for this tournament" tick. The club's own
   * Courses screen passes false and draws no tick, because picking the event's course is that event's
   * screen's job (`console-merges.ts`, "pick-this-events-course") and a club screen may have no event.
   */
  eventPick: boolean;
  /** The club's city, so a local course does not need retyping. */
  clubCity?: string;
  canEdit: boolean;
  /** False when this club's plan doesn't include card reading. Resolved on
   *  the server so the locked state renders before a photo is taken. */
  cardScanAvailable?: boolean;
  /** The club's own course, if set — new tournaments start there. */
  homeCourse?: string | null;
  /** A course to open the card editor on, from `?course=<id>`. Score entry
   *  links here rather than growing a second card editor of its own. */
  openCourseId?: string | null;
}) {
  // A society is not a club, and this screen says so. See OrgProfileProvider.
  const org = useOrgProfile();
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(courses.filter((c) => c.inEvent).map((c) => c.id)),
  );
  /**
   * The course to open the editor on, from `?course=<id>`.
   *
   * Resolved as the initial state rather than in an effect, so the editor is
   * open in the first render — somebody who followed "correct this card" from
   * score entry arrives looking at the boxes, not at a table they have to
   * find their course in again.
   */
  const opened = openCourseId ? courses.find((c) => c.id === openCourseId) ?? null : null;
  const [homeCourseId, setHomeCourseId] = useState<string | null>(homeCourse);
  // Somebody who may not change a course is sent to the room's open line, never to boxes with no press.
  const [editing, setEditing] = useState<string | null>(room && !canEdit ? null : (opened?.id ?? null));
  const [adding, setAdding] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [searching, setSearching] = useState(Boolean(room) && canEdit && courses.length === 0);
  const [name, setName] = useState(opened?.name ?? "");
  const [city, setCity] = useState(opened?.city ?? "");
  const [pars, setPars] = useState<string[]>(opened ? cardBoxes(opened.pars, holesOn(opened)) : BLANK);
  const [yards, setYards] = useState<string[]>(opened ? cardBoxes(opened.yards, holesOn(opened)) : BLANK);
  const [si, setSi] = useState<string[]>(opened ? cardBoxes(opened.strokeIndex, holesOn(opened)) : BLANK);
  /**
   * What this card's distances are in. The course's own unit when editing one,
   * the club's for a new one — which is what an unset course resolves to, so the
   * label never promises something the save does not store. Decision 15.
   */
  const clubUnit = useClubDistanceUnit();
  const [unit, setUnit] = useState<DistanceUnit>(opened?.distanceUnit ?? clubUnit);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** Set when the server says this card already has rounds scored against it. */
  const [scored, setScored] = useState<Question | null>(null);
  /** The same question, asked of the directory's card rather than the editor's. */
  const [sourceScored, setSourceScored] = useState<Question | null>(null);
  /** The paste box inside the editor, and what the last paste made of it. */
  const [pasteCard, setPasteCard] = useState("");
  const [pasteNote, setPasteNote] = useState("");
  const [pasteProblems, setPasteProblems] = useState<string[]>([]);
  /** The open "check the source" report, if one has been asked for. */
  const [check, setCheck] = useState<SourceCheck | null>(null);
  const [pending, startTransition] = useTransition();
  /** The room only: the course whose line is open, the card this desk has just verified, and a line asked for over an unsaved form. */
  const [openId, setOpenId] = useState<string | null>(opened?.id ?? null);
  const [verifiedHereId, setVerifiedHereId] = useState<string | null>(null);
  const verifiedAt = useRef(0);
  const openedAt = useRef(0);
  /** The lines opened since the page was: each stays drawn, out of sight, so tees being typed in one are there when it is opened again. */
  const wasOpen = useRef(new Set(openId ? [openId] : []));
  const askedAt = useRef(0);
  const [blocked, setBlocked] = useState(false);
  /** What a press that threw says: the club's own screen needs no event open, the event's does. */
  const lost = { anyEventOpen: !eventPick };
  const held = useHeldRows(courses, "");
  /** The line pressed, and where it stood: it stays there when the open one above it shuts (as the Members room's does). */
  const stood = useRef<{ at: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    if (stood.current) window.scrollBy({ top: stood.current.at.getBoundingClientRect().top - stood.current.top, behavior: "instant" });
    stood.current = null;
  }, [openId]);

  // The one reading of a typed whole number (`readWhole`). A box left empty, or
  // holding a typo — "4x", which `parseInt` called a par of 4 — is nought, and
  // the card's own rules then refuse the hole by name.
  const nums = (a: string[]) => a.map((v) => figureOr(readWhole(v), 0));
  /**
   * THE ROWS OF THE CARD TYPED IN OR PASTED (the review of 23 Dec, item 2; ruling Q3, typing is told by the input event): an edit
   * sends a row only then, so a rename sends no pars and no stroke indexes, on the first press or after a refusal, and a set another
   * screen saved is kept and said, never put back by boxes nobody typed in.
   */
  const typedRows = useRef(new Set<"pars" | "yards" | "strokeIndex" | "name" | "city" | "unit">());
  /**
   * AND THE HOLES TYPED IN, ROW BY ROW (the second read of 23 Dec, B): after a look-again refusal a hole nobody typed in shows the
   * club's figure, and the ones typed keep the typing. A paste fills every hole of the rows it read, so it marks them all.
   */
  const typedCells = useRef({ pars: new Set<number>(), yards: new Set<number>(), strokeIndex: new Set<number>() });
  const forgetTyping = () => {
    typedRows.current.clear();
    for (const holes of Object.values(typedCells.current)) holes.clear();
  };
  /**
   * The card the club holds, put into every hole nobody typed in, after a refusal that hands it back (`changed`): pressed again,
   * the old figures in those holes would have been sent as the person's own and put back over the newer ones (rule 1).
   */
  const theClubsCardInUntypedHoles = (changed: Record<string, unknown>) => {
    const into = (row: "pars" | "strokeIndex", set: (update: (prev: string[]) => string[]) => void) => {
      const held = changed[row];
      if (!Array.isArray(held)) return;
      set((prev) => {
        const club = cardBoxes(held as number[], prev.length);
        return prev.map((v, i) => (typedCells.current[row].has(i) ? v : club[i]));
      });
    };
    into("pars", setPars);
    into("strokeIndex", setSi);
  };
  /**
   * What the organizer answered about the rounds already played, kept across a refusal of the card (Golf, "Two more, 23 Dec",
   * section 1): the typing and that answer stay, and the next press travels with both, so the question is not asked again.
   */
  const playedAnswer = useRef<"keep-history" | "rescore" | undefined>(undefined);

  /**
   * Fill the boxes from a card pasted off the club's website.
   *
   * Rows are identified by what they call themselves — Par, S.I., Yards — so
   * selecting the whole table works, which is the ordinary thing to do with a
   * table. Order does not matter and the hole-number header is dropped.
   *
   * A short or unreadable paste says so rather than half-filling in silence —
   * the failure mode here is someone pasting the par row alone and watching
   * nothing happen.
   */
  const applyPastedCard = (text: string) => {
    setPasteCard(text);
    setPasteNote("");
    setPasteProblems([]);
    if (!text.trim()) return;
    // Which row is which comes from what the rows CALL themselves, so pasting
    // the whole table off a club's website works — the "Hole 1 2 3 …" header
    // identifies itself and is dropped rather than being read as the pars.
    const rows = assignCardRows(text, 18);
    if (!rows.pars || !rows.strokeIndex) {
      setPasteProblems(["Two rows at least — the par row and the stroke index row."]);
      return;
    }
    const card = parseCard(rows, 18);
    if (!card.ok) {
      setPasteProblems(card.problems.map((p) => `${p.row}: ${p.message}`));
      return;
    }
    setPars(card.pars.map(String));
    setSi(card.strokeIndex.map(String));
    typedRows.current.add("pars").add("strokeIndex");
    const every = (row: "pars" | "yards" | "strokeIndex") => card.pars.forEach((_, i) => typedCells.current[row].add(i));
    every("pars");
    every("strokeIndex");
    if (card.yards.length === 18) {
      setYards(card.yards.map(String));
      typedRows.current.add("yards");
      every("yards");
    }
    setPasteNote(
      `Read 18 pars and 18 stroke indexes${card.yards.length === 18 ? ` and 18 lengths in ${distanceWords(unit).noun}` : ""}. Check the boxes below, then save.`,
    );
  };

  /**
   * What was pasted, and what was said about it, belong to the card they were
   * pasted for. They were left behind when the form closed, so the next course
   * opened on the LAST course's card in the paste box and "Read 18 pars and 18
   * stroke indexes … Check the boxes below, then save" over eighteen empty
   * boxes — and an empty card saves, as a flat placeholder. The question about
   * rounds already scored is cleared with them: it names one course's
   * tournaments and must not sit under another's.
   */
  const forgetPaste = () => {
    setPasteCard("");
    setPasteNote("");
    setPasteProblems([]);
    setScored(null);
  };

  const resetForm = () => {
    forgetTyping();
    playedAnswer.current = undefined;
    setName("");
    setCity("");
    setPars(BLANK);
    setYards(BLANK);
    setSi(BLANK);
    setUnit(clubUnit);
    setEditing(null);
    setAdding(false);
    setError("");
    setBlocked(false);
    forgetPaste();
  };

  /**
   * THE CARD THE EDITOR WAS OPENED ON (D19-UNTOUCHED-BOX): its pars and stroke indexes go with the press, so a set another screen
   * corrected meanwhile is never put back unseen; a refusal names it, and that is what has been seen when Save is pressed again.
   */
  const seenCard = useRef<Record<string, unknown> | null>(opened ? { pars: opened.pars, strokeIndex: opened.strokeIndex } : null);
  const openEdit = (c: ClubCourse) => {
    seenCard.current = { pars: c.pars, strokeIndex: c.strokeIndex };
    forgetTyping();
    playedAnswer.current = undefined;
    setAdding(false);
    setEditing(c.id);
    setName(c.name);
    setCity(c.city);
    // What is stored, and an empty box for anything that is not: a course whose index is missing keeps its pars.
    setPars(cardBoxes(c.pars, holesOn(c)));
    setYards(cardBoxes(c.yards, holesOn(c)));
    setSi(cardBoxes(c.strokeIndex, holesOn(c)));
    setUnit(c.distanceUnit);
    setError("");
    forgetPaste();
  };

  /**
   * Save the card, and answer for the rounds already scored on it.
   *
   * `played` is what the organizer chose in the block below: nothing on the
   * first attempt, so the server can say what the change costs, then
   * "keep-history" or "rescore" once they have decided.
   */
  const save = (answered?: "keep-history" | "rescore") => {
    setError("");
    setNotice("");
    setBlocked(false);
    const played = answered ?? playedAnswer.current;
    // A new course sends its whole card; an edit sends only the rows typed in or pasted.
    const sends = (row: "pars" | "yards" | "strokeIndex" | "name" | "city" | "unit") => !editing || typedRows.current.has(row);
    startTransition(async () => {
      // A press that throws (no signal, a lost answer) is said in words and the form is kept, as every press of this file is.
      const res: CourseResult & { failed?: PressFailure } = await inWords(() => saveClubCourse({
        id: editing ?? undefined,
        ...(sends("name") ? { name } : {}),
        ...(sends("city") ? { city } : {}),
        ...(sends("pars") ? { pars: nums(pars) } : {}),
        ...(sends("yards") ? { yards: nums(yards) } : {}),
        ...(sends("strokeIndex") ? { strokeIndex: nums(si) } : {}),
        ...(sends("unit") ? { distanceUnit: unit } : {}),
        played,
        ...(editing && seenCard.current ? { saw: seenCard.current } : {}),
      }), lost);
      if (!res.ok && res.changed) seenCard.current = { ...seenCard.current, ...res.changed };
      if (!res.ok && res.changed) theClubsCardInUntypedHoles(res.changed);
      // Refused because the card moved: the answer about the played rounds travels with the next press, as the typing does.
      if (!res.ok && saysChangedElsewhere(res.error)) playedAnswer.current = played;
      if (res.needsConfirm) {
        setScored(res);
        return;
      }
      setScored(null);
      if (!res.ok) {
        setError(!editing && mayHaveGoneThrough(res.failed) ? "We cannot tell whether it was added. Look at the list before you press again." : (res.error ?? "Couldn't save the course."));
        return;
      }
      // Already held as sent (rule 4): this press wrote nothing, so it says nothing of the scored rounds, which another desk may have re-scored.
      const saved =
        !res.already && played === "keep-history"
          ? [`${name.trim()} updated.`, afterKeepWords(res)].filter(Boolean).join(" ")
          : `${name.trim()} saved to the ${org.noun} library.`;
      const left = [leftAsTheyWereWords(res), ...(res.gamesMoved ?? [])].filter(Boolean).join(" ");
      const unfinished = notFinishedWords(res, "Save course");
      // The card stays open while there is work left: the same press finishes it.
      if (unfinished) {
        setError(room ? [unfinished, left].filter(Boolean).join(" ") : unfinished);
        setNotice(room ? "" : left);
        return;
      }
      // A half of the card another screen changed, which this press did not send, is kept and said (Q1); "Saved." is said once.
      const kept = res.said ? res.said.replace(/^Saved\. /, "") : "";
      // In the room a new course is said by name in the foot until it stands at its place in the list (6.3).
      setNotice([room && !editing ? `${name.trim()} added.` : saved, left, kept].filter(Boolean).join(" "));
      resetForm();
    });
  };

  /**
   * Take the directory's card, answering for the rounds already scored on
   * ours. Nothing on the first press, so the server can say what it costs.
   *
   * Each press says what it saw: the club's card and the directory's as Check source compared them (`compared`, `shown`, from that
   * answer alone), never the library row, which a redraw moves under an open list (D19-UNTOUCHED-BOX; Golf, "Two more, 23 Dec", 1). The keep-history and
   * re-score answers travel with the same card.
   */
  const takeSourceCard = (taking: SourceCheck, played?: "keep-history" | "rescore") =>
    startTransition(async () => {
      const { courseId, name: courseName, compared, shown } = taking;
      if (!compared || !shown) return; // Nothing was compared (the source has no usable card), so no Take is drawn.
      setError("");
      const res: CourseResult = await inWords(() => applySourceCard(courseId, played ?? "ask", { saw: compared, shown }), lost);
      // Another card is held than the one compared, or the directory's is not the one shown (D22): nothing was written and there is
      // nothing typed to keep, so the list of differences closes and the next press is Check source.
      if (!res.ok && (res.changed || res.checkAgain)) {
        setSourceScored(null);
        setCheck(null);
        setError(res.error ?? "Couldn't take the directory's card.");
        return;
      }
      if (res.needsConfirm) {
        setSourceScored(res);
        return;
      }
      setSourceScored(null);
      if (!res.ok) {
        setError(res.error ?? "Couldn't take the directory's card.");
        return;
      }
      const left = [leftAsTheyWereWords(res), ...(res.gamesMoved ?? [])].filter(Boolean).join(" ");
      const unfinished = notFinishedWords(res, "Take the directory’s card");
      if (unfinished) {
        setError(room ? [unfinished, left].filter(Boolean).join(" ") : unfinished);
        setNotice(room ? "" : left);
        return;
      }
      // Reading the differences hole by hole and accepting them IS checking
      // the card, so it lands confirmed rather than going back to unverified.
      // Already held (rule 4): this press wrote and stamped nothing, and it may have been another organizer who took the card, so it
      // claims neither "now" nor "checked by you" nor anything kept (Golf, "Check source wording, 23 Dec").
      const taken =
        res.keptOwnIndex
          ? [
              `${courseName} has the directory's pars. The directory has no stroke index for it, so yours is kept.`,
              played === "keep-history" && !res.already ? afterKeepWords(res) : "",
            ].filter(Boolean).join(" ")
          : res.already
            ? `${courseName} already matches the directory. Nothing was changed.`
            : played === "keep-history"
              ? [`${courseName} now matches the directory.`, afterKeepWords(res)].filter(Boolean).join(" ")
              : `${courseName} now matches the directory, and is marked as checked by you.`;
      setNotice([taken, left].filter(Boolean).join(" "));
      setCheck(null);
    });

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    setError("");
    setNotice("");
    startTransition(async () => {
      const res = await inWords(() => setEventCourses([...next]), lost);
      if (!res.ok) {
        // Refused, so the tick goes back to what is stored: a course something was played on stays, and so does the tournament's own.
        setSelected(selected);
        setError(res.error ?? "Couldn't update the tournament's venues.");
      }
    });
  };

  const cell = (arr: string[], set: (v: string[]) => void, i: number, what: string) => (
    <input
      key={i}
      className="input"
      inputMode="numeric"
      aria-label={`${what}, hole ${i + 1}`}
      value={arr[i] ?? ""}
      disabled={pending}
      onChange={(e) => {
        const next = [...arr];
        next[i] = e.target.value;
        set(next);
        const row = set === setPars ? "pars" : set === setSi ? "strokeIndex" : "yards";
        typedRows.current.add(row);
        typedCells.current[row].add(i);
      }}
      style={{ width: 42, padding: "4px 2px", textAlign: "center", fontSize: 13 }}
    />
  );

  const selectedCount = selected.size;

  const checkBox = check && (
    <div
      className="card elev-sm"
      style={{ borderLeft: "3px solid var(--color-accent)", gap: 8, marginBottom: 4 }}
    >
      <span className="card-title" style={{ fontSize: 14 }}>
        {check.name} — what the directory says now
      </span>

      {check.sourceProblem ? (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
          Nothing to compare: {check.sourceProblem} Your card is unaffected.
        </p>
      ) : check.differences.length === 0 ? (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
          No change — the directory&rsquo;s card matches yours hole for hole.
        </p>
      ) : (
        <>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            {check.differences.length}{" "}
            {check.differences.length === 1 ? "hole differs" : "holes differ"}.{" "}
            {check.confirmed
              ? "Somebody here confirmed this card, so nothing changes unless you say so — clubs do re-index their holes, and community data is also just wrong sometimes."
              : "Nobody has confirmed this card yet, so the directory is as good a guess as what is stored — but check it against your own card before taking it."}
          </p>
          <div style={{ overflowX: "auto" }}>
            <table className="table" style={{ fontSize: 13, minWidth: 320 }}>
              <thead>
                <tr>
                  <th>Hole</th>
                  <th>What</th>
                  <th>Yours</th>
                  <th>Directory</th>
                </tr>
              </thead>
              <tbody>
                {check.differences.map((d) => (
                  <tr key={`${d.hole}-${d.field}`}>
                    <td>{d.hole}</td>
                    <td>{d.field === "par" ? "Par" : "Stroke index"}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{d.ours}</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{d.theirs}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* The directory's card overwrites the club's, so it asks the same
          question the editor does — same component, same two answers. */}
      <PlayedCardsQuestion
        scored={sourceScored}
        pending={pending}
        onKeep={() => takeSourceCard(check, "keep-history")}
        onRescore={() => takeSourceCard(check, "rescore")}
        onCancel={() => setSourceScored(null)}
      />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {check.differences.length > 0 && check.compared && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ fontSize: 13 }}
            disabled={pending}
            onClick={() => takeSourceCard(check)}
          >
            <Icon name="download-simple" /> Take the directory&rsquo;s card
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          style={{ fontSize: 13 }}
          onClick={() => setCheck(null)}
        >
          {check.differences.length > 0 ? "Leave mine as it is" : "Close"}
        </button>
      </div>
    </div>
  );
  const formBox = (adding || editing) && (
    <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <div className="field" style={{ minWidth: 220, flex: 1 }}>
          <label htmlFor="course-name">Course name</label>
          <input id="course-name" ref={room && bringIntoView} className="input" value={name} disabled={pending} onChange={(e) => { typedRows.current.add("name"); setName(e.target.value); }} />
        </div>
        <div className="field" style={{ minWidth: 180, flex: 1 }}>
          <label htmlFor="course-city">City</label>
          <input id="course-city" className="input" value={city} disabled={pending} onChange={(e) => { typedRows.current.add("city"); setCity(e.target.value); }} />
        </div>
      </div>

      {/* Paste, in the editor rather than beside it.
          "Paste a card" up there CREATES a course, so it was no use to
          anyone correcting one — and score entry now sends people here to
          enter a card for a venue that already exists. Handing them
          fifty-four boxes when a twenty-second paste exists a button away
          is a bad handoff.
          This fills the boxes and nothing else. Save still goes through
          `saveClubCourse`, so it is an input aid to the one editor, not a
          second writer of the same eighteen numbers. */}
      <div className="field" style={{ marginBottom: 10 }}>
        <label htmlFor="course-paste">Paste the card — par, stroke index, then {distanceWords(unit).noun}; one row each</label>
        <textarea
          id="course-paste"
          className="input"
          rows={3}
          value={pasteCard}
          disabled={pending}
          onChange={(e) => applyPastedCard(e.target.value)}
          placeholder={"4 5 4 4 3 5 3 4 4 36 4 4 3 4 5 4 4 3 5 36 72\n6 10 12 16 14 2 18 4 8 3 9 17 7 1 13 11 15 5"}
          style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 13 }}
        />
        {pasteNote && (
          <p style={{ fontSize: 13, margin: "4px 0 0", color: "var(--color-accent-2-200)" }}>
            <Icon name="check-circle" /> {pasteNote}
          </p>
        )}
        {pasteProblems.map((m, i) => (
          <p key={i} style={{ fontSize: 13, margin: "3px 0 0", color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {m}
          </p>
        ))}
      </div>

      <p className="text-muted" style={{ fontSize: 13, margin: "0 0 8px" }}>
        Always the full 18, even for a nine-hole venue — which nine is chosen per round, so a half card
        would make &ldquo;back nine&rdquo; meaningless.
      </p>

      {/* WHAT THE CARD IS MEASURED IN (decision 15). Set to what is printed
          on the card; the numbers are stored as typed and never converted —
          only the label they are read under changes. */}
      <div className="field" style={{ marginBottom: 10 }}>
        <label id="course-distance-unit">Distances on this card are in</label>
        <div className="seg" role="radiogroup" aria-labelledby="course-distance-unit" style={{ maxWidth: 260 }}>
          {(["yards", "metres"] as const).map((u) => (
            <label key={u} className="seg-opt" style={{ flex: 1, justifyContent: "center" }}>
              <input
                type="radio"
                name="course-distance-unit"
                checked={unit === u}
                disabled={pending}
                onChange={() => { typedRows.current.add("unit"); setUnit(u); }}
              />
              {distanceWords(u).row}
            </label>
          ))}
        </div>
      </div>

      <div className="table-scroll">
        <table className="table" style={{ fontSize: 13 }}>
          <tbody>
            <tr>
              <td style={{ fontWeight: 600 }}>Hole</td>
              {Array.from({ length: 18 }, (_, i) => (
                <td key={i} style={{ textAlign: "center", color: "var(--color-neutral-500)" }}>{i + 1}</td>
              ))}
            </tr>
            <tr>
              <td style={{ fontWeight: 600 }}>Par</td>
              {Array.from({ length: 18 }, (_, i) => <td key={i}>{cell(pars, setPars, i, "Par")}</td>)}
            </tr>
            <tr>
              <td style={{ fontWeight: 600 }}>{distanceWords(unit).row}</td>
              {Array.from({ length: 18 }, (_, i) => <td key={i}>{cell(yards, setYards, i, distanceWords(unit).row)}</td>)}
            </tr>
            <tr>
              <td style={{ fontWeight: 600 }}>S.I.</td>
              {Array.from({ length: 18 }, (_, i) => <td key={i}>{cell(si, setSi, i, "Stroke index")}</td>)}
            </tr>
          </tbody>
        </table>
      </div>

      <PlayedCardsQuestion
        scored={scored}
        pending={pending}
        onKeep={() => save("keep-history")}
        onRescore={() => save("rescore")}
        onCancel={() => setScored(null)}
      />

      {/* SAID WHERE THE PRESS WAS. A card that is refused — a stroke index
          used twice, a par nobody plays — was refused in the line above
          the whole editor: fifty-four boxes and a paste box away from the
          button, and off the top of a laptop's screen (measured
          2026-10-13: none of the sentence in view). So pressing "Add
          course" on a wrong card looked exactly like pressing nothing, on
          the one form where a typo is most likely and matters longest. */}
      {/* A card changed on another screen is information, never red or an alert (D19-UNTOUCHED-BOX, rule 6). */}
      {error && saysChangedElsewhere(error) ? (
        <div style={{ margin: "12px 0 0" }}>
          <SeenLine words={error} />
        </div>
      ) : error && !room ? (
        <p role="alert" className="form-error" style={{ margin: "12px 0 0" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      ) : null}

      {/* In the room the foot holds the form's one press, its Cancel and its refusal. */}
      {!room && (
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || !name.trim()}
          onClick={() => save()}
        >
          <Icon name="check" /> {pending ? "Saving…" : editing ? "Save course" : "Add course"}
        </button>
        <button type="button" className="btn" disabled={pending} onClick={resetForm}>
          Cancel
        </button>
      </div>
      )}
    </div>
  );
  const form = adding || editing !== null;
  const remove = (c: ClubCourse) =>
    startTransition(async () => {
      setError("");
      setNotice("");
      const res = await inWords(() => deleteClubCourse(c.id), { ...lost, nothingTyped: true });
      if (!res.ok) setError(res.error ?? "Couldn't remove the course.");
    });
  const checkSource = (c: ClubCourse) =>
    startTransition(async () => {
      setCheck(null);
      setError("");
      const res = await inWords(() => checkCourseAgainstSource(c.id), { ...lost, nothingTyped: true });
      if (!res.ok) {
        setError(res.error ?? "Couldn't reach the course directory.");
        return;
      }
      setCheck({
        courseId: c.id,
        name: c.name,
        confirmed: !!res.confirmed,
        differences: res.differences ?? [],
        sourceProblem: res.sourceProblem ?? "",
        compared: res.compared,
        shown: res.shown,
      });
    });
  const openLine = (id: string, at: HTMLElement) => {
    if (form || searching || pasting) return setBlocked(true);
    // No Change is taken within a second of the last: the second tap neither shuts the line nor opens the one that came under it.
    if (Date.now() - openedAt.current < NEW_ACT_MS) return;
    openedAt.current = Date.now();
    wasOpen.current.add(id);
    setError("");
    setNotice("");
    setCheck(null);
    setSourceScored(null);
    stood.current = { at, top: at.getBoundingClientRect().top };
    setOpenId(openId === id ? null : id);
  };
  const verify = (c: ClubCourse, on: boolean) => {
    // Today's screen, where Unverify comes under the finger that verified: a second tap takes nothing for a second. The room has no such place.
    if (!room && !on && verifiedHereId === c.id && Date.now() - verifiedAt.current < NEW_ACT_MS) return;
    startTransition(async () => {
      setError("");
      const res = await inWords(() => (on ? verifyCourseCard(c.id, { saw: { pars: c.pars, strokeIndex: c.strokeIndex } }) : unverifyCourseCard(c.id)), { ...lost, nothingTyped: true });
      if (!res.ok) return setError(res.error ?? "Couldn't change the card's status.");
      verifiedAt.current = Date.now();
      setVerifiedHereId(on ? c.id : null);
    });
  };
  /** ONE COURSE, OPEN (page 84): its tees, its card, then the presses; Remove last and alone, and not drawn while the directory's answer stands over it. Out of sight, never gone, while its card's form stands over it. */
  const openCourse = (c: ClubCourse, explainer: ReactNode) => {
    const answered = check?.courseId === c.id;
    return (
      <div hidden={editing === c.id}>
        <TeeEditor courseId={c.id} tees={c.tees} canEdit={canEdit} cardPars={c.pars.length > 0 ? c.pars : null} defaultOpen {...lost} />
        {explainer}
        {c.pars.length > 0 && (
          <p data-card-read="">
            Par {c.pars.join(" ")}
            {!needsStrokeIndex(c.strokeIndex) && <><br />Stroke index {c.strokeIndex.join(" ")}</>}
          </p>
        )}
        {canEdit && (
          <div className="r-course-presses">
            <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => openEdit(c)}>Edit the card</button>
            {/* Once pressed this place is words: "Unverify" never comes under the finger that verified (6.1). */}
            {c.verified ? (
              <span data-verified="">Verified by {verifiedHereId === c.id ? "you" : c.verifiedBy || "the club"}</span>
            ) : (
              <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => verify(c, true)}>Verify card</button>
            )}
            {isDirectorySource(c.sourceUrl) && (
              <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => checkSource(c)}>Check source</button>
            )}
          </div>
        )}
        {!canEdit && c.verified && c.verifiedBy && <p className="text-muted">Card checked by {c.verifiedBy}</p>}
        {canEdit && isDirectorySource(c.sourceUrl) && <p className="text-muted"><b>Check source</b> asks the directory whether an imported card has changed. It never writes: you see what differs and decide.</p>}
        {!c.verified && <p className="text-muted">{c.sourceUrl && `Imported from ${c.sourceUrl} — nobody has checked it against the real card. `}Verify it once it matches the printed card, the stroke index above all: a wrong one sends handicap shots to the wrong holes.</p>}
        {answered && checkBox}
        {canEdit && !answered && (
          <div className="r-course-foot">
            {/* "Remove the course" comes up where Remove stood, so for a second it takes nothing: two taps on Remove remove no course. */}
            <ConfirmButton confirmLabel="Remove the course" note={REMOVE_NOTE} disabled={pending} onConfirm={() => { if (Date.now() - askedAt.current >= NEW_ACT_MS) remove(c); }}
              rest={(ask) => <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => { askedAt.current = Date.now(); ask(); }}><Icon name="trash" /> Remove</button>} />
            {c.verified && <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => verify(c, false)}>Mark as unverified</button>}
          </div>
        )}
      </div>
    );
  };
  const plays = <PlaysExplainer />;
  // A course added comes in at its place once nothing is open; a removed one keeps its line under the one it stood under (6.2, 6.3).
  const placeOf = new Map(courses.map((c, i) => [c.id, i]));
  let last = -1;
  const placed = held.map((h) => {
    if (!h.gone) last = placeOf.get(h.row.id) ?? last;
    return { h, at: h.gone ? last + 0.5 : last };
  });
  const open = form || searching || pasting;
  const lines = open || (openId !== null && placeOf.has(openId)) ? held : placed.sort((a, b) => a.at - b.at).map((p) => p.h);
  const body = (
    <div className="card elev-sm" style={{ gap: 12 }}>
      {!room && (
      <div>
        <span className="card-title" style={{ fontSize: 15 }}>Courses</span>
        {/* One line, the rest an ⓘ away (Ajay, 2026-10-05). */}
        {eventPick ? (
          <MoreInfo short="Where this tournament is played." style={{ marginTop: 4 }}>
            Pick one and nobody is asked again. Pick several — a multi-day event rotating courses, or a league
            where opponents choose their own — and you can set the venue per round, or per match where it
            can&rsquo;t be known in advance.
          </MoreInfo>
        ) : (
          <MoreInfo short="The club&rsquo;s courses, their cards and their tees." style={{ marginTop: 4 }}>
            A course is entered once and every tournament of the club can be played on it. Which course a
            tournament is played on is picked on that tournament&rsquo;s own details.
          </MoreInfo>
        )}
      </div>
      )}

      {(room ? lines : courses).length === 0 ? (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {room ? "No courses yet." : "No courses saved yet. Add one below, or start from a built-in."}
        </p>
      ) : room ? (
        <table className="table r-courses">
          <tbody>
            {lines.map(({ row: c, gone }) => (
              <Fragment key={c.id}>
                <tr data-course-line="">
                  <td>
                    <b>{c.name}</b>
                    <div className="text-muted">
                      {[c.city, c.pars.length > 0 && `par ${c.pars.reduce((s, p) => s + p, 0)}`, c.tees.length > 0 && `${c.tees.length} set${c.tees.length === 1 ? "" : "s"} of tees`].filter(Boolean).join(", ")}
                    </div>
                    {(gone || owedWord(c)) && <div data-owed="">{gone ? "Removed" : owedWord(c)}</div>}
                  </td>
                  <td>
                    {!gone && (
                      <button type="button" className="btn btn-secondary" aria-label={`${canEdit ? "Change" : "Open"} ${c.name}`} aria-expanded={openId === c.id} onClick={(e) => openLine(c.id, e.currentTarget)}>
                        {canEdit ? "Change" : "Open"}
                      </button>
                    )}
                  </td>
                </tr>
                {(openId === c.id || wasOpen.current.has(c.id)) && !gone && (
                  <tr hidden={openId !== c.id}>
                    <td colSpan={2} className={openId === c.id ? "r-course-open" : undefined}>{editing === c.id && formBox}{openCourse(c, plays)}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="table-scroll">
          <table className="table" style={{ fontSize: 13 }}>
            <thead>
              <tr>
                {eventPick && <th style={{ width: 34 }} />}
                <th>Course</th>
                <th style={{ width: 90 }}>Par</th>
                <th style={{ width: 120 }} />
              </tr>
            </thead>
            <tbody>
              {courses.map((c) => (
              <Fragment key={c.id}>
                <tr>
                  {eventPick && (
                    <td>
                      <input
                        type="checkbox"
                        checked={selected.has(c.id)}
                        disabled={!canEdit || pending}
                        onChange={() => toggle(c.id)}
                        aria-label={`Use ${c.name}`}
                      />
                    </td>
                  )}
                  <td style={{ fontWeight: 500 }}>
                    {c.name}
                    {c.city && (
                      <span className="text-muted" style={{ fontSize: 13 }}> · {c.city}</span>
                    )}
                    {/* An imported card is usable but unproven, and the thing
                        that can be wrong about it — the stroke index — is
                        invisible in play. It just sends handicap shots to the
                        wrong holes, for the life of the course. So the state
                        is shown on the row rather than buried. */}
                    {!c.verified && (
                      <span
                        className="tag tag-neutral"
                        // A role, or the label below is ignored (aria-label-needs-a-role.test).
                        role="note"
                        style={{ fontSize: 13, marginLeft: 8, verticalAlign: "middle" }}
                        title={
                          c.sourceUrl
                            ? `Imported from ${c.sourceUrl} — nobody has checked it against the real card.`
                            : "Nobody has checked this card against the real one."
                        }
                        // Where it came from is genuinely per-row, so it stays
                        // here rather than in the shared sentence below the
                        // table — but in the accessible name too, not only in a
                        // `title` a phone never shows.
                        aria-label={
                          c.sourceUrl
                            ? `${c.name}: unverified card, imported from ${c.sourceUrl}`
                            : `${c.name}: unverified card`
                        }
                      >
                        <Icon name="seal-question" aria-hidden /> Unverified
                      </span>
                    )}
                    {c.verified && c.verifiedBy && (
                      // A seal with no accessible name at all: the icon is
                      // decorative markup and the only text — who checked it —
                      // was in a `title`, which a screen reader may never
                      // announce. Named now, and the icon marked as the
                      // decoration it is.
                      <span
                        className="text-muted"
                        style={{ fontSize: 13, marginLeft: 8 }}
                        title={`Checked by ${c.verifiedBy}`}
                        aria-label={`Card checked by ${c.verifiedBy}`}
                        role="img"
                      >
                        <Icon name="seal-check" aria-hidden />
                      </span>
                    )}
                  </td>
                  {/* The course's par, or the fact that it hasn't got one.
                      A cardless venue used to print "72" here — the sum of the
                      placeholder the service falls back to so the row stays
                      editable — which is a par nobody has played, presented as
                      this course's. Importing a course whose card the directory
                      got wrong is exactly how a club ends up looking at it.
                      Pars without a stroke index are the course's pars, with what
                      is missing beside them. */}
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>
                    {c.pars.length > 0 ? (
                      <>
                        {c.pars.reduce((s, p) => s + p, 0)}
                        {needsStrokeIndex(c.strokeIndex) && (
                          <span className="text-muted" style={{ display: "block", fontSize: 13 }}>
                            No stroke index yet
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted" style={{ fontSize: 13, fontVariantNumeric: "normal" }}>
                        No card yet
                      </span>
                    )}
                  </td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {canEdit && (
                      <>
                        {/* The other half of importing a card. Without it the
                            library fills with permanently-unverified courses
                            and the badge stops meaning anything. */}
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ fontSize: 13, padding: "3px 9px", marginRight: 6 }}
                          disabled={pending}
                          title={
                            c.verified
                              ? "Mark this card as needing another check"
                              : "Confirm this card matches the real one — especially the stroke index"
                          }
                          onClick={() => verify(c, !c.verified)}
                        >
                          {c.verified ? "Unverify" : "Verify card"}
                        </button>
                        {/* Only where there is something to check against.
                            Offered from `sourceUrl` rather than a stored flag,
                            so the button appears exactly when the server will
                            honour it. */}
                        {isDirectorySource(c.sourceUrl) && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ fontSize: 13, padding: "3px 9px", marginRight: 6 }}
                            disabled={pending}
                            onClick={() => checkSource(c)}
                          >
                            Check source
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ fontSize: 13, padding: "3px 9px" }}
                          disabled={pending}
                          onClick={() => openEdit(c)}
                        >
                          Edit
                        </button>
                        {/* A stored course card. Re-fetching one costs API
                            quota that is capped at 500 requests a day, so a
                            card removed by a mis-tap is not simply re-added. */}
                        <ConfirmButton
                          className="btn btn-secondary"
                          style={{ fontSize: 13, padding: "3px 9px", marginLeft: 6 }}
                          label="Remove"
                          title="Remove this course"
                          confirmLabel="Remove the course"
                          note={REMOVE_NOTE}
                          disabled={pending}
                          onConfirm={() => remove(c)}
                        />
                      </>
                    )}
                  </td>
                </tr>
                {/* Ratings live with the course rather than on a separate
                    screen: they are what make a handicap mean anything here,
                    and an organizer setting up a venue is exactly the person
                    holding the scorecard they are printed on. */}
                <tr key={`-tees`}>
                  <td colSpan={(canEdit ? 7 : 6) - (eventPick ? 0 : 1)} style={{ paddingTop: 0 }}>
                    <TeeEditor
                      courseId={c.id}
                      tees={c.tees}
                      canEdit={canEdit}
                      // The card the tees' strokes are worked from (GP-1a): none until the club has one.
                      cardPars={c.pars.length > 0 ? c.pars : null}
                      {...lost}
                      /* Unfolded for the course somebody was sent here to fix.
                         Arriving on a deep link to find the thing folded away
                         is the disclosure working against the link. */
                      defaultOpen={c.id === openCourseId}
                    />
                  </td>
                </tr>
              </Fragment>
              ))}
            </tbody>
          </table>
          {/* Once, under the whole library — see `PlaysExplainer`. Per course
              it was the same paragraph repeated for every venue the club has. */}
          {plays}
        </div>
      )}

      {/* What "Unverified" costs, once for the table.
          The badge showed the STATE on the row — which the comment above it
          claims credit for — and left the stakes in a `title`. The stakes are
          the whole reason the badge exists, and they are not obvious: a wrong
          stroke index is invisible in play. It does not look wrong, it just
          sends handicap shots to the wrong holes, every round, for as long as
          the course is on the list.

          One sentence rather than one per row: it is the same sentence for
          every unverified card, and repeating it down a table is noise. */}
      {/* What the directory says now, and nothing more.
          Checking never writes. A confirmed card is a person at this club
          stating a fact about a real course; the source is a community
          database this app has already watched be wrong — pars sorted
          longest-to-shortest on a real course, with a valid stroke index and
          the right total, so every arithmetic check passed. So the source may
          report a difference and explain it, and it may not overrule anyone.
          Taking it is the separate, deliberate button below. */}
      {!room && checkBox}

      {/* What "Check source" does, said once for the table rather than hidden
          in a tooltip on every row. The reassurance is the whole point of the
          button — an organizer will not press something that might quietly
          rewrite a card they confirmed. */}
      {!room && canEdit && courses.some((c) => isDirectorySource(c.sourceUrl)) && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          <Icon name="arrows-clockwise" /> <b>Check source</b> asks the directory whether an
          imported card has changed. It never writes: you see what differs and decide.
        </p>
      )}

      {!room && courses.some((c) => !c.verified) && (
        // One line, the reason an ⓘ away (Ajay, 2026-10-05).
        <MoreInfo short={<><Icon name="seal-question" /> Unverified: check its stroke index against the real card.</>}>
          An <b>unverified</b> card was imported and nobody has checked it against the real one. The
          part that matters is the stroke index: it is invisible in play, so a wrong one quietly sends
          handicap shots to the wrong holes for as long as the course is on this list.
        </MoreInfo>
      )}

      {/* A club plays at its own course. Setting it here means every new
          tournament starts there and nobody picks a venue they were never
          going to change. Societies leave it unset — several venues is their
          normal case, not an exception. */}
      {courses.length > 0 && canEdit && (
        <div style={{ maxWidth: 340 }}>
          <CoursePicker
            label={`${leadingNoun(org.noun)}’s home course`}
            // The town and the card status come free here, and this is the
            // list where they matter most: a club with two courses called
            // Hillcrest cannot tell them apart by name, and setting a home
            // course that has no card yet is worth knowing before every new
            // tournament starts there.
            options={courses.map((c) => ({
              id: c.id,
              name: c.name,
              city: c.city,
              hasCard: c.hasCard,
              cardNote: c.cardNote,
            }))}
            value={homeCourseId ?? ""}
            disabled={pending || (Boolean(room) && open)}
            noneLabel="None — choose per tournament"
            searchDirectory
            hint="applies to new tournaments; existing ones keep their venues"
            onChange={(chosen) => {
              const id = chosen || null;
              setHomeCourseId(id);
              setError("");
              startTransition(async () => {
                const res = await inWords(() => setHomeCourse(id), { ...lost, nothingTyped: true });
                if (!res.ok) {
                  setHomeCourseId(homeCourseId); // the one last known to be stored
                  setError(res.error ?? "Couldn't set the home course.");
                } else setNotice(id ? "New tournaments will start at this course." : "Home course cleared.");
              });
            }}
          />
        </div>
      )}

      {eventPick && selectedCount > 1 && (
        <p
          style={{
            fontSize: 13,
            margin: 0,
            padding: "8px 11px",
            borderRadius: "var(--radius-md)",
            background: "color-mix(in srgb, var(--color-accent) 12%, transparent)",
          }}
        >
          <Icon name="flag" /> {selectedCount} venues — set the course per round on
          {" "}{screenName("/stages")}, and per match in {screenName("/entry")} where it varies.
        </p>
      )}

      {/* Up here for what is pressed up here — a tick-box, Verify, Remove. A
          refusal of the CARD is said in the editor, beside its own button: see
          the note there. */}
      {error && !room && !(adding || editing) && (
        // Under the whole table, its notes and the home course: on a phone a refused tick was answered below the screen.
        <p role="alert" ref={bringIntoView} style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      {notice && !room && (
        <p style={{ fontSize: 13, margin: 0, color: "var(--color-accent-200)" }}>
          <Icon name="check-circle" /> {notice}
        </p>
      )}

      {canEdit && searching && (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12 }}>
          <CourseSearch />
          {room ? (
            // The other two ways stand under the look-up; the foot has Cancel.
            <div className="r-course-presses">
              <button type="button" className="btn btn-secondary" onClick={() => { setSearching(false); setPasting(true); }}>Paste a card</button>
              <button type="button" className="btn btn-secondary" onClick={() => { resetForm(); setSearching(false); setAdding(true); }}>Type it in</button>
            </div>
          ) : (
          <button type="button" className="btn btn-ghost" style={{ alignSelf: "flex-start" }} onClick={() => setSearching(false)}>
            Done
          </button>
          )}
        </div>
      )}

      {canEdit && pasting && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <CardImport defaultCity={clubCity} cardScanAvailable={cardScanAvailable} onDone={(added) => { setPasting(false); setNotice(`${added} added.`); }} />
          {!room && (
          <button type="button" className="btn btn-ghost" style={{ alignSelf: "flex-start" }} onClick={() => setPasting(false)}>
            Done
          </button>
          )}
        </div>
      )}

      {!room && canEdit && !adding && !editing && !pasting && !searching && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {/* Fastest first. Looking a course up fills the card AND the rated
              tee sets, which is the part a club otherwise types twice — but it
              covers US courses only, so the two paths that always work stay
              right beside it rather than behind it. */}
          <button type="button" className="btn" onClick={() => { setCheck(null); setSearching(true); }}>
            <Icon name="magnifying-glass" /> Look up a course
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => { resetForm(); setAdding(true); }}>
            <Icon name="plus" /> Add a course
          </button>
          {/* The bundled "presets" that used to sit here were four invented
              courses with invented stroke indexes. Pasting the real card off
              the club website takes about the same number of clicks and is
              the actual course. */}
          <button type="button" className="btn btn-secondary" onClick={() => setPasting(true)}>
            <Icon name="clipboard-text" /> Paste a card
          </button>
        </div>
      )}

      {(!room || adding) && formBox}
    </div>
  );
  if (!room) return body;
  // The question about played cards has its three answers in the card: the foot offers nothing until it is answered.
  const asks = form && scored !== null;
  const press: DockPress | null =
    !canEdit || asks || searching || pasting
      ? null
      : form
        ? { label: editing ? "Save course" : "Add course", act: "save", busy: pending ? "Saving…" : null, off: !name.trim(), problem: error && !saysChangedElsewhere(error) ? error : null, onPress: () => save() }
        : { label: "Add a course", act: "add", problem: error || null, onPress: () => { setError(""); setNotice(""); setCheck(null); setOpenId(null); setSearching(true); } };
  return room({
    totals: `${courses.length} course${courses.length === 1 ? "" : "s"}`,
    line: asks ? "Answer the question first." : form ? notice || name.trim() : open ? "" : notice,
    blocked,
    press,
    cancel: open && !asks ? () => { resetForm(); setSearching(false); setPasting(false); } : null,
    children: body,
  });
}
