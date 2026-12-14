import { EVENT_SCOPE_WORD } from "./domain/event-words";
import type { LifecycleTrack } from "./domain/lifecycle-track";
import type { NavSection } from "./nav";
import type { ShellNav, ShellRow } from "./nav-shell";
import { pathOf } from "./shell-here";

/**
 * THE PHONE'S ARRANGEMENT OF THE SAME ROOMS (RD-16): four bottom tabs, and everything else behind More.
 *
 * It is handed the desktop frame's answer (`shellNav`) and only says WHICH of those rows stand at the thumb, so there is one list of
 * rooms and doors for both frames: a room this person has no door to is not in it, and no name, address or state is written here.
 *
 *   tabs    Home first, More last (the component draws More), and two rooms between them by where the event is: set up, play or
 *           finish. That is the track's own count (`count.group`), except that a day of play is Play even while the Now is a set-up
 *           job, so Score entry is never two presses away on the course.
 *   sheet   every other room, once: this event's, the club's, and you
 *
 * NOTHING IS LOST AND NOTHING IS TWICE: tabs and sheet together hold every room of the frame exactly once (`nav-phone.test.ts`, for
 * every role, shape, family and stage). A stop that is no room of its own (a round, Publish to players, Make results final) is not a
 * row here: the Now line presses it when it is next, and Home lists them all.
 *
 * Worked out on the server; the browser is sent the answer (`components/shell/PhoneBar`, `PhoneFoot`), never this file.
 */

type Group = ShellNav["groups"][number]["key"];

/** Two rooms for each part of an event, best first; a room this person or this event has not is passed over for the next. */
const MEDAL: Readonly<Record<Group, readonly string[]>> = {
  setup: ["registration", "foursomes"],
  play: ["entry", "leaderboard"],
  finish: ["reports", "money"],
};
const FOR_FAMILY: Readonly<Partial<Record<LifecycleTrack["family"], Partial<Record<Group, readonly string[]>>>>> = {
  knockout: { play: ["entry", "bracket"] },
  flightedKnockout: { play: ["entry", "bracket"] },
  teamCup: { setup: ["registration", "cup"], play: ["entry", "cup"] },
  league: { setup: ["registration", "teams"], play: ["week", "entry"] },
};
/** What stands in when one of those is not there (a blind event's assistant, a league whose week is a view of the board). */
const ELSE: readonly string[] = ["leaderboard", "entry", "foursomes", "registration", "messages"];

/**
 * A tab is about 80px wide, so it may say a room's name short: the first words of its own name, and "The draw" for a knockout, whose
 * organizer says it so. The one other list of short names is the old tab bar's (`nav-tabs.ts`), which goes with the old frame.
 */
const SHORT: Readonly<Record<string, string>> = { foursomes: "Tee times", teams: "Teams", money: "Winners" };

export interface PhoneGroup {
  key: "event" | "club" | "you";
  title: string;
  rows: ShellRow[];
}

export interface PhoneNav {
  /** Home and up to two more; with no event open, the club's first rooms. More is drawn after them. */
  tabs: ShellRow[];
  /** Behind More. A group with nothing in it is left out. */
  sheet: PhoneGroup[];
  /** The addresses of the club's screens and the guide: the frame names no event there and asks for nothing. */
  club: string[];
  /** May this person open the room the Now sends them to, and its way out? A line is never a door that refuses them. */
  opens: { job: boolean; wayOut: boolean };
}

/** Which part of the event the tabs are for. */
export function tabGroupOf(track: Pick<LifecycleTrack, "playStopOffered" | "count">): Group {
  return track.playStopOffered ? "play" : track.count.group;
}

/** Its own door, pressed: a room (never a round or an act), with an address for this person. */
const isDoor = (r: ShellRow) => r.room && r.href !== null;

export function phoneNav(
  nav: ShellNav,
  track: Pick<LifecycleTrack, "family" | "playStopOffered" | "count" | "job"> | null,
  flat: readonly NavSection[],
): PhoneNav {
  const own = [...nav.groups.flatMap((g) => g.rows), ...nav.more].filter(isDoor);
  const club = nav.club.rows.filter(isDoor);
  const behind = [...(nav.help ? [nav.help] : []), ...nav.menu].filter(isDoor);

  let between: ShellRow[];
  if (track) {
    const group = tabGroupOf(track);
    const wanted = [...(FOR_FAMILY[track.family]?.[group] ?? MEDAL[group]), ...MEDAL[group], ...ELSE];
    between = [...new Set(wanted)].flatMap((key) => own.find((r) => r.key === key) ?? []).slice(0, 2);
  } else between = [...own, ...club].slice(0, nav.home ? 2 : 3);

  const knockout = track?.family === "knockout" || track?.family === "flightedKnockout";
  const tab = (r: ShellRow): ShellRow => ({ ...r, label: knockout && r.key === "foursomes" ? "The draw" : (SHORT[r.key] ?? r.label), beneath: false });
  const tabs = [...(nav.home && isDoor(nav.home) ? [nav.home] : []), ...between.map(tab)];

  const onATab = new Set(tabs.map((r) => r.key));
  const rest = (rows: ShellRow[]) => rows.filter((r) => !onATab.has(r.key));
  // A member's history is the club's; the guide, the rules and her own round are hers.
  const clubs = (r: ShellRow) => r.key === "member";
  const groups: PhoneGroup[] = [
    // With no event open there is no "This event": what is left is the club's.
    { key: "event", title: EVENT_SCOPE_WORD, rows: track ? rest(own) : [] },
    { key: "club", title: nav.club.label, rows: rest([...(track ? [] : own), ...club, ...behind.filter(clubs)]) },
    { key: "you", title: "You", rows: rest(behind.filter((r) => !clubs(r))) },
  ];
  const sheet = groups.filter((g) => g.rows.length > 0);

  const rooms = [...own, ...club, ...behind, ...(nav.home ? [nav.home] : [])];
  const open = new Set([...flat.flatMap((s) => s.items.map((i) => pathOf(i.href))), ...rooms.map((r) => pathOf(r.href ?? ""))]);
  const job = track?.job;
  return {
    tabs,
    sheet,
    // A place ON one of the event's rooms (Courses, while it is a part of Event details) is not a club screen.
    club: [...club, ...behind].flatMap((r) => (r.href && !r.href.includes("#") ? [pathOf(r.href)] : [])),
    opens: {
      job: !!job && (job.door.kind !== "go" || open.has(pathOf(job.door.href))),
      wayOut: !!job?.wayOut && open.has(pathOf(job.wayOut.href)),
    },
  };
}

/** Every room of the phone's frame, once. */
export function everyPhoneRow(n: PhoneNav): ShellRow[] {
  return [...n.tabs, ...n.sheet.flatMap((g) => g.rows)];
}
