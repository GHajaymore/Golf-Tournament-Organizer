import { describe, it, expect } from "vitest";
import { readVerbatim } from "./source";

/**
 * TRIPWIRE (B183-b): THE FIREFOX WORKAROUNDS WERE WRITTEN FOR PLAYWRIGHT 1.65.x (FIREFOX BUILD 1572).
 *
 * Two faults after Playwright 1.65.1 were fixed by workarounds, not by the browser: the "Page crashed" on a
 * second script world's read of a named element (Mozilla 2090055; fixed in Firefox build 1575, which ships
 * in Playwright 1.66), and landing-legible's scroll loop that never ended on a fractional scrollY. When the
 * installed @playwright/test reaches 1.66 this test goes red so somebody re-tests WITHOUT the workarounds,
 * then removes them or keeps them with evidence. It reads the lockfile, so a `^` range in package.json that
 * resolves higher cannot slip past; a lockfile bump is the moment it fires.
 */

/** Where each workaround lives: the file and a line of text that marks it. */
export const WORKAROUNDS: { file: string; anchor: string; what: string }[] = [
  { file: "e2e/firefox-two-worlds.ts", anchor: "export async function innerTextsOf", what: "innerTextsOf helper (utility-world-only reads)" },
  { file: "e2e/owner-console.spec.ts", anchor: "await innerTextsOf(lines)", what: "innerTextsOf instead of allInnerTexts" },
  { file: "e2e/rounds-timeline.spec.ts", anchor: "innerTextsOf(needs.locator", what: "innerTextsOf instead of allInnerTexts" },
  { file: "e2e/rounds-timeline.spec.ts", anchor: "innerTextsOf(panel.locator", what: "innerTextsOf instead of allInnerTexts" },
  { file: "e2e/phone-frame.spec.ts", anchor: "const targets = sheet(page).locator", what: "count, nth and boundingBox instead of evaluateAll" },
  { file: "e2e/tee-sheet-replace.spec.ts", anchor: 'toHaveAttribute("disabled", "")', what: "toHaveAttribute instead of toHaveJSProperty" },
  { file: "e2e/firefox-two-worlds.ts", anchor: "export async function textContentsOf", what: "textContentsOf helper (utility-world-only reads)" },
  { file: "e2e/copy-asks-its-season.spec.ts", anchor: 'innerTextsOf(asked.locator("label"))', what: "innerTextsOf instead of allInnerTexts" },
  { file: "e2e/prize-lines-by-the-result.spec.ts", anchor: 'textContentsOf(picker.locator("option"))', what: "textContentsOf instead of evaluateAll" },
  { file: "e2e/prize-lines-by-the-result.spec.ts", anchor: 'textContentsOf(rows.nth(i).locator("span"))', what: "textContentsOf instead of evaluateAll" },
  { file: "e2e/prize-lines-by-the-result.spec.ts", anchor: 'textContentsOf(sessions.nth(i).locator("td"))', what: "textContentsOf instead of evaluateAll" },
  { file: "e2e/scoring-group-follow-walks.spec.ts", anchor: 'textContentsOf(picker.locator("option"))', what: "textContentsOf instead of allInnerTexts" },
  { file: "e2e/scoring-group-follow-walks.spec.ts", anchor: 'getAttribute("data-shots")', what: "count, nth and getAttribute instead of evaluateAll" },
  { file: "e2e/landing-legible.spec.ts", anchor: "if (top < want - 1) break;", what: "scroll loop ends at a clamped bottom" },
];

/** The first line (1-based) of `file` holding `anchor`, or null. */
export function lineOf(text: string, anchor: string): number | null {
  const i = text.split(/\r?\n/).findIndex((l) => l.includes(anchor));
  return i < 0 ? null : i + 1;
}

export function lockedPlaywrightVersion(lockText: string): string {
  const lock = JSON.parse(lockText) as { packages: Record<string, { version: string }> };
  return lock.packages["node_modules/@playwright/test"].version;
}

/** True when `version` is 1.66.0 or later (Firefox build 1575 and on). */
export function fixedFirefoxShips(version: string): boolean {
  const [maj, min] = version.split(".").map((n) => parseInt(n, 10));
  return maj > 1 || (maj === 1 && min >= 66);
}

/** The red message: empty when the workarounds are still needed. */
export function tripwireMessage(version: string, sites: string): string {
  if (!fixedFirefoxShips(version)) return "";
  return (
    `@playwright/test is ${version}: Playwright 1.66 ships Firefox build 1575, which fixes the "Page crashed" ` +
    `(Mozilla 2090055) these workarounds dodge. Re-test without them, then remove or keep with evidence ` +
    `(docs/claude/e2e-traps.md, "Firefox 159 Page crashed"). Workarounds:\n${sites}`
  );
}

function sitesList(): string {
  return WORKAROUNDS.map((w) => {
    const line = lineOf(readVerbatim(w.file), w.anchor);
    return `  ${w.file}:${line ?? "?"}  ${w.what}`;
  }).join("\n");
}

describe("the Firefox workarounds are re-tested when Playwright reaches 1.66", () => {
  it("the installed @playwright/test is below 1.66", () => {
    const version = lockedPlaywrightVersion(readVerbatim("package-lock.json"));
    expect(tripwireMessage(version, sitesList()), "tripwire").toBe("");
  });

  it("fires for 1.66.0 and later, and not for 1.65.x (a fixture, not the lockfile)", () => {
    expect(fixedFirefoxShips("1.65.1")).toBe(false);
    expect(fixedFirefoxShips("1.66.0")).toBe(true);
    expect(fixedFirefoxShips("1.70.2")).toBe(true);
    expect(fixedFirefoxShips("2.0.0")).toBe(true);
    const lock = JSON.stringify({ packages: { "node_modules/@playwright/test": { version: "1.66.0" } } });
    const msg = tripwireMessage(lockedPlaywrightVersion(lock), sitesList());
    expect(msg).toContain("Re-test without them, then remove or keep with evidence");
    expect(msg).toMatch(/e2e\/landing-legible\.spec\.ts:\d+/);
  });

  it("every workaround site still exists, so a removal is noticed here too", () => {
    for (const w of WORKAROUNDS) {
      expect(lineOf(readVerbatim(w.file), w.anchor), `${w.file} lost "${w.anchor}": update the tripwire`).not.toBeNull();
    }
  });
});
