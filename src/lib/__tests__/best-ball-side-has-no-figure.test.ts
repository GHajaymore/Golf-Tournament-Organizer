import { describe, expect, it } from "vitest";
import { GOLF_FORMATS as FORMATS } from "@/lib/formats";
import { hasSideFigure, sideFigureCell } from "@/lib/domain/side-figure";
import { readSource } from "./source";

/**
 * GPL ruling 8(e), 9 Dec 2026: a Best Ball side has no combined handicap, so no screen shows one.
 * Appendix C gives a combined figure only where the side plays ONE ball. Each player's own figure stays.
 */
describe("a side's figure belongs only to a one-ball format", () => {
  it("Best Ball and four-ball give a side no figure; the one-ball formats still do (the control)", () => {
    for (const f of ["Best Ball", "Four-Ball", "Shamble"]) {
      expect(hasSideFigure(f), f).toBe(false);
      expect(sideFigureCell(f, 17), f).toBe("");
    }
    for (const f of ["Foursomes", "Greensomes", "Scramble", "Alternate Shot"]) {
      expect(hasSideFigure(f), f).toBe(true);
      expect(sideFigureCell(f, 17), f).toBe("17");
    }
  });

  it("every format answers by its ball, never by its name", () => {
    for (const f of FORMATS) expect(hasSideFigure(f.name), f.name).toBe(f.ball === "single");
  });

  it("the team standings CSV prints the side's figure only through sideFigureCell", () => {
    const src = readSource("src", "app", "(app)", "reports", "page.tsx");
    expect(src).toContain("sideFigureCell(activeStage.format, t.playingHandicap)");
    expect(src).not.toMatch(/String\(\s*t\.playingHandicap\s*\)/);
  });
});
