import { describe, expect, it } from "vitest";
import { changeKind } from "../change-kind";
import {
  MATCH_WORKED_AGAIN,
  NO_LONGER_IN_DISPUTE,
  ROUND_COURSE_CHOSEN,
  ROUND_SCORED_WITHOUT,
  alreadyChosenRefusal,
  cardStillNeededRefusal,
  courseQuestion,
  disputeEnded,
  matchLeft,
  matchOfItsRoundSideGamesRefusal,
  matchOnRecord,
  matchWorkedAgainDetail,
  nothingToPutRightRefusal,
  otherRoundClosedRefusal,
  otherRoundsSideGamesRefusal,
  ownCardRefusal,
  playedAtWords,
  playersMatchSideGamesRefusal,
  removingSideGamesRefusal,
  roundCourseChosenDetail,
  roundOnRecord,
  scoredWithoutDetail,
  standingOf,
  strokesOnRecord,
  typedCardSideGamesRefusal,
  yourMatchWords,
  yourStrokesWords,
  type CourseQuestionFacts,
  type MatchLeft,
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
  flightTees: [],
  matches: [],
  knockout: null,
  money: [],
  others: [],
};
const CHECK = "Check the course: to change it later you would have to clear Round 2's scores.";

/** Eighteen holes, all halved but the ones named. */
const holes = (won: Record<number, HoleResult>): HoleResult[] => Array.from({ length: 18 }, (_, i) => (i + 1 in won ? won[i + 1] : "H"));
/** B ahead by this many after sixteen holes, with two to play: three is won 3&2, and two is not over. */
const AFTER_16 = (by: number): HoleResult[] => Array.from({ length: 18 }, (_, i) => (i > 15 ? null : i < by ? "B" : "H"));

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
      matches: [{ a: "Ann", b: "Ben", was: standingOf(holes({}), 1), now: standingOf(holes({ 12: "A" }), 1), left: "approve" }],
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

  it("names the tees today's flights give, each set once, after the sentence on strokes, and says how to leave the round alone", () => {
    const said = (flightTees: CourseQuestionFacts["flightTees"]) => courseQuestion({ ...FACTS, noIndex: ["Dee"], flightTees }).lines.slice(1, -1);
    const dee = "No index was kept for Dee, so today's index is used.";
    const [cal, eve, ann] = [{ name: "Cal", tees: "Red" }, { name: "Eve", tees: "Red" }, { name: "Ann", tees: "Red" }];
    expect(said([cal, eve])).toEqual([
      "The flights for Round 2 were not kept, so today's flights decide the tees: Red for Cal and Eve. If that is not where they played from, choose Not now.",
      dee,
    ]);
    expect(said([cal])[0]).toBe(
      "The flights for Round 2 were not kept, so today's flights decide the tees: Red for Cal. If that is not where Cal played from, choose Not now.",
    );
    expect(said([{ ...cal, tees: "White" }, { ...eve, tees: "Yellow" }, { ...ann, tees: "Yellow" }])[0]).toContain("decide the tees: White for Cal, Yellow for Eve and Ann. If that");
    expect(said([])).toEqual([dee]);
  });

  it("says of each match what is left to do on it: approve it, settle it, nothing, or play on, and where its dispute is over", () => {
    const [level, up] = [standingOf(holes({}), 1), standingOf(holes({ 12: "A" }), 1)];
    const [won, under] = [standingOf(AFTER_16(3), 1), standingOf(AFTER_16(2), 1)];
    const { lines } = courseQuestion({
      ...FACTS,
      matches: [
        { a: "Ann", b: "Ben", was: won, now: under, left: "playOn" },
        { a: "Cal", b: "Dee", was: level, now: up, left: "dispute" },
        { a: "Eve", b: "Fay", was: level, now: up, left: "approve" },
        { a: "Gil", b: "Hal", was: won, now: under, left: "conceded" },
        { a: "Ivy", b: "Jon", was: won, now: under, left: "undisputed" },
      ],
    });
    expect(lines.slice(1, -1)).toEqual([
      "1 match result changes and needs approving again: Eve v Fay was all square, now Eve 1 up.",
      "1 match result changes and is still in dispute: Cal v Dee was all square, now Cal 1 up. To be settled on Score entry.",
      "1 conceded match changes, and the concession stands: Gil v Hal was Hal 3&2, now Hal 2 up after 16.",
      "1 match in dispute is no longer won: Ivy v Jon was Jon 3&2, now Jon 2 up after 16. It is under way and no longer in dispute. The players play on, or one side concedes.",
      "1 match changes and is not over: Ann v Ben was Ben 3&2, now Ben 2 up after 16. The players play on, or one side concedes.",
    ]);
    const two = (left: MatchLeft) =>
      courseQuestion({ ...FACTS, matches: [{ a: "Ann", b: "Ben", was: won, now: under, left }, { a: "Cal", b: "Dee", was: won, now: under, left }] }).lines[1].split(":")[0];
    expect((["approve", "dispute", "conceded", "undisputed", "playOn"] as const).map(two)).toEqual([
      "2 match results change and need approving again",
      "2 match results change and are still in dispute",
      "2 conceded matches change, and the concessions stand",
      "2 matches in dispute are no longer won",
      "2 matches change and are not over",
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

describe("the same money, at the other doors that give a closed round a card", () => {
  const pot = ["Birdie pot"];
  it("a match of the closed round itself is told to choose its own course afterwards, and a player to ask an Organizer", () => {
    expect(matchOfItsRoundSideGamesRefusal("Round 2", pot)).toBe(
      "Round 2 is closed. Choosing this match's course would change Round 2's side-game money: Birdie pot. Untick “This round is finished” on Round 2 first, then choose this match's course.",
    );
    expect(playersMatchSideGamesRefusal("Round 2", pot)).toBe(
      "Round 2 is closed. Choosing this match's course would change Round 2's side-game money: Birdie pot. Ask an Organizer to untick “This round is finished” on Round 2, then choose the course again.",
    );
  });

  it("a card typed at Score entry was not saved, and a course leaving the list is still there", () => {
    expect(typedCardSideGamesRefusal("Round 2", pot)).toBe(
      "Round 2 is closed. This card would change Round 2's side-game money: Birdie pot. The card was not saved. Untick “This round is finished” on Round 2 first, then save the card again.",
    );
    const zzCup = { name: "zz Cup", completed: false, archived: false };
    expect(removingSideGamesRefusal("Round 2", zzCup, pot)).toBe(
      "Round 2 of zz Cup is closed. Removing this course would change its side-game money: Birdie pot. Nothing was removed. Untick “This round is finished” on Round 2 first, then remove the course.",
    );
    expect(removingSideGamesRefusal("Round 2", { ...zzCup, completed: true }, pot), "a completed tournament is reopened, and no round of it is named").toBe(
      "zz Cup is completed. Removing this course would change its side-game money: Birdie pot. Nothing was removed. An Organizer can reopen it on the dashboard first.",
    );
    for (const completed of [false, true]) {
      expect(removingSideGamesRefusal("Round 2", { ...zzCup, completed, archived: true }, pot), "an archived one cannot be reopened, completed or not").toBe(
        "zz Cup is archived. Removing this course would change its side-game money: Birdie pot. Nothing was removed. You can rename the course instead.",
      );
    }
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

  it("and what is left to do on it: only a match that is over is approved, and a dispute is settled first", () => {
    const left = (by: number, scoreStatus = "pending", forfeitedBy = "", ended = false) => matchLeft({ holes: AFTER_16(by), scoreStatus, forfeitedBy }, 1, ended);
    expect([left(3), left(2), left(2, "pending", "a"), left(3, "disputed"), left(2, "disputed", "a")]).toEqual(["approve", "playOn", "conceded", "dispute", "dispute"]);
    expect(matchLeft({ holes: holes({}), scoreStatus: "pending", forfeitedBy: "" }, 1, false), "halved, and over").toBe("approve");
    expect(left(2, "pending", "", true), "its dispute went with its result").toBe("undisputed");
    expect([disputeEnded("disputed", "pending"), disputeEnded("disputed", "disputed"), disputeEnded("disputed", undefined), disputeEnded("pending", "pending")]).toEqual([true, false, false, false]);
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
      const line = (ended: boolean) => matchWorkedAgainDetail(a, b, standingOf(holes({}), 1), standingOf(holes({ 12: "A" }), 1), "zz Ardmore", "White", ended);
      expect(matchOnRecord(line(false))).toEqual({ a, b, was: "all square", now: `${a} 1 up`, ended: false });
      expect(matchOnRecord(line(true)), "and that its dispute ended").toEqual({ a, b, was: "all square", now: `${a} 1 up`, ended: true });
      expect(line(true)).toBe(`${line(false)} ${NO_LONGER_IN_DISPUTE}`);
    }
    expect(matchOnRecord("Approved by organizer")).toBeNull();
  });

  it("is listed under a heading of its own kind, never Other", () => {
    expect([ROUND_COURSE_CHOSEN, ROUND_SCORED_WITHOUT, MATCH_WORKED_AGAIN].map(changeKind)).toEqual(["Rounds", "Rounds", "Scores & results"]);
  });
});

/**
 * A course's card emptied under a published round still to be played on it (golf rulings, 24 Dec 2026, batch b, 1, and sheet t, 2b). Each
 * sentence is typed out from the ruling. She typed nothing at the directory's door and it has no boxes, so nothing is to be "put back".
 */
describe("a round still to be played needs the course's card", () => {
  const said = (door: "editor" | "directory", taken: "index" | "both" | "par", count: number) =>
    cardStillNeededRefusal({ door, taken, count, round: "Round 2", tournament: "zz-Spring Cup", course: "zz-Fairhaven" });

  it("the editor's Save, one round: what was emptied is to be put back, and only that", () => {
    const starts = "Not saved. Round 2 of zz-Spring Cup is still to be played at zz-Fairhaven and needs";
    const ends = "for every hole, or choose another course for Round 2 on Rounds & formats first.";
    expect(said("editor", "index", 1)).toBe(`${starts} its stroke index. Put the stroke index back ${ends}`);
    expect(said("editor", "both", 1)).toBe(`${starts} its par and stroke index. Put them back ${ends}`);
    expect(said("editor", "par", 1)).toBe(`${starts} its par. Put the par back ${ends}`);
  });

  it("the editor's Save, three rounds: they are counted, and the first is named", () => {
    const starts = "Not saved. 3 rounds are still to be played at zz-Fairhaven, starting with Round 2 of zz-Spring Cup, and need";
    const ends = "for every hole, or choose another course for each of them on Rounds & formats first.";
    expect(said("editor", "index", 3)).toBe(`${starts} its stroke index. Put the stroke index back ${ends}`);
    expect(said("editor", "both", 3)).toBe(`${starts} its par and stroke index. Put them back ${ends}`);
    expect(said("editor", "par", 3)).toBe(`${starts} its par. Put the par back ${ends}`);
  });

  it("Take the directory's card, one round and three: it was not taken, and the card is to be left as it is", () => {
    const one = "Not taken. Round 2 of zz-Spring Cup is still to be played at zz-Fairhaven and needs";
    const three = "Not taken. 3 rounds are still to be played at zz-Fairhaven, starting with Round 2 of zz-Spring Cup, and need";
    const leave = "which the directory's card does not have. Leave the card as it is, or choose another course for";
    expect(said("directory", "index", 1)).toBe(`${one} its stroke index, ${leave} Round 2 on Rounds & formats first.`);
    expect(said("directory", "both", 1)).toBe(`${one} its par and stroke index, ${leave} Round 2 on Rounds & formats first.`);
    expect(said("directory", "par", 1)).toBe(`${one} its par, ${leave} Round 2 on Rounds & formats first.`);
    expect(said("directory", "index", 3)).toBe(`${three} its stroke index, ${leave} each of them on Rounds & formats first.`);
  });
});

describe("what a player is told", () => {
  it("his strokes, in the words his club uses for whoever runs the day", () => {
    expect(yourStrokesWords("Round 2", 21, 25, "committee")).toBe(
      "The committee has now chosen the course for Round 2, so your handicap strokes were worked out again: 25, not 21. The scores you entered have not changed.",
    );
  });

  it("his match, with whoever is ahead", () => {
    const told = (now: string, sides: [string, string] = ["Ann", "Ben"]) => yourMatchWords("all square", now, sides, "approve").split("; now ")[1];
    expect(told("Ann 1 up")).toBe("Ann is 1 up. Check it and approve it.");
    expect(told("Ben 3&2")).toBe("Ben won 3&2. Check it and approve it.");
    expect(told("Ann & Cal 2 up after 12", ["Ann & Cal", "Ben & Dee"])).toBe("Ann & Cal are 2 up after 12. Check it and approve it.");
    expect(told("all square")).toBe("it is all square. Check it and approve it.");
  });

  it("and he is never told to approve a match in dispute, conceded or not over", () => {
    const told = (left: MatchLeft) => yourMatchWords("Ben 3&2", "Ben 2 up after 16", ["Ann", "Ben"], left).split("after 16. ")[1];
    expect([told("dispute"), told("conceded"), told("undisputed"), told("playOn")]).toEqual([
      "It is in dispute until it is settled.",
      "The concession stands.",
      "It is no longer won, so it is under way and no longer in dispute. Play on, or one side concedes.",
      "It is not over: play on, or one side concedes.",
    ]);
  });
});
