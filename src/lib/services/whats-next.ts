import "server-only";
import { cache } from "react";
import { prisma } from "../db";
import type { Session } from "../auth";
import { accessibleEvents } from "./access";
import { organizationAccessFor } from "./org-access";
import { clubOfEvent } from "./event-club";
import { loadEventState } from "./tournament";
import { todayForEvent, zoneOfEvent } from "./club-clock";
import { clubToday } from "../domain/club-clock";
import { formattingForEvent } from "./organization";
import { awaitingApproval, parseDeadlineIso } from "../registration";
import { lineDue, resultsReadyShare, tournamentJob, whatsNext, type NextLine, type NextLineInput, type TournamentJob, type TournamentJobFacts } from "../domain/needs-you-now";
import { playingRoundDays, shortDate } from "../domain/round-dates";
import { isFinished } from "../domain/lifecycle-state";
import { leagueOf } from "../domain/league-of";
import { roundOrWeekLabel } from "../domain/round-label";
import { asksTeeSheet, isPlayingRound } from "../stage-types";
import { TEAM_SESSION } from "./cup";
import { playersNeedingFigure, type NeedsStrokesRound } from "./committee-figure";
import { tournamentStatusFor } from "./tournament-status";
import { eventNextFor, eventNextForMany } from "./event-next";
import { copiedCourse, copyCourseNote, type CourseToday } from "../domain/copied-course";
import { copySeasonsFor } from "./copy-season";
import { homeSeasonWords, type CopySeasonAsk } from "../domain/season-entry";

/**
 * THE SECRETARY'S HOME — what's next for every tournament of the open
 * tournament's club, and the tournaments "Copy last event" may start from.
 *
 * ONE LINE PER EVENT, FROM `eventNext` (S3): each event's line is its `eventNext(...).job`, read for the whole club in one batch
 * (`eventNextForMany`), never worked out in this file. The open tournament's own line is in the list too, and the screen leaves
 * it out (`WhatsNext`): its job is its own home's head and status card, and no line links to the page it is drawn on.
 *
 * WHOSE TOURNAMENTS: the ones this person runs (admin or assistant) in the club
 * the open tournament belongs to — `accessibleEvents`, the same list every
 * door asks, narrowed to staff and to one club. Another club's tournaments are
 * never in it, even for somebody who runs both: the home is the club's.
 *
 * A COMPLETED tournament is a line only while it has something left: prizes still to award (its phase is "Results final"),
 * or results lately made final and not yet shared (B32: `resultsReadyShare`, a window, not a stored flag).
 *
 * WHO MAY ACT: `canEdit` — the club's Commissioner or an Admin (or an ownerless
 * club's organizer, `canAdministerOrganization`). Anybody else on the console
 * sees the same lines with no buttons, and is offered no copy: a Guest who runs
 * one tournament reads what the club is waiting on and is not handed its doors.
 */

export interface SecretaryHome {
  /** One line per event (the screen draws the other events'); a waiting event's line is quiet, with no button. */
  jobs: NextLine[];
  /** Whether this person may press the jobs' buttons and copy a tournament. */
  mayAct: boolean;
  /**
   * Tournaments a copy may start from, newest first — the first is "last event".
   * `isCup` when it is a team cup, whose two flights ARE its teams: the copy
   * panel then names no flights (a cup's dashboard never does). `courseNote`: what the copy plays when the source's own card was kept
   * (`copyCourseNote`): an older card the course has since replaced, or a course no longer in the club's courses; "" otherwise.
   */
  copyable: { id: string; name: string; startOn: string; isCup: boolean; courseNote: string; season?: CopySeasonAsk }[];
  /** What the open tournament counts for, or that it counts for no season while one could take it; "" otherwise. */
  season: string;
  /** Today at the club, `yyyy-mm-dd` — the earliest day a copy may be given. */
  today: string;
  /** The club this home is: a new tournament made from it is filed here, and nowhere else. */
  organizationId: string;
  /**
   * NOTHING IS ON: every tournament this person runs at the club is completed (or archived), so the next thing they do here is make
   * one. The home then draws the create itself instead of a way to it.
   */
  nothingOn: boolean;
}

export async function secretaryHomeFor(session: Session): Promise<SecretaryHome> {
  const today = await todayForEvent(session.eventId);
  // The draw's one reading of the tournament and its club (`event-club.ts`), so nothing below asks for either again.
  const open = await clubOfEvent(session.eventId);
  if (!open) return { jobs: [], mayAct: false, copyable: [], season: "", today, organizationId: "", nothingOn: false };

  const [reach, club] = await Promise.all([accessibleEvents(session.email), organizationAccessFor(session.email, open.organizationId, session.role)]);
  const staffOf = new Map(reach.filter((r) => r.role === "admin" || r.role === "assistant").map((r) => [r.eventId, r.role]));
  const mayAct = !!club?.canEdit;

  /**
   * The club's TOURNAMENTS — never a casual round (`shape: "match"`, or the
   * expiry only a casual round carries; the same two tests `clubEventsFor`
   * makes) — that this person runs.
   */
  const events = await prisma.event.findMany({
    where: {
      id: { in: [...staffOf.keys()] },
      organizationId: open.organizationId,
      shape: { not: "match" },
      expiresAt: null,
    },
    select: {
      id: true,
      name: true,
      status: true,
      regDeadline: true,
      startOn: true,
      endOn: true,
      archivedAt: true,
      completedAt: true,
      createdAt: true,
      course: true,
      courseId: true,
      fromCourseId: true,
      customPars: true,
      customStrokeIndex: true,
      organizationId: true,
      seriesId: true,
      shape: true,
      stages: { orderBy: { position: "asc" }, select: { id: true, type: true, closedAt: true, playedOn: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  // P-COPY-CARD: the courses a copyable tournament's kept card came from, as the club has them today (read only when one was kept).
  const keptFrom = mayAct ? [...new Set(events.filter((e) => e.fromCourseId).map((e) => e.fromCourseId))] : [];
  const coursesToday = new Map<string, CourseToday>();
  if (keptFrom.length > 0) {
    const rows = await prisma.course.findMany({ where: { id: { in: keptFrom }, organizationId: open.organizationId }, select: { id: true, name: true, pars: true, strokeIndex: true } });
    for (const c of rows) coursesToday.set(c.id, c);
  }
  // What "Counts for <Season>?" is asked with, for each one and for the open tournament's own line.
  const seasons = mayAct ? await copySeasonsFor(events.map((e) => ({ ...e, organization: open.organization }))) : new Map<string, CopySeasonAsk>();
  const season = homeSeasonWords(seasons.get(session.eventId), events.find((e) => e.id === session.eventId)?.startOn ?? "");
  const copyable = mayAct
    ? events
        .filter((e) => staffOf.get(e.id) === "admin" && !e.archivedAt)
        // Newest first by the day it was played, then by when it was made — the
        // tournament a club repeats is nearly always the last one it ran.
        .sort((a, b) => (b.startOn || "").localeCompare(a.startOn || "") || b.createdAt.getTime() - a.createdAt.getTime())
        .map((e) => ({
          id: e.id,
          name: e.name,
          startOn: e.startOn,
          isCup: e.stages.some((s) => s.type === TEAM_SESSION),
          courseNote: copyCourseNote(e.name, copiedCourse(e, coursesToday.get(e.fromCourseId) ?? null)),
          season: seasons.get(e.id),
        }))
    : [];

  // Everything nobody has archived. The open event is in the list (one line per event) and the screen leaves it out.
  const live = events.filter((e) => !e.archivedAt);
  const running = live.filter((e) => !isFinished(e.status));
  const finished = live.filter((e) => isFinished(e.status));
  const here = { organizationId: open.organizationId, nothingOn: running.length === 0 };

  // B32: a tournament completed lately is offered, once, to share its results (the window is `resultsReadyShare`'s).
  const zone = finished.length > 0 ? await zoneOfEvent(session.eventId) : "UTC";
  const completedOn = new Map(finished.filter((e) => e.completedAt).map((e) => [e.id, clubToday(zone, e.completedAt!)]));
  const share = new Map<string, { text: string; href: string }>();
  for (const [id, on] of completedOn) {
    const s = resultsReadyShare(on, today);
    if (s) share.set(id, s);
  }
  // A completed one with a placing prize nobody has been awarded is "Results final", with the prizes to award as its job.
  const owing =
    finished.length > 0
      ? await prisma.prize.groupBy({ by: ["eventId"], where: { eventId: { in: finished.map((e) => e.id) }, countsForOnePrize: true, winnerId: null } })
      : [];
  const owes = new Set(owing.map((r) => r.eventId));

  const listed = [...running, ...finished.filter((e) => share.has(e.id) || owes.has(e.id))];
  if (listed.length === 0) return { jobs: [], mayAct, copyable, season, today, ...here };

  // The open event is the one the head and the card have already asked (`eventNextFor`, request-cached), so it is not read twice.
  const batch = await eventNextForMany(listed.filter((e) => e.id !== session.eventId).map((e) => e.id), today, share);
  const nexts = new Map(batch);
  if (listed.some((e) => e.id === session.eventId)) {
    const opened = await eventNextFor(session.eventId, today);
    if (opened) nexts.set(session.eventId, opened);
  }

  const lines: NextLineInput[] = [];
  for (const e of listed) {
    const next = nexts.get(e.id);
    if (!next) continue;
    // The next round to be played (its day, as `eventNext` is told it), for what is due on it: a tee sheet, a quiet wait.
    const days = playingRoundDays(e.stages.filter((s) => isPlayingRound(s.type)), e.startOn);
    const nextRoundDay =
      e.stages
        .filter((s) => s.closedAt == null)
        .map((s) => days.get(s.id) ?? "")
        .filter((d) => d !== "")
        .sort()[0] ?? "";
    lines.push({
      eventId: e.id,
      name: e.name.trim() || "Untitled tournament",
      next,
      due: lineDue(next, { today, startOn: e.startOn, entriesClose: parseDeadlineIso(e.regDeadline), nextRoundDay, completedOn: completedOn.get(e.id) ?? "" }),
    });
  }
  return { jobs: whatsNext({ events: lines }), mayAct, copyable, season, today, ...here };
}

type EventState = NonNullable<Awaited<ReturnType<typeof loadEventState>>>;

/** The job's round: the first of `playersNeedingFigure`'s rounds (play order), and how many need strokes in it. */
function strokesJobFactsOf(rounds: readonly NeedsStrokesRound[], dayOf: ReadonlyMap<string, string>): TournamentJobFacts["strokes"] {
  const first = rounds.find((r) => r.players.length > 0);
  return first ? { roundId: first.stageId, round: first.label, day: dayOf.get(first.stageId) ?? "", count: first.players.length } : null;
}

/** And the first round where somebody was frozen at the scratch figure with nothing given (a correction). */
function scratchJobFactsOf(rounds: readonly NeedsStrokesRound[]): TournamentJobFacts["scratch"] {
  const first = rounds.find((r) => r.scratch.length > 0);
  return first ? { roundId: first.stageId, round: first.label, count: first.scratch.length } : null;
}

/**
 * THE ROUND FACTS OF A TOURNAMENT'S JOBS — one builder for the open tournament's one button (`openTournamentJob`): the round the tee
 * sheet opens on, the board's round and its `boardProgress`, and the disputes `needsYouNow` counts.
 */
function roundJobFactsOf(state: EventState, dayOf: ReadonlyMap<string, string>): Pick<TournamentJobFacts, "nextSheet" | "board" | "disputed"> {
  const next = state.nextUnplayedRound;
  const b = state.boardStage;
  return {
    nextSheet:
      next && state.confirmed.length > 0
        ? { roundId: next.id, round: roundOrWeekLabel(state.stages, next.id, leagueOf(state.event)) || "The next round", day: asksTeeSheet(next) ? (dayOf.get(next.id) ?? "") : next.playedOn, published: next.teeSheetPublished }
        : null,
    board: b
      ? {
          roundId: b.id,
          round: roundOrWeekLabel(state.stages, b.id, leagueOf(state.event)) || "The round",
          day: dayOf.get(b.id) ?? "",
          closed: b.closedAt != null,
          unit: state.boardProgress.unit,
          started: state.boardProgress.started,
          certified: state.boardProgress.certified,
          total: state.boardProgress.total,
        }
      : null,
    disputed: state.reviewing.disputed,
  };
}

/**
 * @deprecated S3: the open tournament's one button is `eventNextFor(...).job` now (`services/event-next.ts`); the dashboard no longer
 * asks this. Kept, with `tournamentJob`, for the legacy readers `next-has-one-owner.test.ts` lists, until S6 deletes both.
 *
 * THE OPEN TOURNAMENT'S ONE BUTTON (the panel's ruling on the stepper, 9 Nov): `tournamentJob` of the
 * same facts the home reads, from the status the layout and the dashboard already asked
 * (`tournamentStatusFor`, request-cached on the club's day). Null for a casual round, which has neither.
 */
export const openTournamentJob = cache(async (eventId: string, today: string): Promise<TournamentJob | null> => {
  const [event, told, state, formatting, strokes] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { name: true, regDeadline: true, startOn: true, endOn: true } }),
    tournamentStatusFor(eventId, today),
    loadEventState(eventId),
    formattingForEvent(eventId),
    playersNeedingFigure(eventId),
  ]);
  if (!event || !told || !state) return null;
  const entrants = await prisma.player.findMany({ where: { eventId }, select: { eventId: true, status: true } });
  const dayOf = playingRoundDays(state.stages.filter((s) => isPlayingRound(s.type)), event.startOn);
  const facts: TournamentJobFacts = {
    eventId,
    name: event.name,
    awaitingApproval: awaitingApproval(entrants).length,
    entriesClose: parseDeadlineIso(event.regDeadline),
    nextSheet: null,
    board: null,
    status: told.status,
    startOn: event.startOn,
    endOn: event.endOn,
    strokes: strokesJobFactsOf(strokes, dayOf),
    scratch: scratchJobFactsOf(strokes),
    ...(state.confirmed.length > 0 && state.stages.some((s) => isPlayingRound(s.type) && s.closedAt == null) ? roundJobFactsOf(state, dayOf) : {}),
  };
  return tournamentJob(facts, today, (iso) => shortDate(iso, formatting.locale));
});
