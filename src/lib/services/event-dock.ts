import type { Session } from "@/lib/auth";
import { dockFor } from "@/lib/domain/event-rows";
import { relocate, type ScreenKey } from "@/lib/domain/console-merges";
import { shutTo } from "@/lib/domain/shut-doors";
import { archiveRefusalFor } from "./club-archive";
import { eventNextFor } from "./event-next";

/** The event's one job for a room's Dock, as on Home and the rail. A player has no Dock, and nor has a lapsed club's event: everything opens and reads. */
export async function boardDock(session: Session, next: Awaited<ReturnType<typeof eventNextFor>>) {
  const role = session.viewRole;
  if (!next || (role !== "admin" && role !== "assistant") || (await archiveRefusalFor(session.eventId)) !== null) return null;
  return dockFor(next, { isAdmin: role === "admin", shut: shutTo({ steps: [], job: next.job }, role) });
}

/** That job at the foot of a room with work of its own, less a press to the page it stands on (`here`), which would do nothing. Null where nothing may be pressed: a lapsed club's event. */
export async function roomDock(session: Session, today: string, shown: ReadonlySet<ScreenKey>, here: (href: string) => boolean) {
  if ((await archiveRefusalFor(session.eventId)) !== null) return null;
  const event = await eventNextFor(session.eventId, today);
  const dock = await boardDock(session, event);
  const press = dock?.press && "href" in dock.press ? dock.press : null;
  const href = press ? relocate({ href: press.href, job: event?.job.key, role: session.viewRole, roundId: event?.job.roundId ?? undefined }, shown) : "";
  return { line: dock?.line ?? null, press: press && !here(href) ? { label: press.label, href } : null };
}
