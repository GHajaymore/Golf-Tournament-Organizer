import { keepingPreview } from "@/lib/services/screens-shown";
import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { redirect } from "next/navigation";
import { weekViewFor } from "@/lib/services/week-view";
import { WeekView } from "@/components/boards/WeekView";

/**
 * The weekly league screen: results, standings and skins for one night.
 *
 * Deliberately read-only. Everything here is entered somewhere it belongs —
 * scores on Score entry, the pot on Prizes & payouts — and a screen that both
 * reports the week and edits it would give a member with a read-only role a
 * door that bounces them, or worse, a captain a control they should not have.
 */
export const metadata = screenMetadata("/week");

export default async function WeekPage({
  searchParams,
}: {
  searchParams: Promise<{ round?: string }>;
}) {
  const session = await requireScreen("week");
  const params = await searchParams;

  const view = await weekViewFor(session.eventId, params.round);
  if (!view) redirect(await keepingPreview("/dashboard"));

  return <WeekView eventId={session.eventId} view={view} canManageMoney={session.viewRole === "admin" || session.viewRole === "assistant"} />;
}
