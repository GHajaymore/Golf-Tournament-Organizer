import { describe, it, expect } from "vitest";
import {
  CHAMPION_CONFIRM_AGAIN,
  CONTEST_CONFIRM_AGAIN,
  CONTEST_WINNERS,
  PLAYER_DISQUALIFIED,
  contestTakenBackDetail,
  contestsTakenBack,
  measuredGoesBack,
  measuredHeldWords,
  disqualifyNoteWords,
  PRIZE_CONFIRM_AGAIN,
  TOURNAMENT_REOPENED,
  MATCH_CLEARED,
  championTakenBackDetail,
  confirmAgainWords,
  prizeTakenBackDetail,
  roundReopened,
  scoresDecideThePrize,
  takenBackFrom,
  takenBackPrizeNotes,
} from "../confirm-again";
import { looksLikeSkillPrize } from "../one-prize";
import { changeKind } from "../change-kind";
import { noResult } from "../clear-scores";
import { readSource } from "@/lib/__tests__/source";

/** The line an award leaves when its result is reopened (fix group 5, U1): what is written is what is read back. */

const names = new Map([["zz1", "Zz Ada"], ["zz2", "Zz Bo"]]);
const nameOf = (id: string) => names.get(id);

describe("the line on the record and the note on the screen are one sentence", () => {
  it("a prize: written, read back, said with the name", () => {
    const line = prizeTakenBackDetail("Best net", "zz2", TOURNAMENT_REOPENED);
    expect(line).toBe("Best net: zz2, until the tournament was reopened. Confirm the winner again.");
    expect(takenBackFrom(line, "Best net")).toEqual({ who: "zz2", cause: "the tournament was reopened" });
    expect(takenBackPrizeNotes([{ id: "p", category: "Best net", winnerId: null }], [line], nameOf).get("p")).toBe(
      "Was Zz Bo until the tournament was reopened. Confirm the winner again.",
    );
  });

  it("a category with a colon in it, and a champion's own words, come back whole", () => {
    expect(takenBackFrom(prizeTakenBackDetail("Flight A: winner", "zz1", roundReopened("Round 2")), "Flight A: winner")).toEqual({ who: "zz1", cause: "Round 2 was reopened" });
    const cup = takenBackFrom(championTakenBackDetail("Zz Oakmere 6½–3½", TOURNAMENT_REOPENED));
    expect(cup?.who).toBe("Zz Oakmere 6½–3½");
    expect(confirmAgainWords(cup!.who, cup!.cause)).toBe("Was Zz Oakmere 6½–3½ until the tournament was reopened. Confirm the winner again.");
  });

  it("CONTROL: another prize's line, or another sentence, is not this prize's", () => {
    expect(takenBackFrom(prizeTakenBackDetail("Best gross", "zz1", MATCH_CLEARED), "Best net")).toBeNull();
    expect(takenBackFrom("Best net: 250", "Best net")).toBeNull();
  });
});

describe("the note is for a prize that stands empty", () => {
  const line = prizeTakenBackDetail("Best net", "zz2", TOURNAMENT_REOPENED);
  it("a prize awarded again says nothing", () => {
    expect(takenBackPrizeNotes([{ id: "p", category: "Best net", winnerId: "zz1" }], [line], nameOf).size).toBe(0);
  });
  it("the newest line is the one said", () => {
    const newer = prizeTakenBackDetail("Best net", "zz1", roundReopened("Round 1"));
    expect(takenBackPrizeNotes([{ id: "p", category: "Best net", winnerId: null }], [newer, line], nameOf).get("p")).toBe("Was Zz Ada until Round 1 was reopened. Confirm the winner again.");
  });
  it("two lines of one name cannot be told apart, and a winner who has left has no name: neither guesses", () => {
    const said = "Was awarded until the tournament was reopened. Confirm the winner again.";
    const two = [{ id: "p", category: "Best net", winnerId: null }, { id: "q", category: "Best net", winnerId: null }];
    expect([...takenBackPrizeNotes(two, [line], nameOf).values()]).toEqual([said, said]);
    expect(takenBackPrizeNotes([two[0]], [line], () => undefined).get("p")).toBe(said);
  });
});

/**
 * A DISQUALIFIED WINNER (G3, 13 Dec 2026; Golf Product Lead). Nearest the pin is the Committee's term, not a Rule of Golf,
 * so the app takes his name off it and names nobody. Ann holds it; Bea, Cat and Dot played too.
 */
describe("a prize that was measured moves only on its own winner's disqualification", () => {
  it("his, never another's; reinstated, only what was given to somebody else meanwhile", () => {
    expect(measuredGoesBack({ disqualified: "ann" }, ["ann"], false), "Ann disqualified").toBe(true);
    expect(measuredGoesBack({ disqualified: "cat" }, ["ann"], false), "Cat disqualified: the tape has not moved").toBe(false);
    expect(measuredGoesBack({ disqualified: "ann" }, ["ann", "bea"], false), "shared: Bea is not handed the whole of it").toBe(true);
    expect(measuredGoesBack({ reinstated: "ann" }, ["bea"], true), "given to Bea while Ann was out").toBe(true);
    expect(measuredGoesBack({ reinstated: "ann" }, ["bea"], false), "Bea's own, never Ann's").toBe(false);
    expect(measuredGoesBack({ reinstated: "ann" }, ["ann"], true), "the Committee had confirmed Ann again").toBe(false);
    expect(measuredGoesBack({ reinstated: "ann" }, [], true), "still empty: it stays empty").toBe(false);
  });

  const pin = { id: "k1", title: "Nearest the pin" };
  const taken = { matchId: "k1", action: CONTEST_CONFIRM_AGAIN, detail: contestTakenBackDetail("Nearest the pin", ["zz1"], PLAYER_DISQUALIFIED) };
  it("the note on the contest, until the Committee answers it", () => {
    expect(contestsTakenBack([pin], [taken], nameOf).get("k1")).toBe("Was Zz Ada until a player was disqualified. Confirm the winner again.");
    const answered = { matchId: "k1", action: CONTEST_WINNERS, detail: "Nearest the pin: nobody won it" };
    expect(contestsTakenBack([pin], [answered, taken], nameOf).size, "answered since").toBe(0);
    expect(contestsTakenBack([pin], [taken, answered], nameOf).size, "taken back after that answer").toBe(1);
    expect(contestsTakenBack([{ id: "k2", title: "Nearest the pin" }], [taken], nameOf).size, "another hole's, of the same name").toBe(0);
  });
  it("two who shared it are both named", () => {
    const both = { ...taken, detail: contestTakenBackDetail("Nearest the pin", ["zz1", "zz2"], PLAYER_DISQUALIFIED) };
    expect(contestsTakenBack([pin], [both], nameOf).get("k1")).toBe("Was Zz Ada and Zz Bo until a player was disqualified. Confirm the winner again.");
  });
  it("said before he is disqualified, and of a stake only where there is one", () => {
    expect(measuredHeldWords("Zz Ada", [{ what: "Nearest the pin", pot: true }])).toBe(
      "Zz Ada is the recorded winner of Nearest the pin. It will wait for you to confirm the winner again. His stake stays in the pot.",
    );
    expect(measuredHeldWords("Zz Ada", [{ what: "Nearest the pin", pot: false }, { what: "Longest drive", pot: false }])).toBe(
      "Zz Ada is the recorded winner of Nearest the pin and Longest drive. They will wait for you to confirm the winner again.",
    );
    expect(measuredHeldWords("Zz Ada", [])).toBe("");
    // The press says it in a competition and in a season, after the sentence each has of its own.
    const holds = measuredHeldWords("Zz Ada", [{ what: "Nearest the pin", pot: false }]);
    expect(disqualifyNoteWords("Zz Ada", "", holds)).toBe(`Zz Ada will show as DQ with no place. ${holds}`);
    expect(disqualifyNoteWords("Zz Ada", "This takes Zz Ada out of every week.", holds)).toBe(`This takes Zz Ada out of every week. ${holds}`);
    expect(disqualifyNoteWords("Zz Ada", "This takes Zz Ada out of every week.")).toBe("This takes Zz Ada out of every week.");
    expect(readSource("src/components/DisqualifyPanel.tsx")).toContain("disqualifyNoteWords(chosen.name, wholeSeason, chosen.holds)");
  });
});

describe("what a corrected card can move", () => {
  it("every placing prize and the twos, never what was measured on the course", () => {
    for (const c of ["Winner", "Best net", "Flight A winner", "Twos", "Day two winner"]) expect(scoresDecideThePrize(c), c).toBe(true);
    for (const c of ["Nearest the pin, hole 7", "KP #4", "Longest drive", "Long drive"]) expect(scoresDecideThePrize(c), c).toBe(false);
  });
  it("CONTROL: the twos are still a skill prize, as every measured one is", () => {
    for (const c of ["Twos", "Hole in one", "Nearest the pin", "Longest putt"]) expect(looksLikeSkillPrize(c), c).toBe(true);
    expect(looksLikeSkillPrize("Day two winner")).toBe(false);
  });
});

it("both lines have a heading in Recent changes", () => {
  expect(changeKind(PRIZE_CONFIRM_AGAIN)).toBe("Money");
  expect(changeKind(CONTEST_CONFIRM_AGAIN)).toBe("Money");
  expect(changeKind(CHAMPION_CONFIRM_AGAIN)).toBe("Scores & results");
});

it("a match with no result holds no hole, no concession and nobody's word for it (Rule 3.2b)", () => {
  expect(noResult(9)).toEqual({ holes: JSON.stringify(new Array(9).fill(null)), resultOnly: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending", scoredAt: null, confirmedById: null, confirmedBy: "", attestedBy: "[]", under: "" });
});
