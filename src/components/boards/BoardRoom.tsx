import type { ReactNode } from "react";
import type { Session } from "@/lib/auth";
import { dockFor } from "@/lib/domain/event-rows";
import { shutTo } from "@/lib/domain/shut-doors";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import type { eventNextFor } from "@/lib/services/event-next";
import { Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import "../card/card.css";
import "../room/room.css";
import "./board.css";

/** The event's one job, as on Home and the rail. A player has no Dock, and nor has a lapsed club's event: everything opens and reads. */
export async function boardDock(session: Session, next: Awaited<ReturnType<typeof eventNextFor>>) {
  const role = session.viewRole;
  if (!next || (role !== "admin" && role !== "assistant") || (await archiveRefusalFor(session.eventId)) !== null) return null;
  return dockFor(next, { isAdmin: role === "admin", shut: shutTo({ steps: [], job: next.job }, role) });
}

/** A BOARD IN THE NEW LOOK (page 79; behind its room's switch): one card, what is above the board at a fixed height, and today's board in it. */
export function BoardRoom({ kicker, title, dock, children }: {
  kicker: string;
  /** The page's one h1. A board's own, written for the older screen, is hidden in here (`board.css`), so what it says is said by this. */
  title: ReactNode;
  dock: Awaited<ReturnType<typeof boardDock>>;
  children: ReactNode;
}) {
  return (
    // As wide as the Dock, which runs to the edge of a phone past the card.
    <div style={{ margin: "0 -14px", padding: "0 14px" }}>
      <RoomCard kicker={kicker} title={title} state={null} saves={{}} dock={dock && <Dock line={dock.line} press={dock.press} />}>
        <div className="r-board">{children}</div>
      </RoomCard>
    </div>
  );
}
