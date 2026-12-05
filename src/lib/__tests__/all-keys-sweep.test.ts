import { describe, it, expect } from "vitest";
import {
  SCREEN_KEYS,
  CONSOLE_SCREENS,
  MOVES,
  ROOMS,
  doorKey,
  sampleLink,
  type Move,
  type ScreenKey,
  type ScreenState,
} from "../domain/console-merges";
import { movedDoor } from "../domain/moved-door";
import { canAccessScreen, ROLES } from "../roles";
import {
  allKeysMode,
  shownIn,
  roomsFor,
  doorsFor,
  doorFindings,
  landingRefusal,
  pathOf,
  withBust,
  type Landing,
} from "../../../e2e/all-keys";

/**
 * R15, THE ALL-KEYS SWEEP, HELD WITHOUT A BROWSER (`e2e/all-keys.ts`, walked by `e2e/all-keys-sweep.spec.ts`).
 *
 * The spec decides what to open and judges what it lands on with the pure functions held here. Each is handed the real
 * switch and moves, and then a FAKE that must be caught: a key left building, a door deliberately broken, a landing that
 * was refused. A judge that called any of those fine would let the browser walk report a clean console that is not.
 */

const all = (state: ScreenState) => Object.fromEntries(SCREEN_KEYS.map((k) => [k, state])) as Record<ScreenKey, ScreenState>;
const IDS = { roundId: "zz-round-1", courseId: "zz-course-1" };

describe("which address shows all fifteen keys", () => {
  it("is &build=1 while any key is building, and ?stepper=1 alone once every key is at preview", () => {
    expect(allKeysMode(all("building"))).toEqual({ mode: "build", building: [...SCREEN_KEYS] });
    expect(allKeysMode(all("preview"))).toEqual({ mode: "preview", building: [] });
    expect(allKeysMode({ ...all("preview"), home: "building" })).toEqual({ mode: "build", building: ["home"] });
  });

  it("the mode chosen for the switch as it stands shows every key, so the spec's first assertion holds on this head", () => {
    expect([...shownIn(allKeysMode().mode)].sort()).toEqual([...SCREEN_KEYS].sort());
    expect(shownIn("preview", all("preview")).size).toBe(SCREEN_KEYS.length);
    expect(shownIn("build", all("building")).size).toBe(SCREEN_KEYS.length);
  });

  it("CONTROL: ?stepper=1 alone with keys still building shows fewer, so a walk on it cannot pass as R15", () => {
    expect(shownIn("preview", all("building")).size).toBe(0);
    expect(shownIn("preview", { ...all("preview"), money: "building" }).has("money")).toBe(false);
    // The current head, at the address that ships: every key it does not show is one the mode switches to &build=1 for.
    const { building } = allKeysMode(CONSOLE_SCREENS);
    for (const k of building) expect(shownIn("preview").has(k), k).toBe(false);
  });
});

describe("the rooms each person opens", () => {
  it("are exactly the rooms the role may open, by the access table", () => {
    for (const role of ROLES) {
      const keys = roomsFor(role).map((r) => r.key);
      expect(keys).toEqual(SCREEN_KEYS.filter((k) => canAccessScreen(role, ROOMS[k].access)));
    }
    expect(roomsFor("admin")).toHaveLength(SCREEN_KEYS.length);
    // Worked from the design (phase 1 §2; SCREEN_ACCESS's comments): staff-only rooms are not a player's or an assistant's.
    const assistant = roomsFor("assistant").map((r) => r.key);
    for (const k of ["clubSettings", "events", "event", "courses"] as const) expect(assistant).not.toContain(k);
    for (const k of ["scoreEntry", "teeTimes", "money", "members"] as const) expect(assistant).toContain(k);
    const player = roomsFor("player").map((r) => r.key);
    for (const k of ["leaderboard", "scoreEntry", "messages"] as const) expect(player).toContain(k);
    for (const k of ["money", "prizes", "clubSettings", "members", "results"] as const) expect(player).not.toContain(k);
  });
});

describe("every moved door, with every key shown", () => {
  for (const role of ROLES) {
    it(`moves, keeps the preview, and leads a ${role} only where a ${role} may go`, () => {
      const { mode } = allKeysMode();
      const shown = shownIn(mode);
      const doors = doorsFor(role, IDS, shown, mode);
      expect(doors.length, `the doors MOVES names for a ${role}`).toBe(MOVES.filter((m) => m.roles.includes(role)).length);
      expect(doorFindings(doors)).toEqual([]);
      for (const d of doors) {
        expect(d.landsIn, d.door).toBe(d.room);
        expect(new URLSearchParams(d.href.split("#")[0].split("?")[1] ?? "").get("stepper"), `${d.door} left the preview`).toBe("1");
        // The same address the app's own card door gives (`movedDoor`): one rule, not a second copy.
        const sample = sampleLink(d.door, role);
        const link = { ...sample, href: sample.href.replace("=zz-1", `=${IDS.courseId}`), roundId: IDS.roundId };
        expect(d.href, d.door).toBe(movedDoor(link, shown, mode).href);
      }
    });
  }

  it("carries the fixture's real round and course into the new address", () => {
    const { mode } = allKeysMode();
    const admin = doorsFor("admin", IDS, shownIn(mode), mode);
    expect(admin.find((d) => d.door === "/stages@close")?.href).toContain("round=zz-round-1");
    expect(admin.find((d) => d.door === "/event?course")?.href).toContain("course=zz-course-1");
    expect(pathOf(admin.find((d) => d.door === "/access")?.href ?? "")).toBe("/organization");
  });

  it("CONTROL: a door deliberately broken is named, never passed", () => {
    const { mode } = allKeysMode();
    const shown = shownIn(mode);
    // Into a room the assistant may not open: the switch refuses to take it, so the door does not move, and that is said.
    const intoClubSettings: Move = {
      from: "/announcements",
      roles: ["assistant"],
      homes: { "post-an-announcement": "messages" },
      room: "messages",
      to: () => "/organization#access",
    };
    const said = doorFindings(doorsFor("assistant", IDS, shown, mode, [intoClubSettings]));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("/announcements (assistant): did not move");
    // A door whose screens are not all shown: not moved, said.
    const fewer = new Set<ScreenKey>([...shown].filter((k) => k !== "messages"));
    expect(doorFindings(doorsFor("admin", IDS, fewer, mode)).join("\n")).toContain("/announcements (admin): did not move");
    // A door that moved into a room its person may not open, as the judge would meet it.
    const broken = { door: "/zz", role: "player" as const, from: "/zz", href: "/money?stepper=1", moved: true, room: "money" as const, landsIn: "money" as const, mayOpen: false };
    expect(doorFindings([broken])).toEqual(["/zz (player): leads to /money?stepper=1, in money, which a player may not open"]);
  });
});

describe("a landing is the screen asked for, or a finding", () => {
  const asked = "/foursomes?round=r1&stepper=1&build=1";
  const fine: Landing = { status: 200, asked, landedPath: "/foursomes", landedSearch: "?round=r1&stepper=1&build=1&bust=1", heading: true, errorPage: false, deniedSaid: false };

  it("passes the screen asked for", () => {
    expect(landingRefusal(fine)).toBeNull();
    expect(landingRefusal({ ...fine, asked: "/organization?stepper=1#access", landedPath: "/organization", landedSearch: "?stepper=1" })).toBeNull();
  });

  it("CONTROL: names a refused visit, a redirect, a failure, an error page and a screen with no heading", () => {
    // The role's landing with ?denied= (deniedLanding): a 200 on another address.
    expect(landingRefusal({ ...fine, landedPath: "/dashboard", landedSearch: "?denied=organization" })).toBe("was sent to /dashboard?denied=organization");
    expect(landingRefusal({ ...fine, landedPath: "/me", landedSearch: "?denied=prizes" })).toBe("was sent to /me?denied=prizes");
    // Refused onto the very screen asked for (the landing screen itself): the query still says so.
    expect(landingRefusal({ ...fine, asked: "/dashboard?stepper=1", landedPath: "/dashboard", landedSearch: "?denied=tournaments" })).toBe("was refused: /dashboard?denied=tournaments");
    expect(landingRefusal({ ...fine, deniedSaid: true })).toBe("drew the refused-visit notice");
    expect(landingRefusal({ ...fine, status: 500 })).toContain("answered 500");
    expect(landingRefusal({ ...fine, status: 0 })).toContain("answered 0");
    expect(landingRefusal({ ...fine, landedPath: "/sign-in", landedSearch: "" })).toBe("was sent to /sign-in");
    expect(landingRefusal({ ...fine, errorPage: true })).toBe("drew the error page");
    expect(landingRefusal({ ...fine, heading: false })).toBe("drew no heading");
  });

  it("reads an address fresh without losing its query or its place", () => {
    expect(withBust("/play", 3)).toBe("/play?bust=3");
    expect(withBust("/organization?stepper=1#access", 4)).toBe("/organization?stepper=1&bust=4#access");
    expect(pathOf("/money?stepper=1&build=1#groups")).toBe("/money");
    for (const m of MOVES) expect(pathOf(withBust(m.to(sampleLink(doorKey(m), m.roles[0])), 1))).toBe(pathOf(m.to(sampleLink(doorKey(m), m.roles[0]))));
  });
});
