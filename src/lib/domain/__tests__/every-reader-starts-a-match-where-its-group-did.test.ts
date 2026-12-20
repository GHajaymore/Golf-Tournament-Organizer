import { describe, it, expect } from "vitest";
import { anyStartOffTheFirst, matchStartsIn, playOrderCorrected } from "../match-start";
import { completedBefore, LEAGUE_OWN_TEES_FROM, LEAGUE_POINTS_TO_CLOSEOUT_FROM, MATCH_PLAY_ORDER_FROM, TOUGHEST_HOLES_PUBLISHED_FROM } from "../rule-dates";
import { countedOnTheCard, marginToHoles } from "../match";
import { holeAfter, holesSkipped } from "../next-hole";
import { aggregateStats, computeStandings, decidedOutcome } from "../standings";
import { matchLine, storedMatchLine } from "../match-line";
import { myMatchView } from "../my-match";
import { thirdPlaceCard, thirdPlaceFrom } from "../knockout-ties";
import { matchCardFinished } from "../match-cards";
import { resolveMatchEntry } from "../match-entry";
import { DEFAULT_SCORING, type HoleResult, type Match, type Player } from "../types";

/**
 * EVERY READER OF A MATCH STARTS WHERE ITS GROUP DID (12 Dec 2026). Rule 3.2a(3): a match is over when one side leads by
 * more holes than are LEFT TO PLAY.
 *
 * ONE STORY, worked by hand. Ann and Bea go off the 10th.
 *   10 to 14 Ann           5 up,  5 played, 13 to play
 *   15 to 18 halved        5 up,  9 played,  9 to play
 *   1 to 4 halved          5 up, 13 played,  5 to play: dormie, not over
 *   5 halved               5 up, 14 played,  4 to play: 5 is more than 4. OVER on the 5th green, Ann 5&4.
 * Ann won five holes and lost none. (WON)
 * They walk in and Bea wins 6, 7, 8 and 9: in nobody's figures. Still 5&4. (PLAYED_IN)
 * Read from the 1st, WON is "5 up, 4 to play" for ever, and PLAYED_IN is Ann 1 UP with five holes won and four lost.
 */
const story = (s: string): HoleResult[] => [...s].map((c) => (c === "." ? null : (c as HoleResult)));
const WON = story("HHHHH...." + "AAAAA" + "HHHH");
const PLAYED_IN = story("HHHHHBBBB" + "AAAAA" + "HHHH");
const json = (h: HoleResult[]) => JSON.stringify(h);

const LIVE = { status: "live", completedAt: null };
const sheetOff = (startHole: number, playerIds: string[]) =>
  JSON.stringify({ savedAt: "", startType: "shotgun", groups: [{ name: "zz 1", startHole: 1, time: "9:00", playerIds: ["zz-x"] }, { name: "zz 2", startHole, time: "9:00", playerIds }] });
const nobody = () => [] as string[];
const singles = { stageId: "r1", playerAId: "ann", playerBId: "bea", teamAId: "", teamBId: "" };

describe("where a match is read from", () => {
  const rounds = [{ id: "r1", teeSheet: sheetOff(10, ["ann", "bea"]) }, { id: "r2", teeSheet: "" }];

  it("is the hole the round's own sheet sends its group off", () => {
    const startOf = matchStartsIn(LIVE, rounds, nobody);
    expect(startOf({ ...singles, holes: json(WON) })).toEqual({ startHole: 10, wentOff: 10 });
    expect(startOf({ ...singles, stageId: "r2", holes: json(WON) })).toEqual({ startHole: 1, wentOff: 1 });
    expect(startOf({ ...singles, playerAId: "cat", playerBId: "dot", holes: json(WON) })).toEqual({ startHole: 1, wentOff: 1 });
  });

  it("for a match between sides, is the hole its four players are sent off", () => {
    const startOf = matchStartsIn(LIVE, [{ id: "r1", teeSheet: sheetOff(14, ["p1", "p2", "p3", "p4"]) }], (t) => (t === "A" ? ["p1", "p2"] : t === "B" ? ["p3", "p4"] : []));
    expect(startOf({ stageId: "r1", holes: "[]", playerAId: "", playerBId: "", teamAId: "A", teamBId: "B" }).startHole).toBe(14);
  });

  it("is the 1st for a result typed as a winner and a margin, which is written out from there; the pad still opens on the 10th", () => {
    const startOf = matchStartsIn(LIVE, rounds, nobody);
    expect(startOf({ ...singles, holes: json(marginToHoles("A", "3&2", 18)) })).toEqual({ startHole: 1, wentOff: 10 });
  });

  it("asks of the card about to be stored, when a save hands it one", () => {
    const startOf = matchStartsIn(LIVE, rounds, nobody);
    expect(startOf({ ...singles, holes: json(marginToHoles("A", "3&2", 18)) }, WON).startHole).toBe(10);
    expect(startOf({ ...singles, holes: "not json" })).toEqual({ startHole: 10, wentOff: 10 });
  });

  it("is the 1st throughout a tournament completed before the rule began, and the sheet's in every other", () => {
    const at = (status: string, completedAt: string | null) =>
      matchStartsIn({ status, completedAt: completedAt ? new Date(completedAt) : null }, rounds, nobody)({ ...singles, holes: json(WON) }).startHole;
    expect(at("completed", "2026-12-11T23:59:59.999Z")).toBe(1);
    expect(at("completed", null)).toBe(1);
    expect(at("completed", "2026-12-12T00:00:00.000Z")).toBe(10);
    // Reopened: its day is cleared, so it reads the rule.
    expect(at("live", null)).toBe(10);
    expect(anyStartOffTheFirst({ status: "completed", completedAt: null }, rounds)).toBe(false);
    expect(anyStartOffTheFirst(LIVE, rounds)).toBe(true);
    expect(anyStartOffTheFirst(LIVE, [{ teeSheet: sheetOff(1, ["ann"]) }, { teeSheet: null }])).toBe(false);
  });
});

describe("the days the corrected rules begin", () => {
  it("are one day, and a tournament completed the moment before it keeps its result", () => {
    const days = [LEAGUE_OWN_TEES_FROM, LEAGUE_POINTS_TO_CLOSEOUT_FROM, MATCH_PLAY_ORDER_FROM, TOUGHEST_HOLES_PUBLISHED_FROM].map((d) => d.getTime());
    expect(new Set(days).size).toBe(1);
    const day = MATCH_PLAY_ORDER_FROM;
    const done = (completedAt: Date | null) => completedBefore({ status: "completed", completedAt }, day);
    expect([done(new Date(day.getTime() - 1)), done(day), done(null)]).toEqual([true, false, true]);
    expect(completedBefore({ status: "live", completedAt: new Date(0) }, day)).toBe(false);
  });
});

describe("the readers, on the story above", () => {
  const players = ["ann", "bea"].map((id, seed) => ({ id, name: id, handicap: 0, seed }) as Player);
  const match = (holes: HoleResult[], startHole?: number): Match => ({ id: "m", stageId: "r1", groupId: "g", round: 1, playerAId: "ann", playerBId: "bea", holes, startHole });

  it("the match table: played, won, and the five holes that counted", () => {
    for (const holes of [WON, PLAYED_IN]) {
      const ann = aggregateStats(players, [match(holes, 10)], DEFAULT_SCORING).get("ann")!;
      expect(ann).toMatchObject({ played: 1, wins: 1, holesWon: 5, holesLost: 0 });
      expect(decidedOutcome(match(holes, 10))).toBe("A");
    }
    // CONTROL: handed no start, the one is not over and the other lost four holes.
    expect(decidedOutcome(match(WON))).toBeNull();
    expect(aggregateStats(players, [match(PLAYED_IN)], DEFAULT_SCORING).get("ann")).toMatchObject({ holesWon: 5, holesLost: 4 });
  });

  it("the toughest holes are looked up by the hole's own number, and one after the match was won is nobody's", () => {
    expect(countedOnTheCard(PLAYED_IN, 10)).toEqual(WON);
    /*
     * The hardest hole is the 6th, which Bea won walking in, then the 10th, which Ann won in the match. Two matches,
     * the second of them Bea's, so the two are level on matches and on points; Bea's is off the 1st, won on the last
     * two holes only, the two easiest. On the two hardest holes: Ann +1 (the 10th), Bea -1. The 6th counted would be nought.
     */
    const si = Array.from({ length: 18 }, (_, i) => (i === 5 ? 1 : i === 9 ? 2 : 0));
    let next = 3;
    const card = si.map((x) => x || next++);
    const second: Match = { ...match(marginToHoles("B", "2 UP", 18), 1), id: "m2", round: 2 };
    const scoring = { ...DEFAULT_SCORING, tiebreakers: ["toughest-2" as never] };
    const places = (first: Match) => computeStandings(players, [first, second], scoring, {}, card).map((r) => [r.player.id, r.rank]);
    expect(places(match(PLAYED_IN, 10))).toEqual([["ann", 1], ["bea", 2]]);
    // CONTROL: read from the 1st, Bea's 6th is set against Ann's 10th and they are level.
    expect(places(match(PLAYED_IN)).map((p) => p[1])).toEqual([1, 1]);
  });

  it("the words: on a casual match, on score entry, and to the player", () => {
    const line = { aId: "ann", bId: "bea", aName: "Ann", bName: "Bea" };
    expect(matchLine({ ...line, holes: WON, startHole: 10 })).toBe("Ann won 5&4");
    expect(matchLine({ ...line, holes: WON })).toBe("Ann 5 up through 14");
    expect(storedMatchLine(json(PLAYED_IN), "Ann", "Bea", 10)).toBe("Ann 5&4");
    const mine = (meId: string) => myMatchView({ meId, playerAId: "ann", playerBId: "bea", holes: WON, startHole: 10, nameOf: (id) => id });
    expect(mine("bea")).toMatchObject({ complete: true, ahead: false });
    expect(mine("bea")!.state).toContain("5&4");
  });

  it("the play-off for third, and a stroke card that has stopped growing", () => {
    const p = { id: "t", round: 0, playerAId: "ann", playerBId: "bea", holes: json(WON), scoreStatus: "pending" };
    expect(thirdPlaceFrom([{ ...p, startHole: 10 }], false, [])?.decided).toBe(true);
    expect(thirdPlaceFrom([p], false, [])?.decided).toBe(false);
    expect(thirdPlaceCard([{ ...p, startHole: 10 }], (id) => id, false, [])).toMatchObject({ state: "decided", winnerId: "ann" });
    expect(matchCardFinished({ holes: json(WON), startHole: 10 })).toBe(true);
    expect(matchCardFinished({ holes: json(WON) })).toBe(false);
  });

  it("an entry by holes is read from the start, and one by margin is not", () => {
    const ctx = { basis: "gross", handicapA: 0, handicapB: 0, strokeIndex: [], holes: 18, tiebreak: [], startHole: 10 };
    expect(resolveMatchEntry({ mode: "hole-results", holes: PLAYED_IN }, ctx).detail).toBe("5&4");
    expect(resolveMatchEntry({ mode: "match-result", winner: "A", margin: "3&2" }, ctx).detail).toBe("3&2");
  });
});

describe("the table says its points were corrected", () => {
  const old = { createdAt: new Date("2026-12-01T09:00:00Z") };
  it("where a match reads differently from the 1st, in a tournament begun before the day, and nowhere else", () => {
    const words = "Points corrected: a match is over when the lead is more than the holes its group had left to play.";
    expect(playOrderCorrected(old, [{ holes: WON, startHole: 10 }])).toBe(words);
    expect(playOrderCorrected(old, [{ holes: PLAYED_IN, startHole: 10 }])).toBe(words);
    expect(playOrderCorrected({ createdAt: MATCH_PLAY_ORDER_FROM }, [{ holes: WON, startHole: 10 }])).toBeNull();
    // Played to the 18th hole, level or one up, either order says the same.
    expect(playOrderCorrected(old, [{ holes: marginToHoles("A", "1 UP", 18), startHole: 10 }])).toBeNull();
    expect(playOrderCorrected(old, [{ holes: WON, startHole: 1 }, { holes: WON, startHole: 10, forfeitedBy: "ann" }])).toBeNull();
  });
});

describe("the pad", () => {
  it("names a hole left behind in the order they play, and no hole still to come", () => {
    const off = (s: string, start: number) => holesSkipped(story(s), start);
    expect(off("........." + "AH.......", 10)).toEqual([]);
    expect(off("........." + "A.H......", 10)).toEqual([11]);
    expect(off(".A......." + "AAAAAAAAA", 10)).toEqual([1]);
    expect(off("A.H......" + ".........", 1)).toEqual([2]);
    expect(off("........." + ".........", 10)).toEqual([]);
  });

  it("moves on from the 18th to the 1st, and stops on the last hole they play", () => {
    expect([holeAfter(17, 18, 10), holeAfter(18, 18, 10), holeAfter(1, 18, 10), holeAfter(9, 18, 10)]).toEqual([18, 1, 2, null]);
    expect([holeAfter(17, 18, 1), holeAfter(18, 18, 1)]).toEqual([18, null]);
    expect([holeAfter(9, 9, 5), holeAfter(4, 9, 5)]).toEqual([1, null]);
  });
});
