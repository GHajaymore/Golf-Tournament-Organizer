"use client";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { RefusedAction } from "@/components/RefusedAction";
import { useRoom, type Room } from "./RoomCard";
import type { ReactNode } from "react";
import { RoomState, type LinkOut } from "./RoomState";

/**
 * THE ONE PRIMARY BUTTON AND ONE LINE OF WORDS: the one place that says what is next (RD-01, section 1). Above the tab bar on a
 * phone, in the foot of the card on a desktop.
 *
 * Given to `RoomCard` as its `dock`, so a room has one. Its order of meaning:
 *   1. the open row's Save, with Cancel beside it;
 *   2. else the press handed in: the room's own job, or the event's next one;
 *   3. else none, when the event is only waiting for a day: the line says so and no filled button is on the screen.
 *
 * No file but this one draws a filled button in a room (`room-kit.test.tsx`).
 */
export interface DockPress {
  label: string;
  /** A press that goes somewhere; or `onPress`. */
  href?: string;
  onPress?: (room: Room) => void;
  /** The progressive words while the press is at work. */
  busy?: string | null;
  /** Pressed, and the server refused it: the machine's sentence, word for word, over the button. */
  problem?: string | null;
  /** The machine's refusal before any press: the button stays, drawn off, with the sentence and the way out under it. */
  refused?: { reason: string; wayOut: LinkOut | null } | null;
}

export interface DockLine {
  /** "Next:". */
  lead?: string;
  says: string;
  /** The event is only waiting for a day. */
  waiting?: boolean;
}

export const BLOCKED_LINE = "Save or cancel this line first.";

export function Dock({ line, press, refused = null, refusedWayOut = null, second = null }: {
  line: DockLine | null;
  press: DockPress | null;
  /** The outlined presses beside the filled one (Home's: "See entries", "Publish to players"). Not drawn while a row is open. Absent, the dock is as it was. */
  second?: ReactNode;
  /** Why a press on a line that is shut was refused ("Use the standard"): no row is open to say it. */
  refused?: string | null;
  /** Where that refusal is put right, as a link under it. An open row's refusal has its own (`save.wayOut`). */
  refusedWayOut?: LinkOut | null;
}) {
  const room = useRoom();
  const { save } = room;
  const problem = save ? save.problem : (press?.problem ?? refused);
  // A refusal is the one thing said: the line steps aside for it.
  const says: DockLine | null = room.blocked ? { says: BLOCKED_LINE } : save || problem ? null : line;
  if (!says && !save && !press && !problem && !second) return null;
  return (
    <div className="r-dock" data-dock="">
      {problem && <RoomState kind="refused" says={problem} wayOut={save ? save.wayOut : refusedWayOut} />}
      <div className="r-foot">
        {/* Always there while a row is open, and read even while it is empty (room.css), so "Save or cancel this line first" is heard
            when it arrives. */}
        <p className="r-dock-line" role={save ? "status" : undefined}>
          {says?.waiting && <Icon name="clock" />}
          {says && (
            <span>
              {says.lead && <b>{says.lead}</b>} {says.says}
            </span>
          )}
        </p>
        {save ? (
          <div className="r-two">
            <button type="button" className="r-second" disabled={Boolean(save.busy)} onClick={room.cancel}>
              Cancel
            </button>
            <Filled press={{ label: save.label, busy: save.busy, onPress: save.onSave }} room={room} />
          </div>
        ) : second ? (
          <div className="r-two">
            {second}
            {press && <Filled press={press} room={room} />}
          </div>
        ) : (
          press && <Filled press={press} room={room} />
        )}
      </div>
    </div>
  );
}

function Filled({ press, room }: { press: DockPress; room: Room }) {
  if (press.refused) return <RefusedAction label={press.label} reason={press.refused.reason} wayOut={press.refused.wayOut} />;
  if (press.href) {
    return (
      <Link className="c-primary" href={press.href}>
        {press.label}
      </Link>
    );
  }
  // Not `disabled` while it works: a button that is loses the keyboard, and a save that fails would leave it on nothing.
  return (
    <button
      type="button"
      className="c-primary"
      aria-disabled={press.busy ? true : undefined}
      aria-busy={press.busy ? true : undefined}
      onClick={() => {
        if (!press.busy) press.onPress?.(room);
      }}
    >
      {press.busy || press.label}
    </button>
  );
}
