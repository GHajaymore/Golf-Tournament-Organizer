import { describe, expect, it } from "vitest";
import {
  ABSENT_PAIR_ANSWERS,
  ABSENT_PAIR_LABEL,
  BOTH_ABSENT,
  absenceOf,
  absenceWords,
  absenceWritten,
  absentPairAnswerFor,
  absentPairChanged,
  absentPairNow,
  bothPairsAbsent,
  halvedByAbsence,
  holesWerePlayed,
  matchIsDone,
  weeksUpToTheLastOver,
  type AbsentPairAnswer,
} from "../absent-pair";
import { finishedPairingPoints, forfeitPoints, leagueHolesRuleFor, pairingWinner, unopposedPoints, type LeaguePointsSystem } from "../league-meeting";
import { MATCH_ENDINGS_FROM, type CompletedOn } from "../rule-dates";
import { teamMatchPairingFromRow } from "../team-match-standings";
import { noPairWords, restingClub, sitsOutWords, unopposedPairs } from "../league-draw";
import { cleanAbsentPair } from "../league-payload";
import { readResultOnly } from "../result-only";
import type { HoleResult } from "../types";
import { pairingCard } from "@/lib/__tests__/pairing-card";

/**
 * WHAT A PAIR THAT DID NOT TURN UP COSTS, and what one with nobody to play wins (rulings 7 and 10, 14 Dec 2026).
 *
 * Worked from the Rules, never from the code. A side that does not start loses its match (Rule 5.3a). Nothing was played,
 * so every hole of the WEEK goes to the pair that came: nine in a nine-hole week, eighteen in an eighteen. Under holes and
 * the match it has the match too, worth two here. A Nassau is the front, the back and the whole over eighteen holes, three
 * points; a nine-hole week has only the whole, one. Halved, each side takes exactly half of the same.
 */
const SYSTEMS: LeaguePointsSystem[] = ["match", "holes", "holes-and-match", "nassau"];
const BY_HAND: Array<[AbsentPairAnswer, number, Record<LeaguePointsSystem, [number, number]>]> = [
  ["loses", 18, { match: [0, 1], holes: [0, 18], "holes-and-match": [0, 20], nassau: [0, 3] }],
  ["loses", 9, { match: [0, 1], holes: [0, 9], "holes-and-match": [0, 11], nassau: [0, 1] }],
  ["halve", 18, { match: [0.5, 0.5], holes: [9, 9], "holes-and-match": [10, 10], nassau: [1.5, 1.5] }],
  ["halve", 9, { match: [0.5, 0.5], holes: [4.5, 4.5], "holes-and-match": [5.5, 5.5], nassau: [0.5, 0.5] }],
  ["later", 18, { match: [0, 0], holes: [0, 0], "holes-and-match": [0, 0], nassau: [0, 0] }],
  ["later", 9, { match: [0, 0], holes: [0, 0], "holes-and-match": [0, 0], nassau: [0, 0] }],
];

/** The match as it is stored for an absence, read back as a table reads it. Side A is the pair that is missing. */
function worth(absent: string, answer: AbsentPairAnswer, weekHoles: number, system: LeaguePointsSystem) {
  const row = absenceWritten(absent, answer, weekHoles);
  const holes = JSON.parse(row.holes) as HoleResult[];
  expect(holes).toHaveLength(weekHoles);
  return finishedPairingPoints(
    pairingCard(holes, { weekHoles, forfeitedBy: row.forfeitedBy === "a" ? "A" : row.forfeitedBy === "b" ? "B" : null, resultOnly: readResultOnly(row) }),
    system,
    2,
  );
}

const IN_PLAY: CompletedOn = { status: "live", completedAt: null };
const completedOn = (at: string | Date): CompletedOn => ({ status: "completed", completedAt: new Date(at) });
/** Pair A did not turn up and lost, and `holes` are what a phone sent since, read as the pairs' table reads them. */
const sentSince = (holes: HoleResult[], event: CompletedOn, over = {}) =>
  teamMatchPairingFromRow(
    { teamAId: "a", teamBId: "b", ...absenceWritten("a", "loses", holes.length), holes: JSON.stringify(holes), ...over },
    { wentOff: 1, roundClosed: false, rule: leagueHolesRuleFor(event), weekHoles: holes.length, event },
  );

describe("a pair that did not turn up", () => {
  for (const [answer, holes, want] of BY_HAND) {
    it.each(SYSTEMS)(`${ABSENT_PAIR_LABEL[answer]}, ${holes} holes, %s`, (system) => {
      expect(worth("a", answer, holes, system)).toEqual(want[system]);
      expect(worth("b", answer, holes, system)).toEqual([...want[system]].reverse());
      expect(worth(BOTH_ABSENT, answer, holes, system), "neither pair came").toEqual([0, 0]);
    });
  }
  it("is worth the same as a match conceded before play, and as one with nobody put up", () => {
    for (const weekHoles of [9, 18]) {
      for (const system of SYSTEMS) {
        const conceded = forfeitPoints({ holes: [], startHole: 1, rule: "to-the-closeout", resultOnly: null }, weekHoles, system, "A", 2);
        expect(worth("a", "loses", weekHoles, system)).toEqual(conceded);
        expect(unopposedPoints(weekHoles, system, 2)).toBe(conceded[1]);
      }
    }
  });
  /**
   * It is marked before a hole is played (`markAbsentPair`), so whatever is on the card came after (Rule 5.3a; Golf's ruling, 24
   * Dec 2026). The match is worth what a walkover is, whoever the holes say won it, until the committee scores it or puts it back.
   */
  it.each([
    ["the missing pair's phone sends a 5 up", ["A", "A", "A", "A", "A"]],
    ["the pair that came plays on and wins", ["B", "B", "B", "B", "B"]],
    ["two holes and no more", ["A", "H"]],
  ])("and still is, in the pairs' table, once %s", (_what, sent) => {
    for (const weekHoles of [9, 18]) {
      const holes = Array.from({ length: weekHoles }, (_, i) => (sent[i] ?? null) as HoleResult);
      for (const system of SYSTEMS) {
        expect(pairingWinner(sentSince(holes, IN_PLAY), system), system).toBe("B");
        expect(finishedPairingPoints(sentSince(holes, IN_PLAY), system, 2), `${system}, ${weekHoles} holes`).toEqual(worth("a", "loses", weekHoles, system));
      }
      for (const before of ["2026-12-11T12:00:00Z", "2026-12-20T18:00:00Z"]) {
        expect(sentSince(holes, completedOn(before)).holes, `a season finished before the correction reads its card, as it did: ${before}`).toEqual(holes);
      }
      expect(sentSince(holes, IN_PLAY, { absentSide: "" }).holes, "CONTROL: a pair that conceded was there, and its holes stand").toEqual(holes);
    }
  });
  /**
   * A FINAL TABLE NEVER MOVES BY ITSELF (Golf's ruling, 25 Dec 2026, d6). By hand: the missing pair's phone sent five holes, all won. As the
   * league was read out: those five are theirs and the thirteen left were conceded, 5-13, and two for the match beside them; the front nine,
   * 5 up with four to play, was theirs and the other two legs were not. Completed on the day the rule begins, it is a walkover.
   */
  it.each([
    ["match", [0, 1], [0, 1]],
    ["holes", [5, 13], [0, 18]],
    ["holes-and-match", [5, 15], [0, 20]],
    ["nassau", [1, 2], [0, 3]],
  ] as Array<[LeaguePointsSystem, number[], number[]]>)("%s: completed on 20 December it keeps its points; opened again, and made final again, it is a walkover", (system, was, now) => {
    const holes = Array.from({ length: 18 }, (_, i): HoleResult => (i < 5 ? "A" : null));
    const at = (event: CompletedOn) => finishedPairingPoints(sentSince(holes, event), system, 2);
    expect(at(completedOn("2026-12-20T18:00:00Z")), "completed on 20 December").toEqual(was);
    expect(at(completedOn(new Date(MATCH_ENDINGS_FROM.getTime() - 60_000))), "the last minute before the rule").toEqual(was);
    expect(at(IN_PLAY), "opened again").toEqual(now);
    expect(at(completedOn(MATCH_ENDINGS_FROM)), "made final again").toEqual(now);
  });
});

describe("what is read back off the match", () => {
  const stored = (absent: string, answer: AbsentPairAnswer) => ({ teamAId: "a", teamBId: "b", ...absenceWritten(absent, answer, 9) });
  const names = { a: "Northgate 2", b: "Hollow Pines 1" };
  it("is who did not come and what the league did about it, in the ruling's words", () => {
    expect(ABSENT_PAIR_ANSWERS.map((answer) => absenceWords(absenceOf(stored("a", answer))!, names))).toEqual([
      "Northgate 2 did not turn up. Hollow Pines 1 win.",
      "Northgate 2 did not turn up. The match is halved.",
      "Northgate 2 did not turn up. No points until it is played.",
    ]);
    expect(absenceWords(absenceOf(stored("b", "loses"))!, names)).toBe("Hollow Pines 1 did not turn up. Northgate 2 win.");
    expect(absenceWords(absenceOf(stored(BOTH_ABSENT, "loses"))!, names)).toBe("Not played");
  });
  it("is nothing once the match has been played, or for a match nobody marked", () => {
    const played = JSON.stringify(["A", "H", "H", "H", "H", "H", "H", "H", "H"]);
    expect(absenceOf({ ...stored("a", "later"), holes: played })).toBeNull();
    expect(absenceOf({ ...stored(BOTH_ABSENT, "loses"), holes: played })).toBeNull();
    expect(absenceOf({ ...stored("a", "loses"), forfeitedBy: "b" }), "the other side conceded").toBeNull();
    expect(absenceOf({ ...stored("a", "loses"), absentSide: "" })).toBeNull();
  });
  it("neither pair coming leaves a match nobody is waiting for; one put off is still owed", () => {
    expect(matchIsDone(stored(BOTH_ABSENT, "loses"), 1)).toBe(true);
    expect(matchIsDone(stored("a", "loses"), 1)).toBe(true);
    expect(matchIsDone(stored("a", "halve"), 1)).toBe(true);
    expect(matchIsDone(stored("a", "later"), 1)).toBe(false);
    expect(bothPairsAbsent(stored("a", "later"))).toBe(false);
  });
  it("holes somebody played are told from the halves the league gave", () => {
    expect(holesWerePlayed(stored("a", "halve"))).toBe(false);
    expect(holesWerePlayed(stored("a", "loses"))).toBe(false);
    expect(holesWerePlayed({ ...stored("a", "loses"), holes: JSON.stringify(["B", null, null]) })).toBe(true);
    expect(holesWerePlayed({ ...stored("a", "halve"), absentSide: "" })).toBe(true);
  });
  it("only the league's own halves are the absence's: a result typed, tapped or conceded is not", () => {
    expect(halvedByAbsence(stored("a", "halve"))).toBe(true);
    expect(halvedByAbsence(stored("b", "halve"))).toBe(true);
    const others = {
      "the pair loses": stored("a", "loses"),
      "to be played later": stored("a", "later"),
      "neither pair came": stored(BOTH_ABSENT, "halve"),
      "halved by the two pairs, and typed": { ...stored("a", "halve"), absentSide: "" },
      "played since": { ...stored("a", "halve"), holes: JSON.stringify(["A", "H", "H"]) },
    };
    for (const [what, row] of Object.entries(others)) expect(halvedByAbsence(row), what).toBe(false);
  });
});

describe("the league's setting", () => {
  it("is the Rules' answer until the league chooses, and for anything that cannot be read", () => {
    for (const column of ["", "nonsense", "{}", JSON.stringify({ now: "wins" })]) expect([absentPairNow(column), absentPairAnswerFor(column, "w1")]).toEqual(["loses", "loses"]);
  });
  it("changed in week three applies from week three: the weeks over keep the answer they were played under", () => {
    const first = absentPairChanged("", "halve", ["w1", "w2"]);
    expect(["w1", "w2", "w3", "w4"].map((w) => absentPairAnswerFor(first, w))).toEqual(["loses", "loses", "halve", "halve"]);
    const second = absentPairChanged(first, "later", ["w1", "w2", "w3"]);
    expect(["w1", "w2", "w3", "w4"].map((w) => absentPairAnswerFor(second, w))).toEqual(["loses", "loses", "halve", "later"]);
    expect(absentPairNow(second)).toBe("later");
    expect(absentPairChanged(second, "later", ["w4"]), "no change, nothing pinned").toBe(second);
  });
  it("a week rained off before the last one played goes with it", () => {
    expect(weeksUpToTheLastOver([{ id: "w1", over: true }, { id: "w2", over: false }, { id: "w3", over: true }, { id: "w4", over: false }])).toEqual(["w1", "w2", "w3"]);
    expect(weeksUpToTheLastOver([{ id: "w1", over: false }])).toEqual([]);
  });
  it("takes a match id with a pair, both or nobody, and refuses anything else", () => {
    expect(cleanAbsentPair("m1", "t1")).toEqual({ ok: true, value: { matchId: "m1", absent: "t1" } });
    expect(cleanAbsentPair("m1", "")).toMatchObject({ ok: true });
    for (const [m, a] of [["", "t1"], [null, "t1"], ["m1", null], ["m1", 4], ["m1", ["t1"]], ["m1", "x".repeat(65)]] as const) expect(cleanAbsentPair(m, a).ok).toBe(false);
  });
});

describe("a pair whose opponents were not put up (Rule 5.3a)", () => {
  const drawn = new Set(["n1", "n2", "h1", "h2"]);
  it("wins, up to the number the league plays, and never past it", () => {
    expect(unopposedPairs(["n1", "n2", "n3"], ["h1", "h2"], drawn, 3)).toEqual(["n3"]);
    expect(unopposedPairs(["n1", "n2", "n3", "n4"], ["h1", "h2"], drawn, 3), "a fourth pair in a league of three").toEqual(["n3"]);
    expect(unopposedPairs(["h1", "h2"], ["n1", "n2", "n3"], drawn, 3), "the short club").toEqual([]);
  });
  it("wins nothing where the league has not said how many, or the other club put up nobody", () => {
    expect(unopposedPairs(["n1", "n2", "n3"], ["h1", "h2"], drawn, 0)).toEqual([]);
    expect(unopposedPairs(["n1", "n2", "n3"], [], new Set(), 3)).toEqual([]);
  });
  it("wins nothing while the other club has a pair with nobody to play as well: two pairs each, one match drawn", () => {
    const one = new Set(["n2", "h2"]);
    expect(unopposedPairs(["n2", "n3"], ["h1", "h2"], one, 3)).toEqual([]);
    expect(unopposedPairs(["h1", "h2"], ["n2", "n3"], one, 3)).toEqual([]);
  });
  it("is said in the ruling's words", () => {
    expect(noPairWords("Hollow Pines", 2, "Northgate", 1)).toBe("Hollow Pines have no third pair, so Northgate win that match.");
    expect(noPairWords("Hollow Pines", 1, "Northgate", 2)).toBe("Hollow Pines have no second or third pair, so Northgate win those 2 matches.");
  });
});

describe("the club that sits the week out", () => {
  const clubs = ["a", "b", "c", "d", "e"];
  it("is the same before the draw and after it, and an even league rests nobody", () => {
    const resting = restingClub(clubs, 0, new Set())!;
    expect(clubs).toContain(resting);
    expect(restingClub(clubs, 0, new Set(clubs.filter((c) => c !== resting)))).toBe(resting);
    expect(restingClub(clubs.slice(0, 4), 0, new Set())).toBeNull();
    expect(restingClub(clubs, -1, new Set()), "a play-off week").toBeNull();
    expect(sitsOutWords("Stonebridge")).toBe("Stonebridge sits out this week");
  });
  it("over five weeks every club rests once", () => {
    expect(clubs.map((_, week) => restingClub(clubs, week, new Set())).sort()).toEqual(clubs);
  });
});
