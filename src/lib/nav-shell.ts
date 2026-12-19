import { STATE_WORD, stopWord } from "./domain/lifecycle-words";
import type { LifecycleTrack, TrackState, TrackStep } from "./domain/lifecycle-track";
import type { NavItem, NavSection } from "./nav";
import { pathOf } from "./shell-here";

/**
 * THE DESKTOP FRAME'S ONE ARRANGEMENT (RD-15): one top bar, and one rail that is the event's menu AND its progress track.
 *
 * It DECIDES NOTHING. Which screens there are is the menu's answer (`lifecycleNav`, itself `navForRole` rearranged); which stops
 * there are, their states, their reasons and the count are the track's (`trackFrom`, which is `eventNext`). This file puts the
 * two lists on top of each other, so a stop and the room it is done in are ONE row and nothing is said twice:
 *
 *   a stop the menu has a door for      one row: the menu's name and address, the track's mark, word and reason
 *   a stop with no door of its own      a row that opens the room its work is done in (a round, Publish to players, Make results final)
 *   a door that is no stop              a plain row under the group it belongs to (Score entry under Play, Results under Finish)
 *   everything else of the event's      "More for this event", last
 *   the club's rooms                    the top bar; the rest of the menu is behind its More
 *
 * NOTHING IS LOST: every entry of the menu it is handed is in exactly one place (`nav-shell.test.ts`, for every role and shape).
 * Worked out on the server; the browser is sent the answer (`components/shell`), never this file.
 */

export type ShellState = TrackState | "held";

/** The track's half of a row. */
export interface ShellStop {
  state: ShellState;
  /** The state in a word (`STATE_WORD`): the mark is never the only thing that says it. */
  word: string;
  /** Why, where there is more to say than the word. Empty on the Now: the frame's Now block, or the room's own, says that one. */
  reason: string;
  now: boolean;
  required: boolean;
}

export interface ShellRow {
  key: string;
  label: string;
  /** Where it goes; null when this person has no door to it (it is then said, and not pressed). */
  href: string | null;
  icon: string | null;
  /** It is a screen of the menu, so it may be "here"; false for a round, Publish and Make results final, which only lead to one. */
  room: boolean;
  /** Drawn set in, under the row above it. */
  beneath: boolean;
  /** One of a long season's other rounds: folded behind one line, so a twenty-week league's rail is still a rail. */
  folded: boolean;
  stop: ShellStop | null;
}

export interface ShellGroup {
  key: "setup" | "play" | "finish";
  /** "Set up · 5 of 6 done", on the group the event is in; the group's name on the others. */
  title: string;
  rows: ShellRow[];
}

export interface ShellNav {
  home: ShellRow | null;
  groups: ShellGroup[];
  /** "More for this event". */
  more: ShellRow[];
  /** The top bar: the club's rooms, under the outfit's own word. */
  club: { label: string; rows: ShellRow[] };
  /** The top bar's help door. */
  help: ShellRow | null;
  /** Behind the top bar's More. */
  menu: ShellRow[];
}

/** Which group a section of the menu belongs to: the menu's four stops, in the track's three groups. */
const GROUP_OF: Readonly<Record<string, ShellGroup["key"]>> = { setup: "setup", draw: "setup", day: "play", after: "finish" };

/** The club's rooms, in the bar; and the screens used now and then, behind its More. Anything in neither list is the event's. */
const CLUB_ROOMS: readonly string[] = ["tournaments", "roster", "courses", "series", "organization"];
const NOW_AND_THEN: readonly string[] = ["member", "guide", "rules", "me"];

/** Up to this many rounds are all drawn; past it, the one the event is at and its neighbours, and the rest folded. */
export const ROUNDS_SHOWN = 6;

/** "Not used · fixed because a score is in." beside the word "Not used" says it twice: the repeat goes, the rest stands. */
export function reasonBeside(word: string, reason: string): string {
  const said = reason.trim();
  if (!said.startsWith(word)) return said;
  const rest = said.slice(word.length).replace(/^[\s.·—–-]+/, "");
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function plain(i: NavItem, beneath = false): ShellRow {
  return { key: i.key, label: i.label, href: i.href, icon: i.icon, room: true, beneath, folded: false, stop: null };
}

/**
 * `sections` is the menu by stops (`lifecycleNav`); `flat` is `navForRole`'s answer it was made from, which says what this person may
 * open: a room that has moved into another keeps its stop, and the stop keeps the address the track gives it.
 */
export function shellNav(
  sections: readonly NavSection[],
  track: Pick<LifecycleTrack, "groups" | "steps" | "now" | "count" | "countWords" | "job"> | null,
  flat: readonly NavSection[],
  /** Whether the person viewing runs the event as its Organizer: only an Organizer may publish it or make its results final. */
  isOrganizer: boolean,
): ShellNav {
  // No track (no event is open): the bar's rooms and menu are all there is to lay out, and the rail has no stops.
  const steps = track?.steps ?? [];
  const trackGroups = track?.groups ?? [];
  const jobEnabled = track?.job.enabled ?? true;
  const now = track === null || track.now === null ? null : track.steps[track.now];
  const mayOpen = new Set(flat.flatMap((s) => s.items.map((i) => pathOf(i.href))));
  const used = new Set<string>();
  const take = (i: NavItem, beneath = false): ShellRow[] => {
    if (used.has(i.key)) return [];
    used.add(i.key);
    return [plain(i, beneath)];
  };

  const stopOf = (s: TrackStep): ShellStop => {
    const state: ShellState = s === now && !jobEnabled ? "held" : s.state;
    const word = STATE_WORD[state];
    return { state, word: stopWord(state, s.optional), reason: s === now ? "" : reasonBeside(word, s.reason), now: s === now, required: !s.optional };
  };

  const rounds = steps.filter((s) => s.roundId);
  // The round the event is at: the Now when it is one, else the first still open, else the last.
  const at = Math.max(0, now?.roundId ? rounds.indexOf(now) : rounds.findIndex((s) => s.state !== "done") >= 0 ? rounds.findIndex((s) => s.state !== "done") : rounds.length - 1);
  const folded = new Set(rounds.length > ROUNDS_SHOWN ? rounds.filter((_, i) => Math.abs(i - at) > 1) : []);

  // The event's own sections, and the stops matched to their doors first, so a door that IS a stop is never also a plain row.
  const own = sections.filter((s) => s.stop);
  const doors = own.flatMap((s) => s.items.flatMap((i) => [i, ...(i.children ?? [])]));
  const matched = new Map<TrackStep, NavItem>();
  const claimed = new Set<string>();
  for (const s of steps) {
    if (s.roundId) continue;
    const door =
      doors.find((d) => !claimed.has(d.key) && d.label === s.label) ??
      // Named otherwise in the menu (the cup's teams), or its door moved into another room: a screen's key is its first address.
      (s.group === "setup" ? doors.find((d) => !claimed.has(d.key) && d.key === pathOf(s.href).slice(1)) : undefined);
    if (!door) continue;
    claimed.add(door.key);
    matched.set(s, door);
  }

  const groups: ShellGroup[] = trackGroups.map((g) => {
    const rows: ShellRow[] = [];
    for (const s of g.steps) {
      const door = matched.get(s);
      if (!door) {
        const path = pathOf(s.href);
        const room = s.group === "setup" && path !== "/dashboard";
        // "Publish to players" and "Make results final" point at Home, which an assistant may open, so `shutTo` cannot catch them:
        // they are an Organizer's acts (`launchShellFor`, `setEventStatus`). The row and its state stay, as words; the link goes.
        const hers = s.key === "setup-publish" || s.key === "final";
        rows.push({ key: s.key, label: s.label, href: mayOpen.has(path) && (isOrganizer || !hers) ? s.href : null, icon: null, room, beneath: false, folded: folded.has(s), stop: stopOf(s) });
        continue;
      }
      used.add(door.key);
      // Its icon goes with it: the rail draws the stop's mark in its place, and the phone's tabs draw the icon (RD-16).
      rows.push({ ...plain(door), stop: stopOf(s) });
      // What the menu groups under that door and no stop claims stays under it. The draw's are jobs of other days: they go last.
      if (s.key !== "setup-draw") for (const c of door.children ?? []) if (!claimed.has(c.key)) rows.push(...take(c, true));
    }
    return { key: g.key, title: track !== null && g.key === track.count.group ? track.countWords : g.title, rows };
  });

  // The rooms that are no stop: under their own group, in the menu's order.
  const more: ShellRow[] = [];
  for (const s of own) {
    const group = groups.find((g) => g.key === GROUP_OF[s.stop!.key]);
    const place = group?.rows ?? more;
    for (const i of s.items) {
      const head = claimed.has(i.key) ? [] : take(i);
      place.push(...head);
      const under = s.stop!.key === "draw" ? more : place;
      for (const c of i.children ?? []) if (!claimed.has(c.key)) under.push(...take(c, under === place && head.length > 0));
    }
  }

  let home: ShellRow | null = null;
  let help: ShellRow | null = null;
  const club: ShellNav["club"] = { label: "Club", rows: [] };
  const menu: ShellRow[] = [];
  for (const s of sections) {
    if (s.stop) continue;
    for (const i of s.items) {
      const under = i.children ?? [];
      if (i.key === "dashboard") home = take(i)[0] ?? null;
      else if (i.key === "guide-steps") {
        help = take(i)[0] ?? null;
        for (const c of under) menu.push(...take(c));
      } else if (CLUB_ROOMS.includes(i.key)) {
        club.label = s.label;
        club.rows.push(...take(i));
        // An event's helpers are the event's, wherever their room is; a member's history is the club's.
        for (const c of under) (c.key === "access" ? more : menu).push(...take(c));
      } else if (NOW_AND_THEN.includes(i.key)) menu.push(...take(i));
      else {
        // Messages and Announcements, and any screen the menu has no place for yet: the event's, and never dropped.
        more.push(...take(i));
        for (const c of under) more.push(...take(c));
      }
    }
  }
  return { home, groups, more, club, help, menu };
}

/** Every row, in the order the frame is read: the top bar is the caller's to add. */
export function everyRow(n: ShellNav): ShellRow[] {
  return [...(n.home ? [n.home] : []), ...n.groups.flatMap((g) => g.rows), ...n.more, ...n.club.rows, ...(n.help ? [n.help] : []), ...n.menu];
}
