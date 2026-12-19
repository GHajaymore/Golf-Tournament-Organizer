import "server-only";
import { prisma } from "../db";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "../domain/attendance";
import { settingsOf } from "./tournament";
import { cutFeederName, strokeCutField, toldCutField } from "./stroke-cut";
import { missedTheCutOnSheet } from "../domain/cut-field";
import type { TeeSheet } from "../domain/tee-sheet";

/**
 * THE FIELD OF ONE ROUND'S TEE SHEET — the one answer.
 *
 * Everyone confirmed, narrowed to the week's attendees in a league that asks
 * each week (`resolveAttendance`: a player marked out for the week is not in),
 * and then to those who made the cut once a cut has been made into the round
 * (`strokeCutField`). The Tee sheet screen draws its groups from it and
 * `moveInTeeSheet` counts a group's room against it, so the screen can never
 * offer a move the server refuses (a player marked out but still stored in a
 * group is not counted by either). `weekRows` is the week's list as the screen
 * shows it, empty where the tournament does not ask each week.
 */
export interface SheetField {
  /** Player ids in the round's field. */
  ids: Set<string>;
  /** The week's answers, one row per confirmed player; [] outside a league that asks each week. */
  weekRows: Array<{ playerId: string; name: string; status: "in" | "out"; explicit: boolean; decidedBy: string }>;
  /** How many are confirmed, before the week or a cut narrowed them. */
  rosterSize: number;
}

/**
 * A SHEET THAT HOLDS PLAYERS WHO MISSED THE CUT IS REFUSED, BY NAME, at every door that stores or shows one (H7 F4); null where
 * it holds none. Save asked this and Publish did not, so a sheet saved on Thursday for all eight was published on Friday after
 * the cut, and the five who were out were sent a tee time.
 *
 * Shown to players, it is asked of the cut as they were told it (`toldCutField`), also while the round before is open again.
 * Saved as a draft, of the cut as it stands, since that is the field the screen draws from.
 */
export async function sheetCutRefusal(eventId: string, stageId: string, sheet: TeeSheet, players: "shown" | "not shown"): Promise<string | null> {
  const made = await strokeCutField(eventId, stageId);
  const field = made ?? (players === "shown" ? await toldCutField(eventId, stageId) : null);
  const drawn = field ? sheet.groups.flatMap((g) => g.playerIds).filter((id) => !field.has(id)) : [];
  if (drawn.length === 0) return null;
  // Still entered: a withdrawn player's id may stay on a stored sheet, and has no tee time for another reason.
  const rows = await prisma.player.findMany({ where: { eventId, status: "confirmed", id: { in: drawn } }, select: { id: true, name: true } });
  const names = drawn.flatMap((id) => rows.find((r) => r.id === id)?.name ?? []);
  if (names.length === 0) return null;
  return missedTheCutOnSheet(names, made ? "" : await cutFeederName(eventId, stageId));
}

export async function sheetFieldFor(eventId: string, stageId: string): Promise<SheetField> {
  const [event, confirmed] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId } }),
    prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true, name: true } }),
  ]);
  let ids = confirmed.map((p) => p.id);
  let weekRows: SheetField["weekRows"] = [];
  const mode = event ? (settingsOf(event).attendanceMode as AttendanceMode) : undefined;
  if (mode && tracksPerRound(mode)) {
    const explicit = await prisma.roundAttendance.findMany({ where: { eventId, stageId } });
    const resolved = resolveAttendance(
      mode,
      confirmed.map((p) => p.id),
      explicit.map((e) => ({ playerId: e.playerId, status: e.status, decidedBy: e.decidedBy })),
    );
    const inIds = new Set(resolved.rows.filter((r) => r.status === "in").map((r) => r.playerId));
    ids = ids.filter((id) => inIds.has(id));
    const nameById = new Map(confirmed.map((p) => [p.id, p.name]));
    weekRows = resolved.rows.map((r) => ({
      playerId: r.playerId,
      name: nameById.get(r.playerId) ?? "",
      status: r.status,
      explicit: r.explicit,
      decidedBy: r.decidedBy,
    }));
  }
  // A round a cut has been made into is played by those who made it.
  const cut = await strokeCutField(eventId, stageId);
  if (cut) ids = ids.filter((id) => cut.has(id));
  return { ids: new Set(ids), weekRows, rosterSize: confirmed.length };
}
