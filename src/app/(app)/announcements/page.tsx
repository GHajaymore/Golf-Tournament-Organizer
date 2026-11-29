import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { redirect } from "next/navigation";
import { loadEventState } from "@/lib/services/tournament";
import { AnnouncementsPanel } from "@/components/messages/AnnouncementsPanel";

export const metadata = screenMetadata("/announcements");

export default async function AnnouncementsPage() {
  const session = await requireScreen("announcements");
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");

  return (
    <>
      <div>
        <div className="page-kicker">Manage</div>
        <h1 className="page-title">Announcements</h1>
      </div>
      <AnnouncementsPanel eventId={session.eventId} />
    </>
  );
}
