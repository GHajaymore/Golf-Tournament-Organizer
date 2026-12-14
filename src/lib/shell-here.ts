/**
 * THE TWO QUESTIONS THE FRAME ASKS OF THE ADDRESS (RD-15). A leaf, with no imports: the console's layout is not drawn again as an
 * organizer moves between its screens, so the browser asks them, and it is sent nothing else for it.
 */

/** Is this address one of the list's, or under one of them? ("/event" is, "/event/x" is, "/events" is not.) */
export function framed(paths: readonly string[], pathname: string | null): boolean {
  return pathname !== null && paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** An address without its query or fragment: a row whose link carries `?round=2` is still the screen at its path. */
export const pathOf = (href: string): string => href.split(/[?#]/)[0];

/**
 * THE SCREENS THAT KEEP THE OLD SIDEBAR, each with its reason. THE FRAME IS THE CONSOLE'S, NOT A ROOM'S (RD-15 review, 14 Dec): once
 * any room is shown, every organizer screen has the top bar, and the rail wherever an event is open, so moving between two pages of
 * one event never swaps whole frames. A screen is named here only when it truly cannot wear the frame yet, and the list only
 * shrinks: RD-36 deletes it, and with it the old sidebar. (A casual round and a player have no console frame at all: the layout.)
 */
export const KEEPS_SIDEBAR: Readonly<Record<string, string>> = {};

/** Does the screen at this address keep the old sidebar? */
export function keepsSidebar(pathname: string | null, keeps: Readonly<Record<string, string>> = KEEPS_SIDEBAR): boolean {
  return framed(Object.keys(keeps), pathname);
}

/**
 * THE ROOMS THAT SAY WHAT IS NEXT THEMSELVES, in their own foot (`components/room/Dock`): the frame's Now block stands aside there, so
 * what is next is said once (RD-01, section 8). An address joins this list in the pull request that gives its room a Dock;
 * `the-frame-says-it-once.test.ts` finds every room that draws one and refuses a room that is not named here.
 */
export const DOCKED_ROOMS: readonly string[] = ["/tournaments", "/event", "/stages"];

/** The rail's last group: rooms of the event that are no step of it. */
export const MORE_FOR_EVENT = "More for this event";

export function roomSaysNext(pathname: string | null): boolean {
  return framed(DOCKED_ROOMS, pathname);
}
