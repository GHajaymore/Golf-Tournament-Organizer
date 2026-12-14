import { describe, expect, it } from "vitest";
import { navForRole, type NavSection } from "../nav";
import { lifecycleNav } from "../nav-lifecycle";
import { everyRow, shellNav, type ShellNav } from "../nav-shell";
import { clubOnly, everyPhoneRow, phoneNav, tabGroupOf, type PhoneNav } from "../nav-phone";
import { NO_MERGES, ROOMS, SCREEN_KEYS, relocate, roomOf, type ScreenKey } from "../domain/console-merges";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import type { Family, TournamentFacts } from "../domain/tournament-status";
import { canAccessScreen, type Role } from "../roles";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILIES, FAMILY_FIXTURES, completed, launched, playedOut } from "../domain/__tests__/tournament-facts-fixtures";
import { doorHere, pathOf, upFrom } from "../shell-here";

/**
 * THE PHONE'S ARRANGEMENT (RD-16): four tabs, and everything else behind More.
 *
 *   nothing lost     tabs and sheet together hold every room of the desktop's frame exactly once, and every door today's menu has still
 *                    leads to one of them, at its own view, for both roles that run an event, every shape, every family at every stage
 *   nothing refused  no row is a room this role may not open (the Now line's: `nobody-is-sent-to-a-door-that-refuses-them.test.tsx`)
 *   by the phase     the two tabs between Home and More, worked by hand for each family and each part of an event
 *
 * Pure, no database, invented names.
 */

const ALL: ReadonlySet<ScreenKey> = new Set(SCREEN_KEYS);
/** The rooms that are shown first (RD-34), with the rest as they are. */
const FIRST_ON: ReadonlySet<ScreenKey> = new Set<ScreenKey>(["events", "event", "courses"]);
const FLAGS = ["hasTeamRound", "hasKnockout", "hasCup", "hasWeeks", "isPlayerToo"] as const;
const SHAPES = Array.from({ length: 1 << FLAGS.length }, (_, n) => Object.fromEntries(FLAGS.map((f, i) => [f, (n & (1 << i)) !== 0])));
const EVERYTHING = Object.fromEntries(FLAGS.map((f) => [f, true]));
const RUNS: Role[] = ["admin", "assistant"];
const RUN_FAMILIES = FAMILIES.filter((f) => f !== "casual");
const STAGES: Array<[string, (f: TournamentFacts) => TournamentFacts]> = [
  ["set up", (f) => f],
  ["launched", launched],
  ["played out", playedOut],
  ["completed", completed],
];
const dated = (family: Family): TournamentFacts => ({ ...FAMILY_FIXTURES[family](), startOn: "2026-11-28", endOn: "2026-11-29" });

function trackOf(f: TournamentFacts, over: Parameters<typeof trackOfFacts>[1] = {}, today?: string): LifecycleTrack {
  const track = trackOfFacts(f, over, today);
  if (!track) throw new Error("a tournament that is not a casual round has a track");
  return track;
}

interface Arranged {
  flat: NavSection[];
  frame: ShellNav;
  phone: PhoneNav;
}
function arranged(role: Role, shape: object, track: LifecycleTrack, merges: ReadonlySet<ScreenKey> = ALL, keep: (key: string) => boolean = () => true): Arranged {
  const flat = navForRole(role, undefined, shape).map((s) => ({ ...s, items: s.items.filter((i) => keep(i.key)) }));
  const frame = shellNav(lifecycleNav(flat, track, { merges, role }), track, flat, role === "admin");
  return { flat, frame, phone: phoneNav(frame, track) };
}

/** The desktop's rooms against the phone's rows: each once, at the same address. */
function wrong(frame: ShellNav, phone: PhoneNav): string[] {
  const rooms = everyRow(frame).filter((r) => r.room && r.href !== null);
  const rows = everyPhoneRow(phone);
  const lost = rooms.flatMap((r) => {
    const mine = rows.filter((x) => x.key === r.key);
    if (mine.length !== 1) return [`${r.key} is drawn ${mine.length} times`];
    return mine[0].href === r.href ? [] : [`${r.key} goes to ${mine[0].href}, not ${r.href}`];
  });
  return [...lost, ...rows.filter((x) => !rooms.some((r) => r.key === x.key)).map((x) => `${x.key} is no room of the frame`)];
}

/** Doors whose work is a part of another room now, with no row of its own: Tee times & draw, Winners & money, Messages. */
const INSIDE = ["/print", "/group-games", "/announcements"];

/**
 * Today's menu against the phone: each screen's door, taken to the room its work is in now, is a row. The WHOLE address, so a view that is
 * lost (the board's week) is never passed as the board.
 */
function unreached(a: Arranged, role: Role, merges: ReadonlySet<ScreenKey>): string[] {
  const rows = everyPhoneRow(a.phone).map((r) => r.href ?? "");
  const mayOpen = new Set(a.flat.flatMap((s) => s.items.map((i) => i.key)));
  return a.flat
    .flatMap((s) => s.items)
    .map((i) => ({ from: i.href, to: relocate({ href: i.href, role, screens: mayOpen }, merges) }))
    .filter(({ from, to }) => (INSIDE.includes(from) ? !rows.some((r) => pathOf(r) === pathOf(to)) : !rows.includes(to)))
    .map(({ to }) => to);
}

/** Rows this role is refused at: a room by its own rule, any other screen by its key's. */
const refused = (phone: PhoneNav, role: Role) =>
  everyPhoneRow(phone)
    .filter((r) => {
      const room = roomOf(r.href ?? "");
      return !canAccessScreen(role, room ? ROOMS[room].access : r.key);
    })
    .map((r) => r.key);

const keys = (rows: ReadonlyArray<{ key: string }>) => rows.map((r) => r.key);

describe("nothing is lost, nothing is twice, and nobody is sent to a door that refuses them", () => {
  it("for both roles and every shape, with the rooms as they are, with the first ones shown, and with every new one", () => {
    const medal = trackOf(dated("stroke"));
    let read = 0;
    for (const role of RUNS) {
      for (const shape of SHAPES) {
        for (const merges of [NO_MERGES, FIRST_ON, ALL]) {
          const a = arranged(role, shape, medal, merges);
          const which = `${role} ${JSON.stringify(shape)} ${merges.size}`;
          expect(wrong(a.frame, a.phone), which).toEqual([]);
          expect(unreached(a, role, merges), `${which}: a door of today's menu leads nowhere on the phone`).toEqual([]);
          expect(refused(a.phone, role), `${which}: a room this role may not open`).toEqual([]);
          read += everyPhoneRow(a.phone).length;
        }
      }
    }
    expect(read, "CONTROL: rows were read").toBeGreaterThan(1200);
  });

  it("for every family at every stage, as the Organizer and as an assistant", () => {
    for (const family of RUN_FAMILIES) {
      for (const [stage, at] of STAGES) {
        for (const role of RUNS) {
          const a = arranged(role, EVERYTHING, trackOf(at(dated(family))));
          const which = `${family}, ${stage}, ${role}`;
          expect(wrong(a.frame, a.phone), which).toEqual([]);
          expect(unreached(a, role, ALL), which).toEqual([]);
          expect(refused(a.phone, role), which).toEqual([]);
        }
      }
    }
  });

  it("an assistant has no door to what only an Organizer may open, and the Organizer has every one", () => {
    const only = ["/tournaments", "/event", "/organization", "/courses"];
    const paths = (role: Role) => everyPhoneRow(arranged(role, EVERYTHING, trackOf(dated("stroke"))).phone).map((r) => pathOf(r.href ?? ""));
    expect(paths("assistant").filter((p) => only.includes(p))).toEqual([]);
    expect(only.filter((p) => !paths("admin").includes(p)), "CONTROL: these are the Organizer's").toEqual([]);
  });

  it("no row is an empty link, no group is drawn empty, and a round, Publish and Make results final are no rows", () => {
    for (const family of RUN_FAMILIES) {
      const { phone, frame } = arranged("admin", EVERYTHING, trackOf(dated(family)));
      expect(everyPhoneRow(phone).every((r) => r.href !== null)).toBe(true);
      expect(phone.sheet.every((g) => g.rows.length > 0)).toBe(true);
      const acts = everyRow(frame).filter((r) => !r.room).map((r) => r.key);
      expect(acts.length, "CONTROL: the rail has rows that are no room").toBeGreaterThan(0);
      expect(keys(everyPhoneRow(phone)).filter((k) => acts.includes(k))).toEqual([]);
    }
  });

  it("CONTROL: a lost room, a doubled one, a door that leads nowhere and a refused one are each seen", () => {
    const a = arranged("admin", EVERYTHING, trackOf(dated("stroke")));
    const short: PhoneNav = { ...a.phone, sheet: a.phone.sheet.slice(1) };
    expect(wrong(a.frame, short).length).toBeGreaterThan(0);
    expect(wrong(a.frame, { ...a.phone, sheet: [...a.phone.sheet, a.phone.sheet[0]] }).length).toBeGreaterThan(0);
    expect(unreached({ ...a, phone: short }, "admin", ALL).length).toBeGreaterThan(0);
    const without = (rows: PhoneNav["tabs"]) => rows.filter((r) => r.key !== "week");
    const noWeek: PhoneNav = { ...a.phone, tabs: without(a.phone.tabs), sheet: a.phone.sheet.map((g) => ({ ...g, rows: without(g.rows) })) };
    expect(unreached({ ...a, phone: noWeek }, "admin", ALL), "a lost view passes as its board").toEqual(["/leaderboard?view=week"]);
    expect(refused(a.phone, "assistant").length, "the Organizer's phone, held to an assistant's rules").toBeGreaterThan(0);
  });
});

describe("the tabs are for where the event is", () => {
  type Group = LifecycleTrack["count"]["group"];
  /** Worked by hand from the design: what a secretary reaches for in each part of each kind of event. */
  const COMMON: Record<Group, [string, string]> = { setup: ["Entries", "Tee times"], play: ["Score entry", "Leaderboard"], finish: ["Results", "Winners"] };
  const BY_HAND: Partial<Record<Family, Partial<Record<Group, [string, string]>>>> = {
    knockout: { setup: ["Entries", "The draw"], play: ["Score entry", "Bracket"] },
    flightedKnockout: { setup: ["Entries", "The draw"], play: ["Score entry", "Bracket"] },
    teamCup: { setup: ["Entries", "Team cup"], play: ["Score entry", "Team cup"] },
    league: { setup: ["Entries", "Teams"], play: ["This week", "Score entry"] },
  };
  const at = (track: LifecycleTrack, group: Group): LifecycleTrack => ({ ...track, playStopOffered: false, count: { ...track.count, group } });

  it("Home, two rooms by the part the event is in, for every family", () => {
    for (const family of RUN_FAMILIES) {
      const shape = { hasTeamRound: family === "teamCup" || family === "league", hasKnockout: family === "knockout" || family === "flightedKnockout", hasCup: family === "teamCup", hasWeeks: family === "league" };
      for (const group of ["setup", "play", "finish"] as const) {
        const track = at(trackOf(dated(family)), group);
        const { phone } = arranged("admin", shape, track);
        expect(phone.tabs.map((t) => t.label), `${family}, ${group}`).toEqual(["Home", ...(BY_HAND[family]?.[group] ?? COMMON[group])]);
        expect(phone.tabs.every((t) => t.icon), `${family}, ${group}: a tab without its picture`).toBe(true);
      }
    }
  });

  it("a real medal moves through them: set up, published and waiting, its day, played, complete", () => {
    const medal = dated("stroke");
    const tabs = (track: LifecycleTrack) => keys(arranged("admin", {}, track).phone.tabs);
    expect(tabs(trackOf(medal))).toEqual(["dashboard", "registration", "foursomes"]);
    expect(tabs(trackOf(launched(medal)))).toEqual(["dashboard", "entry", "leaderboard"]);
    expect(tabs(trackOf(launched(medal), {}, "2026-11-28"))).toEqual(["dashboard", "entry", "leaderboard"]);
    expect(tabs(trackOf(playedOut(medal)))).toEqual(["dashboard", "reports", "money"]);
    expect(tabs(trackOf(completed(medal)))).toEqual(["dashboard", "reports", "money"]);
  });

  it("a real league in play has its week at the thumb, which opens the board's week", () => {
    const { phone } = arranged("admin", { hasWeeks: true }, trackOf(launched(dated("league")), {}, "2026-11-28"));
    expect(keys(phone.tabs)).toEqual(["dashboard", "week", "entry"]);
    expect(phone.tabs[1].href).toBe("/leaderboard?view=week");
    expect(doorHere(phone.tabs, "/leaderboard", "view=week")).toBe("week");
  });

  it("on a day of play Score entry is a tab, whatever the Now is asking for", () => {
    const track = trackOf(launched(dated("stroke")), { awaitingApproval: 2 }, "2026-11-28");
    expect(track.count.group, "CONTROL: the Now is a set-up job today").toBe("setup");
    expect(track.playStopOffered, "CONTROL: golf is being played").toBe(true);
    expect(tabGroupOf(track)).toBe("play");
    expect(keys(arranged("admin", {}, track).phone.tabs)).toEqual(["dashboard", "entry", "leaderboard"]);
  });

  it("a room this person has not got is passed over for the next, so the tabs are never short", () => {
    const live = trackOf(launched(dated("stroke")), {}, "2026-11-28");
    // An assistant of a club that keeps its standings to itself.
    const blind = arranged("assistant", {}, live, ALL, (k) => k !== "leaderboard");
    expect(keys(blind.phone.tabs)).toEqual(["dashboard", "entry", "foursomes"]);
    for (const role of RUNS) for (const shape of SHAPES) for (const family of RUN_FAMILIES) expect(arranged(role, shape, trackOf(dated(family))).phone.tabs, `${role} ${family}`).toHaveLength(3);
  });

  it("with no event open: the club's first rooms, then More, and nothing is called this event's", () => {
    const flat = navForRole("player", undefined, { orgAdminWithoutEvent: true });
    const phone = phoneNav(shellNav(flat, null, flat, true), null);
    expect(phone.tabs.length).toBeGreaterThan(0);
    expect(phone.tabs.length).toBeLessThanOrEqual(3);
    expect(keys(phone.sheet)).not.toContain("event");
    expect(keys(everyPhoneRow(phone)).sort()).toEqual(flat.flatMap((s) => keys(s.items)).sort());
  });

  it("the open event deleted elsewhere: not one room of it is a tab or behind More, only the club's", () => {
    const { frame } = arranged("admin", EVERYTHING, trackOf(dated("stroke")));
    const gone = phoneNav(clubOnly(frame), null);
    expect(keys(gone.tabs)).toEqual(["tournaments", "roster", "courses"]);
    const clubs = keys([...frame.club.rows, ...(frame.help ? [frame.help] : []), ...frame.menu]);
    expect(keys(everyPhoneRow(gone)).filter((k) => !clubs.includes(k)), "a room of a deleted event").toEqual([]);
    expect(keys(gone.sheet)).not.toContain("event");
    expect(keys(everyPhoneRow(phoneNav(frame, null))), "CONTROL: the frame still holds the event's rooms").toContain("registration");
  });
});

describe("which door is this screen, and what is one level up", () => {
  const door = (key: string, href: string | null, label = key) => ({ key, href, label });
  const board = [door("leaderboard", "/leaderboard"), door("bracket", "/leaderboard?view=bracket"), door("access", "/organization#access"), door("organization", "/organization")];
  it("two doors on one address are told apart by their query, and a part of a screen is not the screen", () => {
    expect(doorHere(board, "/leaderboard", "stepper=1")).toBe("leaderboard");
    expect(doorHere(board, "/leaderboard", "stepper=1&view=bracket")).toBe("bracket");
    expect(doorHere([board[1]], "/leaderboard", "")).toBe("bracket");
    expect(doorHere(board, "/organization", "")).toBe("organization");
    expect(doorHere([board[2]], "/organization", ""), "the only door there").toBe("access");
    expect(doorHere(board, "/stages", "")).toBeNull();
    expect(doorHere([door("shut", null)], "/shut", "")).toBeNull();
  });
  it("a room's is Home, Home's and a club screen's is Events, Events has none, and a page under a room goes to the room", () => {
    const doors = [door("dashboard", "/dashboard", "Home"), door("tournaments", "/tournaments", "Events"), door("courses", "/courses", "Courses"), door("registration", "/registration", "Entries")];
    const club = ["/tournaments", "/courses"];
    expect(upFrom("/registration", doors, club)).toEqual({ label: "Home", href: "/dashboard" });
    expect(upFrom("/dashboard", doors, club)).toEqual({ label: "Events", href: "/tournaments" });
    expect(upFrom("/courses", doors, club)).toEqual({ label: "Events", href: "/tournaments" });
    expect(upFrom("/courses/zz-x", doors, club)).toEqual({ label: "Courses", href: "/courses" });
    expect(upFrom("/tournaments", doors, club)).toBeNull();
    // An assistant has no list of events: from Home there is nowhere up, and from a club screen it is Home.
    const theirs = doors.filter((d) => d.key !== "tournaments" && d.key !== "courses");
    expect(upFrom("/dashboard", theirs, ["/roster"])).toBeNull();
    expect(upFrom("/roster", theirs, ["/roster"])).toEqual({ label: "Home", href: "/dashboard" });
  });
});
