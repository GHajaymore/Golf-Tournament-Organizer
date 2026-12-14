/**
 * THE TWO QUESTIONS THE FRAME ASKS OF THE ADDRESS (RD-15). A leaf, with no imports: the console's layout is not drawn again as an
 * organizer moves between its screens, so the browser asks them, and it is sent nothing else for it.
 */

/** Is the screen at this address one whose room is drawn in the new look? (`framePaths`, worked out on the server.) */
export function framed(paths: readonly string[], pathname: string | null): boolean {
  return pathname !== null && paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * THE ROOMS THAT SAY WHAT IS NEXT THEMSELVES, in their own foot (`components/room/Dock`): the frame's Now block stands aside there, so
 * what is next is said once (RD-01, section 8). An address joins this list in the pull request that gives its room a Dock;
 * `the-frame-says-it-once.test.ts` finds every room that draws one and refuses a room that is not named here.
 */
export const DOCKED_ROOMS: readonly string[] = ["/tournaments"];

/** The rail's last group: rooms of the event that are no step of it. */
export const MORE_FOR_EVENT = "More for this event";

export function roomSaysNext(pathname: string | null): boolean {
  return framed(DOCKED_ROOMS, pathname);
}
