"use server";
import { revalidatePath } from "next/cache";
import { boardChanged } from "@/lib/services/board-refresh";
import { noteRoundsScoredWithNoCourse } from "@/lib/services/course-not-chosen";
import { playedOnBy } from "@/lib/services/courses";
import { prisma } from "@/lib/db";
import { keepsItsCourse } from "@/lib/services/course-played";
import { CARD_CHANGED, settlePlayedCards, writeScoringCard } from "@/lib/services/corrected-card";
import {
  cardsBefore,
  closedRoundsGivenACard,
  CourseNotSaved,
  flightTeeRefusal,
  leftWithNoCard,
  mayBeDeleted,
  whatTheCardWouldChange,
} from "@/lib/services/course-after-scores";
import type { CourseForAMatch } from "@/lib/services/match-course-saved";
import { matchLeavesItsCourse, matchPlayedAt, matchVenueRefusal, type PlayedWhere } from "@/lib/services/match-played-at";
import { roundChangedMeanwhile } from "@/lib/services/round-as-read";
import { courseGoneSince, onlyItsTeesOrNine, recordMovedRound, roundMayMove } from "@/lib/services/round-course-saved";
import { scoredOffTheSet } from "@/lib/services/set-of-tees-in-use";
import { tournamentRead, tournamentsRead } from "@/lib/services/tournament-read";
import { holdEveryTournamentAt } from "@/lib/services/tournaments-at-a-course";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { acrossRoundsRefusal, acrossRoundsRefusalUnderLock, roundRefusal } from "@/lib/services/round-change";
import { putTheSetOnItsRounds, roundsKeepTheOnlyCourse, venueAsked, writeRoundVenue } from "@/lib/services/round-venue";
import { chooseTheCourseItWasPlayedOn, type CourseChosenAnswer } from "@/lib/services/round-course-put-right";
import { removalRefusalFor, roundsThatKeepTheirTees, roundsThatKeepTheirTeesUnderLock, sameRounds } from "@/lib/services/tees-in-use";
import { chosenOverUnseen, type TeePress } from "@/lib/services/tee-press";
import { sameFigures, typedTeesRefusal } from "@/lib/domain/tees-held";
import { isDistanceUnit } from "@/lib/domain/distance-unit";
import { getSession } from "@/lib/auth";
import { sessionOnScreen, sessionOrRefusal } from "@/lib/services/shown-event";
import { archiveRefusalFor, archiveRefusalOf, assertEventWritable } from "@/lib/services/club-archive";
import { checkRateLimit } from "@/lib/rate-limit";
import { settingsOf } from "@/lib/services/tournament";
import { playerTeeCounts } from "@/lib/tournament-settings";
import { entryRefusalFor } from "@/lib/domain/round-scoring";
import type { Course, Prisma } from "@prisma/client";
import { hasUsableIndex, parseHoleArray } from "@/lib/courses";
import { changedLookAgain, checkSourceAgain, lookAgain, sameFigure, savedAndKept, savedChangedAndKept, type SeenFact } from "@/lib/domain/seen-figure";
import { pressAsSeen, sawOf } from "@/lib/services/seen-press";
import { needsStrokeIndex } from "@/lib/domain/card-trust";
import { teeCard, teeParToStore } from "@/lib/domain/tee-par";
import { parseCard, cardRefusal } from "@/lib/domain/scorecard-parse";
import { clubCardToStore } from "@/lib/domain/club-course-card";
import type { Near } from "@/lib/domain/course-ranking";
import {
  searchDirectoryWithNotice,
  fetchDirectoryCourse,
  fetchLiveDirectoryCourse,
} from "@/lib/services/course-directory";
import {
  cardDifferences,
  directorySourceUrl,
  directoryIdFrom,
  catalogueRefusal,
  type CardDifference,
  type DirectoryHit,
} from "@/lib/domain/course-directory";
import { chosenEventTee, importedTee, matchCourse, teeAfterVenue, teeProblems } from "@/lib/domain/venue";
import { libraryOrganizationFor, organizationIdsForPlayer } from "@/lib/services/organization";
import { addCourseToLibrary } from "@/lib/services/course-library";
import { holesPlayed } from "@/lib/domain/handicap";
import { alreadyRemoved, courseRemovedLine, detailsClosedRound, detailsSideGames } from "@/lib/domain/course-after-scores-words";
import { markCourseCardChecked } from "@/lib/services/course-card-checked";
import { organizationAccess, organizationAccessFor } from "@/lib/services/org-access";
import {
  cardImportProblem,
  courseInputProblem,
  playedChoice,
  teeInputProblem,
  type CourseResult,
  type PlayedCardChoice,
} from "@/lib/domain/course-payload";
import { nineTwiceStrokeIndex } from "@/lib/domain/hole-number";
import { onceTaken, DIRECTORY_CARD_CHANGED, type ScoringCard, type TakePress } from "@/lib/domain/take-as-checked";
import { oneId } from "@/lib/domain/one-id";

/**
 * The club's course library, and which venue a round or match was played on.
 *
 * Courses belong to the organization so a venue survives the tournament it
 * was first entered for. Assigning one to a round or a match is how a
 * rotating or venue-less event says where play actually happened.
 */

const NINES = ["full", "front", "back"] as const;
const cleanNine = (n: string) => (NINES.includes(n as (typeof NINES)[number]) ? n : "full");

/**
 * Everything on this screen changed — and so did the public board.
 *
 * `revalidatePath` clears the router cache; it does NOT touch the per-event
 * board entry, which is an `unstable_cache` keyed and tagged separately.
 * Without this, a change here waits out the board's sixty-second backstop
 * before a spectator sees it.
 *
 * The event comes from the SESSION, because every action in this file
 * already operates on the caller's own tournament.
 */
async function refresh() {
  revalidatePath("/", "layout");
  const session = await getSession();
  if (session?.eventId) boardChanged(session.eventId);
}

/** Organizer of the open tournament, plus the club that owns it. */
async function requireOrganizerOrg(): Promise<{ organizationId: string; eventId: string }> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin") throw new Error("Organizer access required");
  const event = await prisma.event.findUnique({
    where: { id: session.eventId },
    select: { organizationId: true },
  });
  if (!event) throw new Error("Event not found");
  // The club's courses are reached through the open tournament, and a card
  // edited here rescores that tournament's played cards: an archived one is
  // read-only (2026-10-21).
  await assertEventWritable(session.eventId);
  return { organizationId: event.organizationId, eventId: session.eventId };
}

/** Why a press on the club's courses was refused, said where the press was. */
const KEEPER_REFUSAL = "Only a Commissioner or Admin can change the club's courses.";

/** A row of the card as the club compares it: a hole with nothing (blank, or the 0 a card with no index holds) is nothing. */
const holeRow = (v: unknown): (number | null)[] | null => {
  const list: unknown = typeof v === "string" ? parseHoleArray(v) : v;
  if (!Array.isArray(list)) return null;
  const row = list.map((x) => (x === "" || x === null || x === undefined || Number(x) === 0 ? null : Number(x)));
  return row.some((x) => x !== null) ? row : null;
};
/** Two rows of a card are the same row (`holeRow`: `""`, `[]` and eighteen zeros are all "nothing"), whether stored text or a list. */
const sameHoles = (a: unknown, b: unknown): boolean => JSON.stringify(holeRow(a)) === JSON.stringify(holeRow(b));
/** Two scoring cards are the same card, both rows, whether stored text or lists. */
const sameCard = (a: { pars: unknown; strokeIndex: unknown }, b: { pars: unknown; strokeIndex: unknown }): boolean =>
  sameHoles(a.pars, b.pars) && sameHoles(a.strokeIndex, b.strokeIndex);
const textOf = (_p: string, v: unknown) => String(v ?? "").trim();
/** The facts of a course's card (D19-UNTOUCHED-BOX): the pars and the stroke indexes decide; the rest is plain. */
const CARD_FACTS: readonly SeenFact[] = [
  { name: "pars", parts: ["pars"], decides: true, clean: (_p, v) => holeRow(v) },
  { name: "strokeIndex", parts: ["strokeIndex"], decides: true, clean: (_p, v) => holeRow(v) },
  { name: "yards", parts: ["yards"], decides: false, clean: (_p, v) => holeRow(v) },
  { name: "name", parts: ["name"], decides: false, clean: textOf },
  { name: "city", parts: ["city"], decides: false, clean: textOf },
  { name: "distanceUnit", parts: ["distanceUnit"], decides: false, clean: textOf },
];
/** The facts of a set of tees: the rating and the slope are one fact, and decide; the name, gender and par are plain. */
const TEE_FACTS: readonly SeenFact[] = [
  { name: "figures", parts: ["courseRating", "slopeRating"], decides: true, clean: (p, v) => (p === "slopeRating" ? Math.round(Number(v)) : Number(v)) },
  { name: "name", parts: ["name"], decides: false, clean: textOf },
  { name: "gender", parts: ["gender"], decides: false, clean: textOf },
  { name: "par", parts: ["par"], decides: false, clean: (_p, v) => Number(v) },
];

/**
 * WHO MAY KEEP THE CLUB'S COURSES (R2a, Security Lead S3).
 *
 * `requireOrganizerOrg` wanted an open tournament and its admin, so a club's
 * secretary with no tournament yet (`role: "player"`, no event) could keep no
 * course at all. One function now answers for the ten library actions, and the
 * argument is REQUIRED because the two kinds of press are not the same risk:
 *
 *   "add"     puts something NEW in the library: a course, a tee set, a card
 *             confirmed. It touches nothing the club already holds, so an
 *             organizer of one tournament (a guest organizer, added by
 *             `addAccount`, with no membership) may still add an away day.
 *   "change"  alters or removes what the club holds: the home course, a delete,
 *             a card overwritten (`settlePlayedCards` re-scores OTHER
 *             tournaments' played rounds), a confirmation withdrawn. That is
 *             the upward leak `org-access.ts` closed for club settings, so it
 *             also asks `canEdit` of the club.
 *
 * WITH NO TOURNAMENT open (`session.eventId === ""`, and ONLY then): the club
 * the person runs, and `canEdit` of it. A session that HAS a tournament and is
 * not its admin is refused as it always was, never allowed to fall through to
 * the club branch on "not admin" or "event not found".
 *
 * Refusals come back as `{ refused }` in words, so a button shows them beside
 * itself instead of the error screen. Not signed in still throws. The session
 * is `getSession()`'s (through `sessionOrRefusal`) and nothing else, so a held sign-in (`maySignInNow`) is
 * refused before any branch.
 */
async function requireCourseKeeper(
  what: "add" | "change",
): Promise<{ organizationId: string; eventId: string | null } | { refused: string }> {
  const press = await sessionOrRefusal();
  if ("refused" in press) return press;
  const { session } = press;
  if (!session) throw new Error("Not authenticated");

  if (session.eventId === "") {
    const access = await organizationAccess(session);
    if (!access?.canEdit) return { refused: KEEPER_REFUSAL };
    return { organizationId: access.organizationId, eventId: null };
  }

  if (session.role !== "admin") return { refused: "Only the tournament's organizer can change its courses." };
  const event = await prisma.event.findUnique({
    where: { id: session.eventId },
    select: { organizationId: true },
  });
  if (!event) throw new Error("Event not found");
  if (what === "change") {
    const access = await organizationAccessFor(session.email, event.organizationId, session.role);
    if (!access.canEdit) return { refused: KEEPER_REFUSAL };
  }
  // A card edited here re-scores that tournament's played cards: an archived
  // one is read-only (2026-10-21).
  try {
    await assertEventWritable(session.eventId);
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { refused };
    throw e;
  }
  return { organizationId: event.organizationId, eventId: session.eventId };
}

/**
 * Organizer OR ASSISTANT of the open tournament, plus the club that owns it.
 *
 * For `setStageCourse` alone — Ajay, 2026-09-27: assistants may set a round's
 * course and tees. Everything else in this file that reshapes a course, a
 * library or a flight stays on `requireOrganizerOrg`.
 */
async function requireStaffOrg(): Promise<{ organizationId: string; eventId: string }> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") throw new Error("Staff access required");
  const event = await prisma.event.findUnique({
    where: { id: session.eventId },
    select: { organizationId: true },
  });
  if (!event) throw new Error("Event not found");
  await assertEventWritable(session.eventId);
  return { organizationId: event.organizationId, eventId: session.eventId };
}

/**
 * There is no `holeArray(values, fallback)` any more: a blank box was filled with 4, 400 or 1..18 and
 * stored as a real card. `clubCardToStore` (domain/club-course-card.ts) refuses a blank instead.
 */
function cardToStoreOrRefuse(c: { pars: number[]; yards?: number[]; strokeIndex: number[] }) {
  const s = clubCardToStore({ pars: c.pars, yards: c.yards ?? [], strokeIndex: c.strokeIndex }, 18);
  if (!s.ok || !s.hasCard) throw new Error(s.ok ? "No card to store." : s.error);
  return { pars: s.pars, yards: s.yards, strokeIndex: s.strokeIndex };
}

/**
 * Stroke index must be a permutation of 1..N, for whatever N the card is.
 *
 * Handicap allocation walks the indexes in order to decide which holes a
 * player receives shots on, so a duplicate or a gap doesn't degrade the
 * result — it silently allocates the wrong shots on the wrong holes and
 * every net match on the course is quietly wrong. Worth rejecting rather
 * than papering over.
 */
function strokeIndexProblem(values: number[], holes = 18): string | null {
  const filled = values.filter((v) => Number.isFinite(v) && v > 0);
  if (filled.length === 0) return null; // none given: stored as none (`clubCardToStore`), never as hole order

  if (filled.length < holes) return `Fill in all ${holes} stroke indexes, or leave them all blank.`;
  const sorted = [...values].slice(0, holes).map((v) => Math.round(v)).sort((a, b) => a - b);
  const expected = Array.from({ length: holes }, (_, i) => i + 1);
  if (sorted.some((v, i) => v !== expected[i])) {
    return `Stroke indexes must use each number 1–${holes} exactly once.`;
  }
  return null;
}

/** What an organizer has decided about the rounds already scored on a card. */
export type { PlayedCardChoice };

/** The place after a course's last set of tees. The first set is what a player with no tees chosen is given, so a set added never ties with it. */
async function nextTeePosition(courseId: string, db: Prisma.TransactionClient = prisma): Promise<number> {
  const max = await db.tee.aggregate({ where: { courseId }, _max: { position: true } });
  return (max._max.position ?? -1) + 1;
}

/**
 * A card that moved between this press's read and its write, said to a press that said what it saw (Golf, "Three sentences, 23 Dec",
 * section 2): the half that moved, in the look-again words, with the card now held as `changed`, so the screen keeps the typing and
 * the next press travels with the new set. Both halves moved, or neither can be told apart: the card as a whole.
 */
async function cardMovedSince(read: { id: string; name: string; pars: string; strokeIndex: string }): Promise<CourseResult> {
  const now = await prisma.course.findFirst({ where: { id: read.id }, select: { pars: true, strokeIndex: true } });
  if (!now) return { ok: false, error: "Course not found." };
  const parsMoved = !sameHoles(read.pars, now.pars);
  const indexMoved = !sameHoles(read.strokeIndex, now.strokeIndex);
  const half = parsMoved !== indexMoved;
  const subject = half ? `The ${parsMoved ? "pars" : "stroke indexes"} of ${read.name}` : `The card of ${read.name}`;
  return {
    ok: false,
    error: changedLookAgain(subject, half),
    changed: { pars: parseHoleArray(now.pars) ?? [], strokeIndex: parseHoleArray(now.strokeIndex) ?? [] },
  };
}

export interface ClubCourseInput {
  id?: string;
  /**
   * What to do about rounds already scored against this card.
   *
   * "ask" (the default) refuses with `needsConfirm` and the counts, so the
   * organizer decides rather than discovering it afterwards.
   * "keep-history" copies the OLD card onto every played event that has
   * none of its own, so their results stand and the venue moves on.
   * "rescore" applies the new card everywhere, which is what saving has
   * always done.
   */
  played?: PlayedCardChoice;
  name: string;
  city?: string;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  /**
   * "yards" | "metres" — what `yards` is measured in (domain/distance-unit.ts).
   * Anything else is ignored, leaving the course's unit as it was: a caller
   * written before this field existed changes nothing about it.
   */
  distanceUnit?: string;
}

/**
 * Add or update a course in the club library.
 *
 * Always eighteen holes, even for a nine-hole venue — a nine is selected at
 * play time from a full card, so storing halves would make "back nine"
 * meaningless and force the same course to be entered twice.
 */
/** A course as a screen sends it: an edit may leave out whatever nobody typed in (rule 1); a new course sends its name and all three rows. */
export type ClubCourseEdit = Partial<ClubCourseInput> & { saw?: Record<string, unknown> };

export async function saveClubCourse(sent: ClubCourseEdit): Promise<CourseResult> {
  // An edit's rows not sent are filled from what is held before anything reads them; a new course's are refused by `courseInputProblem`.
  let input = sent as ClubCourseInput & { saw?: Record<string, unknown> };
  /**
   * AN EDIT SENDS WHAT WAS CHANGED, AND THE CARD IS NEVER PUT OVER ONE NOBODY SAW (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling
   * of 22 Dec 2026, "Forms still to cover"). The eighteen pars and the eighteen stroke indexes each decide every net score (rule 2):
   * changed over a set another screen saved since it was seen, the whole press is refused in words. The name, the town and the
   * yardages are plain. What an edit does not send is filled from the course as held, so the card is still judged whole, and only
   * what it sends is written.
   */
  let early: Awaited<ReturnType<typeof requireCourseKeeper>> | null = null;
  let writes: ReadonlySet<string> | null = null;
  /**
   * ONE READ (the review of 23 Dec, item 1): the press is judged on `heldRow`, and the same row is the `old` of the card's guarded
   * write. A card saved by another screen after this read is not judged unseen-free and then matched by a second read: the write
   * finds it moved, and the press is refused in the look-again words, never CARD_CHANGED (Golf, "Three sentences", section 2).
   */
  let heldRow: Course | null = null;
  /** "Saved." and the half of the card this press did not send, kept because another screen changed it (Q1). */
  let keptSaid: string | null = null;
  const saidWhatItSaw = sawOf(input) !== undefined;
  const editId = input && typeof input === "object" && typeof (input as { id?: unknown }).id === "string" ? (input as { id: string }).id : "";
  if (input?.id && oneId(input.id) === null) return { ok: false, error: "Course not found." };
  if (editId) {
    early = await requireCourseKeeper("change");
    if ("refused" in early) return { ok: false, error: early.refused };
    const held = await prisma.course.findFirst({ where: { id: editId, organizationId: early.organizationId } });
    if (!held) return { ok: false, error: "Course not found." };
    heldRow = held;
    const asHeld = {
      name: held.name, city: held.city, distanceUnit: held.distanceUnit,
      pars: parseHoleArray(held.pars) ?? [], yards: parseHoleArray(held.yards) ?? [], strokeIndex: parseHoleArray(held.strokeIndex) ?? [],
    };
    const judged = pressAsSeen(CARD_FACTS, asHeld, input);
    if (!judged.ok) {
      await refresh();
      return { ok: false, error: changedLookAgain(`The ${judged.fact === "pars" ? "pars" : "stroke indexes"} of ${held.name}`, true), changed: judged.changed };
    }
    writes = new Set(judged.write);
    const keptHalves = judged.kept.filter((f) => f === "pars" || f === "strokeIndex");
    if (saidWhatItSaw && keptHalves.length > 0) {
      keptSaid = savedChangedAndKept(keptHalves.length === 2 ? `The card of ${held.name}` : `The ${keptHalves[0] === "pars" ? "pars" : "stroke indexes"} of ${held.name}`, keptHalves.length === 1);
    }
    input = { ...asHeld, ...input, ...judged.whole, id: editId } as ClubCourseInput;
  }
  // Types are erased: look at the payload before anything reads it.
  const shape = courseInputProblem(input);
  if (shape) return { ok: false, error: shape };
  const gate = early ?? (await requireCourseKeeper(input.id ? "change" : "add"));
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Enter a course name." };

  /**
   * How long this card is, taken from the card rather than assumed.
   *
   * Nine is a golf course. Assuming eighteen here turned a real nine-hole
   * course into eighteen the moment anybody opened it in the editor and
   * pressed save.
   */
  const holes = holesPlayed(input.pars.length);
  // An empty box is not a par: nothing is invented (domain/club-course-card.ts).
  const stored = clubCardToStore(input, holes);
  if (!stored.ok) return { ok: false, error: stored.error };
  const siProblem = strokeIndexProblem(input.strokeIndex, holes);
  if (siProblem) return { ok: false, error: siProblem };

  const data = {
    name,
    city: (input.city ?? "").trim(),
    pars: stored.pars,
    yards: stored.yards,
    strokeIndex: stored.strokeIndex,
    // Validated at the boundary — this is a public endpoint — and only
    // written when it is one of the two real units. The numbers are never
    // converted; only the label they are read under changes.
    ...(isDistanceUnit(input.distanceUnit) ? { distanceUnit: input.distanceUnit } : {}),
  };

  /**
   * The same standard as every other way a card gets in.
   *
   * This checked the stroke index and nothing else, so a par of 9, a total
   * no course plays, or a routing sorted longest-to-shortest all saved
   * without complaint — while the identical card pasted two panels away was
   * refused. The editor is where a club types a card by hand, which is
   * exactly where a typo lives.
   *
   * Checked against what will be STORED, not what was typed. A course with no
   * card (name only) has nothing to judge and is stored with no card.
   */
  if (stored.hasCard) {
    // Pars known, index missing: judge the pars alone (the same judge the directory import uses
    // for a card with no index); such a course is stored but reads as "no card" until its index is added.
    const refusal = stored.hasIndex
      ? cardRefusal(
          JSON.parse(data.pars) as number[],
          JSON.parse(data.yards) as number[],
          JSON.parse(data.strokeIndex) as number[],
          holes,
        )
      : catalogueRefusal(JSON.parse(data.pars) as number[], new Array(holes).fill(0), holes as 9 | 18);
    if (refusal) return { ok: false, error: refusal };
  }

  if (input.id) {
    const existing = heldRow ?? (await prisma.course.findFirst({ where: { id: input.id, organizationId } }));
    if (!existing) return { ok: false, error: "Course not found." };

    /**
     * STILL NO INDEX, SO THE STORED "NO INDEX" STAYS AS IT IS. The directory writes it as eighteen zeros,
     * which the card readers take as a gross card; `""` would take the whole card away from the gross rounds
     * on this course for an edit to its town (S2b).
     */
    const storedIndex = parseHoleArray(existing.strokeIndex);
    if (stored.hasCard && !stored.hasIndex && storedIndex?.length === holes && needsStrokeIndex(storedIndex)) {
      data.strokeIndex = existing.strokeIndex;
    }
    // Only what this press changed is written: a set it did not send is the club's, whoever saved it (D19-UNTOUCHED-BOX).
    const written = writes;
    const edit: Partial<typeof data> = written ? Object.fromEntries(Object.entries(data).filter(([k]) => written.has(k))) : data;
    // Sent as the club holds it (a resend, a double tap): Saved, and nothing is written (rule 4). What an earlier save of this card
    // left unfinished is still finished by this one (H13-2: "the next save of this course finishes it, whether or not the card changes").
    if (written && Object.keys(edit).length === 0) {
      const finished = await writeScoringCard(existing, organizationId, {}, { pars: existing.pars, strokeIndex: existing.strokeIndex }, null);
      await refresh();
      // The card moved after this read: nothing is taken off record (rule 4 writes nothing), the save that moved it worked what was
      // owed, and if that save stopped part way, the record stays and its own answer names it. This press, which wrote nothing, is Saved,
      // and says so (`already`): it kept no round on its old card, whatever was answered, and another desk may have re-scored them.
      return { ...(finished.ok ? finished : { ok: true }), courseId: input.id, already: true, ...(keptSaid ? { said: keptSaid } : {}) };
    }

    /**
     * A CARD IS HISTORY THE MOMENT SOMETHING HAS BEEN SCORED ON IT.
     *
     * `resolveCourse` prefers the linked course over an event's own card,
     * so correcting a stroke index or a par here rewrites every round ever
     * played on this venue. Measured on 2026-09-17: a completed medal read
     * "level par", the club corrected the 1st from a 4 to a 5, and the same
     * finished tournament read "-1".
     *
     * A venue is a live record; the card a round was scored against is
     * history. `deleteClubCourse` keeps to the same rule by refusing: a
     * course with scores on it cannot be removed. Editing one has two sane
     * answers, so it asks.
     *
     * ONLY THE SCORING HALF COUNTS. A rename, a city, or a yardage cannot
     * change a result — `cardRefusal` says yardage is never scored off — so
     * those save without a question, as they always did.
     */
    const scoringChanged =
      (edit.pars !== undefined && existing.pars !== edit.pars) || (edit.strokeIndex !== undefined && existing.strokeIndex !== edit.strokeIndex);
    const mode: PlayedCardChoice = playedChoice(input.played);

    // What the course will hold once this is saved: the half that was sent, and the half that was not as it was read.
    const next = { pars: edit.pars ?? existing.pars, strokeIndex: edit.strokeIndex ?? existing.strokeIndex };
    const settled = scoringChanged ? await settlePlayedCards(existing, organizationId, mode, next) : null;
    if (settled && "refused" in settled) { await refresh(); return settled.refused; }

    const worked = await writeScoringCard(existing, organizationId, edit, next, settled && { mode, asked: settled.asked, door: "editor" });
    // Refused over somebody else's card: the screen still holds the one before it, and a save from that would undo theirs.
    if (!worked.ok) {
      await refresh();
      return worked.error === CARD_CHANGED && saidWhatItSaw ? await cardMovedSince(existing) : worked;
    }
    await refresh();
    return { ...worked, courseId: input.id, ...(keptSaid ? { said: keptSaid } : {}) };
  }

  const added = await addCourseToLibrary({ organizationId, origin: "entered", data });
  if (!added.ok) return { ok: false, error: added.error };
  await refresh();
  return { ok: true, courseId: added.courseId };
}

/** A course somebody else has removed: the list is drawn again too, or it goes on offering it. */
async function goneFromTheLibrary(): Promise<CourseResult> {
  await refresh();
  return { ok: false, error: "Course not found." };
}

/**
 * Remove a course from the library.
 *
 * A COURSE WITH SCORES ON IT IS NOT REMOVED, AND NEITHER IS ONE A PUBLISHED TOURNAMENT IS STILL TO PLAY (golf ruling, 2026-12-20).
 * What it is refused over, in which order and in which words, is `mayBeDeleted` (`deletionRefusal`, with the side games asked).
 *
 * Until then its card was copied onto each tournament that would lose it, so that the strokes lived on and the course did not. The
 * copy saved the par and the stroke index and lost the tees: a live tournament's next card was worked off no rating at all, and a
 * round of a tournament with two courses, which has no card of its own to copy to, was read off the other one. Nothing is copied now.
 *
 * A CASUAL ROUND IS KEPT IN THE PLAYER'S OWN NAME, in an organization of its own, so the tournaments are looked for everywhere and
 * not only in the club. Those are counted and never named.
 *
 * ASKED WITH EVERY ONE OF THEM LOCKED, in one order, and then the course: a score, or a round given this course, that lands while the
 * Organizer is pressing is seen. A tournament that took the course in between was not locked, so the press is told to try again.
 */
export async function deleteClubCourse(courseId: string): Promise<CourseResult> {
  courseId = oneId(courseId) ?? "";
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return goneFromTheLibrary();

  const actor = (await getSession())?.name || "system";
  const refused = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx: Prisma.TransactionClient): Promise<{ ok: false; error: string } | null> => {
          const now = await holdEveryTournamentAt(tx, courseId);
          const there = await tx.course.findUnique({ where: { id: courseId }, select: { id: true } });
          if (!there) return { ok: false, error: alreadyRemoved(course.name) };
          if (now === null) return { ok: false, error: EVENT_BUSY_REFUSAL };

          const tournaments = await tournamentsRead(tx, { id: { in: now } });
          const why = await mayBeDeleted(tx, tournaments, courseId, organizationId, new Date());
          if (why) return { ok: false, error: why };

          for (const t of tournaments) {
            // One of two courses with none chosen: the rounds scored with neither read the one that is left.
            if (t.said.venues.includes(courseId)) await noteRoundsScoredWithNoCourse(tx, t.id, null);
            if (t.archived || t.casual) continue;
            await tx.auditLog.create({ data: { eventId: t.id, matchId: null, actor, action: "course.removed", detail: courseRemovedLine(course.name) } });
          }
          await tx.course.delete({ where: { id: courseId } });
          return null;
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  // Refreshed after a refusal too: where somebody else has removed it, the list on screen still shows it.
  await refresh();
  return refused ?? { ok: true };
}

/**
 * Set the club's own course.
 *
 * Every tournament the club creates afterwards starts there, so the venue
 * question disappears for the case where it has one obvious answer. Existing
 * tournaments are deliberately untouched — same rule as the house play
 * settings: changing a default must never rewrite an event already running.
 */
export async function setHomeCourse(courseId: string | null): Promise<CourseResult> {
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;

  if (courseId && oneId(courseId) === null) return { ok: false, error: "Course not found." };
  if (courseId) {
    const owned = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
    if (!owned) return goneFromTheLibrary();
  }

  await prisma.organization.update({
    where: { id: organizationId },
    data: { defaultCourseId: courseId },
  });
  await refresh();
  return { ok: true };
}

/**
 * Set which courses this tournament may be played on.
 *
 * One is the ordinary case and turns every picker off. More than one turns
 * them on: a per-round venue for a rotating event, a per-match one where
 * opponents choose their own.
 *
 * A course something was PLAYED on stays on the tournament, and so does the tournament's OWN course (`keepsItsCourse`): its rounds
 * are scored on that card whatever is ticked here.
 *
 * And the ONLY course ticked is read by every round that names none (golf ruling, 20 Dec 2026): a closed one scored with no course is
 * not given a card by it where the card would change its results or its side games (`closedRoundsGivenACard`, asked of
 * `whatTheCardWouldChange`), and a published round still to play is not left at a course with no card
 * (`leftWithNoCard`). Refused whole: thrown, so nothing this press wrote is kept.
 */
export async function setEventCourses(courseIds: string[]): Promise<CourseResult> {
  const { organizationId, eventId } = await requireOrganizerOrg();

  const valid = await prisma.course.findMany({
    where: { id: { in: courseIds }, organizationId },
    select: { id: true, name: true, pars: true, strokeIndex: true },
  });
  const keep = new Set(valid.map((c) => c.id));

  let busy: { ok: false; error: string } | null;
  try {
    busy = await refusedIfBusy(() => prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<{ ok: false; error: string } | null> => {
      // LOCK ORDER (B140): Event first, like the redraws, before the Match rows below are locked.
      await lockEventFirst(tx, eventId);
      const stays = await keepsItsCourse(eventId, [...keep], tx);
      if (stays) return { ok: false, error: stays };
      const now = await tournamentRead(tx, eventId);
      if (!now) return { ok: false, error: "Event not found" };
      for (const c of valid.filter((v) => !now.said.venues.includes(v.id))) {
        const gone = await courseGoneSince(tx, c, "the tournament");
        if (gone) return { ok: false, error: gone };
      }
      const changed = await whatTheCardWouldChange(tx, eventId, closedRoundsGivenACard(now, [...keep], valid));
      if (changed) {
        return { ok: false, error: changed.games === null ? detailsClosedRound(changed.round.name, false) : detailsSideGames(changed.round.name, changed.games, false) };
      }
      const cards = await cardsBefore(tx, now);
      await noteRoundsScoredWithNoCourse(tx, eventId, null);
      // Asked of the venues as they ARE, before any comes off. Where the only course is itself being taken off, the rounds it
      // was written on are cleared with it just below, and follow the organizer's new choice.
      await roundsKeepTheOnlyCourse(tx, eventId, [...keep], null);
      // Rounds and matches pointing at a course that's no longer on the event
      // fall back to inheriting rather than keeping a venue the organizer just
      // said isn't in use — and their tees go with the course, as `teeAfterVenue`
      // says for every other venue write: a set left behind belongs to a course
      // the round is no longer at.
      await tx.stage.updateMany({
        where: { eventId, courseId: { not: null, notIn: [...keep] } },
        data: { courseId: null, teeId: null },
      });
      await tx.match.updateMany({
        where: { eventId, courseId: { not: null, notIn: [...keep] } },
        data: { courseId: null, teeId: null, courseKept: false },
      });
      await tx.eventCourse.deleteMany({ where: { eventId, courseId: { notIn: [...keep] } } });
      for (const id of keep) {
        await tx.eventCourse.upsert({
          where: { eventId_courseId: { eventId, courseId: id } },
          update: {},
          create: { eventId, courseId: id },
        });
      }
      const bare = await leftWithNoCard(tx, now, cards, false);
      if (bare) throw new CourseNotSaved(bare);
      return null;
    }, { maxWait: 5_000, timeout: 15_000 }));
  } catch (e) {
    if (!(e instanceof CourseNotSaved)) throw e;
    return { ok: false, error: e.message };
  }
  if (busy) return busy;

  await refresh();
  return { ok: true };
}

/** Assign the venue for one round — the multi-day/multi-week case. */
export async function setStageCourse(
  stageId: string,
  courseId: string | null,
  /**
   * Which nine the round plays — and ONLY when the caller says.
   *
   * This defaulted to "full" and was written every time. The rounds screen
   * sends the round's real nine; the score-entry panel has no nine to send,
   * passed "full" to reach the arguments after it, and `applyNine` reads
   * anything that is not "back" as the front. So picking a round's TEES from
   * score entry turned a back-nine round into holes 1 to 9 — front pars, front
   * stroke index — on a screen that never mentions the nine.
   *
   * Left out, the round keeps the nine it has.
   */
  nine?: string,
  force = false,
  /**
   * The set this round is played from, from the course above — and, like the
   * nine, ONLY when the caller says.
   *
   * A string sets it; `null` clears it (Score entry's "the tournament's
   * tees"). LEFT OUT, the round keeps the set it has while the course stays
   * the same, and loses it only when the course changes — see the note at the
   * write below.
   *
   * This defaulted to null and was written every time, so the rounds screen's
   * "Which nine", which sends the course and the nine and has no tees to send,
   * wiped the tees the organizer had chosen on Score entry. The round then fell
   * back to the tournament's set: a twilight nine meant off Blue (36.7 / 135 a
   * nine) priced off White (35.6 / 126), a player of 18.4 given 10 where the
   * committee's tees give 12 (`a-rounds-tees-survive-its-nine.audit.test.ts`).
   */
  teeId?: string | null,
): Promise<CourseResult> {
  stageId = oneId(stageId) ?? "";
  // Staff, not only the organizer: Ajay's decision of 2026-09-27.
  let gate: { organizationId: string; eventId: string };
  try {
    gate = await requireStaffOrg();
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { ok: false, error: refused };
    throw e;
  }
  const { eventId, organizationId } = gate;
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId } });
  if (!stage) return { ok: false, error: "Round not found." };
  if (courseId && oneId(courseId) === null) return { ok: false, error: "That course isn't in this club's library." };
  if (teeId && oneId(teeId) === null) return { ok: false, error: "Those tees aren't on that course." };

  // The course is the club's and the tees are on it: the one question both doors to a round's venue ask (`venueAsked`).
  const venue = await venueAsked(prisma, { eventId, organizationId }, stage, { courseId, nine, teeId });
  if (!venue.ok) return venue;

  /**
   * A venue or tee change WOULD RE-SCORE a round that already has cards: the
   * shots are allocated off another stroke index, and every Course Handicap was
   * frozen off the old tees at the first card.
   *
   * ASKED OF THE ROUNDS RULE (J12, PR 7b; `domain/round-change.ts`), as the
   * round's own tees: open until the round has scores (a change before them is
   * frozen normally at the first card), and REFUSED once it has them — never
   * re-frozen from today's index, since the index the round was frozen with is
   * not stored (option C, 8 Nov) — and refused once completed. `force` no longer
   * opens anything: there is nothing left to confirm.
   */
  void force;
  const { changed } = venue;
  const refused = changed ? await roundRefusal(eventId, stageId, { kind: "round-tees" }) : null;
  if (refused) return { ok: false, error: refused };

  const session = await getSession();
  const going = changed && courseId ? await prisma.course.findFirst({ where: { id: courseId, organizationId }, select: { id: true, name: true } }) : null;
  const busy = await refusedIfBusy(() => prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<{ ok: false; error: string } | "ask-again" | null> => {
    // Event first, as every writer that goes on to lock its matches does (B140).
    await lockEventFirst(tx, eventId);
    // A new course was asked for the card the round AS READ needs, as Save on the round asks it (24 Dec 2026). Its tees and its nine are asked for none.
    const moved = venue.to.courseId === venue.from.courseId ? null : await roundChangedMeanwhile(tx, { eventId, stageId }, stage);
    if (moved) return { ok: false, error: moved };
    // ASKED AGAIN NOW THAT NOBODY ELSE CAN WRITE: what another desk did while this one was pressing (golf ruling, 2026-12-20).
    const may = changed ? await roundMayMove(tx, eventId, stageId, going, { round: { id: stageId, courseId: stage.courseId, format: stage.format, scoringBasis: stage.scoringBasis }, courseId: venue.to.courseId }, { assistant: session?.role === "assistant", otherChanges: false, only: onlyItsTeesOrNine(venue) }) : null;
    if (may === "ask-again" || may?.ok === false) return may;
    const off = await writeRoundVenue(tx, eventId, stageId, venue);
    if (!off && may) await recordMovedRound(tx, eventId, stageId, may.from, session?.name || "system");
    return off;
  }, { maxWait: 5_000, timeout: 15_000 }), EVENT_BUSY_REFUSAL);
  if (busy === "ask-again") return { ok: false, error: (await roundRefusal(eventId, stageId, { kind: "round-tees" })) ?? EVENT_BUSY_REFUSAL };
  if (busy) return busy;
  await refresh();
  return { ok: true };
}

/**
 * THE COURSE A ROUND WAS PLAYED ON, chosen after it was scored with none (the golf ruling of 19 Dec 2026). Staff, as `setStageCourse`.
 *
 * With nothing `seen` it answers with the question, figures and all, and writes nothing. `seen` is what that question was made from.
 * Only a round that never had a course: one that has its own still goes through `setStageCourse`, which refuses it once it is scored.
 */
export async function chooseCoursePlayed(stageId: string, courseId: string, teeId: string | null, seen: string | null): Promise<CourseChosenAnswer> {
  stageId = oneId(stageId) ?? "";
  courseId = oneId(courseId) ?? "";
  let gate: { organizationId: string; eventId: string };
  try {
    gate = await requireStaffOrg();
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { ok: false, error: refused };
    throw e;
  }
  const words = [stageId, courseId].every((v) => typeof v === "string" && v !== "") && [teeId, seen].every((v) => v === null || typeof v === "string");
  if (!words) return { ok: false, error: "Choose the course it was played on." };
  const res = await chooseTheCourseItWasPlayedOn(gate, stageId, { courseId, teeId, seen });
  if (res.ok) await refresh();
  return res;
}

/** What is asked of a course a match is being put at. */
const COURSE_FOR_A_MATCH = { id: true, name: true, pars: true, strokeIndex: true, source: true, verifiedAt: true } as const;

/**
 * Record where one match was played.
 *
 * Open to whoever may enter scores for this tournament, because in a league
 * with no fixed venue the player reporting the result is the only one who
 * knows — but staff can always set it too, including to correct a pairing
 * that moved at short notice.
 */
export async function setMatchCourse(
  matchId: string,
  courseId: string | null,
  nine = "full",
): Promise<CourseResult> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Not authenticated" };

  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    prisma.match.findUnique({ where: { id: matchId } }),
  ]);
  if (!event || !match || match.eventId !== session.eventId) {
    return { ok: false, error: "Match not found." };
  }
  // The one gate (`entryRefusalFor`): the tournament's "staff" setting, and a
  // round the organizer keeps from paper cards (2026-11-04).
  const entryRefused = entryRefusalFor(
    settingsOf(event),
    session.role,
    await prisma.stage.findFirst({ where: { id: match.stageId, eventId: session.eventId }, select: { scoreKeeping: true, endCheck: true } }),
  );
  if (entryRefused) return { ok: false, error: entryRefused };
  const archived = await archiveRefusalFor(session.eventId, session.role === "player" ? "player" : "organizer");
  if (archived) return { ok: false, error: archived };
  // The venue decides where the shots fall, so this is a score edit wearing a dropdown, and asks what one asks.
  const refused = await matchVenueRefusal(session, match);
  if (refused) return { ok: false, error: refused };

  if (courseId && oneId(courseId) === null) return { ok: false, error: "That course isn't in this club's library." };
  let course: (CourseForAMatch & { id: string }) | null = null;
  if (courseId) {
    /**
     * Any of the CLUB's courses, and picking one adds it to the tournament.
     *
     * The same change as setStageCourse, for the same reason: this refused
     * anything not already a venue, so a tournament with one course could not
     * have a match's venue corrected at all — and a match venue is exactly
     * the case where somewhere new turns up, because two members of a league
     * really do play wherever suits them.
     *
     * Scoped to the event's OWN organization, not the session's: a player may
     * reach this, and nameMatchVenue already lets them name a club course for
     * their own match, so this opens nothing that path did not. What it must
     * not do is reach another club's card.
     */
    course = await prisma.course.findFirst({ where: { id: courseId, organizationId: event.organizationId }, select: COURSE_FOR_A_MATCH });
    if (!course) return { ok: false, error: "That course isn't in this club's library." };
  }

  /**
   * THE MATCH'S TEES GO WITH ITS COURSE (`teeAfterVenue`, the round's rule).
   *
   * This wrote `{ courseId, nine }` and never touched `teeId`, so a match named
   * at one course off a set there (`nameMatchVenue`) and then moved kept that
   * set on its row. At the new course `teeForPlay` steps past it, so no wrong
   * figure followed there — but with no course at all (an open-course event,
   * the venue put back to "Not set") `teeForPlay` lets every rung through, and
   * the old course's set would price a match played nowhere in particular
   * (`match-venue.audit.test.ts`). Kept while the course is the same.
   */
  const matchTee = teeAfterVenue({ courseId: match.courseId, teeId: match.teeId }, { courseId });
  const at = { nine: cleanNine(nine), teeId: matchTee };
  if (!course) return matchLeavesItsCourse(session, match, at, refresh);
  const stored = { ok: true as const, courseId: course.id, teeId: at.teeId };
  return matchPlayedAt(session, match, { course, typedItsCard: false, nine: at.nine, write: async () => stored }, refresh);
}

/* ── Tees, and the ratings that make a handicap mean something ──────────── */

export interface TeeInput {
  name: string;
  gender: string;
  courseRating: number;
  slopeRating: number;
  par: number;
}

const GENDERS = ["any", "men", "women"] as const;
const cleanGender = (g: string) => (GENDERS.includes(g as (typeof GENDERS)[number]) ? g : "any");

/**
 * A set of tees as a screen sends it: an edit may leave out every box nobody typed in (rule 1; the second
 * read of 23 Dec, B and C1), each filled from what is held; a new set sends them all.
 */
export type TeeEdit = Partial<TeeInput> & { saw?: Record<string, unknown> };

/**
 * A set's rating and slope refused, naming what moved since it was seen (rule 2, in the look-again words: "The slope of White was
 * changed to 135 on another screen. Look again before saving."). The one that moved is named alone, so the figure in the sentence is
 * the one the screen now puts in its box; both moved, or what was seen is not known, both are named.
 */
function teeRefusal(name: string, seen: Record<string, unknown> | undefined, now: { courseRating: number; slopeRating: number }): string {
  const figures = TEE_FACTS[0];
  const moved = (part: "courseRating" | "slopeRating") => !!seen && part in seen && !sameFigure(figures, part, seen[part], now[part]);
  if (moved("slopeRating") && !moved("courseRating")) return lookAgain(`The slope of ${name}`, String(now.slopeRating));
  if (moved("courseRating") && !moved("slopeRating")) return lookAgain(`The Course Rating of ${name}`, String(now.courseRating));
  return lookAgain(`The rating and slope of ${name}`, `${now.courseRating} / ${now.slopeRating}`, true);
}

export async function saveTee(courseId: string, input: TeeEdit, teeId?: string): Promise<CourseResult> {
  courseId = oneId(courseId) ?? "";
  if (teeId && oneId(teeId) === null) return { ok: false, error: "Tees not found." };
  /**
   * AN EDIT SENDS WHAT WAS CHANGED (D19-UNTOUCHED-BOX; the Golf Product Lead's ruling of 22 Dec 2026, "Forms still to cover"). The
   * Course Rating and the Slope Rating are ONE fact (rule 5): they make every Course Handicap off these tees, so changed over figures
   * another screen saved since they were seen, the whole press is refused in words (rule 2). The name, gender and par are plain;
   * a press of the name alone leaves the figures as the club holds them.
   */
  const editing = typeof teeId === "string" && teeId !== "";
  const gate = editing ? await requireCourseKeeper("change") : null;
  if (gate && "refused" in gate) return { ok: false, error: gate.refused };
  const held = gate && !("refused" in gate) ? await prisma.tee.findFirst({ where: { id: teeId, courseId, course: { organizationId: gate.organizationId } } }) : null;
  if (editing && !held) return { ok: false, error: "Tees not found." };
  let writes: ReadonlySet<string> | null = null;
  let keptSaid: string | null = null;
  if (held) {
    const asHeld = { name: held.name, gender: held.gender, courseRating: held.courseRating, slopeRating: held.slopeRating, par: held.par };
    const judged = pressAsSeen(TEE_FACTS, asHeld, input);
    // Figures not sent that another screen changed since they were seen: kept, and said (Q1).
    if (judged.ok && judged.kept.includes("figures") && sawOf(input)) {
      keptSaid = savedAndKept(`The rating and slope of ${held.name}`, `${held.courseRating} / ${held.slopeRating}`, true);
    }
    if (!judged.ok) {
      await refresh();
      return { ok: false, error: teeRefusal(held.name, sawOf(input), held), changed: judged.changed };
    }
    writes = new Set(judged.write);
    input = { ...asHeld, ...input, ...judged.whole };
  }
  const shape = teeInputProblem(input);
  if (shape) return { ok: false, error: shape };
  // Whole now: an edit's figures not sent were filled from what is held, and the shape check has seen every number.
  const tee = input as TeeInput;
  const keeper = gate ?? (await requireCourseKeeper(teeId ? "change" : "add"));
  if ("refused" in keeper) return { ok: false, error: keeper.refused };
  const { organizationId } = keeper;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return { ok: false, error: "Course not found." };

  // ONE READ (review of 23 Dec, item 1): an edit is judged on `held`, so the guard of its write is `held` too. A second read here
  // would match a pair saved between the two, and the press judged on the first would be written over it unseen.
  const existing = held ?? (teeId ? await prisma.tee.findFirst({ where: { id: teeId, courseId, course: { organizationId } } }) : null);
  if (teeId && !existing) return { ok: false, error: "Tees not found." };

  /**
   * THE PAR IS THE CARD'S (F3, `teeParToStore`): the set's own card, else the course's; what was typed only
   * where there is neither. A set already stored with another par is left as it is by a rename or a change of
   * gender, and takes the card's the next time its figures are changed. No round moves either way: strokes are
   * worked from the card (`cardParOf`), and a frozen round keeps what its players were told.
   */
  const card = teeCard(existing ? parseHoleArray(existing.pars) : null, parseHoleArray(course.pars));
  const par = teeParToStore(card, tee.par);
  const figuresChanged =
    !existing ||
    existing.courseRating !== tee.courseRating ||
    existing.slopeRating !== Math.round(tee.slopeRating) ||
    (card === null && existing.par !== Math.round(tee.par));

  /**
   * THE FIGURES ARE JUDGED BY THE ONE TEE RULE (`teeCheck`, S5) when a set is made or its figures change, against
   * the par the round is priced from. What it only QUESTIONS is saved: the editor has said so beside the boxes.
   * A set already stored out of the band is never in the way of its own rename, so then only the name is asked about.
   */
  const problem = figuresChanged || !tee.name.trim() ? teeProblems({ ...tee, par })[0] : undefined;
  if (problem) return { ok: false, error: problem };

  const data = {
    name: tee.name.trim(),
    gender: cleanGender(tee.gender),
    courseRating: Number.isFinite(tee.courseRating) ? tee.courseRating : 0,
    slopeRating: Number.isFinite(tee.slopeRating) ? Math.round(tee.slopeRating) : 0,
    par: figuresChanged ? par : existing.par,
  };

  if (teeId && existing) {
    // Only what this press changed, and the figures only over the ones read: a pair saved in between is judged again.
    const written = writes;
    const edit = written
      ? Object.fromEntries(Object.entries(data).filter(([k]) => written.has(k) || (k === "par" && figuresChanged && (written.has("courseRating") || written.has("slopeRating")))))
      : data;
    if (Object.keys(edit).length > 0) {
      const figures = "courseRating" in edit || "slopeRating" in edit;
      const wrote = await prisma.tee.updateMany({
        where: { id: existing.id, courseId, course: { organizationId }, ...(figures ? { courseRating: existing.courseRating, slopeRating: existing.slopeRating } : {}) },
        data: edit,
      });
      if (wrote.count === 0) {
        const now = await prisma.tee.findFirst({ where: { id: existing.id, courseId, course: { organizationId } } });
        await refresh();
        if (!now) return { ok: false, error: "Tees not found." };
        // What moved is told against the figures this press was judged on: it saw them, or it would have been refused above.
        return { ok: false, error: teeRefusal(now.name, { courseRating: existing.courseRating, slopeRating: existing.slopeRating }, now), changed: { courseRating: now.courseRating, slopeRating: now.slopeRating } };
      }
    }
  } else {
    await prisma.tee.create({ data: { ...data, courseId, position: await nextTeePosition(courseId) } });
  }
  await refresh();
  return keptSaid ? { ok: true, said: keptSaid } : { ok: true };
}

export async function deleteTee(teeId: string): Promise<CourseResult> {
  teeId = oneId(teeId) ?? "";
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const tee = await prisma.tee.findFirst({
    where: { id: teeId, course: { organizationId } },
  });
  if (!tee) return { ok: false, error: "Tees not found." };
  // REMOVING A SET, ONE RULE (the Golf Product Lead, 23 Dec 2026), both asked under one lock, every tournament with the set's course
  // held, so a score, or a link to the set, landing during the press is seen when its door takes the Event lock too (a flight's
  // tees, a player's own since F-R2, 23 Dec 2026: it waits for the remove, then finds the set gone and says so). A write that takes
  // no Event lock is seen only if it commits before the hold:
  //   1. A SET A SCORE WAS MADE OFF STAYS (`scoredOffTheSet`, the one answer to "was a score made off this set", and its sentence).
  //   2. A SET NOBODY SCORED OFF STAYS while a tournament of the club's that is not completed names it, or a published one is priced
  //      off it (H13-12, `removalRefusalFor`, naming the holder the cure is at): every link to it empties itself when it goes, and the
  //      round moved, with nothing said, to whatever set came next.
  // Any other set goes, a completed tournament's or a casual round's that only names it included: the foreign key empties their teeId.
  const refused = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx: Prisma.TransactionClient): Promise<{ ok: false; error: string } | null> => {
          const held = await holdEveryTournamentAt(tx, tee.courseId);
          if (held === null) return { ok: false, error: EVENT_BUSY_REFUSAL };
          const why = await scoredOffTheSet(tx, await tournamentsRead(tx, { id: { in: held } }), tee, organizationId);
          if (why) return { ok: false, error: why };
          const inUse = await removalRefusalFor(tx, tee, organizationId);
          if (inUse) return { ok: false, error: inUse };
          await tx.tee.deleteMany({ where: { id: tee.id, course: { organizationId } } });
          return null;
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  await refresh();
  return refused ?? { ok: true };
}

const NOT_ON_THIS_COURSE = "Those tees aren't on this tournament's course.";

/**
 * The tees this tournament is played from.
 *
 * Its own action rather than part of saveTournamentSettings, because that
 * writes the settings ENUMS through `cleanSettings` — a tee is an id, and an
 * id cannot be coerced by picking from a list of allowed strings.
 *
 * Null means "no choice made". It is the answer only where the card offers one
 * set (`onlySetAt`); anywhere else publishing is refused until somebody chooses
 * (`teesOwedFact`, RD-39).
 *
 * TWO DESKS, ONE SET (the Golf Product Lead, 23 Dec 2026; this door, a flight's and a player's alike). `press` says the set the
 * control showed. What the club holds is read AGAIN as the first thing behind the Event lock, and decides everything after it:
 * held is what was asked, Saved and nothing written; then the rounds rule, in its own words; then a set the control never showed is
 * refused, named and handed back; else written. The control shows a choice, so it is compared with `chosenEventTee`, never the column.
 */
export async function setEventDefaultTee(teeId: string | null, press?: TeePress): Promise<CourseResult> {
  const { eventId } = await requireOrganizerOrg();
  if (teeId && oneId(teeId) === null) return { ok: false, error: "Those tees aren't on this tournament's course." };
  if (teeId) {
    // Scoped to THIS tournament's course. An unscoped read would let another
    // club's tee become the set a field is scored off — the same widening
    // that once let a player's teeId resolve to a foreign rating.
    const tee = await prisma.tee.findFirst({
      where: { id: teeId, course: playedOnBy(eventId) },
    });
    if (!tee) return { ok: false, error: "Those tees aren't on this tournament's course." };
  }
  const was = await prisma.event.findUnique({ where: { id: eventId }, select: { defaultTeeId: true, defaultTeeKept: true } });
  // "None chosen", said of tees the app kept and nobody chose, is what is stored already. The set stays in use.
  if (!teeId && was?.defaultTeeKept) return { ok: true };
  // A round that has started, or one at another course, keeps the tees it had (n6, N6f): written on the round, and said.
  const { keeps, excused, said, noSet, rounds: roundsRead } = await roundsThatKeepTheirTees(eventId, teeId);
  // Kept no set, and no round at the set's course can take it: nothing saved ("Keeps no set", 23 Dec).
  if (noSet?.refused) return { ok: false, error: noSet.refused };
  // The tournament's tees reach every round (J12, PR 7b), and are asked of the rounds they still reach: a round that keeps its
  // own, or whose set does not move, is excused, so a started medal no longer refuses them (N6f; option C, 8 Nov, otherwise).
  const refused =
    (was?.defaultTeeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusal(eventId, { kind: "field-tees" }, excused) : null;
  if (refused) return { ok: false, error: refused };
  /**
   * ONE TRANSACTION, THE EVENT LOCKED FIRST, THE ROUNDS RULE ASKED AGAIN BEHIND IT (F-R6, 23 Dec 2026): a round whose first card
   * landed since the ask above is not in `excused`, so the tournament's tees are refused in the rule's words rather than written
   * over a round frozen off the set it had. A first card that comes after waits for the lock, and freezes off what was saved.
   *
   * THE TOURNAMENT KEEPS NO SET (`keepsNoSet`; the Golf Product Lead, 23 Dec, "Keeps no set"; the Principal Engineer's review of
   * #1892, item 1, SERIOUS): the set goes on the rounds and matches at its course, never on the tournament, and the mark is left
   * as it is. Written over it, every round naming no course was given every set again: 20.6 was 29 for 21. Rounds there that have
   * started keep the set they started on, written first; then the set goes on the rest (`putTheSetOnItsRounds`, the one write).
   *
   * THE SET HELD MOVED WHILE THIS WAITED (row 51): which rounds keep theirs was worked out of a set that is not there any more, so it
   * is worked out again here. Round 1, frozen off White behind the ask, was excused as "its set does not move" and given Blue.
   *
   * A ROUND GIVEN TEES OF ITS OWN WHILE THIS WAITED (24 Dec 2026): the same, so the answer never says a round keeps a set it does not
   * hold. And a set kept is written only on a round with none of its own: never over the one somebody just chose.
   */
  const asRead = { was, keeps, excused, said, noSet, rounds: roundsRead };
  const written = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx: Prisma.TransactionClient): Promise<{ ok: true; said: string | null } | { ok: false; error: string; changed?: { teeId: string | null } }> => {
          await lockEventFirst(tx, eventId);
          const was = await tx.event.findUnique({ where: { id: eventId }, select: { defaultTeeId: true, defaultTeeKept: true } });
          const held = was ? chosenEventTee(was) : null;
          const rounds = await tx.stage.findMany({ where: { eventId }, select: { id: true, courseId: true, teeId: true } });
          // Another desk's same choice is stored, and what each round keeps with it: said only while the rounds hold it.
          const kept = asRead.keeps.every((k) => rounds.some((r) => r.id === k.stageId && r.teeId === k.teeId));
          if (held === (teeId ?? null)) return { ok: true, said: kept ? asRead.said : null };
          const moved =
            was?.defaultTeeId !== asRead.was?.defaultTeeId || was?.defaultTeeKept !== asRead.was?.defaultTeeKept || !sameRounds(asRead.rounds, rounds);
          const { keeps, excused, said, noSet } = moved ? await roundsThatKeepTheirTeesUnderLock(tx, eventId, teeId) : asRead;
          const frozen = (was?.defaultTeeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusalUnderLock(tx, eventId, { kind: "field-tees" }, excused) : null;
          if (frozen) return { ok: false, error: frozen };
          const unseen = await chosenOverUnseen(tx, held, teeId, press, { playedBy: "the tournament" });
          if (unseen) return unseen;
          if (noSet?.refused) return { ok: false, error: noSet.refused };
          // The set asked again behind the lock (F3): one removed since the read above is refused in words, never a raw P2003.
          if (teeId && !(await tx.tee.findFirst({ where: { id: teeId, course: playedOnBy(eventId) } }))) return { ok: false, error: NOT_ON_THIS_COURSE };
          for (const k of keeps) await tx.stage.updateMany({ where: { id: k.stageId, teeId: null }, data: { teeId: k.teeId } });
          if (noSet && teeId) await putTheSetOnItsRounds(tx, eventId, noSet.courseId, teeId, noSet.leave);
          else await tx.event.update({ where: { id: eventId }, data: { defaultTeeId: teeId, defaultTeeKept: false } });
          return { ok: true, said };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (!written.ok) return refusedAndDrawnAgain(written);
  await refresh();
  return written.said ? { ok: true, said: written.said } : { ok: true };
}

/** A refusal that names what the club holds is drawn again with it; any other changed nothing the page shows. */
async function refusedAndDrawnAgain(refused: { ok: false; error: string; changed?: { teeId: string | null } }): Promise<CourseResult> {
  if (refused.changed) await refresh();
  return refused;
}

const SET_AT_ITS_COURSE = { name: true, courseId: true, course: { select: { name: true } } } as const;
const setOf = (tee: { name: string; courseId: string; course: { name: string } }) => ({ name: tee.name, courseId: tee.courseId, course: tee.course.name });

/**
 * Put a FLIGHT on a set of tees.
 *
 * The whole reason the flight level exists: a club championship is three
 * divisions off three sets, and expressing that per player is 120 decisions
 * nobody will make correctly. Here it is three.
 *
 * Null means the flight claims nothing and its players fall through to the
 * round's tees — which is how every flight behaved before this existed.
 *
 * ONE SET, AT ONE COURSE (golf ruling, 2026-12-20): a set at a second course is refused while the flight plays off one at the first
 * (`flightTeeRefusal`).
 */
export async function setFlightTee(groupId: string, teeId: string | null, press?: TeePress): Promise<CourseResult> {
  groupId = oneId(groupId) ?? "";
  const { eventId } = await requireOrganizerOrg();
  // A flight, not a match carrier — a carrier has no players to play off any
  // tees it claimed. See Group.stageId.
  const flight = await prisma.group.findFirst({ where: { id: groupId, eventId, isCarrier: false }, select: { id: true, name: true, teeId: true } });
  if (!flight) return { ok: false, error: "Flight not found." };
  if (teeId && oneId(teeId) === null) return { ok: false, error: NOT_ON_THIS_COURSE };
  if (teeId) {
    // Scoped to this tournament's course, so another club's set can never
    // become the one a division is scored off.
    const tee = await prisma.tee.findFirst({
      where: { id: teeId, course: playedOnBy(eventId) },
    });
    if (!tee) return { ok: false, error: NOT_ON_THIS_COURSE };
  }
  // A flight's tees reach its players in every round (J12, PR 7b): refused while a scored round of cards would be reached (option C, 8 Nov).
  const refused = (flight.teeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusal(eventId, { kind: "field-tees" }) : null;
  if (refused) return { ok: false, error: refused };
  // The set it has is read again under the lock: another desk may have put the flight on one since. And the rounds rule is asked
  // again behind it (F-R6, 23 Dec 2026): a first card that landed since the ask above is seen, and refused in the rule's words.
  const kept = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<{ ok: false; error: string; changed?: { teeId: string | null } } | null> => {
        await lockEventFirst(tx, eventId);
        const flight = await tx.group.findFirst({ where: { id: groupId, eventId, isCarrier: false }, select: { name: true, teeId: true, tee: { select: SET_AT_ITS_COURSE } } });
        if (!flight) return { ok: false, error: "Flight not found." };
        if (flight.teeId === (teeId ?? null)) return null;
        const frozen = (flight.teeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusalUnderLock(tx, eventId, { kind: "field-tees" }) : null;
        if (frozen) return { ok: false, error: frozen };
        const unseen = await chosenOverUnseen(tx, flight.teeId, teeId, press, { playedBy: flight.name });
        if (unseen) return unseen;
        const has = flight.tee;
        const asked = teeId ? await tx.tee.findUnique({ where: { id: teeId }, select: SET_AT_ITS_COURSE }) : null;
        if (teeId && !asked) return { ok: false, error: NOT_ON_THIS_COURSE };
        const t = has && asked ? await tournamentRead(tx, eventId) : null;
        const why = has && asked && t ? flightTeeRefusal(t, flight.name, setOf(has), setOf(asked)) : null;
        if (why) return { ok: false, error: why };
        await tx.group.update({ where: { id: groupId }, data: { teeId } });
        return null;
      }, { maxWait: 5_000, timeout: 15_000 }),
    EVENT_BUSY_REFUSAL,
  );
  if (kept) return refusedAndDrawnAgain(kept);
  await refresh();
  return { ok: true };
}

/**
 * Put a player on a set of tees, which decides the strokes they receive.
 *
 * An organizer may set anybody's. A PLAYER may set their own, and only their
 * own, and only when the tournament says players choose — under "one" there
 * is nothing to choose, and letting a golfer opt themselves onto another set
 * would break the condition of competition the committee set.
 *
 * The two paths are separated rather than sharing one permissive check: a
 * player reaching this is a public HTTP caller who can pass any playerId, so
 * the ownership test has to be here rather than assumed from the screen.
 */
export async function setPlayerTee(playerId: string, teeId: string | null, press?: TeePress): Promise<CourseResult> {
  playerId = oneId(playerId) ?? "";
  const session = await sessionOnScreen();
  if (!session) return { ok: false, error: "Not signed in." };

  // STAFF ONLY, whatever the tournament's settings say. A player reaching this
  // is a public HTTP caller who can pass any playerId, and the answer for every
  // one of them is the same sentence — so there is no branch here that looks
  // up whose entry it is.
  if (session.role !== "admin" && session.role !== "assistant") {
    return { ok: false, error: "The organizer sets which tees you play from." };
  }
  const eventId = session.eventId;
  const archived = await archiveRefusalFor(eventId);
  if (archived) return { ok: false, error: archived };

  const player = await prisma.player.findFirst({ where: { id: playerId, eventId } });
  if (!player) return { ok: false, error: "Player not found." };
  if (teeId && oneId(teeId) === null) return { ok: false, error: "Those tees aren't on this tournament's course." };
  if (teeId) {
    /**
     * NOT STORED WHERE IT WOULD NOT BE READ — for staff as well as players.
     *
     * Under one set for everyone, or a set per flight, a player may not
     * differ: `teeIdFor` steps past their own set. This stored it anyway, so
     * the screen kept the choice and the card kept the old strokes. CLEARING
     * one is always allowed, which is how a set left over from an earlier
     * policy is tidied away.
     */
    const playedIn = await prisma.event.findUnique({ where: { id: eventId } });
    if (!playedIn) return { ok: false, error: "Tournament not found." };
    const policy = settingsOf(playedIn).teePolicy;
    if (!playerTeeCounts(policy)) {
      return {
        ok: false,
        error:
          policy === "flight"
            ? "This tournament plays each flight off its own tees, so a player's own set would not count. Set the flight's tees, or change who decides under Tees."
            : "This tournament plays one set of tees for everyone, so a player's own set would not count. Change who decides under Tees first.",
      };
    }
    const tee = await prisma.tee.findFirst({
      where: { id: teeId, course: playedOnBy(eventId) },
    });
    if (!tee) return { ok: false, error: "Those tees aren't on this tournament's course." };
  }
  // A player's own tees reach them in every round (J12, PR 7b): refused while a scored round of cards would be reached (option C, 8 Nov).
  const refused = (player.teeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusal(eventId, { kind: "field-tees" }) : null;
  if (refused) return { ok: false, error: refused };
  // THE SET IS ASKED AGAIN BEHIND THE EVENT LOCK (F-R2, 23 Dec 2026): a remove of the set (`deleteTee`) holds this tournament from
  // before it reads what holds the set until it has deleted it, so a put waits for it and then finds the set gone, and says so,
  // instead of being told Saved and emptied by the remove. A put that gets the lock first is seen by the remove's holder read.
  // The rounds rule is asked again behind the lock too (F-R6, 23 Dec 2026): a first card, or a side's, that landed since the ask
  // above is seen, and the put is refused in the rule's words instead of saved over a round frozen off the set he had.
  const kept = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<{ ok: false; error: string; changed?: { teeId: string | null } } | null> => {
        await lockEventFirst(tx, eventId);
        const player = await tx.player.findFirst({ where: { id: playerId, eventId }, select: { name: true, teeId: true } });
        if (!player) return { ok: false, error: "Player not found." };
        if (player.teeId === (teeId ?? null)) return null;
        const frozen = (player.teeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusalUnderLock(tx, eventId, { kind: "field-tees" }) : null;
        if (frozen) return { ok: false, error: frozen };
        const unseen = await chosenOverUnseen(tx, player.teeId, teeId, press, { playedBy: player.name });
        if (unseen) return unseen;
        const onIt = teeId ? await tx.tee.findFirst({ where: { id: teeId, course: playedOnBy(eventId) }, select: { id: true } }) : null;
        if (teeId && !onIt) return { ok: false, error: NOT_ON_THIS_COURSE };
        await tx.player.update({ where: { id: playerId }, data: { teeId } });
        return null;
      }, { maxWait: 5_000, timeout: 15_000 }),
    EVENT_BUSY_REFUSAL,
  );
  if (kept) return refusedAndDrawnAgain(kept);
  await refresh();
  return { ok: true };
}

/**
 * Confirm that a course card is right.
 *
 * Only meaningful for an imported card. A wrong par is obvious the first time
 * someone plays the hole; a wrong stroke index is invisible and quietly
 * allocates handicap shots to the wrong holes for the life of the course. So
 * an imported card is usable but flagged, and this is a person at the club
 * saying they have looked at it.
 */
export async function verifyCourseCard(courseId: string, press?: { saw?: Record<string, unknown> }): Promise<CourseResult> {
  courseId = oneId(courseId) ?? "";
  const gate = await requireCourseKeeper("add");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId }, select: { id: true, name: true, pars: true, strokeIndex: true } });
  if (!course) return goneFromTheLibrary();
  // What is confirmed is the card on the screen: one changed since is drawn again and said, and the next press is over the card shown.
  // A press that does not say both halves it saw confirms nothing (a public door: `sawOf` reads it), and is answered the same.
  const held = { pars: parseHoleArray(course.pars) ?? [], strokeIndex: parseHoleArray(course.strokeIndex) ?? [] };
  const saw = sawOf(press);
  const judged = pressAsSeen(CARD_FACTS, held, { saw });
  const seen = saw?.pars !== undefined && saw.strokeIndex !== undefined && judged.ok && judged.kept.length === 0;
  const session = await getSession();
  // The one writer of "checked" — shared with the setup questionnaire's card step. Stored only over the card read above.
  const marked = seen && (await markCourseCardChecked(course.id, organizationId, session?.name ?? "", course));
  await refresh();
  return marked ? { ok: true } : { ok: false, error: changedLookAgain(`The card of ${course.name}`) };
}

/** Withdraw a confirmation — the card turned out to be wrong after all. */
export async function unverifyCourseCard(courseId: string): Promise<CourseResult> {
  courseId = oneId(courseId) ?? "";
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return goneFromTheLibrary();
  await prisma.course.update({
    where: { id: courseId },
    data: { verifiedAt: null, verifiedBy: "" },
  });
  await refresh();
  return { ok: true };
}

export interface CardImportResult extends CourseResult {
  /** What's wrong with the pasted card, so the screen can point at the holes. */
  problems?: Array<{ row: string; message: string; holes: number[] }>;
}

/**
 * Add a course from a pasted card.
 *
 * A club's own website almost always has the card as a table, and pasting the
 * three rows takes about twenty seconds — far less than typing fifty-four
 * numbers, and with no third-party data source to depend on.
 *
 * Refuses rather than saving a card that fails validation. That is the whole
 * point: a wrong par is obvious the first time someone plays the hole, but a
 * wrong stroke index is invisible and quietly allocates handicap shots to the
 * wrong holes for the life of the course. The stroke index is checkable — 1 to
 * 18, once each — so a shifted or misread row is caught here rather than
 * discovered in a protest.
 *
 * Saved as `imported` and unverified: usable, and flagged until someone at the
 * club confirms it against the real card.
 */
export async function importClubCourseCard(input: {
  name: string;
  city?: string;
  pars: string;
  yards?: string;
  strokeIndex: string;
  holes?: number;
  sourceUrl?: string;
}): Promise<CardImportResult> {
  const shape = cardImportProblem(input);
  if (shape) return { ok: false, error: shape };
  const gate = await requireCourseKeeper("add");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Enter a course name." };

  const holes = holesPlayed(input.holes);
  const card = parseCard(
    { pars: input.pars, yards: input.yards, strokeIndex: input.strokeIndex },
    holes,
  );

  if (!card.ok) {
    return {
      ok: false,
      error: "That card doesn't look right yet — check the rows below.",
      problems: card.problems,
    };
  }

  // A nine-hole card is stored as eighteen with the nine repeated, matching
  // how the rest of the app treats a nine-hole round: it slices the front or
  // back out of a full card rather than carrying a separate shape.
  const toEighteen = (v: number[]) => (holes === 9 ? [...v, ...v] : v);

  const added = await addCourseToLibrary({
    organizationId,
    origin: "imported-card",
    data: {
      name,
      city: (input.city ?? "").trim(),
      pars: JSON.stringify(toEighteen(card.pars)),
      yards: JSON.stringify(card.yards.length ? toEighteen(card.yards) : new Array(18).fill(0)),
      // The nine's two loops: odd on the first, even on the second (S6) — the one rule, not a copy of it.
      strokeIndex: JSON.stringify(holes === 9 ? nineTwiceStrokeIndex(card.strokeIndex) : card.strokeIndex),
      source: "imported",
      sourceUrl: (input.sourceUrl ?? "").trim().slice(0, 500),
    },
  });
  // Pasting the same card twice used to make a second course. It now says so
  // and names the one already there.
  if (!added.ok) return { ok: false, error: added.error };

  await refresh();
  return { ok: true, courseId: added.courseId };
}

/* ── Importing a course from the public directory ─────────────────────────── */

/** A hit, plus whether this club already has it. */
export interface DirectorySearchHit extends DirectoryHit {
  /** True when the club has already added this course. Shown rather than
   *  hidden: the course is still the right answer, it just needs no action. */
  inLibrary: boolean;
}

export interface DirectorySearchResult {
  ok: boolean;
  error?: string;
  hits?: DirectorySearchHit[];
  /** Plain words when the live lookup could not answer; typing a course in by hand still works. */
  notice?: string;
}

/**
 * Search the public course directory.
 *
 * Read-only and organization-scoped only because everything on this screen is
 * — there is no row here to own. Coverage is US-only, so no results is an
 * ordinary answer rather than a failure, and the screen says which it was.
 */
/**
 * WHERE THIS CLUB PLAYS, FROM WHAT IT HAS ALREADY TOLD US.
 *
 * The catalogue is 2,184 courses and "golf" is in most course names, so a
 * vague query matches 1,579 of them and only twenty survive the cut. Which
 * twenty is worth getting right, and a club almost always plays near itself.
 *
 * Read off the tournament's own town and the courses the club has already
 * saved — no geolocation prompt, no coordinates, and no API allowance spent.
 * `Course` and `CourseCatalog` carry city/state/country and nothing else, so
 * this is the only locality the data can support today.
 *
 * Returns undefined when the club has said nothing, which makes the whole
 * feature inert rather than guessing — and `localityOf` is a ranking either
 * way, so a course with no town is never pushed out of the list.
 */
async function clubNear(eventId: string): Promise<Near | undefined> {
  if (!eventId) return undefined;
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { city: true, organizationId: true },
  });
  if (!event) return undefined;
  /**
   * A TOWN AND NOTHING ELSE, because that is all the schema holds.
   *
   * `Course` carries `city` and `address` — no state, no country — so a club's
   * own courses can only ever say which town. `CourseCatalog` rows do carry
   * state and country, but comparing a catalogue row's state against a
   * club that has never stated one answers nothing.
   *
   * Falling back to the club's own course when the tournament has no town yet,
   * which is the state every new tournament starts in — and the state somebody
   * is in precisely when they are looking a course up.
   */
  const mine = await prisma.course.findFirst({
    where: { organizationId: event.organizationId, NOT: { city: "" } },
    select: { city: true },
    orderBy: { id: "desc" },
  });
  const city = event.city.trim() || mine?.city || "";
  return city ? ({ city } satisfies Near) : undefined;
}

/**
 * MAY THIS PERSON SPEND ONE REQUEST OF THE DIRECTORY'S DAY?
 *
 * The live directory answers 500 requests a day for the whole app, and every
 * door to it is a `"use server"` export anyone signed in can call. So each
 * account has an hourly budget, and EVERY door asks this one function:
 * searching and importing draw on the same count, or a person refused at one
 * simply uses the other.
 *
 * Nobody is exempt. "Organizers search as before" was the rule, and being an
 * organizer costs a sign-up — so the exemption exempted everybody who wanted
 * it. An organizer gets four times a player's budget instead.
 *
 * Keyed on the person, not the tournament: a budget per tournament is one more
 * tournament away from a fresh one.
 */
async function directoryBudget(session: { role: string; userId?: string; email: string }) {
  const kind = session.role === "admin" ? "course-search-staff" : "course-search";
  return checkRateLimit(kind, session.userId || session.email);
}

export async function searchCourseDirectory(
  query: string,
  localOnly = false,
  /** True only for a press on "Search more courses": the one door to GolfCourseAPI. */
  moreCourses = false,
): Promise<DirectorySearchResult> {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  /**
   * THE REMOTE LOOKUP IS THE PART THAT COSTS SOMETHING, and it is the only
   * part that stays organizer-only.
   *
   * `localOnly` reads the stored catalogue — a public list of golf courses,
   * nobody's data — and is what the quick-round picker asks for. The other
   * branch spends the shared API allowance, 500 requests a day for the whole
   * app, and a `"use server"` export is a public HTTP endpoint that will be
   * called with whatever the caller likes. So the spend keeps the guard that
   * was on it and the free read loses one it never needed.
   */
  /**
   * THE LIVE DIRECTORY FOR EVERYONE, ON A PERSONAL BUDGET (2026-10-03).
   *
   * This threw for anyone who was not an organizer, and every course picker
   * asked catalogue-only anyway — so a casual round could only ever find a
   * course that happened to be in the stored catalogue, and when that table
   * was empty (as it was) "where are you playing?" found nothing at all
   * (Ajay: "the casual round doesn't list the golf course"). The live
   * directory answers for Pebble Beach, Sharon Woods and St Andrews alike.
   *
   * Organizers search as before. Anybody else is counted against
   * `course-search` — thirty an hour each — so no one person can spend the
   * app's daily allowance, and over that budget the search quietly falls back
   * to the catalogue rather than refusing.
   */
  let live = !localOnly;
  if (live) {
    const budget = await directoryBudget(session);
    if (!budget.allowed) live = false;
  }
  const { hits, notice } = await searchDirectoryWithNotice(query, !live, await clubNear(session.eventId), moreCourses);

  /**
   * Which of these the club already has.
   *
   * Without it the obvious thing to do with a course you already added is
   * add it again — the button says "Add to library" and nothing contradicts
   * it. `Course.sourceUrl` already carries the directory id it came from, so
   * this is a lookup rather than a new column.
   */
  /**
   * THE SAME SCOPE THE PICKER'S OWN LIST IS BUILT FROM.
   *
   * `inLibrary` exists for one job: stop the picker offering "Add to library"
   * for a course already sitting in the list above it. So it has to ask the
   * question that list asked, and that list — `/match/new`, `CourseLibrary`,
   * the round's venue picker — is built from the caller's MEMBERSHIPS.
   * `organizationIdsFor` is that scope named once, and says so: "this is that
   * scope named once so the other readers ask the same question."
   *
   * Asking the EVENT's organization instead is how a course disappears from
   * both lists at once. Walked on 2026-09-11: the session carried an event
   * whose club owns Blue Ash, the caller belonged to no organization, so the
   * hit came back `inLibrary: true` and the picker filtered it out — while
   * `options`, scoped to memberships, was empty. Marked as already held, and
   * held by nobody.
   *
   * Read-only, and deliberately NOT `libraryOrgFor`: decorating a search
   * result must never create an organization as a side effect of typing.
   */
  const organizationIds = await organizationIdsForPlayer(session.email);
  const mine = organizationIds.length
    ? await prisma.course.findMany({
        where: { organizationId: { in: organizationIds } },
        select: { sourceUrl: true },
      })
    : [];
  const have = new Set(mine.map((c) => directoryIdFrom(c.sourceUrl)).filter(Boolean));
  return { ok: true, hits: hits.map((h) => ({ ...h, inLibrary: have.has(h.id) })), ...(notice ? { notice } : {}) };
}

export interface DirectoryImportResult extends CourseResult {
  /** What came in, so the screen can say what still needs doing. */
  cardImported?: boolean;
  teeCount?: number;
  /** Why the card was refused, when it was. Not an error: the course is still
   *  worth having, and this is the club's next job rather than a failure. */
  cardProblem?: string;
  /**
   * The sets `importedTee` had something to say about: refused and saved unrated, questioned and saved as
   * published, or with no par to judge them by. Every set is saved; this names the ones to hold beside the card.
   */
  teeFlags?: { name: string; kind: "questioned" | "refused" | "not-judged" | "fits"; flag: string }[];
}

/**
 * Add a course from the directory.
 *
 * The card is imported ONLY if it survives `cardFrom` — a directory assembled
 * from community mapping is right most of the time and confidently wrong the
 * rest, and the two look identical in JSON. Green Crest comes back with its
 * pars sorted longest-to-shortest: a valid stroke index, a par total matching
 * the course's own, and a hole order that is pure database artefact. Writing
 * that card would mis-score every hole on the course, invisibly.
 *
 * When the card is refused the course is still created, with its name, city
 * and rated tee sets — that is the tedious part, and the tees are the field
 * free sources usually drop entirely. The card is left at the app's
 * placeholder and the refusal is returned so the screen can say what is
 * missing and point at the paste box.
 *
 * Either way the row lands as `imported` and unverified. That state already
 * exists and already renders as untrusted; this adds no second flag.
 */
export async function importCourseFromDirectory(directoryId: string): Promise<DirectoryImportResult> {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  /**
   * Where it goes. The club's library for an organizer running a tournament,
   * the person's own for somebody setting up a Sunday fourball — see
   * `libraryOrgFor`. Fixing the search alone would have moved the wall one
   * click along: the picker adds the course on the way past, so picking a hit
   * called the same refused guard.
   */
  // A secretary with NO tournament yet keeps the CLUB's library (R2a, S2).
  // `libraryOrganizationFor` answers the event's club only for an admin with an
  // event, so without this the course went into a personal organization it
  // CREATED for them: a press that reported success and showed nothing.
  const clubAccess = session.eventId === "" ? await organizationAccess(session) : null;
  const organizationId = clubAccess?.canEdit ? clubAccess.organizationId : await libraryOrganizationFor(session);

  /**
   * THE STORED CATALOGUE FIRST, AND FREE. Only an id it does not hold goes to
   * the directory, and that request is counted against this person — the same
   * budget their searches draw on (`directoryBudget`). It was not counted at
   * all: five hundred made-up ids from one account ended course look-up for
   * every club until the next day.
   */
  let course = await fetchDirectoryCourse(directoryId, false);
  if (!course) {
    const budget = await directoryBudget(session);
    if (!budget.allowed) {
      return { ok: false, error: `${budget.message} Or paste the card in below.` };
    }
    course = await fetchDirectoryCourse(directoryId, true);
  }
  if (!course) {
    return {
      ok: false,
      error: "The course directory didn't answer. Try again, or paste the card in below.",
    };
  }

  /**
   * EVERY TEE PASSES THE ONE TEE RULE, AND NONE IS DROPPED (S5, the Golf Pro's ruling 2). The directory is
   * community data: a slope of 170, a rating with no slope, a nine-hole rating beside an eighteen-hole par all
   * went straight in, and a rating ten wrong is ten wrong strokes for every player. A refused set is stored
   * UNRATED and named in the answer with the figures that were refused.
   */
  const card = teeCard(null, course.card.usable ? course.card.pars : null);
  const judged = course.tees.map((tee) => ({ tee, answer: importedTee(tee, card) }));

  // Adding the same course twice would leave the club choosing between two
  // identical venues with no way to tell them apart. The check used to live
  // here and was case-SENSITIVE; it is the door's now, and applies to the
  // three paths that never had one.
  const added = await addCourseToLibrary({
    organizationId,
    origin: "imported-directory",
    data: {
      name: course.name,
      city: [course.city, course.state].filter(Boolean).join(", "),
      address: course.address,
      // Empty, not plausible, when the card was refused. This is the rule
      // The empty-card convention was written for: "every consumer of pars or stroke
      // index can tell 'unknown' from 'a par 72', and the ones that need real
      // data refuse instead of inventing an answer." A placeholder card of
      // eighteen 4s would report par 72 for a course whose real par is 70 and
      // score every round against numbers nobody has ever played.
      pars: course.card.usable ? JSON.stringify(course.card.pars) : "",
      yards: course.card.usable ? JSON.stringify(course.card.yards) : "",
      strokeIndex: course.card.usable ? JSON.stringify(course.card.strokeIndex) : "",
      source: "imported",
      sourceUrl: directorySourceUrl(course.id),
      tees: {
        create: judged.map(({ tee, answer }, i) => ({ name: tee.name, gender: tee.gender, ...answer.save, position: i })),
      },
    },
  });
  if (!added.ok) return { ok: false, error: added.error, courseId: added.courseId };

  await refresh();
  return {
    ok: true,
    courseId: added.courseId,
    cardImported: course.card.usable,
    teeCount: course.tees.length,
    cardProblem: course.card.usable ? undefined : course.card.reason,
    teeFlags: judged.flatMap(({ tee, answer }) => (answer.flag ? [{ name: tee.name, kind: answer.kind, flag: answer.flag }] : [])),
  };
}

export interface SourceCheckResult {
  ok: boolean;
  error?: string;
  /** Whether a person at the club has confirmed the stored card. */
  confirmed?: boolean;
  /** Holes where the source and the club's card disagree. Empty means agree. */
  differences?: CardDifference[];
  /** Why there is nothing to compare against, when the source has no usable
   *  card any more. */
  sourceProblem?: string;
  /**
   * The club's card as this check read it and compared it, on every answer that compared (D19-UNTOUCHED-BOX; Golf, "Two more,
   * 23 Dec", 1). Take the directory's card sends it back as what was seen, so the list drawn and the card said to be seen are one.
   */
  compared?: ComparedCard;
  /** The directory's card as it was compared, wherever it has a usable one: sent back the same way, so a take is of the card shown (D22). */
  shown?: ComparedCard;
}

/** The pars and stroke indexes of one side as Check source compared them: what a press of Take the directory's card says it saw. */
export type ComparedCard = ScoringCard;

/** One side of the comparison, if it is the shape the screen sends: both halves lists of at most eighteen whole numbers from 0 to 18. */
function comparedCardOf(said: unknown): ComparedCard | null {
  if (!said || typeof said !== "object") return null;
  const seen = said as Record<string, unknown>;
  const half = (v: unknown): number[] | null =>
    Array.isArray(v) && v.length <= 18 && v.every((x) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 18) ? (v as number[]) : null;
  const pars = half(seen.pars);
  const strokeIndex = half(seen.strokeIndex);
  return pars && strokeIndex ? { pars, strokeIndex } : null;
}

/**
 * What a press of Take the directory's card says it saw (a `"use server"` export is a public endpoint, and its types are erased): the
 * club's card, as `sawOf` takes it, and the directory's. Without both it is a press that said nothing of what it saw: null.
 */
function takePressOf(press: unknown): TakePress | null {
  const saw = comparedCardOf(sawOf(press));
  const shown = comparedCardOf((press as { shown?: unknown } | null | undefined)?.shown);
  return saw && shown ? { saw, shown } : null;
}

/**
 * Take the directory's card refused over a card Check source never compared (Golf, "Two more, 23 Dec", 1), whichever step found it:
 * the door's compare, or `writeScoringCard`'s look with every tournament locked, or its guarded write. The screen is told to read again, and the
 * answer carries the card held now as `changed`; there is nothing typed to keep, so the next press is Check source.
 */
async function comparedCardMoved(read: { id: string; name: string }): Promise<CourseResult> {
  await refresh();
  const now = await prisma.course.findFirst({ where: { id: read.id }, select: { pars: true, strokeIndex: true } });
  if (!now) return { ok: false, error: "Course not found." };
  return {
    ok: false,
    error: checkSourceAgain(`The card of ${read.name}`),
    changed: { pars: parseHoleArray(now.pars) ?? [], strokeIndex: parseHoleArray(now.strokeIndex) ?? [] },
  };
}

/**
 * Ask the source whether anything about this course has changed.
 *
 * This NEVER writes. A confirmed card is a person at the club stating a fact
 * about a real course; the source is a community database that this app has
 * already watched be wrong. So the source can report a difference and it can
 * explain it, but it cannot overrule the human — the same refuse-and-explain
 * shape as `drawReadiness` and `resolveThirdPlace`.
 *
 * Silence would be wrong too. Clubs do re-index their holes and rebuild tees,
 * and a club that has done so wants to hear about it. So the difference is
 * offered, and `applySourceCard` is the separate, deliberate act of taking it.
 */
export async function checkCourseAgainstSource(courseId: string): Promise<SourceCheckResult> {
  courseId = oneId(courseId) ?? "";
  const gate = await requireCourseKeeper("add");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return { ok: false, error: "Course not found." };

  const directoryId = directoryIdFrom(course.sourceUrl);
  if (!directoryId) {
    return { ok: false, error: "This course wasn't imported from the directory, so there's nothing to check it against." };
  }

  const fresh = await fetchLiveDirectoryCourse(directoryId);
  if (!fresh) return { ok: false, error: "The course directory didn't answer. Try again in a moment." };

  const confirmed = course.verifiedAt !== null;
  // The club's half, built once: the list of differences is drawn from it and it is handed back as what was compared, so the two
  // cannot disagree (Golf, "Two more, 23 Dec", 1).
  const compared: ComparedCard = {
    pars: parseHoleArray(course.pars) ?? [],
    strokeIndex: parseHoleArray(course.strokeIndex) ?? [],
  };
  if (!fresh.card.usable) {
    return { ok: true, confirmed, differences: [], sourceProblem: fresh.card.reason, compared };
  }

  const shown: ComparedCard = { pars: fresh.card.pars, strokeIndex: fresh.card.strokeIndex };
  return { ok: true, confirmed, differences: cardDifferences(compared, shown), compared, shown };
}

/**
 * Take the source's card, because somebody at the club looked at the
 * differences and decided the source is right.
 *
 * Separate from checking on purpose: this is the only path by which a
 * directory can overwrite a club's card, and it exists only behind a human who
 * has seen exactly what it will change. Taking it counts as confirming the
 * card — they have just read it hole by hole — so it lands verified, by them.
 *
 * IT SAYS WHAT IT SAW, BOTH HALVES, and takes exactly that. Both later arguments are required, so a caller written later cannot
 * forget. `press.saw` is the club's card as Check source compared it (`compared`), never the library row (D19-UNTOUCHED-BOX; Golf,
 * "Two more, 23 Dec", 1); `press.shown` is the directory's (D22, 22 Dec 2026). The club's half is judged FIRST, before the directory
 * is asked, against the door's ONE read of the course (`course`), and that same object is the `old` of `settlePlayedCards` and
 * `writeScoringCard`, whose guards are keyed on it: a card saved before the read is caught by the compare, one saved after it by the
 * guard, and both answer in the Check source sentence. The directory's half is judged on its answer. Either moved: nothing at all is
 * written. A press that does not say both (a page open across a release) is refused with CARD_CHANGED, word for word.
 */
export async function applySourceCard(
  courseId: string,
  played: PlayedCardChoice,
  press: TakePress,
): Promise<CourseResult> {
  courseId = oneId(courseId) ?? "";
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return { ok: false, error: "Course not found." };

  const directoryId = directoryIdFrom(course.sourceUrl);
  if (!directoryId) return { ok: false, error: "This course wasn't imported from the directory." };

  // Types are erased: what the press says it saw is looked at before the directory is asked, so a blind press spends nothing.
  const seen = takePressOf(press);
  if (!seen) {
    await refresh();
    return { ok: false, error: CARD_CHANGED };
  }
  // Held is neither the card Check source compared nor the one this very press writes (sent again, rule 4): refused, nothing written.
  // Whole card and strict, both halves (never `pressAsSeen`, which forgives a half the press does not change): it writes all eighteen of each.
  const asCompared = sameCard(seen.saw, course);
  if (!asCompared && !sameCard(onceTaken(seen), course)) return comparedCardMoved(course);

  const fresh = await fetchLiveDirectoryCourse(directoryId);
  if (!fresh) return { ok: false, error: "The course directory didn't answer. Try again in a moment." };
  if (!fresh.card.usable) return { ok: false, error: fresh.card.reason };
  // And the directory's is the one the check showed (D22): what is taken is what was read.
  if (!sameCard(seen.shown, fresh.card)) {
    await refresh();
    return { ok: false, error: DIRECTORY_CARD_CHANGED, checkAgain: true };
  }

  /**
   * The directory's card is still a card, and taking it re-scores every
   * round played on the old one exactly as editing by hand would. Same
   * question, same helper — and asked only when the SCORING half differs,
   * since a yardage correction cannot move a result.
   */
  // A source with no index sends eighteen zeros. The club's own index is kept: "missing" never replaces one (S2b).
  const keptOwnIndex =
    needsStrokeIndex(fresh.card.strokeIndex) &&
    hasUsableIndex(course.strokeIndex) &&
    parseHoleArray(course.strokeIndex)?.length === fresh.card.pars.length;
  const strokeIndex = keptOwnIndex ? course.strokeIndex : JSON.stringify(fresh.card.strokeIndex);
  const scoringChanged = course.pars !== JSON.stringify(fresh.card.pars) || course.strokeIndex !== strokeIndex;
  const mode = playedChoice(played);
  const next = { pars: JSON.stringify(fresh.card.pars), strokeIndex };

  // Sent again after a lost answer, the club already holding exactly what this press would write: Saved, nothing written and no
  // stamp (rule 4). Before the next line, because a resent press saw the card before its own first write. What an earlier save of this
  // card left unfinished is still finished by this one (H13-2), as saveClubCourse's rule 4 does: Saved is never said over work owed.
  if (course.pars === next.pars && course.strokeIndex === strokeIndex && course.yards === JSON.stringify(fresh.card.yards)) {
    const finished = await writeScoringCard(course, organizationId, {}, next, null);
    await refresh();
    return { ...(finished.ok ? finished : { ok: true }), courseId, already: true, ...(keptOwnIndex ? { keptOwnIndex } : {}) };
  }

  // The card is taken already and the yards are not the directory's: another hand's since, so this is no resend and nobody compared it.
  if (!asCompared) return comparedCardMoved(course);

  const settled = scoringChanged ? await settlePlayedCards(course, organizationId, mode, next) : null;
  if (settled && "refused" in settled) { await refresh(); return settled.refused; }

  const session = await getSession();
  const data = {
    ...next,
    yards: JSON.stringify(fresh.card.yards),
    // Accepting the differences hole by hole is checking the card; an index nobody compared is not checked.
    ...(keptOwnIndex ? {} : { verifiedAt: new Date(), verifiedBy: session?.name ?? "" }),
  };
  const worked = await writeScoringCard(course, organizationId, data, next, settled && { mode, asked: settled.asked, door: "directory" });
  // The guard on its write, or the look it takes with every tournament locked, found another card saved after the door's one read:
  // the Check source sentence, with the card they left. Nothing was copied and no link was cut.
  if (worked.error === CARD_CHANGED) return comparedCardMoved(course);
  if (!worked.ok) { await refresh(); return worked; }
  await refresh();
  return { ...worked, courseId, ...(keptOwnIndex ? { keptOwnIndex } : {}) };
}

/* ── Naming the venue for one match, in an open-course tournament ────────── */

export interface NameVenueInput {
  /** An existing club course, when the player picked one from the list. */
  courseId?: string;
  /** Otherwise a course the club has not played before. */
  newCourse?: {
    name: string;
    city: string;
    address: string;
    pars: number[];
    yards: number[];
    strokeIndex: number[];
  };
  /** The tees played, rated — without these there is no course handicap. Their par is the card's (F3). */
  tee?: { name: string; courseRating: number; slopeRating: number };
  /**
   * A set the club ALREADY has, chosen rather than retyped.
   *
   * Checked against the course below before the match is pointed at it: an id
   * off the wire is an arbitrary row, and unscoped it would price a card off
   * another club's slope — the same widening `setStageCourse` guards against.
   */
  teeId?: string;
  /** full | front | back, for a nine-hole round. */
  nine?: string;
}

/**
 * Say where a match was played, creating the course if the club is new to it.
 *
 * The flow a league actually needs: two members play somewhere neither the
 * organizer nor the app has heard of, and one of them enters the card that
 * evening. Whoever is entering the score may do this — the same permission
 * that lets them enter the score at all — because they are the one who knows
 * where they played, and a Saturday round should not wait for an organizer.
 *
 * A course entered this way joins the club's library, so the next pairing to
 * play there gets the card instantly. That is what makes the second season of
 * a league quick, and it is the only "lookup" this app performs: a real card
 * a real member typed, rather than a guess.
 *
 * NOTHING IS WRITTEN HERE. A course new to the club, a card typed for one that had none and a set of tees are worked out and checked,
 * then stored by `write` in the same transaction as the match, once nothing is in the way (golf ruling, 20 Dec 2026). They were stored
 * first, so a press refused over its match left its course, its card or its tees behind.
 */
export async function nameMatchVenue(matchId: string, input: NameVenueInput): Promise<CourseResult> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Not authenticated" };

  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    prisma.match.findUnique({ where: { id: matchId } }),
  ]);
  if (!event || !match || match.eventId !== session.eventId) {
    return { ok: false, error: "Match not found." };
  }
  // Same gate as entering the score itself. An organizer-scored tournament
  // does not let a player name the venue either.
  // The one gate (`entryRefusalFor`): the tournament's "staff" setting, and a
  // round the organizer keeps from paper cards (2026-11-04).
  const entryRefused = entryRefusalFor(
    settingsOf(event),
    session.role,
    await prisma.stage.findFirst({ where: { id: match.stageId, eventId: session.eventId }, select: { scoreKeeping: true, endCheck: true } }),
  );
  if (entryRefused) return { ok: false, error: entryRefused };
  const archived = await archiveRefusalFor(session.eventId, session.role === "player" ? "player" : "organizer");
  if (archived) return { ok: false, error: archived };
  // The same rule as setMatchCourse above, from the same function, and before a course or a set of tees is written.
  const refused = await matchVenueRefusal(session, match);
  if (refused) return { ok: false, error: refused };

  if (input.courseId && oneId(input.courseId) === null) return { ok: false, error: "That course isn't in this club's library." };
  if (input.teeId && oneId(input.teeId) === null) return { ok: false, error: "Those tees aren't on that course." };
  let courseId = input.courseId ?? "";
  /** The course as it is to be added, where the club does not have it. */
  let added: (ReturnType<typeof cardToStoreOrRefuse> & { name: string; city: string; address: string; source: string }) | null = null;

  // A course id off the wire is an arbitrary row until this narrows it. The
  // prompt only ever offers this club's library, but that is a fact about the
  // component, not about the endpoint — and unscoped this did three things at
  // once with another organization's course: pinned the match to it (so the
  // round scored against a stranger's par and stroke index), added it to this
  // tournament's venue list, and — via the tee block below — wrote a Tee row
  // onto a course this club does not own. Scoped to the organization rather
  // than to `eventCourse`, because adding a venue to the event is precisely
  // what this action is for; the club boundary is the one that matters.
  if (courseId) {
    const owned = await prisma.course.findFirst({
      where: { id: courseId, organizationId: event.organizationId },
      select: { id: true },
    });
    if (!owned) return { ok: false, error: "That course isn't in this club's library." };
  }

  if (!courseId) {
    const c = input.newCourse;
    if (!c || !c.name.trim()) return { ok: false, error: "Give the course a name." };

    // The card is checked before it is stored, not after it has scored a
    // round. A stroke index that isn't a full 1..18 puts handicap strokes on
    // the wrong holes, and every total still looks perfectly ordinary.
    // The full standard, not a subset of it. cardProblems catches a par out
    // of range and a stroke index that is not a permutation; it does not
    // catch a card whose pars are in sorted order or add up to a total no
    // course plays — and this is the path a player reaches on the first tee,
    // with nobody checking behind them.
    const refusal = cardRefusal(c.pars, c.yards ?? [], c.strokeIndex, 18);
    if (refusal) return { ok: false, error: refusal };

    // Don't create a second row for a course the club already has — that is
    // how a library becomes three Maketewahs with one usable card between them.
    const existing = await prisma.course.findMany({
      where: { organizationId: event.organizationId },
      select: { id: true, name: true, city: true },
    });
    const m = matchCourse(c.name, existing);
    if (m.kind === "exact") {
      courseId = m.course.id;
    } else if (m.kind === "suggest") {
      return {
        ok: false,
        error: `This club already has ${m.candidates.map((x) => `"${x.name}"`).join(" and ")}. Pick one of those instead, or give this course its full name.`,
      };
    } else {
      // `matchCourse` above has already had the better conversation — it can
      // suggest, which the door cannot — so by here there is genuinely no
      // course of this name. The door's own check, when it is added, is the backstop.
      added = { name: c.name.trim(), city: c.city.trim(), address: c.address.trim(), ...cardToStoreOrRefuse(c), source: "entered-at-scoring" };
    }
  }

  /**
   * WHATEVER PATH RESOLVED IT, THE COURSE MUST ACTUALLY HAVE A CARD.
   *
   * A club's library can hold a row that is a name and nothing else — added
   * once and never filled in. `hasCard` on `clubCourses` exists for exactly
   * that. Until now this action never asked: a NEW course had its card refused
   * or stored, and an EXISTING one was only checked for ownership. So a match
   * could be pinned to a course with no pars and no stroke index, and the
   * round then scored against nothing — to-par against no par, handicap
   * strokes with nowhere to fall. Every total looks perfectly ordinary, which
   * is the whole danger.
   *
   * Both ways in were reachable, and the second is the worse one:
   *
   *   - tapping the course in the venue prompt sent a `courseId`
   *   - TYPING its name sent a `newCourse` carrying a full, valid card, which
   *     `matchCourse` then resolved to the existing row — and the card the
   *     scorer had just typed was DISCARDED
   *
   * So fill it in rather than refuse. The card is validated to the same
   * standard as a new course's, and stored on the row the club already has —
   * no duplicate, and every later round there has it. CLAUDE.md's rule for
   * card guards is that refusing a real golf course is worse than no guard;
   * this refuses only when there is no card to be had, and says what to do.
   */
  const resolved = added ? null : await prisma.course.findUnique({ where: { id: courseId }, select: COURSE_FOR_A_MATCH });
  if (!added && !resolved) return { ok: false, error: "That course isn't in this club's library." };
  /**
   * TEES TYPED UNDER A NAME THE CLUB ALREADY HOLDS, WITH OTHER FIGURES (H13-9). The set by that name was reused and the
   * figures typed were dropped, with nothing said: the match was priced off the club's 70.1 and 125 where 75.6 and 134 were
   * typed. Refused before anything is written, in the club's figures and the typed ones, so the scorer can put either right.
   * A course being added holds no sets yet, so nothing is asked of it.
   */
  if (!added && !input.teeId && input.tee) {
    const typedTee = input.tee;
    const same = await prisma.tee.findFirst({
      where: { courseId, name: { equals: typedTee.name.trim(), mode: "insensitive" } },
      select: { name: true, courseRating: true, slopeRating: true },
    });
    if (same && !sameFigures(same, typedTee)) return { ok: false, error: typedTeesRefusal(resolved?.name ?? "This course", same, typedTee) };
  }
  /** The card typed for a course the club had only the name of. */
  let typed: ReturnType<typeof cardToStoreOrRefuse> | null = null;
  if (resolved && (parseHoleArray(resolved.pars) === null || parseHoleArray(resolved.strokeIndex) === null)) {
    const c = input.newCourse;
    if (!c || !c.pars?.length || !c.strokeIndex?.length) {
      return {
        ok: false,
        error: `${resolved.name} is in this club's library with no card yet. Add its pars and stroke index here, and every later round played there will have them.`,
      };
    }
    const refusal = cardRefusal(c.pars, c.yards ?? [], c.strokeIndex, 18);
    if (refusal) return { ok: false, error: refusal };
    typed = cardToStoreOrRefuse(c);
  }
  const course: CourseForAMatch = added ? { id: null, verifiedAt: null, ...added } : { ...resolved!, ...typed };

  // The tees, and with them the rating and slope a course handicap needs.
  /**
   * WHICH SET THIS MATCH WAS PLAYED FROM, and the match is pointed at it.
   *
   * It was not, and that was the whole shape of the old bug: this block asked
   * the scorer for the tees, validated them, CREATED the row — and then
   * nothing referred to it ever again. The rating was collected for a card it
   * could not be used to score, because there was no `Match.teeId` to put it
   * in. There is now.
   */
  let playedFrom: string | null = null;
  let newTee: { name: string; courseRating: number; slopeRating: number; par: number } | null = null;
  if (input.teeId) {
    // Scoped to the course actually being recorded. An id off the wire is an
    // arbitrary row until this narrows it, and unscoped it would price this
    // card off another club's slope and rating.
    const owned = await prisma.tee.findFirst({
      where: { id: input.teeId, courseId },
      select: { id: true },
    });
    if (!owned) return { ok: false, error: "Those tees aren't on that course." };
    playedFrom = owned.id;
  } else if (input.tee) {
    // The card is known by now, so its par is the set's (F3): nobody is asked for it, and a par sent is not read.
    const par = teeParToStore(teeCard(null, parseHoleArray(course.pars)), 0);
    const problems = teeProblems({ ...input.tee, par });
    if (problems.length) return { ok: false, error: problems[0] };
    newTee = { name: input.tee.name.trim(), courseRating: input.tee.courseRating, slopeRating: input.tee.slopeRating, par };
  }

  const write: PlayedWhere["write"] = async (tx: Prisma.TransactionClient) => {
    let at = courseId;
    if (added) {
      const made = await addCourseToLibrary({ organizationId: event.organizationId, origin: "entered-at-scoring", data: added }, tx);
      if (!made.ok) return { ok: false, error: made.error };
      at = made.courseId;
    } else if (typed) {
      // Only onto the card that was read: somebody else may have typed his since.
      const put = await tx.course.updateMany({ where: { id: at, pars: resolved!.pars, strokeIndex: resolved!.strokeIndex }, data: typed });
      if (put.count === 0) return { ok: false, error: CARD_CHANGED };
    }
    let teeId = playedFrom;
    if (newTee) {
      const already = await tx.tee.findFirst({ where: { courseId: at, name: { equals: newTee.name, mode: "insensitive" } }, select: { id: true } });
      // Reused rather than duplicated when the club already has a set by that
      // name — and either way the match ends up pointing at one.
      teeId = already?.id ?? (await tx.tee.create({ data: { ...newTee, courseId: at, position: await nextTeePosition(at, tx) }, select: { id: true } })).id;
    }
    // Only when this call settled one. Null would CLEAR a set recorded by an
    // earlier correction, and "I only came to fix the course" must not
    // quietly unprice the card. A set of another course goes with it (`teeAfterVenue`).
    return { ok: true, courseId: at, teeId: teeId ?? teeAfterVenue({ courseId: match.courseId, teeId: match.teeId }, { courseId: at }) };
  };
  return matchPlayedAt(session, match, { course, typedItsCard: typed !== null, nine: cleanNine(input.nine ?? "full"), write }, refresh);
}
