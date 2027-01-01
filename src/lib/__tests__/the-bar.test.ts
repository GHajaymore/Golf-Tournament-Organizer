import { readFileSync } from "node:fs";
import { devices } from "@playwright/test";
import { describe, expect, it } from "vitest";
import {
  FIRST_RESPONSE_MS,
  FIRST_RESPONSE_OWED,
  OFFLINE_OWED,
  F1_PRESSES,
  FIRST_SCREEN_OWED,
  BAR_SCREENS,
  E4_SCREENS,
  E4_VIEWPORT,
  type NotYet,
  firstScreenLimit,
  firstScreenWalkVerdict,
  screensJudgedFor,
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

/**
 * THE LIST ONLY SHRINKS. What each slice still owes, as measured by reading main on 11 Dec 2026 (NOT a CI figure: the
 * first CI run's `[bar]` lines re-measure it). A slice that meets a line deletes the line AND lowers its number here, in
 * its own PR; a number can never be raised to make room for a new line (a new miss is another slice's finding, or the
 * bar's change, which is the UI/UX Lead's).
 */
export const OWED_BY_SLICE: Readonly<Record<string, number>> = { C1: 4, C2: 3, C3: 2, C4: 5, "NAV-2": 4, S5: 2 };

export function owedBySlice(lines: readonly NotYet[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const n of lines) out[n.slice] = (out[n.slice] ?? 0) + 1;
  return out;
}

/** Slices whose owed count is above their ceiling (or that are not on the ceilings at all). */
export function growth(now: Record<string, number>, ceilings: Readonly<Record<string, number>>): string[] {
  return Object.entries(now).filter(([slice, n]) => n > (ceilings[slice] ?? 0)).map(([slice, n]) => `${slice}: ${n} lines, ceiling ${ceilings[slice] ?? 0}`);
}

describe("the list only shrinks", () => {
  it("no slice owes more than its ceiling, and no slice is new", () => {
    expect(growth(owedBySlice(NOT_YET), OWED_BY_SLICE)).toEqual([]);
  });
  it("CONTROL: a line added for a slice over its ceiling, or for a slice with none, is found", () => {
    const extra: NotYet = { check: "layout-shift", screen: "/x", slice: "C1", why: "a new miss that nobody owns yet" };
    expect(growth(owedBySlice([...NOT_YET, extra]), OWED_BY_SLICE)).toEqual([`C1: 5 lines, ceiling 4`]);
    expect(growth(owedBySlice([{ ...extra, slice: "GP-5" }]), OWED_BY_SLICE)).toEqual([`GP-5: 1 lines, ceiling 0`]);
  });
  it("the ceilings are tight: a ceiling above what is owed is a ceiling a line could be added under", () => {
    expect(owedBySlice(NOT_YET)).toEqual(OWED_BY_SLICE);
  });
});

/** The kinds of NOT_YET line that the spec never asks about: a line of one of these guards nothing. */
export function kindsNobodyReads(specSource: string, kinds: readonly string[]): string[] {
  return kinds.filter((k) => !specSource.includes(`notYet("${k}"`));
}

/** The NOT_YET lines nobody reads: the spec asks about their kind only on `screensJudgedFor(kind)`, and theirs is not one. */
export function linesNobodyReads(lines: readonly NotYet[], judgedFor: (check: NotYet["check"]) => readonly string[]): string[] {
  return lines.filter((n) => !judgedFor(n.check).includes(n.screen)).map((n) => `${n.check} ${n.screen} (${n.slice})`);
}

describe("a NOT_YET line is read by a spec", () => {
  // primaries, first-screen and layout-shift are read by the-bar.spec.ts; first-response by the-bar-first-response.spec.ts.
  const spec = `${readSource("e2e/the-bar.spec.ts")}\n${readSource("e2e/the-bar-first-response.spec.ts")}`;
  it("every kind of line on the list is asked about by the-bar.spec.ts, so deleting a line starts an assertion", () => {
    const kinds = [...new Set(NOT_YET.map((n) => n.check))];
    expect(kinds.length, "CONTROL: the list names no kind").toBeGreaterThan(0);
    expect(kindsNobodyReads(spec, kinds), "a line whose kind no spec reads guards nothing: wire it or remove it").toEqual([]);
  });
  it("CONTROL: a kind the spec does not read is found", () => {
    expect(kindsNobodyReads(spec, ["primaries", "no-such-kind"])).toEqual(["no-such-kind"]);
  });
  it("EVERY LINE is read: its screen is one the spec judges for its kind (E4 only where the bar gives a limit)", () => {
    expect(linesNobodyReads(NOT_YET, screensJudgedFor), "a line no spec reads guards nothing: wire it, or move it to an owed register").toEqual([]);
  });
  it("CONTROL: a line on a screen its kind is not judged on is found", () => {
    const unread: NotYet = { check: "first-screen", screen: "/entry", slice: "S5b", why: "E4 on score entry, measured by the hole box's top" };
    expect(linesNobodyReads([...NOT_YET, unread], screensJudgedFor)).toEqual(["first-screen /entry (S5b)"]);
  });
  it("the spec walks those screens: E3 and F7 over BAR_SCREENS, E4 over E4_SCREENS", () => {
    expect(spec).toContain("for (const path of BAR_SCREENS)");
    expect(spec).toContain("for (const path of E4_SCREENS)");
    expect(screensJudgedFor("primaries")).toEqual(BAR_SCREENS);
    expect(screensJudgedFor("layout-shift")).toEqual(BAR_SCREENS);
    expect(screensJudgedFor("first-screen")).toEqual(E4_SCREENS);
  });
  it("E4 owed another way is a register that asserts nothing, not a NOT_YET line", () => {
    for (const o of FIRST_SCREEN_OWED) {
      expect(SLICES, o.screen).toContain(o.slice);
      expect(notYet("first-screen", o.screen), `${o.screen} is owed elsewhere; a NOT_YET line for it would be read by nobody`).toBeUndefined();
      expect(firstScreenLimit(o.screen), `${o.screen} is owed elsewhere, so it has no limit here`).toBeNull();
    }
    expect(spec, "the spec does not read the owed register").not.toContain("FIRST_SCREEN_OWED");
  });
  it("F1: a press main has is on the list and measured; a press it does not have is owed; never both", () => {
    for (const o of FIRST_RESPONSE_OWED) {
      expect(SLICES, o.press).toContain(o.slice);
      expect(F1_PRESSES.map((p) => p.press), `${o.press} is owed (not on main) and also listed as measured`).not.toContain(o.press);
    }
    for (const p of F1_PRESSES) {
      expect(SLICES, p.press).toContain(p.slice);
      expect(notYet("first-response", p.press)?.slice, `${p.press} has no NOT_YET line`).toBe(p.slice);
    }
    expect(NOT_YET.filter((n) => n.check === "first-response").length).toBe(F1_PRESSES.length);
  });
  it("F3 on the staff card is owed in a register, never a NOT_YET line, and names a slice", () => {
    expect(OFFLINE_OWED.length, "CONTROL: the register is empty").toBeGreaterThan(0);
    for (const o of OFFLINE_OWED) {
      expect(SLICES, o.screen).toContain(o.slice);
      expect(o.why.length).toBeGreaterThan(20);
    }
  });
  it("the F1 spec presses every press on the list, by the name the list gives (control: a name nobody presses is found)", () => {
    const f1 = readSource("e2e/the-bar-first-response.spec.ts");
    for (const p of F1_PRESSES) expect(f1, `no press named "${p.press}" in the F1 spec`).toContain(`"${p.press}"`);
    expect(f1.includes('"A press nobody makes"')).toBe(false);
  });
});

describe("E3 and E4 per screen", () => {
  it("E4 limits are the bar's: home 420, Winners & money 771; the board has none and score entry is S5b's own measure", () => {
    expect(firstScreenLimit("/dashboard")).toBe(420);
    expect(firstScreenLimit("/money")).toBe(771);
    expect(firstScreenLimit("/leaderboard")).toBeNull();
    expect(firstScreenLimit("/entry")).toBeNull();
    expect(FIRST_SCREEN_OWED.find((o) => o.screen === "/entry")?.slice).toBe("S5b");
    expect(notYet("first-screen", "/entry")).toBeUndefined();
    expect(notYet("first-screen", "/leaderboard")).toBeUndefined();
    expect(notYet("first-screen", "/dashboard")?.slice).toBe("C1");
    expect(notYet("first-screen", "/money")?.slice).toBe("C4");
    expect(E4_SCREENS).toEqual(["/dashboard", "/money"]);
  });
  it("E4 is walked at the bar's 393x851, which the spec sets itself: no engine's phone project is that size but Firefox's", () => {
    expect(E4_VIEWPORT).toEqual({ width: 393, height: 851 });
    // The gate's finding (8 Dec): Pixel 5's viewport is 393x727 (851 is its screen) and iPhone 13's is 390x664.
    expect(devices["Pixel 5"].viewport).toEqual({ width: 393, height: 727 });
    expect(devices["iPhone 13"].viewport).toEqual({ width: 390, height: 664 });
    expect(readSource("e2e/the-bar.spec.ts"), "the E4 walk sets the bar's size itself").toContain("test.use({ viewport: E4_VIEWPORT })");
  });
  it("CONTROL on the E4 walk: the wrong size or a screen not judged fails with the reason; the bar's size, all judged, passes", () => {
    expect(firstScreenWalkVerdict(E4_VIEWPORT, E4_SCREENS.length)).toBeNull();
    expect(firstScreenWalkVerdict(devices["Pixel 5"].viewport, E4_SCREENS.length)).toMatch(/ran at 393x727, not the bar's 393x851/);
    expect(firstScreenWalkVerdict(devices["iPhone 13"].viewport, E4_SCREENS.length)).toMatch(/ran at 390x664/);
    expect(firstScreenWalkVerdict(null, 0)).toMatch(/no viewport/);
    expect(firstScreenWalkVerdict(E4_VIEWPORT, 0)).toMatch(/judged 0 of the 2/);
    expect(firstScreenWalkVerdict(E4_VIEWPORT, E4_SCREENS.length - 1)).toMatch(/judged 1 of the 2/);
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
  it("the real list and the sweep that writes it keep the shape this reads, so a change to it cannot make every screen look clean (control)", () => {
    // No accessibility fault is left on the real list since 1 Jan 2027, so its shape is what is held, not a count.
    const real = JSON.parse(readFileSync("e2e/built-screen-checks-known.json", "utf8")) as string[];
    expect(real.filter((line) => !/^\d+ (?:dark|light) \/\S* :: (?:a11y|contrast|type|touch) :: \S/.test(line))).toEqual([]);
    expect(readSource("e2e/console-sweep.spec.ts")).toContain("${prefix}${where} :: ${f.check} :: ${f.sig}");
  });
  it("a fault that is not known is named; a known one is not", () => {
    const f = (rule: string) => ({ rule, impact: "serious", elements: ["main > div"] });
    expect(axeVerdict([f("label")], ["label"], "home")).toBeNull();
    expect(axeVerdict([], [], "home")).toBeNull();
    expect(axeVerdict([f("label"), f("button-name")], ["label"], "home")).toMatch(/1 serious or critical accessibility fault\(s\).*button-name \(serious\) main > div/);
  });
});
