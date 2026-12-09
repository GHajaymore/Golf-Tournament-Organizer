/**
 * `league-playoff.ts` pinned for the mutation run (2026-12-08, slice 3). Tests only.
 *
 * Expectations are worked by hand from how a knockout is drawn and played: a 1-v-N
 * standard bracket (seed 1 meets the lowest, 1 and 2 kept apart until the final), the
 * winners of ADJACENT meetings meeting next, a level meeting settled by a recorded
 * sudden-death hole (never by seeding), and a committee override only where it says
 * it is one. Ids are invented (`zz-club-…`).
 *
 * SURVIVORS NAMED EQUIVALENT (Stryker, 2026-12-08; 171 mutants):
 *  - L54 `n === 0 ||` becoming `false`: for size 0 the slice of every round is the season and the slice
 *    after the end is `[]`, the same answer as the early return.
 *  - L180 `rounds === 0 ||` becoming `false`: size 0 draws `bracketSeeds(0) = []`, no round loop, `[]`.
 *  - L190 `r <= rounds`, L192 `r === rounds - 1` becoming `false` or `rounds + 1`: the loop is left by the
 *    `break` at the last round, so the extra pass (or the unused look-ahead after it) never shows.
 *  - L194 `outcomes[r] ?? []` becoming `["Stryker was here"]`: that entry's key is ":" and no club is called
 *    "" so it is never looked up.
 *  - L203 `i + 1 <= winners.length`: the winners are a power of two, so `i + 1` never equals the length.
 *  - L24-28 `LEAGUE_PLAYOFF_LABEL` (ObjectLiteral and four strings): static, module-level mutants, which
 *    Stryker's vitest runner reports with no covering test (coveredBy 0) although the labels test above
 *    pins every string; shown red by hand in the PR.
 *  - L70-76 `order`, `i -= 2`, L190/203 `-=`: endless loops, "Timeout" = stopped by the hit limit.
 */
import { describe, it, expect } from "vitest";
import {
  LEAGUE_PLAYOFF_LABEL,
  LEAGUE_PLAYOFF_SIZES,
  bracketSeeds,
  isLeaguePlayoffSize,
  meetingWinner,
  needsPlayoffHole,
  playoffBracket,
  playoffChampion,
  playoffRoundCount,
  playoffRoundName,
  splitSeason,
  type MeetingOutcome,
  type PlayoffMeeting,
} from "../league-playoff";

const meet = (clubA: string, clubB: string, seedA = 1, seedB = 2): PlayoffMeeting => ({ seedA, seedB, clubA, clubB });
const out = (
  clubA: string,
  clubB: string,
  pointsA: number,
  pointsB: number,
  more: Partial<MeetingOutcome> = {},
): MeetingOutcome => ({ clubA, clubB, pointsA, pointsB, complete: true, ...more });

describe("the sizes a play-off may be", () => {
  it("is 0, 2, 4 or 8 and nothing else", () => {
    expect([...LEAGUE_PLAYOFF_SIZES]).toEqual([0, 2, 4, 8]);
    for (const ok of [0, 2, 4, 8]) expect(isLeaguePlayoffSize(ok)).toBe(true);
    for (const no of [1, 3, 5, 6, 16, -2, "4", null, undefined, 4.5]) expect(isLeaguePlayoffSize(no)).toBe(false);
  });

  it("says each size in words", () => {
    expect(LEAGUE_PLAYOFF_LABEL).toEqual({
      0: "No play-offs",
      2: "Top 2 — a final",
      4: "Top 4 — semi-finals and a final",
      8: "Top 8 — quarter-finals, semi-finals and a final",
    });
  });
});

describe("how many rounds a knockout of N clubs takes", () => {
  it("is log2 of the field, and none for no play-off or a size that is not allowed", () => {
    expect(playoffRoundCount(2)).toBe(1);
    expect(playoffRoundCount(4)).toBe(2);
    expect(playoffRoundCount(8)).toBe(3);
    expect(playoffRoundCount(0)).toBe(0);
    expect(playoffRoundCount(1)).toBe(0);
    expect(playoffRoundCount(3)).toBe(0);
    expect(playoffRoundCount(16)).toBe(0);
    expect(playoffRoundCount(-4)).toBe(0);
  });
});

describe("what each play-off round is called, counted back from the final", () => {
  it("names the last three and numbers the earlier ones from 1", () => {
    expect(playoffRoundName(0, 1)).toBe("Final");
    expect(playoffRoundName(0, 2)).toBe("Semi-finals");
    expect(playoffRoundName(1, 2)).toBe("Final");
    expect(playoffRoundName(0, 3)).toBe("Quarter-finals");
    expect(playoffRoundName(1, 3)).toBe("Semi-finals");
    expect(playoffRoundName(2, 3)).toBe("Final");
    // no play-off has five rounds, but the naming of an earlier one is the number, 1-based
    expect(playoffRoundName(0, 4)).toBe("Play-off round 1");
    expect(playoffRoundName(1, 4)).toBe("Quarter-finals");
    expect(playoffRoundName(0, 5)).toBe("Play-off round 1");
    expect(playoffRoundName(1, 5)).toBe("Play-off round 2");
  });
});

describe("splitting a season from its play-offs", () => {
  const weeks = ["w1", "w2", "w3", "w4", "w5"];

  it("takes the last N team rounds as the play-offs", () => {
    expect(splitSeason(weeks, 4)).toEqual({ season: ["w1", "w2", "w3"], playoffs: ["w4", "w5"] });
    expect(splitSeason(weeks, 2)).toEqual({ season: ["w1", "w2", "w3", "w4"], playoffs: ["w5"] });
    expect(splitSeason(weeks, 8)).toEqual({ season: ["w1", "w2"], playoffs: ["w3", "w4", "w5"] });
  });

  it("needs at least one season round before the play-offs: with exactly N rounds, all are season", () => {
    expect(splitSeason(["w1", "w2"], 4)).toEqual({ season: ["w1", "w2"], playoffs: [] });
    expect(splitSeason(["w1"], 2)).toEqual({ season: ["w1"], playoffs: [] });
    expect(splitSeason(["w1", "w2", "w3"], 4)).toEqual({ season: ["w1"], playoffs: ["w2", "w3"] });
  });

  it("no play-off size keeps every round in the season, as a copy", () => {
    const r = splitSeason(weeks, 0);
    expect(r).toEqual({ season: weeks, playoffs: [] });
    expect(r.season).not.toBe(weeks);
    expect(splitSeason(weeks, 3)).toEqual({ season: weeks, playoffs: [] });
    expect(splitSeason([], 4)).toEqual({ season: [], playoffs: [] });
  });
});

describe("the standard bracket", () => {
  it("pairs 1v8, 4v5, 2v7, 3v6 for eight, so 1 and 2 cannot meet before the final", () => {
    expect(bracketSeeds(8)).toEqual([[1, 8], [4, 5], [2, 7], [3, 6]]);
  });
  it("pairs 1v4 and 2v3 for four, and 1v2 for two", () => {
    expect(bracketSeeds(4)).toEqual([[1, 4], [2, 3]]);
    expect(bracketSeeds(2)).toEqual([[1, 2]]);
  });
  it("has no pairs for a field of one or none", () => {
    expect(bracketSeeds(1)).toEqual([]);
    expect(bracketSeeds(0)).toEqual([]);
  });
});

describe("who goes through from one meeting", () => {
  const m = meet("zz-club-a", "zz-club-b");

  it("is nobody until there is an outcome and it is complete", () => {
    expect(meetingWinner(m, undefined)).toBeNull();
    expect(meetingWinner(m, { ...out("zz-club-a", "zz-club-b", 5, 1), complete: false })).toBeNull();
  });

  it("is the club with more points, whichever way round the outcome names them", () => {
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 3.5, 2.5))).toBe("zz-club-a");
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 2.5, 3.5))).toBe("zz-club-b");
    // outcome stored the other way round: A's points are in pointsB
    expect(meetingWinner(m, out("zz-club-b", "zz-club-a", 2, 4))).toBe("zz-club-a");
    expect(meetingWinner(m, out("zz-club-b", "zz-club-a", 4, 2))).toBe("zz-club-b");
  });

  it("a level meeting is decided only by a recorded hole winner who is one of the two clubs", () => {
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 3, 3))).toBeNull();
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 3, 3, { holeWinner: "zz-club-b" }))).toBe("zz-club-b");
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 3, 3, { holeWinner: "zz-club-a" }))).toBe("zz-club-a");
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 3, 3, { holeWinner: "zz-club-other" }))).toBeNull();
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 3, 3, { holeWinner: null }))).toBeNull();
  });

  it("a recorded winner that merely disagrees with the points does NOT overturn them", () => {
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 5, 1, { holeWinner: "zz-club-b" }))).toBe("zz-club-a");
  });

  it("a committee override outranks the points, only when flagged, only for one of the two clubs", () => {
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 5, 1, { holeWinner: "zz-club-b", overrode: true }))).toBe("zz-club-b");
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 5, 1, { holeWinner: "zz-club-other", overrode: true }))).toBe("zz-club-a");
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 5, 1, { overrode: true }))).toBe("zz-club-a");
    expect(meetingWinner(m, out("zz-club-a", "zz-club-b", 1, 5, { holeWinner: "zz-club-a", overrode: false }))).toBe("zz-club-b");
  });
});

describe("a meeting waiting on a play-off hole", () => {
  const m = meet("zz-club-a", "zz-club-b");
  it("is over, level, and unrecorded - and nothing else", () => {
    expect(needsPlayoffHole(m, undefined)).toBe(false);
    expect(needsPlayoffHole(m, { ...out("zz-club-a", "zz-club-b", 3, 3), complete: false })).toBe(false);
    expect(needsPlayoffHole(m, out("zz-club-a", "zz-club-b", 3, 3))).toBe(true);
    expect(needsPlayoffHole(m, out("zz-club-a", "zz-club-b", 3, 3, { holeWinner: "zz-club-a" }))).toBe(false);
    expect(needsPlayoffHole(m, out("zz-club-a", "zz-club-b", 4, 2))).toBe(false);
  });
});

describe("the whole bracket", () => {
  const eight = ["zz-s1", "zz-s2", "zz-s3", "zz-s4", "zz-s5", "zz-s6", "zz-s7", "zz-s8"];

  it("draws no bracket for no play-off or too few clubs", () => {
    expect(playoffBracket(eight, 0, [])).toEqual([]);
    expect(playoffBracket(eight.slice(0, 3), 4, [])).toEqual([]);
    expect(playoffBracket(eight.slice(0, 4), 4, [])).toHaveLength(2);
  });

  it("lays out three named rounds for eight, later rounds unknown until results are in", () => {
    const b = playoffBracket(eight, 8, []);
    expect(b.map((r) => r.name)).toEqual(["Quarter-finals", "Semi-finals", "Final"]);
    expect(b[0].meetings).toEqual([
      { seedA: 1, seedB: 8, clubA: "zz-s1", clubB: "zz-s8" },
      { seedA: 4, seedB: 5, clubA: "zz-s4", clubB: "zz-s5" },
      { seedA: 2, seedB: 7, clubA: "zz-s2", clubB: "zz-s7" },
      { seedA: 3, seedB: 6, clubA: "zz-s3", clubB: "zz-s6" },
    ]);
    expect(b[1].meetings).toEqual([null, null]);
    expect(b[2].meetings).toEqual([null]);
  });

  it("only the meetings fed by two winners are known; winners of ADJACENT meetings meet, with their seeds", () => {
    // 1v8 and 4v5 finished (1 and 5 win, the latter with outcome stored the other way round);
    // 2v7 still out; 3v6 level and unrecorded.
    const b = playoffBracket(eight, 8, [
      [
        out("zz-s1", "zz-s8", 4, 2),
        out("zz-s5", "zz-s4", 3, 1),
        { ...out("zz-s2", "zz-s7", 1, 0), complete: false },
        out("zz-s3", "zz-s6", 2, 2),
      ],
    ]);
    expect(b[1].meetings).toEqual([{ seedA: 1, seedB: 5, clubA: "zz-s1", clubB: "zz-s5" }, null]);
    expect(b[2].meetings).toEqual([null]);
  });

  it("a play-off hole winner takes a level meeting through, carrying their own seed", () => {
    const b = playoffBracket(eight.slice(0, 4), 4, [
      [out("zz-s1", "zz-s4", 3, 3, { holeWinner: "zz-s4" }), out("zz-s2", "zz-s3", 0, 5)],
    ]);
    expect(b.map((r) => r.name)).toEqual(["Semi-finals", "Final"]);
    expect(b[1].meetings).toEqual([{ seedA: 4, seedB: 3, clubA: "zz-s4", clubB: "zz-s3" }]);
  });

  it("a final between two clubs needs no feeding round", () => {
    const b = playoffBracket(["zz-s1", "zz-s2"], 2, []);
    expect(b).toEqual([{ name: "Final", meetings: [{ seedA: 1, seedB: 2, clubA: "zz-s1", clubB: "zz-s2" }] }]);
  });

  it("outcomes are read from the round they were played in, not the first one", () => {
    const four = eight.slice(0, 4);
    const semis = [out("zz-s1", "zz-s4", 5, 0), out("zz-s2", "zz-s3", 5, 0)];
    // a result for the round-0 meeting handed in as round 1 is not a semi-final result
    const b = playoffBracket(four, 4, [[], semis]);
    expect(b[1].meetings).toEqual([null]);
    expect(playoffBracket(four, 4, [semis])[1].meetings).toEqual([
      { seedA: 1, seedB: 2, clubA: "zz-s1", clubB: "zz-s2" },
    ]);
  });
});

describe("two meetings are told apart by BOTH clubs, not by their names run together", () => {
  it("ab+c and a+bc are different meetings", () => {
    // seeds 1..4 = ab, a, bc, c  ->  semi-finals are (ab v c) and (a v bc)
    const b0 = playoffBracket(["ab", "a", "bc", "c"], 4, [[out("a", "bc", 3, 1)]]);
    expect(b0[0].meetings.map((m) => [m?.clubA, m?.clubB])).toEqual([["ab", "c"], ["a", "bc"]]);
    // only (a v bc) was played; (ab v c) must still be unknown, so the final is not yet set
    expect(b0[1].meetings).toEqual([null]);
  });
});

describe("the champion", () => {
  it("is found in the LAST round, whatever the number of rounds", () => {
    // a final alone (one round), and a three-round bracket whose last round is not its second
    const two = playoffBracket(["zz-s1", "zz-s2"], 2, []);
    expect(playoffChampion(two, [out("zz-s1", "zz-s2", 3, 1)])).toBe("zz-s1");
    const eight = ["zz-s1", "zz-s2", "zz-s3", "zz-s4", "zz-s5", "zz-s6", "zz-s7", "zz-s8"];
    const q = [out("zz-s1", "zz-s8", 4, 0), out("zz-s4", "zz-s5", 4, 0), out("zz-s2", "zz-s7", 4, 0), out("zz-s3", "zz-s6", 4, 0)];
    const s = [out("zz-s1", "zz-s4", 4, 0), out("zz-s2", "zz-s3", 4, 0)];
    const bracket = playoffBracket(eight, 8, [q, s]);
    expect(bracket).toHaveLength(3);
    // an outcome for a SEMI-FINAL is not the final's
    expect(playoffChampion(bracket, [out("zz-s1", "zz-s4", 4, 0)])).toBeNull();
    expect(playoffChampion(bracket, [out("zz-s2", "zz-s1", 4, 0)])).toBe("zz-s2");
  });

  it("an unknown final has no champion even when outcomes are handed in", () => {
    const four = ["zz-s1", "zz-s2", "zz-s3", "zz-s4"];
    const bracket = playoffBracket(four, 4, []);
    expect(playoffChampion(bracket, [out("zz-s1", "zz-s2", 4, 0)])).toBeNull();
  });

  const four = ["zz-s1", "zz-s2", "zz-s3", "zz-s4"];
  const semis = [out("zz-s1", "zz-s4", 5, 0), out("zz-s2", "zz-s3", 5, 0)];

  it("is nobody while the final has no winner", () => {
    const bracket = playoffBracket(four, 4, [semis]);
    expect(playoffChampion(bracket, [])).toBeNull();
    expect(playoffChampion([], [])).toBeNull();
    expect(playoffChampion(playoffBracket(four, 4, []), [])).toBeNull();
  });

  it("is the winner of the final, found whichever way round its outcome names the clubs", () => {
    const bracket = playoffBracket(four, 4, [semis]);
    expect(playoffChampion(bracket, [out("zz-s1", "zz-s2", 4, 2)])).toBe("zz-s1");
    expect(playoffChampion(bracket, [out("zz-s2", "zz-s1", 4, 2)])).toBe("zz-s2");
  });

  it("ignores the outcome of any other meeting", () => {
    const bracket = playoffBracket(four, 4, [semis]);
    expect(playoffChampion(bracket, [out("zz-s3", "zz-s4", 6, 0)])).toBeNull();
    expect(playoffChampion(bracket, [out("zz-s3", "zz-s4", 6, 0), out("zz-s1", "zz-s2", 1, 3)])).toBe("zz-s2");
  });

  it("a level final waits for the recorded hole", () => {
    const bracket = playoffBracket(four, 4, [semis]);
    expect(playoffChampion(bracket, [out("zz-s1", "zz-s2", 3, 3)])).toBeNull();
    expect(playoffChampion(bracket, [out("zz-s1", "zz-s2", 3, 3, { holeWinner: "zz-s2" })])).toBe("zz-s2");
  });
});
