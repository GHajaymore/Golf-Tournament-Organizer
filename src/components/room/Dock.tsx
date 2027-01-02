"use client";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { RefusedAction } from "@/components/RefusedAction";
import { useRoom, type Room } from "./RoomCard";
import type { ReactNode } from "react";
import { RoomState, type LinkOut } from "./RoomState";
import { useJustChanged } from "./useJustChanged";

/**
 * THE ONE PRIMARY BUTTON AND ONE LINE OF WORDS: the one place that says what is next (RD-01, section 1). Above the tab bar on a
 * phone, in the foot of the card on a desktop.
 *
 * Given to `RoomCard` as its `dock`, so a room has one. Its order of meaning:
 *   1. the open row's Save, with Cancel beside it;
 *   2. else the press handed in: the room's own job, or the event's next one;
 *   3. else none, when the event is only waiting for a day: the line says so and no filled button is on the screen.
 *
 * A PRESS THAT BECOMES ANOTHER ACT TAKES NOTHING FOR ONE SECOND: two taps on "Save tees" save the tees and do not publish the event.
 * Never `disabled`, which would lose the keyboard. A row's own Save, which the person has just opened, is taken at once.
 *
 * No file but this one draws a filled button in a room (`room-kit.test.tsx`).
 */
export interface DockPress {
  label: string;
  /** What the press does, for a label that changes while the act does not ("Remove 3 players"). */
  act?: string;
  /** A press that goes somewhere; or `onPress`. */
  href?: string;
  onPress?: (room: Room) => void;
  /** The progressive words while the press is at work. */
  busy?: string | null;
  /** Pressed, and the server refused it: the machine's sentence, word for word, over the button. */
  problem?: string | null;
  /** The machine's refusal before any press: the button stays, drawn off, with the sentence and the way out under it. */
  refused?: { reason: string; wayOut: LinkOut | null } | null;
  /** Nothing to send yet: the same button, drawn off with no sentence, so nothing moves when it comes on. */
  off?: boolean;
}

export interface DockLine {
  /** "Next:". */
  lead?: string;
  says: string;
  /** What a press has just done ("Saved."), after the line: read aloud as it arrives, so the place for it is there while it is "". */
  told?: string;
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
  const act = save ? `row ${room.open}` : press ? (press.act ?? press.href ?? press.label) : "";
  const quiet = useJustChanged(act, save !== null);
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
              {says.told && " · "}
              {says.told !== undefined && <span role="status">{says.told}</span>}
            </span>
          )}
        </p>
        {save ? (
          <div className="r-two">
            <button type="button" className="r-second" disabled={Boolean(save.busy)} onClick={room.cancel}>
              Cancel
            </button>
            <Filled press={{ label: save.label, busy: save.busy, onPress: save.onSave }} room={room} quiet={save.quiet} />
          </div>
        ) : second ? (
          <div className="r-two">
            {second}
            {press && <Filled press={press} room={room} quiet={quiet} />}
          </div>
        ) : (
          press && <Filled press={press} room={room} quiet={quiet} />
        )}
      </div>
    </div>
  );
}

/** `quiet`: it stands where another act stood a moment ago, and takes nothing yet. */
function Filled({ press, room, quiet = false }: { press: DockPress; room: Room; quiet?: boolean }) {
  if (press.refused) return <RefusedAction label={press.label} reason={press.refused.reason} wayOut={press.refused.wayOut} />;
  if (press.href) {
    return (
      <Link className="c-primary" href={press.href} aria-disabled={quiet || undefined} onClick={(e) => quiet && e.preventDefault()}>
        {press.label}
      </Link>
    );
  }
  const waits = press.busy || press.off || quiet;
  // Not `disabled` while it works: a button that is loses the keyboard, and a save that fails would leave it on nothing.
  return (
    <button
      type="button"
      className={press.off ? "c-primary is-off" : "c-primary"}
      aria-disabled={waits ? true : undefined}
      aria-busy={press.busy ? true : undefined}
      onClick={() => {
        if (!waits) press.onPress?.(room);
      }}
    >
      {press.busy || press.label}
    </button>
  );
}
