import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * WHICH BOARD OPENS BY DEFAULT IS `defaultBoardIs`'S TO SAY, AND NO PAGE KEEPS A SECOND COPY OF THE ORDER (B150 D4; one rule, one place).
 *
 * Before: `defaultBoardIs` was read only by the tabs (`board-views.ts`), while `default-board.tsx` decided cup, then draw, then table
 * inline with its own extra condition, so a straight knockout viewed on a picked stroke round drew the table and got no Bracket tab.
 * Now both ask `defaultBoardIs` with facts from `boardFactsOf`; neither names `isStraightKnockout` or `isKnockoutRound` itself.
 */
const PAGES = ["src/app/(app)/leaderboard/default-board.tsx", "src/app/(app)/leaderboard/views/page.tsx"];

describe("the default board is decided once", () => {
  it("the default board asks defaultBoardIs, and builds its facts with boardFactsOf", () => {
    const src = readSource(PAGES[0]);
    expect(src).toMatch(/defaultBoardIs\(boardFactsOf\(/);
    expect(src).toMatch(/opens === "cup"/);
    expect(src).toMatch(/opens === "bracket"/);
  });

  it("the tabs build their facts with boardFactsOf from the board's own round", () => {
    const src = readSource(PAGES[1]);
    expect(src).toMatch(/boardViews\(\s*boardFactsOf\(/);
    expect(src).toMatch(/withBoardRound\(loaded, params\.round\)\.boardStage\?\.type/);
  });

  it.each(PAGES)("%s holds no second reading of 'straight knockout' or 'knockout round'", (file) => {
    expect(readSource(file)).not.toMatch(/isStraightKnockout|isKnockoutRound/);
  });

  it("CONTROL: the one place does name them", () => {
    const src = readSource("src/lib/domain/default-board-is.ts");
    expect(src).toMatch(/isStraightKnockout/);
    expect(src).toMatch(/isKnockoutRound/);
  });
});
