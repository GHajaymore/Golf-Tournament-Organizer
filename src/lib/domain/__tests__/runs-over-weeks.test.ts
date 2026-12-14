import { describe, it, expect } from "vitest";
import { runsOverWeeks } from "../runs-over-weeks";

const BRACKET = { type: "Bracket Stage" };
const STROKE = { type: "Stroke Play Round" };
const base = { shape: "series", leaguePoints: "", attendanceMode: "everyone", rounds: [STROKE] };

describe("runsOverWeeks: the events that do not count against one tournament at a time", () => {
  it("a knockout does not count: with its draw, with qualifying before it, or with no round chosen yet", () => {
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [BRACKET] })).toBe(true);
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [STROKE, BRACKET] })).toBe(true);
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [] })).toBe(true);
  });
  it("a knockout whose rounds are all something else is not one, and counts", () => {
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [STROKE] })).toBe(false);
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [{ type: "Round Robin" }, STROKE] })).toBe(false);
    // Unless it keeps a season as well: the table is its own reason.
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [STROKE], leaguePoints: "match" })).toBe(true);
  });
  it("a knockout round does not make a medal or a cup a long event", () => {
    expect(runsOverWeeks({ ...base, rounds: [STROKE, BRACKET] })).toBe(false);
    expect(runsOverWeeks({ ...base, shape: "single", rounds: [] })).toBe(false);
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
