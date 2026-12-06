import { describe, it, expect } from "vitest";
import { GOLF_FORMATS } from "@/lib/formats";
import { singleBallTeamCard, aggregateTeamCard } from "../team";
import { levelStablefordPoints } from "../week-basis";

/**
 * CAN A TEAM ROUND BE MODIFIED STABLEFORD? (gate on #1493, 6 Dec)
 *
 * `teamStandingsWithCards` hands `levelStablefordPoints` `modifiedStableford = false`. That is right only
 * while (1) no team format runs on the modified-stableford engine and (2) a team card counts STANDARD
 * Stableford points. If either changes, the live team board would subtract 2 a hole where the level figure
 * should be 0 and rank the wrong way. Both are pinned here.
 */
describe("a team board's level round is the standard Stableford one", () => {
  it("no format played by a side (two or more to a side) runs on the modified-stableford engine", () => {
    const sides = GOLF_FORMATS.filter((f) => f.sideSize > 1);
    expect(sides.length).toBeGreaterThan(5);
    expect(sides.filter((f) => f.engine === "modified-stableford").map((f) => f.name)).toEqual([]);
    // CONTROL: the engine does exist, for an individual format, so the filter above is looking at something real.
    expect(GOLF_FORMATS.some((f) => f.engine === "modified-stableford" && f.sideSize === 1)).toBe(true);
  });

  it("a side's one card scores standard points: a double bogey is 0, not Modified's -3", () => {
    // Four par 4s, no strokes: par (2) + bogey (1) + double bogey (0) + eagle-less birdie (3) = 6.
    const card = singleBallTeamCard([4, 5, 6, 3], [4, 4, 4, 4], 0, [1, 2, 3, 4]);
    expect(card.pointsTotal).toBe(6);
    // Modified, worked by hand, would be 0 - 1 - 3 + 2 = -2.
  });

  it("partners' balls score standard points too, and a side level on every hole sits on the level figure", () => {
    const pars = [4, 4, 4, 4];
    const par = [4, 4, 4, 4];
    const card = aggregateTeamCard(
      [
        { playerId: "a", strokes: par, courseHandicap: 0 },
        { playerId: "b", strokes: par, courseHandicap: 0 },
      ],
      pars,
      [1, 2, 3, 4],
      100,
      2,
      "net",
    );
    // Best two of two, 2 points each, four holes = 16, which is exactly the level round the board subtracts.
    expect(card.pointsTotal).toBe(16);
    expect(levelStablefordPoints(card.played, 2, false)).toBe(16);
    expect(card.pointsTotal - levelStablefordPoints(card.played, 2, false)).toBe(0);
  });
});
