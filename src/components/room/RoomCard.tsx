"use client";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { ClubBand } from "@/components/card/ClubBand";
import { RuledCard } from "@/components/card/RuledCard";
import "@/components/card/card.css";
import "./room.css";

/**
 * ONE ROOM OF THE SCORECARD (design C, RD-03): the band, a body of ruled rows, and one dock.
 *
 * THE LOOK IS SET HERE, ON THE ROOM'S OWN WRAPPER, AND NOWHERE ELSE. `data-look="card"` is what `card.css`, `room.css` and the
 * layout's `cardCss` are scoped to, so a finished room can be in the new look while the room beside it is not. The
 * attribute is not `data-card`: the print kit already sets that on every printed card (`PrintPages.tsx`).
 * `the-card-look-is-scoped.test.ts` holds it to this one file.
 *
 * Both stylesheets are imported here, so a page that mounts no room is sent neither them nor this code.
 *
 * THE CARD HOLDS WHICH ROW IS OPEN, so only one can be: opening a row closes the one before it. Nothing is open on arrival, and
 * no prop asks for it.
 */

export interface Room {
  /** The id of the row whose editor is open, or null. */
  open: string | null;
  /** The row's own press: opens it (closing any other), or closes it when it is the open one. */
  toggle: (row: string) => void;
  close: () => void;
}

const RoomContext = createContext<Room | null>(null);

/** The card's own state, for a row, the dock, or an editor that closes itself once it has saved. */
export function useRoom(): Room {
  const room = useContext(RoomContext);
  if (!room) throw new Error("a SetupRow or a Dock is drawn outside a RoomCard");
  return room;
}

export function RoomCard({
  event,
  stage,
  title,
  state,
  dock = null,
  children,
}: {
  /** The event's name, then the part of it this room belongs to: "Event · Set up". A long name is cut, the part never is. */
  event: string;
  stage: string;
  /** The room's name, the same as on the track: the page's h1. */
  title: string;
  /** The room's state word on the right of the band ("Now", "Done", "Optional", "Fixed"), or null. */
  state: string | null;
  /** The one place for a primary button (`Dock`). A prop and not a child, so a room has one by its shape. */
  dock?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = useCallback((row: string) => setOpen((was) => (was === row ? null : row)), []);
  const close = useCallback(() => setOpen(null), []);
  const room = useMemo(() => ({ open, toggle, close }), [open, toggle, close]);
  return (
    <RoomContext.Provider value={room}>
      <div data-look="card" className="r-room">
        <RuledCard className={dock ? "r-docked" : ""}>
          <ClubBand
            club={
              <span className="r-kicker">
                <span className="r-event">{event}</span>
                <span className="r-stage">{` · ${stage}`}</span>
              </span>
            }
            title={title}
            right={
              state && (
                <>
                  {state === "Done" && <Icon name="check" weight="bold" />} {state}
                </>
              )
            }
          />
          <div className="r-rows">{children}</div>
        </RuledCard>
        {dock}
      </div>
    </RoomContext.Provider>
  );
}
