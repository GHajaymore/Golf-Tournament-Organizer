import "server-only";
import { cache } from "react";
import type { Event, Prisma } from "@prisma/client";
import { prisma } from "../db";

/** The client a lock is read on: the shared one, or a transaction's own (B124). */
export type LockDb = Prisma.TransactionClient;
import { roundKicker, roundOrWeekLabel } from "../domain/round-label";
import { cardsNotFinal, cutFeederOf, cutHasBeenMade, cutIsRecorded, cutRoundAfter, cutsToMakeAgain } from "../domain/cut-ready";
import { cardsAtTheClose } from "../domain/cards-at-the-close";
import { cardsReturned } from "../domain/cards-returned";
import { sideCardState } from "../domain/side-card";
import { holesPlayed } from "../domain/handicap";
import { hasLeftTheField } from "../domain/left-the-field";
import { byNameShown } from "../domain/by-name-shown";
import { sidesOfRound } from "../round-allowance";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "../domain/attendance";
import { allowsAutoConfirm } from "../tournament-settings";
import { roundIsScheduled, type SetupFacts } from "../domain/setup-flow";
import { roundShapeMismatch } from "../domain/round-shape";
import { isMoneyMode } from "../domain/money-mode";
import { isUnnamed } from "../domain/tournament-name";
import { isStablefordRound } from "../domain/week-basis";
import { chosenEventTee } from "../domain/venue";
import { storedMatchIsOver } from "../domain/match";
import { matchIsDone } from "../domain/absent-pair";
import { playsOffForThird } from "../domain/third-place";
import { contestTitle } from "../domain/contest-board";
import { contestsToConfirmAgain } from "./confirm-again";
import { isPotEntryMode, potMembership } from "../domain/pot-entry";
import { bracketDraws } from "../domain/my-tie";
import { roundDueDay } from "../domain/knockout-play-by";
import { isFinished, isLaunched } from "../domain/lifecycle-state";
import { suspendedSince } from "../domain/play-status";
import { roundsWithResultsFrom } from "../domain/rounds-with-results";
import { stepOf, type TournamentStep } from "../domain/tournament-step";
import {
  drawFacts,
  matchesNotFinished,
  openCorrectionOf,
  setupFactsOf,
  tournamentStatus,
  type LockFacts,
  type RoundCloseFacts,
  type RoundFacts,
  type SetupSideFacts,
  type TournamentFacts,
  type TournamentStatus,
} from "../domain/tournament-status";
import { isMatch, reviewsScores } from "../tournament-shape";
import { everyRoundCounts, leagueOf } from "../domain/league-of";
import { aNineTheCloseHalves, ninesNobodyGave, ninesNotGiven, ninesTheCloseHalves, type MatchOfTheRound } from "../domain/nines-the-close-halves";
import { matchStartsOf, withMatchStarts } from "./match-start";
import { asksTeeSheet, generatesPairings, isHeadToHead, isIndividualStrokeRound, isKnockoutRound, isPlayingRound } from "../stage-types";
import { needsTeams, TEAM_FORMAT_NAMES } from "../formats";
import { isWholeCard } from "../courses";
import { roundsMissingCards } from "./round-card-lines";
import { unplacedOnSheet } from "./sheet-field";
import { keepsNoSet, teesInPlayFor } from "./handicaps";
import { courseOwedFact, teesOwedFact, unratedTeesFact, hasTypedCard, type TeesRound } from "../domain/launch-check";
import { acrossRounds } from "../domain/round-change";
import { needsStrokesFact } from "../domain/committee-figure";
import { needsStrokesFor, type NeedsStrokesRound } from "./committee-figure";
import { loadEventState, loadEventStateUncached, notWorkedOutIn, roundsGivingNoStrokes, settingsOf, type EventState } from "./tournament";
import { ALL_WORKED_OUT, type NetSkinsNotWorkedOut } from "../domain/board-without-an-index";
import { cupBoard } from "./cup";
import { clubToday } from "../domain/club-clock";
import { lastScoredAt } from "./score-day";
import { strokeCutField } from "./stroke-cut";

/** A pot or a side game with something to play for: a stake, or what is played for instead of one. One switched off keeps its row at 0. */
export const SOMETHING_TO_PLAY_FOR = { OR: [{ buyInCents: { gt: 0 } }, { stakeNote: { not: "" } }] };

/** Which of these rounds have net skins on them, the club's or a group's, with something to play for and somebody in it. */
export async function roundsWithNetSkins(db: LockDb, stageIds: string[]): Promise<Set<string>> {
  if (stageIds.length === 0) return new Set();
  const pots = await db.skinsPot.findMany({ where: { stageId: { in: stageIds }, net: true, ...SOMETHING_TO_PLAY_FOR, entrants: { some: { confirmed: true } } }, select: { stageId: true } });
  return new Set(pots.map((p) => p.stageId));
}

/**
 * ONE TOURNAMENT'S FACTS, READ ONCE A DRAW. The layout's context bar, What's next and the page each ask for them, by
 * three different functions, and each used to read the whole batch for itself (25 reads a time). Remembered for one
 * draw only (React's `cache`): an action, a transaction and the draw after a save all read afresh. The lock's own
 * reading (`tournamentStatusUnderLock`) never comes here.
 */
const factsThisDraw = cache(async (eventId: string, today: string): Promise<TournamentFacts | null> => {
  const c = (await readCore([eventId])).get(eventId);
  return c ? withLiveFacts(eventId, c, today) : null;
});

/**
 * THE ONE READER of a tournament's state-machine facts (proposal 3 Nov, 2a).
 *
 * Plain tables, turned into the values `tournamentStatus` reads. Every rule it
 * needs is the existing one, called: a round's label is `roundLabel`,
 * "scheduled" is `roundIsScheduled`, "scorable" is `roundShapeMismatch`, "has
 * it been played" is `roundsWithResultsFrom` (the rule `loadEventState` builds
 * `roundsWithResults` with), "over" is `storedMatchIsOver`, the draws are
 * `bracketDraws`.
 *
 * `today` IS REQUIRED and is the club's day (`clubToday(zone)`), never the
 * server's — so the compiler lists every caller the day the rule grows.
 *
 * GROUPED, SO A CLUB COSTS WHAT ONE TOURNAMENT DOES (PR 2, panel 8.5). The
 * Engineer's condition: "The secretary's home calls it per running
 * tournament. Measure on the seeded club in PR 2. If the home exceeds today's
 * time by more than 20%, use the grouped query." Measured on the seeded club
 * (36 running tournaments, `tournament-facts-cost.audit.test.ts`): one read
 * per tournament took the home to 113–128% of its time, either side of the
 * line, and added 648 queries. So the batch is written ONCE, over a LIST of
 * tournaments — every query is `eventId: { in: [...] }`, grouped here by
 * tournament — and `tournamentFactsFor` is that list of one. There is no
 * second, per-tournament spelling to drift from it; the audit holds the list's
 * answer for each tournament equal to its answer alone. Grouped, the same home
 * took 97% of its time and 88 more queries, not 648 — what is left per
 * tournament is the card check (`roundsMissingCards`), whose event read
 * Prisma batches.
 *
 * THE SETUP SIDE IS THE SETUP FLOW'S READ (PR 2). `setupFlowFor` and
 * `launchCheckFor` had a read of their own (`setupFactsFor`, eight counts and
 * a list). They now take the setup side of this batch (`setupFactsFor` below,
 * through `setupFactsOf`), request-cached, so the dashboard — which asks both —
 * reads the tournament once.
 *
 * THREE FACTS ONLY THE TOURNAMENT'S WHOLE STATE KNOWS — the review queue
 * (pending and disputed results), a knockout's draws, and a cup's verdict —
 * are read from `loadEventState` / `cupBoard`, the builders every screen
 * already asks, and ONLY while the tournament is live: they decide whether play
 * is over and whether Complete is refused, which no other step asks. A
 * knockout's draws depend on who qualified, which is the standings, so a copy
 * here would be a second spelling of the qualifier — the thing
 * `a-bracket-is-seeded-from-its-qualifier.audit.test.ts` exists to hold to one.
 * `loadEventState` is the request's cached read: on the dashboard it is
 * already built, and on the home it is built for every running tournament with
 * an open round, so the measurement found it shared, not repeated.
 */
export async function tournamentFactsFor(eventId: string, today: string): Promise<TournamentFacts | null> {
  return factsThisDraw(eventId, today);
}

/**
 * The facts for SEVERAL tournaments, in one batch — the home's read (PR 6
 * makes it a caller). A tournament that does not exist is simply absent. A list
 * of ONE is that tournament's own reading, shared with the rest of the draw.
 */
export async function tournamentFactsForMany(eventIds: readonly string[], today: string): Promise<Map<string, TournamentFacts>> {
  const out = new Map<string, TournamentFacts>();
  const [only, ...others] = new Set(eventIds);
  if (only !== undefined && others.length === 0) {
    const facts = await factsThisDraw(only, today);
    if (facts) out.set(only, facts);
    return out;
  }
  const core = await readCore(eventIds);
  for (const [id, c] of core) {
    out.set(id, await withLiveFacts(id, c, today));
  }
  return out;
}

/**
 * THE STEP ALONE, FOR SEVERAL TOURNAMENTS (state machine PR 6) — the
 * Tournaments list's word, the player switcher's note and the public event
 * page's phase. Each tournament is told ITS club's day (`days`: id → day), as
 * a list may span clubs in two zones.
 *
 * The same batch and the same rule — `tournamentStatus` of the facts — with
 * the two reads the step never asks left out, so a list of forty tournaments
 * does not pay for forty launch checks:
 *
 *   the setup checks   the course cards and the tees (`roundsMissingCards`,
 *                      `teesInPlayFor`) hold launch or warn about it; they
 *                      never move a tournament from one step to another
 *   the review queue   pending and disputed results refuse Complete; play is
 *                      over or not whatever they hold
 *
 * So the whole state is built only for a live KNOCKOUT, whose Final decides
 * play over (D3) and whose draws are the standings', and the cup board only
 * for a live cup. What comes back is the step and nothing else (`stepOf`):
 * the facts behind it are not complete enough to refuse anything with, so
 * they never leave this function.
 */
export async function tournamentStepsFor(days: ReadonlyMap<string, string>): Promise<Map<string, TournamentStep>> {
  const core = await readCore([...days.keys()], { setupChecks: false });
  const out = new Map<string, TournamentStep>();
  for (const [id, c] of core) {
    out.set(id, stepOf(tournamentStatus(await withLiveFacts(id, c, days.get(id) ?? "", { review: false }))));
  }
  return out;
}

/**
 * WHERE ONE TOURNAMENT IS, ASKED UNDER THE EVENT LOCK (L2, 13 Dec 2026): the same batch and the same rule as
 * `tournamentStepsFor`, read on the caller's transaction and never from the request's cache, which would repeat the
 * answer the caller had before it took the lock. A knockout's draws are the standings', so its state is built on that
 * client too. A cup's verdict is not read (its board reads off the transaction): `cupDecided` is false, so a cup is over
 * here only when every session is closed, which is what an award asks of one (`prizeAwardRefusal`).
 */
export async function tournamentStatusUnderLock(db: LockDb, eventId: string, today: string): Promise<{ facts: TournamentFacts; status: TournamentStatus } | null> {
  const c = (await readCore([eventId], { setupChecks: false }, db)).get(eventId);
  if (!c) return null;
  const facts = await withLiveFacts(eventId, c, today, { review: false, under: db });
  return { facts, status: tournamentStatus(facts) };
}

/* ------------------------------------------------------------- the batch */

interface Core {
  facts: SetupSideFacts;
  /** The play-off for third: on, and its match (`round: 0`, `createThirdPlaceMatch`) over. */
  thirdPlace: { on: boolean; decided: boolean };
  hasBracket: boolean;
  hasCup: boolean;
}

/** One tournament's batch, once per request — the dashboard asks the flow and the gate. */
const readOne = cache(async (eventId: string): Promise<Core | null> => (await readCore([eventId])).get(eventId) ?? null);

/**
 * THE SETUP FLOW'S FACTS — `setupFactsOf` of the batch's setup side. Null when
 * the tournament does not exist; `match` when it is a casual round, which has
 * no rail (`setupFlowFor` answers null for one).
 */
export async function setupFactsFor(eventId: string): Promise<{ facts: SetupFacts; match: boolean } | null> {
  const c = await readOne(eventId);
  if (!c) return null;
  return { facts: setupFactsOf(c.facts), match: isMatch(c.facts.shape) };
}

/**
 * THE SETUP SIDE OF THE FACTS — what a set-up screen's rail is drawn from
 * (`setupFlowOf`, PR 3). The same request-cached batch as `setupFactsFor`, so
 * a screen asking both reads the tournament once. Null when it does not exist.
 */
export async function setupSideFactsFor(eventId: string): Promise<SetupSideFacts | null> {
  return (await readOne(eventId))?.facts ?? null;
}

/** THE ORGANIZER MADE IT A LEAGUE: the one spelling lives in `domain/league-of.ts` (B152-c); re-exported for its callers. */
export { leagueOf };

/**
 * THE FACTS A LOCK IS DECIDED ON, READ NARROWLY (PR 5b; the panel's cost ruling
 * on 5a). An action asking `refuseIfLocked` is its own request, so the full
 * batch — fifteen queries, every match's holes and strokes among them — bought it
 * nothing a lock needs. This reads the tournament row, its rounds' kinds, and
 * results ONLY where a lock turns on them: a knockout in flights, whose draw
 * closes at the first result (`locksOf`). "Has a result" is still the one rule,
 * `roundsWithResultsFrom`, over those rounds alone. `locksFor` of this equals
 * `locksFor(lockFactsOf(setupSideFacts))` for every tournament
 * (`a-locked-scope-is-refused-in-words.audit.test.ts`, its last describe), so
 * the banner and the refusal cannot disagree. Request-cached, like the batch.
 */
export async function readLockFacts(eventId: string, db: LockDb = prisma): Promise<LockFacts | null> {
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: {
      status: true,
      correctionScope: true,
      correctionReason: true,
      correctionBy: true,
      correctionUntil: true,
      shape: true,
      bracketMode: true,
      flightsConfirmed: true,
      playKind: true,
      leaguePoints: true,
      attendanceMode: true,
    },
  });
  if (!event) return null;
  const stages = await db.stage.findMany({
    where: { eventId },
    orderBy: { position: "asc" },
    select: { id: true, type: true, format: true, scoringBasis: true },
  });
  const knockouts = stages.filter((s) => isKnockoutRound(s.type));
  let played = new Set<string>();
  if (event.bracketMode === "flights" && knockouts.length > 0) {
    const ids = knockouts.map((s) => s.id);
    const [cards, teamCards, matches, winners] = await Promise.all([
      db.scorecard.groupBy({ by: ["stageId"], where: { eventId, stageId: { in: ids } } }),
      db.teamScorecard.groupBy({ by: ["stageId"], where: { eventId, stageId: { in: ids } } }),
      db.match.findMany({
        where: { eventId, stageId: { in: ids } },
        select: { id: true, eventId: true, stageId: true, round: true, playerAId: true, playerBId: true, holes: true, forfeitedBy: true },
      }),
      db.bracketWinner.count({ where: { eventId } }),
    ]);
    const matchCards = await db.matchScorecard.findMany({
      where: { matchId: { in: matches.map((m) => m.id) } },
      select: { eventId: true, matchId: true, slot: true, strokes: true },
    });
    played = roundsWithResultsFrom({ stages: knockouts, cards: [...cards, ...teamCards], matchCards, matches, bracketWinners: winners });
  }
  return {
    status: event.status,
    correction: openCorrectionOf(event, new Date()),
    flightsConfirmed: event.flightsConfirmed,
    shape: event.shape,
    league: leagueOf(event),
    bracketMode: event.bracketMode,
    rounds: stages.map((s) => ({
      type: s.type,
      playing: isPlayingRound(s.type),
      stableford: isStablefordRound(s.scoringBasis, s.format),
      hasResult: played.has(s.id),
    })),
  };
}

/** `readLockFacts`, read once per request. A write's own re-check reads it UNCACHED (`readLockFacts`, B124). */
export const lockFactsFor = cache(readLockFacts);

/** Rows grouped by tournament, in the order they came. */
function byEvent<T extends { eventId: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const list = out.get(r.eventId);
    if (list) list.push(r);
    else out.set(r.eventId, [r]);
  }
  return out;
}

/** A round's matches and how many are over, each with the hole it started from beside it: the one count, for the facts and for closing a round. */
function matchCounts(rows: ReadonlyArray<Parameters<typeof matchIsDone>[0] & { startHole: number }>): Pick<RoundFacts, "matches" | "matchesOver"> {
  return { matches: rows.length, matchesOver: rows.filter((m) => matchIsDone(m, m.startHole)).length };
}

/** `groupBy(eventId)` counts as a lookup; a tournament with none counts 0. */
function counts(rows: ReadonlyArray<{ eventId: string; _count: number }>): (id: string) => number {
  const m = new Map(rows.map((r) => [r.eventId, r._count]));
  return (id) => m.get(id) ?? 0;
}

async function readCore(eventIds: readonly string[], opts: { setupChecks: boolean } = { setupChecks: true }, db: LockDb = prisma): Promise<Map<string, Core>> {
  const ids = [...new Set(eventIds)];
  const out = new Map<string, Core>();
  if (ids.length === 0) return out;
  const events = await db.event.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      name: true,
      dates: true,
      startOn: true,
      endOn: true,
      course: true,
      customPars: true,
      customStrokeIndex: true,
      shape: true,
      status: true,
      completedAt: true,
      // The one open committee correction (PR 5b), read by `openCorrectionOf` while it has not lapsed.
      correctionScope: true,
      correctionReason: true,
      correctionBy: true,
      correctionUntil: true,
      moneyMode: true,
      bracketMode: true,
      flightsConfirmed: true,
      playSuspendedAt: true,
      organizationId: true,
      teePolicy: true,
      defaultTeeId: true,
      defaultTeeKept: true,
      courseId: true,
      courseMode: true,
      // A league by its KIND (PR 3): what it is called, its league table, its weekly sign-up.
      playKind: true,
      leaguePoints: true,
      attendanceMode: true,
    },
  });
  if (events.length === 0) return out;
  const found = events.map((e) => e.id);
  const inEvents = { eventId: { in: found } };

  const [stageRows, confirmedRows, groupRows, venueRows, orgs, sideRows, unsidedRows, unplacedRows, cardRows, teamCardRows, matchRows, matchCardRows, winnerRows, scoredAt, missing] =
    await Promise.all([
      /**
       * THE ROUNDS THEMSELVES, not a count of them — two steps ask a question of
       * each round ("when is it?", "has it got fixtures?"). Ordered, because
       * `roundLabel` numbers a round by where it sits among the others.
       */
      db.stage.findMany({
        where: inEvents,
        orderBy: { position: "asc" },
        select: {
          id: true,
          eventId: true,
          type: true,
          format: true,
          scoringBasis: true,
          position: true,
          playedOn: true,
          deadline: true,
          knockoutPlayBy: true,
          cutEnabled: true,
          cutMadeAt: true,
          teeSheet: true,
          teeSheetPublished: true,
          closedAt: true,
          thirdPlace: true,
          courseId: true,
          teeId: true,
        },
      }),
      db.player.groupBy({ by: ["eventId"], where: { ...inEvents, status: "confirmed" }, _count: true }),
      /**
       * FLIGHTS, not every Group row: a match carrier is a player-less row a
       * play-off creates to hold its fixture, and counting it passed the
       * flights step on a phantom.
       */
      db.group.groupBy({ by: ["eventId"], where: { ...inEvents, isCarrier: false }, _count: true }),
      db.eventCourse.groupBy({ by: ["eventId"], where: inEvents, _count: true }),
      // The club's money answer, which the tournament inherits unless it says otherwise.
      db.organization.findMany({
        where: { id: { in: [...new Set(events.map((e) => e.organizationId))] } },
        select: { id: true, moneyMode: true, timeZone: true },
      }),
      db.team.groupBy({ by: ["eventId"], where: inEvents, _count: true }),
      db.player.groupBy({ by: ["eventId"], where: { ...inEvents, status: "confirmed", teamMemberships: { none: {} } }, _count: true }),
      db.player.groupBy({ by: ["eventId"], where: { ...inEvents, status: "confirmed", groupId: null }, _count: true }),
      // Has a round been played: which rounds hold a card, not the cards.
      db.scorecard.groupBy({ by: ["eventId", "stageId"], where: inEvents }),
      db.teamScorecard.groupBy({ by: ["eventId", "stageId"], where: inEvents }),
      db.match.findMany({
        where: inEvents,
        select: { id: true, eventId: true, stageId: true, round: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, holes: true, forfeitedBy: true, absentSide: true },
      }),
      db.matchScorecard.findMany({ where: inEvents, select: { eventId: true, matchId: true, slot: true, strokes: true } }),
      db.bracketWinner.groupBy({ by: ["eventId"], where: inEvents, _count: true }),
      // The last time a score went onto a card of each round: whether golf is being played today (`playDayOf`).
      lastScoredAt(found, db),
      // The launch gate's card fact, from the same reader the launch action refuses on.
      // Not asked for the step alone (`tournamentStepsFor`): a missing card holds launch, it never moves a step.
      opts.setupChecks
        ? Promise.all(found.map(async (id) => [id, await roundsMissingCards(id, db)] as const)).then((pairs) => new Map(pairs))
        : new Map<string, Awaited<ReturnType<typeof roundsMissingCards>>>(),
    ]);

  const stagesOf = byEvent(stageRows);
  /**
   * THE LAUNCH DIALOG'S TEE FACT (setup audit item 5): which rounds score off a
   * handicap and which tees cannot give one. Tees are read only for a
   * tournament with such a round — a gross medal needs no rating.
   */
  const roundsOf = (event: (typeof events)[number]) => {
    const all = stagesOf.get(event.id) ?? [];
    return all.filter((s) => isPlayingRound(s.type)).map((s) => ({ label: roundOrWeekLabel(all, s.id, leagueOf(event)), scoringBasis: s.scoringBasis }));
  };
  // ONE batch of tee reads for every tournament that has a round off a handicap
  // (not one query per tournament), resolved by the one tee resolver.
  // A net skins pot or a low net with something to play for uses a handicap on a gross round too (GP-2).
  const netGameOn = new Set(
    opts.setupChecks
      ? (
          await Promise.all([
            db.skinsPot.findMany({ where: { ...inEvents, net: true, ...SOMETHING_TO_PLAY_FOR }, select: { stageId: true } }),
            db.sideGame.findMany({ where: { ...inEvents, kind: "low-net", ...SOMETHING_TO_PLAY_FOR }, select: { stageId: true } }),
          ])
        )
          .flat()
          .map((g) => g.stageId)
      : [],
  );
  const needTees = opts.setupChecks
    ? events.filter((e) =>
        (stagesOf.get(e.id) ?? []).some((s) => isPlayingRound(s.type) && (s.scoringBasis !== "gross" || netGameOn.has(s.id))),
      )
    : [];
  const inPlay = await teesInPlayFor(needTees);
  const unratedOf = new Map(
    needTees.map((e) => {
      const p = inPlay.get(e.id);
      // A card typed on the event (its own pars, or a venue named) with no saved course: nothing to rate.
      // Players-choose-course and no venue yet stay silent.
      const typed = hasTypedCard(e.customPars);
      return [
        e.id,
        unratedTeesFact({
          rounds: roundsOf(e),
          tees: p?.tees ?? [],
          fixedCourse: !!p?.hasCourse && !p?.open,
          typedCard: !p?.hasCourse && !p?.open && typed,
        }),
      ] as const;
    }),
  );

  /**
   * PLAYERS WITH NO HANDICAP INDEX IN A ROUND SCORED NET (lane N): the one list (`needsStrokesFor`, which
   * asks `needsCommitteeFigure`), for the launch warning and the rail's to-do. Grouped like every read
   * here; asked only where the setup checks are.
   */
  const strokesOf = opts.setupChecks ? await needsStrokesFor(found) : new Map<string, NeedsStrokesRound[]>();
  const cardsOf = byEvent([...cardRows, ...teamCardRows]);
  const matchesOf = byEvent(matchRows);
  const matchCardsOf = byEvent(matchCardRows);
  const confirmedIn = counts(confirmedRows);
  const groupsIn = counts(groupRows);
  const venuesIn = counts(venueRows);
  const sidesIn = counts(sideRows);
  const unsidedIn = counts(unsidedRows);
  const unplacedIn = counts(unplacedRows);
  const winnersIn = counts(winnerRows);
  const orgMoney = new Map(orgs.map((o) => [o.id, o.moneyMode]));
  const zoneOf = new Map(orgs.map((o) => [o.id, o.timeZone]));

  for (const event of events) {
    const id = event.id;
    const stages = stagesOf.get(id) ?? [];
    const matches = await withMatchStarts(id, event, stages, matchesOf.get(id) ?? [], db);
    const groups = groupsIn(id);
    const unplaced = unplacedIn(id);
    const played = roundsWithResultsFrom({
      stages,
      cards: cardsOf.get(id) ?? [],
      matchCards: matchCardsOf.get(id) ?? [],
      matches,
      bracketWinners: winnersIn(id),
    });

    const cutAgain = cutsToMakeAgain(stages);
    // Only the press that publishes the tournament asks this, so it is read before the launch and never after; and only of a sheet
    // that is saved and still to be shown, where a sheet is the question: most events have none, and read nothing.
    const withNoGroup = new Map<string, number>();
    for (const s of isLaunched(event.status) ? [] : stages.filter((x) => asksTeeSheet(x) && x.teeSheet.trim() && !x.teeSheetPublished)) {
      withNoGroup.set(s.id, (await unplacedOnSheet(id, s.id, s.teeSheet, db)).length);
    }
    const rounds: RoundFacts[] = stages.map((s) => {
      const own = matches.filter((m) => m.stageId === s.id && m.round !== 0);
      return {
        id: s.id,
        // The event's own word (a league's Week, a cup's Session), so every surface that reads these facts says one name for it.
        label: roundOrWeekLabel(stages, s.id, leagueOf(event)),
        type: s.type,
        format: s.format,
        scoringBasis: s.scoringBasis,
        position: s.position,
        playing: isPlayingRound(s.type),
        stableford: isStablefordRound(s.scoringBasis, s.format),
        scorable: roundShapeMismatch(s.type, s.format) === null,
        scheduled: roundIsScheduled(s.playedOn, roundDueDay(s)),
        playedOn: s.playedOn ?? "",
        scoredOn: scoredAt.has(s.id) ? clubToday(zoneOf.get(event.organizationId), scoredAt.get(s.id)) : "",
        playBy: roundDueDay(s),
        drawsPairings: generatesPairings(s.type),
        cutFed: s.cutEnabled,
        cutMadeFrom: cutHasBeenMade(stages, s.id) ? roundOrWeekLabel(stages, cutFeederOf(stages, s.id)?.feeder.id ?? "", leagueOf(event)) : null,
        ...matchCounts(own),
        // The launch dialog's own question: asked only of a round the field turns up for together.
        teeSheetSaved: asksTeeSheet(s) ? !!s.teeSheet.trim() : null,
        teeSheetPublished: s.teeSheetPublished && !!s.teeSheet.trim(),
        teeSheetUnplaced: withNoGroup.get(s.id) ?? 0,
        hasResult: played.has(s.id),
        closed: s.closedAt != null,
        cutToMakeAgain: cutAgain.has(s.id),
      };
    });

    /**
     * THE TEES NOBODY CHOSE (RD-39): the rounds a handicap is worked for that no chosen set reaches. `teesOwedFact` is the
     * one rule; here are its rows. Only for an event with a round off a handicap (`needTees`), like the unrated-tees fact.
     */
    const teeRows = inPlay.get(id);
    // A tournament that keeps no set (`keepsNoSet`): a round naming no course is played where nothing is rated.
    const noSet = keepsNoSet(event);
    // The playing rounds as both rules read them, built ONCE: the tees rule and the course rule are handed the same rows.
    const teesRounds: TeesRound[] = teeRows
      ? stages
          .filter((s) => isPlayingRound(s.type))
          .map((s) => ({
            id: s.id,
            label: roundOrWeekLabel(stages, s.id, leagueOf(event)),
            format: s.format,
            scoringBasis: s.scoringBasis,
            netGame: netGameOn.has(s.id),
            // A round at a course this event is not attached to is played at the event's (`roundCardLines`).
            courseId: s.courseId && teeRows.venues.includes(s.courseId) ? s.courseId : null,
            teeId: s.teeId,
            settled: played.has(s.id) || s.closedAt != null,
          }))
      : [];
    const teesOwed = teeRows
      ? teesOwedFact({
          keepsNoSet: noSet,
          teePolicy: event.teePolicy,
          eventTeeId: chosenEventTee(event),
          // With two courses and none named the event is at neither; a set kept for it still says where it is played from.
          // A tournament that keeps no set is at its STORED course only: the one-venue fallback is not where a round naming none is
          // priced (`teesForRound`), so its round is owed its course first (`courseOwedFact`), never tees on Event details.
          eventCourseId: noSet
            ? event.courseId
            : (teeRows.courseId ?? (event.defaultTeeKept ? (teeRows.sets.find((t) => t.id === event.defaultTeeId)?.courseId ?? null) : null)),
          // A typed card says where an unmarked tournament is priced only once tees say so; a tournament that keeps no set has no
          // tournament's tees to choose, so its card never asks for them (F-A: it could not be published).
          typedCard: !noSet && !teeRows.courseId && isWholeCard(event.customPars, event.customStrokeIndex),
          open: teeRows.open,
          // The rounds rule's own answer: the event's tees are shut once a round of cards has been scored off them.
          eventShut: !acrossRounds({ status: event.status, rounds }, { kind: "field-tees" }, new Set()).ok,
          rounds: teesRounds,
          field: teeRows.field,
          sets: teeRows.sets,
        })
      : null;
    /**
     * A ROUND OWED ITS COURSE (the Golf Product Lead, 23 Dec 2026): `courseOwedFact` is the one rule; here are its rows, the same
     * rounds the tees rule reads, and the rounds the card refusal already names so none is named twice.
     */
    const courseOwed = teeRows
      ? courseOwedFact({
          keepsNoSet: noSet,
          eventCourseId: event.courseId,
          open: teeRows.open,
          finished: isFinished(event.status),
          venues: teeRows.venues,
          sets: teeRows.sets,
          rounds: teesRounds,
          cardOwed: new Set((missing.get(id) ?? []).map((c) => c.stageId)),
        })
      : null;

    const hasCup = stages.some((s) => s.type === "Team Session");
    const thirdStage = stages.find((s) => isKnockoutRound(s.type) && playsOffForThird(s.thirdPlace, event.bracketMode === "flights"));
    const thirdMatch = thirdStage ? matches.find((m) => m.stageId === thirdStage.id && m.round === 0) : undefined;

    out.set(id, {
      facts: {
        status: event.status,
        // An instant against an instant: the correction lapses when the club's day ended (`endOfClubDay`).
        correction: openCorrectionOf(event, new Date()),
        shape: event.shape,
        league: leagueOf(event),
        named: !isUnnamed(event.name),
        dated: !!event.dates.trim(),
        venued: !!event.course.trim() || venuesIn(id) > 0,
        startOn: event.startOn,
        endOn: event.endOn,
        leagueNassau: event.leaguePoints === "nassau",
        moneyAnswered: isMoneyMode(event.moneyMode.trim()) || isMoneyMode((orgMoney.get(event.organizationId) ?? "").trim()),
        bracketMode: event.bracketMode,
        flightsConfirmed: event.flightsConfirmed,
        playSuspended: suspendedSince(event) !== null,
        confirmed: confirmedIn(id),
        groups,
        unplacedInFlights: groups > 0 ? unplaced : 0,
        teams: { needed: stages.some((s) => TEAM_FORMAT_NAMES.includes(s.format)), sides: sidesIn(id), unsided: unsidedIn(id) },
        cup: hasCup ? { flights: groups, unplaced } : null,
        rounds,
        teesOwed,
        courseOwed,
        missingCards: missing.get(id) ?? [],
        unratedTees: unratedOf.get(id) ?? null,
        needsStrokes: needsStrokesFact(strokesOf.get(id) ?? []),
      },
      thirdPlace: { on: !!thirdStage, decided: !!thirdMatch && storedMatchIsOver(thirdMatch, thirdMatch.startHole) },
      hasBracket: stages.some((s) => isKnockoutRound(s.type)),
      hasCup,
    });
  }
  return out;
}

/**
 * ONE ROUND, AS CLOSING IT IS JUDGED (`roundCloseCheck`, state machine PR 4):
 * who in the field has a card in it that is not final yet, and how many of its
 * cards and match results are disputed. Null when the round is not in this
 * tournament.
 *
 * Read when the committee closes a round, never on a screen's every load: it
 * names people, which no tournament-wide count does. The field is the
 * CONFIRMED field, as the cut's refusal reads it (`strokeCutJudged`): a
 * withdrawn player's card stays on the record and is nobody's result. Which
 * cards are final is `cardsNotFinal`, the cut's own split, under the club's
 * own answer to "does the committee accept cards" (`allowsAutoConfirm`).
 *
 * WHO IS NAMED is `cardsAtTheClose`, the one rule (28 Dec 2026): a card with a hole
 * missing in stroke play (`short`), then a card not final (`unsigned`), each A to Z
 * and nobody twice. Where this close makes the FIRST cut out of the round, the cut's
 * own sentence names a short card (`strokeCutJudged`, asked before this), so it is
 * left out here; worked out below from the rounds this already reads, never handed down.
 *
 * `db`: the transaction the round is closed in, under the event's lock (`setRoundClosed`). `namesNoCard`: Score entry's new room is
 * shown to whoever closes, so a player with no card is named too; otherwise nothing of it is read and the question is the one it was.
 */
export async function roundCloseFactsFor(eventId: string, stageId: string, db: LockDb = prisma, namesNoCard = false): Promise<RoundCloseFacts | null> {
  const [event, stages] = await Promise.all([
    db.event.findUnique({ where: { id: eventId } }),
    db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, position: true, description: true, teeSheet: true, format: true, holes: true, scoringBasis: true, scoreInput: true, countBest: true, cutEnabled: true, cutMadeAt: true, closedAt: true } }),
  ]);
  const stage = stages.find((s) => s.id === stageId);
  if (!event || !stage) return null;
  const [field, cards, disputedMatches, teamCards, matches, bracketWinners, unwonContests] = await Promise.all([
    db.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true, name: true } }),
    db.scorecard.findMany({ where: { eventId, stageId }, orderBy: { id: "asc" }, select: { playerId: true, status: true, strokes: true } }),
    db.match.count({ where: { eventId, stageId, scoreStatus: "disputed" } }),
    // The rest is what `roundsWithResultsFrom` reads for this ONE round: a side's card, the matches, and any bracket winner.
    db.teamScorecard.groupBy({ by: ["stageId"], where: { eventId, stageId } }),
    db.match.findMany({
      where: { eventId, stageId },
      select: { id: true, eventId: true, stageId: true, round: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, holes: true, resultOnly: true, forfeitedBy: true, absentSide: true },
    }),
    db.bracketWinner.count({ where: { eventId } }),
    // This round's own: one across the whole tournament is decided when the tournament is completed.
    // One whose winner was disqualified is not settled by the close: it waits for its winner (`contestState`).
    Promise.all([unwonContestsOf(eventId, { stageId }, db), contestsToConfirmAgain(eventId, db)]).then(([cs, again]) => cs.filter((c) => !again.has(c.id)).map(contestTitle)),
  ]);
  const matchCards = await db.matchScorecard.findMany({
    where: { matchId: { in: matches.map((m) => m.id) } },
    select: { eventId: true, matchId: true, slot: true, strokes: true },
  });
  // HAS ANYTHING BEEN PLAYED: the one rule, asked of this round alone (a round with no result is asked about before it is closed).
  const played = roundsWithResultsFrom({
    stages,
    cards: [...cards.map(() => ({ stageId })), ...teamCards],
    matchCards,
    matches,
    bracketWinners,
  }).has(stageId);
  const names = new Map(field.map((p) => [p.id, p.name]));
  const staffApproves = !allowsAutoConfirm(settingsOf(event));
  const split = cardsNotFinal(
    cards.filter((c) => names.has(c.playerId)),
    staffApproves,
  );
  // The round after, of the PLAYING rounds in order, when it is cut into out of this one (`cutRoundAfter`, as the cut's own
  // service reads it). A cut already made is made AGAIN by this close and says nothing of a short card, so the list names him.
  const cutInto = cutRoundAfter(stages.filter((s) => isPlayingRound(s.type)), stage.id);
  // Nobody signs a casual round's card (`reviewsScores`), so nothing in one waits on a signature.
  const closesOver = cardsAtTheClose({ field, cards, round: stage, staffApproves, signs: reviewsScores(event.shape), cutFollows: cutInto !== null && !cutIsRecorded(stages, cutInto.id) });
  // Which hole each match went off: a nine is undecided on the holes left to PLAY.
  const startOf = await matchStartsOf(eventId, event, [stage], db);
  const started = matches.map((m) => ({ ...m, ...startOf(m) }));
  const nines = await nassauNinesOf(eventId, event.leaguePoints, [{ ...stage, closedAt: null }], started, db);
  return {
    label: roundKicker(stage.description, roundOrWeekLabel(stages, stage.id, leagueOf(event)) || "This round"),
    short: closesOver.short,
    unsigned: closesOver.unsigned,
    staffApproves,
    disputed: split.disputed.length + disputedMatches,
    played,
    // A live tournament always reads the corrected rule, and a completed one's rounds cannot be closed.
    halvedNines: nines.get(stage.id)?.halved ?? 0,
    // A round robin only: the league waits for its matches (`currentRoundIndex`), counted as Make results final counts them.
    unfinishedMatches: matchesNotFinished({ type: stage.type, ...matchCounts(started) }),
    unwonContests,
    noCard: !namesNoCard || !reviewsScores(event.shape) ? { names: [], costs: "" } : isIndividualStrokeRound(stage) ? await noCardAtTheClose(event, stage, field, cards, cutInto !== null, db) : await sidesAtTheClose(event, stage, db),
  };
}

/** Who owes the round a card and has none, and what that costs: the list Score entry draws (`cardsReturned`), of the round's own field less who is marked out. */
async function noCardAtTheClose(
  event: Event,
  stage: { id: string; format: string; scoringBasis: string },
  field: { id: string; name: string }[],
  cards: { playerId: string; status: string; strokes: string }[],
  cutFollows: boolean,
  db: LockDb,
): Promise<RoundCloseFacts["noCard"]> {
  const mode = settingsOf(event).attendanceMode as AttendanceMode;
  const through = await strokeCutField(event.id, stage.id, db);
  const marks = tracksPerRound(mode) ? await db.roundAttendance.findMany({ where: { eventId: event.id, stageId: stage.id } }) : null;
  const out = marks ? resolveAttendance(mode, field.map((p) => p.id), marks).rows.filter((r) => r.status === "out") : [];
  const { notReturned } = cardsReturned(field.filter((p) => !through || through.has(p.id)), cards, new Set(out.map((r) => r.playerId)));
  return { names: notReturned.filter((l) => l.state === "none").map((l) => l.name), costs: costsNothing(event, stage) ? "" : cutFollows ? "cut" : "place" };
}

const holesOn = (strokes: string): (number | null)[] => {
  try {
    const holes: unknown = JSON.parse(strokes);
    return Array.isArray(holes) ? holes : [];
  } catch {
    return [];
  }
};

/** A season's points round takes nobody's place: the points it was worth are already not there (`closingWords`). */
function costsNothing(event: Event, stage: { format: string; scoringBasis: string }) { return isStablefordRound(stage.scoringBasis, stage.format) && !everyRoundCounts(event); }

/**
 * THE SAME FOR A ROUND PLAYED IN SIDES ON CARDS (Golf's ruling 4, 1 Jan 2027): a side with no hole on its card (Rule 23.2b: one card for
 * the side), named once and never as its players, and a side whose card is begun and not whole (`sideCardState`). A side whose every
 * member has left owes nothing. Sides in matches are not here: a match not finished is `unfinishedMatches`. No cut is ever made of sides.
 */
async function sidesAtTheClose(
  event: Event,
  stage: { id: string; type: string; format: string; holes: number | null; scoringBasis: string; scoreInput: string; countBest: number },
  db: LockDb,
): Promise<RoundCloseFacts["noCard"]> {
  if (!needsTeams(stage.format) || isHeadToHead(stage.type)) return { names: [], costs: "" };
  const [teams, filed] = await Promise.all([
    db.team.findMany({ where: { eventId: event.id, OR: [{ stageId: stage.id }, { stageId: null }] }, select: { id: true, name: true, stageId: true, members: { select: { playerId: true, player: { select: { status: true } } } } } }),
    db.teamScorecard.findMany({ where: { eventId: event.id, stageId: stage.id }, select: { teamId: true, playerId: true, strokes: true } }),
  ]);
  const sides = sidesOfRound(teams, stage.id).flatMap((t) => {
    const members = t.members.map((m) => ({ playerId: m.playerId, left: hasLeftTheField(m.player.status) }));
    const card = sideCardState(stage, members, filed.filter((c) => c.teamId === t.id).map((c) => ({ playerId: c.playerId, strokes: holesOn(c.strokes) })));
    return members.some((m) => !m.left) ? [{ name: t.name, holes: card.complete, begun: card.begun > 0 }] : [];
  });
  sides.sort((a, b) => byNameShown(a.name, b.name));
  return {
    names: sides.filter((s) => !s.begun).map((s) => s.name),
    costs: costsNothing(event, stage) ? "" : "place",
    sides: { short: sides.filter((s) => s.begun && s.holes < holesPlayed(stage.holes)).map(({ name, holes }) => ({ name, holes })), points: isStablefordRound(stage.scoringBasis, stage.format) },
  };
}

/**
 * THE NASSAU NINES OF EACH ROUND NOBODY WINS: the matches closing it halves a nine of (`ninesTheCloseHalves`), for closing one round
 * and for Make results final, which closes every open one; and those with a nine nobody gave (`ninesNobodyGave`), which only Make
 * results final asks about, of every round, closed or open. The round's Nassau games are read only when a match could be counted, and
 * its sides' members only when a game is there, so nearly every round costs no read, and a final result in an event with no Nassau one.
 * `db`: the transaction the round is closed in, where there is one.
 */
async function nassauNinesOf(
  eventId: string,
  leaguePoints: string,
  rounds: ReadonlyArray<{ id: string; teeSheet: string | null; closedAt: Date | null }>,
  matches: ReadonlyArray<MatchOfTheRound & { stageId: string; wentOff: number }>,
  db: LockDb,
): Promise<Map<string, { halved: number; notGiven: { matches: number; nines: number } }>> {
  const none = { halved: 0, notGiven: { matches: 0, nines: 0 } };
  const out = new Map(rounds.map((r) => [r.id, none]));
  const open = new Set(rounds.filter((r) => r.closedAt === null).map((r) => r.id));
  const could = matches.filter((m) => out.has(m.stageId) && (ninesNotGiven(m) > 0 || (open.has(m.stageId) && aNineTheCloseHalves(m, m.wentOff))));
  if (could.length === 0) return out;
  const stageIds = [...new Set(could.map((m) => m.stageId))];
  const teamIds = [...new Set(could.flatMap((m) => [m.teamAId, m.teamBId]).filter((id) => id !== ""))];
  const leagueNassau = leaguePoints === "nassau";
  // A league's Nassau reads every match whatever the games are.
  const nassaus = leagueNassau
    ? []
    : await db.sideGame.findMany({
        where: { eventId, stageId: { in: stageIds }, kind: "nassau" },
        select: { stageId: true, groupKey: true, agreedWith: true, buyInCents: true, stakeNote: true },
      });
  if (!leagueNassau && nassaus.length === 0) return out;
  const members = leagueNassau ? [] : await db.teamMember.findMany({ where: { teamId: { in: teamIds } }, select: { teamId: true, playerId: true } });
  const onSide = new Map<string, string[]>();
  for (const t of members) onSide.set(t.teamId, [...(onSide.get(t.teamId) ?? []), t.playerId]);
  type Counted = MatchOfTheRound & { stageId: string; wentOff: number };
  const playersOf = (m: Counted): string[] =>
    m.teamAId !== "" || m.teamBId !== ""
      ? [...(onSide.get(m.teamAId) ?? []), ...(onSide.get(m.teamBId) ?? [])]
      : [m.playerAId, m.playerBId].filter((id) => id !== "");
  for (const id of stageIds) {
    const read = {
      leagueNassau,
      nassaus: nassaus.filter((g) => g.stageId === id),
      teeSheetJson: rounds.find((r) => r.id === id)?.teeSheet ?? "",
      matches: could.filter((m) => m.stageId === id),
      playersOf,
    };
    out.set(id, { halved: open.has(id) ? ninesTheCloseHalves({ ...read, startOf: (m) => m.wentOff }) : 0, notGiven: ninesNobodyGave(read) });
  }
  return out;
}

/**
 * THE CONTESTS WITH MONEY IN THEM THAT NOBODY IS NAMED AS WINNING, which closing the round, or completing the tournament,
 * decides: every stake goes back. One nobody has a stake in has nothing to give back (`potMembership`, the one answer to
 * who is in).
 */
async function unwonContestsOf(eventId: string, where: { stageId?: string }, db: LockDb) {
  const contests = await db.contest.findMany({
    where: { eventId, ...where, buyInCents: { gt: 0 }, entrants: { none: { won: true } } },
    orderBy: { createdAt: "asc" },
    select: { id: true, stageId: true, kind: true, name: true, hole: true, entryMode: true, entrants: { select: { playerId: true, confirmed: true, excluded: true } } },
  });
  if (contests.length === 0) return [];
  const everybody = await db.player.findMany({ where: { eventId }, select: { id: true, status: true } });
  const field = everybody.filter((p) => p.status === "confirmed").map((p) => p.id);
  return contests.filter(
    (c) => potMembership(isPotEntryMode(c.entryMode) ? c.entryMode : "opt-in", field, c.entrants, everybody.map((p) => p.id)).entrants.length > 0,
  );
}

/** The net skins on rounds whose card gives no strokes. Read only where a round is short of its card, which is hardly ever. */
async function netSkinsNotWorkedOut(state: EventState, db: LockDb): Promise<NetSkinsNotWorkedOut[]> {
  const short = roundsGivingNoStrokes(state);
  const staked = await roundsWithNetSkins(db, short.map((r) => r.stageId));
  return short.filter((r) => staked.has(r.stageId)).map(({ round, course, why, itsBoardWaits }) => ({ round, course, why, itsBoardWaits }));
}

/**
 * The three facts only a live tournament's whole state knows — see the note on `tournamentFactsFor`. `under`: the transaction
 * it is asked on (`tournamentStatusUnderLock`); then the state is read fresh there and the cup's board is not read.
 */
async function withLiveFacts(eventId: string, c: Core, today: string, opts: { review: boolean; under?: LockDb } = { review: true }): Promise<TournamentFacts> {
  const live = isLaunched(c.facts.status) && !isFinished(c.facts.status);
  // For the step alone the review queue is not asked, so the state is built only for a knockout's draws.
  const asked = live && (opts.review || c.hasBracket);
  const state = !asked ? null : opts.under ? await loadEventStateUncached(eventId, undefined, opts.under) : await loadEventState(eventId);

  let cupDecided: boolean | null = null;
  let cupSettles: TournamentFacts["cupSettles"] = null;
  if (c.hasCup && live && opts.under) cupDecided = false;
  else if (c.hasCup && live) {
    const board = await cupBoard(eventId, { staff: true });
    cupDecided = board.ok ? board.board.verdict.kind !== "open" : false;
    // What making the results final would settle: the board's own answer, so the box and the result after it agree.
    if (board.ok) cupSettles = { ask: board.board.settlement.ask, refuse: board.board.settlement.refuse };
  }

  // Asked with the rest of completing, and never for the step alone.
  const several = c.facts.rounds.filter((r) => r.playing).length > 1;
  const unwonContests = live && opts.review
    ? (await unwonContestsOf(eventId, {}, prisma)).map((contest) => {
        const round = several ? c.facts.rounds.find((r) => r.id === contest.stageId)?.label : "";
        return round ? `${contestTitle(contest)} (${round})` : contestTitle(contest);
      })
    : [];

  // The nines Make results final halves, in every open playing round, and the ones it leaves with nobody, in every playing round.
  const rounds = live && opts.review && state ? c.facts.rounds.filter((r) => r.playing) : [];
  const ninesOf = await nassauNinesOf(
    eventId,
    state?.event.leaguePoints ?? "",
    (state?.stages ?? []).filter((s) => rounds.some((r) => r.id === s.id)),
    state?.matches ?? [],
    opts.under ?? prisma,
  );
  const halvedNines = rounds.map((r) => ({ label: r.label || "A round", count: ninesOf.get(r.id)?.halved ?? 0 })).filter((r) => r.count > 0);
  const notGivenNines = rounds.map((r) => ({ label: r.label || "A round", ...(ninesOf.get(r.id)?.notGiven ?? { matches: 0, nines: 0 }) })).filter((r) => r.matches > 0);

  /**
   * THE CARDS MAKE RESULTS FINAL CLOSES OVER (28 Dec 2026): `cardsAtTheClose`, the rule closing a round asks, of every OPEN playing
   * round with a result. Off the state already read: the STORED cards (`scoreRows.cards`; `scorecards` has statuses rewritten) and
   * the confirmed field, so a withdrawn player's card stays out. No query. A round already closed had its question at its close.
   * `cutFollows` is false, always: completing makes no cut (`completingRoundsCheck`), and a cut waiting to be made again is
   * refused before anything is asked (`reopenedCutRefusal`), so no cut's sentence names a short card here.
   */
  const staffApproves = state ? !allowsAutoConfirm(settingsOf(state.event)) : false;
  const openCards = rounds
    .filter((r) => !r.closed && r.hasResult)
    .flatMap((r) => {
      const stage = state?.stages.find((s) => s.id === r.id);
      if (!state || !stage) return [];
      const cards = (state.scoreRows?.cards ?? []).filter((card) => card.stageId === r.id);
      const closesOver = cardsAtTheClose({ field: state.confirmed, cards, round: stage, staffApproves, signs: reviewsScores(state.event.shape), cutFollows: false });
      return [{ label: r.label || "A round", staffApproves, ...closesOver }];
    });

  return {
    ...c.facts,
    today,
    knockout: c.hasBracket
      ? { draws: state ? bracketDraws(state.brackets).map(drawFacts) : [], thirdPlace: c.thirdPlace }
      : null,
    cupDecided,
    cupSettles,
    unwonContests,
    halvedNines,
    notGivenNines,
    openCards,
    // As the nines are: off the state read for this, and never for the step alone.
    notWorkedOut: live && opts.review && state ? { ...notWorkedOutIn(state), netSkins: await netSkinsNotWorkedOut(state, opts.under ?? prisma) } : ALL_WORKED_OUT,
    review: state
      ? { pendingConfirmations: state.pendingConfirmations, disputed: state.reviewing.disputed }
      : { pendingConfirmations: 0, disputed: 0 },
  };
}

/**
 * WHICH ROUNDS HAVE A RESULT, read for one event: the ids `roundsWithResultsFrom` finds (the one rule: a card, a hole,
 * a forfeit, a recorded bracket winner). Asked when the event's answer to "who keeps the card" is changed, to leave a
 * round with scores alone (`setEventScoreKeeping`). Not read on a screen's every load.
 */
export async function roundsWithResultIn(eventId: string): Promise<Set<string>> {
  const [stages, cards, teamCards, matches, bracketWinners] = await Promise.all([
    prisma.stage.findMany({ where: { eventId }, select: { id: true, type: true } }),
    prisma.scorecard.findMany({ where: { eventId }, select: { stageId: true } }),
    prisma.teamScorecard.groupBy({ by: ["stageId"], where: { eventId } }),
    prisma.match.findMany({
      where: { eventId },
      select: { id: true, eventId: true, stageId: true, round: true, playerAId: true, playerBId: true, holes: true, forfeitedBy: true },
    }),
    prisma.bracketWinner.count({ where: { eventId } }),
  ]);
  const matchCards = await prisma.matchScorecard.findMany({
    where: { matchId: { in: matches.map((m) => m.id) } },
    select: { eventId: true, matchId: true, slot: true, strokes: true },
  });
  return roundsWithResultsFrom({ stages, cards: [...cards, ...teamCards], matchCards, matches, bracketWinners });
}
