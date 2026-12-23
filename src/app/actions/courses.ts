"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { boardChanged } from "@/lib/services/board-refresh";
import { playedOnBy } from "@/lib/services/courses";
import { prisma } from "@/lib/db";
import { canKeepHistory, keepsItsCourse, playedOnCourse } from "@/lib/services/course-played";
import { enteredCardCount, EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { acrossRoundsRefusal, roundRefusal } from "@/lib/services/round-change";
import { addVenue, keepTheSetInUse, roundsKeepTheOnlyCourse, venueAsked, writeRoundVenue } from "@/lib/services/round-venue";
import { isDistanceUnit } from "@/lib/domain/distance-unit";
import { getSession } from "@/lib/auth";
import { sessionOnScreen, sessionOrRefusal } from "@/lib/services/shown-event";
import { archiveRefusalFor, archiveRefusalOf, assertEventWritable } from "@/lib/services/club-archive";
import { checkRateLimit } from "@/lib/rate-limit";
import { settingsOf } from "@/lib/services/tournament";
import { playerTeeCounts } from "@/lib/tournament-settings";
import { entryRefusalFor } from "@/lib/domain/round-scoring";
import { playsInMatch } from "@/lib/services/match-access";
import { assertOwnMatch } from "@/lib/services/match-membership";
import { moveMatchTo, workAgainOnTheNewCard, type PlayedAt } from "@/lib/services/match-from-cards";
import { drawAgainIfClosed } from "@/lib/services/knockout-result";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { myPlayerIdsFor } from "@/lib/services/me";
import { logAudit } from "@/lib/services/action-shared";
import { resultsUnderAwards, takeBackAwardsIfChanged } from "@/lib/services/confirm-again";
import { keepOnRecord, roundsToWork, takeOffRecord } from "@/lib/services/card-correction";
import type { CardCorrected } from "@/lib/domain/card-corrected-words";
import { SCORE_CORRECTED } from "@/lib/domain/confirm-again";
import type { HoleResult } from "@/lib/domain/types";
import type { Session } from "@/lib/auth";
import type { Course, Prisma } from "@prisma/client";
import { hasUsableIndex, isWholeCard, parseHoleArray } from "@/lib/courses";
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
import { courseModeOf, importedTee, matchCourse, teeAfterVenue, teeProblems } from "@/lib/domain/venue";
import { libraryOrganizationFor, organizationIdsForPlayer } from "@/lib/services/organization";
import { addCourseToLibrary } from "@/lib/services/course-library";
import { holesPlayed } from "@/lib/domain/handicap";
import { roundKicker } from "@/lib/domain/round-label";
import { markCourseCardChecked } from "@/lib/services/course-card-checked";
import { organizationAccess, organizationAccessFor } from "@/lib/services/org-access";
import {
  cardImportProblem,
  courseInputProblem,
  playedChoice,
  teeInputProblem,
  type PlayedCardChoice,
} from "@/lib/domain/course-payload";
import { nineTwiceStrokeIndex } from "@/lib/domain/hole-number";

/**
 * The club's course library, and which venue a round or match was played on.
 *
 * Courses belong to the organization so a venue survives the tournament it
 * was first entered for. Assigning one to a round or a match is how a
 * rotating or venue-less event says where play actually happened.
 */

/** With `CardCorrected`: what a corrected card left unfinished, and the completed or archived tournaments it did not touch, by name. */
export interface CourseResult extends CardCorrected {
  ok: boolean;
  error?: string;
  /** Set when the change would re-score a round that already holds cards.
   *  Not an error: the organizer may well mean it, and comes back with
   *  force once they have been told what it costs. */
  needsConfirm?: boolean;
  cards?: number;
  /** The tournaments those cards belong to, so the question names them. */
  events?: string[];
  /** Some of those results are on a round or match, which cannot keep the old card. */
  cannotKeep?: boolean;
  courseId?: string;
  /** A figure changed over one another screen saved since it was seen: what the club holds now (D19-UNTOUCHED-BOX). */
  changed?: Record<string, unknown>;
  /** "Saved." and the figures this press did not send, kept because another screen changed them (D19-UNTOUCHED-BOX, Q1). */
  said?: string;
  /** The match's holes, worked again from its saved cards because the course they are scored on moved (F5). */
  reworked?: HoleResult[];
  /** Taking the directory's card, which has no stroke index: the club's own was kept, and is not marked checked. */
  keptOwnIndex?: boolean;
  /**
   * Taking the directory's card, which the club already held exactly (rule 4): nothing was written and nothing stamped. The door
   * cannot tell a resend from another organizer who took it first, so the screen claims neither (Golf, "Check source wording, 23 Dec").
   */
  already?: boolean;
}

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

/**
 * MAY THIS MATCH'S COURSE BE CORRECTED NOW, in words, or null (F5, 13 Dec 2026).
 *
 * The course decides who won each hole, so correcting it is a score write and asks what a card save asks: nobody once the
 * tournament is completed; and a player, as ever, only in their own match, in an open round, on a result not signed off.
 */
async function matchVenueRefusal(session: Session, match: { id: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string }): Promise<string | null> {
  if (session.role === "player") {
    // S5. Any signed-in player could repoint ANYBODY's match at another course, which silently rescores it.
    if (!(await playsInMatch(session.eventId, session.email, match))) return "That isn't your match.";
    try {
      await assertOwnMatch(session, session.eventId, match.id);
    } catch (e) {
      unstable_rethrow(e);
      return e instanceof Error ? e.message : "That isn't your match.";
    }
  }
  return refuseScoreWriteIfCompleted(session.eventId, "change where a match was played");
}

/** The course a match was played on, made one of the tournament's. A round that names none keeps its own (`addVenue`). Null once it is. */
async function addMatchVenue(eventId: string, courseId: string): Promise<{ ok: false; error: string } | null> {
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, eventId);
        await addVenue(tx, eventId, courseId, null);
        return null;
      }),
    EVENT_BUSY_REFUSAL,
  );
}

/** The one write behind both doors: the match moves, its result is worked again from its cards, and a closed round's draw is asked. */
async function putMatchAt(session: Session, match: { id: string; stageId: string }, to: Omit<PlayedAt, "courseKept">): Promise<CourseResult> {
  const { eventId } = session;
  const author = session.role === "player" ? ([...(await myPlayerIdsFor(session, eventId))][0] ?? "") : "";
  // The course decides who won each hole, so a correction can change a result prizes were given on: they are taken back
  // where it did, as after a corrected score, and asked for again from the result that now stands.
  const stood = await resultsUnderAwards(eventId, match.stageId);
  const moved = await moveMatchTo(eventId, match.id, to, { name: session.name, playerId: author });
  if (!moved.ok) return { ok: false, error: moved.error };
  if (moved.holes) {
    await logAudit(eventId, "score", "Where it was played was corrected; result worked again from the cards", { matchId: match.id });
    await takeBackAwardsIfChanged(eventId, match.stageId, stood, SCORE_CORRECTED, session.role === "player" ? session.name : undefined);
    await drawAgainIfClosed(eventId, match.stageId);
  }
  await refresh();
  return { ok: true, ...(moved.holes ? { reworked: moved.holes } : {}) };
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

/** A card corrected by somebody else between this save's reading of it and its writing. */
const CARD_CHANGED = "This card was changed by somebody else while you were saving it, so yours was not saved. Open the course again and check its card.";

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

/**
 * Deal with the rounds already scored on a card that is about to change.
 *
 * Returns a refusal to hand straight back on the first attempt, or null
 * once the organizer has chosen — having snapshotted the old card onto the
 * played events when they chose to keep those results.
 *
 * Shared, because the club library has TWO ways to overwrite a card —
 * editing it by hand and taking the directory's — and a rule enforced in
 * one of them is a rule with a second door beside it.
 */
async function settlePlayedCards(
  course: { id: string; pars: string; yards: string; strokeIndex: string },
  organizationId: string,
  mode: PlayedCardChoice,
  /** What the course will hold after this save, when the save may REMOVE part of the card. */
  next?: { pars: string; strokeIndex: string },
): Promise<CourseResult | null> {
  // EVERY way a round or match can reach this course (`playedOnCourse`), not
  // only the tournament's own: the question and "keep history" ask the same one.
  const scoredOn = await playedOnCourse(course.id, organizationId);
  if (scoredOn.length === 0) return null;
  const cannotKeep = scoredOn.filter((e) => !canKeepHistory(e));

  /**
   * "Rescore" applies the new card to every round already scored, so it may not TAKE AWAY what those
   * rounds were scored with: a course left with no pars, or no stroke index, resolves to no card at
   * all and finished results would read against nothing. Only "keep-history" (the old card is copied
   * onto those events first) may proceed.
   */
  if (next && mode === "rescore") {
    const hadPars = parseHoleArray(course.pars) !== null;
    const hadIndex = parseHoleArray(course.strokeIndex) !== null;
    if ((hadPars && parseHoleArray(next.pars) === null) || (hadIndex && parseHoleArray(next.strokeIndex) === null)) {
      return {
        ok: false,
        error:
          "Rounds have already been scored on this course, and this save would take away its pars or stroke index, which would leave those results with nothing to be scored against. Keep the old card for those results, or fill in every hole.",
      };
    }
  }

  if (mode === "ask") {
    return {
      ok: false,
      needsConfirm: true,
      cards: scoredOn.reduce((n, e) => n + e.cards, 0),
      events: scoredOn.map((e) => e.name),
      cannotKeep: cannotKeep.length > 0,
    };
  }

  if (mode === "keep-history" && cannotKeep.length > 0) {
    /**
     * A round or a match carries no card of its own, so the old card cannot be
     * copied onto it, and cutting its course would score it on another one.
     * Refused whole, writing nothing: keeping SOME results and re-scoring the
     * rest is the silent half-answer this exists to stop.
     */
    return {
      ok: false,
      error: `Some rounds or matches were played on this course away from the tournament's own course (${cannotKeep.map((e) => e.name).join(", ")}), and they cannot keep the old card. Re-score them on the new card, or leave this course as it is and add the corrected card as a new course.`,
    };
  }

  if (mode === "keep-history") {
    /**
     * The OLD card onto the played events, and the link cut with it —
     * `resolveCourse` reads `courseRef` FIRST, so a snapshot left beside a
     * live reference would change nothing at all.
     *
     * An event that ALSO holds a card of its own is scored on the course's, because
     * the link is read first; so the course's card replaces that custom card, which
     * was never the one in use.
     *
     * AND ITS TEES, kept before the link is cut: with a second course on the tournament, a round not yet played had no course
     * to find them at and fell to the first set in the list (21 strokes for 22, 19 Dec).
     *
     * ONE TRANSACTION, every tournament locked before anything is read or written: tees chosen on Event details between the keeping
     * and the cut were written over, and a press that stopped half way left a tournament with its tees kept and its course still on.
     * Locked in the order of their ids, so two cards corrected at once cannot each wait for the other.
     */
    const ids = scoredOn.map((e) => e.id).sort();
    const refused = await refusedIfBusy(
      () =>
        prisma.$transaction(
          async (tx) => {
            for (const id of ids) await lockEventFirst(tx, id);
            // The card we read is the one these results were worked on. Corrected by somebody else since: copy nothing.
            const still = await tx.course.count({ where: { id: course.id, pars: course.pars, strokeIndex: course.strokeIndex } });
            if (still === 0) return { ok: false as const, error: CARD_CHANGED };
            for (const id of ids) await keepTheSetInUse(tx, id, course.id);
            await tx.event.updateMany({
              where: { id: { in: ids } },
              data: {
                customPars: course.pars,
                customYards: course.yards,
                customStrokeIndex: course.strokeIndex,
                courseId: null,
              },
            });
            return null;
          },
          { maxWait: 5_000, timeout: 15_000 },
        ),
      EVENT_BUSY_REFUSAL,
    );
    if (refused) return refused;
  }
  return null;
}

/**
 * THE ONE WRITE OF A CARD THAT SCORES ROUNDS (H13-2, 18 Dec 2026): both ways to overwrite a card come through here, once
 * `settlePlayedCards` has its answer.
 *
 * A medal is added up as it is read, so the new card re-scored it. A match is stored hole by hole, so "Re-score" left it as
 * the old stroke index gave it: the stroke had moved and the winner of the hole had not. Each match whose result came from
 * its cards is worked again, as when the course it was played on is corrected (`putMatchAt`): prizes given on the old result
 * are taken back and a closed round's draw is asked again. Results kept on the old card no longer point here.
 *
 * IT CAN STOP PART WAY, so what is to be worked is on record before the card is written (`card-correction.ts`). Each round is
 * finished on its own: a match that fails stops neither the others nor their prizes and draw. What was not finished is
 * answered by name and stays on record, and the next save of this course finishes it, whether or not the card changes again.
 *
 * THE CARD IS WRITTEN ONLY OVER THE ONE THE LIST WAS MADE FROM. A second correction saved in between worked the matches on
 * its own card; written over it, this one would look for results that are no longer there and leave them on the other's card.
 *
 * A COMPLETED tournament is not touched (`refuseScoreWriteIfCompleted`), as by every other writer of a score, and is named.
 * Nor is one in a lapsed club's ARCHIVE (`archiveRefusalFor`), which is read-only whether or not it was finished.
 */
async function writeScoringCard(
  /** The course as this save read it. */
  old: { id: string; pars: string; strokeIndex: string },
  organizationId: string,
  data: Prisma.CourseUncheckedUpdateManyInput,
  scoringChanged: boolean,
): Promise<CourseResult> {
  const courseId = old.id;
  const { rounds, completed } = await roundsToWork(courseId, organizationId, scoringChanged);
  for (const round of rounds) await keepOnRecord(courseId, round);

  const asRead = { id: courseId, pars: old.pars, strokeIndex: old.strokeIndex };
  // A press that writes nothing (rule 4) still finishes what an earlier save left, on the card as read. Asked by a count: Prisma
  // answers an updateMany with nothing in `data` with a count of 0, which would read as a card somebody else changed.
  const count = Object.keys(data).length === 0 ? await prisma.course.count({ where: asRead }) : (await prisma.course.updateMany({ where: asRead, data })).count;
  if (count === 0) {
    // Nothing is owed for a card that was not saved. What an earlier save left is still owed.
    for (const round of rounds) if (!round.resumed) await takeOffRecord(round);
    return { ok: false, error: CARD_CHANGED };
  }

  const leftAsTheyWere = new Set(completed);
  const notFinished: string[] = [];
  const couldNot = (what: string, e: unknown) => {
    unstable_rethrow(e);
    console.error(`[courses] a corrected card did not finish: ${e instanceof Error ? e.message : "unknown"}`);
    notFinished.push(what);
  };
  for (const round of rounds) {
    const { eventId, stageId } = round;
    const failed: typeof round.matches = [];
    try {
      // Completed since it was put on record: its results are final now, and Reopen is the way back. Read fresh, not from this request's first look.
      if (await refuseScoreWriteIfCompleted(eventId, "correct a card", prisma)) {
        leftAsTheyWere.add(round.tournament);
        await takeOffRecord(round);
        continue;
      }
      // In a lapsed club's archive: read-only. It stays on record, and a save after the club renews finishes it.
      if (await archiveRefusalFor(eventId)) {
        leftAsTheyWere.add(round.tournament);
        continue;
      }
      let moved = round.resumed;
      for (const m of round.matches) {
        try {
          if (!(await workAgainOnTheNewCard({ eventId, stageId, ...m }))) continue;
          moved = true;
          await logAudit(eventId, "score", "The course card was corrected; result worked again from the cards", { matchId: m.matchId });
        } catch (e) {
          couldNot(`${round.words}: ${round.names.get(m.matchId) ?? "a match"}`, e);
          failed.push(m);
        }
      }
      if (moved) {
        boardChanged(eventId);
        await takeBackAwardsIfChanged(eventId, stageId, round.stood, SCORE_CORRECTED);
        await drawAgainIfClosed(eventId, stageId);
      }
      if (failed.length === 0) await takeOffRecord(round);
      // The prizes are settled for what moved. They may be given again before the rest is worked, so they are read afresh then.
      else await keepOnRecord(courseId, { ...round, stood: null, matches: failed });
    } catch (e) {
      couldNot(`${round.words}: its prizes and draw`, e);
    }
  }
  return {
    ok: true,
    ...(notFinished.length > 0 ? { notFinished } : {}),
    ...(leftAsTheyWere.size > 0 ? { leftAsTheyWere: [...leftAsTheyWere] } : {}),
  };
}

/** The place after a course's last set of tees. The first set is what a player with no tees chosen is given, so a set added never ties with it. */
async function nextTeePosition(courseId: string): Promise<number> {
  const max = await prisma.tee.aggregate({ where: { courseId }, _max: { position: true } });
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
/** A course as a screen sends it: an edit may leave out the rows nobody typed in (rule 1); a new course sends all three. */
export type ClubCourseEdit = Omit<ClubCourseInput, "pars" | "yards" | "strokeIndex"> &
  Partial<Pick<ClubCourseInput, "pars" | "yards" | "strokeIndex">> & { saw?: Record<string, unknown> };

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
      const finished = await writeScoringCard(existing, organizationId, edit, false);
      await refresh();
      // The card moved after this read: nothing is taken off record (rule 4 writes nothing), the save that moved it worked what was
      // owed, and if that save stopped part way, the record stays and its own answer names it. This press, which wrote nothing, is Saved.
      return { ...(finished.ok ? finished : { ok: true }), courseId: input.id, ...(keptSaid ? { said: keptSaid } : {}) };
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
     * `deleteClubCourse` already states the rule — "correcting a member's
     * index today must not rewrite a tournament played last season. A venue
     * is a live record; the card a round was scored against is history" —
     * and snapshots the card onto the events that would lose it. Deleting
     * did that silently because there is only one sane answer. Editing has
     * two, so it asks.
     *
     * ONLY THE SCORING HALF COUNTS. A rename, a city, or a yardage cannot
     * change a result — `cardRefusal` says yardage is never scored off — so
     * those save without a question, as they always did.
     */
    const scoringChanged =
      (edit.pars !== undefined && existing.pars !== edit.pars) || (edit.strokeIndex !== undefined && existing.strokeIndex !== edit.strokeIndex);
    const mode: PlayedCardChoice = playedChoice(input.played);

    if (scoringChanged) {
      const refusal = await settlePlayedCards(existing, organizationId, mode, data);
      if (refusal) {
        await refresh();
        // "Keep history" found the card moved inside its lock (Golf, "Two more, 23 Dec", section 1): to a press that said what it saw,
        // the same look-again sentence as the card's own write. Nothing was copied and no link was cut.
        return refusal.error === CARD_CHANGED && saidWhatItSaw ? await cardMovedSince(existing) : refusal;
      }
    }

    const worked = await writeScoringCard(existing, organizationId, edit, scoringChanged);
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

/**
 * Remove a course from the library.
 *
 * Rounds and matches played on it keep their results — and now actually do.
 *
 * `Event.courseId` is SET NULL, which preserves the ROWS and used to lose the
 * CARD. An event that picked a stored course has no card of its own, so after
 * the delete `resolveCourse` fell all the way through to `UNKNOWN_COURSE`:
 * pars `[]`, stroke index `[]`. Measured — 18 pars before, 0 after.
 *
 * Everything derived from the card goes with it. To-par is computed against
 * nothing, so a 70 on a par 72 reads "+70" on the public board; handicap
 * allocation has no stroke index to allocate down. The strokes survive and
 * every number made from them is wrong, which is worse than a visible loss.
 *
 * So the card is SNAPSHOT onto the event first, which is what this comment
 * claimed all along and the same rule `Player.handicap` already follows:
 * correcting a member's index today must not rewrite a tournament played last
 * season. A venue is a live record; the card a round was scored against is
 * history.
 *
 * Only events with no card of their own are touched — a deliberate custom
 * card outranks the club's, and overwriting it would be this function
 * deciding it knows better.
 *
 * AND ONLY WHERE SOMETHING WAS SCORED ON IT (19 Dec 2026), whether the tournament names the course or only has it. A tournament's
 * own card is read before its courses, so on one nobody has played the deleted card stood in front of the next course: B's tees
 * against A's par, 26 strokes for 25.
 */
export async function deleteClubCourse(courseId: string): Promise<CourseResult> {
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return { ok: false, error: "Course not found." };

  /**
   * A ROUND played here is refused, because there is nowhere to put its card.
   *
   * The snapshot below saves events, which carry their own card fields. A
   * Stage does not: `courseForRound` falls back to the EVENT's course, so
   * deleting the venue of one round in a rotating league re-scores that round
   * against a different course. Measured on a two-course league — par 5 and
   * stroke index 10 before, par 4 and stroke index 1 after.
   *
   * That is worse than #195's missing card. A missing card is visibly wrong;
   * a DIFFERENT course's card is plausible and silent. Handicap totals survive
   * — `RoundHandicap.frozen` holds them — but the stroke index decides which
   * holes those shots fall on, and skins recompute from that. It moves money.
   *
   * Refused only where the round HAS BEEN PLAYED. A round with no cards has no
   * history to protect and loses its venue harmlessly, so ordinary tidying up
   * still works; this guards what has happened, not what is scheduled.
   */
  const playedHere = await prisma.stage.findMany({
    where: { courseId, event: { organizationId } },
    select: { id: true, eventId: true, description: true, type: true, event: { select: { name: true } } },
  });
  if (playedHere.length > 0) {
    const withCards = await prisma.scorecard.findMany({
      where: { stageId: { in: playedHere.map((s) => s.id) } },
      select: { stageId: true },
      distinct: ["stageId"],
    });
    const played = new Set(withCards.map((c) => c.stageId));
    // A round of matches keeps its results on the match and its side cards, not on a medal card.
    for (const s of playedHere) if (!played.has(s.id) && (await enteredCardCount(s.eventId, s.id)) > 0) played.add(s.id);
    const blocked = playedHere.filter((s) => played.has(s.id));
    if (blocked.length > 0) {
      const first = blocked[0];
      const round = roundKicker(first.description, first.type);
      return {
        ok: false,
        error:
          blocked.length === 1
            ? `${round} of ${first.event.name} was played here, and its scores are worked out from this card. Point that round at another course first.`
            : `${blocked.length} rounds were played here, and their scores are worked out from this card. Point them at another course first.`,
      };
    }
  }

  // Nor a match played here under a course of its own: it would be read off its round's card instead.
  const ofMatch = (await playedOnCourse(courseId, organizationId)).find((e) => e.routes.includes("match"));
  if (ofMatch) {
    return { ok: false, error: `A match in ${ofMatch.name} was played here, and its result is worked out from this card. Change where that match was played first.` };
  }

  // One transaction: an event that kept the reference but lost the snapshot,
  // or a snapshot written against a course that then failed to delete, are
  // both worse than either outcome alone.
  const card = { customPars: course.pars, customYards: course.yards, customStrokeIndex: course.strokeIndex };
  const busy = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx) => {
          /**
           * EVERY TOURNAMENT READ OFF THIS CARD: the one that names the course, and the one that names none and has only this.
           * ONLY WITH A SCORE ON IT: a round at another course that has a card is scored on that one, so its scores are not counted.
           * Where that course has none the round is read off this card, so they are (`courseForRound`). Never where players
           * choose: each match says where it was played, and a card here would stop the question being asked.
           */
          const readHere = await tx.event.findMany({
            where: { OR: [{ courseId }, { courseId: null, courses: { some: { courseId }, every: { courseId } } }] },
            select: {
              id: true,
              courseMode: true,
              customPars: true,
              customStrokeIndex: true,
              stages: { where: { courseId: { not: null } }, select: { id: true, course: { select: { pars: true, strokeIndex: true } } } },
            },
            orderBy: { id: "asc" },
          });
          for (const e of isWholeCard(course.pars, course.strokeIndex) ? readHere : []) {
            if (courseModeOf(e.courseMode) === "open") continue;
            if (isWholeCard(e.customPars, e.customStrokeIndex)) continue;
            await lockEventFirst(tx, e.id);
            let scored = await enteredCardCount(e.id, undefined, tx);
            for (const s of e.stages) {
              if (!s.course || !isWholeCard(s.course.pars, s.course.strokeIndex)) continue;
              scored -= await enteredCardCount(e.id, s.id, tx);
            }
            if (scored === 0) continue;
            await tx.event.update({ where: { id: e.id }, data: card });
          }
          await tx.course.delete({ where: { id: courseId } });
          return null;
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (busy) return busy;

  await refresh();
  return { ok: true };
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

  if (courseId) {
    const owned = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
    if (!owned) return { ok: false, error: "Course not found." };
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
 */
export async function setEventCourses(courseIds: string[]): Promise<CourseResult> {
  const { organizationId, eventId } = await requireOrganizerOrg();

  const valid = await prisma.course.findMany({
    where: { id: { in: courseIds }, organizationId },
    select: { id: true },
  });
  const keep = new Set(valid.map((c) => c.id));

  const busy = await refusedIfBusy(() => prisma.$transaction(async (tx) => {
    // LOCK ORDER (B140): Event first, like the redraws, before the Match rows below are locked.
    await lockEventFirst(tx, eventId);
    const stays = await keepsItsCourse(eventId, [...keep], tx);
    if (stays) return { ok: false as const, error: stays };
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
  }));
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

  const busy = await refusedIfBusy(() => prisma.$transaction(async (tx) => {
    // Event first, as every writer that goes on to lock its matches does (B140).
    await lockEventFirst(tx, eventId);
    return writeRoundVenue(tx, eventId, stageId, venue);
  }), EVENT_BUSY_REFUSAL);
  if (busy) return busy;
  await refresh();
  return { ok: true };
}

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
    const owned = await prisma.course.findFirst({
      where: { id: courseId, organizationId: event.organizationId },
      select: { id: true },
    });
    if (!owned) return { ok: false, error: "That course isn't in this club's library." };
    const busy = await addMatchVenue(session.eventId, courseId);
    if (busy) return busy;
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
  return putMatchAt(session, match, { courseId, nine: cleanNine(nine), teeId: matchTee });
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
 * A set of tees as a screen sends it: an edit may leave out the rating, the slope and the par nobody typed in (rule 1; the second
 * read of 23 Dec, B and C1), each filled from what is held; a new set sends all three.
 */
export type TeeEdit = Omit<TeeInput, "courseRating" | "slopeRating" | "par"> &
  Partial<Pick<TeeInput, "courseRating" | "slopeRating" | "par">> & { saw?: Record<string, unknown> };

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
  const existing = held ?? (teeId ? await prisma.tee.findFirst({ where: { id: teeId, courseId } }) : null);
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
        where: { id: teeId, courseId, ...(figures ? { courseRating: existing.courseRating, slopeRating: existing.slopeRating } : {}) },
        data: edit,
      });
      if (wrote.count === 0) {
        const now = await prisma.tee.findFirst({ where: { id: teeId, courseId } });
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
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const tee = await prisma.tee.findFirst({
    where: { id: teeId, course: { organizationId } },
  });
  if (!tee) return { ok: false, error: "Tees not found." };
  // Players keep their entry; the foreign key nulls their teeId rather than
  // deleting anyone who played off these tees.
  await prisma.tee.delete({ where: { id: teeId } });
  await refresh();
  return { ok: true };
}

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
 */
export async function setEventDefaultTee(teeId: string | null): Promise<CourseResult> {
  const { eventId } = await requireOrganizerOrg();
  if (teeId) {
    // Scoped to THIS tournament's course. An unscoped read would let another
    // club's tee become the set a field is scored off — the same widening
    // that once let a player's teeId resolve to a foreign rating.
    const tee = await prisma.tee.findFirst({
      where: { id: teeId, course: playedOnBy(eventId) },
    });
    if (!tee) return { ok: false, error: "Those tees aren't on this tournament's course." };
  }
  // The tournament's tees reach every round (J12, PR 7b): refused while a scored round of cards would be reached (option C, 8 Nov).
  const was = await prisma.event.findUnique({ where: { id: eventId }, select: { defaultTeeId: true, defaultTeeKept: true } });
  // "None chosen", said of tees the app kept and nobody chose, is what is stored already. The set stays in use.
  if (!teeId && was?.defaultTeeKept) return { ok: true };
  const refused = (was?.defaultTeeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusal(eventId, { kind: "field-tees" }) : null;
  if (refused) return { ok: false, error: refused };
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: teeId, defaultTeeKept: false } });
  await refresh();
  return { ok: true };
}

/**
 * Put a FLIGHT on a set of tees.
 *
 * The whole reason the flight level exists: a club championship is three
 * divisions off three sets, and expressing that per player is 120 decisions
 * nobody will make correctly. Here it is three.
 *
 * Null means the flight claims nothing and its players fall through to the
 * round's tees — which is how every flight behaved before this existed.
 */
export async function setFlightTee(groupId: string, teeId: string | null): Promise<CourseResult> {
  const { eventId } = await requireOrganizerOrg();
  // A flight, not a match carrier — a carrier has no players to play off any
  // tees it claimed. See Group.stageId.
  const flight = await prisma.group.findFirst({ where: { id: groupId, eventId, isCarrier: false }, select: { id: true, name: true, teeId: true } });
  if (!flight) return { ok: false, error: "Flight not found." };
  if (teeId) {
    // Scoped to this tournament's course, so another club's set can never
    // become the one a division is scored off.
    const tee = await prisma.tee.findFirst({
      where: { id: teeId, course: playedOnBy(eventId) },
    });
    if (!tee) return { ok: false, error: "Those tees aren't on this tournament's course." };
  }
  // A flight's tees reach its players in every round (J12, PR 7b): refused while a scored round of cards would be reached (option C, 8 Nov).
  const refused = (flight.teeId ?? null) !== (teeId ?? null) ? await acrossRoundsRefusal(eventId, { kind: "field-tees" }) : null;
  if (refused) return { ok: false, error: refused };
  await prisma.group.update({ where: { id: groupId }, data: { teeId } });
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
export async function setPlayerTee(playerId: string, teeId: string | null): Promise<CourseResult> {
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
  await prisma.player.update({ where: { id: playerId }, data: { teeId } });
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
export async function verifyCourseCard(courseId: string): Promise<CourseResult> {
  const gate = await requireCourseKeeper("add");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId }, select: { id: true } });
  if (!course) return { ok: false, error: "Course not found." };

  const session = await getSession();
  // The one writer of "checked" — shared with the setup questionnaire's card step.
  await markCourseCardChecked(course.id, organizationId, session?.name ?? "");
  await refresh();
  return { ok: true };
}

/** Withdraw a confirmation — the card turned out to be wrong after all. */
export async function unverifyCourseCard(courseId: string): Promise<CourseResult> {
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return { ok: false, error: "Course not found." };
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
}

/** The club's pars and stroke indexes as Check source compared them: what a press of Take the directory's card says it saw. */
export interface ComparedCard {
  pars: number[];
  strokeIndex: number[];
}

/**
 * The card a press of Take the directory's card says it saw, if it is the shape the screen sends (a `"use server"` export is a
 * public endpoint, and its types are erased): `saw` as `sawOf` takes it, then both halves lists of at most eighteen whole numbers
 * from 0 to 18. Anything else is a press that said nothing of what it saw: null.
 */
function comparedCardOf(press: unknown): ComparedCard | null {
  const seen = sawOf(press);
  if (!seen) return null;
  const half = (v: unknown): number[] | null =>
    Array.isArray(v) && v.length <= 18 && v.every((x) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 18) ? (v as number[]) : null;
  const pars = half(seen.pars);
  const strokeIndex = half(seen.strokeIndex);
  return pars && strokeIndex ? { pars, strokeIndex } : null;
}

/**
 * Take the directory's card refused over a card Check source never compared (Golf, "Two more, 23 Dec", 1), whichever step found it:
 * the door's compare, the keep-history check (428) or the card's guarded write (486). The screen is told to read again, and the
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

  return {
    ok: true,
    confirmed,
    differences: cardDifferences(compared, { pars: fresh.card.pars, strokeIndex: fresh.card.strokeIndex }),
    compared,
  };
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
 * IT SAYS WHAT IT SAW (D19-UNTOUCHED-BOX; Golf, "Two more, 23 Dec", 1; the Principal Engineer's design of 23 Dec): `press.saw` is
 * the club's card as Check source compared it (`compared`), never the library row. Both later arguments are required, so a caller
 * written later cannot forget. The press is judged against the door's ONE read of the course (`course`), and that same object is
 * the `old` of `settlePlayedCards` and `writeScoringCard`, whose guards are keyed on it: a card saved before the read is caught by
 * the compare, one saved after it by the guard, and both answer in the Check source sentence. A press that says nothing of what it
 * saw (a page open across a release) is refused with CARD_CHANGED, word for word, before the directory is asked.
 */
export async function applySourceCard(
  courseId: string,
  played: PlayedCardChoice,
  press: { saw: ComparedCard },
): Promise<CourseResult> {
  const gate = await requireCourseKeeper("change");
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { organizationId } = gate;
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId } });
  if (!course) return { ok: false, error: "Course not found." };

  const directoryId = directoryIdFrom(course.sourceUrl);
  if (!directoryId) return { ok: false, error: "This course wasn't imported from the directory." };

  // Types are erased: what the press says it saw is looked at before the directory is asked, so a blind press spends nothing.
  const seen = comparedCardOf(press);
  if (!seen) {
    await refresh();
    return { ok: false, error: CARD_CHANGED };
  }

  const fresh = await fetchLiveDirectoryCourse(directoryId);
  if (!fresh) return { ok: false, error: "The course directory didn't answer. Try again in a moment." };
  if (!fresh.card.usable) return { ok: false, error: fresh.card.reason };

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

  // Sent again after a lost answer, the club already holding exactly what this press would write: Saved, nothing written and no
  // stamp (rule 4). Before the compare, because a resent press saw the card before its own first write. What an earlier save of this
  // card left unfinished is still finished by this one (H13-2), as saveClubCourse's rule 4 does: Saved is never said over work owed.
  if (course.pars === JSON.stringify(fresh.card.pars) && course.strokeIndex === strokeIndex && course.yards === JSON.stringify(fresh.card.yards)) {
    const finished = await writeScoringCard(course, organizationId, {}, false);
    await refresh();
    return { ...(finished.ok ? finished : { ok: true }), courseId, already: true, ...(keptOwnIndex ? { keptOwnIndex } : {}) };
  }

  // Held is not the card Check source compared: refused, nothing written. Whole card and strict, both halves (never `pressAsSeen`,
  // which forgives a half the press does not change): this press writes all eighteen of each.
  if (!sameHoles(seen.pars, course.pars) || !sameHoles(seen.strokeIndex, course.strokeIndex)) return comparedCardMoved(course);

  if (scoringChanged) {
    const refusal = await settlePlayedCards(course, organizationId, playedChoice(played));
    // The keep-history check found the card moved inside its lock (428): the Check source sentence, nothing copied, nothing cut.
    if (refusal?.error === CARD_CHANGED) return comparedCardMoved(course);
    if (refusal) { await refresh(); return refusal; }
  }

  const session = await getSession();
  const data = {
    pars: JSON.stringify(fresh.card.pars),
    strokeIndex,
    yards: JSON.stringify(fresh.card.yards),
    // Accepting the differences hole by hole is checking the card; an index nobody compared is not checked.
    ...(keptOwnIndex ? {} : { verifiedAt: new Date(), verifiedBy: session?.name ?? "" }),
  };
  const worked = await writeScoringCard(course, organizationId, data, scoringChanged);
  // Its guard found another card saved after the door's one read (486): the same sentence, with the card they left.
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

  let courseId = input.courseId ?? "";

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
      // course of this name. The door's own check is the backstop.
      const added = await addCourseToLibrary({
        organizationId: event.organizationId,
        origin: "entered-at-scoring",
        data: {
          name: c.name.trim(),
          city: c.city.trim(),
          address: c.address.trim(),
          ...cardToStoreOrRefuse(c),
          source: "entered-at-scoring",
        },
      });
      if (!added.ok) return { ok: false, error: added.error };
      courseId = added.courseId;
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
  const resolved = await prisma.course.findUnique({
    where: { id: courseId },
    select: { name: true, pars: true, strokeIndex: true },
  });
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
    await prisma.course.update({
      where: { id: courseId },
      data: cardToStoreOrRefuse(c),
    });
  }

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
    // The card is there by now, so its par is the set's (F3): nobody is asked for it, and a par sent is not read.
    const venue = await prisma.course.findUnique({ where: { id: courseId }, select: { pars: true } });
    const par = teeParToStore(teeCard(null, parseHoleArray(venue?.pars ?? "")), 0);
    const problems = teeProblems({ ...input.tee, par });
    if (problems.length) return { ok: false, error: problems[0] };
    const already = await prisma.tee.findFirst({
      where: { courseId, name: { equals: input.tee.name.trim(), mode: "insensitive" } },
    });
    // Reused rather than duplicated when the club already has a set by that
    // name — and either way the match ends up pointing at one.
    playedFrom =
      already?.id ??
      (
        await prisma.tee.create({
          data: {
            courseId,
            name: input.tee.name.trim(),
            courseRating: input.tee.courseRating,
            slopeRating: input.tee.slopeRating,
            par,
            position: await nextTeePosition(courseId),
          },
          select: { id: true },
        })
      ).id;
  }

  // Make it one of this tournament's venues, so the existing per-match course
  // picker and every downstream resolver accept it.
  const busy = await addMatchVenue(session.eventId, courseId);
  if (busy) return busy;

  return putMatchAt(session, match, {
    courseId,
    // Only when this call settled one. Null would CLEAR a set recorded by an
    // earlier correction, and "I only came to fix the course" must not
    // quietly unprice the card. A set of another course goes with it (`teeAfterVenue`).
    teeId: playedFrom ?? teeAfterVenue({ courseId: match.courseId, teeId: match.teeId }, { courseId }),
    nine: cleanNine(input.nine ?? "full"),
  });
}
