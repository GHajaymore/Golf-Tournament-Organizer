import "server-only";
import type { Organization } from "@prisma/client";
import { prisma } from "../db";
import { savedSeasonWindow } from "../domain/club-season";
import { orgProfile } from "../domain/org-profile";
import { copySeasonRefusal, type CopySeason, type CopySeasonAsk } from "../domain/season-entry";
import { tellApart } from "../domain/tournament-name";
import { isMatch } from "../tournament-shape";

/** The seasons a copy is asked about, and the check that the answer sent back is one the copy may have (`domain/season-entry.ts`). */

const SEASON = { id: true, name: true, status: true, events: { select: { startOn: true } } } as const;

/** A season's own days: the first and the last one a tournament in it starts, undated ones left out. */
function daysOf(row: { id: string; name: string; status: string; events: { startOn: string }[] }): CopySeason {
  const days = row.events.map((e) => e.startOn).filter((d) => d !== "").sort();
  return { id: row.id, name: row.name, status: row.status, first: days[0] ?? "", last: days[days.length - 1] ?? "" };
}

/** What is asked of the club itself. Every screen with a copy on it has read its club already, so it hands this over. */
type SeasonClub = Readonly<Pick<Organization, "kind" | "country" | "communityNoun" | "timeZone" | "locale" | "seasonStartsOn" | "seasonEndsOn">>;

type SeasonRow = Parameters<typeof daysOf>[0] & { createdAt: Date };

/**
 * A club's seasons, each named so it can be told from another of the same name: "Order of Merit" every year, never marked
 * finished, read twice in one question. The rule is the tournaments' own (`tellApart`), asked of ALL the club's seasons; a
 * name nobody else uses is left as it is. Only what is read: the log and the server's refusals keep the stored name.
 */
function seasonsOf(clubId: string, club: SeasonClub, series: readonly SeasonRow[]): CopySeason[] {
  const rows = series.map((row) => ({ row, season: daysOf(row) }));
  const apart = tellApart(
    rows.map(({ row, season }) => ({
      id: season.id, organizationId: clubId, name: season.name, startOn: season.first, endOn: season.last, dates: "",
      createdAt: row.createdAt, organization: { timeZone: club.timeZone, locale: club.locale },
    })),
  );
  return rows.map(({ season }) => (apart.get(season.id) ? { ...season, name: `${season.name} (${apart.get(season.id)})` } : season));
}

/**
 * What the form is told about each tournament that may be copied, in ONE reading of the seasons however many there are.
 * Each brings its club's row with it (the dashboard's reads are counted: `e2e/read-budgets.ts`). A tournament is left out
 * when there is nothing to ask: its club has no season running and it counted for none itself, or it is a casual round.
 */
export async function copySeasonsFor(
  sources: readonly { id: string; organizationId: string; seriesId: string | null; shape: string; organization: SeasonClub }[],
): Promise<Map<string, CopySeasonAsk>> {
  const asks = new Map<string, CopySeasonAsk>();
  const asked = sources.filter((s) => !isMatch(s.shape));
  if (asked.length === 0) return asks;
  const clubs = new Map(asked.map((s) => [s.organizationId, s.organization]));
  const rows = await prisma.series.findMany({
    where: { organizationId: { in: [...clubs.keys()] } },
    orderBy: { createdAt: "desc" },
    select: { ...SEASON, createdAt: true, organizationId: true },
  });
  const of = new Map(
    [...clubs].map(([id, c]) => [
      id,
      {
        window: savedSeasonWindow(c.seasonStartsOn, c.seasonEndsOn),
        settings: orgProfile(c.kind, c.country, c.communityNoun).settingsLabel,
        seasons: seasonsOf(id, c, rows.filter((r) => r.organizationId === id)),
      },
    ]),
  );
  for (const s of asked) {
    const club = of.get(s.organizationId);
    const seasons = club?.seasons.filter((x) => x.status !== "complete" || x.id === s.seriesId) ?? [];
    if (club && seasons.length > 0) asks.set(s.id, { window: club.window, settings: club.settings, original: s.seriesId ?? "", seasons });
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
  const refused = copySeasonRefusal({
    shape: ask.shape,
    season: row && daysOf(row),
    day: ask.startOn,
    window: row && savedSeasonWindow(row.organization.seasonStartsOn, row.organization.seasonEndsOn),
  });
  if (refused || !row) return { ok: false, error: refused ?? "Season not found." };
  return { ok: true, season: { id: row.id, name: row.name } };
}
