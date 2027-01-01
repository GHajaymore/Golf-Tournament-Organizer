"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { useRoom } from "./RoomCard";

/**
 * THE ONE DISCLOSURE OF A ROOM: everything a standard event does not need to ask (design C, RD-03; RD-01, sections 2 and 5).
 *
 * Closed on arrival, unless the open row is inside it. Its words are handed in, because "Customize" follows the country
 * (`golf-terms.ts`). It stays as it was left for the visit and no longer.
 *
 * FOLDING IT NEVER LOSES A CHANGE. The card knows whether the open row inside holds one (`closeRow`): if it does, this stays open
 * and the dock says "Save or cancel this line first."
 */
export function Customise({
  title,
  holds,
  opened,
  changed,
  rows,
  arrives = false,
  children,
}: {
  /** "Customize this event". */
  title: string;
  /** What is inside, while it is closed: "Days, courses, other tees, scores, leaderboard". */
  holds: string;
  /** Under the title while it is open: "All at the standard. Change only what you need." */
  opened: string;
  /** How many rows inside are not at the standard. */
  changed: number;
  /** The ids of the rows inside. */
  rows: readonly string[];
  /** Open as the page opens, because something in it waits for an answer. */
  arrives?: boolean;
  children: ReactNode;
}) {
  const room = useRoom();
  const region = useId();
  const inside = room.open !== null && rows.includes(room.open);
  const [on, setOn] = useState(inside || arrives);
  // A row inside, opened from elsewhere on the card, opens this; it then stays open when that row closes.
  useEffect(() => {
    if (inside) setOn(true);
  }, [inside]);
  const shown = on || inside;

  const turn = () => {
    if (shown && inside && !room.closeRow()) return;
    setOn(!shown);
  };
  return (
    <div className="r-more">
      <button type="button" className="r-more-press" aria-expanded={shown} aria-controls={region} onClick={turn}>
        <span className="r-more-words">
          <span className="r-more-title">{title}</span>
          <span className="r-more-holds">
            {shown ? (changed > 0 ? `${changed} changed` : opened) : holds}
            {!shown && changed > 0 && ` · ${changed} changed`}
          </span>
        </span>
        <Icon name={shown ? "caret-up" : "caret-down"} />
      </button>
      <div id={region} className="r-more-rows" hidden={!shown}>
        {shown && children}
      </div>
    </div>
  );
}
