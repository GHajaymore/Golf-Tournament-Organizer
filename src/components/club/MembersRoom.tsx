"use client";
import type { ComponentProps } from "react";
import { RosterClient, type RosterParts } from "../RosterClient";
import { BLOCKED_LINE, Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import "../card/card.css";
import "../room/room.css";

/**
 * MEMBERS IN THE NEW LOOK (page 78; behind the Members room's switch): one card and one Dock round the list, the form and the notices of
 * `RosterClient`, which hands its one press up. This file imports the list and never the reverse: Entries and Tee times import the list
 * too, and are not sent the kit. Mounted by `roster/page.tsx` and nowhere else.
 */
export function MembersRoom(props: Omit<ComponentProps<typeof RosterClient>, "Room">) {
  return <RosterClient {...props} Room={Room} />;
}

function Room({ club, totals, line, blocked, press, cancel, children }: RosterParts) {
  const says = blocked ? BLOCKED_LINE : line;
  return (
    // As wide as the Dock, which runs to the edge of a phone past the card.
    <div data-members-screen="" style={{ margin: "0 -14px", padding: "0 14px" }}>
      <RoomCard
        kicker={club}
        title="Members"
        state={null}
        saves={{}}
        dock={
          <Dock
            line={says ? { says } : null}
            press={press}
            second={cancel && <button type="button" className="r-second" disabled={Boolean(press.busy)} onClick={cancel}>Cancel</button>}
          />
        }
      >
        <div className="r-people">
          <p className="r-totals">{totals}</p>
          {children}
        </div>
      </RoomCard>
      <p role="status" className="sr-only">{says}</p>
    </div>
  );
}
