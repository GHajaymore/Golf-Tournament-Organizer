import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CourseHandicaps } from "../domain/handicap";
import { roundHandicapKey } from "../domain/round-handicap";
import { playingHandicapInRound } from "../round-allowance";

/**
 * A BEST BALL SIDE OF THREE: ONE PLAYING HANDICAP ON THE BOARD AND ON THE PLAYER'S CARD (PE re-read of
 * #1515 / #1596, S-c, 9 Dec 2026). `best-ball-one-figure-on-every-screen.test.ts` proves it for a side of four;
 * this is the side of three, in every count it can be played at, at stroke play and in a match, with a side of
 * four drawn beside it in the same round so a figure taken from the wrong side shows.
 *
 * The board, the Teams screen, skins and the print kit price a ball through `roundHandicapRows`; the player's
 * own card (`/play`, `/me/card`), every net side game's money (`gameNets` asks `state.strokeHandicapFor` for the
 * strokes it nets off) and the result read `loadEventState`, whose rows come from `eventRoundHandicapRows`
 * into `strokeHandicapResolver`. The money on real rows is `best-ball-side-of-three-money.audit.test.ts`.
 *
 * THE FIGURES, from the Golf Pro's ruling of 9 Dec (golf-rulings-s7-c2-9dec), Appendix C by count and size:
 *
 *     side of 3   best 1   85 stroke   90 match    club convention (Appendix C has no three-ball row)
 *     side of 3   best 2   85          90          club convention
 *     side of 3   all 3   100         100          club convention (every ball counts: nothing is picked)
 *     side of 4   best 1   75 (Rules)  90  ·  best 2  85 (Rules) 90  ·  best 3  100 (Rules) 90
 *
 * WORKED BY HAND, by a route the code does not take: whole numbers only. Tee Slope 131, Course Rating 72.4,
 * par 72, so Course Handicap = Index x 131 / 113 + (72.4 - 72) (Rules of Handicapping 6.1a). In tenths of an
 * index and tenths of a rating, the EXACT course handicap is  (tenths x 131 + (724 - 720) x 113) / 1130,  the
 * allowance is taken of that exact figure and only then rounded, a half up (6.2a):
 *
 *     playing = floor((2n + d) / 2d),   n = (tenths x 131 + 4 x 113) x pct,   d = 113000
 *
 *     Index   exact CH    x85            x90            x100       (85% of the ROUNDED 9 would be 8)
 *      7.1     8.631      7.336 ->  7    7.768 ->  8    8.631 ->  9
 *     15.2    18.021     15.318 -> 15   16.219 -> 16   18.021 -> 18
 *     24.9    29.266     24.876 -> 25   26.340 -> 26   29.266 -> 29
 *
 * The side of four (1.1, 11.8, 19.4, 27.3; exact 1.675, 14.080, 22.890, 32.049):
 *     75: 1, 11, 17, 24     85: 1, 12, 19, 27     90: 2, 13, 21, 29     100: 2, 14, 23, 32
 */

const SLOPE = 131;
const RATING_TENTHS = 724;
const PAR = 72;
/** The exact course handicap in 1130ths, from an index in tenths: no floating point on the way. */
const exactNumerator = (tenths: number) => tenths * SLOPE + (RATING_TENTHS - PAR * 10) * 113;
/** The playing handicap at `pct`, rounded once, a half up (Rule 6.2a), in integers. */
const byHand = (tenths: number, pct: number) => {
  const n = exactNumerator(tenths) * pct;
  const d = 113000;
  return Math.floor((2 * n + d) / (2 * d));
};

const THREE: Record<string, number> = { "zz-t1": 71, "zz-t2": 152, "zz-t3": 249 };
const FOUR: Record<string, number> = { "zz-f1": 11, "zz-f2": 118, "zz-f3": 194, "zz-f4": 273 };
const TENTHS: Record<string, number> = { ...THREE, ...FOUR };
const THREE_IDS = Object.keys(THREE);
const FOUR_IDS = Object.keys(FOUR);

type Round = { id: string; format: string; type: string; countBest: number; holes: number; scoringBasis: string; handicapAllowance: number; bestBallAtChange: string };
const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  stage: { id: "zz-s1", format: "Best Ball", type: "Stroke Play Round", countBest: 1, holes: 18, scoringBasis: "net", handicapAllowance: 0, bestBallAtChange: "" } as Round,
}));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({
  prisma: {
    team: {
      findMany: async () => [
        { id: "zz-side-three", stageId: "zz-s1", members: ["zz-t1", "zz-t2", "zz-t3"].map((playerId) => ({ playerId, player: { status: "confirmed" } })) },
        {
          id: "zz-side-four",
          stageId: "zz-s1",
          members: ["zz-f1", "zz-f2", "zz-f3", "zz-f4"].map((playerId) => ({ playerId, player: { status: "confirmed" } })),
        },
      ],
    },
    stage: { findFirst: async () => ({ format: db.stage.format, type: db.stage.type, countBest: db.stage.countBest }) },
    roundHandicap: { findMany: async () => db.rows },
  },
}));

import { eventRoundHandicapRows, roundHandicapRows } from "../services/round-handicap";
import { strokeHandicapResolver } from "../services/tournament";

/** The exact course handicap, as the round's state carries it (worked here, not by `courseHandicapExact`). */
const exactOf = (id: string) => exactNumerator(TENTHS[id]) / 1130;
const courseHcp = Object.assign(new Map(Object.keys(TENTHS).map((id) => [id, Math.round(exactOf(id))])), {
  exact: (id: string) => exactOf(id),
  parStrokes: () => 0,
}) as unknown as CourseHandicaps;

/** Every player's figure as the BOARD prices it and as the player's CARD (and the money) prices it. */
async function onEveryScreen(ids: string[]) {
  const stage = db.stage;
  const board = await roundHandicapRows("zz-e1", stage.id);
  const state = await eventRoundHandicapRows("zz-e1", [stage], db.rows.map((r) => ({ ...r, stageId: stage.id })) as never);
  const strokeHandicapFor = strokeHandicapResolver({
    stageById: new Map([[stage.id, stage]]) as never,
    courseHcp9: courseHcp,
    courseHcp18: courseHcp,
    fallback: new Map(),
    roundHandicapFor: (playerId, stageId) => state.get(roundHandicapKey(stageId, playerId)) ?? null,
  });
  const member = (id: string) => ({ whole: Math.round(exactOf(id)), exact: exactOf(id), parStrokes: 0 });
  return {
    board: ids.map((id) => playingHandicapInRound(stage, board.get(id) ?? null, member(id))),
    card: ids.map((id) => strokeHandicapFor(id, stage.id)),
  };
}

const round = (type: string, countBest: number, handicapAllowance = 0) => {
  db.stage = { id: "zz-s1", format: "Best Ball", type, countBest, holes: 18, scoringBasis: "net", handicapAllowance, bestBallAtChange: "" };
};

beforeEach(() => {
  db.rows = [];
  round("Stroke Play Round", 1);
});

describe("the figures, by hand", () => {
  it("CONTROL: the side of three at 85 / 90 / 100 and the four at 75 / 85 / 90 / 100, one absolute row each", () => {
    const three = (pct: number) => THREE_IDS.map((id) => byHand(THREE[id], pct));
    const four = (pct: number) => FOUR_IDS.map((id) => byHand(FOUR[id], pct));
    expect(three(85)).toEqual([7, 15, 25]);
    expect(three(90)).toEqual([8, 16, 26]);
    expect(three(100)).toEqual([9, 18, 29]);
    expect(four(75)).toEqual([1, 11, 17, 24]);
    expect(four(85)).toEqual([1, 12, 19, 27]);
    expect(four(90)).toEqual([2, 13, 21, 29]);
    expect(four(100)).toEqual([2, 14, 23, 32]);
    // Allowance before rounding: 85% of the ROUNDED 7.1 (9) is 7.65, which would be 8.
    expect(Math.floor(9 * 0.85 + 0.5)).toBe(8);
  });
});

/**
 * Each cell: the round's type and count, then what the three and the four play. The three's row is written out
 * whole (the subject of this file); the four beside it is the by-hand route above.
 */
const CELLS: Array<{ name: string; type: string; countBest: number; three: number[]; threePct: number; fourPct: number }> = [
  { name: "stroke play, best 1", type: "Stroke Play Round", countBest: 1, three: [7, 15, 25], threePct: 85, fourPct: 75 },
  { name: "stroke play, best 2", type: "Stroke Play Round", countBest: 2, three: [7, 15, 25], threePct: 85, fourPct: 85 },
  { name: "stroke play, all 3 (best 3 for the four)", type: "Stroke Play Round", countBest: 3, three: [9, 18, 29], threePct: 100, fourPct: 100 },
  { name: "a match, best 1", type: "Round Robin", countBest: 1, three: [8, 16, 26], threePct: 90, fourPct: 90 },
  { name: "a match, best 2", type: "Round Robin", countBest: 2, three: [8, 16, 26], threePct: 90, fourPct: 90 },
  { name: "a match, all 3 (best 3 for the four)", type: "Round Robin", countBest: 3, three: [9, 18, 29], threePct: 100, fourPct: 90 },
];

describe("a side of three, before its first card: the board and the player's card read one figure", () => {
  for (const cell of CELLS) {
    it(`${cell.name}: the three play ${cell.threePct}% (${cell.three.join(", ")}), the four beside them ${cell.fourPct}%`, async () => {
      round(cell.type, cell.countBest);
      expect(THREE_IDS.map((id) => byHand(THREE[id], cell.threePct))).toEqual(cell.three);
      const three = await onEveryScreen(THREE_IDS);
      expect(three.board, "the board").toEqual(cell.three);
      expect(three.card, "the player's card, and the money netted off it").toEqual(cell.three);
      const four = await onEveryScreen(FOUR_IDS);
      const fourByHand = FOUR_IDS.map((id) => byHand(FOUR[id], cell.fourPct));
      expect(four.board).toEqual(fourByHand);
      expect(four.card).toEqual(fourByHand);
    });
  }
});

describe("a side of three once its round has frozen", () => {
  const frozenAt = (pct: number | null) =>
    [...THREE_IDS, ...FOUR_IDS].map((playerId) => ({
      playerId,
      override: null,
      frozen: Math.round(exactOf(playerId)),
      frozenExact: exactOf(playerId),
      frozenParStrokes: 0,
      frozenAllowance: pct === null ? null : THREE_IDS.includes(playerId) ? pct : 75,
    }));

  it("best 1, frozen at the three's 85 (the four's 75): both screens keep 7, 15, 25", async () => {
    db.rows = frozenAt(85);
    const { board, card } = await onEveryScreen(THREE_IDS);
    expect(board).toEqual([7, 15, 25]);
    expect(card).toEqual(board);
  });

  it("all 3, frozen at 100: both screens keep 9, 18, 29", async () => {
    round("Stroke Play Round", 3);
    db.rows = frozenAt(100);
    const { board, card } = await onEveryScreen(THREE_IDS);
    expect(board).toEqual([9, 18, 29]);
    expect(card).toEqual(board);
  });

  it("all 3, frozen before the per-side figure (no stored figure): both keep the 85 it was played at, not 100", async () => {
    round("Stroke Play Round", 3);
    db.rows = frozenAt(null);
    const { board, card } = await onEveryScreen(THREE_IDS);
    expect(board).toEqual([7, 15, 25]);
    expect(card).toEqual(board);
  });

  it("all 3 in a match, the committee's own 90 set on the round: both read 8, 16, 26 for every side", async () => {
    round("Round Robin", 3, 90);
    const { board, card } = await onEveryScreen(THREE_IDS);
    expect(board).toEqual([8, 16, 26]);
    expect(card).toEqual(board);
  });
});
