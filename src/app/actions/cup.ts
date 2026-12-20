"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { nameKey } from "@/lib/domain/tournament-name";
import { renameFlightAndPrizes } from "@/lib/services/prize-lines-follow-a-flight";
import type { LockDb } from "@/lib/services/tournament-facts";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { logAudit } from "@/lib/services/action-shared";
import { refuseIfCompleted, refuseIfLocked } from "@/lib/services/tournament-status";
import { boardChanged } from "@/lib/services/board-refresh";
import { matchCarrierGroup } from "@/lib/services/match-carrier";
import { holesPlayed } from "@/lib/domain/handicap";
import { TEAM_SESSION, cupBoard, sessionKind } from "@/lib/services/cup";
import { notifyLineupPublished } from "@/lib/services/cup-notify";
import { joinerTakesSideFigure, SIDE_WRITE_TRANSACTION } from "@/lib/services/round-handicap";
import { EVENT_BUSY_REFUSAL, lockEventFirst, lockRoundRows, refusedIfBusy } from "@/lib/services/round-cards";
import { announceRefusal, cupMoveRefusal, lineupMatches } from "@/lib/services/cup-lineup";
import { CUP_MATCH_HAS_SCORES, CUP_SESSION_UNDER_WAY, cupSideSize } from "@/lib/domain/cup-lineup";
import { isMatch } from "@/lib/tournament-shape";
import { TEAM_NAME_MAX } from "@/lib/domain/typed-limits";

/**
 * THE TEAM CUP'S CONTROLS (2026-09-28): the target, the holder, and the
 * lineup of each session.
 *
 * Staff only. A lineup is set DURING the event — the afternoon foursomes are
 * named at lunch — so the lineup and the points are not behind the setup lock.
 * The TEAMS are (PR L): making them, renaming one and putting a player on one
 * ask the `cup` scope; the points to win and the holder ask `rounds`. A captain
 * replacing a player on the morning goes through the field rule
 * (`field-change.ts`), not through an open cup scope. A match is only
 * removed before a shot has been recorded in it.
 *
 * ONCE THE CUP IS COMPLETED ITS RESULT IS FINAL (B56; Rule 20.2e: the result is
 * final once the Committee closes the competition). The lineup and the points
 * are the day's work, so the LAUNCH lock never reaches them, but completion does:
 * adding, removing, announcing or taking back a match, and adding, awarding or
 * removing a point outside the matches, each ask the `cup` scope COMPLETION-ONLY
 * (`refuseIfCompleted`, the league's reading), and Reopen is the way out. The
 * session's name and the final report's story stay open: neither moves a point.
 *
 * Every id a caller sends is narrowed to this event: the session, both teams'
 * flights, and every player, who must be confirmed and on the right team.
 */

/** `said` is what a press did that the screen cannot show: a prize that took the team's new name. */
type Result = { ok: boolean; error?: string; said?: string };

async function requireStaffEvent(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Only an organizer or assistant can do that");
  }
  await assertEventWritable(session.eventId);
  return session.eventId;
}

async function refresh(eventId: string) {
  revalidatePath("/", "layout");
  boardChanged(eventId);
}

/** The event's two teams, or null when it does not have exactly two flights. */
async function teamsOf(eventId: string, db: LockDb = prisma) {
  const flights = await db.group.findMany({
    where: { eventId, stageId: null, isCarrier: false },
    orderBy: { position: "asc" },
    select: { id: true, name: true },
  });
  return flights.length === 2 ? (flights as [(typeof flights)[0], (typeof flights)[0]]) : null;
}

/** A team's name as it is kept: one space where several were typed, for a prize is named for a team by these words. */
const teamName = (typed: string): string => String(typed ?? "").replace(/\s+/g, " ").trim();

/**
 * THE TWO TEAMS, MADE WHERE THE CUP IS RUN (2026-10-06).
 *
 * A cup's teams are the tournament's two flights, and making them meant going
 * to Flights, choosing the "Manual" formation rule and renaming the result —
 * a screen about flight sizes and balanced handicaps, asked of somebody who
 * wanted to type "Blues" and "Whites". Found walking a cup from nothing as a
 * new organizer. These write the same rows, so everything that reads a cup
 * (the board, the lineups, the score) is unchanged.
 *
 * Only while the tournament has no flights at all: two teams added beside an
 * existing division of the field would make a cup of four.
 */
export async function createCupTeams(nameA: string, nameB: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "cup", "change the cup’s teams");
  if (locked) return locked;
  const a = teamName(nameA);
  const b = teamName(nameB);
  if (!a || !b) return { ok: false, error: "Name both teams." };
  // Refused, not cut: a name stored shorter than it was typed is a name nobody
  // chose (the text-box crawl, 2026-10-21). The boxes carry the same limit.
  if (a.length > TEAM_NAME_MAX || b.length > TEAM_NAME_MAX) {
    return { ok: false, error: `Keep each team's name to ${TEAM_NAME_MAX} characters.` };
  }
  if (nameKey(a) === nameKey(b)) return { ok: false, error: "Give the two teams different names." };
  const cup = await prisma.stage.count({ where: { eventId, type: TEAM_SESSION } });
  if (cup === 0) return { ok: false, error: "This tournament has no team cup sessions." };
  const flights = await prisma.group.count({ where: { eventId, stageId: null, isCarrier: false } });
  if (flights > 0) {
    return { ok: false, error: "This tournament already has flights. A cup's two teams are its flights — set them on Flights." };
  }
  await prisma.group.create({ data: { eventId, name: a, position: 0 } });
  await prisma.group.create({ data: { eventId, name: b, position: 1 } });
  await logAudit(eventId, "cup.teams", `Teams made: ${a} v ${b}`);
  await refresh(eventId);
  return { ok: true };
}

/**
 * A team's name. One of the cup's two flights, and nothing else. A prize named for the team takes the new name with it
 * (20 Dec 2026), by the one way a flight is renamed: "Aces — Winner" was nobody's prize once Aces were called Albion.
 */
export async function renameCupTeam(groupId: string, name: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "cup", "change the cup’s teams");
  if (locked) return locked;
  const clean = teamName(name);
  if (!clean) return { ok: false, error: "Give the team a name." };
  if (clean.length > TEAM_NAME_MAX) return { ok: false, error: `Keep the team's name to ${TEAM_NAME_MAX} characters.` };
  const id = String(groupId);
  // Narrowed to this event's two teams, and asked again on the transaction: the other team may be renamed while this one waits.
  const refusal = (teams: Awaited<ReturnType<typeof teamsOf>>): string | null => {
    if (!teams?.some((t) => t.id === id)) return "That isn't one of this cup's two teams.";
    return teams.some((t) => t.id !== id && nameKey(t.name) === nameKey(clean)) ? "The other team already has that name." : null;
  };
  const teams = await teamsOf(eventId);
  const refused = refusal(teams);
  if (refused) return { ok: false, error: refused };
  const was = teams?.find((t) => t.id === id)?.name ?? "";
  const done = await renameFlightAndPrizes(eventId, { groupId: id }, clean, async (tx) => {
    const completed = await refuseIfCompleted(eventId, "cup", "change the cup’s teams", tx);
    if (completed) return completed;
    const now = refusal(await teamsOf(eventId, tx));
    if (now) return { ok: false, error: now };
    await tx.group.updateMany({ where: { id: String(groupId), eventId }, data: { name: clean } });
    return { ok: true };
  });
  if (!done.ok) return done;
  await logAudit(eventId, "cup.teams", `Team renamed: ${was} → ${clean}${done.moved}`);
  await refresh(eventId);
  return done.said ? { ok: true, said: done.said } : { ok: true };
}

/** The longest name a session's label slot shows (`roundKicker`). */
const SESSION_NAME_MAX = 24;

/**
 * A SESSION'S NAME (2026-10-20) — "Saturday four-balls", "Sunday singles".
 *
 * Until now a cup session had whatever its template wrote, or — added with
 * "Add round" — the type's own sentence, with no way to change either; the
 * name is what the board, the players and the final report call it. Not
 * behind the setup lock: like the lineup, it is the captains' to settle on
 * the day. A name is a label, so it is held to a label's length; an empty one
 * hands the session back to "Session N".
 */
export async function nameCupSession(stageId: string, name: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const clean = String(name ?? "")
    .trim()
    .replace(/[.!?]+$/, "")
    .trim();
  if (clean.length > SESSION_NAME_MAX) {
    return { ok: false, error: `Keep it to ${SESSION_NAME_MAX} characters — it is a name, like “Saturday four-balls”.` };
  }
  // Narrowed to this event's cup sessions in the query itself.
  const stage = await prisma.stage.findFirst({
    where: { id: String(stageId), eventId, type: TEAM_SESSION },
    select: { id: true, description: true },
  });
  if (!stage) return { ok: false, error: "That isn't one of this cup's sessions." };
  await prisma.stage.update({ where: { id: stage.id }, data: { description: clean } });
  await logAudit(eventId, "cup.session", clean ? `Session named: ${clean}` : "Session name cleared");
  await refresh(eventId);
  return { ok: true };
}

/**
 * Put a player on a team, or take them off ("" for neither).
 *
 * Refused while they are in a lineup, played or not: a match is made of a
 * player FROM a team, and moving them would leave one whose side is on the
 * wrong team, which the board can count for nobody. Flights asks the same one
 * question (`cupMoveRefusal`). Remove the match first, which is only allowed
 * before it is played.
 * A captain who leaves a team stops captaining it.
 */
export async function setCupPlayerTeam(playerId: string, groupId: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfLocked(eventId, "cup", "change the cup’s teams");
  if (locked) return locked;
  const teams = await teamsOf(eventId);
  if (!teams) return { ok: false, error: "A cup needs exactly two teams. Make them first." };
  const target = String(groupId ?? "");
  if (target && !teams.some((t) => t.id === target)) return { ok: false, error: "That isn't one of this cup's two teams." };
  const player = await prisma.player.findFirst({
    where: { id: String(playerId), eventId, status: "confirmed" },
    select: { id: true, name: true, groupId: true },
  });
  if (!player) return { ok: false, error: "That player isn't confirmed in this tournament." };
  if ((player.groupId ?? "") === target) return { ok: true };
  const inLineup = await cupMoveRefusal(prisma, eventId, player.id, target);
  if (inLineup) return { ok: false, error: inLineup };

  const busy = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<Result | null> => {
        await lockEventFirst(tx, eventId);
        // Asked again under the lock: a captain may have put him in a match while this press waited.
        const now = await cupMoveRefusal(tx, eventId, player.id, target);
        if (now) return { ok: false, error: now };
        if (player.groupId) {
          await tx.group.updateMany({ where: { id: player.groupId, eventId, captainId: player.id }, data: { captainId: null } });
          await tx.group.updateMany({ where: { id: player.groupId, eventId, viceCaptainId: player.id }, data: { viceCaptainId: null } });
        }
        await tx.player.update({ where: { id: player.id }, data: { groupId: target || null } });
        return null;
      }, SIDE_WRITE_TRANSACTION),
    EVENT_BUSY_REFUSAL,
  );
  if (busy) return busy;
  const to = teams.find((t) => t.id === target);
  await logAudit(eventId, "cup.teams", to ? `${player.name} put on ${to.name}` : `${player.name} taken off their team`);
  await refresh(eventId);
  return { ok: true };
}

export async function setCupSettings(pointsToWin: number, holderGroupId: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  // Points to win and the holder are how the cup is DECIDED, so they are the rounds' (TD, Q5).
  const locked = await refuseIfLocked(eventId, "rounds", "change how the cup is decided");
  if (locked) return locked;
  const target = Number(pointsToWin);
  // Whole or half points, within reason; 0 means "more than half on offer".
  if (!Number.isFinite(target) || target < 0 || target > 200 || Math.round(target * 2) !== target * 2) {
    return { ok: false, error: "Points to win is a whole or half number, like 14½ — or 0 for more than half." };
  }
  holderGroupId = String(holderGroupId ?? "").trim();
  // Narrowed to one of THIS event's team flights, in the query itself.
  const holder = holderGroupId
    ? await prisma.group.findFirst({
        where: { id: holderGroupId, eventId, stageId: null, isCarrier: false },
        select: { id: true, name: true },
      })
    : null;
  if (holderGroupId && !holder) return { ok: false, error: "The holder has to be one of the two teams." };
  await prisma.event.update({ where: { id: eventId }, data: { cupPointsToWin: target, cupHolderGroupId: holder?.id ?? "" } });
  await logAudit(eventId, "cup.settings", `Cup: ${target > 0 ? `${target} points to win` : "more than half the points to win"}${holder ? `, ${holder.name} hold it` : ""}`);
  await refresh(eventId);
  return { ok: true };
}

export async function addCupMatch(stageId: string, teamAPlayers: string[], teamBPlayers: string[]): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfCompleted(eventId, "cup", "add a match");
  if (locked) return locked;
  const found = await prisma.stage.findFirst({
    where: { id: String(stageId), eventId, type: TEAM_SESSION },
    select: { id: true },
  });
  if (!found) return { ok: false, error: "That session isn't in this tournament." };
  const teams = await teamsOf(eventId);
  if (!teams) return { ok: false, error: "A cup needs exactly two teams. Set them up as two flights first." };

  const a = [...new Set((Array.isArray(teamAPlayers) ? teamAPlayers : []).map(String))];
  const b = [...new Set((Array.isArray(teamBPlayers) ? teamBPlayers : []).map(String))];

  type Added = { ok: true; stage: { id: string; format: string; description: string; lineupPublished: boolean }; nameOf: (ids: string[]) => string[] };
  /**
   * EVERYTHING THE MATCH RESTS ON IS READ UNDER THE EVENT'S LOCK (H10 F3): who is free, which team each is on and what the
   * session is. Read before it, two captains pressing at once were both told "free" and one player was in two matches.
   * BOTH PAIRS, THEIR FIGURES AND THE MATCH, OR NONE OF THEM: a failure part-way used to leave two sides with no match,
   * which no screen lists and nothing takes down.
   */
  const made = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<Added | { ok: false; error: string }> => {
        await lockEventFirst(tx, eventId);
        // Asked again under the lock: completing the tournament holds the row this press has just waited for.
        const completed = await refuseIfCompleted(eventId, "cup", "add a match", tx);
        if (completed) return completed;
        const stage = await tx.stage.findFirst({
          where: { id: found.id, eventId, type: TEAM_SESSION },
          select: { id: true, format: true, holes: true, description: true, lineupPublished: true },
        });
        if (!stage) return { ok: false, error: "That session isn't in this tournament." };
        const size = cupSideSize(stage.format);
        if (a.length !== size || b.length !== size) {
          return { ok: false, error: size === 1 ? "Pick one player from each team." : `Pick ${size} players from each team.` };
        }
        const players = await tx.player.findMany({
          where: { id: { in: [...a, ...b] }, eventId, status: "confirmed" },
          select: { id: true, name: true, groupId: true },
        });
        const byId = new Map(players.map((p) => [p.id, p]));
        if (a.some((id) => byId.get(id)?.groupId !== teams[0].id) || b.some((id) => byId.get(id)?.groupId !== teams[1].id)) {
          return { ok: false, error: `Each side has to come from its own team: ${teams[0].name} v ${teams[1].name}.` };
        }
        const nameOf = (ids: string[]) => ids.map((id) => byId.get(id)!.name);

        // Nobody plays twice in one session.
        const existing = await tx.match.findMany({
          where: { eventId, stageId: stage.id },
          select: { round: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true },
        });
        const sideIds = existing.flatMap((m) => [m.teamAId, m.teamBId]).filter(Boolean);
        const members = sideIds.length ? await tx.teamMember.findMany({ where: { teamId: { in: sideIds } }, select: { playerId: true } }) : [];
        const playing = new Set([...existing.flatMap((m) => [m.playerAId, m.playerBId]), ...members.map((m) => m.playerId)].filter(Boolean));
        const clash = [...a, ...b].find((id) => playing.has(id));
        if (clash) return { ok: false, error: `${byId.get(clash)!.name} already has a match in this session.` };

        // After the last match in the lineup, however many were removed before — a
        // count would reuse a number and slot the new match above older ones.
        const round = existing.reduce((max, m) => Math.max(max, m.round), 0) + 1;
        const holes = JSON.stringify(new Array(holesPlayed(stage.holes)).fill(null));
        const added: Added = { ok: true, stage, nameOf };
        // Made only for a match that is being made, and under the lock, so a press refused above leaves no empty one and two
        // at once make one. Its name is a label only (`matchCarrierGroup` finds it by round).
        const groupId = await matchCarrierGroup(eventId, stage.id, `${stage.format} — cup session`, undefined, tx);
        if (size === 1) {
          await tx.match.create({ data: { eventId, stageId: stage.id, groupId, round, playerAId: a[0], playerBId: b[0], holes } });
          return added;
        }
        // A pair is a side for this session only, belonging to its team's flight —
        // the same shape the league gives a nominated pair.
        const pair = (ids: string[], flight: string) => ({
          eventId,
          stageId: stage.id,
          name: nameOf(ids).join(" & "),
          clubGroupId: flight,
          members: { create: ids.map((playerId, position) => ({ playerId, position })) },
        });
        const sa = await tx.team.create({ data: pair(a, teams[0].id), select: { id: true } });
        const sb = await tx.team.create({ data: pair(b, teams[1].id), select: { id: true } });
        await tx.match.create({
          data: { eventId, stageId: stage.id, groupId, round, playerAId: "", playerBId: "", teamAId: sa.id, teamBId: sb.id, holes },
        });
        // A pair put up in a Best Ball session already under way plays the figure for its own shape, never the format's
        // own its players froze at while on no side (golfpro-f1515-1): the one rule `addTeamMember` asks.
        for (const playerId of a) await joinerTakesSideFigure(tx, eventId, sa.id, playerId);
        for (const playerId of b) await joinerTakesSideFigure(tx, eventId, sb.id, playerId);
        return added;
      }, SIDE_WRITE_TRANSACTION),
    EVENT_BUSY_REFUSAL,
  );
  if (!made.ok) return made;
  const { stage, nameOf } = made;
  await logAudit(eventId, "cup.lineup", `Match added: ${nameOf(a).join(" & ")} v ${nameOf(b).join(" & ")}`);
  // Into a lineup already announced — a substitute, a late pairing — the
  // match is public the moment it exists, so its four are told now.
  if (stage.lineupPublished) {
    await notifyLineupPublished(eventId, {
      id: stage.id,
      name: stage.description.trim() || "Your session",
      kind: sessionKind(stage.format),
      matches: [{ a: nameOf(a), aIds: a, b: nameOf(b), bIds: b }],
    });
  }
  await refresh(eventId);
  return { ok: true };
}

/**
 * ANNOUNCE A SESSION'S LINEUP (Ajay, 2026-10-06: hidden until the organizer
 * publishes it). Both teams' pairings at once — never one side first — and
 * every player in it is told their match. Needs a lineup to announce, and one
 * that can be played: nobody in it who has left, where his side cannot go out
 * without him, and no match the board cannot place (`announceRefusal`).
 */
export async function publishCupLineup(stageId: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfCompleted(eventId, "cup", "announce a lineup");
  if (locked) return locked;
  const stage = await prisma.stage.findFirst({
    where: { id: String(stageId), eventId, type: TEAM_SESSION },
    select: { id: true, description: true, lineupPublished: true },
  });
  if (!stage) return { ok: false, error: "That session isn't in this tournament." };
  if (stage.lineupPublished) return { ok: true };

  const refused = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<Result | null> => {
        await lockEventFirst(tx, eventId);
        const completed = await refuseIfCompleted(eventId, "cup", "announce a lineup", tx);
        if (completed) return completed;
        const now = await tx.stage.findFirst({ where: { id: stage.id, eventId }, select: { id: true, format: true } });
        if (!now) return { ok: false, error: "That session isn't in this tournament." };
        if ((await tx.match.count({ where: { eventId, stageId: stage.id } })) === 0) {
          return { ok: false, error: "Add this session's matches before announcing the lineup." };
        }
        const why = await announceRefusal(tx, eventId, now);
        if (why) return { ok: false, error: why };
        await tx.stage.update({ where: { id: stage.id }, data: { lineupPublished: true } });
        return null;
      }, SIDE_WRITE_TRANSACTION),
    EVENT_BUSY_REFUSAL,
  );
  if (refused) return refused;
  await logAudit(eventId, "cup.lineup.publish", `Lineup announced: ${stage.description.trim() || "a session"}`);
  const board = await cupBoard(eventId, { staff: true });
  const session = board.ok ? board.board.sessions.find((s) => s.id === stage.id) : undefined;
  if (session) await notifyLineupPublished(eventId, session);
  await refresh(eventId);
  return { ok: true };
}

/**
 * Take an announcement back — a lineup published by mistake, before anybody
 * has played. Refused once a match in it has a hole, one stroke on either
 * player's card, or a concession: by then the players have the lineup and the
 * cup has the result.
 */
export async function hideCupLineup(stageId: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfCompleted(eventId, "cup", "take a lineup back");
  if (locked) return locked;
  const stage = await prisma.stage.findFirst({
    where: { id: String(stageId), eventId, type: TEAM_SESSION },
    select: { id: true, description: true },
  });
  if (!stage) return { ok: false, error: "That session isn't in this tournament." };
  const refused = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<Result | null> => {
        await lockEventFirst(tx, eventId);
        const completed = await refuseIfCompleted(eventId, "cup", "take a lineup back", tx);
        if (completed) return completed;
        await lockRoundRows(tx, eventId, stage.id);
        if ((await lineupMatches(tx, eventId, { stageId: stage.id })).some((m) => m.begun)) return { ok: false, error: CUP_SESSION_UNDER_WAY };
        await tx.stage.update({ where: { id: stage.id }, data: { lineupPublished: false } });
        return null;
      }, SIDE_WRITE_TRANSACTION),
    EVENT_BUSY_REFUSAL,
  );
  if (refused) return refused;
  await logAudit(eventId, "cup.lineup.hide", `Lineup taken back: ${stage.description.trim() || "a session"}`);
  await refresh(eventId);
  return { ok: true };
}

/** Take one match out of a lineup, before anything at all is recorded in it (`lineupMatches`, the one reader of that). */
export async function removeCupMatch(matchId: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfCompleted(eventId, "cup", "remove a match");
  if (locked) return locked;
  const found = await prisma.match.findFirst({
    where: { id: String(matchId), eventId, stage: { type: TEAM_SESSION } },
    select: { id: true, stageId: true },
  });
  if (!found) return { ok: false, error: "That match isn't in this cup." };
  const refused = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<Result | null> => {
        await lockEventFirst(tx, eventId);
        const completed = await refuseIfCompleted(eventId, "cup", "remove a match", tx);
        if (completed) return completed;
        // A tap in flight is waited for here, and then seen.
        await lockRoundRows(tx, eventId, found.stageId);
        const [m] = await lineupMatches(tx, eventId, { id: found.id });
        if (!m) return { ok: false, error: "That match isn't in this cup." };
        if (m.begun) return { ok: false, error: CUP_MATCH_HAS_SCORES };
        await tx.match.delete({ where: { id: m.id } });
        const sides = [m.teamAId, m.teamBId].filter(Boolean);
        if (sides.length) await tx.team.deleteMany({ where: { id: { in: sides }, eventId } });
        return null;
      }, SIDE_WRITE_TRANSACTION),
    EVENT_BUSY_REFUSAL,
  );
  if (refused) return refused;
  await logAudit(eventId, "cup.lineup", "Match removed from the lineup");
  await refresh(eventId);
  return { ok: true };
}

/**
 * POINTS OUTSIDE THE MATCHES (2026-10-19) — the first real cup's sixteenth
 * point, for the lower team net total, which Pines won and the app had nowhere
 * to put. The organizer names a point and gives it a value; it counts in the
 * cup's total from the moment it exists, so the target is right before it is
 * decided, and in a team's score once it is awarded (`cupTally`).
 */
function cleanPoints(points: unknown): number | null {
  const n = Number(points);
  // Whole or half points, as a cup counts: 1, ½, 2.
  return Number.isFinite(n) && n > 0 && n <= 50 && Math.round(n * 2) === n * 2 ? n : null;
}

export async function addCupPoint(label: string, points: number): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfCompleted(eventId, "cup", "add a point");
  if (locked) return locked;
  const name = String(label ?? "").trim().slice(0, 80);
  if (!name) return { ok: false, error: "Name the point — for example, Team net total." };
  const worth = cleanPoints(points);
  if (worth === null) return { ok: false, error: "A point is worth a whole or half number, like 1 or ½." };
  const cupStages = await prisma.stage.count({ where: { eventId, type: TEAM_SESSION } });
  if (cupStages === 0) return { ok: false, error: "This tournament isn't a cup." };
  const position = await prisma.cupPoint.count({ where: { eventId } });
  await prisma.cupPoint.create({ data: { eventId, label: name, points: worth, position } });
  await logAudit(eventId, "cup.point", `Point outside the matches added: ${name} (${worth})`);
  await refresh(eventId);
  return { ok: true };
}

/** Award it to a team, or "" to take it back to "to be decided". */
export async function awardCupPoint(pointId: string, groupId: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfCompleted(eventId, "cup", "award a point");
  if (locked) return locked;
  const point = await prisma.cupPoint.findFirst({ where: { id: String(pointId), eventId }, select: { id: true, label: true } });
  if (!point) return { ok: false, error: "That point isn't in this cup." };
  groupId = String(groupId ?? "").trim();
  // Narrowed to one of THIS event's two team flights, in the query itself.
  const team = groupId
    ? await prisma.group.findFirst({ where: { id: groupId, eventId, stageId: null, isCarrier: false }, select: { id: true, name: true } })
    : null;
  if (groupId && !team) return { ok: false, error: "A point goes to one of the two teams." };
  await prisma.cupPoint.update({ where: { id: point.id }, data: { groupId: team?.id ?? "" } });
  await logAudit(eventId, "cup.point", team ? `${point.label} awarded to ${team.name}` : `${point.label} back to be decided`);
  await refresh(eventId);
  return { ok: true };
}

export async function removeCupPoint(pointId: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const locked = await refuseIfCompleted(eventId, "cup", "remove a point");
  if (locked) return locked;
  const point = await prisma.cupPoint.findFirst({ where: { id: String(pointId), eventId }, select: { id: true, label: true } });
  if (!point) return { ok: false, error: "That point isn't in this cup." };
  await prisma.cupPoint.delete({ where: { id: point.id } });
  await logAudit(eventId, "cup.point", `Point outside the matches removed: ${point.label}`);
  await refresh(eventId);
  return { ok: true };
}

/**
 * THE FINAL REPORT'S STORY, in the organizer's words (2026-10-19). An empty
 * story hands the report back to the one it writes from the results.
 */
export async function saveReportRecap(text: string): Promise<Result> {
  const eventId = await requireStaffEvent();
  const recap = String(text ?? "")
    .replace(/\r\n/g, "\n")
    .trim()
    .slice(0, 4000);
  // Every tournament has a final report since 2026-10-19; a casual round has none.
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true } });
  if (!event || isMatch(event.shape)) return { ok: false, error: "A casual round has no final report." };
  await prisma.event.update({ where: { id: eventId }, data: { reportRecap: recap } });
  await logAudit(eventId, "cup.report", recap ? "Final report story written" : "Final report story cleared");
  revalidatePath("/cup/report");
  revalidatePath("/reports/final");
  revalidatePath("/live", "layout");
  return { ok: true };
}
