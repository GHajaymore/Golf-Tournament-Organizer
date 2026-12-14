import { describe, it, expect } from "vitest";
import { weeksGraphic, pointsGraphic, holeStrip, leadersByPlace } from "../domain/report-graphics";
import type { HighlightRound } from "../domain/report-highlights";
import { resultsCard, RECORD_LEGEND, type BoardForCard } from "../domain/results-card";

/**
 * THE WORDS UNDER A PICTURE NAME EVERY LEADER AND EVERY HOLE THAT TIES (hunt H14, 13 Dec 2026). Invented names only.
 * A shared first place is never crowned by list order; two holes equally hard are both named, and a crowd is counted.
 */

const week = (place: string, name: string, points: string) => ({
  place,
  name,
  points,
  played: 3,
  weeks: [true, true, true],
  move: 0,
});

const weeks = (rows: ReturnType<typeof week>[], completed = false) =>
  weeksGraphic({ rows, columns: ["Wk 1", "Wk 2", "Wk 3"], unit: "Points", completed })!;

describe("a league picture's caption when two are level on top (F4)", () => {
  it("the points picture says two level leaders are level", () => {
    const g = pointsGraphic(
      [
        { place: "T1", name: "Ann Zed", points: 38 },
        { place: "T1", name: "Bea Yew", points: 38 },
        { place: "3", name: "Cy Xu", points: 35 },
      ],
      false,
    )!;
    expect(g.caption).toBe("Ann Zed and Bea Yew are level on 38 points.");
  });

  it("the weeks picture does the same, naming both and crowning neither", () => {
    const g = weeks([week("T1", "Ann Zed", "10"), week("T1", "Bea Yew", "10"), week("3", "Cy Xu", "8")]);
    expect(g.caption).toMatch(/^Ann Zed and Bea Yew are level on top on 10\./);
    expect(g.caption).not.toMatch(/tops the table/);
  });

  it("a finished table says finished", () => {
    const g = weeks([week("T1", "Ann Zed", "10"), week("T1", "Bea Yew", "10"), week("3", "Cy Xu", "8")], true);
    expect(g.caption).toMatch(/^Ann Zed and Bea Yew finished level on top on 10\./);
  });

  it("one leader is still said as before", () => {
    const g = weeks([week("1", "Ann Zed", "10"), week("2", "Bea Yew", "9"), week("3", "Cy Xu", "8")]);
    expect(g.caption).toMatch(/^Ann Zed tops the table on 10\./);
  });

  it("more than four level leaders are counted, not half-named", () => {
    const rows = ["Ann", "Bea", "Cy", "Di", "Eli"].map((n) => week("T1", `${n} Zed`, "10"));
    expect(weeks(rows).caption).toMatch(/^5 players are level on top on 10\./);
  });

  it("both pictures take their leaders from one function, by place", () => {
    const placed = [week("T1", "Ann Zed", "10"), week("T1", "Bea Yew", "10"), week("3", "Cy Xu", "8")];
    const { leaders, who } = leadersByPlace(placed);
    expect(leaders.map((l) => l.name)).toEqual(["Ann Zed", "Bea Yew"]);
    expect(who).toBe("Ann Zed and Bea Yew");
  });
});

describe("the hole strip names every hole that ties for hardest (F5)", () => {
  const card = (i: number, strokes: Array<number | null>) => ({ playerId: `zz-${i}`, name: `Zz Player ${i}`, strokes });
  const roundOf = (strokes: Array<number | null>, pars: number[]): HighlightRound => ({
    stageId: "zz-r1",
    label: "Round 1",
    holes: pars.length,
    firstHole: 1,
    pars,
    strokePlay: true,
    venue: "zz-venue",
    cards: Array.from({ length: 8 }, (_, i) => card(i, strokes)),
  });

  it("two holes equally hard are both named", () => {
    // Holes 1 and 2 average 5.0 on a par 4 (+1.0); hole 3 is a 4 and hole 4 a 3.
    const g = holeStrip(roundOf([5, 5, 4, 3], [4, 4, 4, 4]))!;
    expect(g.caption).toContain("The 1st and the 2nd were the hardest, each +1.0 to par on average");
    expect(g.caption).toContain("the 4th was the easiest, 3.0 on average for a par 4");
  });

  it("one hole stands alone as before", () => {
    const g = holeStrip(roundOf([6, 5, 4, 3], [4, 4, 4, 4]))!;
    expect(g.caption).toBe("The 1st was the hardest, 6.0 on average for a par 4; the 4th was the easiest, 3.0 on average for a par 4.");
  });

  it("more than three that tie are counted, never half-named", () => {
    const strokes = [5, 5, 5, 5, 4, 3];
    const g = holeStrip(roundOf(strokes, [4, 4, 4, 4, 4, 4]))!;
    expect(g.caption).toContain("4 holes tied for the hardest, each +1.0 to par on average");
    expect(g.caption).not.toMatch(/1st/);
  });

  it("ties for easiest are named the same way", () => {
    const g = holeStrip(roundOf([6, 3, 3, 4], [4, 4, 4, 4]))!;
    expect(g.caption).toContain("the 2nd and the 3rd were the easiest");
  });

  it("every hole level says so, and names no hardest", () => {
    const g = holeStrip(roundOf([4, 4, 4, 4], [4, 4, 4, 4]))!;
    expect(g.caption).toBe("Every hole played 0.0 to par on average.");
  });
});

describe("the share card says how to read a match record", () => {
  const row = (rank: number, name: string, record: string) => ({ rank, name, record, thru: 0, ranked: true, started: true });
  const card = (rows: ReturnType<typeof row>[], over: Partial<BoardForCard> = {}) =>
    resultsCard({ name: "Zz Round Robin", rows, ...over } as unknown as BoardForCard, "public", "Zz Club");

  it("a record is won-lost-halved and the card says so", () => {
    const c = card([row(1, "Ann Zed", "2-0-1"), row(2, "Bea Yew", "1-1-1")]);
    expect(c.kind === "standings" && c.legend).toBe(RECORD_LEGEND);
    expect(RECORD_LEGEND).toBe("Record: won-lost-halved");
  });

  it("a board that carries no record needs no legend", () => {
    const c = card([
      { rank: 1, name: "Ann Zed", points: 38, thru: 18, ranked: true, started: true },
      { rank: 2, name: "Bea Yew", points: 35, thru: 18, ranked: true, started: true },
    ] as never);
    expect(c.kind === "standings" && c.rows.map((r) => r.score)).toEqual(["38 pts", "35 pts"]);
    expect(c.kind === "standings" && c.legend).toBe("");
  });
});
