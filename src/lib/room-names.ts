/**
 * THE NAMES OF THE ROOMS `NAV` DOES NOT HOLD YET (S6a, 8 Dec 2026; one version since the stepper's switch was deleted, 10 Dec).
 *
 * Every room the menu lists is named ONCE, in `NAV` (`nav.ts`): the lifecycle menu, the flat menu, the track's stops, the button
 * that opens a room, the page's heading and the browser tab all read that one name (`screenName`), and `one-name-per-room.test.ts`
 * holds them together. S6a's names (Event details, Prizes & side games, Tee times & draw, Home, Results, Events, Seasons & honours)
 * live there now; this table held them while they were drawn under a preview only.
 *
 * What is left here is a room the redesign adds before it has a door of its own in `NAV`: Winners & money, whose job (awarding and
 * the money record) is done on Prizes & side games until its room is "on". The track's Finish stop and the menu's second door to
 * the payout both read its name here. No imports, so a client component can read it without the whole menu (B180).
 */
export const NEW_ROOM_NAMES: Readonly<Record<string, string>> = {
  "/money": "Winners & money",
};

/** The name of a room `NAV` does not hold yet, or null (the caller then reads `screenName`). */
export function newRoomName(href: string): string | null {
  const path = href.split(/[?#]/)[0];
  return NEW_ROOM_NAMES[path] ?? null;
}
