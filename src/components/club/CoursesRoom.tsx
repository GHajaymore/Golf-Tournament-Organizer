"use client";
import type { ComponentProps, ReactNode } from "react";
import { CourseLibrary, type CourseParts } from "../CourseLibrary";
import { BLOCKED_LINE, Dock } from "../room/Dock";
import { RoomCard } from "../room/RoomCard";
import "../card/card.css";
import "../room/room.css";

/**
 * COURSES IN THE NEW LOOK (page 84; behind the Courses room's switch): one card and one Dock round the club's list of courses, which
 * hands its one press up. This file imports the list and never the reverse: Event details draws the list too, and is not sent the kit.
 * It picks no event's course (`eventPick` is false): that is Event's job. Mounted by `courses/page.tsx` and nowhere else.
 *
 * `under`: what stands under the list on the same card (the tees the club's events start from).
 */
export function CoursesRoom({ club, under, ...list }: Omit<ComponentProps<typeof CourseLibrary>, "room" | "eventPick"> & { club: string; under: ReactNode }) {
  const room = ({ totals, line, blocked, press, cancel, children }: CourseParts) => {
    // The look-up and Paste a card have no line to save: the foot holds Cancel alone.
    const says = blocked && press ? BLOCKED_LINE : blocked && cancel ? "Press Cancel first." : line;
    return (
      // As wide as the Dock, which runs to the edge of a phone past the card.
      <div data-courses-screen="" style={{ margin: "0 -14px", padding: "0 14px" }}>
        <RoomCard
          kicker={club}
          title="Courses"
          state={null}
          saves={{}}
          dock={
            <Dock
              line={says ? { says } : null}
              press={press}
              second={cancel && <button type="button" className="r-second" disabled={Boolean(press?.busy)} onClick={cancel}>Cancel</button>}
            />
          }
        >
          <div className="r-people r-courses-room">
            <p className="r-totals">{totals}</p>
            {children}
            {under}
          </div>
        </RoomCard>
        <p role="status" className="sr-only">{says}</p>
      </div>
    );
  };
  return <CourseLibrary {...list} eventPick={false} room={room} />;
}
