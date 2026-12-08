import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FIRST_RESPONSE_MS,
  FIRST_RESPONSE_OWED,
  BAR_SCREENS,
  firstScreenLimit,
  noPrimaryAllowance,
  axeVerdict,
  knownAxeRules,
  NOT_YET,
  SHIFT_CEILING,
  SLICES,
  firstResponseVerdict,
  firstScreenVerdict,
  layoutShiftScore,
  notYet,
  offlineStatusVerdict,
  primariesVerdict,
  scrollXVerdict,
  shiftVerdict,
  stillMovingVerdict,
} from "../../../e2e/the-bar";
import { readSource } from "./source";

/**
 * THE DELIGHT BAR'S JUDGING (UX-1). The measuring runs in a browser and is proved by `e2e/the-bar-controls.spec.ts`
 * against a planted fault; THIS file holds what can be decided without one: each verdict's edge, from the bar's
 * own figures (100 ms, 0.05, exactly one primary), and the list of what main does not meet yet.
 */

describe("F1: first response", () => {
  it("meets the bar at 100 ms and not at 101", () => {
    expect(firstResponseVerdict(100, "Save")).toBeNull();
    expect(firstResponseVerdict(FIRST_RESPONSE_MS + 1, "Save")).toMatch(/101 ms; the bar is 100 ms/);
  });
  it("nothing seen at all is a failure, never a pass", () => {
    expect(firstResponseVerdict(null, "Save")).toMatch(/changed nothing/);
  });
  it("a slice may state a stricter ceiling", () => {
    expect(firstResponseVerdict(60, "Award", 50)).toMatch(/60 ms/);
  });
});

describe("F7: layout shift", () => {
  it("adds shifts, ignoring those that follow the person's own input", () => {
    expect(layoutShiftScore([{ value: 0.02, hadRecentInput: false }, { value: 0.03, hadRecentInput: false }, { value: 0.9, hadRecentInput: true }])).toBeCloseTo(0.05, 10);
    expect(layoutShiftScore([])).toBe(0);
  });
  it("0.05 passes, anything over fails", () => {
    expect(shiftVerdict(SHIFT_CEILING, "home")).toBeNull();
    expect(shiftVerdict(0.0501, "home")).toMatch(/home shifted 0\.050/);
    expect(shiftVerdict(0.12, "home")).toMatch(/0\.120/);
  });
});

describe("E3 and E4: the primary", () => {
  it("exactly one passes; two or none fail unless the room is waiting or complete", () => {
    expect(primariesVerdict({ count: 1, bottoms: [300] }, "home")).toBeNull();
    expect(primariesVerdict({ count: 2, bottoms: [300, 400] }, "home")).toMatch(/2 filled primary/);
    expect(primariesVerdict({ count: 0, bottoms: [] }, "home")).toMatch(/0 filled primary/);
    expect(primariesVerdict({ count: 0, bottoms: [] }, "home", "waiting-or-complete")).toBeNull();
    expect(primariesVerdict({ count: 2, bottoms: [1, 2] }, "home", "waiting-or-complete")).toMatch(/2 filled/);
  });
  it("the first screen's limit is on the LOWEST primary, and no primary is a failure", () => {
    expect(firstScreenVerdict({ count: 1, bottoms: [420] }, 420, "home")).toBeNull();
    expect(firstScreenVerdict({ count: 2, bottoms: [100, 421] }, 420, "home")).toMatch(/y 421/);
    expect(firstScreenVerdict({ count: 0, bottoms: [] }, 420, "home")).toMatch(/no primary/);
  });
});

describe("O6: sideways", () => {
  it("a clean page passes; a page wider than the screen, or a box past the edge, fails", () => {
    expect(scrollXVerdict({ over: 0, offenders: [] }, "home")).toBeNull();
    expect(scrollXVerdict({ over: 12, offenders: [] }, "home")).toMatch(/by 12px/);
    expect(scrollXVerdict({ over: 0, offenders: ["table.wide"] }, "home")).toMatch(/table\.wide/);
  });
});

describe("D2: reduced motion", () => {
  it("nothing moving passes; one running animation fails and is named", () => {
    expect(stillMovingVerdict([], "home")).toBeNull();
    expect(stillMovingVerdict(["live-pulse on span.live"], "home")).toMatch(/live-pulse on span\.live/);
  });
});

describe("F3: offline is told, never hidden", () => {
  it("the honest words pass", () => {
    expect(offlineStatusVerdict(["No signal. Saved on this phone; it will send when you are back online."], "card")).toBeNull();
    expect(offlineStatusVerdict(["Not saved. Check your signal."], "card")).toBeNull();
    expect(offlineStatusVerdict(["On your phone"], "card")).toBeNull();
  });
  it("Saved or Sent while offline fails, and so does silence", () => {
    expect(offlineStatusVerdict(["Saved"], "card")).toMatch(/said "Saved"/);
    expect(offlineStatusVerdict(["Sent"], "card")).toMatch(/said "Sent"/);
    expect(offlineStatusVerdict(["", "  "], "card")).toMatch(/said nothing/);
    expect(offlineStatusVerdict([], "card")).toMatch(/said nothing/);
  });
});

describe("the list of what main does not meet yet", () => {
  it("every entry names a known slice and says why", () => {
    for (const n of NOT_YET) {
      expect(SLICES, `${n.check} ${n.screen}: "${n.slice}" is not a slice`).toContain(n.slice);
      expect(n.why.length, `${n.check} ${n.screen} has no reason`).toBeGreaterThan(20);
    }
  });
  it("lists a check on a screen once", () => {
    const keys = NOT_YET.map((n) => `${n.check}|${n.screen}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("finds an entry by check and screen, and says nothing for one that is not listed", () => {
    expect(notYet("primaries", "/dashboard")?.slice).toBe("C1");
    expect(notYet("primaries", "/no/such/screen")).toBeUndefined();
  });
});

/** The kinds of NOT_YET line that the spec never asks about: a line of one of these guards nothing. */
export function kindsNobodyReads(specSource: string, kinds: readonly string[]): string[] {
  return kinds.filter((k) => !specSource.includes(`notYet("${k}"`));
}

describe("a NOT_YET line is read by a spec", () => {
  const spec = readSource("e2e/the-bar.spec.ts");
  it("every kind of line on the list is asked about by the-bar.spec.ts, so deleting a line starts an assertion", () => {
    const kinds = [...new Set(NOT_YET.map((n) => n.check))];
    expect(kinds.length, "CONTROL: the list names no kind").toBeGreaterThan(0);
    expect(kindsNobodyReads(spec, kinds), "a line whose kind no spec reads guards nothing: wire it or remove it").toEqual([]);
  });
  it("CONTROL: a kind the spec does not read is found", () => {
    expect(kindsNobodyReads(spec, ["primaries", "no-such-kind"])).toEqual(["no-such-kind"]);
  });
  it("every line sits on a screen the spec walks", () => {
    for (const n of NOT_YET) expect(BAR_SCREENS, `${n.check} ${n.screen}`).toContain(n.screen);
  });
  it("F1 owed presses name a known slice and are not claimed as asserted", () => {
    for (const o of FIRST_RESPONSE_OWED) expect(SLICES, o.press).toContain(o.slice);
    expect(NOT_YET.some((n) => (n.check as string) === "first-response")).toBe(false);
  });
});

describe("E3 and E4 per screen", () => {
  it("E4 limits are the bar's: home 420, Winners & money 771; the board has none and score entry is S5b's own measure", () => {
    expect(firstScreenLimit("/dashboard")).toBe(420);
    expect(firstScreenLimit("/money")).toBe(771);
    expect(firstScreenLimit("/leaderboard")).toBeNull();
    expect(firstScreenLimit("/entry")).toBeNull();
    expect(notYet("first-screen", "/entry")?.slice).toBe("S5b");
    expect(notYet("first-screen", "/leaderboard")).toBeUndefined();
    expect(notYet("first-screen", "/dashboard")?.slice).toBe("C1");
  });
  it("a screen allows no primary only if its slice says so: the default is never", () => {
    for (const screen of BAR_SCREENS) expect(noPrimaryAllowance(screen), screen).toBe("never");
    expect(noPrimaryAllowance("/no/such/screen")).toBe("never");
  });
});

describe("the helper file itself", () => {
  it("imports Playwright for types only, so a unit test can load it", () => {
    const src = readSource("e2e/the-bar.ts");
    expect(src).not.toMatch(/import\s+(?!type\b)[^;]*from\s+["']@playwright\/test["']/);
  });
});

describe("A5: axe under the preview", () => {
  const lines = [
    '320 dark /leaderboard :: a11y :: scrollable-region-focusable .table-scroll   // B187: one TableScroll',
    '320 light /leaderboard#cards :: a11y :: label input.x   // B1',
    '320 dark /organization :: type :: div "ZA"   // B191',
    '320 dark /money :: a11y :: button-name button.y   // B2',
  ];
  it("reads the rule ids the console sweep already lists for a screen, any ground, any section", () => {
    expect(knownAxeRules(lines, "/leaderboard")).toEqual(["label", "scrollable-region-focusable"]);
  });
  it("lists only axe lines (a11y), and only for that path", () => {
    expect(knownAxeRules(lines, "/organization")).toEqual([]);
    expect(knownAxeRules(lines, "/money")).toEqual(["button-name"]);
    expect(knownAxeRules(lines, "/nowhere")).toEqual([]);
  });
  it("reads the real known list, so a change to its format cannot make every screen look clean (control)", () => {
    const real = JSON.parse(readFileSync("e2e/built-screen-checks-known.json", "utf8")) as string[];
    const total = ["/leaderboard", "/organization", "/registration", "/reports", "/roster", "/stages", "/tournaments"].reduce((n, p) => n + knownAxeRules(real, p).length, 0);
    expect(total, "no axe rule read from the real known list").toBeGreaterThan(0);
  });
  it("a fault that is not known is named; a known one is not", () => {
    const f = (rule: string) => ({ rule, impact: "serious", elements: ["main > div"] });
    expect(axeVerdict([f("label")], ["label"], "home")).toBeNull();
    expect(axeVerdict([], [], "home")).toBeNull();
    expect(axeVerdict([f("label"), f("button-name")], ["label"], "home")).toMatch(/1 serious or critical accessibility fault\(s\).*button-name \(serious\) main > div/);
  });
});
