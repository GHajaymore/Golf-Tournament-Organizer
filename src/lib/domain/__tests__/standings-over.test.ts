import { describe, it, expect } from "vitest";
import { everyRoundCounts, keepsASeason, standingsOverRefusal } from "../league-of";
import { isStandingsOverChoice, standingsOverFor, standingsOverForGap, STANDINGS_OVER_WORDS } from "../standings-over";

/**
 * ONE COMPETITION OR A SEASON (B152-c, QA ruling of 30 Nov 2026): the prefill, the stored answer and the one reader.
 * The table is worked from the add-rounds form's "Then" options (INTERVAL_OPTIONS: same day 0, next day 1, every week 7,
 * every fortnight 14), not from the function: a week or more between rounds is a season, anything shorter is one
 * competition (the answer the Rules of Golf give where the Committee has said nothing).
 */
describe("standingsOverFor: the cadence PREFILLS the question", () => {
  const TABLE: [number, "competition" | "season"][] = [
    [0, "competition"], // the same day: a two-round day
    [1, "competition"], // consecutive days: a weekend or a two-day championship
    [2, "competition"],
    [6, "competition"], // six days is still inside one week
    [7, "season"], // every week
    [14, "season"], // every fortnight
    [28, "season"],
  ];
  for (const [days, want] of TABLE) it(`${days} days between rounds is ${want}`, () => expect(standingsOverFor(days)).toBe(want));

  it("a gap that is not a number is one competition, never a crash", () => {
    expect(standingsOverFor(Number.NaN)).toBe("competition");
    expect(standingsOverFor(-3)).toBe("competition");
  });
});

describe("standingsOverForGap: a round added singly takes the gap to the round before it", () => {
  it("seven days or more is a season, fewer is one competition, either order", () => {
    expect(standingsOverForGap("2026-05-05", "2026-05-12")).toBe("season");
    expect(standingsOverForGap("2026-05-05", "2026-05-06")).toBe("competition");
    expect(standingsOverForGap("2026-05-12", "2026-05-05")).toBe("season");
  });
  it("a gap across a month and a daylight-saving change is counted in calendar days", () => {
    expect(standingsOverForGap("2026-03-28", "2026-04-04")).toBe("season");
    expect(standingsOverForGap("2026-10-24", "2026-10-31")).toBe("season");
  });
  it("a round with no day to judge by suggests nothing (the event stays unasked)", () => {
    expect(standingsOverForGap("", "2026-05-12")).toBeNull();
    expect(standingsOverForGap("2026-05-05", "")).toBeNull();
    expect(standingsOverForGap("soon", "2026-05-12")).toBeNull();
  });
});

describe("the stored answer and its one reader", () => {
  it("only the two choices are accepted at the boundary", () => {
    expect(isStandingsOverChoice("competition")).toBe(true);
    expect(isStandingsOverChoice("season")).toBe(true);
    for (const bad of ["", "league", "Competition", "everyone", null, undefined, 7]) expect(isStandingsOverChoice(bad), String(bad)).toBe(false);
  });
  it("everyRoundCounts is true for 'competition' only: never asked and a season keep the table", () => {
    expect(everyRoundCounts({ standingsOver: "competition" })).toBe(true);
    expect(everyRoundCounts({ standingsOver: "season" })).toBe(false);
    expect(everyRoundCounts({ standingsOver: "" })).toBe(false);
  });
  it("it reads the answer and NOTHING else: the kind word, a league table and a weekly sign-up change nothing", () => {
    const e = { standingsOver: "competition", playKind: "championship", leaguePoints: "", attendanceMode: "everyone" };
    expect(everyRoundCounts(e)).toBe(true);
    const other = { ...e, standingsOver: "season", playKind: "league", leaguePoints: "3-1-0", attendanceMode: "opt-in" };
    expect(everyRoundCounts(other)).toBe(false);
  });
});

describe("a league table or a weekly sign-up keeps a season", () => {
  it("is refused 'competition' where the press was, and offered 'season'", () => {
    const table = { leaguePoints: "3-1-0", attendanceMode: "everyone" };
    expect(keepsASeason(table)).toBe(true);
    expect(standingsOverRefusal("competition", table)).toMatch(/season/);
    expect(standingsOverRefusal("season", table)).toBe("");
  });
  it("a plain tournament may answer either", () => {
    const plain = { leaguePoints: "", attendanceMode: "everyone" };
    expect(keepsASeason(plain)).toBe(false);
    expect(standingsOverRefusal("competition", plain)).toBe("");
  });
  it("the words are the ruling's, and never say closed or bet", () => {
    const all = JSON.stringify(STANDINGS_OVER_WORDS);
    expect(all).toContain("Overall result");
    expect(all).toContain("A player who misses a round has no overall place.");
    expect(all).toContain("A player who misses a round stays in the table.");
    expect(all).not.toMatch(/closed|\bbet\b/i);
  });
});
