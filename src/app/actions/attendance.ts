"use server";
import { byAddress } from "@/lib/domain/my-entry";
import { getSession, type Session } from "@/lib/auth";
import { sessionOnScreen, sessionOrRefusal } from "@/lib/services/shown-event";
import { archiveRefusalFor, archiveRefusalOf, assertEventWritable } from "@/lib/services/club-archive";
import { prisma } from "@/lib/db";
import { revalidatePath } from "next/cache";
import { boardChanged } from "@/lib/services/board-refresh";
import { settingsOf } from "@/lib/services/tournament";
import { myPlayerIds } from "@/lib/services/me";
import { playerMayChange, playersAnswer, tracksPerRound, type AttendanceMode } from "@/lib/domain/attendance";
import { oneId } from "@/lib/domain/one-id";
import { isIsoDate } from "@/lib/deadline";
import { clubDayForEvent } from "@/lib/services/club-clock";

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
 * League attendance actions.
 *
 * Every export here is a public HTTP endpoint. The rules, stated once:
 *
 *  - A player answers for themself. The link from a session to "themself" is
 *    the registration email, the same linkage the score-entry guards use.
 *  - The opt deadline binds players, never staff — the organizer marking a
 *    Wednesday-morning no-show is who the freeze protects, not obstructs.
 *  - Captains read; they do not write. Seeing your flight's list is an
 *    appointment; changing someone's answer stays between the player and
 *    the committee.
 */

export interface AttendanceResult {
  ok: boolean;
  error?: string;
}

async function requireStaffSession(): Promise<Session> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Organizer access required");
  }
  await assertEventWritable(session.eventId);
  return session;
}

/** The staff gate for a press that says its refusals: an archive's comes back as words, never thrown. */
async function staffSessionOrRefusal(): Promise<Session | { refused: string }> {
  try {
    return await requireStaffSession();
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { refused };
    throw e;
  }
}

/**
 * The Player rows this signed-in person is, in this event — by email.
 *
 * The shared reader, not the third private copy of it. See the note on
 * `myPlayerIds`: a waitlisted entrant is not in the field, so setting their
 * own availability for a round they are not in is not a thing to allow.
 */
const ownPlayerIds = myPlayerIds;

/**
 * Set one player's in/out for one round.
 *
 * Players set their own, until the round's opt deadline. Staff set anyone's,
 * any time — and the row records who decided, because "why am I not playing
 * this week" has to have a name in the answer.
 */
export async function setAttendance(
  stageId: string,
  playerId: string,
  status: string,
): Promise<AttendanceResult> {
  stageId = oneId(stageId) ?? "";
  playerId = oneId(playerId) ?? "";
  const press = await sessionOrRefusal();
  if ("refused" in press) return { ok: false, error: press.refused };
  const { session } = press;
  if (!session) return { ok: false, error: "Not signed in." };
  const isStaff = session.role === "admin" || session.role === "assistant";
  const archived = await archiveRefusalFor(session.eventId, isStaff ? "organizer" : "player");
  if (archived) return { ok: false, error: archived };

  if (status !== "in" && status !== "out") return { ok: false, error: "In or out — nothing else." };

  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId: session.eventId },
    select: { id: true, optDeadline: true, eventId: true },
  });
  if (!stage) return { ok: false, error: "That round isn't in this tournament." };

  const event = await prisma.event.findUnique({ where: { id: session.eventId } });
  if (!event) return { ok: false, error: "Tournament not found." };
  const mode = settingsOf(event).attendanceMode as AttendanceMode;
  if (!tracksPerRound(mode)) {
    return { ok: false, error: "This tournament doesn't use weekly sign-up — everyone plays every round." };
  }

  /**
   * Under `captains`, only staff record attendance.
   *
   * Enforced HERE and not only by hiding the player's screen. A "use server"
   * export is a public HTTP endpoint, so a player whose UI never offers the
   * question can still call this — and if it were allowed, a player could mark
   * themselves in against the list their captain sent, leaving the club with
   * two answers and no way to tell which was meant.
   */
  if (!isStaff && !playersAnswer(mode)) {
    return {
      ok: false,
      error: "Your captain sends the pairs to the club and the club records them — ask your captain to include you.",
    };
  }

  if (!isStaff) {
    const own = await ownPlayerIds(session.eventId, session.email);
    if (!own.has(playerId)) return { ok: false, error: "You can only answer for yourself." };
    if (!playerMayChange(stage.optDeadline, await clubDayForEvent(session.eventId))) {
      return {
        ok: false,
        error: "The sign-up window for this round has closed — ask the organizer to change it.",
      };
    }
  }

  // The player must actually be in this tournament's field, whoever is asking.
  const player = await prisma.player.findFirst({
    where: { id: playerId, eventId: session.eventId },
    select: { id: true },
  });
  if (!player) return { ok: false, error: "Player not found in this tournament." };

  await prisma.roundAttendance.upsert({
    where: { stageId_playerId: { stageId, playerId } },
    update: { status, decidedAt: new Date(), decidedBy: session.name },
    create: { eventId: session.eventId, stageId, playerId, status, decidedBy: session.name },
  });

  await refresh();
  return { ok: true };
}

/**
 * A player sets their OWN in/out for a round in ANY of their tournaments.
 *
 * The club-wide calendar's toggle. `setAttendance` above scopes everything to
 * the caller's ACTIVE event — correct for the per-league card, wrong here,
 * where the whole point is answering for a round in a tournament that is NOT
 * the one open in front of you. So authorization comes from the round, not from
 * the active-event cookie.
 *
 * ONE QUERY PROVES THE CALLER OWNS THIS. A confirmed Player row for this email
 * whose event contains this stage: a stage id belongs to exactly one event, so
 * matching it pins the membership to that event and answers "may this person
 * set this round?" without trusting the session's active event. A forged
 * stageId the caller has no place in matches no row and is refused — which is
 * the ownership `audit-idor` checks for structurally, the scope key being the
 * caller's own email in the same `where`.
 *
 * Only where the mode ASKS the player, and only before the deadline — the same
 * two rules `setAttendance` enforces, re-stated because this is its own public
 * endpoint and a guard on the other one protects nothing here. Under captains
 * the club holds the list and a player must not contradict it; past the opt
 * deadline the answer is the organizer's to change.
 */
export async function setOwnAttendance(stageId: string, status: string): Promise<AttendanceResult> {
  stageId = oneId(stageId) ?? "";
  const session = await getSession();
  if (!session) return { ok: false, error: "Not signed in." };
  if (status !== "in" && status !== "out") return { ok: false, error: "In or out — nothing else." };

  const player = await prisma.player.findFirst({
    where: {
      ...byAddress(session.email),
      status: "confirmed",
      event: { stages: { some: { id: stageId } } },
    },
    select: { id: true, eventId: true },
  });
  if (!player) return { ok: false, error: "You aren't in this tournament." };
  const archived = await archiveRefusalFor(player.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const stage = await prisma.stage.findUnique({
    where: { id: stageId },
    select: { optDeadline: true },
  });
  if (!stage) return { ok: false, error: "That round no longer exists." };

  const event = await prisma.event.findUnique({ where: { id: player.eventId } });
  if (!event) return { ok: false, error: "Tournament not found." };
  const mode = settingsOf(event).attendanceMode as AttendanceMode;
  if (!tracksPerRound(mode)) {
    return { ok: false, error: "This tournament doesn't use weekly sign-up — everyone plays every round." };
  }
  if (!playersAnswer(mode)) {
    return {
      ok: false,
      error: "Your captain sends the side to the club and the club records it — ask your captain to include you.",
    };
  }
  if (!playerMayChange(stage.optDeadline, await clubDayForEvent(player.eventId))) {
    return {
      ok: false,
      error: "The sign-up window for this round has closed — ask the organizer to change it.",
    };
  }

  await prisma.roundAttendance.upsert({
    where: { stageId_playerId: { stageId, playerId: player.id } },
    update: { status, decidedAt: new Date(), decidedBy: session.name },
    create: { eventId: player.eventId, stageId, playerId: player.id, status, decidedBy: session.name },
  });

  // The board that changed is the ROUND's event, not the caller's active one —
  // `refresh()` reads the session for that and would clear the wrong board.
  revalidatePath("/", "layout");
  boardChanged(player.eventId);
  return { ok: true };
}

/**
 * The last day a player may change their answer for a round.
 *
 * Deliberately not behind the setup lock: a league is live for months, and
 * moving next week's deadline is Tuesday-night operations, not tournament
 * restructuring.
 */
export async function setStageOptDeadline(stageId: string, date: string): Promise<AttendanceResult> {
  stageId = oneId(stageId) ?? "";
  const session = await staffSessionOrRefusal();
  if ("refused" in session) return { ok: false, error: session.refused };
  const clean = date.trim();
  if (clean !== "" && !isIsoDate(clean)) {
    return { ok: false, error: "Pick a date, or clear it to leave the window open." };
  }
  const updated = await prisma.stage.updateMany({
    where: { id: stageId, eventId: session.eventId },
    data: { optDeadline: clean },
  });
  if (updated.count === 0) return { ok: false, error: "That round isn't in this tournament." };
  await refresh();
  return { ok: true };
}

/**
 * Appoint (or clear) a flight's captain.
 *
 * The captain must be a member of the flight — a captain of a flight they
 * are not in could read a list they have no standing over, which is the
 * exact thing the captaincy exists to scope.
 */
export async function setFlightCaptain(
  groupId: string,
  playerId: string | null,
  role: "captain" | "vice" = "captain",
): Promise<AttendanceResult> {
  groupId = oneId(groupId) ?? "";
  const session = await requireStaffSession();

  // A flight, not a match carrier: a carrier has no players, so it can have no
  // captain either. See `Group.stageId`.
  const group = await prisma.group.findFirst({
    where: { id: groupId, eventId: session.eventId, isCarrier: false },
    select: { id: true },
  });
  if (!group) return { ok: false, error: "Flight not found." };

  if (playerId !== null) {
    playerId = oneId(playerId) ?? "";
    const member = await prisma.player.findFirst({
      where: { id: playerId, eventId: session.eventId, groupId },
      select: { id: true },
    });
    if (!member) return { ok: false, error: "The captain has to be a member of the flight." };
  }

  await prisma.group.update({
    where: { id: groupId },
    data: role === "vice" ? { viceCaptainId: playerId } : { captainId: playerId },
  });
  await refresh();
  return { ok: true };
}
