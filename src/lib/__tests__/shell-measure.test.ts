import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { NAV, allNavItems } from "../nav";
import { readSource } from "./source";
import {
  SHELL_BUDGETS,
  SHELL_ROOMS,
  shellBreaches,
  type ShellBudgets,
  type ShellFigures,
} from "../../../e2e/shell-budgets";

/**
 * N0, THE PURE PARTS OF MEASURING TODAY'S CONSOLE SHELL (navigation plan, 8 Dec 2026; the browser half is
 * `e2e/shell-budget.spec.ts`). Two things that need no browser:
 *
 *   1. how many entries the menu holds (`NAV`: the sidebar and the phone's drawer both draw it);
 *   2. how many console screens draw their own `<h1>` and how many use `PageHeader`.
 *
 * Both are counted from the repository and pinned at today's figure, in BOTH directions (the journeys'
 * ratchet): more fails ("this change added to the shell"), fewer fails too ("lower the figure in the same
 * pull request"), so a later slice's win is written down where it is earned and cannot be quietly undone.
 * These two counts are MEASURED here (this test runs on any machine), not desk-counted; a red names the
 * true figure.
 */

const okFigures = (room: string): ShellFigures => ({
  width: 393, shell: "production", room,
  h1Top: 140, bottomChrome: 80, eventNamePx: 13, h1Count: 1, pageHeader: 0, navLinks: 28, backLinks: 0,
});

/** Every `page.tsx` under the console's route group, as a path relative to the repository. */
function consolePages(dir = join(process.cwd(), "src", "app", "(app)"), prefix = "src/app/(app)"): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...consolePages(full, `${prefix}/${name}`));
    else if (name === "page.tsx") out.push(`${prefix}/${name}`);
  }
  return out.sort();
}

/** Today's measured counts: the entries of the menu, and the screens by how they draw their head. */
export const TODAY = {
  /** `allNavItems().length`: the flat count the phone's drawer and the sidebar both show at most. */
  navEntries: 28,
  /** `NAV.length`. */
  navSections: 8,
};

describe("N0: the menu's size is counted", () => {
  it("NAV holds today's number of entries, in today's number of sections", () => {
    expect(allNavItems().length, "entries in NAV; lower TODAY.navEntries in the PR that removes some").toBe(TODAY.navEntries);
    expect(NAV.length, "sections in NAV").toBe(TODAY.navSections);
  });

  it("CONTROL: the count sees every entry (the sections add up to the flat list)", () => {
    expect(NAV.reduce((n, s) => n + s.items.length, 0)).toBe(allNavItems().length);
    expect(allNavItems().length).toBeGreaterThan(10);
  });

  it("the browser spec's ceiling for the menu is no lower than what NAV can show", () => {
    expect(SHELL_BUDGETS[393].production["/dashboard"].navLinks).toBeGreaterThanOrEqual(TODAY.navEntries);
  });
});

describe("N0: how the console's screens draw their head", () => {
  const pages = consolePages();
  const own = pages.filter((p) => /<h1[\s>]/.test(readSource(p)));
  const header = pages.filter((p) => /<PageHeader[\s>]/.test(readSource(p)));

  it("CONTROL: the sweep finds the console's screens, and PageHeader's own file draws the h1", () => {
    expect(pages.length).toBeGreaterThan(25);
    expect(readSource("src/components/PageHeader.tsx")).toMatch(/<h1[\s>]/);
  });

  it("pins how many page files draw their own h1, and how many use PageHeader (the rest hand the head to a component)", () => {
    // Printed so CI's log carries the measured figure beside the pinned one.
    console.log(`SHELL-HEADS ${JSON.stringify({ pages: pages.length, ownH1InPage: own.length, pageHeader: header.length })}`);
    expect({ ownH1InPage: own.length, pageHeader: header.length }).toEqual({ ownH1InPage: 23, pageHeader: 3 });
  });

  it("the browser spec measures six rooms, every one a real console screen", () => {
    expect(SHELL_ROOMS.length).toBe(6);
    for (const room of SHELL_ROOMS) {
      expect(pages, `${room} is not a console screen`).toContain(`src/app/(app)${room}/page.tsx`);
    }
  });

  it("every room has a budget at every width and shell, and no budget names a room that is not measured", () => {
    for (const w of [393, 1280] as const) {
      for (const s of ["production", "preview"] as const) {
        expect(Object.keys(SHELL_BUDGETS[w][s]).sort(), `${w} ${s}`).toEqual([...SHELL_ROOMS].sort());
      }
    }
  });

  it("each room's own-h1 budget can fail: a room that is not PageHeader's today is pinned at 0, and the count of such rooms is the measured one", () => {
    const own = SHELL_ROOMS.filter((r) => SHELL_BUDGETS[393].production[r].pageHeader === 0);
    // Not "all six" by construction: the pin is per room, so one room adopting PageHeader fails the spec until its budget says 1.
    expect(own.length).toBe(6);
    expect(shellBreaches([{ ...okFigures("/roster"), pageHeader: 1 }], [])[0]).toMatch(/the head is PageHeader's, the budget says its own h1/);
  });
});

describe("N0: the judging of the browser's figures", () => {
  const ok = (over: Partial<ShellFigures> = {}): ShellFigures => ({
    width: 393, shell: "production", room: SHELL_ROOMS[0],
    h1Top: 140, bottomChrome: 80, eventNamePx: 13, h1Count: 1, pageHeader: 0, navLinks: 28, backLinks: 0,
    ...over,
  });

  it("is clean at the ceiling", () => {
    expect(shellBreaches([ok()], [{ shell: "production", room: "/event", closesMenu: false }])).toEqual([]);
  });

  it("fails a room one pixel over its ceiling, and one under it (lower the ceiling in the same PR)", () => {
    expect(shellBreaches([ok({ h1Top: 141 })], [])[0]).toMatch(/h1Top is 141, over its ceiling 140/);
    expect(shellBreaches([ok({ h1Top: 139 })], [])[0]).toMatch(/under its ceiling 140/);
  });

  it("fails more links in the menu, a smaller event name, a second h1, and a back link that was not there", () => {
    expect(shellBreaches([ok({ navLinks: 29 })], []).join()).toMatch(/navLinks is 29/);
    expect(shellBreaches([ok({ eventNamePx: 12 })], []).join()).toMatch(/under its floor/);
    expect(shellBreaches([ok({ h1Count: 2 })], []).join()).toMatch(/2 h1/);
    expect(shellBreaches([ok({ backLinks: 1 })], []).join()).toMatch(/up\/back links, over its ceiling 0/);
  });

  it("fails when Back starts closing the menu, until the ceiling says so", () => {
    expect(shellBreaches([ok()], [{ shell: "preview", room: "/event", closesMenu: true }]).join()).toMatch(/now closes the menu/);
  });

  it("fails a width and shell with no budget", () => {
    expect(shellBreaches([ok({ width: 320 as never })], []).join()).toMatch(/no budget is set/);
  });

  it("judges EVERY room on its own budget: a small room that grows, or shrinks, is caught though the dashboard is the tallest", () => {
    // /roster has its own, lower ceiling (set per room); the dashboard keeps 140.
    const budgets: ShellBudgets = JSON.parse(JSON.stringify(SHELL_BUDGETS));
    budgets[393].production["/roster"].h1Top = 120;
    const atRoster = (h1Top: number) => ({ ...ok({ room: "/roster" }), h1Top });
    expect(shellBreaches([atRoster(120)], [], budgets)).toEqual([]);
    expect(shellBreaches([atRoster(121)], [], budgets)[0]).toMatch(/\/roster at 393 \(production\): h1Top is 121, over its ceiling 120/);
    expect(shellBreaches([atRoster(119)], [], budgets)[0]).toMatch(/\/roster.*under its ceiling 120/);
    // And the shared-ceiling fault is gone: 140 on /roster is now a breach, which one ceiling for six rooms could not say.
    expect(shellBreaches([atRoster(140)], [], budgets)[0]).toMatch(/over its ceiling 120/);
  });

  it("judges a room that adopts PageHeader against its budget, both ways", () => {
    expect(shellBreaches([ok({ pageHeader: 1 })], []).join()).toMatch(/budget says its own h1/);
    const budgets: ShellBudgets = JSON.parse(JSON.stringify(SHELL_BUDGETS));
    budgets[393].production["/dashboard"].pageHeader = 1;
    expect(shellBreaches([ok({ pageHeader: 0 })], [], budgets).join()).toMatch(/budget says PageHeader's/);
    expect(shellBreaches([ok({ pageHeader: 1 })], [], budgets)).toEqual([]);
  });

  it("holds up/back links to a FLOOR as well as a ceiling", () => {
    const budgets: ShellBudgets = JSON.parse(JSON.stringify(SHELL_BUDGETS));
    budgets[393].production["/dashboard"].backMin = 1;
    budgets[393].production["/dashboard"].backMax = 1;
    expect(shellBreaches([ok({ backLinks: 1 })], [], budgets)).toEqual([]);
    expect(shellBreaches([ok({ backLinks: 0 })], [], budgets).join()).toMatch(/under its floor 1\. An up link was lost/);
    expect(shellBreaches([ok({ backLinks: 2 })], [], budgets).join()).toMatch(/over its ceiling 1/);
  });
});
