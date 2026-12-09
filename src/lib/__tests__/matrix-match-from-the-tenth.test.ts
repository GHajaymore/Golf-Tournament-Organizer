// GPL row 15 / QG1: a match that starts on the 10th tee (or in a shotgun) is decided in the order it was PLAYED.
//
// THE DEFECT (QS1, qa-accuracy-sweep-3-8dec.md): `closeoutOf`, `countedHoles` and `resolveMatch` scanned the card
// from hole 1 and stopped at the first blank. A match that went off the 10th has holes 10 to 18 filled first, so
// the scan read the wrong holes in the wrong order and a match won 8&6 on the 3rd green read "8 up, no result".
//
// THE RULE. Rule 3.2a(3) (Rules of Golf): a match ends when one side leads by more holes than remain to be
// played. "Remain" is counted in the order the holes are PLAYED, so a hole's NUMBER is only its label.
//
// THE FIX (QS1 domain half, 2026-12-09): `resolveMatch`, `matchIsOver`, `matchIsOverAfter` and `countedHoles`
// take an OPTIONAL start hole, 1 by default, and count the closeout, `remaining` (so dormie) and the counted holes
// in play order. Optional so that no caller had to change in the same PR: the readers that know a group's start
// (MatchKeeper, MatchStrokeKeeper, services/match-card.ts) are held by other PRs and pass it in the wiring item.
//
// HOW EACH CELL IS ASSERTED, TWO WAYS
//   - The card handed over already in PLAY order (rotated here, in the test, from the start hole) gives the
//     expected answer: the expectation and the engine agree without the start hole, so the fix is only the order.
//   - The card as STORED (hole-NUMBER order) with its start hole handed to the engine gives the expected answer.
//     These were `it.fails` cells pinned for QS1 until this fix; they are plain `it` now (the flip).
//   - And without a start hole the stored card is still read from the 1st (the default): unchanged for every
//     caller not yet wired, and the reason the wiring item matters.
//
// The expectations are worked by hand from the Rule, hole by hole in the comment of each cell, never from the code.
//
// League points below are worked by hand from the counted holes (a hole won 1, a hole halved 1/2, the match +2 to
// its winner). The scheme's real constants come from the round's settings on main; the wiring item states them.

import { describe, it, expect } from "vitest";
import type { HoleResult } from "@/lib/domain/types";
import {
  countedHoles,
  matchIsOver,
  matchIsOverAfter,
  matchStandingText,
  resolveMatch,
  storedMatchIsOver,
} from "@/lib/domain/match";
import { nextHoleToPlay, playOrder } from "@/lib/domain/next-hole";
import { readSource } from "./source";

const QS1 = "QS1 (qa-accuracy-sweep-3-8dec.md)";
const ANN = "Ann";
const BEA = "Bea";

/** A card in hole-NUMBER order (index 0 is hole 1), as it is stored. Holes not named are blank. */
function cardOf(spec: Record<number, HoleResult>): HoleResult[] {
  return Array.from({ length: 18 }, (_, i) => spec[i + 1] ?? null);
}
/** `result` for every hole in `from..to` inclusive. */
function run(from: number, to: number, result: HoleResult): Record<number, HoleResult> {
  const o: Record<number, HoleResult> = {};
  for (let n = from; n <= to; n += 1) o[n] = result;
  return o;
}
/** The card in the order it was PLAYED, for a match that went off `startHole`. */
function inPlayOrder(card: HoleResult[], startHole: number): HoleResult[] {
  return card.map((_, i) => card[(startHole - 1 + i) % card.length]);
}
/** The hole NUMBER of the nth hole played (0-based). */
function holeNumberAt(i: number, startHole: number): number {
  return ((startHole - 1 + i) % 18) + 1;
}

interface Expected {
  complete: boolean;
  winner: "A" | "B" | "H" | null;
  resultText: string;
  played: number;
  remaining: number;
  holesWonA: number;
  holesWonB: number;
}
export interface StartHoleCell {
  name: string;
  startHole: number;
  /** In hole-NUMBER order, as stored. */
  card: HoleResult[];
  expected: Expected;
  /** Counted holes, by hand from Rule 3.2a(3): A won, B won, halved. null when the match is not over. */
  counted: { a: number; b: number; halved: number } | null;
  /** Whether the hole-NUMBER reading (start 1, the default) answers this cell differently from the Rules. */
  mainIsWrong: boolean;
}

// The ONE table: the wiring item and its browser spec read these same figures.
export const START_HOLE_CELLS: StartHoleCell[] = [
  {
    // Play order 10..18 then 1..9. Ann wins 10-14 (5 up, 5 played), halves 15-18 (5 up, 9 played, 9 to play),
    // wins the 1st (6 up, 10 played, 8 to play) and the 2nd (7 up, 11 played, 7 to play: dormie, NOT over: 7 is
    // not more than 7), wins the 3rd (8 up, 12 played, 6 to play: 8 > 6) -> over, Ann 8&6. Counted 12: Ann 8,
    // halved 4, Bea 0. Holes 4 to 9 are never asked for.
    name: "A: off the 10th, Ann closes out on the 3rd green",
    startHole: 10,
    card: cardOf({ ...run(1, 3, "A"), ...run(10, 14, "A"), ...run(15, 18, "H") }),
    expected: { complete: true, winner: "A", resultText: "8&6", played: 12, remaining: 6, holesWonA: 8, holesWonB: 0 },
    counted: { a: 8, b: 0, halved: 4 },
    mainIsWrong: true,
  },
  {
    // A2: they play on and Bea wins 4 to 9. Still Ann 8&6; the six extra holes are in no figure. In HOLE-NUMBER
    // order the scan runs 1-3 Ann, 4-9 Bea, 10-14 Ann, 15-17 halved and closes it "2&1" (Ann 8, Bea 6).
    name: "A2: they play on, Bea wins the 4th to 9th; still Ann 8&6",
    startHole: 10,
    card: cardOf({ ...run(1, 3, "A"), ...run(4, 9, "B"), ...run(10, 14, "A"), ...run(15, 18, "H") }),
    expected: { complete: true, winner: "A", resultText: "8&6", played: 12, remaining: 6, holesWonA: 8, holesWonB: 0 },
    counted: { a: 8, b: 0, halved: 4 },
    mainIsWrong: true,
  },
  {
    // Play order 5..18 then 1..4. Bea wins 5,6,7 (3 up after 3); 8-18 halved (14 played, 3 up, 4 to play);
    // the 1st halved (15 played, 3 up, 3 to play: dormie); Bea wins the 2nd (16 played, 4 up, 2 to play: 4 > 2)
    // -> Bea 4&2. Counted 16: Bea 4, halved 12. Holes 3 and 4 never asked for.
    name: "B: shotgun off the 5th, Bea closes out on the 2nd",
    startHole: 5,
    card: cardOf({ ...run(5, 7, "B"), ...run(8, 18, "H"), 1: "H", 2: "B" }),
    expected: { complete: true, winner: "B", resultText: "4&2", played: 16, remaining: 2, holesWonA: 0, holesWonB: 4 },
    counted: { a: 0, b: 4, halved: 12 },
    mainIsWrong: true,
  },
  {
    // E: a gap in PLAY order stops the scan. Off the 10th: Ann wins 10 and 11, the 12th is blank, and play went
    // on (1-9 all Ann, as a keeper can skip a hole). This is the app's POLICY, the same as from the 1st tee, not
    // the Rule: whatever the 12th was, Ann is 9 up with 7 to play after the 2nd, so the Rule would close it. The
    // engine closes nothing past a blank hole; the keeper must fill the 12th, which is the hole named. In
    // hole-number order the scan reads 1 to 10 as ten straight wins and closes it 10&8.
    name: "E: off the 10th, the 12th left blank stops the scan (no closeout beyond it)",
    startHole: 10,
    card: cardOf({ ...run(1, 9, "A"), 10: "A", 11: "A", ...run(13, 18, "A") }),
    expected: { complete: false, winner: null, resultText: "", played: 17, remaining: 1, holesWonA: 17, holesWonB: 0 },
    counted: null,
    mainIsWrong: true,
  },
  {
    // F: 3&2 closed out on the 7th green, off the 10th. Play order 10..18 then 1..9.
    //   10 Ann, 11 Ann                      -> Ann 2 up,  2 played, 16 to play
    //   12-18 halved (7 holes)              -> Ann 2 up,  9 played,  9 to play (the turn)
    //   1-6 halved (6 holes)                -> Ann 2 up, 15 played,  3 to play (2 is not more than 3: alive)
    //   7 Ann                               -> Ann 3 up, 16 played,  2 to play: 3 > 2 -> OVER, Ann 3&2
    // They walk in and Bea wins the 8th and 9th; Rule 3.2a(3) says those two are in no figure. Counted 16:
    // Ann 3, Bea 0, halved 13 (7 + 6). In HOLE-NUMBER order the same card reads 1-6 halved, 7 Ann, 8-9 Bea
    // (Bea 1 up after the 9th), 10-11 Ann, 12-18 halved: "Ann 1 UP" after 18 holes, Bea credited two holes.
    name: "F: off the 10th, Ann closes out 3&2 on the 7th green; Bea's walk-in 8th and 9th count for nothing",
    startHole: 10,
    card: cardOf({ ...run(1, 6, "H"), 7: "A", ...run(8, 9, "B"), ...run(10, 11, "A"), ...run(12, 18, "H") }),
    expected: { complete: true, winner: "A", resultText: "3&2", played: 16, remaining: 2, holesWonA: 3, holesWonB: 0 },
    counted: { a: 3, b: 0, halved: 13 },
    mainIsWrong: true,
  },
  {
    // G: dormie ACROSS THE TURN, a shotgun off the 7th. Play order 7..18 then 1..6.
    //   7-12 Ann (6 holes)                  -> Ann 6 up,  6 played, 12 to play
    //   13-18 halved (6 holes)              -> Ann 6 up, 12 played,  6 to play: DORMIE 6 on the 18th green
    //   1 Bea                               -> Ann 5 up, 13 played,  5 to play: dormie 5 on the 1st green
    //   2 Bea                               -> Ann 4 up, 14 played,  4 to play: dormie 4 on the 2nd green
    //   3 halved                            -> Ann 4 up, 15 played,  3 to play: 4 > 3 -> OVER, Ann 4&3
    // They walk in and Bea wins the 4th to 6th: in no figure. Counted 15: Ann 6, Bea 2, halved 7 (6 + the 3rd).
    // In HOLE-NUMBER order: 1-2 Bea, 3 halved, 4-6 Bea (Bea 5 up after the 6th), 7-12 Ann (Ann 1 up), 13-18
    // halved: "Ann 1 UP" after 18 holes, with Bea credited five holes.
    name: "G: shotgun off the 7th, Ann dormie from the 18th green across the turn, closes out 4&3 on the 3rd",
    startHole: 7,
    card: cardOf({ ...run(1, 2, "B"), 3: "H", ...run(4, 6, "B"), ...run(7, 12, "A"), ...run(13, 18, "H") }),
    expected: { complete: true, winner: "A", resultText: "4&3", played: 15, remaining: 3, holesWonA: 6, holesWonB: 2 },
    counted: { a: 6, b: 2, halved: 7 },
    mainIsWrong: true,
  },
  {
    // H: all square after 18 PLAYED holes, off the 10th, finishing on the 9th green. Play order 10..18, 1..9.
    //   10 Ann, 11 Ann, 12 Bea              -> Ann 1 up,  3 played, 15 to play
    //   13-18 halved                        -> Ann 1 up,  9 played,  9 to play
    //   1 Bea, 2 Ann, 3 Bea                 -> all square, 12 played, 6 to play
    //   4-9 halved                          -> all square, 18 played, 0 to play: HALVED, "AS"
    // Nobody ever leads by more than remain, so every hole counts: Ann 3, Bea 3, halved 12. A whole card with no
    // closeout reads the same in either order (only a closeout depends on order), so this is a plain cell.
    name: "H: off the 10th, all square after 18 played holes, finishing on the 9th green",
    startHole: 10,
    card: cardOf({ 1: "B", 2: "A", 3: "B", ...run(4, 9, "H"), 10: "A", 11: "A", 12: "B", ...run(13, 18, "H") }),
    expected: { complete: true, winner: "H", resultText: "AS", played: 18, remaining: 0, holesWonA: 3, holesWonB: 3 },
    counted: { a: 3, b: 3, halved: 12 },
    mainIsWrong: false,
  },
  {
    // C (not over): Ann wins the 10th, the rest halved but the 9th, the last hole played, is not in. After 17
    // played she is 1 up with 1 to play: dormie, not over. The same in both orders.
    name: "C: off the 10th, 17 played, Ann dormie 1 and not over",
    startHole: 10,
    card: cardOf({ ...run(1, 8, "H"), 10: "A", ...run(11, 18, "H") }),
    expected: { complete: false, winner: null, resultText: "", played: 17, remaining: 1, holesWonA: 1, holesWonB: 0 },
    counted: null,
    mainIsWrong: false,
  },
  {
    // C (distance): the 9th is halved too; decided on the 9th green, Ann 1 UP, 18 played. Both orders agree.
    name: "C: off the 10th, Ann wins only the 10th, goes the distance, 1 UP",
    startHole: 10,
    card: cardOf({ ...run(1, 9, "H"), 10: "A", ...run(11, 18, "H") }),
    expected: { complete: true, winner: "A", resultText: "1 UP", played: 18, remaining: 0, holesWonA: 1, holesWonB: 0 },
    counted: { a: 1, b: 0, halved: 17 },
    mainIsWrong: false,
  },
];

const cell = (prefix: string): StartHoleCell => {
  const c = START_HOLE_CELLS.find((x) => x.name.startsWith(prefix));
  if (!c) throw new Error(`no cell ${prefix}`);
  return c;
};

/** CONTROLS: the same stories restarted from the 1st tee. Both orders are the same card, so both are plain `it`. */
const CONTROLS: { name: string; card: HoleResult[]; expected: Expected }[] = [
  {
    // Ann wins 1-5, halves 6-9, wins 10-12: 8 up after 12, 6 to play -> 8&6.
    name: "control A: from the 1st tee, Ann wins 1-5, halves 6-9, wins 10-12: 8&6",
    card: cardOf({ ...run(1, 5, "A"), ...run(6, 9, "H"), ...run(10, 12, "A") }),
    expected: { complete: true, winner: "A", resultText: "8&6", played: 12, remaining: 6, holesWonA: 8, holesWonB: 0 },
  },
  {
    // Bea wins 1-3, halves 4-14 (14 played, 3 up, 4 to play), halves the 15th (3 up, 3 to play: dormie),
    // wins the 16th (4 up, 2 to play) -> 4&2.
    name: "control B: from the 1st tee, Bea wins 1-3, halves 4-15, wins the 16th: 4&2",
    card: cardOf({ ...run(1, 3, "B"), ...run(4, 15, "H"), 16: "B" }),
    expected: { complete: true, winner: "B", resultText: "4&2", played: 16, remaining: 2, holesWonA: 0, holesWonB: 4 },
  },
  {
    // F's story from the 1st tee: Ann wins 1-2, halves 3-15 (15 played, 2 up, 3 to play), wins the 16th (3 up,
    // 2 to play) -> 3&2; Bea's walk-in 17th and 18th count for nothing.
    name: "control F: from the 1st tee, Ann closes out 3&2 on the 16th; Bea's 17th and 18th count for nothing",
    card: cardOf({ ...run(1, 2, "A"), ...run(3, 15, "H"), 16: "A", ...run(17, 18, "B") }),
    expected: { complete: true, winner: "A", resultText: "3&2", played: 16, remaining: 2, holesWonA: 3, holesWonB: 0 },
  },
];

function expectResolution(r: ReturnType<typeof resolveMatch>, e: Expected) {
  expect(r.complete).toBe(e.complete);
  expect(r.winner).toBe(e.winner);
  expect(r.resultText).toBe(e.resultText);
  expect(r.played).toBe(e.played);
  expect(r.remaining).toBe(e.remaining);
  expect(r.holesWonA).toBe(e.holesWonA);
  expect(r.holesWonB).toBe(e.holesWonB);
}
function tally(holes: HoleResult[]) {
  return {
    a: holes.filter((h) => h === "A").length,
    b: holes.filter((h) => h === "B").length,
    halved: holes.filter((h) => h === "H").length,
  };
}
/** Holes-and-match points by hand: 1 a hole won, 1/2 a hole halved, +2 to the match's winner. */
function points(counted: HoleResult[], winner: "A" | "B" | "H" | null): [number, number] {
  const t = tally(counted);
  return [
    t.a + t.halved / 2 + (winner === "A" ? 2 : 0),
    t.b + t.halved / 2 + (winner === "B" ? 2 : 0),
  ];
}
/** The stored card with only the first `n` holes PLAYED filled in (the rest blank): the card part-way round. */
function throughPlayed(c: StartHoleCell, n: number): HoleResult[] {
  const out: HoleResult[] = Array(18).fill(null);
  for (let i = 0; i < n; i += 1) {
    const hole = holeNumberAt(i, c.startHole);
    out[hole - 1] = c.card[hole - 1];
  }
  return out;
}
const standing = (holes: HoleResult[], startHole?: number) =>
  matchStandingText(startHole === undefined ? resolveMatch(holes) : resolveMatch(holes, startHole), ANN, BEA);

describe("QG1: a match that starts off the 10th, or in a shotgun, is decided in the order it was played", () => {
  describe("the engine given the card already in PLAY order (the expectation and the engine agree)", () => {
    for (const c of START_HOLE_CELLS) {
      it(`${c.name}`, () => {
        const played = inPlayOrder(c.card, c.startHole);
        expectResolution(resolveMatch(played), c.expected);
        expect(matchIsOver(played)).toBe(c.expected.complete);
        if (c.counted) expect(tally(countedHoles(played))).toEqual(c.counted);
      });
    }
  });

  describe(`the card as STORED, with its start hole handed to the engine (${QS1}: the flipped cells)`, () => {
    for (const c of START_HOLE_CELLS) {
      it(`${c.name}`, () => {
        expectResolution(resolveMatch(c.card, c.startHole), c.expected);
        expect(matchIsOver(c.card, c.startHole)).toBe(c.expected.complete);
        expect(matchIsOverAfter(c.card, 18, c.startHole)).toBe(c.expected.complete);
        if (c.counted) expect(tally(countedHoles(c.card, c.startHole))).toEqual(c.counted);
      });
    }
  });

  describe("without a start hole the stored card is read from the 1st tee (the default no caller had to change)", () => {
    for (const c of START_HOLE_CELLS) {
      it(`${c.name}: no start hole is the same as start 1`, () => {
        expect(resolveMatch(c.card)).toEqual(resolveMatch(c.card, 1));
        expect(countedHoles(c.card)).toEqual(countedHoles(c.card, 1));
        expect(matchIsOver(c.card)).toBe(matchIsOver(c.card, 1));
      });
      if (c.mainIsWrong) {
        it(`${c.name}: read from the 1st it is NOT the result (why the wiring item must pass the start)`, () => {
          const r = resolveMatch(c.card);
          expect([r.complete, r.resultText, r.played]).not.toEqual([
            c.expected.complete,
            c.expected.resultText,
            c.expected.played,
          ]);
        });
      }
    }
  });

  describe("Cell A2 in the standings: the margin, the counted holes and the league points", () => {
    const a2 = START_HOLE_CELLS[1];
    it("play order: 12 counted holes, Ann 8 + 4 halves at a half + 2 = 12, Bea 4 halves at a half = 2", () => {
      const counted = countedHoles(inPlayOrder(a2.card, a2.startHole));
      expect(counted).toHaveLength(12);
      expect(points(counted, "A")).toEqual([12, 2]);
    });
    it(`the stored card with its start hole gives the same counted holes and points [${QS1}: flipped]`, () => {
      const counted = countedHoles(a2.card, a2.startHole);
      expect(counted).toHaveLength(12);
      expect(points(counted, "A")).toEqual([12, 2]);
      // In play order: the 10th is the first counted hole, the 3rd the last.
      expect(counted).toEqual(inPlayOrder(a2.card, 10).slice(0, 12));
    });
  });

  describe("Cell F: the 3&2 on the 7th green, hole by hole", () => {
    const f = cell("F:");
    it("after the 6th (15 played) Ann is 2 up with 3 to play, and the match is alive", () => {
      const card = throughPlayed(f, 15);
      expect(standing(card, 10)).toBe("Ann 2 up with 3 to play");
      expect(matchIsOver(card, 10)).toBe(false);
    });
    it("the 7th closes it: Ann 3&2, and the 8th and 9th Bea won on the walk-in change nothing", () => {
      expect(standing(throughPlayed(f, 16), 10)).toBe("Ann 3&2");
      expect(standing(f.card, 10)).toBe("Ann 3&2");
      expect(matchIsOver(throughPlayed(f, 16), 10)).toBe(true);
      // the old reading of the whole card, for the record: the walk-in turned 3&2 into 1 UP
      expect(standing(f.card)).toBe("Ann 1 UP");
    });
  });

  describe("Cell G: dormie across the turn, hole by hole", () => {
    const g = cell("G:");
    it("dormie 6 on the 18th green, dormie 5 on the 1st, dormie 4 on the 2nd: never over while dormie", () => {
      expect(standing(throughPlayed(g, 12), 7)).toBe("Ann dormie 6");
      expect(standing(throughPlayed(g, 13), 7)).toBe("Ann dormie 5");
      expect(standing(throughPlayed(g, 14), 7)).toBe("Ann dormie 4");
      for (const n of [12, 13, 14]) expect(matchIsOver(throughPlayed(g, n), 7)).toBe(false);
    });
    it("halving the 3rd ends it 4&3, three holes left to play (the 4th, 5th and 6th)", () => {
      const card = throughPlayed(g, 15);
      expect(matchIsOver(card, 7)).toBe(true);
      expect(standing(card, 7)).toBe("Ann 4&3");
      expect(resolveMatch(card, 7).remaining).toBe(3);
    });
    it("read from the 1st tee the same 15 holes are '4 up with 3 to play', a state no match can be in", () => {
      // The number-order scan stops at the blank 4th before the 7th to 18th, so it never sees the closeout.
      expect(standing(throughPlayed(g, 15))).toBe("Ann 4 up with 3 to play");
      expect(matchIsOver(throughPlayed(g, 15))).toBe(false);
    });
  });

  describe("Cell H: all square after 18 played holes", () => {
    const h = cell("H:");
    it("all square with 1 to play after the 8th, halved on the 9th green", () => {
      expect(standing(throughPlayed(h, 17), 10)).toBe("All square with 1 to play");
      expect(matchIsOver(throughPlayed(h, 17), 10)).toBe(false);
      expect(standing(h.card, 10)).toBe("Halved");
      expect(countedHoles(h.card, 10)).toHaveLength(18);
    });
  });

  describe("Cell D: in play off the 10th", () => {
    // Ann wins 10 and 11, Bea wins 12, nothing else played: Ann 1 up through 3 with 15 to play; the next hole to
    // key is the 13th; never all square. resolveMatch counts only filled holes, so both orders agree: plain `it`.
    // The keeper's "No result yet on holes 1 to 9" is the reader that differs, and waits with the wiring item.
    const card = cardOf({ 10: "A", 11: "A", 12: "B" });
    it("Ann 1 up with 15 to play, not all square", () => {
      const r = resolveMatch(inPlayOrder(card, 10));
      expect(r).toMatchObject({ played: 3, remaining: 15, lead: 1, complete: false });
      expect(matchStandingText(r, ANN, BEA)).toBe("Ann 1 up with 15 to play");
      expect(standing(card, 10)).toBe("Ann 1 up with 15 to play");
      expect(standing(card)).toBe("Ann 1 up with 15 to play");
    });
    it("the next hole to key is the 13th (the first blank in PLAY order)", () => {
      const played = inPlayOrder(card, 10);
      const next = played.findIndex((h) => h === null);
      expect(holeNumberAt(next, 10)).toBe(13);
    });
  });

  describe("Cell E in play order: the 12th is the hole named", () => {
    it("the first blank in play order is the 12th, after exactly two counted holes", () => {
      const e = cell("E:");
      const played = inPlayOrder(e.card, e.startHole);
      const gap = played.findIndex((h) => h === null);
      expect(gap).toBe(2);
      expect(holeNumberAt(gap, e.startHole)).toBe(12);
    });
  });

  describe("CONTROLS: from the 1st tee the result is the same in both orders, and start 1 changes nothing", () => {
    for (const c of CONTROLS) {
      it(c.name, () => {
        expectResolution(resolveMatch(c.card), c.expected);
        expectResolution(resolveMatch(c.card, 1), c.expected);
        expectResolution(resolveMatch(inPlayOrder(c.card, 1)), c.expected);
        expect(matchIsOver(c.card)).toBe(true);
        expect(matchIsOver(c.card, 1)).toBe(true);
        expect(countedHoles(c.card, 1)).toEqual(countedHoles(c.card));
      });
    }
    it("a start hole outside the card (unset, 0, 19, a fraction) is read as the 1st, like nextHoleToPlay", () => {
      const c = CONTROLS[0];
      for (const bad of [0, -3, 19, 10.5, Number.NaN]) {
        expect(resolveMatch(c.card, bad)).toEqual(resolveMatch(c.card));
        expect(countedHoles(c.card, bad)).toEqual(countedHoles(c.card));
      }
    });
    it("an untouched card is not over from any tee", () => {
      for (const start of [1, 10, 7]) expect(matchIsOver(Array(18).fill(null), start)).toBe(false);
    });
  });

  describe("the cells can see a constant offset in the start hole", () => {
    // If the rotation were off by one hole (11 for 10, 4 or 6 for 5) the answers would differ: the table is not
    // satisfied by any start hole near the right one.
    for (const c of START_HOLE_CELLS.filter((x) => x.mainIsWrong && !x.name.startsWith("E:"))) {
      for (const off of [-1, 1]) {
        it(`${c.name}: read from the ${c.startHole + off}th is NOT the expected result`, () => {
          for (const r of [resolveMatch(inPlayOrder(c.card, c.startHole + off)), resolveMatch(c.card, c.startHole + off)]) {
            const same =
              r.complete === c.expected.complete &&
              r.resultText === c.expected.resultText &&
              r.played === c.expected.played;
            expect(same).toBe(false);
          }
        });
      }
    }
  });

  describe("a stored match row off the 7th (storedMatchIsOver takes the start hole too)", () => {
    const g = cell("G:");
    const row = (holes: HoleResult[], forfeitedBy: string | null = null) => ({ holes: JSON.stringify(holes), forfeitedBy });
    it("G after the 3rd green is over from the 7th, and not over read from the 1st", () => {
      expect(storedMatchIsOver(row(throughPlayed(g, 15)), 7)).toBe(true);
      expect(storedMatchIsOver(row(throughPlayed(g, 15)))).toBe(false);
      expect(storedMatchIsOver(row(throughPlayed(g, 14)), 7)).toBe(false); // dormie 4: not over
    });
    it("a forfeit is decided from any tee, and an unreadable card from none", () => {
      expect(storedMatchIsOver(row(Array(18).fill(null), "A"), 7)).toBe(true);
      expect(storedMatchIsOver({ holes: "not json", forfeitedBy: null }, 7)).toBe(false);
    });
  });

  describe("a nine-hole card: the start hole is a POSITION on the card, never the number on the course", () => {
    // A back-nine card of nine: positions 1..9 are the 10th..18th. A shotgun sent off position 3 (the 12th).
    // Play order: positions 3..9 then 1, 2.
    //   3, 4, 5 Ann                         -> Ann 3 up, 3 played, 6 to play
    //   6, 7, 8 halved                      -> Ann 3 up, 6 played, 3 to play: dormie 3
    //   9 halved                            -> Ann 3 up, 7 played, 2 to play: 3 > 2 -> OVER, Ann 3&2
    // Bea wins positions 1 and 2 on the walk-in: in no figure. Read from position 1: 1-2 Bea, 3-5 Ann, 6-9
    // halved: "1 UP" after nine.
    const nine: HoleResult[] = ["B", "B", "A", "A", "A", "H", "H", "H", "H"];
    it("off position 3 (the 12th) it is Ann 3&2, counted 7: Ann 3, halved 4", () => {
      expectResolution(resolveMatch(nine, 3), {
        complete: true,
        winner: "A",
        resultText: "3&2",
        played: 7,
        remaining: 2,
        holesWonA: 3,
        holesWonB: 0,
      });
      expect(tally(countedHoles(nine, 3))).toEqual({ a: 3, b: 0, halved: 4 });
      expect(standing(nine.map((h, i) => ([2, 3, 4, 5, 6, 7].includes(i) ? h : null)), 3)).toBe("Ann dormie 3");
    });
    it("handed the course number (12) instead, the start is outside the card and read as position 1: wrong", () => {
      expect(resolveMatch(nine, 12)).toEqual(resolveMatch(nine, 1));
      expect(resolveMatch(nine, 12).resultText).toBe("1 UP");
    });
  });

  describe("ONE play order: match.ts asks next-hole.ts, and the two readers agree", () => {
    it("nextHoleToPlay and the match engine walk the same holes in the same order", () => {
      for (const start of [1, 5, 7, 10, 18]) {
        const order = playOrder(18, start);
        expect(order[0]).toBe(start);
        // the hole the next-hole reader names after k holes is the (k+1)th of the match's play order
        for (let k = 0; k < 18; k += 1) {
          const strokes = Array.from({ length: 18 }, (_, i) => (order.slice(0, k).includes(i + 1) ? 4 : null));
          expect(nextHoleToPlay(strokes, start)).toBe(order[k]);
        }
        const card = cardOf({ [start]: "A" });
        expect(countedHoles(card, start)[0]).toBe("A");
      }
    });
    const ROTATION = /%\s*(total|holes|card\.length|holes\.length|n)\b/;
    it("CONTROL: the sweep sees a private rotation", () => {
      expect(ROTATION.test("return holes.map((_, i) => holes[(start - 1 + i) % total]);")).toBe(true);
      expect(ROTATION.test("const hole = ((start - 1 + k) % holes) + 1;")).toBe(true);
      expect(ROTATION.test("return playOrder(holes.length, startHole).map((n) => holes[n - 1]);")).toBe(false);
    });
    it("match.ts rotates no card of its own: it imports playOrder", () => {
      const src = readSource("src/lib/domain/match.ts");
      expect(src).toMatch(/import\s*\{[^}]*\bplayOrder\b[^}]*\}\s*from\s*"\.\/next-hole"/);
      expect(ROTATION.test(src)).toBe(false);
    });
  });

  // Held by other work, so named here rather than skipped silently (the wiring item, after QS1's domain half):
  it.todo(`stroke-kept match off the 10th decided in play order (${QS1}; MatchStrokeKeeper.tsx and match-card.ts held)`);
  it.todo(`four-ball off the 10th decided in play order (${QS1}; match-from-cards.ts held)`);
  it.todo(`Nassau by nines off the 10th: the front nine is holes 1 to 9 as numbered (${QS1}; Golf Pro confirms)`);
  it.todo(`the keeper's "No result yet" names only holes before the last played, in play order (${QS1}; MatchKeeper.tsx held)`);
  it.todo(`toughest-N countback (holesDiffOn) maps countedHoles' play-order positions back to hole numbers (${QS1}; standings.ts)`);
});
