import { describe, it, expect } from "vitest";
import { runsOverWeeks } from "../runs-over-weeks";

const on = (type: string, playedOn = "") => ({ type, playedOn });
const BRACKET = on("Bracket Stage");
const STROKE = on("Stroke Play Round");
const base = { shape: "series", leaguePoints: "", attendanceMode: "everyone", published: true, rounds: [STROKE] };
/** Rounds of stroke play on these days. */
const played = (...days: string[]) => days.map((d) => on("Stroke Play Round", d));

describe("runsOverWeeks: the events that do not count against one tournament at a time", () => {
  it("a published knockout does not count: with its bracket, or with qualifying before it", () => {
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [BRACKET] })).toBe(true);
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [STROKE, BRACKET] })).toBe(true);
  });
  it("one still being set up is taken at its word, its bracket to come (ruling 14)", () => {
    const draft = { ...base, shape: "knockout", published: false };
    expect(runsOverWeeks({ ...draft, rounds: [] })).toBe(true);
    expect(runsOverWeeks({ ...draft, rounds: [STROKE] })).toBe(true);
    // CONTROL: only a knockout is. A medal being set up has its place.
    expect(runsOverWeeks({ ...draft, shape: "single" })).toBe(false);
    expect(runsOverWeeks({ ...draft, shape: "series" })).toBe(false);
  });
  it("a published knockout with no bracket in it is not one, and counts", () => {
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [] })).toBe(false);
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [STROKE] })).toBe(false);
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [on("Round Robin"), STROKE] })).toBe(false);
    // Unless it keeps a season as well: the table is its own reason.
    expect(runsOverWeeks({ ...base, shape: "knockout", rounds: [STROKE], leaguePoints: "match" })).toBe(true);
  });
  it("a knockout round does not make a medal or a cup a long event", () => {
    expect(runsOverWeeks({ ...base, rounds: [STROKE, BRACKET] })).toBe(false);
    expect(runsOverWeeks({ ...base, shape: "single", rounds: [] })).toBe(false);
  });
  it("a league table is a season whatever its rounds' days", () => {
    expect(runsOverWeeks({ ...base, leaguePoints: "10,8,6" })).toBe(true);
    expect(runsOverWeeks({ ...base, leaguePoints: "10,8,6", rounds: [] })).toBe(true);
    expect(runsOverWeeks({ ...base, leaguePoints: "  " })).toBe(false);
  });
  it("a weekly sign-up is one only where two rounds are more than seven days apart (ruling 15)", () => {
    for (const attendanceMode of ["opt-in", "opt-out", "captains"]) {
      const league = { ...base, attendanceMode };
      expect(runsOverWeeks({ ...league, rounds: played("2031-06-07") }), "one medal").toBe(false);
      expect(runsOverWeeks({ ...league, rounds: played("2031-06-07", "2031-06-14") }), "seven days").toBe(false);
      expect(runsOverWeeks({ ...league, rounds: played("2031-06-07", "2031-06-15") }), "eight days").toBe(true);
      expect(runsOverWeeks({ ...league, rounds: played("2031-06-21", "2031-06-07", "2031-06-14") }), "in any order").toBe(true);
      expect(runsOverWeeks({ ...league, rounds: played("2031-06-07", "") }), "a round with no day").toBe(false);
    }
    // CONTROL: the same days with nobody asked each week are a series of medals.
    expect(runsOverWeeks({ ...base, rounds: played("2031-06-07", "2031-06-28") })).toBe(false);
  });
  it("a medal, a stableford and a team cup still count (nothing in the schema says a cup runs over weeks)", () => {
    expect(runsOverWeeks({ ...base, shape: "single" })).toBe(false);
    expect(runsOverWeeks(base)).toBe(false);
    expect(runsOverWeeks({ ...base, rounds: [on("Team Session", "2031-06-07"), on("Team Session", "2031-06-08")] })).toBe(false);
  });
  it("the kind word alone changes nothing", () => {
    expect(runsOverWeeks({ ...base, playKind: "league" } as typeof base)).toBe(false);
  });
});
