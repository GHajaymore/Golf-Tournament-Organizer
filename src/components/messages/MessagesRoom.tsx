"use client";
import { useMemo, useState, type ReactNode } from "react";
import { Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import { MessagesDock, type DockWork } from "../messages-dock";
import "../card/card.css";
import "../room/room.css";

/**
 * MESSAGES IN THE NEW LOOK (page 77; behind the Messages room's switch): one card, its tabs, and one Dock. The parts inside are today's own
 * (`MessagesClient`, `AnnouncementsPanel`); they hand their press up (`messages-dock.ts`). Mounted by `messages/page.tsx` and nowhere else.
 */
export function MessagesRoom({ event, first, archived, tabs, children }: {
  event: string;
  /** The press the Dock is drawn with before the page is live, so nothing moves when it is. */
  first: string;
  /** A lapsed club's event: everything opens and reads, and there is no Dock. */
  archived: boolean;
  tabs: ReactNode;
  children: ReactNode;
}) {
  const [work, hand] = useState<DockWork>({ press: { label: first } });
  const dock = useMemo(() => ({ hand, archived }), [archived]);
  return (
    // As wide as the Dock, which runs to the edge of a phone past the card.
    <div data-messages-screen="" style={{ margin: "0 -14px", padding: "0 14px" }}>
      <MessagesDock.Provider value={dock}>
        <RoomCard kicker={event} title="Messages" state={null} saves={work.save ? { write: work.save } : {}} dock={archived ? null : <Dock line={work.line ?? null} press={work.press ?? null} />}>
          <div className="r-talk">
            {tabs}
            {children}
          </div>
        </RoomCard>
      </MessagesDock.Provider>
    </div>
  );
}
