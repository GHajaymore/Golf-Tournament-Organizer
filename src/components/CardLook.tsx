import type { ReactNode } from "react";

/**
 * THE CARD'S LOOK IS SET HERE, AND NOWHERE ELSE (27 Dec 2026; it was `RoomCard`'s own wrapper until Home needed it too).
 *
 * `data-look="card"` is what `card.css`, `room.css`, Home's sheet and the layout's `cardCss` are scoped to, so a finished screen can
 * be in the new look while the one beside it is not. A room wears it (`RoomCard`), and so does Home's card (`HomeCard`), which is a
 * card with no rows to edit. Both draw this wrapper; neither writes the attribute. `the-card-look-is-scoped.test.ts` holds that this
 * is the one file in `src` that sets it. The attribute is not `data-card`: the print kit already sets that on every printed card.
 *
 * NOT IN `card/` OR `room/`. It draws nothing of the kit, and a box opened from the console's frame (the Publish box) wears the look
 * too: the frame's layout may reach neither folder, so that a page with no room is sent nothing of the card.
 *
 * No directive: it is drawn on the server by Home and in the browser by a room, and brings no script and no sheet of its own.
 */
export function CardLook({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div data-look="card" className={className}>
      {children}
    </div>
  );
}
