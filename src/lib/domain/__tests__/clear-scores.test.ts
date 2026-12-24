import { describe, it, expect } from "vitest";
import { clearedTally, clearedWords, keptWords, cutMadeRefusal, finishedRefusal, paymentsLine, playoffsLine, resultsUnderLine, selectionLines, sideCardsLine, signedOffRefusal, type ClearSide } from "../clear-scores";

/** The words of a clear (N4, GPL ruling 11 Dec 2026): what the confirm says goes, the done line, the refusals. */

const names: Record<string, string> = { p1: "Zz Ann", p2: "Zz Bea", p3: "Zz Cal", p4: "Zz Dot", p5: "Zz Eve", p6: "Zz Fay" };
const nameOf = (id: string) => names[id] ?? "this player";
const side = (id: string, memberIds: string[], oneCard: boolean): ClearSide => ({ id, name: `Zz ${id}`, memberIds, oneCard });

describe("what the confirm says goes beyond the names ticked", () => {
  it("a whole round with side cards counts both kinds; with none it says nothing new", () => {
    expect(sideCardsLine(3, 0, true)).toBe(
      "This clears 3 side cards as well as 0 player cards. Handicaps for this round are released and will be taken again from the first new card.",
    );
    expect(sideCardsLine(1, 1, true)).toMatch(/^This clears 1 side card as well as 1 player card\./);
    // A round of individuals: the players' cards are the round, on the screen the clear is pressed from.
    expect(sideCardsLine(0, 12, false)).toBeNull();
  });

  it("a round in sides with no side card says the players' own cards in it, which its screen does not show", () => {
    const LET_GO = "Handicaps for this round are released and will be taken again from the first new card.";
    expect(sideCardsLine(0, 0, true)).toBeNull();
    expect(sideCardsLine(0, 1, true)).toBe(`This clears 1 player card, which this screen does not show. ${LET_GO}`);
    expect(sideCardsLine(0, 2, true)).toBe(`This clears 2 player cards, which this screen does not show. ${LET_GO}`);
  });

  it("a result entered before the scores now on its match is said, only when there is one", () => {
    expect(resultsUnderLine(0)).toBeNull();
    expect(resultsUnderLine(1)).toBe("This also removes 1 result entered before the scores now on its match.");
    expect(resultsUnderLine(2)).toBe("This also removes 2 results entered before the scores now on their matches.");
  });

  it("a ticked player on a side keeping one card takes the side's card; a partner card side says nothing", () => {
    const sides = [side("S1", ["p1", "p2"], true), side("S2", ["p3", "p4"], true)];
    expect(selectionLines(["p1"], nameOf, sides, [])).toEqual(["Zz S1 keeps one card for the side, so clearing Zz Ann clears the side's card."]);
    expect(selectionLines(["p1", "p2"], nameOf, sides, [])).toEqual(["Zz S1 keeps one card for the side, so clearing Zz Ann and Zz Bea clears the side's card."]);
    expect(selectionLines(["p1"], nameOf, [side("S1", ["p1", "p2"], false)], [])).toEqual([]);
  });

  it("a ticked player in a team match takes the match, both sides, said once", () => {
    const sides = [side("A", ["p1", "p2"], false), side("B", ["p3", "p4"], false), side("C", ["p5", "p6"], false)];
    const matches = [{ a: "A", b: "B" }];
    expect(selectionLines(["p1", "p3"], nameOf, sides, matches)).toEqual(["Zz A v Zz B is one match, so both sides' cards are cleared."]);
    // A one-card side in a match is said as the match, not twice.
    expect(selectionLines(["p1"], nameOf, [side("A", ["p1"], true), side("B", ["p3"], true)], matches)).toEqual(["Zz A v Zz B is one match, so both sides' cards are cleared."]);
    // Nobody ticked on a side in a match: nothing.
    expect(selectionLines(["p5"], nameOf, sides, matches)).toEqual([]);
  });
});

describe("the done line, the record and the refusals", () => {
  it("counts cards, singular and plural", () => {
    expect(clearedWords(1, 0)).toBe("Cleared 1 card.");
    expect(clearedWords(7, 0)).toBe("Cleared 7 cards.");
    expect(clearedWords(0, 0)).toBe("Cleared 0 cards.");
    expect(clearedTally({ playerCards: 0, sideCards: 2, matches: 1, playoffs: 0, kept: 0 })).toBe("0 player cards, 2 side cards, 1 match");
  });

  it("the done line never counts a play-off result as a card", () => {
    expect(clearedWords(2, 1)).toBe("Cleared 2 cards and 1 play-off result.");
    expect(clearedWords(1, 2)).toBe("Cleared 1 card and 2 play-off results.");
    expect(clearedWords(0, 1)).toBe("Cleared 1 play-off result.");
  });

  it("the confirm says a play-off result goes and a committee decision stays, each only when there is one", () => {
    expect(playoffsLine(0, 0)).toBeNull();
    expect(playoffsLine(1, 0)).toBe("This also removes 1 play-off result, settled on these scores.");
    expect(playoffsLine(0, 1)).toBe("1 committee decision is kept: the league result the committee overturned stays as decided.");
    expect(playoffsLine(1, 1)).toBe("This also removes 1 play-off result, settled on these scores. 1 committee decision is kept: the league result the committee overturned stays as decided.");
    expect(playoffsLine(2, 2)).toBe("This also removes 2 play-off results, settled on these scores. 2 committee decisions are kept: the league results the committee overturned stay as decided.");
  });

  it("names a play-off result that went and a committee decision that was kept, only when there is one", () => {
    expect(clearedTally({ playerCards: 0, sideCards: 2, matches: 0, playoffs: 1, kept: 1 })).toBe("0 player cards, 2 side cards, 0 matches, 1 play-off result, 1 committee decision kept");
    expect(clearedTally({ playerCards: 1, sideCards: 0, matches: 0, playoffs: 2, kept: 3 })).toBe("1 player card, 0 side cards, 0 matches, 2 play-off results, 3 committee decisions kept");
    expect(keptWords(0)).toBeNull();
    expect(keptWords(1)).toBe("1 committee decision kept: the league result the committee overturned stays as decided.");
    expect(keptWords(2)).toMatch(/^2 committee decisions kept: /);
  });

  it("each refusal says the way through", () => {
    expect(signedOffRefusal(1)).toMatch(/^One match here has been signed off\. Reopen it first: /);
    expect(signedOffRefusal(3)).toMatch(/^3 matches here have been signed off\. Reopen them first: /);
    expect(finishedRefusal("Round 2")).toBe("Round 2 is marked finished. Unmark it on Rounds first, then clear it.");
    expect(cutMadeRefusal("Round 1")).toBe("A cut has been made from Round 1, so its scores can't be cleared. Undo the cut first: untick “This round is finished” on Round 1.");
  });

  it("says side cards, never team cards", () => {
    const all = [sideCardsLine(2, 2, true), ...selectionLines(["p1"], nameOf, [side("A", ["p1"], true)], []), clearedTally({ playerCards: 1, sideCards: 1, matches: 1, playoffs: 1, kept: 1 })].join(" ");
    expect(all).toMatch(/side card/);
    expect(all).not.toMatch(/team card/i);
  });
});

describe("the confirm names payments already recorded, only when there are some (T5)", () => {
  it("says nothing with none, and says they stay recorded with some", () => {
    expect(paymentsLine(0)).toBeNull();
    expect(paymentsLine(1)).toBe("1 payment already recorded stays recorded.");
    expect(paymentsLine(3)).toBe("3 payments already recorded stay recorded.");
  });
});
