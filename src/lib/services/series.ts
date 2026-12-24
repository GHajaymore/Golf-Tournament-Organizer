import "server-only";
import { prisma } from "../db";
import { loadEventState } from "./tournament";
import { SEASON_LOCKED } from "../plans";
import { organizationAllows } from "./entitlements";
import { finishingPositions } from "./finish-order";
import { partnersPlaces, sidesFinish } from "./side-finish";
import { completedBefore, FLIGHT_OF_ONE_FROM, SIDES_SCORE_IN_A_SEASON_FROM } from "../domain/rule-dates";
import { cupResult } from "./cup";
import { isGuestStandIn } from "../domain/attendance";
import { isGuest } from "../domain/entry-standing";
import { cupFinishingPositions } from "../domain/cup";
import {
  seriesStandings,
  DEFAULT_POINTS_TABLE,
  type EventFinish,
  type SeriesConfig,
  type SeriesStanding,
} from "../domain/series";

/**
 * Reading a season out of the tournaments that make it up.
 *
 * The engine takes finishing positions; this is the part that works out what
 * a finishing position *is* for each format. A stroke-play round ranks on
 * strokes, a Stableford round on points, a round robin on match points — and
 * the standings for all three already exist, so this reads the order they
 * produce rather than recomputing anything.
 */

export interface SeriesView {
  id: string;
  name: string;
  description: string;
  pointsTable: number[];
  bestOf: number;
  minEvents: number;
  status: string;
  eventCount: number;
}

function parseTable(json: string): number[] {
  if (!json.trim()) return DEFAULT_POINTS_TABLE;
  try {
    const v = JSON.parse(json) as unknown;
    if (Array.isArray(v) && v.every((n) => typeof n === "number" && Number.isFinite(n))) {
      // An empty list is the default too. The standings have always read it
      // that way (`seriesStandings`); this is the screen that DESCRIBES the
      // table agreeing with the one that scores on it.
      return v.length ? (v as number[]) : DEFAULT_POINTS_TABLE;
    }
  } catch {
    // fall through
  }
  return DEFAULT_POINTS_TABLE;
}

function configOf(s: { pointsTable: string; bestOf: number; minEvents: number }): SeriesConfig {
  return { pointsTable: parseTable(s.pointsTable), bestOf: s.bestOf, minEvents: s.minEvents };
}

export async function seriesForOrg(organizationId: string): Promise<SeriesView[]> {
  const rows = await prisma.series.findMany({
    where: { organizationId },
    include: { _count: { select: { events: true } } },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
  });
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    pointsTable: parseTable(s.pointsTable),
    bestOf: s.bestOf,
    minEvents: s.minEvents,
    status: s.status,
    eventCount: s._count.events,
  }));
}

/**
 * The finishing order of one tournament, as the season should read it.
 *
 * Reuses the tournament's own standings rather than re-deriving a winner. Two
 * places computing "who won" is two places to disagree, and the leaderboard
 * an organizer published is the answer the season has to honour.
 *
 * Only members are returned. An entry with no roster link cannot be tracked
 * across a season — there is nothing to join it to next week — so it is
 * dropped rather than counted under a name that might belong to two people.
 */
export async function finishOrderFor(eventId: string): Promise<(EventFinish & { placed: number }) | null> {
  const state = await loadEventState(eventId);
  if (!state) return null;

  const memberByPlayer = new Map(
    state.players.filter((p) => p.memberId).map((p) => [p.id, p.memberId as string]),
  );

  /**
   * How this tournament finished — the same answer the honours board gets.
   *
   * Two things were wrong here and both now live in `finishingPositions`.
   *
   * ONLY PLAYERS WHO RETURNED SOMETHING. A no-show has `ranked: false` and a
   * rank of 0, and that rank was carried straight into `pointsForRank`, which
   * is 1-based. `table[rank - 1]` is then `table[-1]` — undefined, so nothing
   * for the first slot — and the loop walks FORWARD from there into `table[0]`,
   * the winner's points. Three non-returners tied at rank 0 therefore scored
   * sixty each, above the player who actually finished fourth on fifty-five,
   * and each banked a `played` towards `minEvents`. A twenty-player
   * hand-scored event handed all twenty members 34.7 points for a round the
   * app does not even rank.
   *
   * AND A KNOCKOUT IS DECIDED BY ITS DRAW. Neither branch could see one: a
   * knockout has no points, so every player sat on zero and sorted by seed,
   * which is handicap order. The season table scored the whole field in
   * handicap order — and after the filter above, scored nobody at all, since
   * a player whose only golf was in the bracket has `played` of 0.
   */
  // A TEAM CUP is decided by its own result (`cupResult`), not by standings
  // it has none of: the winning team's players share first, the other team's
  // the place after them, a halved cup everybody first (2026-10-30).
  const cup = await cupResult(eventId);
  // A PAIRS EVENT is decided by its sides (`sidesFinish`), and partners hold their side's place: it gave its winners no
  // points at all. One completed before the line keeps the season it was part of (`SIDES_SCORE_IN_A_SEASON_FROM`).
  const sides = cup || completedBefore(state.event, SIDES_SCORE_IN_A_SEASON_FROM) ? null : await sidesFinish(state);
  const ordered = cup ? cupFinishingPositions(cup) : sides ? partnersPlaces(sides.sides) : finishingPositions(state);

  // B46: a guest who stood in through Replace holds a place but scores no individual season points.
  const attendance = await prisma.roundAttendance.findMany({ where: { eventId }, select: { playerId: true, decidedBy: true } });
  const decidedBy = new Map<string, string[]>();
  for (const a of attendance) decidedBy.set(a.playerId, [...(decidedBy.get(a.playerId) ?? []), a.decidedBy]);
  const guestIds = new Set(state.players.filter((p) => isGuest(p)).map((p) => p.id));
  const finishers = ordered
    .filter((o) => memberByPlayer.has(o.playerId))
    .map((o) => ({
      memberId: memberByPlayer.get(o.playerId)!,
      name: o.name,
      rank: o.rank,
      standIn: isGuestStandIn(guestIds.has(o.playerId), decidedBy.get(o.playerId) ?? []),
    }));

  // `placed` is everybody who holds a finishing place, roster record or not:
  // what separates "we could not track them" from "they did not finish".
  return { eventId, eventName: state.event.name, finishers, placed: ordered.length, placesKept: !completedBefore(state.event, FLIGHT_OF_ONE_FROM) };
}

export interface SeriesTable {
  /** False when the club's plan does not include the season table. */
  allowed: boolean;
  /** Why not, in words a club can act on. Empty when allowed. */
  reason: string;
  series: SeriesView;
  events: Array<{ id: string; name: string; dates: string; counted: boolean }>;
  standings: SeriesStanding[];
  /** Entries that HELD A PLACE and were dropped because they had no roster link, so nothing is silently lost. */
  unlinked: number;
  /** Entries that hold no finishing place at all: a missed cut, a withdrawal, no card returned. */
  unplaced: number;
}

/**
 * A season's table.
 *
 * Only finished tournaments count. A round in progress has a leaderboard that
 * changes every time a card comes in, and letting that move the order of merit
 * would show players a season position that reverses itself an hour later.
 */
export async function seriesTable(seriesId: string): Promise<SeriesTable | null> {
  const series = await prisma.series.findUnique({
    where: { id: seriesId },
    include: { events: { orderBy: { createdAt: "asc" } } },
  });
  if (!series) return null;

  /**
   * THE PAID FEATURE, GATED WHERE THE NUMBERS ARE BUILT.
   *
   * `seasonStandings` has been sold by `upgradeBenefits` since it was written
   * and given away by this screen since it shipped: the nav carries a "Season
   * standings" item with no plan check, and the only thing that ever read the
   * flag was a per-event service nothing called, since deleted.
   *
   * Here rather than on the page, and that deleted service put the reason
   * best: an unpaid club must not be able to read the numbers out of the
   * RESPONSE either. A caller trusted to hide rows it was handed is a caller
   * that will one day forget to.
   */
  if (!(await organizationAllows(series.organizationId, "seasonStandings"))) {
    const locked = configOf(series);
    return {
      allowed: false,
      reason: SEASON_LOCKED,
      // The season's own identity is not the paid part — a club may see that
      // it has one and what it is called. The STANDINGS are what is withheld,
      // and they are withheld from the response rather than from the screen.
      series: {
        id: series.id,
        name: series.name,
        description: series.description,
        pointsTable: locked.pointsTable,
        bestOf: series.bestOf,
        minEvents: series.minEvents,
        status: series.status,
        eventCount: series.events.length,
      },
      events: [],
      standings: [],
      unlinked: 0,
      unplaced: 0,
    };
  }

  const finished = series.events.filter((e) => e.status === "completed");

  // Each event is a full loadEventState (~13 queries); a serial await per event
  // made the season order-of-merit a waterfall that grew with the season (a
  // ten-event season was ~140 queries end to end). The events are independent,
  // so resolve them in parallel and fold in array order — the standings are
  // sorted afterwards, so order here only needs to be deterministic.
  const resolved = await Promise.all(
    finished.map(async (e) => {
      const f = await finishOrderFor(e.id);
      if (!f) return null;
      const entered = await prisma.player.count({ where: { eventId: e.id, status: "confirmed" } });
      return { f, entered };
    }),
  );

  const finishes: EventFinish[] = [];
  /**
   * TWO REASONS AN ENTRY IS NOT IN THE TABLE, AND THEY ARE NOT ONE NUMBER.
   *
   * This was `entered - finishers`, printed under "have no roster record, so
   * they aren't tracked across the season". Drawn for the first time with a
   * real championship in it (2026-10-13), it read "12 entries have no roster
   * record" over a field entered whole from the roster: the twelve were the
   * members who missed the cut. Everybody the season does not score was being
   * blamed on the roster — a missed cut, a withdrawal, a card never returned.
   *
   * A place with no roster record is something the club can PUT RIGHT (link
   * the entry on Members). No place at all is just what happened.
   */
  let unlinked = 0;
  let unplaced = 0;
  for (const r of resolved) {
    if (!r) continue;
    unlinked += Math.max(0, r.f.placed - r.f.finishers.length);
    unplaced += Math.max(0, r.entered - r.f.placed);
    finishes.push(r.f);
  }

  const config = configOf(series);
  return {
    allowed: true,
    reason: "",
    series: {
      id: series.id,
      name: series.name,
      description: series.description,
      pointsTable: config.pointsTable,
      bestOf: series.bestOf,
      minEvents: series.minEvents,
      status: series.status,
      eventCount: series.events.length,
    },
    events: series.events.map((e) => ({
      id: e.id,
      name: e.name,
      dates: e.dates,
      counted: e.status === "completed",
    })),
    standings: seriesStandings(finishes, config),
    unlinked,
    unplaced,
  };
}
