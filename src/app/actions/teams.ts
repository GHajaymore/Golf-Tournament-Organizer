"use server";
import { drawAgainIfClosed } from "@/lib/services/knockout-result";
import { revalidatePath } from "next/cache";
import { drawSideMatches, sidesToDraw } from "@/lib/services/draw-sides";
import { cutCannotBeMade, cutFeederOf } from "@/lib/domain/cut-ready";
import { roundLabel } from "@/lib/domain/round-label";
import { boardChanged } from "@/lib/services/board-refresh";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { sideSizeRange, needsTeams, findFormat } from "@/lib/formats";
import { effectiveAllowance, effectiveCountBest, snakeDraw } from "@/lib/services/teams";
import {
  bestBallAllowanceSaid,
  FOUR_BALL_MATCH_PLAY,
  FOUR_BALL_STROKE_PLAY,
  recommendedAllowance,
  roundTakesAllowance,
} from "@/lib/round-allowance";
import { allowanceBackWords, allowanceInForceWords, countBackWords, countWords, roundSplitShares, splitBackWords } from "@/lib/round-allowance-words";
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
import { inEighteens } from "@/lib/domain/stored-index";
import { refuseIfCompleted, refuseIfLocked } from "@/lib/services/tournament-status";
import { afterTermChange, beforeTermChange, roundRefusal } from "@/lib/services/round-change";
import { logAudit, roundWordsFor } from "@/lib/services/action-shared";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { enteredCardCount, EVENT_BUSY_REFUSAL, lockEventFirst, REDRAW_BUSY_REFUSAL, redrawBusy, redrawRefusalFor, redrawRefusalUnderLock, refusedIfBusy } from "@/lib/services/round-cards";
import { isLeaguePointsSystem, LEAGUE_SIDES_REFUSAL } from "@/lib/domain/league-meeting";
import { TEAM_SESSION as CUP_SESSION } from "@/lib/services/cup";
import { cupPairsRefusal } from "@/lib/services/cup-lineup";
import { generatesPairings, isHeadToHead } from "@/lib/stage-types";
import { SIDE_NAME_MAX } from "@/lib/domain/typed-limits";
import {
  changedToTheStandard,
  choseOverUnseen,
  EACH_ROUNDS_OWN,
  pressedOverUnseen,
  sameFigure,
  typedOverSplit,
  typedOverUnseen,
  USE_THE_STANDARD,
  type PressKind,
  type Saw,
  type SeenFact,
} from "@/lib/domain/seen-figure";
import { movedInBetween, pressAsSeen, pressKindOf, sawOf, seenOf } from "@/lib/services/seen-press";

const NO_MATCHES_TO_DRAW = "Only a round robin draws matches between sides — this round has none to draw.";

/**
 * A team cup session's sides and matches are its LINEUP, set on the Team cup
 * screen. The draw and generator here would replace them with an
 * every-side-plays-every-side round robin, so they refuse (2026-09-28). And
 * since 14 Dec 2026 so do the five presses that make, name, remove, fill and
 * empty one side (`cupPairsRefusal`, asked before the lock, whose way out is not
 * theirs): a pair removed here left its match behind with nobody on one side.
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
  /** A figure typed over one this person never saw (D19-UNTOUCHED-BOX): what the club stores, for the screen's box. */
  changed?: Record<string, unknown>;
  /** Said beside the Saved: another screen stored what this press asked for, the standard itself (`changedToTheStandard`). */
  said?: string;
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
  const cupPairs = await cupPairsRefusal(eventId, { stageId });
  if (cupPairs) return { ok: false, error: cupPairs };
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
  const cupPairs = await cupPairsRefusal(eventId, { teamId });
  if (cupPairs) return { ok: false, error: cupPairs };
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
  const cupPairs = await cupPairsRefusal(eventId, { teamId });
  if (cupPairs) return { ok: false, error: cupPairs };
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
  const cupPairs = await cupPairsRefusal(eventId, { teamId });
  if (cupPairs) return { ok: false, error: cupPairs };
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
  const cupPairs = await cupPairsRefusal(eventId, { teamId });
  if (cupPairs) return { ok: false, error: cupPairs };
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
  // A round with a cut into it is drawn from the sides that go through (H7 F1), by the press that makes the cut.
  if (stage.cutEnabled) {
    const rounds = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, format: true } });
    const line = cutFeederOf(rounds, stageId);
    if (line) {
      const [from, into] = [roundLabel(rounds, line.feeder.id), roundLabel(rounds, stageId)];
      return {
        ok: false,
        error: cutCannotBeMade(rounds, stageId) ?? `${into} is for the sides that make the cut out of ${from}. Once ${from} is finished, press Draw ${into}'s matches on Tee times & draw.`,
      };
    }
  }

  // Round-specific sides win over event-wide ones, matching teamsForStage —
  // otherwise a redrawn round would field every pairing twice (`sidesOfRound`).
  const sides = await sidesToDraw(eventId, stageId, "", null);
  if ("refused" in sides) return { ok: false, error: sides.refused };

  const existing = await prisma.match.findMany({ where: { eventId, stageId }, select: { id: true } });
  if (existing.length > 0 && !replace) {
    return { ok: false, needsConfirm: true, existing: existing.length };
  }
  if (existing.length > 0) {
    // ONE rule for "has this round a result": a card with a stroke OR a tapped hole (B115b).
    const scored = await redrawRefusalFor(eventId, stageId);
    if (scored) return { ok: false, error: scored };
  }

  let drawn: Awaited<ReturnType<typeof drawSideMatches>>;
  try {
    drawn = await drawSideMatches(eventId, stage, sides.ids, replace);
  } catch (e) {
    if (redrawBusy(e)) return { ok: false, error: REDRAW_BUSY_REFUSAL };
    throw e;
  }
  if (drawn && "played" in drawn) return { ok: false, error: drawn.played };
  if (drawn) return { ok: false, needsConfirm: true, existing: drawn.existing };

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

/** A Best Ball round: each side has its own figure (S7), so the committee's figure is compared and said as the card says it. */
const perSideRound = (format: string): boolean => findFormat(format).name === "Best Ball";
/**
 * WHERE THE COMMITTEE'S FIGURE IS COMPARED AS STORED, never as the allowance in force: a Best Ball round, since each side has its
 * own (7a), and a round scored by a split (`roundSplitShares`), whose "no figure" is the split and not the flat figure its format
 * stores. A flat share of the combined handicaps and a split are never the same allowance, whatever the number (the Golf Product
 * Lead, 23 Dec 2026, F4e): a press that saw a flat figure equal to the stored one is not a press that saw the split.
 */
const comparedAsStored = (round: { format: string; allowanceWeights: readonly number[] }): boolean =>
  perSideRound(round.format) || roundSplitShares(round) !== null;
/**
 * THE ROUND'S ALLOWANCE AS ONE FACT THAT DECIDES (D19-UNTOUCHED-BOX piece D; the Golf Product Lead's ruling of 22 Dec 2026, 7):
 * compared as the allowance IN FORCE, so a press for the recommendation over a round already back on it is Saved (rule 4); a Best
 * Ball round and a split round compare the stored figure itself (`comparedAsStored`).
 */
const allowanceFacts = (round: { format: string; type: string; allowanceWeights: readonly number[] }): readonly SeenFact[] => {
  const asStored = comparedAsStored(round);
  return [
    {
      name: "allowance",
      parts: ["allowance"],
      decides: true,
      clean: (_part, value) => {
        const figure = Math.round(Number(value) || 0);
        return asStored ? figure : effectiveAllowance(round.format, figure, round.type);
      },
    },
  ];
};
/** Shares as stored: whole percentages, best player first. */
const sharesOf = (value: unknown): number[] => (Array.isArray(value) ? value.map((w) => Math.round(Number(w) || 0)) : []);
/**
 * THE COMMITTEE'S OWN SPLIT AS ONE FACT THAT DECIDES, judged as the allowance is (rule 2): the shares as stored, best player first,
 * [] for none (the format's own split in force).
 */
const SPLIT_FACTS: readonly SeenFact[] = [
  { name: "split", parts: ["weights"], decides: true, clean: (_part, value) => sharesOf(value) },
];
/**
 * THE SAME FACT WHERE SHARES ARE TYPED (the Golf Product Lead, 24 Dec 2026, third sheet, 2): with none of the committee's the round
 * plays its format's own split, so 60 / 40 typed over none is what the pair plays already. Not where a flat figure is in force: there
 * the format's own split is not what the round plays (`sidePlayingHandicap`) and the committee's typed one is.
 */
const typedSplitFacts = (round: { format: string; handicapAllowance: number }): readonly SeenFact[] => [
  {
    name: "split",
    parts: ["weights"],
    decides: true,
    clean: (_part, value) => {
      const shares = sharesOf(value);
      return shares.length > 0 || round.handicapAllowance > 0 ? shares : (roundSplitShares({ format: round.format, allowanceWeights: [] }) ?? []);
    },
  },
];
/** HOW MANY SCORES COUNT, AS ONE FACT THAT DECIDES (the same ruling): compared as the round plays it, so none set is one (CB-3). */
const countFacts = (format: string): readonly SeenFact[] => [
  { name: "countBest", parts: ["countBest"], decides: true, clean: (_part, value) => effectiveCountBest(format, Math.round(Number(value) || 0)) },
];
/** The split the club holds, for the WHERE of a write that may only go over it. */
const overSplit = (held: readonly number[]) => (held.length > 0 ? { equals: [...held] } : { isEmpty: true });
/**
 * A split typed, or the split's own Back pressed, over one this person never saw (the same ruling): the first half names the SPLIT
 * held, the format's own where the committee has none, even with a flat figure in force, since the split is what she is replacing.
 * `typed` is null for the Back button, quoted as Teams & pairs draws it (`splitBackWords`).
 */
function splitRefusal(round: { format: string; type: string }, held: readonly number[], typed: readonly number[] | null): TeamResult {
  const now = allowanceInForceWords({ ...round, handicapAllowance: 0 }, roundSplitShares({ format: round.format, allowanceWeights: held }), null);
  const own = roundSplitShares({ format: round.format, allowanceWeights: [] });
  const error = typed
    ? typedOverUnseen(now, typed.join(" / "))
    : pressedOverUnseen(now, splitBackWords(own, recommendedAllowance(round.format, round.type)));
  revalidatePath("/", "layout");
  return { ok: false, error, changed: { weights: [...held] } };
}
/** The count a round holds, read behind the Event lock: a change of it on its way in is waited for, and seen. Writes nothing. */
const countBehindTheLock = (eventId: string, stageId: string): Promise<number | undefined> =>
  prisma.$transaction(async (tx) => {
    await lockEventFirst(tx, eventId);
    return (await tx.stage.findFirst({ where: { id: stageId, eventId }, select: { countBest: true } }))?.countBest;
  }, SIDE_WRITE_TRANSACTION);
/** The same, of how many scores count: a choice in a list, or a way back quoted as the screen that sent it draws it. */
function countRefusal(format: string, held: number, sent: number, by?: PressKind): TeamResult {
  const now = countWords(effectiveCountBest(format, held), sideSizeRange(format).max);
  const how = by ?? (sent > 0 ? "chose" : "back");
  const error =
    how === "standard"
      ? pressedOverUnseen(now, USE_THE_STANDARD)
      : how === "back"
        ? pressedOverUnseen(now, countBackWords(format))
        : choseOverUnseen(now, countWords(effectiveCountBest(format, sent), sideSizeRange(format).max));
  revalidatePath("/", "layout");
  return { ok: false, error, changed: { countBest: held } };
}
/**
 * A figure typed, or Back pressed, over one this person never saw (7a, 7c; the Golf Product Lead's "The allowance refusal on Best
 * Ball and split rounds", 23 Dec 2026): the figure in force named as the card says it (`allowanceInForceWords`), never "0%" and
 * never a flat figure no side plays, and the Back button quoted in its own words (`allowanceBackWords`, the function the buttons
 * read). A figure typed over a split back in force is "not saved": no flat box is drawn there, so nobody is told to type again.
 * The figure the club stores is handed back for the box.
 *
 * The second half names the control as the screen that sent it draws it (the Golf Product Lead's "The allowance refusal on Rounds &
 * formats", 23 Dec 2026, 2): `by`, one of the fixed `PRESS_KINDS`. Use the standard in its button's own words; a choice by its
 * figure, or as each round's own; a figure typed as typed, the standard included (it travels as 0). A press that does not say is
 * said as it always was: a figure typed, or 0 as the Back button.
 */
async function allowanceRefusal(
  eventId: string,
  stageId: string,
  round: { format: string; type: string; countBest: number; allowanceWeights: readonly number[] },
  held: number,
  sent: number,
  by?: PressKind,
): Promise<TeamResult> {
  const sheet = perSideRound(round.format) ? await bestBallSheetFacts(eventId, { id: stageId, ...round }) : null;
  const shares = roundSplitShares(round);
  const said = (handicapAllowance: number) => allowanceInForceWords({ ...round, handicapAllowance }, shares, sheet);
  const now = said(held);
  const recommended = recommendedAllowance(round.format, round.type);
  const back = allowanceBackWords({
    shares,
    bestBall: bestBallAllowanceSaid({ ...round, handicapAllowance: held }, sheet),
    recommended,
  });
  const how = by ?? (sent > 0 ? "typed" : "back");
  /** The figure asked for, as its control showed it: 0 is the round's standard. */
  const asked = `${sent > 0 ? sent : recommended}%`;
  const typed = () => (held === 0 && shares !== null ? typedOverSplit(now, asked) : typedOverUnseen(now, asked));
  const pressed = how === "standard" ? USE_THE_STANDARD : `Back to ${back}`;
  const error =
    how === "typed"
      ? typed()
      : how === "chose"
        ? choseOverUnseen(now, asked)
        : how === "each"
          ? choseOverUnseen(now, EACH_ROUNDS_OWN)
          : pressedOverUnseen(now, pressed);
  revalidatePath("/", "layout");
  return { ok: false, error, changed: { allowance: held } };
}

/**
 * A press for the allowance the club already holds in force (rule 4), over a figure that moved since this person saw it, where the
 * figure stored is not the one sent: another screen stored the standard figure itself (held 95%, sent 0, on a round whose standard is
 * 95%), or put the round back on it. After a lost answer the person has seen several, and a figure among them did not move.
 */
const landedOnTheStandard = (facts: readonly SeenFact[], held: number, sent: number, saw: unknown): boolean => {
  const seen = (seenOf({ saw }) ?? []).map((record) => record.allowance).filter((figure) => figure !== undefined);
  return held !== sent && seen.length > 0 && !seen.some((figure) => sameFigure(facts[0], "allowance", figure, held));
};
/**
 * Saved, and nothing written (the Golf Product Lead's "The allowance refusal on Rounds & formats", 23 Dec 2026, 5): the line is no
 * longer changed, so its way back has gone and nobody is sent to press it again. The Saved says what happened
 * (`changedToTheStandard`).
 */
async function heldIsTheStandard(
  eventId: string,
  stageId: string,
  round: { format: string; type: string; countBest: number; allowanceWeights: readonly number[] },
  held: number,
): Promise<TeamResult> {
  const sheet = perSideRound(round.format) ? await bestBallSheetFacts(eventId, { id: stageId, ...round }) : null;
  await refresh();
  return { ok: true, said: changedToTheStandard(allowanceInForceWords({ ...round, handicapAllowance: held }, roundSplitShares(round), sheet)) };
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
  /**
   * What the person saw of the allowance when they began changing it (`saw.allowance`, the committee's figure as stored, 0 for
   * the recommendation), or after a lost answer every figure they saw, the newest first: D19-UNTOUCHED-BOX piece D, the Golf Product
   * Lead's ruling of 22 Dec 2026, 7. A press that says nothing of it is stored, as every press was before.
   */
  press?: { saw?: Saw; by?: PressKind },
): Promise<TeamResult> {
  const eventId = await requireStaff();
  await stageInEvent(eventId, stageId);
  // How it was pressed, for the refusal's words only (`PRESS_KINDS`): a public endpoint, so read at the boundary, never trusted.
  const by = pressKindOf(press);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    // "1 to 100", not "0 to 100": zero is accepted here as "back to the
    // recommendation", which is not an allowance anybody can type.
    return { ok: false, error: "Enter an allowance from 1 to 100 percent." };
  }
  const current = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { format: true, handicapAllowance: true, type: true, scoringBasis: true, countBest: true, allowanceWeights: true },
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
  // A Best Ball round has a figure per side (S7), so one round figure cannot say whether every side's is unchanged; a split
  // round's "no figure" is its split, never the flat figure its format stores (F4e, `comparedAsStored`), so a flat 100% and the
  // split are not one figure: there any change to the committee's figure as stored is a change, asked about and ruled on.
  const asStored = !!current && comparedAsStored(current) && current.handicapAllowance !== next;
  const changed = !!current && (was !== now || asStored);
  // The round's own refusal FIRST (completed, matches recorded, a cut made), in its own words alone: the lock is the true reason
  // nothing can be changed, so a stale press is never told to type again only to be refused by it (Golf, "Three sentences" 3 and
  // Gaps (c); `seen-press.ts`). The same map the gate reads below (`roundRefusal`), so the two cannot disagree.
  const roundSays = changed ? await roundRefusal(eventId, stageId, { kind: "allowance" }) : null;
  if (roundSays) return { ok: false, error: roundSays };
  /**
   * THE ALLOWANCE DECIDES EVERY PLAYING HANDICAP IN THE ROUND (rule 2): a figure typed, or Back to the recommendation pressed,
   * over one this person never saw is refused naming the figure in force, BEFORE the cards are asked about (7b: `force` answers the
   * cards question only, so a forced press is judged too). Compared as the allowance in force, the door's own rule above; a Best
   * Ball round and a split round compare the stored figure (`comparedAsStored`).
   */
  const facts: readonly SeenFact[] = current ? allowanceFacts(current) : [];
  const seen = current ? pressAsSeen(facts, { allowance: current.handicapAllowance }, { allowance: next, saw: press?.saw }) : null;
  if (current && seen && !seen.ok) return allowanceRefusal(eventId, stageId, current, current.handicapAllowance, next, by);
  // Another screen stored the standard figure itself over the one this person saw: Saved, nothing written (ruling 5).
  if (current && seen && seen.ok && seen.write.length === 0 && landedOnTheStandard(facts, current.handicapAllowance, next, press?.saw)) {
    return heldIsTheStandard(eventId, stageId, current, current.handicapAllowance);
  }
  const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed, force });
  if ("refused" in gate) return gate.refused;
  if ("asked" in gate) return gate.asked;
  // Recent changes says what the sides played and what they play now, as the card says it (`allowanceInForceWords`): in Best
  // Ball each side's own, read as the print and the report read it, so fours at 75% are never recorded as having been at 85%;
  // a split round its split, never the flat figure its format stores.
  const sheet = current && gate.go ? await bestBallSheetFacts(eventId, { id: stageId, ...current }) : null;
  const said = (handicapAllowance: number, figure: number) =>
    current ? allowanceInForceWords({ ...current, handicapAllowance }, roundSplitShares(current), sheet) : `${figure}%`;
  // Written only over the figure read, ALWAYS (a press judged "already held", rule 4, included): one another screen saved between
  // that read and this write finds no row (P2025) and is refused from a fresh read, never written over unseen.
  try {
    await prisma.stage.update({
      where: { id: stageId, ...(current ? { handicapAllowance: current.handicapAllowance } : {}) },
      data: { handicapAllowance: next },
    });
  } catch (e) {
    if (!(current && movedInBetween(e))) throw e;
    const heldNow = await prisma.stage.findUnique({ where: { id: stageId }, select: { handicapAllowance: true } });
    // Judged again on what landed (the Principal Engineer's re-read, finding 2): a press asking for what is now held is Saved.
    const figureNow = heldNow?.handicapAllowance ?? 0;
    const again = pressAsSeen(facts, { allowance: figureNow }, { allowance: next, saw: press?.saw });
    if (again.ok && again.write.length === 0) {
      if (landedOnTheStandard(facts, figureNow, next, press?.saw)) return heldIsTheStandard(eventId, stageId, current, figureNow);
      await refresh();
      return { ok: true };
    }
    return allowanceRefusal(eventId, stageId, current, figureNow, next, by);
  }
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
 *
 * A press that says what the person saw (`press.saw.countBest`, the count as stored, 0 for none) is judged as the allowance is (the
 * Golf Product Lead, 24 Dec 2026, third sheet, 2): the round's own refusal, then the count another screen chose since, then the
 * question about the cards; a yes to that question is judged again. A press that says nothing of it is stored, as before.
 */
export async function setStageCountBest(
  stageId: string,
  count: number,
  force = false,
  press?: { saw?: Saw; by?: PressKind },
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
  // A Best Ball round's own refusal first too, asked before the count is judged, as the allowance asks it.
  const roundSays = changed && countIsTheAllowance(stage.format) ? await roundRefusal(eventId, stageId, { kind: "allowance" }) : null;
  if (roundSays) return { ok: false, error: roundSays };
  const wanted = Math.round(count);
  const facts = countFacts(stage.format);
  const judged = sawOf(press)?.countBest !== undefined;
  const seen = judged ? pressAsSeen(facts, { countBest: stage.countBest }, { countBest: wanted, saw: press?.saw }) : null;
  if (seen && !seen.ok) return countRefusal(stage.format, stage.countBest, wanted, pressKindOf(press));
  /** Judged again on what landed between the read above and the write: what was asked for is Saved, anything else refused. */
  const landedSince = async (): Promise<TeamResult> => {
    const heldNow = (await prisma.stage.findUnique({ where: { id: stageId }, select: { countBest: true } }))?.countBest ?? 0;
    if (!sameFigure(facts[0], "countBest", heldNow, wanted)) return countRefusal(stage.format, heldNow, wanted, pressKindOf(press));
    await refresh();
    return { ok: true };
  };
  /** Written only over the count read, where the press said what it saw. */
  const overCount = judged ? { countBest: stage.countBest } : {};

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
      try {
        await prisma.stage.update({ where: { id: stageId, ...overCount }, data: { countBest: wanted } });
      } catch (e) {
        if (!(judged && movedInBetween(e))) throw e;
        return landedSince();
      }
      await refresh();
      return { ok: true };
    }
    const made = await refusedIfBusy(async () => {
      // Another desk's count may have landed since the read above, or be on its way in: read once more behind the Event lock, which waits
      // for one on its way.
      if (judged && (await countBehindTheLock(eventId, stageId)) !== stage.countBest) return { landed: true };
      await setBestBallCount(eventId, stageId, wanted, toCount);
      return { landed: false };
    }, EVENT_BUSY_REFUSAL);
    if ("error" in made) return made;
    if (made.landed) return landedSince();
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

  try {
    await prisma.stage.update({ where: { id: stageId, ...overCount }, data: { countBest: wanted } });
  } catch (e) {
    if (!(judged && movedInBetween(e))) throw e;
    return landedSince();
  }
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
 *
 * With what the person saw of the committee's split (`press.saw.weights`), shares typed and the way back (an empty list) are both judged
 * as the allowance is (rule 2, `domain/seen-figure.ts`): a split another screen changed since is refused naming the split held, in the
 * words of the control pressed (`splitRefusal`; Rounds & formats' Use the standard, the step after the figure, in
 * `allowanceRefusal`'s), and written only over the split read. The round's own refusal comes first, then this, then the question about
 * the cards, and a yes to that question is judged again. A press that says nothing of what it saw is stored, as every press was before.
 */
export async function setStageAllowanceWeights(
  stageId: string,
  weights: number[],
  force = false,
  press?: { saw?: Saw; by?: PressKind },
): Promise<TeamResult> {
  const eventId = await requireStaff();
  // The handicap split, like the allowance — a term of the round, asked of the
  // rounds rule (J12, PR 7b) as the allowance is.
  await stageInEvent(eventId, stageId);

  const stored = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { allowanceWeights: true, format: true, type: true, countBest: true, handicapAllowance: true },
  });
  const same = (a: number[], b: number[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  const shares = (w: readonly number[]) => (w.length ? w.map((x) => `${x}%`).join("/") : "the recommended split");

  if (weights.length === 0) {
    const changed = (stored?.allowanceWeights.length ?? 0) > 0;
    // Asked first, as the allowance asks it: the lock is the true reason nothing can be changed.
    const roundSays = changed ? await roundRefusal(eventId, stageId, { kind: "allowance" }) : null;
    if (roundSays) return { ok: false, error: roundSays };
    const seen = stored && sawOf(press)?.weights !== undefined ? pressAsSeen(SPLIT_FACTS, { weights: stored.allowanceWeights }, { weights: [], saw: press?.saw }) : null;
    /**
     * Refused in the words of the control pressed: the split panel's own Back names the split held; Use the standard names what the round
     * plays now, with the split held in place of the one read.
     */
    const clearRefusal = async (round: NonNullable<typeof stored>, held: number[]): Promise<TeamResult> =>
      pressKindOf(press) === "standard"
        ? { ...(await allowanceRefusal(eventId, stageId, { ...round, allowanceWeights: held }, round.handicapAllowance, 0, "standard")), changed: { weights: held } }
        : splitRefusal(round, held, null);
    if (stored && seen && !seen.ok) return clearRefusal(stored, stored.allowanceWeights);
    const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed, force });
    if ("refused" in gate) return gate.refused;
    if ("asked" in gate) return gate.asked;
    // Judged: written only over the split read, so one landed between that read and this write finds no row (P2025).
    const over = stored && seen ? overSplit(stored.allowanceWeights) : null;
    try {
      await prisma.stage.update({ where: { id: stageId, ...(over ? { allowanceWeights: over } : {}) }, data: { allowanceWeights: [] } });
    } catch (e) {
      if (!(stored && over && movedInBetween(e))) throw e;
      const heldNow = (await prisma.stage.findUnique({ where: { id: stageId }, select: { allowanceWeights: true } }))?.allowanceWeights ?? [];
      if (heldNow.length === 0) {
        await refresh();
        return { ok: true };
      }
      return clearRefusal(stored, heldNow);
    }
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

  const expected = findFormat(stored?.format ?? "").sideSize;
  if (weights.length !== expected) {
    return {
      ok: false,
      error: `${stored?.format} plays ${expected} to a side, so it needs ${expected} shares.`,
    };
  }

  const wanted = weights.map((w) => Math.round(w));
  const facts: readonly SeenFact[] = stored ? typedSplitFacts(stored) : [];
  const judged = stored && sawOf(press)?.weights !== undefined ? stored : null;
  const changed = judged ? !sameFigure(facts[0], "weights", judged.allowanceWeights, wanted) : !same(stored?.allowanceWeights ?? [], wanted);
  // Asked first, as the allowance and the way back ask it: the lock is the true reason nothing can be changed.
  const roundSays = changed ? await roundRefusal(eventId, stageId, { kind: "allowance" }) : null;
  if (roundSays) return { ok: false, error: roundSays };
  // What the pair plays already is Saved, and nothing is written (rule 4; SW-3).
  if (judged && !changed) {
    await refresh();
    return { ok: true };
  }
  if (judged && !pressAsSeen(facts, { weights: judged.allowanceWeights }, { weights: wanted, saw: press?.saw }).ok) {
    return splitRefusal(judged, judged.allowanceWeights, wanted);
  }
  const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }, { changed, force });
  if ("refused" in gate) return gate.refused;
  if ("asked" in gate) return gate.asked;

  // Judged: written only over the split read, as the way back is.
  try {
    await prisma.stage.update({ where: { id: stageId, ...(judged ? { allowanceWeights: overSplit(judged.allowanceWeights) } : {}) }, data: { allowanceWeights: wanted } });
  } catch (e) {
    if (!(judged && movedInBetween(e))) throw e;
    const heldNow = (await prisma.stage.findUnique({ where: { id: stageId }, select: { allowanceWeights: true } }))?.allowanceWeights ?? [];
    if (!sameFigure(facts[0], "weights", heldNow, wanted)) return splitRefusal(judged, heldNow, wanted);
    await refresh();
    return { ok: true };
  }
  await afterTermChange(eventId, gate.go, `${await roundWordsFor(eventId, stageId)}: handicap split ${shares(stored?.allowanceWeights ?? [])} → ${shares(wanted)}`);
  await refresh();
  return { ok: true };
}
