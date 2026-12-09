// GPL row 15 / QG1: a match that starts on the 10th tee (or in a shotgun) is decided in the order it was PLAYED.
//
// THE DEFECT (QS1, qa-accuracy-sweep-3-8dec.md): `closeoutOf`, `countedHoles` and `resolveMatch` scan the card
// from hole 1 and stop at the first blank. A match that went off the 10th has holes 10 to 18 filled first, so
// the scan reads the wrong holes in the wrong order and a match won 8&6 on the 3rd green reads "8 up, no result".
//
// THE RULE. Rule 3.2a(3) (Rules of Golf): a match ends when one side leads by more holes than remain to be
// played. "Remain" is counted in the order the holes are PLAYED, so a hole's NUMBER is only its label.
//
// HOW EACH CELL IS ASSERTED, TWO WAYS
//   - GREEN today: the card handed over in PLAY order (rotated here, in the test, from the start hole) gives the
//     expected answer. That proves the expectation and the engine agree, so QS1's fix is only the rotation.
//   - `it.fails` today: the card as every reader hands it now (hole-NUMBER order, as stored) gives the expected
//     answer. Each title carries "QS1". When QS1 rotates the card inside the one function these start passing, and
//     vitest then reports `it.fails` as FAILED: the fixer deletes the `.fails` (the flip) and nothing else.
//   - A cell whose answer is the same in both orders is a plain `it` and says so.
//
// PRODUCT CONDITION FOR QS1'S BUILDER: the start hole is a REQUIRED argument of the one function (1 where the
// match went off the 1st), read from the group's start on the tee sheet, never guessed from which holes are filled.
//
// WHAT WAITS WITH QS1 (readers held by other work; see the `it.todo` lines at the foot): stroke-kept and four-ball
// cells, a Nassau by nines off the 10th (the front nine is holes 1 to 9 as NUMBERED, whenever played; the Golf Pro
// confirms), and the keeper's "No result yet" sentence.
//
// League points below are worked by hand from the counted holes (a hole won 1, a hole halved 1/2, the match +2 to
// its winner). The scheme's real constants come from the round's settings on main; the QS1 builder states them.

import { describe, it, expect } from "vitest";
import type { HoleResult } from "@/lib/domain/types";
import { countedHoles, matchIsOver, matchStandingText, resolveMatch } from "@/lib/domain/match";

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
  /** Whether main answers this cell differently from the Rules today (so the hole-number reading is `it.fails`). */
  mainIsWrong: boolean;
}

// The ONE table: QS1's builder and its browser spec read these same figures.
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
    // order the app today runs 1-3 Ann, 4-9 Bea, 10-14 Ann, 15-17 halved and closes it "2&1" (Ann 8, Bea 6).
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
    // on (1-9 all Ann, as a keeper can skip a hole). In play order the scan stops at the 12th: two holes count,
    // the 12th is the one named, NO closeout is proved beyond it. In hole-number order the app reads 1 to 10
    // as ten straight wins and closes it 10&8.
    name: "E: off the 10th, the 12th left blank stops the scan (no closeout beyond it)",
    startHole: 10,
    card: cardOf({ ...run(1, 9, "A"), 10: "A", 11: "A", ...run(13, 18, "A") }),
    expected: { complete: false, winner: null, resultText: "", played: 17, remaining: 1, holesWonA: 17, holesWonB: 0 },
    counted: null,
    mainIsWrong: true,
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
];

function resolvedFrom(cell: StartHoleCell, order: "play" | "number") {
  return resolveMatch(order === "play" ? inPlayOrder(cell.card, cell.startHole) : cell.card);
}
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

describe("QG1: a match that starts off the 10th, or in a shotgun, is decided in the order it was played", () => {
  describe("the engine given the card in PLAY order (green: the fix is only the rotation)", () => {
    for (const cell of START_HOLE_CELLS) {
      it(`${cell.name}`, () => {
        const played = inPlayOrder(cell.card, cell.startHole);
        expectResolution(resolveMatch(played), cell.expected);
        expect(matchIsOver(played)).toBe(cell.expected.complete);
        if (cell.counted) expect(tally(countedHoles(played))).toEqual(cell.counted);
      });
    }
  });

  describe("the card as every reader hands it now, in hole-number order", () => {
    for (const cell of START_HOLE_CELLS) {
      const body = () => {
        expectResolution(resolvedFrom(cell, "number"), cell.expected);
        expect(matchIsOver(cell.card)).toBe(cell.expected.complete);
        if (cell.counted) expect(tally(countedHoles(cell.card))).toEqual(cell.counted);
      };
      if (cell.mainIsWrong) it.fails(`${cell.name} [pinned for ${QS1}]`, body);
      else it(`${cell.name} [same in both orders: plain it]`, body);
    }
  });

  describe("Cell A2 in the standings: the margin, the counted holes and the league points", () => {
    const a2 = START_HOLE_CELLS[1];
    it("play order: 12 counted holes, Ann 8 + 4 halves at a half + 2 = 12, Bea 4 halves at a half = 2", () => {
      const counted = countedHoles(inPlayOrder(a2.card, a2.startHole));
      expect(counted).toHaveLength(12);
      expect(points(counted, "A")).toEqual([12, 2]);
    });
    it.fails(`hole-number order gives the same counted holes and points [pinned for ${QS1}]`, () => {
      const counted = countedHoles(a2.card);
      expect(counted).toHaveLength(12);
      expect(points(counted, "A")).toEqual([12, 2]);
    });
  });

  describe("Cell D: in play off the 10th", () => {
    // Ann wins 10 and 11, Bea wins 12, nothing else played: Ann 1 up through 3 with 15 to play; the next hole to
    // key is the 13th; never all square. resolveMatch counts only filled holes, so both orders agree today: plain
    // `it`. The keeper's "No result yet on holes 1 to 9" is the reader that differs, and waits with QS1.
    const card = cardOf({ 10: "A", 11: "A", 12: "B" });
    it("Ann 1 up with 15 to play, not all square", () => {
      const r = resolveMatch(inPlayOrder(card, 10));
      expect(r).toMatchObject({ played: 3, remaining: 15, lead: 1, complete: false });
      expect(matchStandingText(r, ANN, BEA)).toBe("Ann 1 up with 15 to play");
      expect(matchStandingText(resolveMatch(card), ANN, BEA)).toBe("Ann 1 up with 15 to play");
    });
    it("the next hole to key is the 13th (the first blank in PLAY order)", () => {
      const played = inPlayOrder(card, 10);
      const next = played.findIndex((h) => h === null);
      expect(holeNumberAt(next, 10)).toBe(13);
    });
  });

  describe("Cell E in play order: the 12th is the hole named", () => {
    it("the first blank in play order is the 12th, after exactly two counted holes", () => {
      const e = START_HOLE_CELLS[3];
      const played = inPlayOrder(e.card, e.startHole);
      const gap = played.findIndex((h) => h === null);
      expect(gap).toBe(2);
      expect(holeNumberAt(gap, e.startHole)).toBe(12);
    });
  });

  describe("CONTROLS: the same stories from the 1st tee give the same result in both orders", () => {
    for (const c of CONTROLS) {
      it(c.name, () => {
        expectResolution(resolveMatch(c.card), c.expected);
        expectResolution(resolveMatch(inPlayOrder(c.card, 1)), c.expected);
        expect(matchIsOver(c.card)).toBe(true);
      });
    }
  });

  describe("the cells can see a constant offset in the start hole", () => {
    // If the rotation were off by one hole (11 for 10, 4 or 6 for 5) the answers would differ: the table is not
    // satisfied by any start hole near the right one.
    for (const cell of START_HOLE_CELLS.filter((c) => c.mainIsWrong && !c.name.startsWith("E:"))) {
      for (const off of [-1, 1]) {
        it(`${cell.name}: read from the ${cell.startHole + off}th is NOT the expected result`, () => {
          const r = resolveMatch(inPlayOrder(cell.card, cell.startHole + off));
          const same =
            r.complete === cell.expected.complete &&
            r.resultText === cell.expected.resultText &&
            r.played === cell.expected.played;
          expect(same).toBe(false);
        });
      }
    }
  });

  // Held by other work, so named here rather than skipped silently (all with QS1):
  it.todo(`stroke-kept match off the 10th decided in play order (${QS1}; MatchStrokeKeeper.tsx and match-card.ts held)`);
  it.todo(`four-ball off the 10th decided in play order (${QS1}; match-from-cards.ts held)`);
  it.todo(`Nassau by nines off the 10th: the front nine is holes 1 to 9 as numbered (${QS1}; Golf Pro confirms)`);
  it.todo(`the keeper's "No result yet" names only holes before the last played, in play order (${QS1}; MatchKeeper.tsx held)`);
});
