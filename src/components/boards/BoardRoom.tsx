import type { ReactNode } from "react";
import { boardDock } from "@/lib/services/event-dock";
import { Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import "../card/card.css";
import "../room/room.css";
import "./board.css";

export { boardDock };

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
