"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { assertEventWritable } from "@/lib/services/club-archive";
import { logAudit } from "@/lib/services/action-shared";
import { boardChanged } from "@/lib/services/board-refresh";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { rereadMatchesOf } from "@/lib/services/playing-history";

/**
 * DISQUALIFICATION — the committee's ruling (2026-10-08).
 *
 * In stroke play a disqualified player has no score for the competition (Rule
 * 3.3b(3), and the many breaches whose penalty is DQ). The app had only
 * "withdrawn", so a committee could not record the ruling at all, and the only
 * way to take somebody off the board was to say they had gone home.
 *
 * A DQ'd player leaves the field exactly as a withdrawal does — every field
 * reader is built from `status === "confirmed"` — and appears at the foot of
 * the sheet as DQ, beneath any WD, with no place. Their returned cards are
 * kept: the record stays, the result does not.
 *
 * Staff only, and deliberately NOT behind the setup lock: a ruling is made
 * while the tournament is live, which is exactly when the lock is on. A reason
 * is required and goes into the audit line, because "why was I disqualified?"
 * is the first question and the committee must be able to answer it.
 * Reinstating undoes a ruling made in error.
 */
async function requireStaffEvent(): Promise<string> {
  const session = await getSession();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Only an organizer or assistant can do that");
  }
  await assertEventWritable(session.eventId);
  return session.eventId;
}

const REASON_MAX = 200;

export async function disqualifyPlayer(
  playerId: string,
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const eventId = await requireStaffEvent();
  // A disqualification takes the result off every board, so after the close it goes through Reopen, on the record.
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "disqualify a player");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const why = typeof reason === "string" ? reason.trim().slice(0, REASON_MAX) : "";
  if (!why) return { ok: false, error: "Give the reason — it goes on the record." };
  // Looked up WITHIN this tournament, so an id from another one finds nothing.
  const player = await prisma.player.findFirst({ where: { id: String(playerId), eventId } });
  if (!player) return { ok: false, error: "That player isn't in this tournament." };
  if (player.status !== "confirmed") return { ok: false, error: `${player.name} isn't in the field.` };

  // And the team match they are in, if it is still being played, worked out again from the status just
  // written: a disqualified partner's blank is not a score still to come (`rereadMatchesOf`).
  await prisma.$transaction(async (tx) => {
    await tx.player.update({ where: { id: player.id }, data: { status: "disqualified" } });
    await rereadMatchesOf(tx, eventId, player.id);
  });
  await logAudit(eventId, "disqualified", `${player.name} was disqualified: ${why}`);
  boardChanged(eventId);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function reinstatePlayer(playerId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "reinstate a player");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const player = await prisma.player.findFirst({ where: { id: String(playerId), eventId } });
  if (!player) return { ok: false, error: "That player isn't in this tournament." };
  if (player.status !== "disqualified") return { ok: false, error: `${player.name} isn't disqualified.` };

  // A match still being played waits on their card again; one the disqualification let finish stays as it
  // is, for the committee to rule on (`rereadMatchesOf`: a match over is never reopened).
  await prisma.$transaction(async (tx) => {
    await tx.player.update({ where: { id: player.id }, data: { status: "confirmed" } });
    await rereadMatchesOf(tx, eventId, player.id);
  });
  await logAudit(eventId, "reinstated", `${player.name} was reinstated — the disqualification was withdrawn.`);
  boardChanged(eventId);
  revalidatePath("/", "layout");
  return { ok: true };
}
