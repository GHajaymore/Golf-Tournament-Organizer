import { describe, it, expect } from "vitest";
import { weeksGraphic, pointsGraphic, holeStrip } from "../domain/report-graphics";
import type { HighlightRound } from "../domain/report-highlights";

/**
 * HUNT H14, the words under the report's pictures. Invented names only.
 * Each test says whether it is expected RED (a fault) or GREEN (a control).
 */

const week = (place: string, name: string, points: string) => ({
  place,
  name,
  points,
  played: 3,
  weeks: [true, true, true],
  move: 0,
});

describe("H14 F4: a league picture's caption when two are level on top", () => {
  // CONTROL, expected GREEN: the points picture says "level" for two on the same figure.
  it("control: the points picture says two level leaders are level", () => {
    const g = pointsGraphic(
      [
        { place: "T1", name: "Ann Zed", points: 38 },
        { place: "T1", name: "Bea Yew", points: 38 },
        { place: "3", name: "Cy Xu", points: 35 },
      ],
      false,
    )!;
    expect(g.caption).toMatch(/level/);
  });

  // EXPECTED RED. Two players on T1 with 10 points: the weeks picture says "Ann Zed tops the table on 10",
  // naming one and crowning her by list order. The hand word: "Ann Zed and Bea Yew are level on top on 10".
  it("the weeks picture does not crown the first row of a shared first place", () => {
    const g = weeksGraphic({
      rows: [week("T1", "Ann Zed", "10"), week("T1", "Bea Yew", "10"), week("3", "Cy Xu", "8")],
      columns: ["Wk 1", "Wk 2", "Wk 3"],
      unit: "Points",
      completed: false,
    })!;
    expect(g.caption).toMatch(/Bea Yew/);
  });
});

describe("H14 F5: the hole strip's 'the hardest' when two holes are equally hard", () => {
  const card = (i: number) => ({ playerId: `zz-${i}`, name: `Zz Player ${i}`, strokes: [5, 5, 4, 3] as Array<number | null> });
  const round: HighlightRound = {
    stageId: "zz-r1",
    label: "Round 1",
    holes: 4,
    firstHole: 1,
    pars: [4, 4, 4, 4],
    strokePlay: true,
    venue: "zz-venue",
    cards: Array.from({ length: 8 }, (_, i) => card(i)),
  };

  // EXPECTED RED. Holes 1 and 2 both average 5.0 on a par 4 (+1.0); the caption names only the 1st as the hardest.
  // report-highlights.ts says "a tie is always said as a tie: every holder is listed".
  it("names both holes that tie for hardest", () => {
    const g = holeStrip(round)!;
    expect(g.caption).toMatch(/1st/);
    expect(g.caption).toMatch(/2nd/);
  });
});
