import "server-only";
import { prisma } from "../db";
import { seasonWindow } from "../domain/club-season";
import { seasonDayRefusal, seasonEntryRefusal, type CopySeason, type CopySeasonAsk } from "../domain/season-entry";
import { isMatch } from "../tournament-shape";

/** The seasons a copy is asked about, and the check that the answer sent back is one the copy may have (`domain/season-entry.ts`). */

const SEASON = { id: true, name: true, status: true, events: { select: { startOn: true } } } as const;

/** A season's own days: the first and the last one a tournament in it starts, undated ones left out. */
function daysOf(row: { id: string; name: string; status: string; events: { startOn: string }[] }): CopySeason {
  const days = row.events.map((e) => e.startOn).filter((d) => d !== "").sort();
  return { id: row.id, name: row.name, status: row.status, first: days[0] ?? "", last: days[days.length - 1] ?? "" };
}

/**
 * What the form is told about each tournament that may be copied, in ONE read however many there are. A tournament is
 * left out when there is nothing to ask: its club has no season running and it counted for none itself, or it is a
 * casual round.
 */
export async function copySeasonsFor(
  sources: readonly { id: string; organizationId: string; seriesId: string | null; shape: string }[],
): Promise<Map<string, CopySeasonAsk>> {
  const asks = new Map<string, CopySeasonAsk>();
  const asked = sources.filter((s) => !isMatch(s.shape));
  if (asked.length === 0) return asks;
  const clubs = await prisma.organization.findMany({
    where: { id: { in: [...new Set(asked.map((s) => s.organizationId))] } },
    select: { id: true, seasonStartsOn: true, seasonEndsOn: true, series: { orderBy: { createdAt: "desc" }, select: SEASON } },
  });
  const of = new Map(clubs.map((c) => [c.id, { window: seasonWindow(c.seasonStartsOn, c.seasonEndsOn), seasons: c.series.map(daysOf) }]));
  for (const s of asked) {
    const club = of.get(s.organizationId);
    const seasons = club?.seasons.filter((x) => x.status !== "complete" || x.id === s.seriesId) ?? [];
    if (club && seasons.length > 0) asks.set(s.id, { window: club.window, original: s.seriesId ?? "", seasons });
  }
  return asks;
}

export type CopySeasonAnswer = { ok: true; season: { id: string; name: string } | null } | { ok: false; error: string };

/**
 * The answer as it arrived, checked again: `cloneEvent` is a public endpoint, and the form may have been open for a week.
 * Nothing sent is "no season", so a copy never counts for one nobody chose. The season is looked for in the SOURCE's
 * club only, so another club's is simply not there.
 */
export async function copySeasonAnswer(ask: {
  countsFor: unknown;
  organizationId: string;
  shape: string;
  startOn: string;
}): Promise<CopySeasonAnswer> {
  if (ask.countsFor === undefined || ask.countsFor === null || ask.countsFor === "") return { ok: true, season: null };
  const row =
    typeof ask.countsFor === "string"
      ? await prisma.series.findFirst({
          where: { id: ask.countsFor, organizationId: ask.organizationId },
          select: { ...SEASON, organization: { select: { seasonStartsOn: true, seasonEndsOn: true } } },
        })
      : null;
  const refused = seasonEntryRefusal({ shape: ask.shape, season: row });
  if (refused || !row) return { ok: false, error: refused ?? "Season not found." };
  const window = seasonWindow(row.organization.seasonStartsOn, row.organization.seasonEndsOn);
  const wrongDay = seasonDayRefusal(daysOf(row), ask.startOn, window);
  return wrongDay ? { ok: false, error: wrongDay } : { ok: true, season: { id: row.id, name: row.name } };
}
