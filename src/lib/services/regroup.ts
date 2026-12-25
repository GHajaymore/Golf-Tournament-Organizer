import { COURSE_REF, countbackCardsFor } from "./course-resolution";
import { playedOnBy } from "./courses";
import { rosterTeeId, flightTeeByPlayer, cardParOf, teesForRoster, TEE_CARD } from "./handicaps";
import "server-only";
import { prisma } from "../db";
import { enteredCardCount, lockEventFirst, redrawRefusalFor, redrawRefusalUnderLock } from "./round-cards";
import { cardKey } from "../domain/save-order";
import { blankCardFrom, cardsLeaveTheirNumber, nobodyWroteOn } from "./save-order";
import { formGroups, roundRobinSchedule } from "../domain";
import { nextRoundFlights, roundHasSomethingToCutOn, roundRobinCutOutcome, type CutOutcome, type CutTie } from "../domain/cut";
import type { Prisma, Stage as DbStage, Player as DbPlayer } from "@prisma/client";
import { cutRuleOf, cutFeederOf, cutIsMadeByTheDraw, tableCutGivesCards, cutCannotBeMade, tableCutWaits } from "../domain/cut-ready";
import { flightsPlayedIn } from "../domain/flights-then";
import { isLeaguePointsSystem } from "../domain/league-meeting";
import { drawSideMatches, sideCutOutcome, sidesToDraw } from "./draw-sides";
import { matchResultStored } from "../domain/committee-figure";
import { storedMatchIsOver } from "../domain/match";
import { applyStrokeCut, recordStrokeCut, strokeCutJudged, type StrokeCutMade } from "./stroke-cut";
import type { FormationRule, FlightConfig, Player as DomainPlayer } from "../domain";
import { needsTeams } from "../formats";
import { generatesPairings, isPlayingRound, seededFromQualifiers } from "../stage-types";
import { courseHandicapMap } from "../domain";
import { chainRoundStandings, scoringFrom, parseMatchTiebreakers, roundRobinStages, type StartedMatch } from "./tournament";
import { withMatchStarts } from "./match-start";
import { freezeRoundHandicaps } from "./round-handicap";
import { holesPlayed } from "../domain/handicap";
import { lowerIndexAfter, type LowerIndexAfter } from "../domain/lower-index";
import { roundKicker, roundLabel } from "../domain/round-label";
import { eighteenHoleFigure } from "../domain/stored-index";
import { forgetTableCutsFrom, madeTheCutAndLeft, recordTableCut } from "./cut-record";
import { cupLineupHoldsFlights, cupMoveRefusal } from "./cup-lineup";
import { carryPrizeLines } from "./prize-lines-follow-a-flight";
import type { PrizeLinesMoved } from "../domain/prize-line";
import type { LockRefusal } from "./tournament-status";
import type { LockDb } from "./tournament-facts";

/**
 * Re-form flights for an event from its confirmed players using the stored rule
 * and flight configuration, then regenerate the round-robin schedule (empty
 * matches) for every Round Robin stage that doesn't have a cut line — a
 * tournament can sequence more than one round, and each gets its own full
 * round-robin among the same flights. Stages with a cut line are left empty
 * here; they're built by generateNextRound once the previous round's results
 * decide who advances.
 *
 * It replaces the single players' round-robin matches, since roster and rule changes
 * invalidate the schedule. `regenGroups` asks first with the number and is refused once
 * one of them is played or conceded (`told`); a round of sides keeps its matches.
 */
/**
 * How many real results this event already holds, anywhere.
 *
 * The number that decides whether a destructive organizer action asks first.
 * It counts results rather than reading `Event.status`, because status is a
 * label an organizer sets by hand — a tournament can be 83% played and still
 * say "draft" if nobody pressed Launch. Actual scores cannot be forgotten
 * about.
 *
 * IT USED TO COUNT ONLY ROUND ROBIN MATCHES, and returned 0 the moment an
 * event had no Round Robin stage. So for a medal, a knockout, a team event or
 * a bracket the "this will destroy results" confirmation never appeared at
 * all: `applyManualCount` moved players who had returned certified cards to
 * the waitlist, emailed them about it, dropped their scores from the board and
 * re-ranked the field, without asking. The guard was not weak — it was blind
 * to most of the app.
 *
 * `enteredCardCount` already unions every place a score can live (stroke,
 * team and match cards, plus hole results on the Match itself, which store no
 * strokes at all). Asking it about the whole event is the same question these
 * callers were always trying to ask.
 */
export async function scoredMatchCount(eventId: string): Promise<number> {
  return enteredCardCount(eventId);
}

/**
 * Repair one player's pairings after they have been moved between flights.
 *
 * Moving a player used to change nothing but a foreign key. The round-robin
 * matches drawn for the old flight stayed exactly where they were, so the
 * player still had a full card of matches against a flight they were no longer
 * in — and none at all against the flight they had joined. The flight standings
 * then showed them in one flight with results earned in another, and the
 * players who *were* in their new flight were a match short each, for good.
 * Nothing warned about any of it; the counts still added up.
 *
 * Surgical on purpose. Only matches involving this player are touched, so
 * every other pairing in both flights keeps its result. The moved player's own
 * results are discarded, because they were played against opponents this
 * player is no longer scheduled to meet — that is the one thing a move cannot
 * preserve, and the caller confirms it first.
 *
 * Round numbers are chosen per stage as the first round in which neither side
 * is already playing, so nobody ends up in two matches at once.
 */
export async function repairPlayerPairings(
  eventId: string,
  playerId: string,
  /**
   * B145: a MOVE made in the same transaction as the repair, so a busy lock refuses it whole: nothing is written and the
   * retry starts from the same place. `from` is the flight they leave (its captaincy is cleared); null when they had none.
   */
  move?: { groupId: string; from: string | null },
): Promise<{ ok: false; error: string } | null> {
  const found = await prisma.player.findFirst({
    where: { id: playerId, eventId },
    select: { id: true, groupId: true, status: true },
  });
  if (!found) return null;
  const player = move ? { ...found, groupId: move.groupId } : found;
  const applyMove = async (db: Pick<typeof prisma, "player" | "group">) => {
    if (!move) return;
    await db.player.update({ where: { id: playerId }, data: { groupId: move.groupId } });
    // They cannot captain a flight they have left (scoped to the flight they came FROM).
    if (move.from) {
      await db.group.updateMany({ where: { id: move.from, eventId, captainId: playerId }, data: { captainId: null } });
      await db.group.updateMany({ where: { id: move.from, eventId, viceCaptainId: playerId }, data: { viceCaptainId: null } });
    }
  };

  const stages = await prisma.stage.findMany({
    where: { eventId, type: "Round Robin" },
    orderBy: { position: "asc" },
  });
  // The same three exclusions regenerateGroupsAndSchedule applies: a cut-gated
  // round is drawn from results it doesn't have yet, a team round is played
  // side against side, and a medal round has no opponents at all.
  const drawable = stages.filter(
    (s) => !s.cutEnabled && !needsTeams(s.format) && generatesPairings(s.type),
  );
  // A move is refused, under the same lock it is written in, while he is in a cup's lineup (H10 F3: a match with both its
  // sides on one team is counted for nobody). Returned in words, as a busy lock is.
  const heldInLineup = async (tx: LockDb): Promise<{ ok: false; error: string } | null> => {
    const says = move ? await cupMoveRefusal(tx, eventId, playerId, move.groupId) : null;
    return says ? { ok: false, error: says } : null;
  };
  if (drawable.length === 0) {
    if (!move) return null;
    return prisma.$transaction(async (tx) => {
      await lockEventFirst(tx, eventId);
      const held = await heldInLineup(tx);
      if (held) return held;
      await applyMove(tx);
      return null;
    });
  }

  const flightMates =
    player.groupId && player.status === "confirmed"
      ? await prisma.player.findMany({
          where: { eventId, groupId: player.groupId, status: "confirmed", id: { not: playerId } },
          orderBy: { seed: "asc" },
          select: { id: true },
        })
      : [];

  return prisma.$transaction(async (tx) => {
    await lockEventFirst(tx, eventId); // LOCK ORDER (B140): Event before any Match row, as the redraws do.
    const held = await heldInLineup(tx);
    if (held) return held;
    await applyMove(tx);
    for (const stage of drawable) {
      await tx.match.deleteMany({
        where: {
          eventId,
          stageId: stage.id,
          OR: [{ playerAId: playerId }, { playerBId: playerId }],
        },
      });

      if (!player.groupId || flightMates.length === 0) continue;

      // Rounds already spoken for, per opponent, so a repaired match never
      // double-books either side.
      const rest = await tx.match.findMany({
        where: { eventId, stageId: stage.id },
        select: { round: true, playerAId: true, playerBId: true },
      });
      const busy = new Map<string, Set<number>>();
      const mark = (id: string, r: number) => {
        const set = busy.get(id) ?? new Set<number>();
        set.add(r);
        busy.set(id, set);
      };
      for (const m of rest) {
        mark(m.playerAId, m.round);
        mark(m.playerBId, m.round);
      }

      const emptyHoles = JSON.stringify(new Array(holesPlayed(stage.holes)).fill(null));
      for (const mate of flightMates) {
        let round = 1;
        while (busy.get(playerId)?.has(round) || busy.get(mate.id)?.has(round)) round += 1;
        mark(playerId, round);
        mark(mate.id, round);
        await tx.match.create({
          data: {
            eventId,
            stageId: stage.id,
            groupId: player.groupId,
            round,
            playerAId: playerId,
            playerBId: mate.id,
            holes: emptyHoles,
          },
        });
      }
    }
    return null;
  });
}

/**
 * WHAT PLACING THIS ONE PLAYER WOULD DISCARD (B152): the results on their own matches in the Round Robin stages
 * `repairPlayerPairings` redraws. The repair deletes only THIS player's matches there, so this is the one place that knows
 * what a placement throws away. Zero for every stroke or Stableford event (no drawable Round Robin stage: the repair writes
 * `groupId` and nothing else), which is why a placement there asks nothing of the event's other cards.
 */
export async function resultsTheRepairDiscards(eventId: string, playerId: string): Promise<number> {
  const stages = await prisma.stage.findMany({ where: { eventId, type: "Round Robin" }, select: { id: true, cutEnabled: true, format: true, type: true } });
  const drawable = stages.filter((s) => !s.cutEnabled && !needsTeams(s.format) && generatesPairings(s.type)).map((s) => s.id);
  if (drawable.length === 0) return 0;
  const mine = await prisma.match.findMany({
    where: { eventId, stageId: { in: drawable }, OR: [{ playerAId: playerId }, { playerBId: playerId }] },
    select: { holes: true, forfeitedBy: true, _count: { select: { matchScorecards: true } } },
  });
  return mine.filter((m) => matchResultStored(m) || m._count.matchScorecards > 0).length;
}

/**
 * A round of single players' matches that making the flights again removes: what the flights' own matches are, and the
 * matches of a round that waits for a cut, whose field the new flights change. NOT a round of sides: its matches are drawn
 * from its sides, on Teams & pairs, and no flight changes one. They used to go too, twelve at a press, and nothing drew
 * them again (review of #1780, item 4).
 */
const redrawnWithTheFlights = (s: { type: string; format: string }): boolean => s.type === "Round Robin" && !needsTeams(s.format);

/** What making the flights again would remove, before anybody is asked: the first of those rounds with a result, or how many matches. */
export async function matchesTheFlightsReplace(eventId: string): Promise<{ played: string } | { existing: number; drawnLater: string[] }> {
  const stages = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, format: true, cutEnabled: true } });
  const redrawn = stages.filter(redrawnWithTheFlights);
  for (const s of redrawn) {
    const played = await redrawRefusalFor(eventId, s.id);
    if (played) return { played };
  }
  const drawn = await prisma.match.findMany({ where: { eventId, stageId: { in: redrawn.map((s) => s.id) } }, select: { stageId: true } });
  const later = redrawn.filter((s) => s.cutEnabled && drawn.some((m) => m.stageId === s.id));
  return { existing: drawn.length, drawnLater: later.map((s) => roundLabel(stages, s.id)) };
}

export async function regenerateGroupsAndSchedule(
  eventId: string,
  /**
   * How many drawn matches the person was told would go. Given, the press is refused over a result, and asked again if more
   * are drawn by now; both under the lock, where a tap or a colleague's draw in flight has been waited for. Not given, the
   * caller has asked its own question (`applyManualCount`).
   */
  told?: number,
): Promise<{ played: string } | { existing: number } | { prizes: PrizeLinesMoved } | LockRefusal | null> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF });
  if (!event) return null;

  const formationRule = event.formationRule as FormationRule;
  const config: FlightConfig = {
    mode: (["auto", "count", "perFlight"].includes(event.flightMode)
      ? event.flightMode
      : "auto") as FlightConfig["mode"],
    value: event.flightValue > 0 ? event.flightValue : undefined,
  };

  /**
   * EVERY CONFIRMED PLAYER, AND DELIBERATELY NOT JUST THE ONES IN THIS WEEK.
   *
   * A flight is a SEASON-LONG DIVISION, drawn on handicap, and `Player.groupId`
   * is an event-level column to match. `RoundAttendance` is per round. A player
   * is in Division A whether or not they are playing on Thursday, and redrawing
   * the divisions around who replied would move people between divisions week
   * to week — which is not a thing a golf club does, and would make a season
   * table meaningless.
   *
   * Ajay's ruling, 2026-09-21, asked directly: "I am not sure if flights are
   * based on the weekly opt in/out so use what the standard golf clubs uses.
   * but yes for foursomes/teesheets."
   *
   * THE WEEKLY DRAW IS THE OTHER SCREEN AND ALREADY DOES THIS. `/foursomes`
   * resolves attendance and filters before it draws —
   * `field = state.confirmed.filter((p) => inIds.has(p.id))` — so the tee sheet
   * and the pairings come from who is in, and `teeSheetDrift` flags a PUBLISHED
   * sheet that has gone out of step with the field since.
   *
   * Written down because the absence of `attendance` in this file reads like an
   * oversight and is the opposite: it was nearly "fixed" on the day this note
   * was added.
   */
  const confirmed = await prisma.player.findMany({
    where: { eventId, status: "confirmed" },
    orderBy: { seed: "asc" },
  });

  // Flights must be balanced on the same number the round is scored on.
  // This built its players from the raw stored handicap while scoring used a
  // Course Handicap — so a handicap-balanced draw was balanced on indexes,
  // and over nine holes it was balanced on doubled ones. Both are the same
  // mistake as using an index where a Course Handicap belongs, and neither
  // shows a symptom: the flights just come out subtly uneven.
  const [allStages, tees] = await Promise.all([
    prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" } }),
    prisma.tee.findMany({
      where: { course: playedOnBy(eventId) },
      include: TEE_CARD,
      orderBy: [{ position: "asc" }],
    }),
  ]);
  const activeHoles = holesPlayed(allStages.filter((s) => isPlayingRound(s.type))[0]?.holes);
  // The par is the CARD's (`cardParOf`), as every other builder of a rating reads it: the one the tournament is scored on.
  const teeRatings = new Map(
    teesForRoster(tees, event).map((t) => [t.id, { courseRating: t.courseRating, slopeRating: t.slopeRating, par: cardParOf(t) }]),
  );
  // The flight a player is being moved BETWEEN decides their tees under the
  // `flight` policy, so the balance this screen shows has to use them.
  const flightTee = await flightTeeByPlayer(eventId);
  /**
   * EVENT-LEVEL ON PURPOSE, AND THIS IS THE ONE EXEMPTION.
   *
   * Every other caller that once resolved a tee event-wide now goes through
   * `roundCourseHandicaps`, which walks match → round → event and scopes each
   * rung to the course being played. This one does not, and must not: it
   * balances FLIGHTS over a CHAIN of qualifying rounds, which has no single card
   * to be resolved per round, and `activeHoles` above reads the first playing
   * round for the same reason. Flighting, seeding and the draw are deliberately
   * roster-level questions. Only where a CARD is priced does the round's
   * answer win.
   *
   * `week-view.ts` documents the identical exemption for its match tiebreaks.
   * CLAUDE.md names both. If a third appears, it wants writing down there rather
   * than assuming; the guard in `handicap-wiring.test.ts` lists these two and
   * will fail on a new one.
   */
  const courseHcp = courseHandicapMap(
    confirmed.map((p) => ({ ...p, flightTeeId: flightTee.get(p.id) ?? null })),
    teeRatings,
    rosterTeeId(tees, event),
    activeHoles,
    event?.teePolicy ?? "own",
  );

  const domainPlayers: DomainPlayer[] = confirmed.map((p) => ({
    id: p.id,
    name: p.name,
    handicap: courseHcp.get(p.id) ?? p.handicap,
    seed: p.seed,
  }));
  const groups = formGroups(domainPlayers, formationRule, config);

  const rrStages = allStages.filter(redrawnWithTheFlights);

  /**
   * The groups that already exist, so they can be REUSED rather than replaced.
   *
   * `Match.groupId` is `NOT NULL ON DELETE CASCADE`, so deleting a Group takes
   * every match hanging off it with no further mention. This function was
   * careful to scope its own match delete to the Round Robin stages — and then
   * `group.deleteMany({ where: { eventId } })` threw that care away: it wiped
   * every match in the EVENT, including a played Single Match Stage final and a
   * bracket's third-place play-off, with their scorecards. No prompt, no audit
   * row, nothing left to notice afterwards.
   *
   * `generateCutRound` already solves exactly this by keeping group rows and
   * only creating what it lacks. Same approach here.
   */
  /**
   * FLIGHTS ONLY — `stageId: null`. A carrier is not a flight and must never
   * be reused as one.
   *
   * This read every Group in the event, and the loop below reuses `existing[i]`
   * BY INDEX and renames it in place. Carriers are created at `maxPos + 1`, so
   * they sit past the flights and are safe only while the flight count never
   * grows past them. Grow the field and regenerate, and index `i` walks onto
   * one: measured on 2026-09-15 against real rows, a play-off carrier called
   * "Match Play {em dash} Round 2" was renamed to "C", given two players, and
   * left holding both a round-robin fixture and a Single Match Stage final.
   *
   * The renaming is the damage rather than the reuse. That name WAS the
   * carrier's identity, so the next "Generate Round 2" could not find it and
   * would create a second row beside it — splitting that round's matches
   * across two groups, which is the failure both carrier call sites carry
   * comments about and neither was able to prevent.
   */
  const existing = await prisma.group.findMany({
    where: { eventId, isCarrier: false },
    orderBy: { position: "asc" },
    select: { id: true },
  });

  return prisma.$transaction(async (tx) => {
    await lockEventFirst(tx, eventId); // LOCK ORDER (B140): Event before any Match row, as the redraws do.
    // In a cup the flights are the teams, and its lineup is picked from them (H10 F3): never drawn again under one.
    const cupHolds = await cupLineupHoldsFlights(tx, eventId, "make the flights again");
    if (cupHolds) return { played: cupHolds };
    if (told !== undefined) {
      for (const s of rrStages) {
        const played = await redrawRefusalUnderLock(tx, eventId, s.id);
        if (played) return { played };
      }
      const existing = await tx.match.count({ where: { eventId, stageId: { in: rrStages.map((s) => s.id) } } });
      if (existing > told) return { existing };
    }
    // The flights take their plain names back below, and a prize line is tied to its flight by the name alone. Read first.
    const spare = existing.slice(groups.length).map((g) => g.id);
    const staying = spare.length === 0 ? [] : await tx.match.findMany({
      where: { groupId: { in: spare }, stageId: { notIn: rrStages.map((s) => s.id) } }, select: { groupId: true }, distinct: ["groupId"],
    });
    const prizes = await carryPrizeLines(tx, eventId, { staying: staying.map((m) => m.groupId) }, "make the flights again");
    if ("ok" in prizes) return prizes;
    if (rrStages.length) {
      await tx.match.deleteMany({ where: { eventId, stageId: { in: rrStages.map((s) => s.id) } } });
      // A cut taken on those matches was taken on nothing that is still here.
      await forgetTableCutsFrom(tx, eventId, rrStages.map((s) => s.id));
    }
    await tx.player.updateMany({ where: { eventId }, data: { groupId: null } });

    const groupIdByEngineId = new Map<string, string>();
    for (let i = 0; i < groups.length; i += 1) {
      const g = groups[i];
      const reuse = existing[i]?.id;
      let groupId: string;
      if (reuse) {
        // Renamed and repositioned in place. Any match still pointing here
        // belongs to a stage this function does not touch, and survives.
        await tx.group.updateMany({
          where: { id: reuse, eventId },
          data: { name: g.name, position: i },
        });
        groupId = reuse;
      } else {
        const created = await tx.group.create({ data: { eventId, name: g.name, position: i } });
        groupId = created.id;
      }
      groupIdByEngineId.set(g.id, groupId);
      if (g.playerIds.length) {
        await tx.player.updateMany({
          where: { id: { in: g.playerIds } },
          data: { groupId },
        });
      }
    }

    /**
     * Surplus groups, and only the ones nothing is still using.
     *
     * A shrinking field leaves spare rows. They are worth removing so the
     * screens do not show an empty flight — but a row still referenced by a
     * match on some other stage is load-bearing, and deleting it is the very
     * cascade this change exists to stop. Left in place rather than risk it;
     * an empty flight is a cosmetic problem, a deleted final is not.
     */
    /**
     * A captain who is no longer in the flight they captain is not its captain.
     *
     * Every `groupId` was nulled above and reassigned from the new draw, while
     * the Group rows — and their `captainId` / `viceCaptainId` — were reused in
     * place. So a reshuffle that moved somebody left the flight they came from
     * still naming them, on the grouping screen and in the flight's own
     * availability panel.
     *
     * Cleared per flight rather than wholesale: an appointment that SURVIVES
     * the reshuffle is still the organizer's decision and is kept. Only the
     * ones the new draw contradicts are dropped.
     */
    for (const [, groupId] of groupIdByEngineId) {
      const members = await tx.player.findMany({
        where: { eventId, groupId },
        select: { id: true },
      });
      const ids = new Set(members.map((m) => m.id));
      const g = await tx.group.findFirst({
        where: { id: groupId, eventId },
        select: { captainId: true, viceCaptainId: true },
      });
      if (!g) continue;
      const data: { captainId?: null; viceCaptainId?: null } = {};
      if (g.captainId && !ids.has(g.captainId)) data.captainId = null;
      if (g.viceCaptainId && !ids.has(g.viceCaptainId)) data.viceCaptainId = null;
      if (Object.keys(data).length) {
        await tx.group.updateMany({ where: { id: groupId, eventId }, data });
      }
    }

    const surplus = existing.slice(groups.length).map((g) => g.id);
    if (surplus.length) {
      const stillUsed = await tx.match.findMany({
        where: { groupId: { in: surplus } },
        select: { groupId: true },
        distinct: ["groupId"],
      });
      const keep = new Set(stillUsed.map((m) => m.groupId));
      const removable = surplus.filter((id) => !keep.has(id));
      if (removable.length) {
        await tx.group.deleteMany({ where: { id: { in: removable }, eventId } });
      }
    }

    for (const rrStage of rrStages) {
      // Cut-gated stages are built separately (generateCutRound), once the
      // preceding round's real results decide who's still in the field.
      if (rrStage.cutEnabled) continue;
      // A team round is played side against side, so pairing its players
      // individually would fill it with matches nobody plays — and they would
      // count toward the standings. Its matches come from generateTeamMatches
      // on the Teams screen, once the sides are drawn.
      if (needsTeams(rrStage.format)) continue;
      // A medal round has no opponents. Drawing pairings for it produced
      // matches nobody played, which could still be scored and would then
      // count toward the standings — the same failure the team skip above
      // exists to prevent.
      if (!generatesPairings(rrStage.type)) continue;
      const emptyHoles = JSON.stringify(new Array(holesPlayed(rrStage.holes)).fill(null));
      for (const g of groups) {
        const dbGroupId = groupIdByEngineId.get(g.id)!;
        const schedule = roundRobinSchedule(g.playerIds);
        for (const pairing of schedule) {
          await tx.match.create({
            data: {
              eventId,
              stageId: rrStage.id,
              groupId: dbGroupId,
              round: pairing.round,
              playerAId: pairing.aId,
              playerBId: pairing.bId,
              holes: emptyHoles,
            },
          });
        }
      }
    }
    return { prizes };
  });
}

/**
 * Build a single cut-gated round from the previous round's results.
 *
 * Separate from the global "Generate flights" reset (regenerateGroupsAndSchedule)
 * because it depends on real scores that only exist once the prior round is
 * played, and it touches only this stage's own data — every other round's is
 * left alone.
 *
 * The cut chains across a format boundary. The field entering the round is the
 * standings after the last Round Robin played before it, so a stroke-play final
 * can be cut from match-play qualifying. What the round is *built as* then
 * follows its own type:
 *
 *   - a round that draws pairings (Round Robin) gets a schedule. A per-flight
 *     cut keeps its flights; an overall cut ranked everyone against everyone and
 *     its survivors land unevenly across the old flights — a flight can be left
 *     with one player, whose round robin is silently no matches — so it reforms
 *     the field into fresh balanced flights (see nextRoundFlights). Reforming
 *     reuses the existing flight rows rather than recreating them, because a
 *     Group's matches cascade-delete with it (schema onDelete: Cascade) and the
 *     played rounds must survive; everyone the cut removed is detached so a
 *     reused row never carries a cut player into the reformed field.
 *
 *   - a round that draws no pairings (Stroke Play / medal) gets an empty,
 *     playable card for each survivor, and none for anyone cut — so the field
 *     of the round is exactly who advanced. Points are not carried across the
 *     boundary (see carryUnitsCompatible); the advancement is what chains.
 */
/**
 * Why a round could not be built, when it could not be.
 *
 * This returned `void`, so every refusal below was a bare `return` and the
 * screen showed a spinner, then the same empty round, with nothing said. The
 * one that matters is `no-results`: it is the difference between "nothing
 * happened" and "I did not silently advance your sixteen lowest handicaps".
 */
export type CutRoundResult =
  | { ok: true }
  | { ok: false; reason: "no-stage" }
  | { ok: false; reason: "no-prior-round" }
  | { ok: false; reason: "no-results"; roundName: string }
  | { ok: false; reason: "no-pairings"; survivors: number }
  /** A tie for the last place the cut's rule leaves to the committee, not yet recorded (J31). */
  | { ok: false; reason: "cut-tie"; undecided: CutTie[]; names: Map<string, string> }
  /** A score arrived while the draw waited for the event's lock: nothing is drawn, said in the redraw rule's words. */
  | { ok: false; reason: "played"; error: string }
  /** The cut cannot be made now, or between these two rounds at all (ruling 7): said in words where it was pressed. */
  | { ok: false; reason: "cut-waits"; error: string }
  | { ok: false; reason: "seeded-not-generated" }
  /** The round already has matches: drawing it again removes them, so the press asks first, with the number (H7 F1). */
  | { ok: false; reason: "drawn"; existing: number };

export async function generateCutRound(
  eventId: string,
  stageId: string,
  /** The matches already drawn may be replaced: what the organizer answered, never assumed. */
  replace: boolean,
): Promise<CutRoundResult> {
  const stage = await prisma.stage.findUnique({ where: { id: stageId } });
  // Any round the field plays can be cut into, not only a Round Robin. The cut
  // that qualifies a match-play field into a stroke-play final crosses a format
  // boundary, and keying this off "Round Robin" alone made that impossible.
  if (!stage || stage.eventId !== eventId || !isPlayingRound(stage.type)) {
    return { ok: false, reason: "no-stage" };
  }

  /**
   * A bracket is seeded, not generated.
   *
   * Its field is the event's qualifiers and its results live on the bracket —
   * so nothing below applies to it. But a Bracket Stage IS a playing round and
   * draws no pairings, which put it straight into the branch that hands every
   * survivor an empty stroke-play scorecard. That fabricated a card per player
   * for a round nobody scores that way, and each one added eighteen holes to
   * their `holesOwed`, so the board reported a field owing scores for a
   * knockout.
   *
   * It was doing that off a cut the bracket never applied, too: the draw reads
   * the EVENT's qualification settings, so "Top 8 advance" on the round went
   * into the published rules sheet while the engine seeded two per flight.
   */
  if (seededFromQualifiers(stage.type)) {
    return { ok: false, reason: "seeded-not-generated" };
  }

  const onCards = stage.cutEnabled ? await makeTheCutOnCards(eventId, stage) : null;
  if (onCards) return onCards;

  const [event, allStages, entered, allMatches, groups, venues, handicapRows] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF }),
    prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" } }),
    prisma.player.findMany({ where: { eventId }, orderBy: { seed: "asc" } }),
    prisma.match.findMany({ where: { eventId } }),
    // Flights only, for the same reason as `regenerateGroupsAndSchedule`
    // above: `groups[i]` is indexed into below to pick a row for a rebuilt
    // flight, and a carrier landing at that index would be given players and
    // this round's matches. Milder than the other one — nothing is renamed
    // here, so the carrier's identity survives — but a match bucket is still
    // not a division of the field.
    prisma.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" } }),
    // The tournament's venues, so the cut decides each halved match on the
    // card it was played on (J26), as the leaderboard does.
    prisma.course.findMany({ where: { ...playedOnBy(eventId) } }),
    prisma.roundHandicap.findMany({ where: { eventId } }),
  ]);
  if (!event) return { ok: false, reason: "no-stage" };
  const ofSides = needsTeams(stage.format);
  const label = roundKicker(stage.description, roundLabel(allStages, stage.id));
  if (ofSides) {
    const says = sidesNotDrawnHere(event, stage, label);
    if (says) return { ok: false, reason: "cut-waits", error: says };
  }
  const confirmed = entered.filter((p) => p.status === "confirmed");
  const domainPlayers = await inTheTableCut(eventId, stage, allStages, entered);
  const scoring = scoringFrom(event);
  // Each match on its own venue's toughest holes (`countbackCardsFor`, J26):
  // the cut is taken on the standings the leaderboard shows, away weeks and all.
  const venueById = new Map(venues.map((c) => [c.id, c]));
  const countbackCard = countbackCardsFor(event, allStages, allMatches, (id) => venueById.get(id) ?? null);

  // The cut's own scope when it has one (`cutRuleOf`, the one reading of a
  // round's cut settings); a round with no cut groups flight by flight.
  const scope = stage.cutEnabled ? cutRuleOf(stage).scope : "perFlight";

  let survivorIds: Set<string>;
  let cutFrom: string | null = null;
  if (stage.cutEnabled) {
    const started = await withMatchStarts(eventId, event, allStages, allMatches);
    const cut = await roundRobinCutFrom(
      eventId,
      stage,
      allStages,
      started,
      domainPlayers,
      scoring,
      countbackCard,
      parseMatchTiebreakers(event.matchTiebreakers),
      lowerIndexAfter(allStages, handicapRows, entered),
    );
    if (!cut.ok) return cut;
    // Asked before the tie: with a match still to play, nobody is level yet.
    const waits = tableCutWaits(
      {
        label: roundKicker(cut.feeder.description, roundLabel(allStages, cut.feeder.id)),
        closed: cut.feeder.closedAt != null,
        toPlay: started.filter((m) => m.stageId === cut.feeder.id && m.round !== 0 && !storedMatchIsOver(m, m.startHole)).length,
      },
      { label, drawsPairings: generatesPairings(stage.type) },
    );
    if (waits) return { ok: false, reason: "cut-waits", error: waits };
    /**
     * A TIE FOR THE LAST PLACE IS SETTLED THE WAY THIS CUT SAYS (J31, 2026-11-06).
     *
     * This took the front of the table's list, so where the tie-breaks ran out
     * the last place went to whoever had entered first. Now the cut's own tie
     * rule decides it (`roundRobinCutOutcome`): everybody level on points goes
     * through, or the round is not drawn until the committee has recorded the
     * play-off or the draw by lot — refused rather than drawn with a pick, so
     * nobody in the tie is ever handed a round they did not win, or left out of
     * one they did.
     */
    if (cut.outcome.undecided.length > 0) {
      return {
        ok: false,
        reason: "cut-tie",
        undecided: cut.outcome.undecided,
        names: cut.names ?? new Map(domainPlayers.map((p) => [p.id, p.name])),
      };
    }
    cutFrom = cut.feeder.id;
    // The rule covers both axes — how many, and out of what. A per-flight cut
    // takes N from every flight rather than N from the tournament, which is the
    // difference between a bracket of eight and a bracket of two.
    survivorIds = cut.outcome.through;
  } else {
    survivorIds = new Set(confirmed.map((p) => p.id));
  }

  // A ROUND OF SIDES IS DRAWN SIDE AGAINST SIDE (H7 F1, 13 Dec 2026). Below, players are paired: run on a round of pairs it
  // deleted the pairs' matches and drew every player against every other, his own partner included.
  if (ofSides) {
    const inTheCut = new Set(domainPlayers.map((p) => p.id));
    const sides = await sidesToDraw(eventId, stage.id, label, cutFrom ? { feederId: cutFrom, through: survivorIds, inTheCut } : null);
    if ("refused" in sides) return { ok: false, reason: "cut-waits", error: sides.refused };
    const drawn = await drawSideMatches(eventId, stage, sides.ids, replace);
    if (!drawn) return { ok: true };
    return "played" in drawn ? { ok: false, reason: "played", error: drawn.played } : { ok: false, reason: "drawn", existing: drawn.existing };
  }

  /**
   * EACH PLAYER IN THE FLIGHT HE PLAYED THE ROUND BEFORE IN (H7 F3, 13 Dec 2026). The draw below can rewrite the flights, so
   * a second press started from what the first had left: two groups of five, the winner of each through, and pressed again
   * with nothing changed the two winners stood in one flight and one of them went out. Read off that round's matches, which
   * no draw of this one touches, the same press gives the same answer.
   */
  const playedIn = cutFrom ? flightsPlayedIn(allMatches, cutFrom, new Set(groups.map((g) => g.id))) : new Map<string, string>();
  const flightOf = (p: { id: string; groupId?: string | null }) => playedIn.get(p.id) ?? p.groupId ?? null;
  const survivorPlayers = domainPlayers.filter((p) => survivorIds.has(p.id)).map((p) => ({ ...p, groupId: flightOf(p) }));
  const holeCount = holesPlayed(stage.holes);

  // A stroke or medal round draws no pairings — the survivors advance into it
  // by each being given an empty, playable card. Non-survivors get none, so the
  // field of the round is exactly who the cut let through. Match points are not
  // carried here (see carryUnitsCompatible): the advancement is what chains.
  if (!generatesPairings(stage.type)) {
    const emptyStrokes = JSON.stringify(new Array(holeCount).fill(null));
    const played = await prisma.$transaction(
      async (tx) => {
        // LOCK ORDER (B140), then this round's cards (a hole typed on a blank card is an UPDATE, which waits for no Event
        // lock), then the redraw's rule asked again on what stands now (B134): a score saved while this waited is kept.
        await lockEventFirst(tx, eventId);
        await tx.$queryRaw`SELECT id FROM "Scorecard" WHERE "eventId" = ${eventId} AND "stageId" = ${stage.id} ORDER BY id FOR UPDATE`;
        const says = await redrawRefusalUnderLock(tx, eventId, stage.id);
        if (says) return says;
        // The cards dealt before leave their number on the round, and the ones dealt now start from it (A082, row 49): a card whose
        // score was taken off is dealt again too, and a save from before that, still on its way, must find a newer card. Held above.
        const dealtBefore = await tx.scorecard.findMany({ where: { eventId, stageId: stage.id }, select: { playerId: true, strokes: true, pickUpMarks: true, writeNo: true } });
        // A card dealt and never written on leaves nothing: dealt again, it is the same blank card, and its player's first score is a first score.
        const left = await cardsLeaveTheirNumber(
          tx,
          stage.id,
          dealtBefore.map((c) => ({ key: cardKey({ playerId: c.playerId }), writeNo: c.writeNo, blank: nobodyWroteOn({ strokes: c.strokes, marks: c.pickUpMarks }) })),
        );
        const from = (playerId: string) => blankCardFrom(left, cardKey({ playerId }), holeCount);
        await tx.scorecard.deleteMany({ where: { eventId, stageId: stage.id } });
        await tx.scorecard.createMany({
          data: survivorPlayers.map((p) => ({ eventId, stageId: stage.id, playerId: p.id, strokes: emptyStrokes, writeNo: from(p.id).writeNo, sends: from(p.id).sends })),
        });
        // Giving these cards out IS making the cut, so it is recorded with them.
        await recordTableCut(tx, eventId, stage.id);
        await keepTheIndexesOfTheCut(tx, eventId, cutFrom);
        return null;
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
    if (played) return { ok: false, reason: "played", error: played };
    return { ok: true };
  }

  // Reformed against the original players-per-flight, so a rebuilt flight comes
  // out a familiar size rather than one giant round robin.
  const origSizes = groups.map((g) => confirmed.filter((p) => flightOf(p) === g.id).length);
  const targetPerFlight = origSizes.length ? Math.max(...origSizes) : survivorIds.size;
  // Seed order in, so a kept flight's pairings match a plain regeneration's; a
  // reform re-sorts by strength internally and ignores the order.
  const flights = nextRoundFlights(survivorPlayers, scope, targetPerFlight).filter(
    (f) => f.playerIds.length >= 2,
  );
  /**
   * Whether the field was re-flighted, asked of the ANSWER rather than the
   * scope.
   *
   * This read `scope === "overall" && stage.cutEnabled`, which was true exactly
   * when `nextRoundFlights` reformed — until a per-flight cut that strands a
   * player started reforming too. Left as it was, those matches would be filed
   * under new flight rows while the players stayed in their old ones: every
   * pairing recorded in a flight neither player belonged to.
   *
   * A reformed flight is the one with no existing row to keep, so the flights
   * themselves say which happened and there is no second rule to keep in step.
   */
  const reformed = flights.some((f) => f.keepGroupId === null);

  /**
   * Survivors, but no pairing to be drawn from them.
   *
   * A cut down to a single player across the whole field leaves nobody to play
   * — which is a real answer, not an error, but it must not arrive as an empty
   * round under a screen that says somebody advanced.
   */
  if (flights.length === 0 && survivorPlayers.length > 0) {
    return { ok: false, reason: "no-pairings", survivors: survivorPlayers.length };
  }

  const emptyHoles = JSON.stringify(new Array(holeCount).fill(null));

  const held = await prisma.$transaction(async (tx): Promise<CutRoundResult | null> => {
    // LOCK ORDER (B140): Event before any Match row, as the redraws do, and their rule asked again under it (B134).
    const says = await redrawRefusalUnderLock(tx, eventId, stage.id);
    if (says) return { ok: false, reason: "played", error: says };
    // Counted under the lock, so a round a colleague drew while this waited is asked about too.
    const existing = await tx.match.count({ where: { eventId, stageId: stage.id } });
    if (existing > 0 && !replace) return { ok: false, reason: "drawn", existing };
    // New flights in a tournament with a cup in it would be new teams under a lineup already picked (H10 F3).
    const cupHolds = reformed ? await cupLineupHoldsFlights(tx, eventId, "draw this round") : null;
    if (cupHolds) return { ok: false, reason: "played", error: cupHolds };
    // Kept flights put a player back in the one he played the round before in, and that is a change of team too.
    if (!reformed) {
      for (const p of confirmed) {
        const own = playedIn.get(p.id);
        const says = own && own !== p.groupId ? await cupMoveRefusal(tx, eventId, p.id, own) : null;
        if (says) return { ok: false, reason: "played", error: says };
      }
    }
    await tx.match.deleteMany({ where: { eventId, stageId: stage.id } });

    if (reformed && flights.length) {
      const placed = flights.flatMap((f) => f.playerIds);
      await tx.player.updateMany({
        where: { eventId, status: "confirmed", id: { notIn: placed } },
        data: { groupId: null },
      });
    } else {
      // Kept flights: anybody an earlier draw of this round had put in another, or in none, is put back in his own.
      for (const g of groups) {
        const own = confirmed.filter((p) => playedIn.get(p.id) === g.id && p.groupId !== g.id).map((p) => p.id);
        if (own.length > 0) await tx.player.updateMany({ where: { eventId, id: { in: own } }, data: { groupId: g.id } });
      }
    }

    for (let i = 0; i < flights.length; i += 1) {
      const flight = flights[i];
      let groupId = flight.keepGroupId ?? groups[i]?.id ?? null;
      if (!groupId) {
        const created = await tx.group.create({
          data: { eventId, name: flight.name || `Flight ${i + 1}`, position: i },
        });
        groupId = created.id;
      }
      if (reformed) {
        await tx.player.updateMany({ where: { id: { in: flight.playerIds } }, data: { groupId } });
      }
      for (const pairing of roundRobinSchedule(flight.playerIds)) {
        await tx.match.create({
          data: {
            eventId,
            stageId: stage.id,
            groupId,
            round: pairing.round,
            playerAId: pairing.aId,
            playerBId: pairing.bId,
            holes: emptyHoles,
          },
        });
      }
    }
    await keepTheIndexesOfTheCut(tx, eventId, cutFrom);
    return null;
  }, { maxWait: 5_000, timeout: 15_000 });
  if (held) return held;
  return { ok: true };
}

/**
 * ONCE A CUT IS MADE THE FIGURE IT PARTED LEVEL PLAYERS ON DOES NOT MOVE (ruling 9, 14 Dec 2026). A round keeps each player's
 * index from its first card; one kept by tapping holes returns no card, so the cut taken on its table keeps them here, by the
 * same freeze and in the cut's own transaction: a cut made is a cut whose indexes are kept. An index changed afterwards then
 * counts from the next round, and the board goes on agreeing with the cut.
 */
async function keepTheIndexesOfTheCut(tx: Prisma.TransactionClient, eventId: string, feederId: string | null): Promise<void> {
  if (feederId) await freezeRoundHandicaps(eventId, feederId, tx);
}

/**
 * WHY A ROUND OF SIDES IS NOT DRAWN FROM THE ROUND BEFORE IT, in words, or null (H7 F1). An interclub league's week is drawn
 * from the pairs the clubs nominate. Sides who return cards have no matches to draw, and no players' cards to be given:
 * this press gave every player a blank card of his own, in a round whose cards are kept by side.
 */
function sidesNotDrawnHere(event: { leaguePoints: string }, stage: { type: string }, label: string): string | null {
  if (isLeaguePointsSystem(event.leaguePoints)) {
    return `${label} is a week of an interclub league, so it is drawn from the pairs the clubs nominate. Press Draw this week on Tee times & draw.`;
  }
  if (!generatesPairings(stage.type)) {
    return `${label} is played by sides who return cards, so it has no matches to draw and no cards to give out. A side's card opens when its score is entered.`;
  }
  return null;
}

/**
 * THE CUT INTO A ROUND WHOSE CUT IS NOT TAKEN ON A TABLE, or null where it is (ruling 7 and `cutFeederOf`, 12 Dec 2026).
 *
 * For round robin, then medal, then a medal with a cut, the cut is made on the medal's cards, as the rules sheet prints
 * it and as marking the medal finished makes it. This press cut on the round robin's table instead: the field of the
 * last round was who had won their matches two rounds before. Now it makes the one cut (`applyStrokeCut`), or says what
 * makes it. And a cut that would turn players into sides, or sides into players, is refused here as at set-up.
 */
async function makeTheCutOnCards(eventId: string, stage: DbStage): Promise<CutRoundResult | null> {
  const stages = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" } });
  const never = cutCannotBeMade(stages, stage.id);
  if (never) return { ok: false, reason: "cut-waits", error: never };
  const line = cutFeederOf(stages, stage.id);
  if (line?.kind !== "card") return null;
  const name = (s: { id: string; description: string }) => roundKicker(s.description, roundLabel(stages, s.id));
  const [from, into] = [name(line.feeder), name(stage)];
  if (!line.feeder.closedAt) {
    return {
      ok: false,
      reason: "cut-waits",
      error: `The cut into ${into} is made on ${from}'s cards. Mark ${from} finished on Score entry, and the players who made it get their ${into} cards.`,
    };
  }
  const made = await prisma.$transaction(
    async (tx): Promise<{ error: string } | { cut: StrokeCutMade }> => {
      await lockEventFirst(tx, eventId);
      await tx.$queryRaw`SELECT id FROM "Scorecard" WHERE "eventId" = ${eventId} AND "stageId" = ${stage.id} ORDER BY id FOR UPDATE`;
      const scored = await redrawRefusalUnderLock(tx, eventId, stage.id);
      if (scored) return { error: scored };
      // This press cannot ask, so what the cut would do that nobody has been told is answered on the cut card, on Home.
      const { refusal, ask } = await strokeCutJudged(eventId, line.feeder.id, tx);
      if (refusal || ask) return { error: refusal ?? `${ask} Make the cut on the dashboard's cut card.` };
      const cut = await applyStrokeCut(tx, eventId, line.feeder.id);
      return cut ? { cut } : { error: `No ${from} card has been returned, so there is nothing to make the cut on.` };
    },
    { maxWait: 5_000, timeout: 15_000 },
  );
  if ("error" in made) return { ok: false, reason: "cut-waits", error: made.error };
  await recordStrokeCut(eventId, made.cut);
  return { ok: true };
}

/**
 * THE PLAYERS A ROUND ROBIN'S CUT IS TAKEN AMONG: the confirmed field and, where the round's cards have been given out or
 * its matches drawn before, whoever made that cut and has left since (`madeTheCutAndLeft`, as a stroke cut made again counts them).
 * `groupId` is carried through so a per-flight cut can be taken flight by flight. `handicap` is for balancing new flights;
 * a tie on the table is parted by `lowerIndexAfter`, which the table asks itself.
 */
async function inTheTableCut(eventId: string, stage: DbStage, allStages: DbStage[], entered: readonly DbPlayer[]): Promise<DomainPlayer[]> {
  const ofTheTable = tableCutGivesCards(allStages, stage.id) || cutIsMadeByTheDraw(allStages, stage.id) !== null;
  const left = ofTheTable ? await madeTheCutAndLeft(prisma, eventId, stage) : new Set<string>();
  return entered
    .filter((p) => p.status === "confirmed" || left.has(p.id))
    .map((p) => ({ id: p.id, name: p.name, handicap: eighteenHoleFigure(p), seed: p.seed, groupId: p.groupId }));
}

/**
 * THE TABLE A ROUND ROBIN'S CUT IS TAKEN ON, AND WHO IT SENDS THROUGH.
 *
 * Out of `generateCutRound` (J31, 2026-11-06) so that the round it draws and
 * `roundRobinCutOf` — which the committee's tie card and `settleCutTie` read —
 * ask one table and one rule: a tie recorded against one table and applied to
 * another would send the wrong player through.
 */
type RoundRobinCut =
  | { ok: false; reason: "no-prior-round" }
  | { ok: false; reason: "no-results"; roundName: string }
  | { ok: false; reason: "cut-waits"; error: string }
  /** `names` only for a cut of sides, whose ids are the sides': the players' names are the caller's. */
  | { ok: true; feeder: DbStage; outcome: CutOutcome; names?: Map<string, string> };

async function roundRobinCutFrom(
  eventId: string,
  stage: DbStage,
  allStages: DbStage[],
  allMatches: StartedMatch[],
  domainPlayers: DomainPlayer[],
  scoring: ReturnType<typeof scoringFrom>,
  /** Each match's own card for the countback (`countbackCardsFor`, J26). */
  countbackCard: (m: { id: string }) => number[],
  matchTiebreakers: ReturnType<typeof parseMatchTiebreakers>,
  /** The one answer to which of two level players has the lower index, as the board asks it. */
  lowerIndex: LowerIndexAfter,
): Promise<RoundRobinCut> {
  const rrStages = roundRobinStages(allStages);
  // The field entering this round is the standings after the last Round Robin
  // played before it — by position, not by adjacency, so a stroke-play final
  // still cuts from the match-play qualifying that fed it. (Cutting from a
  // stroke round is not supported here; the qualifying is a points ladder.)
  const priorRr = rrStages.filter((s) => s.position < stage.position);
  if (priorRr.length === 0) {
    return { ok: false, reason: "no-prior-round" }; // use Generate flights instead
  }

  /**
   * A cut needs something to cut ON.
   *
   * Run before a ball is struck, every tiebreak in the default chain returns
   * 0 for everybody, so the sort falls through to the last thing that
   * separates the field — seed, which is handicap order. "Top 16 advance"
   * then advances the SIXTEEN LOWEST HANDICAPS, and because the cut's scope
   * is overall by default, the reform below dissolves Round 1's flights to
   * do it. The button sits next to the text "run it once this round is
   * complete", which is advice the organizer has to remember; this is the
   * same sentence enforced.
   *
   * Deliberately narrow. It refuses only a round with NOTHING in it — one
   * card, one hole, one conceded match and the cut is the organizer's call,
   * because a cut taken with a match still out is a real thing clubs do.
   * Every place a score can live is read — the match's holes, a concession
   * (a result that leaves no card at all: a flight settled by two
   * concessions has no strokes and no holes), and a stroke on any card filed
   * for the round — through `roundHasSomethingToCutOn`, the predicate the
   * board lights with too (J31 review, 2026-11-07), so the board is never lit
   * over a round this refuses to cut, nor dark over one it cuts.
   */
  const lastPriorRound = priorRr[priorRr.length - 1];
  const feederMatches = allMatches.filter((m) => m.stageId === lastPriorRound.id);
  const [strokeCards, teamCards, matchCards] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId, stageId: lastPriorRound.id }, select: { strokes: true } }),
    prisma.teamScorecard.findMany({ where: { eventId, stageId: lastPriorRound.id }, select: { strokes: true } }),
    prisma.matchScorecard.findMany({ where: { eventId, match: { stageId: lastPriorRound.id } }, select: { strokes: true } }),
  ]);
  if (!roundHasSomethingToCutOn({ matches: feederMatches, cards: [...strokeCards, ...teamCards, ...matchCards] })) {
    return {
      ok: false,
      reason: "no-results",
      // Same label the boards use: what the organizer called the round if
      // they named it, and its number if they did not — its number among
      // ALL the rounds (`roundLabel`), not among the round robins, which
      // called it Round 1 after a qualifying medal the board calls Round 1.
      roundName: roundKicker(lastPriorRound.description, roundLabel(allStages, lastPriorRound.id)),
    };
  }

  /**
   * Only the players who actually contested the round being cut from.
   *
   * This was every confirmed player in the event, which broke a second cut
   * in two ways at once. A 28-player field cut to 24 still produced 28
   * standings rows, so:
   *
   *   - a percent cut sized itself against 28 rather than the 24 still in —
   *     "top 66%" of a 24-player round let 19 through;
   *   - the four already eliminated sat at 0 points with a hole differential
   *     of 0, which RANKS ABOVE a survivor who played and lost (negative
   *     differential). They were advanced again, and real survivors were cut
   *     in their place.
   *
   * Membership of a match in the last qualifying round is the honest test of
   * who was still in it. Falling back to the whole field when no matches
   * exist keeps a first cut — where nobody has been eliminated yet — working
   * exactly as before.
   */
  const lastPrior = priorRr[priorRr.length - 1];
  // Out of a round robin of sides, the pairs' own table (H7 F1): their matches name no player, so every player stood level
  // on nought here and "and ties" sent the whole field through.
  if (needsTeams(lastPrior.format)) {
    const made = await sideCutOutcome(eventId, lastPrior, stage, new Set(domainPlayers.map((p) => p.id)));
    return "refused" in made ? { ok: false, reason: "cut-waits", error: made.refused } : { ok: true, feeder: lastPrior, ...made };
  }
  const contestedIds = new Set(
    allMatches
      .filter((m) => m.stageId === lastPrior.id)
      .flatMap((m) => [m.playerAId, m.playerBId])
      .filter((id): id is string => !!id),
  );
  // "Each flight" is the flight they played this round in, not today's: drawing the next round can have changed those, and
  // the same cut then took the winner of a flight that no longer was one (`flightsPlayedIn`, H7 F3).
  const flightIds = await prisma.group.findMany({ where: { eventId, isCarrier: false }, select: { id: true } });
  const playedIn = flightsPlayedIn(allMatches, lastPrior.id, new Set(flightIds.map((g) => g.id)));
  const contenders = (contestedIds.size ? domainPlayers.filter((p) => contestedIds.has(p.id)) : domainPlayers).map((p) => ({
    ...p,
    groupId: playedIn.get(p.id) ?? p.groupId,
  }));

  const chain = chainRoundStandings(
    priorRr,
    allMatches,
    contenders,
    scoring,
    countbackCard,
    matchTiebreakers,
    lowerIndex,
  );
  const priorStanding = chain[chain.length - 1];
  return { ok: true, feeder: lastPrior, outcome: roundRobinCutOutcome(priorStanding, stage) };
}

/**
 * A ROUND ROBIN'S CUT INTO `stageId`, AS IT STANDS (J31, 2026-11-06): the round
 * robin it is taken out of, and who goes through — ties the committee owes
 * included. The round's tie card on Rounds & formats and `settleCutTie` read
 * this; `generateCutRound` draws the round with the very same function.
 *
 * Null when the round has no cut out of a round robin's table
 * (`cutFeederOf`), or nothing has been played to cut on — a tie of the whole
 * field on nought is not a tie anybody owes a play-off for.
 *
 * THE FEEDER IS THE ONE THE DRAW CUTS FROM (`cut.feeder`, the last round robin
 * before this round by position), not the round beside it: for Round robin →
 * medal → cut round this asked the medal, found no table, and the card showed
 * no tie while the draw refused for one (J31 review, 2026-11-07).
 */
export async function roundRobinCutOf(
  eventId: string,
  stageId: string,
): Promise<{ feeder: DbStage; next: DbStage; outcome: CutOutcome; names: Map<string, string> } | null> {
  const [event, allStages, entered, allMatches, venues, handicapRows] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF }),
    prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" } }),
    prisma.player.findMany({ where: { eventId }, orderBy: { seed: "asc" } }),
    prisma.match.findMany({ where: { eventId } }),
    // Each halved match decided on the card it was played on (J26), exactly as
    // `generateCutRound` reads the table — the tie card and the draw agree.
    prisma.course.findMany({ where: { ...playedOnBy(eventId) } }),
    prisma.roundHandicap.findMany({ where: { eventId } }),
  ]);
  const stage = allStages.find((s) => s.id === stageId);
  if (!event || !stage || !stage.cutEnabled || !isPlayingRound(stage.type) || seededFromQualifiers(stage.type)) return null;
  if (cutFeederOf(allStages, stage.id)?.kind !== "table" || cutCannotBeMade(allStages, stage.id)) return null;
  const venueById = new Map(venues.map((c) => [c.id, c]));
  const domainPlayers = await inTheTableCut(eventId, stage, allStages, entered);
  const cut = await roundRobinCutFrom(
    eventId,
    stage,
    allStages,
    await withMatchStarts(eventId, event, allStages, allMatches),
    domainPlayers,
    scoringFrom(event),
    countbackCardsFor(event, allStages, allMatches, (id) => venueById.get(id) ?? null),
    parseMatchTiebreakers(event.matchTiebreakers),
    lowerIndexAfter(allStages, handicapRows, entered),
  );
  if (!cut.ok) return null;
  return { feeder: cut.feeder, next: stage, outcome: cut.outcome, names: cut.names ?? new Map(domainPlayers.map((p) => [p.id, p.name])) };
}

/**
 * The same, asked from the round robin the cut is taken OUT of — as `settleCutTie`
 * is pressed: the first round after it with a cut out of its table
 * (`cutFeederOf`), which need not be the round beside it.
 */
export async function roundRobinCutAfter(
  eventId: string,
  feederId: string,
): ReturnType<typeof roundRobinCutOf> {
  const stages = await prisma.stage.findMany({
    where: { eventId },
    orderBy: { position: "asc" },
    select: { id: true, type: true, format: true, cutEnabled: true },
  });
  const next = stages.find((s) => {
    if (!s.cutEnabled || seededFromQualifiers(s.type)) return false;
    const line = cutFeederOf(stages, s.id);
    return line?.kind === "table" && line.feeder.id === feederId;
  });
  if (!next) return null;
  const made = await roundRobinCutOf(eventId, next.id);
  return made && made.feeder.id === feederId ? made : null;
}

