import { describe, it, expect } from "vitest";
import heldToday from "./firefox-main-world-reads.json";
import { browserTestFiles, countedToday, mainWorldReads } from "./firefox-main-world-reads";

/**
 * NO NEW BROWSER TEST READS A LOCATOR IN THE PAGE'S MAIN WORLD WHILE THE TESTS' FIREFOX CRASHES ON IT (25 Dec 2026).
 *
 * B183 (2 Dec): `allInnerTexts`, `allTextContents`, `evaluateAll`, a locator's `evaluate` and `toHaveJSProperty` can take the page
 * down in Playwright 1.65's Firefox. It was written down, and three new specs did it again on 25 Dec: the full run met Firefox for
 * the first time after the merge and could not go live. A rule that is only written is met by the next person after the merge, so the
 * number each file holds is a ceiling here: a new file has none, and an old one may not add. `e2e/firefox-two-worlds.ts` has the safe
 * reads. The older ones that stand have passed on Firefox.
 *
 * WHAT IT CANNOT SEE: a locator's `evaluate` whose argument is named as none of the names in `firefox-main-world-reads.ts`, and which
 * of the older reads is made of a named element. It goes, with the workarounds, at Playwright 1.66 (the tripwire test says when).
 */
const HELD = heldToday as Record<string, number>;

describe("a browser test reads the page the way its Firefox can stand", () => {
  it("no file holds more main-world reads than it did", () => {
    const now = countedToday();
    const added = Object.entries(now)
      .filter(([file, n]) => n > (HELD[file] ?? 0))
      .map(([file, n]) => `${file}: ${n}, held at ${HELD[file] ?? 0}`);
    expect(
      added,
      "Firefox can crash on these. Read with innerTextsOf or textContentsOf (e2e/firefox-two-worlds.ts), toHaveAttribute, boundingBox, or count and nth",
    ).toEqual([]);
  });

  it("CONTROL: it finds the reads it is for, and leaves page.evaluate alone", () => {
    expect(browserTestFiles().length).toBeGreaterThan(300);
    expect(Object.keys(countedToday()).length, "no file reads this way, which is not so").toBeGreaterThan(50);
    expect(mainWorldReads("await a.allInnerTexts()")).toBe(1);
    expect(mainWorldReads("await a.locator('td').evaluateAll((os) => os)")).toBe(1);
    expect(mainWorldReads("await box(0).evaluate((el) => el.id)")).toBe(1);
    expect(mainWorldReads("await box.evaluate((el: HTMLElement) => el.id)")).toBe(1);
    expect(mainWorldReads("await box.evaluate((el, label) => el.id === label, 'x')")).toBe(1);
    expect(mainWorldReads("await box.evaluate((el: HTMLElement, label: string) => el.id === label, 'x')")).toBe(1);
    expect(mainWorldReads("await page.evaluate(() => document.title)")).toBe(0);
    expect(mainWorldReads("await page.evaluate((id) => id, w.id)")).toBe(0);
  });

  it("every file it holds a figure for is still there", () => {
    const there = new Set(browserTestFiles());
    expect(Object.keys(HELD).filter((file) => !there.has(file)), "take these out of firefox-main-world-reads.json").toEqual([]);
  });
});
