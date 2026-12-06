import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { redirect } from "next/navigation";
import Link from "@/components/RoomLink";
import { loadEventState } from "@/lib/services/tournament";
import { AnnouncementsPanel } from "@/components/messages/AnnouncementsPanel";
import { screensShownFor, keepingPreview } from "@/lib/services/screens-shown";
import { announcementsPlace } from "@/lib/domain/messages-tabs";

export const metadata = screenMetadata("/announcements");

export default async function AnnouncementsPage() {
  const session = await requireScreen("announcements");
  // R13: while Messages is shown, the notices are its Announcements tab, drawn there and only there
  // (`MOVES`, `/announcements` → `/messages?tab=announcements`). This address still OPENS (200, as every old
  // door does while a redesigned screen is shown) and says where they are, with a link.
  if (announcementsPlace((await screensShownFor(session)).has("messages")) === "messages") {
    return (
      <>
        <div className="page-kicker">Manage</div>
        <h1 className="page-title">Announcements</h1>
        <section className="card">
          <p style={{ margin: 0 }}>
            Announcements are now in <Link href={await keepingPreview("/messages?tab=announcements")}>Messages, on the Announcements tab</Link>.
          </p>
        </section>
      </>
    );
  }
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
