import { describe, expect, it } from "vitest";
import { changeKind } from "../change-kind";
import {
  MATCH_WORKED_AGAIN,
  ROUND_COURSE_CHOSEN,
  ROUND_SCORED_WITHOUT,
  alreadyChosenRefusal,
  courseQuestion,
  matchOnRecord,
  matchWorkedAgainDetail,
  nothingToPutRightRefusal,
  otherRoundClosedRefusal,
  otherRoundsSideGamesRefusal,
  ownCardRefusal,
  playedAtWords,
  roundCourseChosenDetail,
  roundOnRecord,
  scoredWithoutDetail,
  standingOf,
  strokesOnRecord,
  yourMatchWords,
  yourStrokesWords,
  type CourseQuestionFacts,
} from "../course-put-right";
import type { HoleResult } from "../types";

/**
 * THE WORDS OF A ROUND'S COURSE CHOSEN AFTER IT WAS SCORED (the golf ruling, 19 Dec 2026), and the record they are read back from.
 * The sentences are the ruling's own.
 */
const FACTS: CourseQuestionFacts = {
  round: "Round 2",
  course: "zz Ardmore",
  tees: "White",
  gross: false,
  strokes: [{ name: "Ann", was: 21, now: 25 }, { name: "Ben", was: 10, now: 13 }],
  noIndex: [],
  matches: [],
  knockout: null,
  money: [],
  others: [],
};
const CHECK = "Check the course: to change it later you would have to clear Round 2's scores.";

/** Eighteen holes, all halved but the ones named. */
const holes = (won: Record<number, HoleResult>): HoleResult[] => Array.from({ length: 18 }, (_, i) => (i + 1 in won ? won[i + 1] : "H"));

describe("the question", () => {
  it("names the course and the tees, says who moves and by how much, and how it would be undone", () => {
    const q = courseQuestion(FACTS);
    expect(q.title).toBe("Was Round 2 played at zz Ardmore, White tees?");
    expect(q.strokes).toEqual({ title: "2 players' strokes change: Ann 21, now 25.", list: ["Ann 21, now 25", "Ben 10, now 13"] });
    expect(q.yes).toBe("Yes, use zz Ardmore");
    expect(q.lines).toEqual([
      "Handicap strokes are worked out again for that course, and net scores, points and places with them. The scores entered stay as they are.",
      CHECK,
    ]);
  });

  it("says one player in the singular, and nothing where nobody's strokes move", () => {
    expect(courseQuestion({ ...FACTS, strokes: FACTS.strokes.slice(0, 1) }).strokes?.title).toBe("1 player's strokes change: Ann 21, now 25.");
    expect(courseQuestion({ ...FACTS, strokes: [] }).strokes).toBeNull();
  });

  it("names the matches that change, the players with no index kept, the games settled and the rounds it reaches", () => {
    const { lines } = courseQuestion({
      ...FACTS,
      noIndex: ["Cal", "Dee"],
      matches: [{ a: "Ann", b: "Ben", was: standingOf(holes({}), 1), now: standingOf(holes({ 12: "A" }), 1) }],
      money: ["Round 2", "Round 3"],
      others: [{ round: "Round 3", gross: false }, { round: "Round 4", gross: true }],
    });
    expect(lines).toEqual([
      expect.stringContaining("worked out again for that course"),
      "No index was kept for Cal and Dee, so today's index is used.",
      "1 match result changes and needs approving again: Ann v Ben was all square, now Ann 1 up.",
      "Side games already settled in Round 2 and Round 3 are worked out again too, so what is left to pay can change.",
      "Round 3 was scored with no course too. Until you choose the course it was played on, it uses zz Ardmore's card and its strokes stay as they are.",
      "Round 4 was scored with no course too. Until you choose the course it was played on, it uses zz Ardmore's card.",
      CHECK,
    ]);
  });

  it("once the knockout has started, matches keep what they have, and a round of cards leaves the draw alone", () => {
    expect(courseQuestion({ ...FACTS, strokes: [], knockout: "matches" }).lines).toEqual([
      "Round 2's matches keep their results and their strokes, because the knockout has already started.",
      CHECK,
    ]);
    expect(courseQuestion({ ...FACTS, knockout: "cards" }).lines).toContain("The knockout draw stays as it is, because a tie has already been played.");
  });

  it("a gross round has no net result to move, and says so", () => {
    expect(courseQuestion({ ...FACTS, gross: true, strokes: [] }).lines).toEqual(["The scores entered stay as they are.", CHECK]);
    expect(courseQuestion({ ...FACTS, gross: true }).lines[0]).toContain("no result of it moves");
  });

  it("says the tees once", () => {
    expect(playedAtWords("zz Ardmore", "White")).toBe("zz Ardmore, White tees");
    expect(playedAtWords("zz Ardmore", "Ladies tees")).toBe("zz Ardmore, Ladies tees");
    expect(playedAtWords("zz Ardmore", null)).toBe("zz Ardmore");
  });
});

describe("a press that cannot be made", () => {
  it("says which round is in the way and what to do first", () => {
    expect(otherRoundClosedRefusal("Round 2", "Round 1")).toBe(
      "Round 2 is closed and was scored with no course too, so choosing Round 1's course would change its results. Untick “This round is finished” on Round 2 first.",
    );
    // Gross match play keeps its results at any course. What would change is its side-game money, so that is what is said.
    expect(otherRoundsSideGamesRefusal("Round 2", "Round 1", ["Birdie pot"])).toBe(
      "Round 2 is closed. Choosing Round 1's course would change Round 2's side-game money: Birdie pot. Untick “This round is finished” on Round 2 first.",
    );
    expect(otherRoundsSideGamesRefusal("Round 2", "Round 1", ["Birdie pot", "Low net", "Group 1 — Skins (Net)"])).toBe(
      "Round 2 is closed. Choosing Round 1's course would change Round 2's side-game money: Birdie pot, Low net and Group 1 — Skins (Net). Untick “This round is finished” on Round 2 first.",
    );
    expect(alreadyChosenRefusal("Round 1")).toBe("Round 1 already has its course. To change it, clear Round 1's scores first.");
    expect(ownCardRefusal("Round 1")).toBe("Round 1 is scored on the tournament's own scorecard, so there is no course to choose for it.");
    expect(nothingToPutRightRefusal("Round 1")).toBe("Round 1 has no scores waiting for a course. Choose its course on Rounds & formats as usual.");
  });
});

describe("how a match stands", () => {
  it("is said as a scorecard says it", () => {
    expect(standingOf(holes({}), 1)).toEqual({ ahead: null, text: "all square" });
    expect(standingOf(holes({ 12: "B" }), 1)).toEqual({ ahead: "B", text: "1 up" });
    const three = holes({ 1: "A", 2: "A", 3: "A" }).map((h, i) => (i < 16 ? h : null));
    expect(standingOf(three, 1)).toEqual({ ahead: "A", text: "3&2" });
    expect(standingOf(three.map((h, i) => (i < 12 ? h : null)), 1)).toEqual({ ahead: "A", text: "3 up after 12" });
    expect(standingOf(new Array<HoleResult>(18).fill(null), 1)).toEqual({ ahead: null, text: "no result yet" });
  });
});

describe("the record", () => {
  it("gives back the round, and every player's figure before and after, a plus handicap's too", () => {
    const line = roundCourseChosenDetail("Round 2", "St. Arden; North", "Back", [{ playerId: "p1", was: 21, now: 25 }, { playerId: "p2", was: -1, now: -2 }]);
    expect(roundOnRecord(line)).toBe("Round 2");
    expect([...strokesOnRecord(line)]).toEqual([["p1", { was: 21, now: 25 }], ["p2", { was: -1, now: -2 }]]);
    expect([...strokesOnRecord(roundCourseChosenDetail("Round 2", "zz Ardmore", "White", []))]).toEqual([]);
    expect(roundOnRecord(scoredWithoutDetail("Round 2"))).toBe("Round 2");
  });

  it("gives back a match, its two sides and how it stood, for two players and for two pairs", () => {
    for (const [a, b] of [["p1", "p2"], ["p1 & p3", "p2 & p4"]]) {
      const line = matchWorkedAgainDetail(a, b, standingOf(holes({}), 1), standingOf(holes({ 12: "A" }), 1), "zz Ardmore", "White");
      expect(matchOnRecord(line)).toEqual({ a, b, was: "all square", now: `${a} 1 up` });
    }
    expect(matchOnRecord("Approved by organizer")).toBeNull();
  });

  it("is listed under a heading of its own kind, never Other", () => {
    expect([ROUND_COURSE_CHOSEN, ROUND_SCORED_WITHOUT, MATCH_WORKED_AGAIN].map(changeKind)).toEqual(["Rounds", "Rounds", "Scores & results"]);
  });
});

describe("what a player is told", () => {
  it("his strokes, in the words his club uses for whoever runs the day", () => {
    expect(yourStrokesWords("Round 2", 21, 25, "committee")).toBe(
      "The committee has now chosen the course for Round 2, so your handicap strokes were worked out again: 25, not 21. The scores you entered have not changed.",
    );
  });

  it("his match, with whoever is ahead", () => {
    const told = (now: string, sides: [string, string] = ["Ann", "Ben"]) => yourMatchWords("all square", now, sides).split("; now ")[1];
    expect(told("Ann 1 up")).toBe("Ann is 1 up. Check it and approve it.");
    expect(told("Ben 3&2")).toBe("Ben won 3&2. Check it and approve it.");
    expect(told("Ann & Cal 2 up after 12", ["Ann & Cal", "Ben & Dee"])).toBe("Ann & Cal are 2 up after 12. Check it and approve it.");
    expect(told("all square")).toBe("it is all square. Check it and approve it.");
  });
});
