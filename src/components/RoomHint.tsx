import type { ReactNode } from "react";

/**
 * WHEN THE HINT IS DRAWN (H1): until THIS round has a saved sheet. It is keyed to the round's own fact, not to the
 * track's draw stop: that stop reads Done for a set-up event whose entries have closed even with no tee times
 * saved, and it follows only the first round.
 */
export function roomHintShows(sheetMade: boolean): boolean {
  return !sheetMade;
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
