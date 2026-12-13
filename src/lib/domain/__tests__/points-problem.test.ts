import { describe, it, expect } from "vitest";
import { pointsProblem, type LeaguePointsInput } from "../points-problem";

const ok: LeaguePointsInput = { winPts: 2, tiePts: 1, lossPts: 0, holeRatioPts: 0, bonusPts: 0, maxPerMatch: 0 };

describe("pointsProblem: the league points a person types", () => {
  it("accepts the usual 2-1-0 and 3-1-0 and a table with every extra", () => {
    expect(pointsProblem(ok)).toBeNull();
    expect(pointsProblem({ ...ok, winPts: 3 })).toBeNull();
    expect(pointsProblem({ winPts: 3, tiePts: 3, lossPts: 3, holeRatioPts: 0.5, bonusPts: 1, maxPerMatch: 5 })).toBeNull();
  });

  // Accepted controls (Golf Product Lead, 8 Dec): tables real organisers use, so a later tightening cannot refuse one.
  it("accepts 1 / 0.5 / 0, a match-play league scored as a cup", () => {
    expect(pointsProblem({ ...ok, winPts: 1, tiePts: 0.5, lossPts: 0 })).toBeNull();
  });

  it("accepts 3 / 2 / 1, a point for turning up", () => {
    expect(pointsProblem({ ...ok, winPts: 3, tiePts: 2, lossPts: 1 })).toBeNull();
  });

  it("accepts 0 / 0 / 0 with a point per hole won, a hole-points league", () => {
    expect(pointsProblem({ ...ok, winPts: 0, tiePts: 0, lossPts: 0, holeRatioPts: 1 })).toBeNull();
  });

  it("accepts Win equal to Halve (2 / 2 / 0)", () => {
    expect(pointsProblem({ ...ok, winPts: 2, tiePts: 2, lossPts: 0 })).toBeNull();
  });

  it("refuses a number that is not a number", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(pointsProblem({ ...ok, winPts: bad })).toMatch(/win/i);
    }
    expect(pointsProblem({ ...ok, holeRatioPts: NaN })).toMatch(/hole/i);
    expect(pointsProblem({ ...ok, maxPerMatch: "3" as unknown as number })).toMatch(/most/i);
  });

  it("refuses a negative figure, naming which", () => {
    expect(pointsProblem({ ...ok, lossPts: -1 })).toMatch(/loss/i);
    expect(pointsProblem({ ...ok, bonusPts: -0.5 })).toMatch(/bonus/i);
    expect(pointsProblem({ ...ok, maxPerMatch: -2 })).toMatch(/most/i);
  });

  it("refuses a tie worth more than a win, or a loss worth more than a tie", () => {
    // In the screen's words: its boxes are Win, Halve and Loss.
    expect(pointsProblem({ ...ok, winPts: 1, tiePts: 2 })).toBe("A halved match can't be worth more than a win. Lower Halve or raise Win.");
    expect(pointsProblem({ ...ok, tiePts: 0, lossPts: 1 })).toBe("A loss can't be worth more than a halved match. Lower Loss or raise Halve.");
    expect(pointsProblem({ ...ok, tiePts: -1 })).toMatch(/halved/i);
  });
});
