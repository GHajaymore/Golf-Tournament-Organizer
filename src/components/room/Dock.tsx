"use client";
import Link from "@/components/RoomLink";
import { RefusedAction } from "@/components/RefusedAction";
import { useRoom, type Room } from "./RoomCard";
import type { WayOut } from "./RoomState";

/**
 * THE ONE PRIMARY BUTTON AND ONE LINE OF WORDS (design C, section 0.5). Above the tab bar on a phone, bottom right of the card
 * on a desktop.
 *
 * Given to `RoomCard` as its `dock`, so a room has one. Which press it holds:
 *   1. the open row's own save (`saves`, by the row's id), because that is what is half done;
 *   2. else the room's press;
 *   3. else none: the line stands alone and no filled button is on the screen.
 *
 * No file but this one draws a filled button in a room (`room-kit.test.tsx`).
 */
export interface DockPress {
  label: string;
  /** A press that goes somewhere; or `onPress`, which is handed the room so a save can close the row it saved. */
  href?: string;
  onPress?: (room: Room) => void;
  /** The progressive words ("Saving…") while the press is at work. */
  busy?: string | null;
  /** The machine's refusal: the button stays, drawn off, with the sentence and the way out under it. */
  refused?: { reason: string; wayOut: WayOut | null } | null;
}

export function Dock({
  line,
  press,
  saves = {},
}: {
  /** The Now line. A link to where the job is done, unless this is that place. */
  line: { says: string; href: string | null } | null;
  press: DockPress | null;
  saves?: Record<string, DockPress>;
}) {
  const room = useRoom();
  const now = (room.open !== null ? saves[room.open] : undefined) ?? press;
  if (!line && !now) return null;
  return (
    <div className="c-dock r-dock" data-dock="">
      {line &&
        (line.href ? (
          <Link className="ln" href={line.href}>
            {line.says}
          </Link>
        ) : (
          <p className="ln">{line.says}</p>
        ))}
      {now && <Press press={now} room={room} />}
    </div>
  );
}

function Press({ press, room }: { press: DockPress; room: Room }) {
  if (press.refused) return <RefusedAction label={press.label} reason={press.refused.reason} wayOut={press.refused.wayOut} />;
  if (press.href) {
    return (
      <Link className="c-primary" href={press.href}>
        {press.label}
      </Link>
    );
  }
  return (
    <button type="button" className="c-primary" disabled={Boolean(press.busy)} aria-busy={press.busy ? true : undefined} onClick={() => press.onPress?.(room)}>
      {press.busy || press.label}
    </button>
  );
}
