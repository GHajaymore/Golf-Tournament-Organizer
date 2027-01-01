"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { archiveRefusalFor, assertEventWritable } from "@/lib/services/club-archive";
import { logAudit } from "@/lib/services/action-shared";
import { refuseIfCompleted } from "@/lib/services/tournament-status";
import { cleanLeagueDrawRequest } from "@/lib/domain/league-draw-payload";
import { cleanAbsentPair, cleanNomination, cleanPairId, cleanPlayoffDecision } from "@/lib/domain/league-payload";
import {
  ABSENT_PAIR_LABEL,
  BOTH_ABSENT,
  absenceOf,
  absenceWritten,
  absentPairAnswerFor,
  absentPairChanged,
  absentPairNow,
  holesWerePlayed,
  isAbsentPairAnswer,
  weeksUpToTheLastOver,
  type AbsentPairAnswer,
} from "@/lib/domain/absent-pair";
import { ABSENT_PAIR_RULE_CHANGED, PAIR_ABSENCE_TAKEN_BACK, PAIR_ABSENT } from "@/lib/domain/confirm-again";
import { matchResultStored } from "@/lib/domain/committee-figure";
import { noResult } from "@/lib/domain/clear-scores";
import { STAMPED } from "@/lib/domain/drawn-as-seen";
import { takeBackAwardsWith } from "@/lib/services/confirm-again";
import { IN_ORDER, matchInOrder, overThePresses, stampsOfTheClub } from "@/lib/services/save-order";
import { holesIn } from "@/lib/domain/match-started-from";
import { seatLatePair } from "@/lib/services/league-seat";
import { scoresRefuseTheDraw } from "@/lib/services/league-side-card";
import { unopposedThisWeek } from "@/lib/services/league-unopposed";
import { leagueWeekPlan, type LeagueWeekPlan } from "@/lib/services/league-week";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { isLeaguePointsSystem, LEAGUE_POINTS_LABEL, pairingFinished, type LeaguePointsSystem } from "@/lib/domain/league-meeting";
import { choseOverUnseen, typedOverUnseen, type Saw, type SeenFact } from "@/lib/domain/seen-figure";
import { onlyWritten, pressAsSeen } from "@/lib/services/seen-press";
import { leagueWeekMeetings, noPairWords, unopposedPairs } from "@/lib/domain/league-draw";
import { isLeaguePlayoffSize, type LeaguePlayoffSize } from "@/lib/domain/league-playoff";
import { LEAGUE_OTHER_SIZE_REFUSAL, LEAGUE_PLAYOFF_REFUSAL, LEAGUE_PLAYOFFS_DRAWN_REFUSAL } from "@/lib/domain/held-for-later";
import { leaguePlayoffsHeld } from "@/lib/held-doors";
import { carrierNamesFor, matchCarrierGroup } from "@/lib/services/match-carrier";
import { EVENT_BUSY_REFUSAL, REDRAW_BUSY_REFUSAL, hasAStroke, lockEventFirst, redrawBusy, redrawRefusalFor, redrawRefusalUnderLock, refusedIfBusy } from "@/lib/services/round-cards";
import { boardChanged } from "@/lib/services/board-refresh";
import { allowanceOfEvent, changeWithinLimit, longEventRefusal } from "@/lib/services/event-limit";
import { needsTeams } from "@/lib/formats";
import { holesPlayed } from "@/lib/domain/handicap";
import { leagueMeetings, leaguePlayoffs, leagueSeason, leagueWeeks } from "@/lib/services/league";
import { joinerTakesSideFigure, SIDE_WRITE_TRANSACTION } from "@/lib/services/round-handicap";

/**
 * Organizer or assistant, on the active tournament.
 *
 * Every export in a "use server" file is a public HTTP endpoint, so each
 * action below calls this first — hiding a screen in the sidebar stops nobody
 * from posting to these directly. Same shape as `teams.ts`, which states the
 * rule at length.
 */
async function requireStaff(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Organizer access required");
  }
  await assertEventWritable(session.eventId);
  return session.eventId;
}

/**
 * NOMINATING A PAIR FOR A WEEK.
 *
 * A club team holds the roster; each week it puts up pairs, and a pair is an
 * ordinary `Team` on that week's round with `clubGroupId` pointing at the
 * flight that is the club. Nothing else about the app changes — the pair is scored as the
 * four-ball side it is.
 *
 * SELECTION IS NOT AVAILABILITY. `RoundAttendance` stays the player's answer to
 * "am I around"; this is the captain's answer to "are you playing, and with
 * whom". Writing one into the other would lose "available but not picked" and,
 * under the `captains` attendance mode, would reopen the very contradiction
 * that mode exists to prevent.
 */

export type LeagueResult =
  | { ok: true }
  | {
      ok: false;
      error: string;
      /** Set when the tournament is completed: the screen catches up with it (`useCaughtUp`). */
      lock?: ScopeLock;
      /** A setting typed over one this person never saw: what the club holds, for the screen to show (`domain/seen-figure.ts`). */
      changed?: Record<string, unknown>;
    };

/**
 * The club is a FLIGHT — see `Team.clubGroupId`. A `Group` is already named,
 * belongs to the tournament rather than a round, holds its roster through
 * `Player.groupId`, and carries the optional captain the organizer appoints in
 * flights setup.
 */
async function clubInEvent(eventId: string, clubId: string) {
  return prisma.group.findFirst({
    where: { id: clubId, eventId, isCarrier: false },
    select: { id: true, name: true },
  });
}

/**
 * Put two players up as a pair for one round.
 *
 * Refuses rather than repairs. Every check here is a thing a captain can see
 * and fix on the screen they are already on, and a nomination that silently
 * corrected itself would be a lineup nobody chose.
 */
export async function nominatePair(
  stageIdArg: string,
  clubIdArg: string,
  playerIdsArg: string[],
): Promise<LeagueResult> {
  // The role first, then the payload (B115b: the types are erased; refused in words, nothing read or written).
  const eventId = await requireStaff();
  const asked = cleanNomination(stageIdArg, clubIdArg, playerIdsArg);
  if (!asked.ok) return { ok: false, error: asked.error };
  const { stageId, clubId, playerIds } = asked.value;
  // COMPLETED ONLY, NEVER LAUNCH (B115b): a live league nominates every week; a finished season's sides are its record.
  const locked = await refuseIfCompleted(eventId, "sides", "nominate a pair");
  if (locked) return locked;

  const club = await clubInEvent(eventId, clubId);
  if (!club) return { ok: false, error: "That club is not in this league." };

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, holes: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };

  /**
   * NARROWED TO THIS TOURNAMENT BEFORE IT IS USED FOR ANYTHING.
   *
   * `playerIds` is whatever the caller sent — every export in a "use server"
   * file is a public HTTP endpoint — so it is looked up scoped to `eventId`
   * and everything downstream works from the ROWS THAT CAME BACK rather than
   * from the argument.
   *
   * The roster check below would catch a foreign id transitively, because a
   * club's roster is made of teams in this event. `audit-idor.test.ts` refuses
   * that and is right to: narrowing through two joins is a property of code
   * somewhere else, and the action that receives an id is the place that has
   * to tie it to the caller's scope.
   */
  const inEvent = await prisma.player.findMany({
    where: { eventId, id: { in: playerIds } },
    select: { id: true },
  });
  /**
   * IN THE ORDER THE CAPTAIN PICKED THEM. Only ids that came back from the
   * lookup above are kept — but their ORDER is the caller's, because the query
   * has none: the database returns the two rows however it likes, and this
   * took the pair's name and its first player from that. A secretary who
   * picked One and then Four got "Four / One" whenever the rows came back that
   * way round (`a-pair-is-named-in-the-order-it-was-picked.audit.test.ts`).
   */
  const found = new Set(inEvent.map((p) => p.id));
  const sent: unknown[] = Array.isArray(playerIds) ? playerIds : [];
  const clean = [...new Set(sent.filter((id): id is string => typeof id === "string" && found.has(id)))];
  if (clean.length !== 2) {
    return {
      ok: false,
      error:
        inEvent.length === playerIds.length
          ? "A pair is two players."
          : "Those players aren't in this tournament.",
    };
  }

  /**
   * ON THIS CLUB'S ROSTER, which for a flight is `Player.groupId`.
   *
   * Without it a captain could nominate a player from the club they are about
   * to play, which is a lineup no league would recognise — and the check has
   * to be against the CLUB rather than the event, because everybody in a
   * league is in the same event.
   *
   * Same rule `setFlightCaptain` already enforces for appointing one: "the
   * captain has to be a member of the flight".
   */
  const onRoster = await prisma.player.findMany({
    where: { id: { in: clean }, groupId: clubId },
    select: { id: true },
  });
  if (onRoster.length !== clean.length) {
    return { ok: false, error: `Both players must be in ${club.name}.` };
  }

  /**
   * NOT ALREADY OUT THIS WEEK. A player in two pairs on one night is somebody
   * playing two matches at once, and it is the mistake a captain makes at
   * speed on a Thursday afternoon.
   */
  const already = await prisma.teamMember.findFirst({
    where: {
      playerId: { in: clean },
      team: { eventId, stageId, clubGroupId: { not: null } },
    },
    select: { playerId: true },
  });
  if (already) {
    const name = await prisma.player.findUnique({
      where: { id: already.playerId },
      select: { name: true },
    });
    return {
      ok: false,
      error: `${name?.name ?? "That player"} is already in a pair this week.`,
    };
  }

  const players = await prisma.player.findMany({
    where: { id: { in: clean } },
    select: { id: true, name: true },
  });
  const byId = new Map(players.map((p) => [p.id, p.name]));

  let takesAMatch = false;
  const { season } = await leagueSeason(eventId);

  // THE PAIR, ITS TWO PLAYERS AND ITS FIGURE, OR NONE OF THEM. A failure part-way used to leave a pair of one, or a pair
  // at the wrong allowance, that the captain could not put up again ("already in a pair this week").
  const busy = await refusedIfBusy(() =>
    prisma.$transaction(async (tx) => {
      await lockEventFirst(tx, eventId);
      // Asked again under the lock: completing the tournament holds the row this press has just waited for.
      const completed = await refuseIfCompleted(eventId, "sides", "nominate a pair", tx);
      if (completed) return completed;
      const finished = await finishedWeekRefusal(tx, eventId, stageId, "no pair can be added", "nominate the pair");
      if (finished) return finished;
      const seed = await tx.team.aggregate({
        where: { eventId, stageId, clubGroupId: clubId },
        _max: { seed: true },
      });
      const pair = await tx.team.create({
        data: {
          eventId,
          stageId,
          clubGroupId: clubId,
          // Named for the players, which is what a captain and a starter both read.
          name: clean.map((id) => byId.get(id) ?? "?").join(" / "),
          seed: (seed._max.seed ?? 0) + 1,
        },
        select: { id: true },
      });
      for (const [i, playerId] of clean.entries()) {
        await tx.teamMember.create({ data: { teamId: pair.id, playerId, position: i } });
      }
      // A pair put up in a Best Ball week already under way plays the figure for its own shape, never the format's
      // own its players froze at while on no side (golfpro-f1515-1): the one rule `addTeamMember` asks.
      for (const playerId of clean) await joinerTakesSideFigure(tx, eventId, pair.id, playerId);
      // Somebody in the week has scored: a pair named now takes the match that is waiting for one. Asked under the lock, so
      // a first score that landed while this press waited is counted.
      takesAMatch = (await redrawRefusalUnderLock(tx, eventId, stageId)) !== null;
      // Nobody is waiting, and ITS OWN MEETING has a score (ruling 8). Refused only where the pair WOULD win a match nobody
      // played (ruling 12); any other waits for an opponent, and scores nothing until one is named.
      const seat = takesAMatch ? await seatLatePair(tx, { eventId, stage, clubId, pairId: pair.id, season }) : "waits";
      if (seat === "closed" && (await wonUnopposed(tx, eventId, { id: pair.id, stageId }))) throw new NobodyToPlay();
      return null;
    }, SIDE_WRITE_TRANSACTION),
  ).catch((e: unknown) => {
    if (e instanceof NobodyToPlay) return { ok: false as const, error: `This meeting already has a score and nobody is waiting for an opponent, so ${club.name} cannot add a pair to it.` };
    throw e;
  });
  if (busy) return busy;

  revalidatePath("/teams");
  if (takesAMatch) boardChanged(eventId);
  return { ok: true };
}

/**
 * Take a pair back down.
 *
 * Deletes the side, which takes its members with it by cascade. A pair that
 * has already played is not removed silently — its scorecards would go with
 * it, and a captain undoing Thursday on Friday should be told rather than
 * obeyed.
 *
 * PLAYED IS A CARD OR A RESULT (H8, F1). This asked for a card and nothing
 * else, so a match kept by tapping, conceded, or given as a final result went
 * with the pair, and the points with it. It asks the match now, the way a
 * redraw does. And a pair that HAS NOT played takes its match with it: left
 * behind, a match against nobody kept the week one short of finished for ever,
 * and once anybody else had scored no redraw could take it away.
 *
 * AND A WIN WITH NO MATCH IS A RESULT (PE review, 14 Dec 2026): a pair whose
 * opponents were not put up has neither card nor match, and its win is in the
 * table from its meeting's first score (`unopposedThisWeek`), so it stays.
 *
 * NOR IN A WEEK MARKED FINISHED: the pair it was to play would win a match nobody played.
 */
export async function withdrawPair(pairIdArg: string): Promise<LeagueResult> {
  const eventId = await requireStaff();
  const asked = cleanPairId(pairIdArg);
  if (!asked.ok) return { ok: false, error: asked.error };
  const pairId = asked.value;
  // COMPLETED ONLY, NEVER LAUNCH (B115b): taking a pair down deletes a side of a finished season.
  const locked = await refuseIfCompleted(eventId, "sides", "withdraw a pair");
  if (locked) return locked;

  const pair = await prisma.team.findFirst({
    where: { id: pairId, eventId, clubGroupId: { not: null } },
    select: { id: true, name: true, stageId: true },
  });
  if (!pair) return { ok: false, error: "That pair is not in this league." };

  const played = await prisma.teamScorecard.findFirst({
    where: { teamId: pairId },
    select: { id: true },
  });
  if (played) {
    return {
      ok: false,
      error: `${pair.name} has a card. Clear the scores before taking the pair down.`,
    };
  }

  const drawn = await prisma.match.findMany({
    where: { eventId, OR: [{ teamAId: pairId }, { teamBId: pairId }] },
    select: { id: true, teamAId: true, teamBId: true, holes: true, forfeitedBy: true, absentSide: true },
  });
  const opponents = drawn.map((m) => (m.teamAId === pairId ? m.teamBId : m.teamAId));
  const against = await prisma.teamScorecard.findMany({ where: { eventId, teamId: { in: opponents } }, select: { strokes: true } });
  if (against.some((c) => hasAStroke(c.strokes))) {
    return { ok: false, error: `The pair playing ${pair.name} has a score on its card. Clear the scores before taking the pair down.` };
  }
  if (drawn.some((m) => m.absentSide !== "")) {
    return { ok: false, error: `${pair.name}: somebody is recorded as not turning up for this match. Put the match back before taking the pair down.` };
  }
  if (drawn.some(matchResultStored)) {
    return { ok: false, error: `${pair.name} has a result. Clear the match before taking the pair down.` };
  }

  const busy = await refusedIfBusy(() =>
    prisma.$transaction(async (tx) => {
      await lockEventFirst(tx, eventId);
      const completed = await refuseIfCompleted(eventId, "sides", "withdraw a pair", tx);
      if (completed) return completed;
      const finished = await finishedWeekRefusal(tx, eventId, pair.stageId, "no pair can be taken out", "withdraw the pair");
      if (finished) return finished;
      if (drawn.length === 0 && (await wonUnopposed(tx, eventId, pair))) {
        return { ok: false as const, error: `${pair.name} won unopposed this week, and its points are in the table.` };
      }
      // The cards asked again: a stroke saved since the look changes no match while the other side has none, and the
      // pair's own card would be deleted with it.
      const ownCard = await tx.teamScorecard.findFirst({ where: { eventId, teamId: pairId }, select: { id: true } });
      const theirCards = await tx.teamScorecard.findMany({ where: { eventId, teamId: { in: opponents } }, select: { strokes: true } });
      if (ownCard || theirCards.some((c) => hasAStroke(c.strokes))) throw new ScoredMeanwhile();
      // The matches as they were read: one scored in between is not taken, and the pair stays for the press to be made again.
      for (const m of drawn) {
        const gone = await tx.match.deleteMany({ where: { id: m.id, eventId, holes: m.holes, forfeitedBy: "", absentSide: "" } });
        if (gone.count === 0) throw new ScoredMeanwhile();
      }
      await tx.team.delete({ where: { id: pairId } });
      return null;
    }, SIDE_WRITE_TRANSACTION),
  ).catch((e: unknown) => {
    if (e instanceof ScoredMeanwhile) return { ok: false as const, error: `${pair.name} has just been given a score. Clear it before taking the pair down.` };
    throw e;
  });
  if (busy) return busy;
  revalidatePath("/teams");
  if (drawn.length > 0) boardChanged(eventId);
  return { ok: true };
}

/** Thrown to undo a withdrawal whose match was scored while it was being taken down. */
class ScoredMeanwhile extends Error {}

/** Thrown to undo a pair put up once its meeting has a score, which would win there with nobody to play. */
class NobodyToPlay extends Error {}

/**
 * A DRAWN WEEK MARKED FINISHED KEEPS ITS PAIRS, or null. A pair put up in it gets no match, and one taken out leaves its
 * opponents without one, so either way points move with nothing played. Asked under the event's lock, which marking the
 * round finished takes too.
 */
async function finishedWeekRefusal(
  tx: Prisma.TransactionClient,
  eventId: string,
  stageId: string | null,
  cannot: string,
  then: string,
): Promise<{ ok: false; error: string } | null> {
  const stage = await tx.stage.findFirst({ where: { id: stageId ?? "", eventId }, select: { id: true, closedAt: true } });
  if (!stage || stage.closedAt === null) return null;
  if ((await tx.match.count({ where: { eventId, stageId: stage.id } })) === 0) return null;
  return { ok: false, error: `This week is finished, so ${cannot}. Untick “This round is finished” first, then ${then}.` };
}

/** Whether a pair with no match has a win in the table for want of opponents (ruling 10(a)). */
async function wonUnopposed(tx: Prisma.TransactionClient, eventId: string, pair: { id: string; stageId: string | null }): Promise<boolean> {
  const [event, stage] = await Promise.all([
    tx.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, status: true, completedAt: true } }),
    tx.stage.findFirst({ where: { id: pair.stageId ?? "", eventId }, select: { id: true, holes: true, closedAt: true } }),
  ]);
  if (!event || !stage || !isLeaguePointsSystem(event.leaguePoints)) return false;
  const week = await unopposedThisWeek(eventId, stage, event, { system: event.leaguePoints, matchBonus: event.leagueMatchBonus }, tx);
  return week.some((u) => u.counts && u.teamId === pair.id);
}

/**
 * What an absence recorded, judged again or taken back says of the order: each hole it changes is the club's, under the Clear it was under.
 * No hole has a result when a match is halved for it, so that is every hole; a pair that loses, plays later or turned up after all leaves the
 * holes as they are, or takes the halves off, and that is no Clear. Never "whole", as a Final result is: that forgets an earlier Clear, and a
 * score made before it went in (27 Dec 2026). Halved already, no hole is changed by saying so again, and none is stamped.
 */
const stampsOfAnAbsence = (row: Parameters<typeof matchInOrder>[0], written: string, holes: number) => {
  const after = Array.from({ length: holes }, (_, i) => holesIn(written)[i] ?? null);
  return stampsOfTheClub(matchInOrder(row, holes), after, "worked");
};

/**
 * A PAIR DID NOT TURN UP (ruling 7, 14 Dec 2026), said on the match by whoever is running the night.
 *
 * `absentArg` is the pair that is not there, "both" when neither is, or "" to put the match back. What it costs is the
 * league's own answer for that week (`absentPairAnswerFor`): the Rules', that the pair loses (Rule 5.3a), unless the
 * league has chosen another. It is written as the result it is (`absenceWritten`), so the table, the board and the
 * round's progress read it like any other.
 *
 * A match with a score on it was started by both pairs, so it is refused here: one that walks in is a concession, and
 * that is Score entry's.
 */
export async function markAbsentPair(matchIdArg: string, absentArg: string): Promise<LeagueResult> {
  const eventId = await requireStaff();
  const asked = cleanAbsentPair(matchIdArg, absentArg);
  if (!asked.ok) return { ok: false, error: asked.error };
  const { matchId, absent } = asked.value;
  const locked = await refuseIfCompleted(eventId, "sides", "record a pair that did not turn up");
  if (locked) return locked;

  const match = await prisma.match.findFirst({
    where: { id: matchId, eventId },
    select: { id: true, stageId: true, teamAId: true, teamBId: true, holes: true, forfeitedBy: true, resultOnly: true, absentSide: true },
  });
  const [event, stage, sides] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true, leagueAbsentPair: true } }),
    prisma.stage.findFirst({ where: { id: match?.stageId ?? "", eventId }, select: { holes: true } }),
    prisma.team.findMany({
      where: { eventId, id: { in: [match?.teamAId ?? "", match?.teamBId ?? ""] }, clubGroupId: { not: null } },
      select: { id: true, name: true },
    }),
  ]);
  if (!match || !stage || !event || sides.length !== 2 || !isLeaguePointsSystem(event.leaguePoints)) {
    return { ok: false, error: "That match is not in this league." };
  }
  const nameOf = (id: string) => sides.find((s) => s.id === id)?.name ?? "that pair";
  if (absent !== "" && absent !== BOTH_ABSENT && !sides.some((s) => s.id === absent)) {
    return { ok: false, error: "That pair is not in this match." };
  }

  const standing = absenceOf(match);
  if (absent === "" && !standing) return { ok: true };
  if (absent !== "" && (holesWerePlayed(match) || (!standing && matchResultStored(match)))) {
    return { ok: false, error: `${nameOf(match.teamAId)} v ${nameOf(match.teamBId)} already has a result. Clear it on Score entry first.` };
  }
  const cards = await prisma.teamScorecard.findMany({ where: { eventId, stageId: match.stageId, teamId: { in: sides.map((s) => s.id) } }, select: { strokes: true } });
  if (absent !== "" && cards.some((c) => hasAStroke(c.strokes))) {
    return { ok: false, error: `${nameOf(match.teamAId)} v ${nameOf(match.teamBId)} has a score on a card, so both pairs turned up.` };
  }

  const holes = holesPlayed(stage.holes);
  const session = await getSession();
  const answer = absentPairAnswerFor(event.leagueAbsentPair, match.stageId);
  const written =
    absent === ""
      ? // Holes put on it since it was lost are the match being played, and stay.
        { ...noResult(holes), ...(holesWerePlayed(match) ? { holes: match.holes } : {}), resultOnly: "", enteredBy: "" }
      : {
          ...noResult(holes),
          ...absenceWritten(absent, answer, holes),
          scoredAt: new Date(),
          enteredBy: session?.name ?? "",
        };
  const saved = await takeBackAwardsWith(eventId, absent === "" ? PAIR_ABSENCE_TAKEN_BACK : PAIR_ABSENT, async (tx) => {
    const completed = await refuseIfCompleted(eventId, "sides", "record a pair that did not turn up", tx);
    if (completed) return completed;
    // As it was read: a score saved on a phone in between is the match, and is never written over.
    const landed = await overThePresses(
      tx,
      (tx) => tx.match.findFirst({ where: { id: matchId, eventId, holes: match.holes, forfeitedBy: match.forfeitedBy, absentSide: match.absentSide }, select: IN_ORDER }),
      async (tx, row, still) => {
        const now = await tx.match.updateMany({
          where: { id: matchId, eventId, holes: match.holes, forfeitedBy: match.forfeitedBy, absentSide: match.absentSide, ...still },
          data: { ...written, ...stampsOfAnAbsence(row, written.holes, holes), ...STAMPED },
        });
        return now.count;
      },
    );
    if (landed === 0) return { ok: false, error: "This match has just been changed. Look at it again before recording who did not turn up." };
  });
  if (!saved.ok) return saved;
  await logAudit(
    eventId,
    absent === "" ? "league.absent.undo" : "league.absent",
    absent === ""
      ? `${nameOf(match.teamAId)} v ${nameOf(match.teamBId)}: put back, to be played`
      : `${nameOf(match.teamAId)} v ${nameOf(match.teamBId)}: ${absent === BOTH_ABSENT ? "neither pair turned up" : `${nameOf(absent)} did not turn up (${ABSENT_PAIR_LABEL[answer]})`}`,
    { matchId },
  );
  revalidatePath("/", "layout");
  boardChanged(eventId);
  return { ok: true };
}

/** The most pairs a meeting may declare. Past this it is a typo, not a league. */
const MAX_LEAGUE_PAIRS = 24;
/** The largest match bonus accepted. A bonus bigger than a whole match's holes is a typo. */
const MAX_MATCH_BONUS = 18;

/**
 * THE LEAGUE'S FIVE SETTINGS ARE FIVE FACTS, EACH RULE 2 (D19-UNTOUCHED-BOX piece D; the Golf Product Lead's ruling of 22 Dec 2026,
 * 6): each decides how results become the table, which clubs go through or what a pair that does not turn up has lost.
 */
const LEAGUE_FACTS: readonly SeenFact[] = ["points", "matchBonus", "pairs", "playoffs", "absentPair"].map((name) => ({ name, parts: [name], decides: true }));
type LeagueHeld = { points: string; matchBonus: number; pairs: number; playoffs: number; absentPair: AbsentPairAnswer };
type LeagueSent = { points?: LeaguePointsSystem | ""; matchBonus?: number; pairs?: number; playoffs?: LeaguePlayoffSize; absentPair?: AbsentPairAnswer };
const leagueHeld = (e: { leaguePoints: string; leagueMatchBonus: number; leaguePairs: number; leaguePlayoffClubs: number; leagueAbsentPair: string }): LeagueHeld => ({
  points: e.leaguePoints,
  matchBonus: e.leagueMatchBonus,
  pairs: e.leaguePairs,
  playoffs: e.leaguePlayoffClubs,
  absentPair: absentPairNow(e.leagueAbsentPair),
});
/** Thrown inside the write when a setting moved between the judge's read and the write: judged again from a fresh read. */
const LEAGUE_SEEN_MOVED = "league setting moved between its read and its write";
const systemWords = (system: string): string => (isLeaguePointsSystem(system) ? LEAGUE_POINTS_LABEL[system] : "Not a league");
const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;
/** The ruling's sentence for the one setting refused, a select named by its own option words (ruling 6). */
function leagueRefusal(fact: string, held: LeagueHeld, sent: LeagueSent): string {
  if (fact === "points") return choseOverUnseen(systemWords(held.points), systemWords(sent.points ?? ""));
  if (fact === "matchBonus") return typedOverUnseen(many(held.matchBonus, "point", "points"), String(sent.matchBonus ?? 0));
  if (fact === "pairs") return typedOverUnseen(many(held.pairs, "pair", "pairs"), String(sent.pairs ?? 0));
  if (fact === "playoffs") {
    const chose = sent.playoffs ?? 0;
    return choseOverUnseen(held.playoffs > 0 ? `play-offs for ${held.playoffs} clubs` : "no play-offs", chose > 0 ? `${chose} clubs` : "no play-offs");
  }
  return choseOverUnseen(ABSENT_PAIR_LABEL[held.absentPair], ABSENT_PAIR_LABEL[sent.absentPair ?? held.absentPair]);
}

/**
 * THE LEAGUE'S OWN RULES: how results become points, and how many pairs a
 * club puts up.
 *
 * Organizer only, as every other scoring setting is — an assistant runs the
 * night, the organizer decides what it is worth.
 *
 * NEVER LOCKED BY LAUNCH, and deliberately; REFUSED ONCE THE TOURNAMENT IS
 * COMPLETED (B115b: `refuseIfCompleted`, Reopen is the way out). The table is
 * derived from the cards on every read, so changing the system re-scores every
 * week already played rather than corrupting anything; a league that realises
 * in week three it meant "holes plus a bonus" must be able to say so. But once
 * the season is final the same change would re-score a FINAL table and the
 * play-off seeding. Because it rewrites history on the screen, the change is
 * written to the audit log.
 *
 * An empty system switches the league OFF: the Teams screen then shows no
 * league at all, which is what every tournament with flights but no clubs
 * needs. The pairs and cards already written are left alone.
 *
 * Validated here rather than trusted: the form's select and number inputs are
 * a convenience, and this is a public endpoint.
 */
export async function setLeagueSettings(input: {
  points?: unknown;
  matchBonus?: unknown;
  pairs?: unknown;
  playoffs?: unknown;
  /** What happens to a pair that does not turn up. Left out, it stays as it is. */
  absentPair?: unknown;
  /** What the person saw of each setting they changed, or after a lost answer every record of it, newest first (`domain/seen-figure.ts`). */
  saw?: Saw;
}): Promise<LeagueResult> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin") throw new Error("Organizer access required");
  const eventId = session.eventId;
  const archived = await archiveRefusalFor(eventId);
  if (archived) return { ok: false, error: archived };
  const locked = await refuseIfCompleted(eventId, "sides", "change the league's settings");
  if (locked) return locked;

  /**
   * ONLY WHAT IS SENT IS WRITTEN (D19-UNTOUCHED-BOX, rule 1; the Golf Product Lead's ruling of 22 Dec 2026, 6): a setting left out
   * stays as the club holds it, whoever set it. Each one sent is judged here, and against what was seen below.
   */
  const given = (input ?? {}) as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(given, key) && given[key] !== undefined;
  const sent: LeagueSent = {};
  if (has("points")) {
    const points = given.points === "" ? "" : isLeaguePointsSystem(given.points) ? given.points : null;
    if (points === null) {
      return { ok: false, error: "Pick one of the listed scoring systems." };
    }
    sent.points = points;
  }
  if (has("matchBonus")) {
    const bonus = given.matchBonus;
    if (typeof bonus !== "number" || !Number.isInteger(bonus) || bonus < 0 || bonus > MAX_MATCH_BONUS) {
      return { ok: false, error: `The match bonus is a whole number from 0 to ${MAX_MATCH_BONUS}.` };
    }
    sent.matchBonus = bonus;
  }
  if (has("pairs")) {
    const pairs = given.pairs;
    if (typeof pairs !== "number" || !Number.isInteger(pairs) || pairs < 0 || pairs > MAX_LEAGUE_PAIRS) {
      return { ok: false, error: `Pairs per club is a whole number from 0 to ${MAX_LEAGUE_PAIRS}.` };
    }
    sent.pairs = pairs;
  }
  if (has("playoffs")) {
    const playoffs = given.playoffs;
    if (!isLeaguePlayoffSize(playoffs)) {
      return { ok: false, error: "Play-offs are for 2, 4 or 8 clubs, or none." };
    }
    sent.playoffs = playoffs;
  }
  if (has("absentPair")) {
    const answer = given.absentPair;
    if (!isAbsentPairAnswer(answer)) {
      return { ok: false, error: "Pick one of the listed answers for a pair that does not turn up." };
    }
    sent.absentPair = answer;
  }

  const readLeague = () =>
    prisma.event.findUnique({
      where: { id: eventId },
      select: { leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, leaguePlayoffClubs: true, leagueAbsentPair: true },
    });
  const moved = (e: unknown) => e instanceof Error && e.message === LEAGUE_SEEN_MOVED;
  const alreadyDrawn = (e: unknown) => e instanceof Error && e.message === LEAGUE_PLAYOFFS_DRAWN_REFUSAL;
  /**
   * Judged against what is held, and written only over it. A setting another screen saved between that read and the write is
   * judged again from a fresh read, as the cup is (one retry): refused in rule 2 words if the press would now go over it, written
   * once more if it would now pass (the other screen stored exactly what was sent, or the press said nothing of what it saw), and
   * refused only if it moves again.
   */
  let lastHeld: LeagueHeld | null = null;
  let lastWritten: readonly string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = await readLeague();
    if (!before) return { ok: false, error: "Tournament not found." };

    // Each setting decides the table (rule 2): one typed over a figure this person never saw refuses the whole press, nothing written
    // and nothing judged again; one sent as the club holds it is no change (rule 4).
    const held = leagueHeld(before);
    const seen = pressAsSeen(LEAGUE_FACTS, held, { ...sent, saw: given.saw });
    if (!seen.ok) {
      revalidatePath("/teams");
      return { ok: false, error: leagueRefusal(seen.fact, held, sent), changed: seen.changed };
    }
    const written = onlyWritten(sent, seen.write);
    if (Object.keys(written).length === 0) return { ok: true };
    // HELD FOR LATER (`domain/held-for-later.ts`): no league is given play-offs. One that holds them keeps its size, or takes them off
    // while no play-off week has a match.
    let takenOff: string[] | null = null;
    if (written.playoffs !== undefined && (await leaguePlayoffsHeld())) {
      if (written.playoffs !== 0) return { ok: false, error: held.playoffs === 0 ? LEAGUE_PLAYOFF_REFUSAL : LEAGUE_OTHER_SIZE_REFUSAL };
      takenOff = (await leagueSeason(eventId)).playoffs;
    }
    lastHeld = held;
    lastWritten = seen.write;
    const points = written.points ?? held.points;
    const bonus = written.matchBonus ?? held.matchBonus;
    const pairs = written.pairs ?? held.pairs;
    const playoffs = written.playoffs ?? held.playoffs;
    const absentAnswer = written.absentPair;
    const data = {
      ...(written.points !== undefined ? { leaguePoints: written.points } : {}),
      ...(written.matchBonus !== undefined ? { leagueMatchBonus: written.matchBonus } : {}),
      ...(written.pairs !== undefined ? { leaguePairs: written.pairs } : {}),
      ...(written.playoffs !== undefined ? { leaguePlayoffClubs: written.playoffs } : {}),
    };
    // Written only over what was judged: a setting another screen saved between that read and this write is judged again, never
    // written over unseen.
    const guard = {
      ...(seen.guard.points !== undefined ? { leaguePoints: before.leaguePoints } : {}),
      ...(seen.guard.matchBonus !== undefined ? { leagueMatchBonus: before.leagueMatchBonus } : {}),
      ...(seen.guard.pairs !== undefined ? { leaguePairs: before.leaguePairs } : {}),
      ...(seen.guard.playoffs !== undefined ? { leaguePlayoffClubs: before.leaguePlayoffClubs } : {}),
      ...(seen.guard.absentPair !== undefined ? { leagueAbsentPair: before.leagueAbsentPair } : {}),
    };
    // Switched off with no weekly sign-up either, this is a tournament like any other from here: the plan's limit is asked at
    // that change, whichever way the settings are written below, and a refusal writes none of them.
    const change = written.points !== undefined ? { leaguePoints: written.points } : {};
    const writeOver = async (tx: Prisma.TransactionClient, also: { leagueAbsentPair?: string } = {}) => {
      if (takenOff) {
        // Counted under the lock a draw writes under, so a play-off week is never drawn between the count and this write.
        await lockEventFirst(tx, eventId);
        const drawn = await tx.match.count({ where: { eventId, stageId: { in: takenOff } } });
        if (drawn > 0) throw new Error(LEAGUE_PLAYOFFS_DRAWN_REFUSAL);
      }
      const wrote = await tx.event.updateMany({ where: { id: eventId, ...guard }, data: { ...data, ...also } });
      if (wrote.count === 0) throw new Error(LEAGUE_SEEN_MOVED);
      return wrote;
    };
    if (absentAnswer === undefined) {
      try {
        const saved = await changeWithinLimit(eventId, change, (tx) => writeOver(tx));
        if (!saved.ok) return saved;
      } catch (e) {
        if (alreadyDrawn(e)) return { ok: false, error: LEAGUE_PLAYOFFS_DRAWN_REFUSAL };
        if (!moved(e)) throw e;
        continue;
      }
    } else {
      /**
       * CHANGED MID-SEASON, IT APPLIES FROM THAT WEEK ON: the weeks already over keep the answer they were played under,
       * and a pair already marked absent in a week still going is judged by the new one.
       */
      const leagueAbsentPair = absentPairChanged(before.leagueAbsentPair, absentAnswer, weeksUpToTheLastOver(await leagueWeeks(eventId)));
      const marked = await prisma.match.findMany({
        where: { eventId, absentSide: { notIn: ["", BOTH_ABSENT] } },
        select: { id: true, stageId: true, teamAId: true, teamBId: true, holes: true, forfeitedBy: true, resultOnly: true, absentSide: true },
      });
      const judged = marked.filter((m) => absenceOf(m) !== null && !holesWerePlayed(m) && absentPairAnswerFor(leagueAbsentPair, m.stageId) !== absentPairAnswerFor(before.leagueAbsentPair, m.stageId));
      const lengthOf = new Map((await prisma.stage.findMany({ where: { eventId }, select: { id: true, holes: true } })).map((s) => [s.id, holesPlayed(s.holes)]));
      try {
        if (judged.length === 0) {
          const saved = await changeWithinLimit(eventId, change, (tx) => writeOver(tx, { leagueAbsentPair }));
          if (!saved.ok) return saved;
        } else {
          const allowance = await allowanceOfEvent(eventId);
          const saved = await takeBackAwardsWith(eventId, ABSENT_PAIR_RULE_CHANGED, async (tx) => {
            const refusal = await longEventRefusal(tx, allowance, eventId, change);
            if (refusal) return { ok: false as const, error: refusal };
            await writeOver(tx, { leagueAbsentPair });
            for (const m of judged) {
              const holes = lengthOf.get(m.stageId) ?? 18;
              const written = absenceWritten(m.absentSide, absentAnswer, holes);
              const asItWas = (tx: Prisma.TransactionClient) =>
                tx.match.findFirst({ where: { id: m.id, eventId, holes: m.holes, forfeitedBy: m.forfeitedBy, absentSide: m.absentSide }, select: IN_ORDER });
              const landed = await overThePresses(
                tx,
                asItWas,
                async (tx, row, still) => {
                  const now = await tx.match.updateMany({
                    where: { id: m.id, eventId, holes: m.holes, forfeitedBy: m.forfeitedBy, absentSide: m.absentSide, ...still },
                    data: { ...written, under: "", ...stampsOfAnAbsence(row, written.holes, holes), ...STAMPED },
                  });
                  return now.count;
                },
              );
              // Scored or changed since, it is no absence of the old answer's any more, and the setting stands. Still as it was, only presses
              // kept this from being written: it would keep the old answer with nobody told, so nothing of the press is saved.
              if (landed === 0 && (await asItWas(tx))) return { ok: false as const, error: EVENT_BUSY_REFUSAL };
            }
          });
          if (!saved.ok) return saved;
        }
      } catch (e) {
        if (alreadyDrawn(e)) return { ok: false, error: LEAGUE_PLAYOFFS_DRAWN_REFUSAL };
        if (!moved(e)) throw e;
        continue;
      }
      await logAudit(eventId, "league-absent-pair", `A pair that does not turn up: ${ABSENT_PAIR_LABEL[absentPairNow(before.leagueAbsentPair)]} -> ${ABSENT_PAIR_LABEL[absentAnswer]}`);
      boardChanged(eventId);
    }
    await logAudit(
      eventId,
      "league-settings",
      `League scoring ${before.leaguePoints || "off"} (bonus ${before.leagueMatchBonus}, pairs ${before.leaguePairs}, play-offs ${before.leaguePlayoffClubs})` +
        ` -> ${points || "off"} (bonus ${bonus}, pairs ${pairs}, play-offs ${playoffs})`,
    );
    revalidatePath("/teams");
    return { ok: true };
  }
  // Moved at both writes: said for what it is, from what the club holds now. The fact named is the one the press would be refused
  // on now; if it would pass now, the one that moved since the last read, so the sentence never names a setting that did not change.
  const now = await readLeague();
  if (!now) return { ok: false, error: "Tournament not found." };
  const heldAtLast = leagueHeld(now);
  const again = pressAsSeen(LEAGUE_FACTS, heldAtLast, { ...sent, saw: given.saw });
  const movedFact = lastWritten.find((f) => lastHeld !== null && lastHeld[f as keyof LeagueHeld] !== heldAtLast[f as keyof LeagueHeld]);
  const fact = (again.ok ? (movedFact ?? lastWritten[0]) : again.fact) as keyof LeagueHeld;
  revalidatePath("/teams");
  return { ok: false, error: leagueRefusal(fact, heldAtLast, sent), changed: { [fact]: heldAtLast[fact] } };
}

export type LeagueDrawResult =
  | {
      ok: true;
      /** Four-balls created. */
      matches: number;
      /** The club sitting out this week, when the league is odd. */
      byeClub: string | null;
      /** The play-off round this was, or null for a season week. */
      playoff: string | null;
      /** The matches left as they are because their meeting has a score. Absent when there is none. */
      kept?: number;
      /** Pairs left without an opponent because the other club put up fewer. */
      unmatched: number;
      /**
       * The meetings a club is short in, where the league has said how many pairs a club puts up: one sentence each,
       * naming who wins for want of opponents (ruling 10(a)). Absent when there is none. Those pairs are in `unmatched` too.
       */
      short?: { said: string[]; wins: number };
    }
  | {
      ok: false;
      error: string;
      /** Set when the tournament is completed: the screen catches up with it (`useCaughtUp`). */
      lock?: ScopeLock;
      needsConfirm?: boolean;
      /** The matches a yes would discard, and those it would leave because their meeting has a score. */
      existing?: number;
      kept?: number;
      /** Season meetings that were never played, when that is what is being asked about. */
      missing?: number;
    };

/**
 * DRAW ONE LEAGUE WEEK: which clubs meet, and which pair plays which.
 *
 * The generic `generateTeamMatches` plays every side in a round against every
 * other, which on a league week is thousands of matches and a club's pairs
 * playing each other. See `league-draw.ts` for the two levels this does
 * instead.
 *
 * THE WEEK is this round's place among the tournament's team rounds, so the
 * rotation follows the season without anybody numbering it.
 *
 * NOT LOCKED BY LAUNCH, like nominating: a league is live all season and is
 * drawn every week. It is refused once the tournament is COMPLETED (B115: the
 * sides' lock read completion-only, `refuseIfCompleted`; Reopen is the way
 * out), for a first draw and a redraw alike.
 *
 * A MEETING WITH A SCORE IS NEVER DRAWN AGAIN, AND THE OTHERS MAY BE (ruling 8,
 * 14 Dec 2026). A league fixture is one match between two clubs and its sheet
 * closes when IT tees off, so Thursday's scores keep Thursday's matches and
 * Friday's meeting is still drawn. With every meeting scored the press is
 * refused: same rule, same wording, as the generic draw.
 *
 * AND IT ASKS BEFORE DRAWING THE PLAY-OFFS OFF A SEASON WITH A HOLE IN IT
 * (`shortSeason`). The check below it — "every meeting before them has a
 * result" — is made of the meetings that EXIST, and a week nobody drew has
 * none, so it had nothing to say: with one week of three played and a pair
 * put up on the final's tab, Draw made the final (2026-10-13). A league may
 * well abandon a week to the weather and go to its play-offs; that is the
 * committee's call, so it is asked rather than refused, with the number of
 * meetings that were never played.
 */
export async function drawLeagueWeek(
  stageIdArg: string,
  replaceArg = false,
  shortSeasonArg = false,
): Promise<LeagueDrawResult> {
  // The role first, then the payload (B124: the types are erased; refused in words, nothing read or written).
  const eventId = await requireStaff();
  const asked = cleanLeagueDrawRequest(stageIdArg, replaceArg, shortSeasonArg);
  if (!asked.ok) return { ok: false, error: asked.error };
  const { stageId, replace, shortSeason } = asked.request;

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, position: true, format: true, holes: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };
  // COMPLETED ONLY, NEVER LAUNCH (B115): a live league is drawn every week, so the sides' lock is read completion-only.
  const locked = await refuseIfCompleted(eventId, "sides", "draw a league week");
  if (locked) return locked;
  if (!needsTeams(stage.format)) {
    return {
      ok: false,
      error: `${stage.format} is played by individuals — a league week needs a pairs format.`,
    };
  }

  const sizeHeld = async (db: Prisma.TransactionClient) =>
    (await db.event.findUnique({ where: { id: eventId }, select: { leaguePlayoffClubs: true } }))?.leaguePlayoffClubs ?? 0;
  const sizeRead = await sizeHeld(prisma);
  const { season, playoffs } = await leagueSeason(eventId);

  const clubs = await prisma.group.findMany({
    where: { eventId, stageId: null, isCarrier: false },
    select: { id: true, name: true },
    orderBy: { position: "asc" },
  });
  if (clubs.length < 2) {
    return { ok: false, error: "A league needs at least two clubs. Add them as flights first." };
  }

  const playoffRound = playoffs.indexOf(stageId);
  let meetings: [string, string][];
  let bye: string | null = null;
  let roundName: string | null = null;

  if (playoffRound < 0) {
    ({ meetings, bye } = leagueWeekMeetings(
      clubs.map((c) => c.id),
      season.indexOf(stageId),
    ));
  } else {
    /**
     * A PLAY-OFF WEEK: the meetings come from the bracket, and the bracket
     * only knows them once everything before has a result. Drawing the
     * semi-finals off a season with a week still out would seed them off a
     * table that can still change.
     */
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      select: { leaguePoints: true, leagueMatchBonus: true },
    });
    const system = isLeaguePointsSystem(event?.leaguePoints) ? event.leaguePoints : "match";
    const bonus = event?.leagueMatchBonus;

    const before = playoffRound === 0 ? season : [playoffs[playoffRound - 1]];
    // A week of N clubs is N/2 meetings; fewer is a week not drawn, or a club with no pair up.
    const meetingsAWeek = Math.floor(clubs.length / 2);
    let missing = 0;
    for (const earlier of before) {
      const held = await leagueMeetings(eventId, earlier, system, bonus);
      // A meeting neither club turned up for has no result and waits for none: it was never played, like a week not drawn.
      const played = held.filter((m) => !m.notPlayed);
      if (playoffRound === 0) missing += Math.max(0, meetingsAWeek - played.length);
      const open = played.filter((m) => !m.complete);
      if (open.length > 0) {
        const between = `${open[0].clubAName} v ${open[0].clubBName}`;
        // Every match of it over, and only a Final result's nines to come: who qualifies may turn on one.
        const ninesOnly = open[0].pairings.every((p) => p.absence?.who === "both" || pairingFinished(p, system));
        return {
          ok: false,
          error: ninesOnly
            ? `${between} is waiting on its Nassau nines. Add them on Score entry, then draw the play-offs. If nobody can say who won a nine, the committee decides it.`
            : `${between} is not finished yet. The play-offs are drawn once every meeting before them has a result.`,
        };
      }
    }

    if (missing > 0 && !shortSeason) {
      return {
        ok: false,
        error:
          missing === 1
            ? "One season meeting was never played."
            : `${missing} season meetings were never played.`,
        needsConfirm: true,
        missing,
      };
    }

    const bracket = await leaguePlayoffs(eventId, system, bonus);
    if (!bracket) {
      return {
        ok: false,
        error: "The league has fewer clubs than play-off places. Change the play-offs in League settings.",
      };
    }
    /**
     * A LEVEL MEETING IN THE ROUND BEFORE STOPS THIS ONE, and says which —
     * the sides here depend on who came through it, and nobody has yet. The
     * organizer records the play-off hole and draws again.
     */
    const previous = playoffRound > 0 ? bracket.rounds[playoffRound - 1] : null;
    if (previous && previous.awaitingHole.length > 0) {
      const [a, b] = previous.awaitingHole[0];
      const nameOf = (id: string) => bracket.names[id] ?? "a club";
      return {
        ok: false,
        error: `${nameOf(a)} v ${nameOf(b)} finished level. Record who won the play-off hole, then draw this round.`,
      };
    }

    const round = bracket.rounds[playoffRound];
    if (!round || round.meetings.some((m) => m === null)) {
      return {
        ok: false,
        error: "The meetings for this play-off round are not known yet.",
      };
    }
    roundName = round.name;
    meetings = round.meetings.map((m): [string, string] => [m!.clubA, m!.clubB]);
  }

  const perClub = (await prisma.event.findUnique({ where: { id: eventId }, select: { leaguePairs: true } }))?.leaguePairs ?? 0;
  const clubName = (id: string) => clubs.find((c) => c.id === id)?.name ?? "A club";
  /**
   * WHY THE PRESS DRAWS NOTHING, or null: asked before the writes, and again under the lock. `scored` is the one redraw
   * rule's own words (a card with a stroke OR a tapped hole, B115b), null with no score in the week.
   */
  const refusalOf = (plan: LeagueWeekPlan, scored: string | null): Extract<LeagueDrawResult, { ok: false }> | null => {
    // Every meeting has a score, or there is one that is no meeting's (a side of no club): nothing here may be drawn again.
    if (scored && (plan.kept === 0 || plan.open.length === 0)) return { ok: false, error: scored };
    if (plan.total === 0) {
      return {
        ok: false,
        error:
          plan.kept > 0
            ? "The meetings without a score need a pair from both clubs. Nominate pairs first."
            : "None of the clubs meeting this week has a pair on both sides yet. Nominate pairs first.",
      };
    }
    if (plan.discard.length > 0 && !replace) {
      return {
        ok: false,
        error: "This week is already drawn.",
        needsConfirm: true,
        existing: plan.discard.length,
        ...(plan.kept > 0 ? { kept: plan.kept } : {}),
      };
    }
    return null;
  };
  // Asked of the week as it stands before the lock, so a press that draws nothing takes none.
  const first = await leagueWeekPlan(eventId, stageId, meetings);
  const refused = refusalOf(first, first.discard.length + first.kept > 0 ? await redrawRefusalFor(eventId, stageId) : null);
  if (refused) return refused;

  // A league week's carrier is named in the week's own word (B149); the old "Round N" name still adopts a pre-column carrier.
  const carrierName = await carrierNamesFor(prisma, eventId, stage, true);
  const groupId = await matchCarrierGroup(eventId, stage.id, carrierName.name, carrierName.legacy);
  /**
   * THE REDRAW IS ONE TRANSACTION (B124). It used to delete the old matches and then create the new ones one by one, so a
   * reader between two statements saw a half-drawn week and a failure part-way left one. Now the old week stands whole until
   * the new one replaces it at commit, and a failure leaves the old week.
   *
   * AND THE COMPLETION CHECK IS MADE AGAIN INSIDE IT. The lock above is read before the writes; a tournament completed in
   * between would take a draw it should have refused. The event row is locked FOR UPDATE (as the prize writers lock it), so a
   * completion either commits before this read (and is seen, and refused) or waits for this commit; the status is then read
   * on the transaction's own connection, by the SAME helper and words as the first check (`refuseIfCompleted`, given `tx`).
   * Refused, nothing is written.
   *
   * AND SO IS WHAT IS ALREADY DRAWN. `first` above is read before the lock, so two first draws pressed together could both
   * see an empty week and both write one. The week is planned again here, under the lock, and the second to get in sees
   * the first's week and asks (or, with a yes, replaces it) instead of doubling it. The plan that is written is this one, so
   * a pair named and a meeting scored while the press waited are both in it.
   */
  let outcome: LeagueDrawResult | null;
  let plan = first;
  try {
  outcome = await prisma.$transaction(async (tx): Promise<LeagueDrawResult | null> => {
    await lockEventFirst(tx, eventId);
    // B134: the rows are locked (in `redrawRefusalUnderLock`'s one order) before the re-check, so a tap in flight is seen.
    const completed = await refuseIfCompleted(eventId, "sides", "draw a league week", tx);
    if (completed) return completed;
    // The play-offs changed while this waited: the meetings above are of another kind of week.
    if ((await sizeHeld(tx)) !== sizeRead) return { ok: false, error: EVENT_BUSY_REFUSAL };
    const drawn = await tx.match.count({ where: { eventId, stageId } });
    const scored = drawn > 0 ? await redrawRefusalUnderLock(tx, eventId, stageId) : null;
    plan = await leagueWeekPlan(eventId, stageId, meetings, tx);
    const no = refusalOf(plan, scored);
    if (no) return no;
    const inTheWay = await scoresRefuseTheDraw(tx, eventId, stageId, plan.draws.flatMap((d) => d.clubs.flatMap(plan.pairsOf)));
    if (inTheWay) return { ok: false, error: inTheWay };
    if (plan.discard.length > 0) await tx.match.deleteMany({ where: { eventId, stageId, id: { in: plan.discard } } });
    // The round's length as it is NOW: its holes may have been changed while this waited (`changeRoundHoles`).
    const now = await tx.stage.findFirst({ where: { id: stageId, eventId }, select: { holes: true } });
    if (!now) return { ok: false, error: "Round not found." };
    const emptyHoles = JSON.stringify(new Array(holesPlayed(now.holes)).fill(null));
    // ONE statement (B134): the locks above are held for as short a time as the week takes to write.
    await tx.match.createMany({
      data: plan.draws.flatMap((draw) =>
        draw.matches.map(([teamAId, teamBId]) => ({
          eventId,
          stageId,
          groupId,
          // One number per meeting, so a meeting's four-balls sort together.
          round: draw.round,
          playerAId: "",
          playerBId: "",
          teamAId,
          teamBId,
          holes: emptyHoles,
        })),
      ),
    });
    return null;
  });
  } catch (e) {
    if (redrawBusy(e)) return { ok: false, error: REDRAW_BUSY_REFUSAL };
    throw e;
  }
  if (outcome) return outcome;

  revalidatePath("/", "layout");
  boardChanged(eventId);
  const paired = new Set(plan.draws.flatMap((d) => d.matches.flat()));
  const shorts = plan.draws.flatMap(({ clubs: [a, b] }) =>
    [[a, b], [b, a]].flatMap(([own, other]) => {
      const wins = unopposedPairs(plan.pairsOf(own), plan.pairsOf(other), paired, perClub).length;
      return wins > 0 ? [{ said: noPairWords(clubName(other), plan.pairsOf(other).length, clubName(own), wins), wins }] : [];
    }),
  );
  return {
    ok: true,
    matches: plan.total,
    byeClub: clubs.find((c) => c.id === bye)?.name ?? null,
    playoff: roundName,
    ...(plan.kept > 0 ? { kept: plan.kept } : {}),
    unmatched: plan.draws.reduce((n, d) => n + d.unmatched.length, 0),
    ...(shorts.length > 0 ? { short: { said: shorts.map((s) => s.said), wins: shorts.reduce((n, s) => n + s.wins, 0) } } : {}),
  };
}

/**
 * RECORD WHO WON THE PLAY-OFF HOLE.
 *
 * A level play-off meeting is settled on the course, sudden death — Ajay's
 * decision of 2026-09-18 — and nobody scores a play-off hole into the app, so
 * somebody has to say who came through. Until they do, `meetingWinner` sends
 * nobody through and the next round cannot be drawn: the app no longer
 * invents a winner from the seeding.
 *
 * Staff, like every other league write, and changeable — a result typed in
 * wrongly on a Thursday night has to be correctable on Friday — with every
 * change written to the audit log.
 *
 * REFUSED WHERE THE MEETING IS NOT LEVEL. A play-off hole decides a tie;
 * recording one on a meeting somebody won outright would overturn a result
 * that was played for, and nothing on the screen would explain why the
 * bracket disagreed with the points.
 */
export async function setPlayoffHoleWinner(
  stageIdArg: string,
  clubAIdArg: string,
  clubBIdArg: string,
  winnerIdArg: string,
  /**
   * Overturning a meeting somebody WON, rather than settling a level one.
   *
   * Ajay, 2026-09-18: wanted, with caution. The caution is here — an override
   * needs saying so deliberately and needs a reason, and every screen prints
   * both beside the result — rather than in a rule that quietly allows it.
   */
  overrideArg?: { reason: string },
): Promise<LeagueResult> {
  const eventId = await requireStaff();
  const asked = cleanPlayoffDecision(stageIdArg, clubAIdArg, clubBIdArg, winnerIdArg, overrideArg);
  if (!asked.ok) return { ok: false, error: asked.error };
  const { stageId, clubAId, clubBId, winnerId, override } = asked.value;
  // COMPLETED ONLY, NEVER LAUNCH (B115b): the play-off hole decides who came through, so it decides the champion; after
  // the close, Reopen is the committee's way (Rule 20.2e).
  const locked = await refuseIfCompleted(eventId, "sides", "record a play-off result");
  if (locked) return locked;

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };

  const clubs = await prisma.group.findMany({
    where: { id: { in: [clubAId, clubBId] }, eventId, isCarrier: false },
    select: { id: true, name: true },
  });
  if (clubs.length !== 2) return { ok: false, error: "Those clubs are not in this league." };

  /**
   * The winner, looked up scoped to this tournament rather than compared to
   * the two ids the caller sent. `audit-idor` asks for exactly this: every row
   * id an action receives is narrowed to the caller's scope by a query, not by
   * arithmetic on the arguments.
   */
  const winner = await prisma.group.findFirst({
    where: { id: winnerId, eventId, isCarrier: false },
    select: { id: true, name: true },
  });
  if (!winner || (winner.id !== clubAId && winner.id !== clubBId)) {
    return { ok: false, error: "The winner has to be one of the two clubs that played." };
  }

  /**
   * Read back through the same service the screen reads, so the check and the
   * display cannot disagree about which meetings are tied.
   */
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { leaguePoints: true, leagueMatchBonus: true },
  });
  const system = isLeaguePointsSystem(event?.leaguePoints) ? event.leaguePoints : "match";
  const meeting = (await leagueMeetings(eventId, stageId, system, event?.leagueMatchBonus)).find(
    (m) =>
      (m.clubAId === clubAId && m.clubBId === clubBId) ||
      (m.clubAId === clubBId && m.clubBId === clubAId),
  );
  if (!meeting) return { ok: false, error: "Those clubs did not meet in this round." };
  if (!meeting.complete) return { ok: false, error: "That meeting is still out on the course." };

  /**
   * A MEETING SOMEBODY WON IS ONLY OVERTURNED DELIBERATELY.
   *
   * The points already decided it, so this is the committee setting a played
   * result aside — a disqualification, an appeal, an ineligible side. It takes
   * the explicit flag AND a reason, and both are printed beside the result for
   * members as well as staff. Without the flag it is refused, so a mistyped
   * play-off hole can never reverse a match.
   */
  const level = meeting.pointsA === meeting.pointsB;
  const reason = (override?.reason ?? "").trim();
  if (!level && !override) {
    const won = meeting.pointsA > meeting.pointsB ? meeting.clubAName : meeting.clubBName;
    return {
      ok: false,
      error: `${won} won that meeting outright. Overturning a played result is a committee decision, and needs a reason.`,
    };
  }
  if (!level && reason.length < 3) {
    return { ok: false, error: "Say why the committee is overturning the result." };
  }
  const overrode = !level;

  const [clubLowId, clubHighId] = [clubAId, clubBId].sort();
  const session = await getSession();
  const decidedBy = session?.name ?? "";
  await prisma.leaguePlayoffHole.upsert({
    where: { stageId_clubLowId_clubHighId: { stageId, clubLowId, clubHighId } },
    update: { winnerId, overrode, note: reason, decidedBy, decidedAt: new Date() },
    create: { eventId, stageId, clubLowId, clubHighId, winnerId, overrode, note: reason, decidedBy },
  });

  const name = clubs.find((c) => c.id === winnerId)?.name ?? "That club";
  const other = clubs.find((c) => c.id !== winnerId)?.name ?? "the other club";
  await logAudit(
    eventId,
    "league-playoff-hole",
    overrode
      ? `${name} through over ${other} — committee overturned the result: ${reason}`
      : `${name} beat ${other} on the play-off hole`,
  );
  revalidatePath("/", "layout");
  boardChanged(eventId);
  return { ok: true };
}