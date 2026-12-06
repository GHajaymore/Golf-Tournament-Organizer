import { describe, it, expect } from "vitest";
import { runsOverWeeks } from "../runs-over-weeks";

const base = { shape: "series", leaguePoints: "", attendanceMode: "everyone" };

describe("runsOverWeeks: the events that do not count against one tournament at a time", () => {
  it("a knockout does not count", () => {
    expect(runsOverWeeks({ ...base, shape: "knockout" })).toBe(true);
  });
  it("a league does not count, by its table or by its weekly sign-up", () => {
    expect(runsOverWeeks({ ...base, leaguePoints: "10,8,6" })).toBe(true);
    expect(runsOverWeeks({ ...base, attendanceMode: "opt-out" })).toBe(true);
    expect(runsOverWeeks({ ...base, attendanceMode: "captains" })).toBe(true);
  });
  it("a medal, a stableford and a team cup still count (nothing in the schema says a cup runs over weeks)", () => {
    expect(runsOverWeeks({ ...base, shape: "single" })).toBe(false);
    expect(runsOverWeeks(base)).toBe(false);
    expect(runsOverWeeks({ ...base, shape: "series", leaguePoints: "  " })).toBe(false);
  });
  it("the kind word alone changes nothing", () => {
    expect(runsOverWeeks({ ...base, playKind: "league" } as typeof base)).toBe(false);
  });
});
