/**
 * THE QUESTIONS THE FRAME ASKS OF THE ADDRESS (RD-15, and the phone's in RD-16). A leaf, with no imports: the console's layout is not drawn again as an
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

/** The rail's last group: rooms of the event that are no step of it. */
export const MORE_FOR_EVENT = "More for this event";

/**
 * DOES THE PAGE AT THIS ADDRESS SAY WHAT IS NEXT ITSELF, in its own foot (`components/room/Dock`)? There the frame's Now (the rail's
 * block, the phone's line) stands aside, so what is next is said once (RD-01, section 8). Asked of the room's STATE, never of a list
 * of addresses kept here (28 Dec 2026): `docked` is the layout's answer for this request (`docksShown`, `domain/console-merges.ts`),
 * the addresses whose room is shown AND draws a Dock, handed down as plain words because this file is the browser's. A room that is
 * off is drawn in the old look with no Dock, is not in the list, and keeps the frame's Now. The address is compared WHOLE: a page
 * under a room (`/event/x`) draws no Dock of its own, so the frame still says it there; a query is no part of an address.
 * `the-frame-says-it-once.test.tsx` walks every combination of rooms that can ship, on the desktop and the phone.
 */
export function roomSaysNext(pathname: string | null, docked: readonly string[]): boolean {
  return pathname !== null && docked.includes(pathname);
}

/**
 * THE CLUB'S OWN SCREENS, of the rows handed: there the frame names no event's room as here and asks for nothing. A place ON one of the
 * event's rooms (Courses, while it is a part of Event details) is not one. Asked by the desktop's frame and the phone's alike.
 */
export function clubScreens(rows: readonly { href: string | null }[]): string[] {
  return rows.flatMap((r) => (r.href && !r.href.includes("#") ? [pathOf(r.href)] : []));
}

/** A door the frame may mark as here: what these two questions need of a row. */
export interface Door {
  key: string;
  label: string;
  href: string | null;
}

/**
 * WHICH DOOR IS THIS SCREEN, one and never two. Doors on one address are told apart by their query (the board, and its Bracket view):
 * the one whose whole query is in the address wins, the most asked for first; where none fits, the first on the address. A door to a
 * PART of a screen (Helpers, on Club settings) is not the screen while the screen has a door of its own.
 */
export function doorHere(doors: readonly Door[], here: string, search: string): string | null {
  const onIt = doors.filter((d) => d.href !== null && pathOf(d.href) === here);
  const whole = onIt.filter((d) => !d.href?.includes("#"));
  const at = whole.length > 0 ? whole : onIt;
  const asked = new URLSearchParams(search);
  const paramsOf = (d: Door) => [...new URLSearchParams((d.href ?? "").split("#")[0].split("?")[1] ?? "").entries()];
  const fits = at.filter((d) => paramsOf(d).every(([k, v]) => asked.get(k) === v));
  const best = fits.reduce<Door | null>((a, d) => (a === null || paramsOf(d).length > paramsOf(a).length ? d : a), null);
  return (best ?? at[0])?.key ?? null;
}

/**
 * ONE LEVEL UP, for the phone's top bar: a room's is Home, Home's and a club screen's is the list of events, and a page under a room (one
 * course) goes to that room. The list of events is the top. Only ever a door this person has.
 */
export function upFrom(here: string, doors: readonly Door[], club: readonly string[]): { label: string; href: string } | null {
  const open = (d: Door | undefined) => (d && d.href !== null ? { label: d.label, href: d.href } : null);
  const home = open(doors.find((d) => d.key === "dashboard"));
  const events = open(doors.find((d) => d.key === "tournaments"));
  if (here === "/tournaments") return null;
  if (here === "/dashboard") return events;
  if (club.includes(here)) return events ?? home;
  return open(doors.find((d) => d.href !== null && here.startsWith(`${pathOf(d.href)}/`))) ?? home ?? events;
}
