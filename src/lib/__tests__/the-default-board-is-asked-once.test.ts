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
    expect(src).toMatch(/const onShow = withBoardRound\(loaded, params\.round\);/);
    expect(src).toMatch(/viewedStageType: onShow\.boardStage\?\.type,\s*roundPicked: onShow\.roundPicked === true/);
  });

  // The rule's inputs, however spelled: the helpers, the type list, a type's name as a literal, or a re-derived "first round is a knockout".
  const INLINE_COPY = /isStraightKnockout|isKnockoutRound|hasKnockoutStage|KNOCKOUT_STAGE_TYPES|WEEKLY_ROUND_TYPES|["'`](Bracket Stage|Team Session)["'`]|TEAM_SESSION\b/;
  // The three board files and the menu (layout), which asks the menu's questions through `navFlagsOf` from the one home.
  const ASKERS = [...PAGES, "src/app/(app)/layout.tsx"];

  it.each(ASKERS)("%s holds no second reading of the rule (no helper, type list or type name of its own)", (file) => {
    const src = readSource(file);
    // `default-board.tsx` asks `TEAM_SESSION` only to know whether to LOAD the cup; it is not the rule, so that one import is allowed.
    const stripped = file.endsWith("default-board.tsx") ? src.replace(/TEAM_SESSION/g, "") : src;
    expect(stripped).not.toMatch(INLINE_COPY);
  });

  it("the menu asks navFlagsOf from default-board-is.ts, the one home", () => {
    expect(readSource("src/app/(app)/layout.tsx")).toMatch(/import \{ navFlagsOf \} from "@\/lib\/domain\/default-board-is"/);
  });

  it("CONTROL: the pattern refuses each spelling of an inline copy", () => {
    for (const copy of [
      "isStraightKnockout(stages)",
      "KNOCKOUT_STAGE_TYPES.includes(t)",
      'stages.some((s) => s.type === "Bracket Stage")',
      "stages.some((s) => s.type === 'Team Session')",
      "hasKnockoutStage(stages)",
    ]) {
      expect(copy, copy).toMatch(INLINE_COPY);
    }
  });

  it("CONTROL: the one place does name them", () => {
    const src = readSource("src/lib/domain/default-board-is.ts");
    expect(src).toMatch(/isStraightKnockout/);
    expect(src).toMatch(/isKnockoutRound/);
  });
});
