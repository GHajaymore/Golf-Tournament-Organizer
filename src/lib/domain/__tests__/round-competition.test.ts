import { describe, it, expect } from "vitest";
import { roundStandsAlone, firstOnCountback, placesOnCountback } from "../round-competition";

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

describe("placesOnCountback: one numbering, whatever order the cards were entered in", () => {
  type C = { n: string; score: number; nine: number | null };
  const countback = (a: C, b: C) => (a.nine === null || b.nine === null ? 0 : a.nine - b.nine);
  const run = (rows: C[]) => placesOnCountback(rows, (a, b) => a.score === b.score, countback, "corrected");
  const placed = (rows: C[]) => Object.fromEntries(run(rows).map((p) => [p.row.n, p.place]));
  const ann = { n: "Ann", score: 72, nine: 35 };
  const bea = { n: "Bea", score: 72, nine: 36 };
  const cal = { n: "Cal", score: 72, nine: null };
  const dot = { n: "Dot", score: 73, nine: 30 };

  it("a card that cannot be read shares the lead with the best of the rest, and the beaten player is 3rd, in all six orders", () => {
    for (const order of [[ann, bea, cal], [ann, cal, bea], [bea, ann, cal], [bea, cal, ann], [cal, ann, bea], [cal, bea, ann]]) {
      expect(placed([...order, dot]), order.map((x) => x.n).join(", ")).toEqual({ Ann: 1, Cal: 1, Bea: 3, Dot: 4 });
    }
  });

  it("a place is explained against a row that decided it: Bea behind Ann, never beside Cal, and nobody on another score", () => {
    const above = Object.fromEntries(run([ann, cal, bea, dot]).map((p) => [p.row.n, p.above?.n ?? null]));
    expect(above).toEqual({ Ann: null, Cal: "Ann", Bea: "Ann", Dot: null });
  });

  it("no rows, one row, and a tie nothing breaks", () => {
    expect(run([])).toEqual([]);
    expect(placed([ann])).toEqual({ Ann: 1 });
    expect(placed([ann, { ...ann, n: "Eve" }, bea])).toEqual({ Ann: 1, Eve: 1, Bea: 3 });
  });
});
