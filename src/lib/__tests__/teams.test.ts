import { describe, it, expect } from "vitest";
import { snakeDraw, teamProblems, sidePlayingHandicap, effectiveAllowance, effectiveCountBest } from "../services/teams";
import type { TeamView } from "../services/teams";

const player = (id: string, handicap: number) => ({ id, handicap });

const team = (id: string, sizes: number): TeamView => ({
  id,
  name: `Team ${id}`,
  seed: 0,
  stageId: null,
  members: Array.from({ length: sizes }, (_, i) => ({
    playerId: `${id}-${i}`,
    name: `P${i}`,
    handicap: 10,
    handicapExact: 10,
    parStrokes: 0,
    playing: null,
    position: i,
    // Everyone in this fixture is playing. The withdrawn case has its own
    // tests, where the point is that a side notices.
    withdrawn: false,
  })),
  playingHandicap: 0,
});

/**
 * THE MORNING OF THE COMPETITION, which is the state this app is for.
 *
 * Somebody pulls out and the committee substitutes from the reserves or sends
 * the side out short. `removeSignup` marks them `withdrawn` and deliberately
 * leaves the draw alone — pulling them out of a pair would destroy pairings a
 * committee made — so the side keeps the row and `teamProblems` is what has to
 * notice.
 *
 * It did not. `teamsForStage` never read `status`, so a pair reduced to one
 * counted as a complete pair and nothing on the Teams screen said a word,
 * while `teeSheetAsPlayed` was already dropping that same player from their
 * group so "a withdrawn name never appears". Two readers of who is playing,
 * disagreeing, on the one morning a club cannot afford it.
 */
describe("a side that lost a player overnight", () => {
  const withdrawnPair = (): TeamView => {
    const t = team("a", 2);
    return { ...t, members: [{ ...t.members[0], withdrawn: true }, t.members[1]] };
  };

  it("says who withdrew, by name, and what the committee can do", () => {
    const [problem, ...rest] = teamProblems([withdrawnPair()], "Four-Ball", 1);
    expect(problem.problem).toContain("P0");
    expect(problem.problem).toContain("withdrawn");
    // The two jobs are different, so the side is ALSO reported as short: a
    // draw that was never finished and a draw that has since changed both
    // need acting on, and one sentence cannot say both.
    expect(rest.map((p) => p.problem)).toEqual(["has 1 of 2 players"]);
  });

  it("counts a withdrawn player out of the side's size", () => {
    // The defect itself. A pair of two where one has gone is ONE, and
    // `sideSizeRange` is what a committee is being measured against.
    const complete = teamProblems([team("a", 2)], "Four-Ball", 1);
    expect(complete).toEqual([]);
    const short = teamProblems([withdrawnPair()], "Four-Ball", 1);
    expect(short.some((p) => p.problem === "has 1 of 2 players")).toBe(true);
  });

  it("says nothing about a side that is all present", () => {
    // The control. Without it every assertion above passes on a function that
    // complains about every side, which would bury the real ones.
    expect(teamProblems([team("a", 2), team("b", 2)], "Four-Ball", 1)).toEqual([]);
  });

  it("names both when a pair loses both players", () => {
    const t = team("a", 2);
    const gone: TeamView = { ...t, members: t.members.map((m) => ({ ...m, withdrawn: true })) };
    const [problem] = teamProblems([gone], "Four-Ball", 1);
    expect(problem.problem).toContain("P0 and P1");
    expect(teamProblems([gone], "Four-Ball", 1).some((p) => p.problem === "has no players")).toBe(true);
  });
});

describe("snakeDraw", () => {
  it("splits the field into sides of the right size", () => {
    const sides = snakeDraw([1, 2, 3, 4, 5, 6, 7, 8].map((n) => player(`p${n}`, n)), 2);
    expect(sides).toHaveLength(4);
    expect(sides.every((s) => s.length === 2)).toBe(true);
  });

  it("pairs the strongest with the weakest", () => {
    // Handicaps 1..4 into two pairs. A straight split would give (1,2) and
    // (3,4) — one side two shots better before a ball is struck.
    const sides = snakeDraw([1, 2, 3, 4].map((n) => player(`p${n}`, n)), 2);
    const totals = sides.map((s) => s.reduce((sum, p) => sum + p.handicap, 0));
    expect(totals[0]).toBe(totals[1]); // 1+4 === 2+3
  });

  it("keeps sides within a shot of each other across a wide field", () => {
    const field = [0, 3, 5, 8, 12, 15, 18, 24].map((h, i) => player(`p${i}`, h));
    const sides = snakeDraw(field, 2);
    const totals = sides.map((s) => s.reduce((sum, p) => sum + p.handicap, 0));
    expect(Math.max(...totals) - Math.min(...totals)).toBeLessThanOrEqual(4);
  });

  it("does not depend on the order the field is passed in", () => {
    const field = [12, 3, 24, 8, 0, 18, 5, 15].map((h, i) => player(`p${i}`, h));
    const a = snakeDraw(field, 2).map((s) => s.map((p) => p.id).sort().join(","));
    const b = snakeDraw([...field].reverse(), 2).map((s) => s.map((p) => p.id).sort().join(","));
    expect(a.sort()).toEqual(b.sort());
  });

  it("leaves a short final side rather than dropping anyone", () => {
    // Seven players into fours is not a clean split, and silently discarding
    // the seventh would lose a paying entrant.
    const sides = snakeDraw([1, 2, 3, 4, 5, 6, 7].map((n) => player(`p${n}`, n)), 4);
    const total = sides.reduce((sum, s) => sum + s.length, 0);
    expect(total).toBe(7);
  });

  it("returns nothing for an empty field", () => {
    expect(snakeDraw([], 4)).toEqual([]);
  });
});

describe("teamProblems", () => {
  it("flags a side short of players", () => {
    const problems = teamProblems([team("a", 1)], "Four-Ball", 1);
    expect(problems).toHaveLength(1);
    expect(problems[0].problem).toBe("has 1 of 2 players");
  });

  it("flags an empty side in plain words", () => {
    expect(teamProblems([team("a", 0)], "Foursomes", 1)[0].problem).toBe("has no players");
  });

  it("flags an oversized side", () => {
    expect(teamProblems([team("a", 3)], "Four-Ball", 1)[0].problem).toBe("has 3 players, more than 2");
  });

  it("accepts a size inside the format's range", () => {
    // Best Ball allows 2 to 4, so all three are legal.
    expect(teamProblems([team("a", 2), team("b", 3), team("c", 4)], "Best Ball", 1)).toEqual([]);
  });

  it("says nothing about a correctly sized scramble four", () => {
    expect(teamProblems([team("a", 4)], "Scramble", 1)).toEqual([]);
  });
});

/**
 * FEWER PLAYING THAN THE SCORES THAT COUNT (FA1d, builder finding 3).
 *
 * A Best Ball four counting three, two partners withdrawn, is a side of two —
 * inside Best Ball's 2-to-4, so the size check is content — and it cannot
 * return three scores on any hole: in a match it has no score for any hole
 * (Rules 23 and 3.2, the committee's count). The screen said only who withdrew.
 */
describe("teamProblems: a side short of the count", () => {
  const withGone = (size: number, gone: number): TeamView => {
    const t = team("a", size);
    return { ...t, members: t.members.map((m, i) => ({ ...m, withdrawn: i < gone })) };
  };
  const countLine = (problems: { problem: string }[]) => problems.filter((p) => p.problem.includes("scores that count"));

  it("a four counting three with two withdrawn: two players for three scores", () => {
    const lines = countLine(teamProblems([withGone(4, 2)], "Best Ball", 3));
    expect(lines.map((p) => p.problem)).toEqual([
      "has 2 players for the 3 scores that count on each hole — substitute, or in a match it has no score for any hole",
    ]);
  });

  it("a pair counting two with one withdrawn: one player for two scores, beside the size line", () => {
    const problems = teamProblems([withGone(2, 1)], "Four-Ball", 2).map((p) => p.problem);
    expect(problems).toContain("has 1 of 2 players");
    expect(problems.some((p) => p.startsWith("has 1 player for the 2 scores that count"))).toBe(true);
  });

  it("CONTROLS: enough left to return the count, a full side, and nobody left say nothing of it", () => {
    // Three of four left, counting three: plays on.
    expect(countLine(teamProblems([withGone(4, 1)], "Best Ball", 3))).toEqual([]);
    // Two of four left, counting two: plays on.
    expect(countLine(teamProblems([withGone(4, 2)], "Best Ball", 2))).toEqual([]);
    // A full pair counting two.
    expect(teamProblems([team("a", 2)], "Four-Ball", 2)).toEqual([]);
    // Nobody left is "has no players", said once.
    const empty = teamProblems([withGone(2, 2)], "Four-Ball", 2).map((p) => p.problem);
    expect(countLine(empty.map((problem) => ({ problem })))).toEqual([]);
    expect(empty).toContain("has no players");
  });
});

describe("sidePlayingHandicap", () => {
  it("halves the combined handicaps for foursomes", () => {
    expect(sidePlayingHandicap([10, 20], "Foursomes")).toBe(15);
  });

  it("uses the descending table for a scramble", () => {
    // 25/20/15/10 best player first: 4, 8, 16, 24 -> 1 + 1.6 + 2.4 + 2.4 = 7.4
    expect(sidePlayingHandicap([24, 4, 16, 8], "Scramble")).toBe(7);
  });

  it("uses the two-player table for a two-person scramble", () => {
    // 35/15 on 10 and 20: 3.5 + 3 = 6.5 -> 7
    expect(sidePlayingHandicap([20, 10], "Texas Scramble")).toBe(7);
  });

  it("gives a four-ball pair the 90% allowance on the combined total", () => {
    expect(sidePlayingHandicap([10, 20], "Four-Ball")).toBe(27);
  });

  it("splits greensomes 60/40, lower handicap first", () => {
    // 60% of 10 + 40% of 20 = 6 + 8 = 14.
    expect(sidePlayingHandicap([10, 20], "Greensomes")).toBe(14);
  });

  it("gives a greensomes pair fewer shots than the same pair at foursomes", () => {
    // The point of the split: picking the better of two drives is an
    // advantage, so the side plays off less than an alternate-shot pair.
    // Falling through to the flat allowance would hand them the combined
    // handicap instead — the failure this guards.
    expect(sidePlayingHandicap([10, 20], "Greensomes")).toBeLessThan(
      sidePlayingHandicap([10, 20], "Four-Ball"),
    );
    expect(sidePlayingHandicap([10, 20], "Greensomes")).toBeLessThan(30);
  });

  it("lets a committee override greensomes, replacing the split entirely", () => {
    // Consistent with the scramble rule: an override means that percentage of
    // the combined handicaps, not a percentage layered on the 60/40 table.
    expect(sidePlayingHandicap([10, 20], "Greensomes", 50)).toBe(15);
  });

  it("returns zero for a side with nobody in it", () => {
    expect(sidePlayingHandicap([], "Scramble")).toBe(0);
  });
});

describe("committee allowance override", () => {
  it("replaces the format's recommendation", () => {
    // Foursomes recommends 50% of the combined handicaps; a committee that
    // sets 60 means 60.
    expect(sidePlayingHandicap([10, 20], "Foursomes")).toBe(15);
    expect(sidePlayingHandicap([10, 20], "Foursomes", 60)).toBe(18);
  });

  it("replaces the scramble table outright rather than stacking on it", () => {
    // A committee saying "40%" means 40% of the combined handicaps, not 40%
    // layered on a descending table they never mentioned.
    const table = sidePlayingHandicap([4, 8, 16, 24], "Scramble");
    const flat = sidePlayingHandicap([4, 8, 16, 24], "Scramble", 40);
    expect(flat).not.toBe(table);
    expect(flat).toBe(Math.round((4 + 8 + 16 + 24) * 0.4));
  });

  it("treats zero as no opinion, not as a zero allowance", () => {
    // Every existing round stores 0 and means "use the recommendation", so
    // reading 0 as 0% would silently strip every side's shots.
    expect(sidePlayingHandicap([10, 20], "Foursomes", 0)).toBe(
      sidePlayingHandicap([10, 20], "Foursomes"),
    );
    expect(effectiveAllowance("Foursomes", 0, "Stroke Play Round")).toBe(50);
    expect(effectiveAllowance("Foursomes", 60, "Stroke Play Round")).toBe(60);
  });

  it("reports the scramble convention when nothing is set", () => {
    expect(effectiveAllowance("Scramble", 0, "Stroke Play Round")).toBe(25);
  });
});

describe("a committee's own allowance split", () => {
  it("uses the split the committee typed, in place of the format's", () => {
    // 50/50 on 10 and 20 = 5 + 10 = 15, where greensomes' own 60/40 gives 14.
    expect(sidePlayingHandicap([10, 20], "Greensomes", 0, [50, 50])).toBe(15);
  });

  it("applies shares best player first, however the handicaps arrive", () => {
    // The larger share belongs to the lower handicap whichever order the pair
    // is listed in — otherwise the same two people get different strokes
    // depending on who happened to be entered first.
    expect(sidePlayingHandicap([20, 10], "Greensomes", 0, [60, 40])).toBe(
      sidePlayingHandicap([10, 20], "Greensomes", 0, [60, 40]),
    );
  });

  it("beats a flat override, being the more specific instruction", () => {
    expect(sidePlayingHandicap([10, 20], "Greensomes", 50, [60, 40])).toBe(14);
  });

  it("ignores a split that doesn't cover the side, rather than dropping a player", () => {
    // sideHandicap gives an unlisted position a weight of zero, so a short
    // list would quietly leave someone's handicap out of the calculation.
    // Falling back to the format's own split is the safe reading.
    expect(sidePlayingHandicap([10, 20], "Greensomes", 0, [60])).toBe(14);
  });

  it("ignores nonsense shares rather than scoring the round with them", () => {
    expect(sidePlayingHandicap([10, 20], "Greensomes", 0, [-10, 40])).toBe(14);
    expect(sidePlayingHandicap([10, 20], "Greensomes", 0, [140, 40])).toBe(14);
    expect(sidePlayingHandicap([10, 20], "Greensomes", 0, [0, 0])).toBe(14);
    expect(sidePlayingHandicap([10, 20], "Greensomes", 0, [])).toBe(14);
  });

  it("does not require the shares to add up to 100", () => {
    // Greensomes' 60/40 does; a scramble's 25/20/15/10 sums to 70. Both real.
    expect(sidePlayingHandicap([10, 20], "Greensomes", 0, [30, 20])).toBe(7);
  });
});

describe("how many scores count", () => {
  it("counts one when nothing is set — how four-ball is normally played", () => {
    // A stored zero means "no opinion". Reading it as zero would score every
    // hole blank, which is the failure worth guarding.
    expect(effectiveCountBest("Four-Ball", 0)).toBe(1);
  });

  it("takes the committee's count when they have set one", () => {
    expect(effectiveCountBest("Best Ball", 2)).toBe(2);
  });

  it("never counts more scores than a side can hold", () => {
    // "Best 6 of 4" is not a format; it is a confusing way of writing
    // "everyone counts".
    expect(effectiveCountBest("Four-Ball", 6)).toBe(2);
    expect(effectiveCountBest("Best Ball", 9)).toBe(4);
  });

  it("treats a negative as no opinion rather than inverting anything", () => {
    expect(effectiveCountBest("Four-Ball", -3)).toBe(1);
  });
});
