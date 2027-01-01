import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { redirect } from "next/navigation";
import { membershipFor, threadsFor, composableScopes, messageableField, messagesOptOutFor } from "@/lib/services/messaging";
import { prisma } from "@/lib/db";
import { MessagesClient } from "@/components/MessagesClient";
import { AnnouncementsPanel } from "@/components/messages/AnnouncementsPanel";
import { MessagesRoom } from "@/components/messages/MessagesRoom";
import { ScreenTabs } from "@/components/setup/ScreenTabs";
import { golfTermsForEvent } from "@/lib/services/organization";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { screensShownFor, keepingPreview } from "@/lib/services/screens-shown";
import { announcementsPlace, messageTabAsked, messageTabPath, messageTabsFor, staffReachNote } from "@/lib/domain/messages-tabs";
import { navFlagsOf } from "@/lib/domain/default-board-is";

/**
 * Messages.
 *
 * Everything on this page is derived from where the reader sits in the
 * tournament — see domain/messaging.ts. The page never passes an id it was
 * given; it builds the membership from the session and asks for what that
 * membership can see.
 *
 * R13: while Messages is shown (`screensShownFor`) it has a second tab, Announcements, for the people who may
 * post a notice (`messageTabsFor`). Switched off the page is exactly what it was: `?tab=` is not even read.
 */
export const metadata = screenMetadata("/messages");

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const session = await requireScreen("messages");
  const shown = await screensShownFor(session);

  // `session.role`, not viewRole: an organizer previewing as a player should
  // see the app as a player does, but hiding their own staff conversation from
  // them while replies keep arriving in it is not a preview, it is a bug.
  const ctx = await membershipFor(session, session.eventId);
  if (!ctx) redirect("/");

  const isStaff = session.role === "admin" || session.role === "assistant";

  /** The threads and everything the Conversations tab needs: five reads, made only when it is drawn. */
  const conversations = async () => {
    const [threads, composable, people, optedOut, rosterRow] = await Promise.all([
      threadsFor(ctx),
      composableScopes(ctx),
      // The address book: this tournament's field, minus anyone who has turned
      // direct messages off — exactly who `openDirectThread` will accept, so the
      // picker cannot offer somebody the endpoint will refuse.
      messageableField(ctx),
      messagesOptOutFor(ctx),
      prisma.member.findFirst({
        where: { organizationId: ctx.organizationId, email: { equals: ctx.whoKey, mode: "insensitive" } },
        select: { smsOptIn: true },
      }),
    ]);
    return (
      <MessagesClient
        threads={threads}
        composable={composable}
        people={people}
        isStaff={isStaff}
        optedOut={optedOut}
        smsOptIn={rosterRow?.smsOptIn ?? false}
        organizer={(await golfTermsForEvent(session.eventId)).organizer}
      />
    );
  };

  // Switched off: today's page, before `?tab=` is read.
  if (announcementsPlace(shown.has("messages")) !== "messages") {
    // A team is named only when the event is a cup (the one shape test, `navFlagsOf`); read only for staff, who see the note.
    const hasCup = isStaff
      ? navFlagsOf((await prisma.stage.findMany({ where: { eventId: session.eventId }, select: { type: true } })).map((s) => s.type ?? "")).hasCup
      : false;
    return (
      <>
        <div style={{ marginBottom: 20 }}>
          <div className="page-kicker">Talk</div>
          <h1 className="page-title">Messages</h1>
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
            {isStaff ? staffReachNote(ctx.orgNoun, hasCup) : "Your group, your flight, your match, and anyone in the field."}
          </p>
        </div>
        {await conversations()}
      </>
    );
  }

  const viewRole = session.viewRole;
  const tabs = messageTabsFor(viewRole);
  const asked = messageTabAsked(viewRole, (await searchParams).tab);
  const strip = await Promise.all(tabs.map(async (t) => ({ key: t.key, label: t.label, href: await keepingPreview(messageTabPath(t)) })));
  const [event, archived] = await Promise.all([prisma.event.findUnique({ where: { id: session.eventId }, select: { name: true } }), archiveRefusalFor(session.eventId)]);

  return (
    <MessagesRoom
      event={event?.name ?? ""}
      first={asked === "announcements" ? "Post" : "New message"}
      archived={archived !== null}
      tabs={tabs.length > 1 ? <ScreenTabs label="Messages" tabs={strip} active={asked} /> : null}
    >
      {asked === "announcements" ? <AnnouncementsPanel eventId={session.eventId} room /> : await conversations()}
    </MessagesRoom>
  );
}
