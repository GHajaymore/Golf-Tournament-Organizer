import { describe, it, expect } from "vitest";
import { everyRoundCounts, keepsASeason, standingsOverRefusal } from "../league-of";
import { isStandingsOverChoice, standingsOverAsked, standingsOverFor, standingsOverForGap, standingsOverMatters, STANDINGS_OVER_WORDS } from "../standings-over";
import { matchesAndCards, type AskedRound } from "../overall-rounds";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StandingsOverPick } from "@/components/rounds/StandingsOverPick";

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

describe("where the answer changes the result, it is shown and asked", () => {
  // Each round as the Rounds screen saves it. Match points and cards have no joint total, so one competition is the last round's
  // and a season is most rounds' (rulings of 13 and 14 Dec 2026). A Stableford round missed costs the place or does not (30 Nov).
  const round = (type: string, format: string): AskedRound => ({ type, format, scoringBasis: "net" });
  const medal = round("Stroke Play Round", "Stroke Play");
  const stableford = round("Stroke Play Round", "Stableford");
  const scramble = round("Stroke Play Round", "Scramble");
  const singles = round("Round Robin", "Match Play");
  const pairs = round("Round Robin", "Four-Ball");
  const knockout = round("Bracket Stage", "Match Play");
  const session = round("Team Session", "Match Play");

  it.each<[string, AskedRound[], boolean]>([
    ["a medal and a night of matches", [medal, singles], true],
    ["matches and a medal night", [singles, singles, medal], true],
    ["matches and a Stableford", [singles, stableford], true],
    ["two rounds of Stableford", [stableford, stableford], true],
    ["a Stableford and a medal", [stableford, medal], true],
    ["two medals: their total either way", [medal, medal], false],
    ["matches alone", [singles, singles], false],
    ["one round", [stableford], false],
    ["pairs' matches place no player, so the medal is the result either way", [medal, pairs], false],
    ["a scramble places no player either", [singles, scramble], false],
    ["a knockout decides its own", [medal, singles, knockout], false],
    ["and so does a team cup", [session, medal, singles], false],
  ])("shown for %s: %j is %s", (_, rounds, want) => expect(standingsOverMatters(rounds)).toBe(want));

  it.each<[string, AskedRound[], AskedRound[], boolean]>([
    ["a night of matches added to a medal", [medal], [singles], true],
    ["a medal added to matches", [singles, singles], [medal], true],
    ["a second Stableford", [stableford], [stableford], true],
    ["two Stablefords at once", [], [stableford, stableford], true],
    ["one Stableford, the first round", [], [stableford], false],
    ["a medal added to a Stableford, as before", [stableford], [medal], false],
    ["a medal added to a medal", [medal], [medal], false],
    ["a scramble added to matches", [singles], [scramble], false],
    ["a knockout added to a medal and matches", [medal, singles], [knockout], false],
  ])("asked when adding %s", (_, already, added, want) => expect(standingsOverAsked(already, added)).toBe(want));

  it("the choice says which of the two wins where there are both, and nothing of it where there are not", () => {
    const drawn = (rounds: AskedRound[]) =>
      renderToStaticMarkup(createElement(StandingsOverPick, { value: "", onChange: () => {}, mixed: matchesAndCards(rounds), seasonOnly: false, disabled: false, name: "zz" }));
    expect(drawn([medal, singles])).toContain("In one competition, the last of them to be played decides who wins. In a season, the way most of the rounds are scored decides it.");
    expect(drawn([stableford, stableford])).toContain("A player who misses a round has no overall place.");
    expect(drawn([stableford, stableford])).not.toContain("decides who wins");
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
