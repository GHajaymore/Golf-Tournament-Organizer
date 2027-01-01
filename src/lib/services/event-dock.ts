import type { Session } from "@/lib/auth";
import { dockFor } from "@/lib/domain/event-rows";
import { shutTo } from "@/lib/domain/shut-doors";
import { archiveRefusalFor } from "./club-archive";
import type { eventNextFor } from "./event-next";

/** The event's one job for a room's Dock, as on Home and the rail. A player has no Dock, and nor has a lapsed club's event: everything opens and reads. */
export async function boardDock(session: Session, next: Awaited<ReturnType<typeof eventNextFor>>) {
  const role = session.viewRole;
  if (!next || (role !== "admin" && role !== "assistant") || (await archiveRefusalFor(session.eventId)) !== null) return null;
  return dockFor(next, { isAdmin: role === "admin", shut: shutTo({ steps: [], job: next.job }, role) });
}
