import "server-only";
import { cache } from "react";
import { prisma } from "../db";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "../domain/attendance";
import { settingsOf } from "./tournament";
import { cutFeederName, strokeCutField, toldCutField } from "./stroke-cut";
import { missedTheCutOnSheet } from "../domain/cut-field";
import { parseTeeSheet, undrawnOn, type TeeSheet } from "../domain/tee-sheet";
import type { LockDb } from "./tournament-facts";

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

/** `db`: the transaction the answer is written in, as the launch's is. */
export async function sheetFieldFor(eventId: string, stageId: string, db: LockDb = prisma): Promise<SheetField> {
  const [event, confirmed] = await Promise.all([
    db.event.findUnique({ where: { id: eventId } }),
    db.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true, name: true } }),
  ]);
  let ids = confirmed.map((p) => p.id);
  let weekRows: SheetField["weekRows"] = [];
  const mode = event ? (settingsOf(event).attendanceMode as AttendanceMode) : undefined;
  if (mode && tracksPerRound(mode)) {
    const explicit = await db.roundAttendance.findMany({ where: { eventId, stageId } });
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
  const cut = await strokeCutField(eventId, stageId, db);
  if (cut) ids = ids.filter((id) => cut.has(id));
  return { ids: new Set(ids), weekRows, rosterSize: confirmed.length };
}

/**
 * WHO MUST HAVE A GROUP BEFORE PLAYERS ARE SHOWN THE SHEET: the round's field, and after a cut only those the cut let through, also
 * while the round before is open again. Those it left out are nobody's to place.
 *
 * Beside `sheetFieldFor` and not in it, because the Tee times screen draws from that one: with the round before open the cut may
 * come out differently, so a draft may hold anybody and a group's room is counted of everybody (`sheetCutRefusal`, "not shown").
 */
export async function mustHaveAGroup(eventId: string, stageId: string, db: LockDb = prisma): Promise<Set<string>> {
  const { ids } = await sheetFieldFor(eventId, stageId, db);
  const told = await toldCutField(eventId, stageId, db);
  return told ? new Set([...ids].filter((id) => told.has(id))) : ids;
}

/**
 * THE SAME ANSWER, READ ONCE A REQUEST: for the words a screen draws and nothing else. The Publish box's names (`leftOffSheets`) and
 * its Times line (`publishLinesFor`) both ask it of the same round while one organizer screen is drawn. Never the press, an action or
 * a transaction: those ask `mustHaveAGroup` itself, so what is written is judged by the rows as they are then.
 */
export const mustHaveAGroupOnce = cache((eventId: string, stageId: string): Promise<ReadonlySet<string>> => mustHaveAGroup(eventId, stageId));

/** The players a stored sheet should give a group and does not. The launch does not publish such a sheet (`teeSheetUnplaced`) and its dialog names them. */
export async function unplacedOnSheet(eventId: string, stageId: string, teeSheet: string, db: LockDb = prisma): Promise<string[]> {
  const sheet = parseTeeSheet(teeSheet);
  return sheet ? undrawnOn(sheet, [...(await mustHaveAGroup(eventId, stageId, db))]) : [];
}
