"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { organizationIdForEvent } from "@/lib/services/roster";
import { DEFAULT_POINTS_TABLE } from "@/lib/domain/series";
import { seasonEntryRefusal } from "@/lib/domain/season-entry";
import { oneId } from "@/lib/domain/one-id";
import { isMatch } from "@/lib/tournament-shape";
import { organizationAllows } from "@/lib/services/entitlements";
import { SEASON_LOCKED } from "@/lib/plans";

export interface SeriesResult {
  ok: boolean;
  error?: string;
  seriesId?: string;
}

/**
 * Organizer of the open tournament, plus the club that owns it.
 *
 * A season spans an organization rather than one event, so every action here
 * resolves the club from the session's tournament and scopes to it. Without
 * that, a series id from another club would be editable — every export in a
 * "use server" file is a public endpoint.
 */
async function requireOrg(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin") throw new Error("Organizer access required");
  const organizationId = await organizationIdForEvent(session.eventId);
  if (!organizationId) throw new Error("No organization for this tournament");
  return organizationId;
}

function refresh() {
  revalidatePath("/", "layout");
}

/** Parse a points table an organizer typed, e.g. "100, 80, 65". */
function parseTable(input: string): number[] | null {
  const trimmed = input.trim();
  if (!trimmed) return [];
  const parts = trimmed.split(/[,\s]+/).filter(Boolean).map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  // Descending is not enforced — a club is entitled to an odd scheme — but an
  // empty or nonsense list is rejected rather than silently defaulted, because
  // scoring a season on a table nobody meant is worse than refusing to save.
  return parts;
}

export async function createSeries(name: string): Promise<SeriesResult> {
  const organizationId = await requireOrg();
  // A season exists to be added up, and the adding up is the paid part: a
  // club without it was offered "Start a season", made one, and only then
  // found the table locked (walked 2026-09-29). Seasons a club already has are
  // left alone — editing and linking still work after a downgrade.
  if (!(await organizationAllows(organizationId, "seasonStandings"))) return { ok: false, error: SEASON_LOCKED };
  const clean = name.trim();
  if (!clean) return { ok: false, error: "Give the season a name." };
  const series = await prisma.series.create({
    data: { organizationId, name: clean, pointsTable: JSON.stringify(DEFAULT_POINTS_TABLE) },
  });
  refresh();
  return { ok: true, seriesId: series.id };
}

export interface SeriesPatch {
  name?: string;
  description?: string;
  /** As typed: "100, 80, 65". Empty falls back to the default table. */
  pointsTable?: string;
  bestOf?: number;
  minEvents?: number;
  status?: string;
}

export async function updateSeries(seriesId: string, patch: SeriesPatch): Promise<SeriesResult> {
  seriesId = oneId(seriesId) ?? "";
  const organizationId = await requireOrg();
  const existing = await prisma.series.findFirst({ where: { id: seriesId, organizationId } });
  if (!existing) return { ok: false, error: "Season not found." };

  const data: Record<string, string | number> = {};
  if (patch.name !== undefined) {
    if (!patch.name.trim()) return { ok: false, error: "Give the season a name." };
    data.name = patch.name.trim();
  }
  if (patch.description !== undefined) data.description = patch.description.trim();
  if (patch.pointsTable !== undefined) {
    const parsed = parseTable(patch.pointsTable);
    if (!parsed) return { ok: false, error: "Points must be numbers, like 100, 80, 65." };
    // An empty box is the default table, STORED as the default table. It used
    // to be stored as an empty list, which the standings read as the default
    // and the sentence above them read as nothing: "points · best 5 count".
    data.pointsTable = JSON.stringify(parsed.length ? parsed : DEFAULT_POINTS_TABLE);
  }
  if (patch.bestOf !== undefined) {
    if (!Number.isFinite(patch.bestOf) || patch.bestOf < 0) {
      return { ok: false, error: "Best-of must be 0 or more. 0 counts every round." };
    }
    data.bestOf = Math.round(patch.bestOf);
  }
  if (patch.minEvents !== undefined) {
    if (!Number.isFinite(patch.minEvents) || patch.minEvents < 0) {
      return { ok: false, error: "The minimum must be 0 or more. 0 ranks everyone." };
    }
    data.minEvents = Math.round(patch.minEvents);
  }
  if (patch.status !== undefined) data.status = patch.status === "complete" ? "complete" : "active";

  if (Object.keys(data).length === 0) return { ok: true };
  await prisma.series.update({ where: { id: seriesId }, data });
  refresh();
  return { ok: true };
}

export async function deleteSeries(seriesId: string): Promise<SeriesResult> {
  seriesId = oneId(seriesId) ?? "";
  const organizationId = await requireOrg();
  const existing = await prisma.series.findFirst({ where: { id: seriesId, organizationId } });
  if (!existing) return { ok: false, error: "Season not found." };
  // The foreign key nulls seriesId rather than cascading: a club winding up
  // its winter league still wants the rounds it played.
  await prisma.series.delete({ where: { id: seriesId } });
  refresh();
  return { ok: true };
}

/**
 * Put a tournament into a season, or take it out.
 *
 * Scoped to the same organization on both sides, so a tournament cannot be
 * entered into another club's order of merit.
 */
export async function setEventSeries(eventId: string, seriesId: string | null): Promise<SeriesResult> {
  eventId = oneId(eventId) ?? "";
  const organizationId = await requireOrg();
  const event = await prisma.event.findFirst({ where: { id: eventId, organizationId } });
  if (!event) return { ok: false, error: "Tournament not found." };
  const archived = await archiveRefusalFor(event.id);
  if (archived) return { ok: false, error: archived };
  /**
   * A CASUAL ROUND IS NOT A LEG OF A SEASON.
   *
   * An order of merit is a sequence of the club's competitions, and a quick
   * round is deliberately none of that — no field, no flights, no club, and it
   * deletes itself in a day. Attaching one would score season points off a
   * Sunday fourball and then remove the round the points came from.
   *
   * Refused where `seriesId` is written (here, and by a copy: `copySeasonAnswer`,
   * which asks the same `seasonEntryRefusal`), rather than filtered in `seriesTable` — a round that must not be in a season must not
   * be ATTACHABLE to one, or the link sits in the database waiting for the
   * next reader that forgets.
   */
  if (seriesId && oneId(seriesId) === null) return { ok: false, error: "Season not found." };
  // Taking one OUT of a season asks only the first of these: a casual round is in none to be taken out of.
  if (seriesId || isMatch(event.shape)) {
    const series = seriesId ? await prisma.series.findFirst({ where: { id: seriesId, organizationId } }) : null;
    const refused = seasonEntryRefusal({ shape: event.shape, season: series });
    if (refused) return { ok: false, error: refused };
  }
  await prisma.event.update({ where: { id: eventId }, data: { seriesId } });
  refresh();
  return { ok: true };
}
