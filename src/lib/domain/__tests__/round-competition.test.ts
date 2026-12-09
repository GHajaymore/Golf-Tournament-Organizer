import { describe, it, expect } from "vitest";
import { roundStandsAlone, firstOnCountback } from "../round-competition";

/**
 * A ROUND'S WINNER LINE: ITS OWN COMPETITION OR A LEG, AND WHO THE COUNTBACK PLACES FIRST (FC1, the Golf
 * Pro's rulings of 8 Dec 2026). Asserted against the rulings, not the code: the real rows are in
 * `round-winner-is-the-boards.audit.test.ts`.
 */

const NEVER_ASKED = { standingsOver: "", leaguePoints: "", attendanceMode: "everyone" };

describe("roundStandsAlone: a competition in its own right, or a leg of a total", () => {
  it("a one-round event stands alone", () => {
    expect(roundStandsAlone("r1", ["r1"], NEVER_ASKED)).toBe(true);
  });

  it("a round the board does not add to anything (another unit, scored by hand) stands alone", () => {
    expect(roundStandsAlone("r3", ["r1", "r2"], NEVER_ASKED)).toBe(true);
  });

  it("a round the board adds to another is a LEG: a 36-hole medal, never asked or said to be one competition", () => {
    expect(roundStandsAlone("r1", ["r1", "r2"], NEVER_ASKED)).toBe(false);
    expect(roundStandsAlone("r2", ["r1", "r2"], { ...NEVER_ASKED, standingsOver: "competition" })).toBe(false);
  });

  it("a season's week stands alone however the season table adds the weeks up", () => {
    expect(roundStandsAlone("r1", ["r1", "r2"], { ...NEVER_ASKED, standingsOver: "season" })).toBe(true);
  });

  it("an event that keeps a league table or a weekly sign-up is a season, whatever was stored", () => {
    expect(roundStandsAlone("r1", ["r1", "r2"], { ...NEVER_ASKED, leaguePoints: "3,2,1" })).toBe(true);
    expect(roundStandsAlone("r1", ["r1", "r2"], { ...NEVER_ASKED, attendanceMode: "opt-in" })).toBe(true);
  });
});

describe("firstOnCountback: everybody nobody beats on the countback", () => {
  // Lower is ahead, as `countbackCompare` reads strokes.
  const byLastNine = (a: { n: string; nine: number }, b: { n: string; nine: number }) => a.nine - b.nine;

  it("one card ahead on the countback: one name", () => {
    const level = [{ n: "Bea", nine: 36 }, { n: "Ann", nine: 35 }];
    expect(firstOnCountback(level, byLastNine).map((x) => x.n)).toEqual(["Ann"]);
  });

  it("a tie the countback cannot break: everybody in it, never the first of the list", () => {
    const level = [{ n: "Bea", nine: 36 }, { n: "Ann", nine: 36 }, { n: "Cal", nine: 37 }];
    expect(firstOnCountback(level, byLastNine).map((x) => x.n)).toEqual(["Bea", "Ann"]);
  });

  it("the same answer whatever order the cards are listed in", () => {
    const level = [{ n: "Cal", nine: 37 }, { n: "Ann", nine: 35 }, { n: "Bea", nine: 36 }];
    for (const order of [level, [...level].reverse(), [level[1], level[2], level[0]]]) {
      expect(firstOnCountback(order, byLastNine).map((x) => x.n)).toEqual(["Ann"]);
    }
  });

  it("a card the countback cannot read (0 against everybody) is not beaten, so it shares", () => {
    const unreadable = (a: { n: string; nine: number }, b: { n: string; nine: number }) =>
      a.n === "Kit" || b.n === "Kit" ? 0 : a.nine - b.nine;
    const level = [{ n: "Ann", nine: 35 }, { n: "Kit", nine: 0 }, { n: "Bea", nine: 36 }];
    expect(firstOnCountback(level, unreadable).map((x) => x.n)).toEqual(["Ann", "Kit"]);
  });
});
