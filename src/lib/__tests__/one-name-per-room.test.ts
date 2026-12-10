import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { navForRole, primaryTabs, screenName } from "../nav";
import { NEW_ROOM_NAMES } from "../room-names";
import { readSource } from "./source";
import { everyEntry, lifecycleNav } from "../nav-lifecycle";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILIES, FAMILY_FIXTURES, completed, launched, playedOut } from "../domain/__tests__/tournament-facts-fixtures";
import { mergesShown } from "../domain/console-merges";
import type { Family, TournamentFacts } from "../domain/tournament-status";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import { HOME_WORD } from "../nav-tabs";

/**
 * ONE NAME PER ROOM — the menu's half (navigation slice S6a, 8 Dec 2026).
 *
 * A room has one name wherever it is drawn. The stepper's track and the menu both draw the set-up rooms, and for a while each said
 * its own: the menu "Event details" and "Tee times & draw", the track "Tournament details" and "Tee sheet". Since the stepper's switch
 * was deleted (10 Dec 2026) the name is `NAV`'s (`room-names.ts` holds only a room `NAV` does not have yet), and this holds it,
 * worked from the TRACK a person sees and the MENU beside it, for every family at every stage, with and without the redesign's
 * rooms shown:
 *
 *   a room in both    a menu entry that opens a room the track has a stop for carries that stop's name, exactly
 *   one door          Players and Entries are ONE door: a room has one entry in the menu, whichever way it is reached
 *   the phone         the first tab is "Home", as the menu's first entry is
 *
 * The track's half (S6a-2): `eventNext` names each room ONCE (the stop, its button, its reasons and What's next all read that name),
 * so a stop's button and words never call the room by a retired name ("Open Tournament details" under a stop that reads "Event
 * details").
 *
 * The page's half (A3, the flip): for every single-room door, the menu's label is the stop's label, the page's own heading and the
 * browser tab (`screenMetadata`, which is `screenName`).
 *
 * Pure: facts in, menu and track out. Every name is invented.
 */

const TRACKED = FAMILIES.filter((f) => f !== "casual");
const dated = (family: Family) => ({ ...FAMILY_FIXTURES[family](), startOn: "2026-11-28", endOn: "2026-11-29" });
const STAGES: Array<[string, (f: TournamentFacts) => TournamentFacts]> = [
  ["set up", (f) => f],
  ["launched", launched],
  ["played out", playedOut],
  ["completed", completed],
];
const EVERYTHING = { hasTeamRound: true, hasKnockout: true, hasCup: true, hasWeeks: true, isPlayerToo: true };
const path = (href: string) => href.split(/[?#]/)[0];

function trackOf(f: TournamentFacts): LifecycleTrack {
  const track = trackOfFacts(f, { finish: { offered: true, placing: 1, placingAwarded: 0 } });
  if (!track) throw new Error("a tournament that is not a casual round has a track");
  return track;
}

/** The stops of the track that are ROOMS (not an act, not a round): the rooms whose names the menu must agree with. */
const roomStops = (track: LifecycleTrack) => track.steps.filter((s) => (s.key.startsWith("setup-") && s.key !== "setup-publish") || s.key === "winners");
/** The room a stop is named for: its address, except Winners & money, which lands on Prizes (A2) while its own room is building. */
const roomOfStop = (s: { key: string; href: string }) => (s.key === "winners" ? "/money" : path(s.href));

/** What the menu's doors to rooms are called, against what the track calls the same room. Returns the disagreements. */
function disagreements(track: LifecycleTrack, menu: ReturnType<typeof lifecycleNav>): string[] {
  const named = new Map(roomStops(track).map((s) => [roomOfStop(s), s.label]));
  const out: string[] = [];
  for (const entry of everyEntry(menu)) {
    // A second door to a room reached another way (Winners & money opens the payout on Prizes before its own room is shown) says
    // the name of the JOB it stands for, and is compared at the address its own room has (`/money`).
    if (entry.key === "money" && path(entry.href) !== "/money") continue;
    // A place ON a room (Courses, on Event details) is a door to that place, not to the room.
    if (entry.href.includes("#")) continue;
    const track = named.get(path(entry.href));
    if (track !== undefined && track !== entry.label) out.push(`${entry.href}: menu "${entry.label}", track "${track}"`);
  }
  return out;
}

describe("a room's name in the menu is its name on the track", () => {
  const building = mergesShown("?stepper=1&build=1", { owner: false }, "preview");
  const SHOWN: Array<[string, ReturnType<typeof mergesShown> | undefined]> = [
    ["the step 2 menu", undefined],
    ["the redesign's rooms shown", building],
  ];

  it("for every family at every stage, as an organizer, whichever rooms are shown", () => {
    let compared = 0;
    for (const [shown, merges] of SHOWN) {
      for (const family of TRACKED) {
        for (const [stage, at] of STAGES) {
          const track = trackOf(at(dated(family)));
          const flat = navForRole("admin", undefined, EVERYTHING);
          const menu = merges ? lifecycleNav(flat, track, { merges, role: "admin" }) : lifecycleNav(flat, track);
          expect(disagreements(track, menu), `${family}, ${stage}, ${shown}`).toEqual([]);
          compared += everyEntry(menu).filter((e) => roomStops(track).some((s) => path(s.href) === path(e.href))).length;
        }
      }
    }
    // A sweep over nothing passes everything above it: the menu and the track share rooms in every cell.
    expect(compared).toBeGreaterThan(TRACKED.length * STAGES.length * SHOWN.length * 3);
  });

  it("names the rooms the redesign names, so the table above cannot go quiet", () => {
    const track = trackOf(dated("stroke"));
    const menu = lifecycleNav(navForRole("admin", undefined, EVERYTHING), track);
    const labels = (href: string) => everyEntry(menu).filter((e) => path(e.href) === href && !e.href.includes("#")).map((e) => e.label);
    expect(labels("/event")).toEqual(["Event details"]);
    expect(labels("/foursomes")).toEqual(["Tee times & draw"]);
    expect(labels("/registration")).toEqual(["Entries"]);
    expect(roomStops(track).map((s) => [path(s.href), s.label])).toEqual(
      expect.arrayContaining([["/event", "Event details"], ["/registration", "Entries"], ["/foursomes", "Tee times & draw"]]),
    );
  });

  it("Players and Entries are one door: /registration has one entry, named Entries, with Teams & pairs and Flights beneath it", () => {
    const menu = lifecycleNav(navForRole("admin", undefined, EVERYTHING), trackOf(dated("stroke")));
    const doors = everyEntry(menu).filter((e) => path(e.href) === "/registration");
    expect(doors.map((d) => d.label)).toEqual(["Entries"]);
    expect(everyEntry(menu).some((e) => e.label === "Players")).toBe(false);
    expect(doors[0].children?.map((c) => c.label)).toEqual(["Teams & pairs", "Flights"]);
  });

  it("the menu's set-up rooms are in the track's order", () => {
    const track = trackOf(dated("stroke"));
    const menu = lifecycleNav(navForRole("admin", undefined, EVERYTHING), track);
    const order = roomStops(track).map(roomOfStop);
    const drawn = menu.flatMap((s) => s.items.flatMap((i) => [i, ...(i.children ?? [])])).map((e) => path(e.href));
    const seen = order.filter((h) => drawn.includes(h));
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.map((h) => drawn.indexOf(h))).toEqual([...seen.map((h) => drawn.indexOf(h))].sort((a, b) => a - b));
  });
});

describe("the phone's first tab says what the menu's first entry says", () => {
  const flat = navForRole("admin", undefined, EVERYTHING);

  it("is Home, as the menu's first entry is, with no preview asked for (A5)", () => {
    expect(primaryTabs(flat)[0].label).toBe(HOME_WORD);
    const menu = lifecycleNav(flat, trackOf(dated("stroke")));
    expect(menu[0].items[0].label).toBe(HOME_WORD);
    expect(menu[0].items[0].href).toBe(primaryTabs(flat)[0].href);
  });
});

/** The names S6a retired. None may come back on the track, its button, its reasons, a page's heading or its tab. */
const RETIRED = ["Tournament details", "Prizes & payouts", "Tee sheet", "Reports & export", "Season standings", "Dashboard", "Tournaments"];

describe("the track's half: a room is named once, in the stop and in the button that opens it", () => {
  const undated = (family: Family) => ({ ...FAMILY_FIXTURES[family](), startOn: "", endOn: "" });

  it("every room stop wears the room's one name, and no button or reason in the track uses a retired one", () => {
    let looked = 0;
    for (const family of TRACKED) {
      const cells: Array<[string, TournamentFacts]> = [...STAGES.map(([s, at]) => [s, at(dated(family))] as [string, TournamentFacts]), ["undated", undated(family)]];
      for (const [stage, f] of cells) {
        const track = trackOf(f);
        for (const stop of roomStops(track)) {
          expect(stop.label, `${family}, ${stage}, ${stop.href}`).toBe(NEW_ROOM_NAMES[roomOfStop(stop)] ?? screenName(stop.href));
          looked++;
        }
        const said = [track.job.action ?? "", track.job.text, ...track.steps.map((s) => s.label), ...track.steps.map((s) => s.reason)].join(" | ");
        for (const old of RETIRED) expect(said.includes(old), `${family}, ${stage}: the track says "${old}"`).toBe(false);
      }
    }
    expect(looked).toBeGreaterThan(TRACKED.length * STAGES.length * 3);
  });

  it("CONTROL: the retired names are not the names the rooms have now, so the check above can fail", () => {
    for (const href of ["/event", "/prizes", "/foursomes", "/reports", "/series", "/dashboard", "/tournaments"]) expect(RETIRED).not.toContain(screenName(href));
    expect(RETIRED.some((old) => "Open Tournament details".includes(old))).toBe(true);
  });

  it("the button that opens a room says Open <the room's name>, wherever the Now is a set-up room", () => {
    let pressed = 0;
    for (const family of TRACKED) {
      for (const f of [undated(family), dated(family), { ...dated(family), confirmed: 0 }, { ...dated(family), confirmed: 0, startOn: "" }]) {
        const track = trackOf(f);
        const now = track.now === null ? undefined : track.steps[track.now];
        if (!now || track.job.key !== "setup") continue;
        expect(track.job.action, `${family}: ${now.href}`).toBe(`Open ${screenName(now.href)}`);
        pressed++;
      }
    }
    // Worked at the desk: the Now is a set-up room in at least one cell, or this proves nothing.
    expect(pressed).toBeGreaterThan(0);
  });
});

/**
 * THE PAGE'S HALF (A3): menu label = stop label = page title = browser tab, for every single-room door of the menu every event
 * draws. The tab is `screenMetadata(href)`, which is `screenName(href)` (`screen-titles.test.ts` holds every page to it); the
 * heading is the page's own `<h1 className="page-title">`, read from its source.
 *
 * Not single-room doors, and so not held here: a door with screens grouped beneath it that is named for the group (Entries, Guide &
 * rules), a place on a room (Courses, `/event#courses`), and a second door to a room reached another way (Winners & money, which
 * opens the payout on Prizes & side games). The event home's heading is the event's own name and phase ("Spring Medal · Live"):
 * its door, its tab and the phone's first tab say Home. Rules reference keeps its heading, "The rules this competition runs
 * under", which names the competition's rules rather than the door (`screen-metadata.ts`).
 */
describe("the page's half: a single-room door is named once, in the menu, on the track, on the page and in the tab", () => {
  const flat = navForRole("admin", undefined, EVERYTHING);
  const track = trackOf(dated("stroke"));
  const menu = lifecycleNav(flat, track);
  const GROUP_DOORS = new Set(["registration", "guide-steps"]);
  const OWN_HEADING = new Set(["dashboard", "rules"]);
  const decode = (s: string) => s.split("&amp;").join("&").split("&rsquo;").join("’").trim();
  const headings = (href: string): string[] | null => {
    const file = `src/app/(app)${path(href)}/page.tsx`;
    if (!existsSync(file)) return null;
    const src = readSource(file);
    const found: string[] = [];
    for (const piece of src.split('<h1 className="page-title">').slice(1)) {
      const text = piece.split("</h1>")[0];
      if (!text.includes("{")) found.push(decode(text));
    }
    return found;
  };
  const doors = everyEntry(menu).filter((e) => !e.href.includes("#") && e.key !== "money" && !GROUP_DOORS.has(e.key));

  it("every such door's tab is its menu label, and so is its stop's label where the track has one", () => {
    expect(doors.length).toBeGreaterThan(15);
    for (const e of doors) {
      expect(screenName(e.href), `${e.href}: tab`).toBe(e.label);
      const stop = roomStops(track).find((s) => roomOfStop(s) === path(e.href));
      if (stop) expect(stop.label, `${e.href}: stop`).toBe(e.label);
    }
  });

  it("every such door's page heading is its menu label", () => {
    let read = 0;
    for (const e of doors) {
      if (OWN_HEADING.has(e.key)) continue;
      const said = headings(e.href);
      if (!said || said.length === 0) continue;
      expect(said, `${e.href}: the page's heading`).toContain(e.label);
      for (const old of RETIRED) expect(said, `${e.href}: a retired name on the page`).not.toContain(old);
      read++;
    }
    // The renamed rooms are among those read, or this proves nothing about S6a's names.
    for (const href of ["/event", "/prizes", "/foursomes", "/reports", "/tournaments", "/series"]) expect(headings(href), href).toContain(screenName(href));
    expect(read).toBeGreaterThanOrEqual(12);
  });

  it("CONTROL: a heading that kept a retired name is caught", () => {
    const planted = '<h1 className="page-title">Tournament details</h1>'.split('<h1 className="page-title">')[1].split("</h1>")[0];
    expect(planted).not.toBe(screenName("/event"));
    expect(RETIRED).toContain(planted);
  });
});
