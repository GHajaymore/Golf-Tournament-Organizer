"use server";
import { drawAgainIfClosed } from "@/lib/services/knockout-result";
import { revalidatePath } from "next/cache";
import { carrierNamesFor } from "@/lib/services/match-carrier";
import { boardChanged } from "@/lib/services/board-refresh";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { sideSizeRange, needsTeams, findFormat } from "@/lib/formats";
import { effectiveAllowance, effectiveCountBest, snakeDraw } from "@/lib/services/teams";
import { FOUR_BALL_MATCH_PLAY, FOUR_BALL_STROKE_PLAY, roundTakesAllowance, teamAllowanceShort } from "@/lib/round-allowance";
import {
  bestBallCountChange,
  drawnSidesTakeTheirFigure,
  joinerTakesSideFigure,
  reworkSide,
  bestBallSheetFacts,
  setBestBallCount,
  SIDE_WRITE_TRANSACTION,
  sideCardCount,
  sideLostAMember,
  sideReworksOn,
} from "@/lib/services/round-handicap";
import {
  REWORK_NOT_A_SIDE,
  REWORK_NOT_BEST_BALL,
  REWORK_NOTHING,
  reworkAsk,
  reworkAuditLine,
  reworkDone,
  reworkFinishedRefusal,
  reworkFlatRefusal,
  reworkPinnedRefusal,
} from "@/lib/domain/best-ball-side-rework";
import { keptFigureNotice } from "@/lib/services/side-kept-figure";
import { stakedNetPotsOn } from "@/lib/services/money-in-the-confirm";
import { countChangeAsk, countChangeAuditLine, countChangeDone, countFinishedRefusal, countIsTheAllowance } from "@/lib/domain/best-ball-count-change";
import { roundRobinSchedule } from "@/lib/domain";
import { holesPlayed } from "@/lib/domain/handicap";
import { inEighteens } from "@/lib/domain/stored-index";
import { refuseIfCompleted, refuseIfLocked } from "@/lib/services/tournament-status";
import { afterTermChange, beforeTermChange } from "@/lib/services/round-change";
import { logAudit, roundWordsFor } from "@/lib/services/action-shared";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { enteredCardCount, EVENT_BUSY_REFUSAL, lockEventFirst, REDRAW_BUSY_REFUSAL, redrawBusy, redrawRefusalFor, redrawRefusalUnderLock, refusedIfBusy } from "@/lib/services/round-cards";
import { isLeaguePointsSystem, LEAGUE_SIDES_REFUSAL } from "@/lib/domain/league-meeting";
import { TEAM_SESSION as CUP_SESSION } from "@/lib/services/cup";
import { generatesPairings, isHeadToHead } from "@/lib/stage-types";
import { SIDE_NAME_MAX } from "@/lib/domain/typed-limits";

const NO_MATCHES_TO_DRAW = "Only a round robin draws matches between sides — this round has none to draw.";

/**
 * A team cup session's sides and matches are its LINEUP, set on the Team cup
 * screen. The draw and generator here would replace them with an
 * every-side-plays-every-side round robin, so they refuse (2026-09-28).
 */
const CUP_SESSION_REFUSAL = "This is a team cup session — set its lineup on the Team cup screen.";

export interface TeamResult {
  ok: boolean;
  error?: string;
  /**
   * Refused because the change would RE-SCORE a round that already has cards,
   * and nobody has said yes yet. `cards` is how many — the question the
   * organizer is actually answering. See `RescoreWarning`.
   */
  needsConfirm?: boolean;
  cards?: number;
  /**
   * The confirm's words, where the rounds rule asks (J12, PR 7b): a term of the
   * competition changed after play — the Golf Pro's sentence (`rescoreWords`).
   */
  says?: string;
  /**
   * Refused because its scope is locked (`refuseIfLocked`, PR 5a): the lock,
   * with its reason and way out, so a screen drawn before the lock can catch up.
   */
  lock?: ScopeLock;
  /**
   * A Best Ball round's count changed after play (Golf Product Lead ruling, point 5): the confirm's own question,
   * its button and what declining keeps (`countChangeAsk`), and, once made, what was done (`countChangeDone`).
   */
  headline?: string;
  confirmLabel?: string;
  keepLabel?: string;
  done?: string;
  /**
   * A join to a Best Ball side that keeps a figure other than its shape's (it has begun; Golf Pro check, 10 Dec
   * 2026, owed item 1): the one line saying so, naming the side and both figures (`keptFigureNotice`). No press.
   */
  keptFigure?: string;
}

/**
 * Ask before a pricing change re-scores a played round.
 *
 * The allowance, the split and how many balls count all change what every
 * card already entered is WORTH without touching a stroke — the same class as
 * a round's format, holes and basis, which `tournament.ts` already asks about.
 * Only when the value actually changes: a confirmation on a re-save teaches an
 * organizer to click through the one that matters.
 */
async function rescoreRefusal(
  eventId: string,
  stageId: string,
  changed: boolean,
  force: boolean,
): Promise<TeamResult | null> {
  if (force || !changed) return null;
  const cards = await enteredCardCount(eventId, stageId);
  return cards > 0 ? { ok: false, needsConfirm: true, cards } : null;
}

/**
 * Organizer or assistant, on the active tournament.
 *
 * Every export in a "use server" file is a public HTTP endpoint, so each
 * action below calls this first. Hiding the Teams screen in the sidebar stops
 * nobody from posting to these directly.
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

/** Structural changes are refused once a tournament is under way, unless the
 *  organizer has explicitly unlocked it — redrawing sides mid-round would
 *  orphan every card already returned. Each action asks its scope's lock
 *  (`refuseIfLocked`: "sides" for a side, "rounds" for a term of the round)
 *  and RETURNS the refusal in words; none throws (J10, state machine PR 5a). */

/** Confirms a stage belongs to this tournament — without it, a stage id from
 *  another club's event would attach teams across the tenant boundary. */
async function stageInEvent(eventId: string, stageId: string | null): Promise<string | null> {
  if (!stageId) return null;
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { eventId: true } });
  if (!stage || stage.eventId !== eventId) throw new Error("Round not found");
  return stageId;
}

/**
 * A league draws its weeks in `drawLeagueWeek`, and changes its sides in the
 * League section (`nominatePair`, `withdrawPair`), not here (B115b: a pair has
 * ONE door, so `createTeam`, `deleteTeam`, `addTeamMember` and `removeTeamMember`
 * refuse a league too: they skipped the club-roster rule and were padlocked
 * while Withdraw was open).
 *
 * On a league week this file's draw would play all seventy-odd pairs against
 * each other — a club's own pairs included — and its auto-draw would throw
 * away the pairs the captains nominated. The screen hides both buttons; this
 * is the refusal behind them, because the screen is not the only caller.
 */
async function leagueRefusal(eventId: string): Promise<string | null> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { leaguePoints: true },
  });
  return isLeaguePointsSystem(event?.leaguePoints) ? LEAGUE_SIDES_REFUSAL : null;
}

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

export async function createTeam(name: string, stageId: string | null): Promise<TeamResult> {
  const eventId = await requireStaff();
  const league = await leagueRefusal(eventId);
  if (league) return { ok: false, error: league };
  const locked = await refuseIfLocked(eventId, "sides", "change teams");
  if (locked) return locked;
  const scoped = await stageInEvent(eventId, stageId);
  const clean = String(name ?? "").trim();
  if (!clean) return { ok: false, error: "Give the team a name." };
  if (clean.length > SIDE_NAME_MAX) return { ok: false, error: `Keep the team's name to ${SIDE_NAME_MAX} characters.` };

  const maxSeed = await prisma.team.aggregate({ where: { eventId }, _max: { seed: true } });
  await prisma.team.create({
    data: { eventId, stageId: scoped, name: clean, seed: (maxSeed._max.seed ?? 0) + 1 },
  });
  await refresh();
  return { ok: true };
}

export async function renameTeam(teamId: string, name: string): Promise<TeamResult> {
  const eventId = await requireStaff();
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { eventId: true } });
  if (!team || team.eventId !== eventId) return { ok: false, error: "Team not found." };
  const clean = String(name ?? "").trim();
  if (!clean) return { ok: false, error: "Give the team a name." };
  // A name of a name's length (the text-box crawl, 2026-10-21: 2,000 characters
  // were stored and drawn on every board the side is on).
  if (clean.length > SIDE_NAME_MAX) return { ok: false, error: `Keep the team's name to ${SIDE_NAME_MAX} characters.` };
  await prisma.team.update({ where: { id: teamId }, data: { name: clean } });
  await refresh();
  return { ok: true };
}

export async function deleteTeam(teamId: string): Promise<TeamResult> {
  const eventId = await requireStaff();
  const league = await leagueRefusal(eventId);
  if (league) return { ok: false, error: league };
  const locked = await refuseIfLocked(eventId, "sides", "change teams");
  if (locked) return locked;
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { eventId: true } });
  if (!team || team.eventId !== eventId) return { ok: false, error: "Team not found." };
  // Cascades to membership and cards. Deliberately refuses once the side has
  // returned a score, rather than quietly deleting a played round.
  const cards = await prisma.teamScorecard.count({ where: { teamId, NOT: { strokes: "[]" } } });
  if (cards > 0) {
    return { ok: false, error: "This team has scores recorded. Clear them before removing the team." };
  }
  await prisma.team.delete({ where: { id: teamId } });
  await refresh();
  return { ok: true };
}

export async function addTeamMember(teamId: string, playerId: string): Promise<TeamResult> {
  const eventId = await requireStaff();
  const league = await leagueRefusal(eventId);
  if (league) return { ok: false, error: league };
  const locked = await refuseIfLocked(eventId, "sides", "change teams");
  if (locked) return locked;
  const [team, player] = await Promise.all([
    prisma.team.findUnique({ where: { id: teamId }, select: { eventId: true, stageId: true } }),
    prisma.player.findUnique({ where: { id: playerId }, select: { eventId: true, status: true, name: true } }),
  ]);
  if (!team || team.eventId !== eventId) return { ok: false, error: "Team not found." };
  if (!player || player.eventId !== eventId) return { ok: false, error: "Player is not in this tournament." };

  /**
   * ONLY SOMEBODY WHO IS ACTUALLY IN THE FIELD.
   *
   * The substitute case, and the one a committee reaches for on the morning: a
   * reserve is promoted when somebody withdraws and can then be assigned. But
   * this checked only that the player belonged to the EVENT, so a still
   * WAITLISTED reserve — or a player who had already withdrawn — could be put
   * into a side and would be scored, counted towards its size and printed on
   * its card while not being in the field at all.
   *
   * `unassignedPlayers` already offers confirmed players and nothing else, so
   * the screen never presented this; a `"use server"` export is a public HTTP
   * endpoint and will be called with whatever the caller likes, which is why
   * the rule belongs on the action rather than on the list.
   *
   * The remedy is in the refusal, because the fix is one tap away and is what
   * the committee meant to do anyway.
   */
  if (player.status !== "confirmed") {
    return {
      ok: false,
      error:
        player.status === "withdrawn"
          ? `${player.name} has withdrawn. Re-enter them in the field first.`
          : player.status === "disqualified"
            ? // Not "confirm their place first": their place was taken away by
              // a ruling, and the way back is to reinstate them on purpose.
              `${player.name} has been disqualified. Reinstate them on Entries first, if the ruling was made in error.`
            : `${player.name} is not in the field yet. Confirm their place first.`,
    };
  }

  // Nobody plays for two sides in the same round. The unique index stops the
  // same side twice; this stops the same *round* twice, which is the mistake
  // an organizer actually makes when dragging names around.
  const clash = await prisma.teamMember.findFirst({
    where: { playerId, team: { eventId, stageId: team.stageId } },
    include: { team: { select: { name: true } } },
  });
  if (clash) {
    if (clash.teamId === teamId) return { ok: true }; // already there; nothing to do
    return { ok: false, error: `Already playing for ${clash.team.name}.` };
  }

  // ON THE SIDE AND AT ITS FIGURE, OR NEITHER. In a Best Ball round already under way the joiner — moved, substituted
  // or added late — plays at THIS side's frozen allowance, and nobody on it is re-priced (Golf Pro ruling
  // golfpro-f1515-1); a side that has not scored yet is priced at its shape, every member at once. One transaction under the event's lock: a failure leaves him off the side, and the press can be made again.
  const busy = await refusedIfBusy(() =>
    prisma.$transaction(async (tx) => {
      await lockEventFirst(tx, eventId);
      // Asked again under the lock: completing the tournament holds the row this press has just waited for.
      const completed = await refuseIfCompleted(eventId, "sides", "change teams", tx);
      if (completed) return completed;
      const maxPos = await tx.teamMember.aggregate({ where: { teamId }, _max: { position: true } });
      await tx.teamMember.create({
        data: { teamId, playerId, position: (maxPos._max.position ?? -1) + 1 },
      });
      await joinerTakesSideFigure(tx, eventId, teamId, playerId);
      return null;
    }, SIDE_WRITE_TRANSACTION),
  );
  if (busy) return busy;
  // A side that has begun keeps its figure; where that is not its shape's, the committee is told in one line.
  const keptFigure = await keptFigureNotice(eventId, teamId, playerId);
  await refresh();
  return keptFigure ? { ok: true, keptFigure } : { ok: true };
}

/**
 * ASK BEFORE TAKING SOMEBODY OUT OF A SIDE THEY HAVE ALREADY SCORED FOR.
 *
 * `TeamScorecard` is keyed by team and player, not by membership, so deleting
 * the `TeamMember` row leaves the card behind — and `aggregateTeamCard` maps
 * over the MEMBERS, so it is simply no longer read. The side's score changes
 * and nothing says so. Same shape as the `BracketWinner` case: a destructive
 * action that discards a result silently.
 *
 * WARN RATHER THAN REFUSE, on Ajay's call of 2026-09-23. A committee
 * re-drawing mid-round usually has a good reason — somebody went home, a pair
 * was entered wrongly — and blocking it outright makes them undo a card to get
 * at the membership, which is worse than the thing being prevented. The rule
 * `league.ts` applies to a pair is a refusal because a pair is the unit there;
 * a member of a side is not.
 *
 * It reuses `needsConfirm` and `cards` rather than inventing a second shape,
 * so `RescoreWarning` renders it with no new component and an organizer sees
 * the same question worded the same way as everywhere else it is asked.
 */
export async function removeTeamMember(
  teamId: string,
  playerId: string,
  force = false,
): Promise<TeamResult> {
  const eventId = await requireStaff();
  const league = await leagueRefusal(eventId);
  if (league) return { ok: false, error: league };
  const locked = await refuseIfLocked(eventId, "sides", "change teams");
  if (locked) return locked;
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { eventId: true } });
  if (!team || team.eventId !== eventId) return { ok: false, error: "Team not found." };

  if (!force) {
    // Their own card for THIS side. A card they returned for some other side
    // is not affected by taking them out of this one.
    const cards = await prisma.teamScorecard.count({ where: { teamId, playerId } });
    if (cards > 0) return { ok: false, needsConfirm: true, cards };
  }

  // A side that has begun keeps its frozen figure (golfpro-f1515-1); one that has not
  // scored yet is priced at the shape it is now (`figureAfterSideChange`). In one transaction, as the join is: he
  // is off and those left are at their figure, or he is still on.
  const busy = await refusedIfBusy(() =>
    prisma.$transaction(async (tx) => {
      await lockEventFirst(tx, eventId);
      // Asked again under the lock: completing the tournament holds the row this press has just waited for.
      const completed = await refuseIfCompleted(eventId, "sides", "change teams", tx);
      if (completed) return completed;
      await tx.teamMember.deleteMany({ where: { teamId, playerId } });
      await sideLostAMember(tx, eventId, teamId);
      return null;
    }, SIDE_WRITE_TRANSACTION),
  );
  if (busy) return busy;
  await refresh();
  return { ok: true };
}

/**
 * Build the match schedule for a team round: every side against every other.
 *
 * Separate from the flight-based generator, which pairs individual players and
 * is skipped entirely for team rounds — running it there would fill the round
 * with matches nobody plays, and they would count toward the standings.
 *
 * Match.groupId is required, so the sides need a group to belong to. Rather
 * than borrow a flight built for individuals, this round gets its own, named
 * after it.
 */
export async function generateTeamMatches(stageId: string, replace = false): Promise<DrawResult> {
  const eventId = await requireStaff();
  await stageInEvent(eventId, stageId);
  const league = await leagueRefusal(eventId);
  if (league) return { ok: false, error: league };
  // "sides", not "draw": these are the Teams screen's matches, under its one
  // banner; the draw scope's own rule (a flighted knockout's) is not theirs.
  const locked = await refuseIfLocked(eventId, "sides", "change teams");
  if (locked) return locked;

  const stage = await prisma.stage.findUnique({ where: { id: stageId } });
  if (!stage) return { ok: false, error: "Round not found." };
  if (stage.type === CUP_SESSION) return { ok: false, error: CUP_SESSION_REFUSAL };
  if (!needsTeams(stage.format)) {
    return { ok: false, error: `${stage.format} is played by individuals — use the flight generator.` };
  }
  /**
   * ONLY A ROUND ROBIN DRAWS ITS MATCHES (2026-10-20). Teams & pairs offered
   * "Generate matches" on every team round, and this made them for a stroke
   * play four-ball too — matches nobody plays, in a round whose cards are filed
   * per side. The flight generator has refused the same for a medal round since
   * it was found there (`regroup.ts`): such matches can be scored and counted.
   */
  if (!generatesPairings(stage.type)) {
    return { ok: false, error: NO_MATCHES_TO_DRAW };
  }

  const teams = await prisma.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
    select: { id: true, stageId: true },
  });
  // Round-specific sides win over event-wide ones, matching teamsForStage —
  // otherwise a redrawn round would field every pairing twice.
  const scoped = teams.filter((t) => t.stageId === stageId);
  const use = scoped.length > 0 ? scoped : teams.filter((t) => t.stageId === null);
  if (use.length < 2) {
    return { ok: false, error: "Draw at least two sides before generating matches." };
  }

  const existing = await prisma.match.findMany({ where: { eventId, stageId }, select: { id: true } });
  if (existing.length > 0 && !replace) {
    return { ok: false, needsConfirm: true, existing: existing.length };
  }
  if (existing.length > 0) {
    // ONE rule for "has this round a result": a card with a stroke OR a tapped hole (B115b).
    const scored = await redrawRefusalFor(eventId, stageId);
    if (scored) return { ok: false, error: scored };
  }

  /**
   * ALL OR NOTHING: removing the old matches, finding or making the carrier and
   * writing the schedule are ONE transaction, so a failure part-way (a
   * concurrent delete, a constraint, a dropped connection) leaves the round as
   * it was, never a part-drawn round robin.
   */
  let refusedInside: DrawResult | null;
  try {
  refusedInside = await prisma.$transaction(async (tx): Promise<DrawResult | null> => {
    // THE SAME RULE AGAIN ON THE TRANSACTION, UNDER LOCK (B115b, B134): the round's rows are locked first, so a tap in
    // flight is seen and a later one waits. The matches are then READ AGAIN under the lock (two first presses together each
    // saw none above and each wrote a round robin) and deleted by the ROUND, never by the ids read before the lock.
    const scoredNow = await redrawRefusalUnderLock(tx, eventId, stageId);
    const drawnNow = await tx.match.count({ where: { eventId, stageId } });
    // Only a round ALREADY drawn is a redraw; a first draw is not refused by cards that cannot belong to matches.
    if (scoredNow && drawnNow > 0) return { ok: false, error: scoredNow };
    if (drawnNow > 0 && !replace) return { ok: false, needsConfirm: true, existing: drawnNow };
    if (drawnNow > 0) await tx.match.deleteMany({ where: { eventId, stageId } });

    /**
     * THE CARRIER for this round's team matches, found by the ROUND.
     *
     * This was a find-or-create BY NAME, and the comment here said at length
     * that the string was really an identifier and that renaming it would "fail
     * to match the flight already there, create a second one beside it, and
     * split a club's matches across the two". All true — and the thing doing
     * the renaming was never the renumbering it guarded against. It was
     * `regenerateGroupsAndSchedule`, reusing rows by position and renaming them
     * in place. See `Group.stageId` and `matchCarrierGroup`.
     *
     * The name is now a label. The fallback below is the migration: a carrier
     * created before the column exists has no round, so it is found the old way
     * once and adopted. Scoped to `stageId: null` so it can never take a carrier
     * that already belongs to a different round.
     */
    const carrierName = await carrierNamesFor(tx, eventId, stage);
    const groupName = carrierName.name;
    let group = await tx.group.findFirst({ where: { eventId, stageId, isCarrier: true } });
    if (!group) {
      // Pre-column carrier — claims neither axis, so the name is the only
      // evidence it is one. Adopted onto both. See `matchCarrierGroup`.
      const byName = await tx.group.findFirst({
        where: { eventId, name: carrierName.legacy, stageId: null, isCarrier: false },
      });
      if (byName) {
        group = await tx.group.update({
          where: { id: byName.id },
          data: { stageId, isCarrier: true },
        });
      }
    }
    if (!group) {
      const maxPos = await tx.group.aggregate({ where: { eventId }, _max: { position: true } });
      group = await tx.group.create({
        data: {
          eventId,
          stageId,
          isCarrier: true,
          name: groupName,
          position: (maxPos._max.position ?? -1) + 1,
        },
      });
    }

    const emptyHoles = JSON.stringify(new Array(holesPlayed(stage.holes)).fill(null));
    const schedule = roundRobinSchedule(use.map((t) => t.id));
    // ONE statement: a pairing that cannot be written takes the whole schedule with it.
    await tx.match.createMany({
      data: schedule.map((pairing) => ({
        eventId,
        stageId,
        groupId: group!.id,
        round: pairing.round,
        // The sides are teams, so the player columns stay empty rather than
        // being repurposed — a column whose meaning depends on the format is
        // exactly what silently mis-joins later.
        playerAId: "",
        playerBId: "",
        teamAId: pairing.aId,
        teamBId: pairing.bId,
        holes: emptyHoles,
      })),
    });
    return null;
  });
  } catch (e) {
    if (redrawBusy(e)) return { ok: false, error: REDRAW_BUSY_REFUSAL };
    throw e;
  }
  if (refusedInside) return refusedInside;

  await refresh();
  return { ok: true };
}

export interface DrawResult extends TeamResult {
  /** Set when the draw would replace sides that already exist. */
  needsConfirm?: boolean;
  existing?: number;
  /** How many OTHER rounds of this format had no sides and were given the same ones. */
  alsoRounds?: number;
}

/**
 * Draw sides automatically for a round, balancing them by handicap.
 *
 * Refuses to silently replace existing sides — an organizer who has spent
 * twenty minutes arranging a member-guest draw should not lose it to a
 * misplaced click. Pass `replace` to go ahead.
 */
export async function autoDrawTeams(
  stageId: string,
  replace = false,
): Promise<DrawResult> {
  const eventId = await requireStaff();
  await stageInEvent(eventId, stageId);
  const league = await leagueRefusal(eventId);
  if (league) return { ok: false, error: league };
  const locked = await refuseIfLocked(eventId, "sides", "change teams");
  if (locked) return locked;

  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { format: true, type: true } });
  if (!stage) return { ok: false, error: "Round not found." };
  if (stage.type === CUP_SESSION) return { ok: false, error: CUP_SESSION_REFUSAL };
  if (!needsTeams(stage.format)) {
    return { ok: false, error: `${stage.format} is played by individuals, not teams.` };
  }

  const existing = await prisma.team.findMany({ where: { eventId, stageId }, select: { id: true } });
  if (existing.length > 0 && !replace) {
    return { ok: false, needsConfirm: true, existing: existing.length };
  }
  if (existing.length > 0) {
    // Sides are deleted under their matches, so ask the one rule of the round (a card with a stroke OR a tapped hole).
    const scored = await redrawRefusalFor(eventId, stageId);
    if (scored) return { ok: false, error: scored };
  }

  const players = await prisma.player.findMany({
    where: { eventId, status: "confirmed" },
    select: { id: true, handicap: true, handicapType: true },
    orderBy: { seed: "asc" },
  });
  if (players.length === 0) return { ok: false, error: "No confirmed players to draw." };

  /**
   * THE SIZE TO AIM FOR, WHICH IS NOT THE MINIMUM.
   *
   * This read `sideSizeRange(stage.format).min`, and was only ever right
   * because the two were the same number for every format — `sideSizeRange`
   * returned `min: sideSize`. The moment a format declared a real minimum
   * below its default, this would have drawn a scramble field into PAIRS.
   *
   * `snakeDraw`'s own parameter is named `sideSize`, so passing the floor was
   * always the wrong quantity; it just had no way to show.
   *
   * Strongest with weakest on the eighteen-hole index: a nine-hole 6.8 is a 13.6, not the best player here (H13 15).
   */
  const sides = snakeDraw(inEighteens(players), findFormat(stage.format).sideSize, sideSizeRange(stage.format));

  /**
   * AND THE SAME PAIRS FOR EVERY OTHER ROUND OF THIS FORMAT THAT HAS NONE
   * (2026-10-10). A two-round better-ball is the same sixty pairs twice. Walked
   * on a club's: the secretary drew sides for Round 1, launched — which locks
   * setup — and Round 2 had no sides at all. Its tee sheet was then drawn
   * player by player and split every partnership, with nothing on screen to
   * say why, and drawing Round 2's sides meant unlocking setup mid-event.
   *
   * Only rounds with NO sides yet are filled, so a club that pairs differently
   * each round keeps what it built; and never a FINISHED one nobody named: its strokes
   * are its result. The round drawn by name is filled, finished or not. Sides
   * drawn into a round already frozen are given their own figure (below).
   */
  let empty: string[] = [];
  /**
   * ALL OR NOTHING, AND UNDER LOCK (B124, B134): the old sides' removal and the new sides' writing are ONE transaction, and
   * it re-asks the redraw rule under the round's row locks before deleting anything. Two statements per round (the sides,
   * then their members), not two per side, so sixty pairs over two rounds stays well inside the timeout. The rounds to fill
   * are read here too, so two draws at once never fill one round twice.
   */
  let refusedInside: DrawResult | null;
  try {
    refusedInside = await prisma.$transaction(
      async (tx): Promise<DrawResult | null> => {
        const scoredNow = await redrawRefusalUnderLock(tx, eventId, stageId);
        const completed = await refuseIfCompleted(eventId, "sides", "change teams", tx);
        if (completed) return completed;
        const nowThere = await tx.team.count({ where: { eventId, stageId } });
        if (nowThere > 0 && scoredNow) return { ok: false, error: scoredNow };
        if (nowThere > 0 && !replace) return { ok: false, needsConfirm: true, existing: nowThere };
        if (nowThere > 0) await tx.team.deleteMany({ where: { eventId, stageId } });
        const others = await tx.stage.findMany({
          where: { eventId, id: { not: stageId }, format: stage.format, type: { not: CUP_SESSION }, closedAt: null },
          select: { id: true, _count: { select: { teams: true } } },
        });
        empty = others.filter((s) => s._count.teams === 0).map((s) => s.id);
        for (const round of [stageId, ...empty]) {
          const made = await tx.team.createManyAndReturn({
            data: sides.map((_, i) => ({ eventId, stageId: round, name: `Team ${i + 1}`, seed: i + 1 })),
            select: { id: true, seed: true },
          });
          const idBySeed = new Map(made.map((t) => [t.seed, t.id]));
          await tx.teamMember.createMany({
            data: sides.flatMap((side, i) =>
              side.map((p, pos) => ({ teamId: idBySeed.get(i + 1)!, playerId: p.id, position: pos })),
            ),
          });
        }
        // A BEST BALL ROUND ALREADY FROZEN (a card in from a player on no side) is drawn into at the sides' own figure,
        // here with the sides: until 11 Dec 2026 the draw never asked, so a new pair counting both balls kept the 85%
        // its players froze at on no side.
        await drawnSidesTakeTheirFigure(tx, eventId, [stageId, ...empty]);
        return null;
      },
      SIDE_WRITE_TRANSACTION,
    );
  } catch (e) {
    if (redrawBusy(e)) return { ok: false, error: REDRAW_BUSY_REFUSAL };
    throw e;
  }
  if (refusedInside) return refusedInside;

  await refresh();
  return { ok: true, alsoRounds: empty.length };
}

/**
 * Set the committee's handicap allowance for a round: a team round's, from its
 * own panel, or an individual net round's, from the line on its card
 * (`RoundAllowance`, 2026-10-13).
 *
 * REFUSED on a round that takes no allowance — a gross medal, a singles match,
 * skins, a round scored by hand. No screen offers the control there, and this
 * is a public endpoint: a figure stored on a singles match would be read by the
 * screens that show its strokes and not by the reader that decides its holes
 * (`docs/deferred-register.md`), two answers about one match. Clearing is
 * always allowed, so a figure left behind by a change of format can be removed.
 *
 * Zero clears it and returns the round to the allowance its format
 * recommends — a stored 0 is an absence of opinion, not a 0% allowance.
 *
 * Capped at 100 because an allowance above full handicap isn't a committee
 * decision, it's a typo, and it would hand out strokes nobody has.
 */
export async function setStageAllowance(
  stageId: string,
  percent: number,
  force = false,
): Promise<TeamResult> {
  const eventId = await requireStaff();
  await stageInEvent(eventId, stageId);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    // "1 to 100", not "0 to 100": zero is accepted here as "back to the
    // recommendation", which is not an allowance anybody can type.
    return { ok: false, error: "Enter an allowance from 1 to 100 percent." };
  }
  const current = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { format: true, handicapAllowance: true, type: true, scoringBasis: true, countBest: true },
  });
  const next = Math.round(percent);
  if (next > 0 && current && !roundTakesAllowance(current)) {
    return { ok: false, error: "This round takes no handicap allowance, so there is none to set." };
  }
  /**
   * THE ROUNDS RULE (J12, PR 7b; `domain/round-change.ts`): open until the
   * round has scores, then asked with the Golf Pro's sentence and — once
   * confirmed — recomputed and logged; refused once completed, or on a round
   * whose matches are recorded. Compared as the allowance IN FORCE, so "back to
   * the recommended 90%" on a round already playing 90% is not a change.
   */
  const was = current ? effectiveAllowance(current.format, current.handicapAllowance, current.type) : 0;
  const now = current ? effectiveAllowance(current.format, next, current.type) : 0;
  // A Best Ball round has a figure per side (S7), so one round figure cannot say whether every side's is unchanged:
  // there any change to the committee's figure is asked about.
  const perSide = !!current && findFormat(current.format).name === "Best Ball" && current.handicapAllowance !== next;
  const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed: !!current && (was !== now || perSide), force });
  if ("refused" in gate) return gate.refused;
  if ("asked" in gate) return gate.asked;
  // Recent changes says what the sides played and what they play now: in Best Ball each side's own, read as the card,
  // the print and the report read it (`teamAllowanceShort`), so fours at 75% are never recorded as having been at 85%.
  const sheet = current && gate.go ? await bestBallSheetFacts(eventId, { id: stageId, ...current }) : null;
  const said = (handicapAllowance: number, figure: number) => (sheet && current ? teamAllowanceShort({ ...current, handicapAllowance }, sheet) : `${figure}%`);
  await prisma.stage.update({
    where: { id: stageId },
    data: { handicapAllowance: next },
  });
  await afterTermChange(eventId, gate.go, `${await roundWordsFor(eventId, stageId)}: handicap allowance ${said(current?.handicapAllowance ?? 0, was)} → ${said(next, now)}`);
  await refresh();
  return { ok: true };
}

/**
 * Set how many partners' scores count on each hole.
 *
 * Four-ball and best ball count one. Counting the best two or three of four
 * is a common club and society variation, and it is the same engine with a
 * different count — not a different format.
 *
 * Zero clears the setting and returns the round to counting one.
 *
 * A finished round's count is refused; a Best Ball round's count is its allowance and is asked of the rounds
 * rule, re-pricing every ball once confirmed (below, Golf Product Lead ruling point 5) — and, like the allowance,
 * it is not held by the launch lock (ruling of 10 Dec 2026), only by completion. Every other format's count is.
 */
export async function setStageCountBest(
  stageId: string,
  count: number,
  force = false,
): Promise<TeamResult> {
  const eventId = await requireStaff();
  await stageInEvent(eventId, stageId);
  const stage = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { format: true, countBest: true, closedAt: true },
  });
  /**
   * WHICH DOOR (Golf Product Lead ruling, 10 Dec 2026; `countIsTheAllowance`). A Best Ball round's count is its
   * allowance, so it follows the allowance out of the launch lock: refused here only once the tournament is completed
   * (the 'rounds' scope, read completion-only), then asked of the rounds rule below. Every other format's count is how
   * the round is scored and stays a term held by the 'rounds' lock from launch.
   */
  if (stage && countIsTheAllowance(stage.format)) {
    const completed = await refuseIfCompleted(eventId, "rounds", "change how many scores count");
    if (completed) return completed;
  } else {
    const locked = await refuseIfLocked(eventId, "rounds", "change how many scores count");
    if (locked) return locked;
  }

  if (!Number.isFinite(count) || count < 0) {
    return { ok: false, error: "Enter how many scores count, or 0 to use the format's default." };
  }

  const max = sideSizeRange(stage?.format ?? "").max;
  if (count > max) {
    return {
      ok: false,
      error: `${stage?.format} plays at most ${max} a side, so no more than ${max} scores can count.`,
    };
  }
  if (!stage) return { ok: false, error: "That round isn’t in this tournament." };

  const fromCount = effectiveCountBest(stage.format, stage.countBest);
  const toCount = effectiveCountBest(stage.format, Math.round(count));
  const changed = fromCount !== toCount;
  // A finished round's results stand: its count is not changed under them (Golf Product Lead ruling, point 5).
  if (changed && stage.closedAt) return { ok: false, error: countFinishedRefusal(await roundWordsFor(eventId, stageId)) };

  /**
   * A BEST BALL ROUND'S COUNT IS ITS ALLOWANCE (ruling point 5, `domain/best-ball-count-change.ts`): Appendix C
   * prices the shape, so the count takes the allowance's row of the rounds rule — refused where the allowance would
   * be (a completed tournament, recorded matches, a cut made out of it), asked once after scores with what happens
   * to each side's figure, then every frozen row of the round re-priced at the new count's figure and the change
   * written to Recent changes. Before, the confirm promised a re-score and the figure stayed behind.
   */
  if (countIsTheAllowance(stage.format)) {
    const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed, force });
    if ("refused" in gate) return gate.refused;
    const label = await roundWordsFor(eventId, stageId);
    const plan = changed ? await bestBallCountChange(eventId, stageId, toCount) : null;
    if ("asked" in gate) {
      return { ...gate.asked, ...(plan ? countChangeAsk(label, gate.asked.cards, fromCount, toCount, plan, await stakedNetPotsOn(eventId, stageId)) : {}) };
    }
    if (!changed) {
      await prisma.stage.update({ where: { id: stageId }, data: { countBest: Math.round(count) } });
      await refresh();
      return { ok: true };
    }
    const busy = await refusedIfBusy(async () => {
      await setBestBallCount(eventId, stageId, Math.round(count), toCount);
      return null;
    }, EVENT_BUSY_REFUSAL);
    if (busy) return busy;
    if (plan) await afterTermChange(eventId, gate.go, countChangeAuditLine(label, fromCount, toCount, plan));
    await refresh();
    return gate.go && plan ? { ok: true, done: countChangeDone(label, toCount, gate.go.cards, plan) } : { ok: true };
  }

  const refusal = await rescoreRefusal(
    eventId,
    stageId,
    !!stage &&
      effectiveCountBest(stage.format, stage.countBest) !==
        effectiveCountBest(stage.format, Math.round(count)),
    force,
  );
  if (refusal) return refusal;

  await prisma.stage.update({
    where: { id: stageId },
    data: { countBest: Math.round(count) },
  });
  await refresh();
  return { ok: true };
}

/**
 * RE-WORK THIS SIDE'S ALLOWANCE (F-1515-2; PE design and Golf Pro check, 10 Dec 2026).
 *
 * A Best Ball side that has begun keeps the figure it began at (golfpro-f1515-1). Where that is not the figure for
 * its shape as drawn now — a four whose lone member saved hole 1 before the desk typed his partners, playing 85
 * where a four counting one is 75 — the committee may put it right with this press: every frozen member's row of
 * this side, in this round, takes the shape's figure (`reworkSide`). Gross is untouched; net is worked at read.
 *
 * WHO: Organizer or assistant organizer of the open tournament (`requireStaff`; the Golf Product Lead, 10 Dec: an
 * assistant may change the allowance). A player, a stranger and another club's staff are refused by the gate.
 * WHICH DOOR: the allowance's, as the Best Ball count takes it (`setStageCountBest`): the `rounds` scope read
 * completion-only, then the rounds rule (`beforeTermChange`, kind `allowance`), which refuses a round of matches
 * with a result and a round a cut was made out of, and asks once with this side's cards. A finished round is
 * refused (untick it first: Golf Pro, 4.4). A committee's flat figure and a round kept at the figure it began at
 * have no side figure to re-work. Every refusal is returned in words before anything is written; completion and the
 * finished round are asked again inside the write, under the event's lock (`reworkSide`).
 * RECORDED every time something is written: after play by `afterTermChange`, and with no result in the round (frozen
 * rows can outlive the cards) by the same line without "after play", because no card was worked again.
 */
export async function reworkSideAllowance(teamId: string, stageId: string, force = false): Promise<TeamResult> {
  const eventId = await requireStaff();
  // A public endpoint: two ids of a sane length, and a confirm only when it is exactly `true`.
  if (typeof teamId !== "string" || typeof stageId !== "string" || !teamId || !stageId || teamId.length > 64 || stageId.length > 64) {
    return { ok: false, error: REWORK_NOT_A_SIDE };
  }
  const confirmed = force === true;
  // The tenant, asked where the ids arrive: the round and the team are this tournament's, else no such side here.
  const [ownRound, ownTeam] = await Promise.all([
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true } }),
    prisma.team.findFirst({ where: { id: teamId, eventId }, select: { id: true } }),
  ]);
  if (!ownRound || !ownTeam) return { ok: false, error: REWORK_NOT_A_SIDE };
  // And the team is one of the round's sides (`sidesOfRound`, read by event).
  const facts = await sideReworksOn(prisma, eventId, stageId);
  const side = facts?.sides.find((s) => s.id === teamId);
  if (!facts || !side) return { ok: false, error: REWORK_NOT_A_SIDE };
  if (!facts.round.bestBall) return { ok: false, error: REWORK_NOT_BEST_BALL };
  const completed = await refuseIfCompleted(eventId, "rounds", "re-work a side’s allowance");
  if (completed) return completed;
  const label = await roundWordsFor(eventId, stageId);
  if (facts.round.finished) return { ok: false, error: reworkFinishedRefusal(label) };
  if (facts.round.handicapAllowance > 0) return { ok: false, error: reworkFlatRefusal(label, facts.round.handicapAllowance) };
  if (facts.round.pinned) return { ok: false, error: reworkPinnedRefusal(label, isHeadToHead(facts.round.type) ? FOUR_BALL_MATCH_PLAY : FOUR_BALL_STROKE_PLAY) };
  // A second press, or a side whose figures already agree: nothing to ask, nothing written, nothing logged.
  // The screen that pressed was drawn before that was so, so it is drawn again: its line goes and these words show.
  if (!side.plan) {
    await refresh();
    return { ok: true, done: REWORK_NOTHING };
  }

  const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed: true, force: confirmed });
  if ("refused" in gate) return gate.refused;
  const cards = await sideCardCount(eventId, stageId, side.id, side.memberIds);
  if ("asked" in gate) return { ...gate.asked, cards, ...reworkAsk(facts.round, side.plan, cards, await stakedNetPotsOn(eventId, stageId)) };

  const written = await refusedIfBusy(() =>
    reworkSide(eventId, stageId, side.id, {
      label,
      completedNow: (tx) => refuseIfCompleted(eventId, "rounds", "re-work a side’s allowance", tx),
    }),
  );
  if (written && "error" in written) return written;
  if (!written) {
    await refresh();
    return { ok: true, done: REWORK_NOTHING };
  }
  const record = reworkAuditLine(label, facts.round, written.plan);
  if (gate.go) await afterTermChange(eventId, { ...gate.go, cards }, record);
  else await logAudit(eventId, "round.recomputed", record);
  await drawAgainIfClosed(eventId, stageId);
  await refresh();
  return { ok: true, done: reworkDone(written.plan, cards) };
}

/**
 * Set the committee's per-player allowance shares for a team round.
 *
 * Greensomes is 60% of the lower handicap plus 40% of the higher — the
 * published WHS recommendation — but clubs play 50/50 and 55/45 too, and
 * `handicapAllowance` is a single number that cannot say any of them.
 *
 * An empty list clears the setting and returns the round to the split its
 * format recommends, the same way zero does for the flat allowance.
 *
 * The length is checked against the format's own side size rather than
 * accepted loosely: `sideHandicap` gives a position with no weight a share of
 * zero, so a list one short would quietly drop a player's handicap out of the
 * calculation instead of failing. Better to refuse it here and say why.
 */
export async function setStageAllowanceWeights(
  stageId: string,
  weights: number[],
  force = false,
): Promise<TeamResult> {
  const eventId = await requireStaff();
  // The handicap split, like the allowance — a term of the round, asked of the
  // rounds rule (J12, PR 7b) as the allowance is.
  await stageInEvent(eventId, stageId);

  const stored = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { allowanceWeights: true },
  });
  const same = (a: number[], b: number[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  const shares = (w: readonly number[]) => (w.length ? w.map((x) => `${x}%`).join("/") : "the recommended split");

  if (weights.length === 0) {
    const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed: (stored?.allowanceWeights.length ?? 0) > 0, force });
    if ("refused" in gate) return gate.refused;
    if ("asked" in gate) return gate.asked;
    await prisma.stage.update({ where: { id: stageId }, data: { allowanceWeights: [] } });
    await afterTermChange(eventId, gate.go, `${await roundWordsFor(eventId, stageId)}: handicap split ${shares(stored?.allowanceWeights ?? [])} → ${shares([])}`);
    await refresh();
    return { ok: true };
  }

  if (weights.some((w) => !Number.isFinite(w) || w < 0 || w > 100)) {
    return { ok: false, error: "Each share must be between 0 and 100 percent." };
  }
  if (weights.every((w) => w === 0)) {
    return { ok: false, error: "At least one share has to be above zero." };
  }

  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { format: true } });
  const expected = findFormat(stage?.format ?? "").sideSize;
  if (weights.length !== expected) {
    return {
      ok: false,
      error: `${stage?.format} plays ${expected} to a side, so it needs ${expected} shares.`,
    };
  }

  const wanted = weights.map((w) => Math.round(w));
  const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed: !same(stored?.allowanceWeights ?? [], wanted), force });
  if ("refused" in gate) return gate.refused;
  if ("asked" in gate) return gate.asked;

  await prisma.stage.update({
    where: { id: stageId },
    data: { allowanceWeights: wanted },
  });
  await afterTermChange(eventId, gate.go, `${await roundWordsFor(eventId, stageId)}: handicap split ${shares(stored?.allowanceWeights ?? [])} → ${shares(wanted)}`);
  await refresh();
  return { ok: true };
}
