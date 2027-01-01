import { entitlementForEvent } from "@/lib/services/entitlements";
import { prisma } from "@/lib/db";
import { AnnouncementsClient } from "@/components/AnnouncementsClient";
import { MoreInfo } from "@/components/MoreInfo";
// The same words the player's copy of the notice now carries (`AnnouncementList`),
// rather than a private "4h ago" that disagreed with it in form.
import { sinceWords } from "@/lib/domain/since";

/**
 * THE NOTICES, POSTED AND PINNED AND TAKEN DOWN (R13): the body of the old Announcements screen, lifted so it
 * can be drawn in TWO places and mounted in ONE at a time. Messages' Announcements tab draws it while Messages is
 * shown, and `/announcements` draws it otherwise (`announcementsPlace`, `announcements-mounted-once.test.ts`).
 *
 * A server component. It reads this event's notices itself and draws NO heading: the page that mounts it owns
 * the one `h1`. `eventId` is required, and the caller has already asked who may be here (`requireScreen`).
 */
export async function AnnouncementsPanel({ eventId, room = false }: { eventId: string; room?: boolean }) {
  const items = await prisma.announcement.findMany({
    where: { eventId },
    orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
  });

  return (
    <>
      <div style={{ marginBottom: 20 }}>
        {/* WHERE IT LANDS, said before it is posted. This read "schedule
            changes, weather" and stopped, and a posted notice alerts nobody:
            it waits on Today — pinned at the top, the rest at the foot below
            the card and the board (walked 2026-09-28). A secretary moving the
            tee times needs to know that before choosing this over Messages.
            The landing place stays in the short line (2026-10-05); the rest is
            an ⓘ away. */}
        <MoreInfo short="Shown on each player's Today screen — not sent to phones." style={{ marginTop: 6 }}>
          For schedule changes, weather and results. A notice appears on each player&rsquo;s Today
          screen when they open it: pinned ones at the top, the rest at the foot. Nothing is sent to
          their phones. {room ? "To write to one flight, one group or one person, use Conversations." : "To reach somebody now, send them a message instead."}
        </MoreInfo>
      </div>
      <AnnouncementsClient
        aiAvailable={(await entitlementForEvent(eventId, "aiAssist")).allowed}
        items={items.map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          pinned: a.pinned,
          when: sinceWords(a.createdAt),
        }))}
      />
    </>
  );
}
