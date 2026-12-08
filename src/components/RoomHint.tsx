import type { ReactNode } from "react";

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
