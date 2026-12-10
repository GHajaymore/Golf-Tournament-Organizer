/**
 * THE REDESIGN'S ROOM NAMES, in one place (S6a, 8 Dec 2026).
 *
 * The stepper's track and the lifecycle menu (`nav-lifecycle.ts`) both draw the set-up rooms, and each used to say its own name:
 * the menu "Event details", "Prizes & side games" and "Tee times & draw", the track "Tournament details", "Prizes & payouts" and
 * "Tee sheet" (the flat sidebar's words, through `screenName`). One room, two names on one screen. Both now read this table, keyed
 * by the room's address, and `one-name-per-room.test.ts` holds the menu to the track.
 *
 * ONLY WHERE THE REDESIGN IS DRAWN: the track and the lifecycle menu are drawn under the stepper's preview (`stepperShown`), and
 * nothing here reaches the flat menu, the page titles or any refusal's words (`screenName` is unchanged). No imports, so a client
 * component can read it without the whole menu (B180).
 */
export const REDESIGN_ROOM_NAMES: Readonly<Record<string, string>> = {
  "/event": "Event details",
  "/registration": "Entries",
  "/prizes": "Prizes & side games",
  "/foursomes": "Tee times & draw",
  "/money": "Winners & money",
};

/** The redesign's name for a room, or null when it has none of its own (the caller keeps the name it has). */
export function redesignRoomName(href: string): string | null {
  const path = href.split(/[?#]/)[0];
  return REDESIGN_ROOM_NAMES[path] ?? null;
}
