import "server-only";
import { cache } from "react";
import { prisma } from "../db";
import { awaitingApproval, entriesOpen, parseDeadlineIso } from "../registration";
import { eventNext, type EventNext, type EventNextFacts } from "../domain/event-next";
import { playingRoundDays, shortDate } from "../domain/round-dates";
import { leagueOf } from "../domain/league-of";
import { roundOrWeekLabel } from "../domain/round-label";
import { tournamentStatus } from "../domain/tournament-status";
import { courseGoneForMany } from "./course-gone";
import { asksTeeSheet, isPlayingRound } from "../stage-types";
import { formattingForEvent } from "./organization";
import { needsStrokesFor, type NeedsStrokesRound } from "./committee-figure";
import { winnerToConfirmAgain } from "./confirm-again";
import { CONTEST_CONFIRM_AGAIN, PRIZE_CONFIRM_AGAIN } from "../domain/confirm-again";
import { entriesClosedFact } from "./registration";
import { loadEventState } from "./tournament";
import { tournamentFactsForMany } from "./tournament-facts";
import { fieldLimitFor } from "./waitlist";

/**
 * THE EVENT'S "NEXT", READ FROM REAL ROWS (navigation slice S1). `eventNext` (`domain/event-next.ts`) is the one
 * rule; this reads the facts it asks for and hands them over. Nothing on a screen calls it yet: S2 and S3 wire
 * the track, What's next, the status card and the Now press to it.
 *
 * COST (stated, as the brief asks): one `tournamentFactsForMany` batch for the status (the same read What's
 * next makes), one `needsStrokesFor` batch, one event read with its stages and organization, one player
 * read, one read of which events ever had a prize taken back, and the ONE NEW QUERY, a single `prisma.prize.groupBy` for every event at once: the placing prizes
 * offered and how many have a winner. `loadEventState` is read only for an event with a field and a round
 * still open, exactly as What's next reads it.
 *
 * TIME IS TOLD: `today` is the club's day (`todayForEvent`, `clubToday(zone)`); this file has no clock.
 */

/** One event. Request-cached on the club's day, like `tournamentStatusFor`. Null for a casual round or a missing event. */
export const eventNextFor = cache(async (eventId: string, today: string): Promise<EventNext | null> => {
  return (await eventNextForMany([eventId], today)).get(eventId) ?? null;
});

/** Several events, batched. An event with no event home (a casual round, a missing id) is absent. `today` is told, never read. */
export async function eventNextForMany(
  eventIds: readonly string[],
  today: string,
  /** A completed event’s share window (`resultsReadyShare`), by event id: the complete phase’s one quiet job (B32). Absent is none. */
  share: ReadonlyMap<string, { text: string; href: string }> = new Map(),
): Promise<Map<string, EventNext>> {
  const out = new Map<string, EventNext>();
  if (eventIds.length === 0) return out;

  const [events, factsOf, strokes, prizeRows, players, taken] = await Promise.all([
    prisma.event.findMany({
      where: { id: { in: [...eventIds] } },
      include: {
        organization: { select: { timeZone: true } },
        // In play order: the first playing round is the one the event's own day is lent to (`playingRoundDays`).
        stages: { orderBy: { position: "asc" }, select: { id: true, type: true, playedOn: true, closedAt: true } },
      },
    }),
    tournamentFactsForMany(eventIds, today),
    needsStrokesFor(eventIds),
    // The one new query: placing prizes offered, and those with a winner (`_count.winnerId` counts non-null).
    prisma.prize.groupBy({
      by: ["eventId", "countsForOnePrize"],
      where: { eventId: { in: [...eventIds] } },
      _count: { _all: true, winnerId: true },
    }),
    prisma.player.findMany({ where: { eventId: { in: [...eventIds] } }, select: { eventId: true, status: true } }),
    // Whose prize or contest a ruling ever took back: only those are asked whether one still waits (G3).
    prisma.auditLog.findMany({
      where: { eventId: { in: [...eventIds] }, action: { in: [PRIZE_CONFIRM_AGAIN, CONTEST_CONFIRM_AGAIN] } },
      distinct: ["eventId"],
      select: { eventId: true },
    }),
  ]);
  const everTaken = new Set(taken.map((t) => t.eventId));
  // P-COPY-CARD: the course last played at, no longer the club's, while nothing has taken its place (no query when none remembers one).
  const courseGone = await courseGoneForMany(events);

  const prizesOf = new Map<string, { offered: boolean; placing: number; placingAwarded: number }>();
  for (const r of prizeRows) {
    const p = prizesOf.get(r.eventId) ?? { offered: false, placing: 0, placingAwarded: 0 };
    p.offered = true;
    if (r.countsForOnePrize) {
      p.placing += r._count._all;
      p.placingAwarded += r._count.winnerId;
    }
    prizesOf.set(r.eventId, p);
  }
  const waiting = new Map<string, number>();
  const confirmed = new Map<string, number>();
  for (const p of awaitingApproval(players)) waiting.set(p.eventId, (waiting.get(p.eventId) ?? 0) + 1);
  for (const p of players) if (p.status === "confirmed") confirmed.set(p.eventId, (confirmed.get(p.eventId) ?? 0) + 1);

  for (const e of events) {
    const tf = factsOf.get(e.id);
    if (!tf) continue;
    const status = tournamentStatus(tf);
    const formatting = await formattingForEvent(e.id);
    const field = confirmed.get(e.id) ?? 0;

    // The sign-up, as `entriesOpen` (the one answer) says it. A link never published is "not-opened".
    const entriesJudged = entriesOpen({
      registrationOpen: e.registrationOpen,
      eventStatus: e.status,
      deadline: e.regDeadline,
      opens: e.regOpens,
      capacity: await fieldLimitFor(e),
      confirmedCount: field,
      override: e.registrationOverride,
      // The club’s day, TOLD: noon of `today`, which is what `clubDay` hands the day helpers.
      now: new Date(`${today}T12:00:00`),
    });
    const closesOn = parseDeadlineIso(e.regDeadline);
    const entries: EventNextFacts["entries"] = !e.registrationOpen
      ? { state: "not-opened", closesOn }
      : entriesJudged.open
        ? { state: "open", closesOn }
        : { state: "closed", closesOn };

    // Each round's day: its own, else the event's first day for the first round. Every day below is read from here.
    const dayOf = playingRoundDays(e.stages.filter((s) => isPlayingRound(s.type)), e.startOn);
    const strokeRounds: readonly NeedsStrokesRound[] = strokes.get(e.id) ?? [];
    // A round goes by the event's own word here as in the machine's facts: Round 1, a league's Week 1, a cup's Session 1.
    const nameOf = (stageId: string) => roundOrWeekLabel(e.stages, stageId, leagueOf(e));
    const firstNeeding = strokeRounds.find((r) => r.players.length > 0);
    const firstScratch = strokeRounds.find((r) => r.scratch.length > 0);
    const facts: EventNextFacts = {
      eventId: e.id,
      name: e.name,
      awaitingApproval: waiting.get(e.id) ?? 0,
      entriesClose: closesOn,
      nextSheet: null,
      board: null,
      startOn: e.startOn,
      endOn: e.endOn,
      strokes: firstNeeding ? { roundId: firstNeeding.stageId, round: nameOf(firstNeeding.stageId) || firstNeeding.label, day: dayOf.get(firstNeeding.stageId) ?? "", count: firstNeeding.players.length } : null,
      scratch: firstScratch ? { roundId: firstScratch.stageId, round: nameOf(firstScratch.stageId) || firstScratch.label, count: firstScratch.scratch.length } : null,
      guestMorning: await guestMorningOf(e, today),
      confirmed: field,
      entries,
      rounds: tf.rounds.map((r) => ({ id: r.id, day: dayOf.get(r.id) ?? "", teeSheetSaved: r.teeSheetSaved, teeSheetPublished: r.teeSheetPublished })),
      finish: prizesOf.get(e.id) ?? { offered: false, placing: 0, placingAwarded: 0 },
      // GP-2 (the tees asked, never defaulted) is the machine's own: Event details HOLDS while publishing waits for them
      // (`teesOwedFact`, RD-39), and this reads every step's hold. Nothing is asked a second time here.
      teesChosen: null,
      groups: tf.groups,
      unplacedInFlights: tf.unplacedInFlights,
      share: share.get(e.id) ?? null,
      courseGone: courseGone.get(e.id) ?? null,
      winnerAgain: everTaken.has(e.id) && (status.step === "live" || status.step === "play-over") ? await winnerToConfirmAgain(e.id, status.step === "play-over") : null,
    };

    // A sheet to publish or a card to chase only with a field and a round still open (as What's next reads it).
    if (field > 0 && e.stages.some((s) => isPlayingRound(s.type) && s.closedAt == null)) {
      const state = await loadEventState(e.id);
      if (state) {
        const next = state.nextUnplayedRound;
        const b = state.boardStage;
        // The event's day is lent to the sheet only where a tee sheet is the round's question: a knockout nobody dated is not asked for one.
        facts.nextSheet = next
          ? { roundId: next.id, round: nameOf(next.id) || "The next round", day: asksTeeSheet(next) ? (dayOf.get(next.id) ?? "") : next.playedOn, published: next.teeSheetPublished, saved: next.teeSheet.trim() !== "" }
          : null;
        facts.board = b
          ? {
              roundId: b.id,
              round: nameOf(b.id) || "The round",
              day: dayOf.get(b.id) ?? "",
              closed: b.closedAt != null,
              unit: state.boardProgress.unit,
              started: state.boardProgress.started,
              certified: state.boardProgress.certified,
              total: state.boardProgress.total,
            }
          : null;
        facts.disputed = state.reviewing.disputed;
        // The board's round IS the league's (`currentRoundIndex`): this hands it on, with each drawn round robin's matches.
        const weeks = tf.rounds.filter((r) => r.type === "Round Robin" && r.matches > 0).map((r) => ({ id: r.id, matches: r.matches, over: r.matchesOver }));
        facts.league = b && weeks.some((w) => w.id === b.id) ? { on: b.id, rounds: weeks } : null;
      }
    }

    const built = eventNext({ status, facts, today, day: (iso) => shortDate(iso, formatting.locale) });
    if (built) out.set(e.id, built);
  }
  return out;
}

/** The morning reminder's fact, as What's next judges it: guests may enter, entries are shut, and today is a day of play. */
async function guestMorningOf(
  e: { id: string; startOn: string; endOn: string; guestEntryOpen: boolean; stages: { playedOn: string | null }[] },
  today: string,
): Promise<{ closedDay: string } | null> {
  if (!e.guestEntryOpen) return null;
  const first = e.startOn;
  const last = e.endOn || e.startOn;
  const dayOfPlay = (!!first && first <= today && today <= last) || e.stages.some((st) => st.playedOn === today);
  if (!dayOfPlay) return null;
  const fact = await entriesClosedFact(e.id);
  return fact.closed ? { closedDay: fact.day } : null;
}
