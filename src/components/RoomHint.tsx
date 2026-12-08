import type { ReactNode } from "react";
import type { StopState } from "@/lib/domain/event-next";

/**
 * WHEN THE HINT IS DRAWN (H1): while the room's stop is Now, To do or Needs you, and gone once it is Done.
 * It reads the stop's own state (`Stop.state`) and adds no rule: a room with no stop of its own keeps its hint.
 */
export function roomHintShows(state: StopState | undefined): boolean {
  return state !== "done";
}

/**
 * A ROOM'S ONE HINT LINE (UX-2, H1): under the title, in the muted text token (never `opacity`), with the
 * "How this works" link beside it when the room has one. The words come from the room's guide variant
 * (`hint`), never from a page. Draws nothing without a hint.
 */
export function RoomHint({ hint, children }: { hint: string | null | undefined; children?: ReactNode }) {
  if (!hint) return null;
  return (
    <div data-room-hint="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0 12px", marginTop: 6, minWidth: 0 }}>
      <p className="text-muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.5, minWidth: 0, overflowWrap: "anywhere" }}>
        {hint}
      </p>
      {children}
    </div>
  );
}
