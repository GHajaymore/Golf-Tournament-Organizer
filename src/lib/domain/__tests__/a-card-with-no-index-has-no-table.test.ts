import { describe, expect, it } from "vitest";
import { boardWaitsWords, completingWithoutAnIndex, givesNoStrokes } from "../board-without-an-index";
import { cannotKeepWords } from "../card-corrected-words";
import { rowsForBoardKind, type BoardKindView } from "../results-card";
import { scoreReader, scoresNeedACard } from "../round-without-a-course";

/**
 * A COURSE CARD WITH ITS PARS AND NO STROKE INDEX (the Golf Product Lead, 24 Dec 2026, thirteenth sheet, points 2, 3a and 3b).
 *
 * Every sentence is typed here as the sheet has it, so that a word moved in the code is seen. What each door and each board does with
 * them is asked on real rows (`a-format-that-needs-a-card-its-course-lacks.audit.test.ts`).
 */
const PARS = [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 4, 3, 5, 4];
const INDEX = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
const NONE = new Array<number>(18).fill(0);

describe("which card gives no strokes", () => {
  const cases: [string, { pars: number[]; strokeIndex: number[] }, boolean][] = [
    ["pars, and every index 0", { pars: PARS, strokeIndex: NONE }, true],
    ["nine holes of the same", { pars: PARS.slice(0, 9), strokeIndex: NONE.slice(0, 9) }, true],
    ["CONTROL: a whole card", { pars: PARS, strokeIndex: INDEX }, false],
    ["CONTROL: the nine of a whole card, whose indexes are 1 to 18 apart", { pars: PARS.slice(0, 9), strokeIndex: INDEX.slice(0, 9) }, false],
    ["no card at all: other words are said of that", { pars: [], strokeIndex: [] }, false],
  ];
  for (const [what, card, none] of cases) it(what, () => expect(givesNoStrokes(card)).toBe(none));
});

describe("the words in place of the table", () => {
  it("names the round, the course, and what cannot be worked out", () => {
    expect(boardWaitsWords({ round: "Round 1", course: "zz links", points: true, over: false })).toBe(
      "Round 1's points can't be worked out yet: zz links has no stroke index on its card. The scores entered are kept.",
    );
    expect(boardWaitsWords({ round: "Week 3", course: "zz links", points: false, over: false })).toBe(
      "Week 3's net scores can't be worked out yet: zz links has no stroke index on its card. The scores entered are kept.",
    );
    expect(boardWaitsWords({ round: "Round 1", course: "", points: true, over: false })).toContain("the tournament's own course has no stroke index");
  });

  it("the tournament completed: the same without \"yet\"", () => {
    expect(boardWaitsWords({ round: "Round 1", course: "zz links", points: true, over: true })).toBe(
      "Round 1's points can't be worked out: zz links has no stroke index on its card. The scores entered are kept.",
    );
  });

  it("what Make results final asks: a sentence for each round, and nobody told he has no place where a draw decides it", () => {
    const one = { round: "Round 1", course: "zz links", points: true };
    const kept = "The scores entered are kept. To have a result, add the stroke index in the course library on Event details first.";
    expect(completingWithoutAnIndex({ rounds: [], nobodyIsPlaced: false })).toBe("");
    expect(completingWithoutAnIndex({ rounds: [one, { ...one, round: "Round 2", points: false }], nobodyIsPlaced: true })).toBe(
      `Round 1's points can't be worked out: zz links has no stroke index on its card. Round 2's net scores can't be worked out: zz links has no stroke index on its card. Completing now gives nobody a place. ${kept}`,
    );
    expect(completingWithoutAnIndex({ rounds: [one], nobodyIsPlaced: false }), "a knockout after it").toBe(
      `Round 1's points can't be worked out: zz links has no stroke index on its card. ${kept}`,
    );
  });

  it("a shared picture of the board carries the same words and no names", () => {
    const view: BoardKindView = {
      kind: "standard", teamRound: false, teamRows: [], teamBasis: "net", pairTotals: null, holeCount: 18, skins: null, modStableford: null, nassau: null,
      manualFormat: false, straightKnockout: false,
    };
    const waits = boardWaitsWords({ round: "Round 1", course: "zz links", points: true, over: false });
    expect(rowsForBoardKind({ ...view, waits }, false)).toEqual({ rows: [], note: waits });
    expect(rowsForBoardKind({ ...view, waits: "" }, false).note, "CONTROL: a board that waits for nothing").not.toBe(waits);
  });
});

describe("the first card of strokes, refused", () => {
  it("each reader is told what he can do about it", () => {
    expect(scoresNeedACard("Round 1", "zz links", "staff")).toBe(
      "Round 1 can't take scores yet: zz links has no course card with par and stroke index. Add the card in the course library on Event details first.",
    );
    expect(scoresNeedACard("Round 1", "zz links", "assistant")).toBe(
      "Round 1 can't take scores yet: zz links has no course card with par and stroke index. Ask an Organizer to add its card in Event details → Courses first.",
    );
    expect(scoresNeedACard("Round 1", "zz links", "player")).toBe(
      "Scores can't go in yet, because zz links has no course card with par and stroke index for Round 1. Ask the organizer to add it. Write your scores down until then.",
    );
  });

  it("only an assistant and a player are told apart from whoever keeps the library", () => {
    expect(["admin", "assistant", "player", ""].map(scoreReader)).toEqual(["staff", "assistant", "player", "staff"]);
  });
});

describe("Keep, where the round has no old card to keep", () => {
  it("one round, several, and Keep sent anyway", () => {
    const one = "zz day was scored on a card with no stroke index, so it has no old card to keep.";
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day"] })).toBe(`${one} Re-score gives it this card. The scores entered stay as they are.`);
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day"] }, true)).toBe(
      `${one} Nothing was saved. Re-score gives it this card. The scores entered stay as they are.`,
    );
    expect(cannotKeepWords({ away: [], noCard: [], noIndex: ["zz day", "zz cup"] })).toBe(
      "zz day and zz cup were scored on a card with no stroke index, so they have no old card to keep. Re-score gives them this card. The scores entered stay as they are.",
    );
    expect(cannotKeepWords({ away: [], noCard: [] }), "CONTROL: nothing in the way").toBe("");
  });
});
