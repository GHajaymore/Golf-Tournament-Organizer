import {
  SCREEN_KEYS,
  CONSOLE_SCREENS,
  ROOMS,
  MOVES,
  doorKey,
  sampleLink,
  mergesShown,
  relocate,
  roomOf,
  type Move,
  type ScreenKey,
  type ScreenState,
} from "../src/lib/domain/console-merges";
import { consoleUrl, type ConsoleMode } from "../src/lib/console-url";
import { canAccessScreen, type Role } from "../src/lib/roles";

/**
 * R15, THE ALL-KEYS SWEEP: THE PURE HALF (switch-on plan of 4 Dec 2026, section 4, Wed 9 Dec).
 *
 * `e2e/all-keys-sweep.spec.ts` opens every redesigned console screen, and every door the redesign moves, as the person
 * who uses it, with EVERY one of the fifteen keys shown. What it opens, and how it judges what it lands on, is decided
 * here, with no browser, so `src/lib/__tests__/all-keys-sweep.test.ts` can hand each function a fake (a door that
 * leads somewhere it may not, a landing that was refused) and watch it say so.
 *
 * WHICH ADDRESS SHOWS ALL FIFTEEN. `?stepper=1` alone shows every key at "preview" (`mergesShown`); `&build=1` shows
 * the "building" ones as well, never in production. While any key is still "building" (main before the trains) the
 * walk uses `&build=1`, which shows them all; once every key is at "preview" (the train-3 head, the state Ajay
 * previews) it uses `?stepper=1` alone, the exact address that ships. Either way the spec first asserts that the
 * address it uses shows all fifteen, so it can never walk a console with half the keys off and call it R15.
 */

/** The widths R15 walks: the `phone` project (393) and the `desktop` one (1280). 320 is X1's (Ajay, 4 Dec). */
export const ALL_KEYS_WIDTHS = [393, 1280] as const;
export const ALL_KEYS_GROUNDS = ["light", "dark"] as const;
export type Ground = (typeof ALL_KEYS_GROUNDS)[number];

/** The preview mode that shows every key with these states, and the keys still "building" (empty on the train head). */
export function allKeysMode(states: Readonly<Record<ScreenKey, ScreenState>> = CONSOLE_SCREENS): { mode: ConsoleMode; building: ScreenKey[] } {
  const building = SCREEN_KEYS.filter((k) => states[k] === "building");
  return { mode: building.length ? "build" : "preview", building };
}

/**
 * The screens a request in this mode shows, asked of the app's own switch exactly as a Vercel PREVIEW deployment asks it
 * (not production: `&build=1` is never honoured there, and a preview is shown there only to an owner).
 */
export function shownIn(mode: ConsoleMode, states: Readonly<Record<ScreenKey, ScreenState>> = CONSOLE_SCREENS): ReadonlySet<ScreenKey> {
  return mergesShown(consoleUrl("/", mode).split("?")[1], { owner: false }, "preview", states);
}

export interface Room {
  key: ScreenKey;
  /** The room's first address (`ROOMS`): the one the menu opens. Its other addresses are its tabs. */
  path: string;
}

/** The redesigned rooms this role may open (`SCREEN_ACCESS` through `ROOMS`, the rule `roomRefusals` holds a move to). */
export function roomsFor(role: Role): Room[] {
  return SCREEN_KEYS.filter((k) => canAccessScreen(role, ROOMS[k].access)).map((k) => ({ key: k, path: ROOMS[k].paths[0] }));
}

/** The address without its query or its `#place`. */
export function pathOf(href: string): string {
  return href.split("#")[0].split("?")[0];
}

/** The address with a throwaway query beside its own and before its `#place`, so the browser reads it afresh (e2e-traps). */
export function withBust(href: string, n: number): string {
  const at = href.indexOf("#");
  const before = at === -1 ? href : href.slice(0, at);
  const place = at === -1 ? "" : href.slice(at);
  return `${before}${before.includes("?") ? "&" : "?"}bust=${n}${place}`;
}

/** The ids a door's link carries, taken from the fixture: the round it is about, and a course of the club's. */
export interface DoorIds {
  roundId: string;
  courseId: string;
}

export interface DoorVisit {
  /** The door, as `DOOR_JOBS` keys it (`/stages@close`). */
  door: string;
  role: Role;
  /** The old address, as the machine or the menu makes it today. */
  from: string;
  /** Where the press takes this person now: the new room's address, inside the preview it was pressed in. */
  href: string;
  moved: boolean;
  /** The room the move names, and the room the address really is. */
  room: ScreenKey;
  landsIn: ScreenKey | null;
  /** May this role open the room the address is in. */
  mayOpen: boolean;
}

/**
 * EVERY MOVED DOOR THIS ROLE PRESSES, and where it leads with these screens shown. The link is `sampleLink`'s, with the
 * fixture's real round and course in place of its placeholders. The address is turned exactly as `movedDoor`
 * (`src/lib/domain/moved-door.ts`) turns it for a card: `relocate`, then kept inside the preview when it moved. The unit
 * test holds the two to the same answer for every real door; `moves` is a parameter only so a fake door can be handed in.
 */
export function doorsFor(role: Role, ids: DoorIds, shown: ReadonlySet<ScreenKey>, mode: ConsoleMode, moves: readonly Move[] = MOVES): DoorVisit[] {
  return moves
    .filter((m) => m.roles.includes(role))
    .map((m) => {
      const door = doorKey(m);
      const sample = sampleLink(door, role);
      const link = { ...sample, href: sample.href.replace("=zz-1", `=${encodeURIComponent(ids.courseId)}`), roundId: ids.roundId };
      const to = relocate(link, shown, moves);
      const moved = to !== link.href;
      const href = moved ? consoleUrl(to, mode) : link.href;
      const landsIn = roomOf(href);
      return { door, role, from: link.href, href, moved, room: m.room, landsIn, mayOpen: landsIn !== null && canAccessScreen(role, ROOMS[landsIn].access) };
    });
}

/** What is wrong with the doors, in sentences: a door that did not move with every screen shown, or leads where it may not. */
export function doorFindings(visits: readonly DoorVisit[]): string[] {
  const out: string[] = [];
  for (const v of visits) {
    if (!v.moved) out.push(`${v.door} (${v.role}): did not move with every screen shown; the press still opens ${v.from}`);
    else if (!v.mayOpen) out.push(`${v.door} (${v.role}): leads to ${v.href}, in ${v.landsIn ?? "no room"}, which a ${v.role} may not open`);
  }
  return out;
}

/** What the browser saw where a visit ended. Collected by the spec; judged here. */
export interface Landing {
  /** The status of the last response (after any redirect). */
  status: number;
  /** The address asked for. */
  asked: string;
  landedPath: string;
  /** `?…` of where it ended, or "". */
  landedSearch: string;
  /** A first heading is drawn. */
  heading: boolean;
  /** Next's error page is drawn. */
  errorPage: boolean;
  /** The refused-visit notice (`DeniedNotice`, "… can't open for you") is drawn. */
  deniedSaid: boolean;
}

/**
 * WHY THIS LANDING IS NOT THE SCREEN ASKED FOR, or null when it is. A refused visit is a redirect to the role's landing
 * with `?denied=<screen>` (`deniedLanding`, page-helpers.ts): a 200 on another address, which is why the address is
 * read and not only the status (sweeps-and-screen-walks: a redirect is a success that looks like the app working).
 */
export function landingRefusal(l: Landing): string | null {
  const where = `${l.landedPath}${l.landedSearch}`;
  if (l.status !== 200) return `answered ${l.status} (ended on ${where})`;
  if (l.landedPath !== pathOf(l.asked)) return `was sent to ${where}`;
  if (new URLSearchParams(l.landedSearch).has("denied")) return `was refused: ${where}`;
  if (l.deniedSaid) return "drew the refused-visit notice";
  if (l.errorPage) return "drew the error page";
  if (!l.heading) return "drew no heading";
  return null;
}
