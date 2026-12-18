import { keepingPreview } from "@/lib/services/screens-shown";
import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { SeriesClient } from "@/components/SeriesClient";
import { seriesForOrg, seriesTable } from "@/lib/services/series";
import { honoursBoard, championSuggestions } from "@/lib/services/honours";
import { HonoursBoard } from "@/components/HonoursBoard";
import { organizationIdForEvent } from "@/lib/services/roster";
import { organizationAllows } from "@/lib/services/entitlements";
import { orgProfile } from "@/lib/domain/org-profile";
import { HONOURS_LOCKED, SEASON_LOCKED } from "@/lib/plans";

/**
 * Season-long standings — an order of merit across several tournaments.
 *
 * Club-level rather than per-event: a season outlives any one round, and the
 * same table is what an organizer looks at from whichever tournament they
 * happen to have open.
 */
export const metadata = screenMetadata("/series");

export default async function SeriesPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const session = await requireScreen("series");
  const params = await searchParams;

  const organizationId = await organizationIdForEvent(session.eventId);
  if (!organizationId) redirect(await keepingPreview("/dashboard"));

  const seasons = await seriesForOrg(organizationId);
  // The sidebar's section word, from the same three fields the layout reads.
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { kind: true, country: true, communityNoun: true },
  });
  const section = orgProfile(org?.kind, org?.country, org?.communityNoun).groupLabel;
  // The club's permanent record, beside the season it is running. Both are
  // history that outlives whichever tournament happens to be open.
  const honoursOn = await organizationAllows(organizationId, "honours");
  // Asked of the CLUB, not read off a season's table: with no season yet there
  // is no table to carry the answer, and a Par club was offered "Start a
  // season" for a table it could never see.
  const seasonsOn = await organizationAllows(organizationId, "seasonStandings");
  const board = await honoursBoard(organizationId);
  const pending = honoursOn && session.viewRole === "admin" ? await championSuggestions(organizationId) : [];
  const active = seasons.find((s) => s.id === params.id) ?? seasons[0] ?? null;
  const table = active ? await seriesTable(active.id) : null;

  const currentEvent = session.eventId
    ? await prisma.event.findUnique({
        where: { id: session.eventId },
        select: { id: true, seriesId: true },
      })
    : null;

  return (
    <>
      <p className="kicker">{section}</p>
      <h1 className="page-title">Seasons &amp; honours</h1>
      {!seasonsOn || (table && !table.allowed) ? (
        /* Locked rather than hidden, the same way a metered feature renders:
           a club that cannot see why a screen is empty cannot decide to pay
           for it. The standings are already withheld from the response by
           `seriesTable` — this only says so. */
        <section className="card elev-sm" style={{ gap: 10 }}>
          <span className="card-title" style={{ fontSize: 15 }}>
            Season standings
          </span>
          <p className="text-muted" style={{ fontSize: 14, lineHeight: 1.6, margin: 0 }}>
            {table?.reason || SEASON_LOCKED}
          </p>
        </section>
      ) : (
        <SeriesClient
          // One season's screen is not the next one's: the boxes that hold a
          // season's rules are filled when this is first drawn, so a new season
          // on screen is a new drawing.
          key={active?.id ?? "none"}
          seasons={seasons}
          activeId={active?.id ?? null}
          events={table?.events ?? []}
          standings={table?.standings ?? []}
          unlinked={table?.unlinked ?? 0}
          unplaced={table?.unplaced ?? 0}
          currentEventId={currentEvent?.id ?? ""}
          currentEventSeriesId={currentEvent?.seriesId ?? null}
          canEdit={session.viewRole === "admin"}
        />
      )}
      {/* The permanent record, under the season currently being played. Both
          are club history that outlives whichever tournament happens to be
          open, which is why they share a screen. */}
      <HonoursBoard
        board={board}
        pending={pending}
        canEdit={session.viewRole === "admin"}
        locked={honoursOn ? "" : HONOURS_LOCKED}
      />
    </>
  );
}
