import { describe, it, expect, vi, beforeEach } from "vitest";
import { courseHandicapExact, type CourseHandicaps } from "../domain/handicap";
import { roundHandicapKey } from "../domain/round-handicap";
import { playingHandicapInRound } from "../round-allowance";

/**
 * ONE PLAYER, ONE PLAYING HANDICAP, ON EVERY SCREEN OF A BEST BALL ROUND (PE review M1, 9 Dec 2026).
 *
 * The board, the Teams screen, skins and the print kit price a ball through `roundHandicapRows`; the
 * player's own card (`/play`, `/me/card`), every net side game's money, pick-ups and the result read
 * `loadEventState`, whose rows come from `eventRoundHandicapRows` and reach `strokeHandicapResolver`
 * (`state.strokeHandicapFor`). Until 9 Dec the second built its rows without the side figure, so a side of
 * four at best 1 played 75% on the board and 85% on the player's phone.
 *
 * Worked BY HAND (the PE review's case A), Appendix C best 1 of 4 at stroke play, 75%. Tee: Slope 131,
 * Course Rating 72.4, par 72. Exact Course Handicap = index x 131 / 113 + 0.4; the allowance of the EXACT
 * figure, rounded once, a half up:
 *
 *    1.1   1.675 x 0.75 =  1.256 ->  1      (85%:  1.424 ->  1)
 *   11.8  14.080 x 0.75 = 10.560 -> 11      (85%: 11.968 -> 12)
 *   19.4  22.890 x 0.75 = 17.168 -> 17      (85%: 19.457 -> 19)
 *   27.3  32.049 x 0.75 = 24.037 -> 24      (85%: 27.242 -> 27)
 */

const TEE = { courseRating: 72.4, slopeRating: 131, par: 72 };
const INDEX: Record<string, number> = { "zz-p1": 1.1, "zz-p2": 11.8, "zz-p3": 19.4, "zz-p4": 27.3 };
const IDS = Object.keys(INDEX);
const STAGE = { id: "zz-s1", format: "Best Ball", type: "Stroke Play Round", countBest: 0, holes: 18, scoringBasis: "net", handicapAllowance: 0, bestBallAtChange: "" };

const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({
  prisma: {
    team: {
      findMany: async () => [
        { id: "zz-t1", stageId: "zz-s1", members: ["zz-p1", "zz-p2", "zz-p3", "zz-p4"].map((playerId) => ({ playerId, player: { status: "confirmed" } })) },
      ],
    },
    stage: { findFirst: async () => ({ format: STAGE.format, type: STAGE.type, countBest: STAGE.countBest }) },
    roundHandicap: { findMany: async () => db.rows },
  },
}));

import { eventRoundHandicapRows, roundHandicapRows } from "../services/round-handicap";
import { strokeHandicapResolver } from "../services/tournament";

const exactOf = (id: string) => courseHandicapExact(INDEX[id], TEE);
/** The Course Handicaps a round's state carries: the exact figure and the whole number it rounds to. */
const courseHcp = Object.assign(new Map(IDS.map((id) => [id, Math.round(exactOf(id))])), {
  exact: (id: string) => exactOf(id),
  parStrokes: () => 0,
}) as unknown as CourseHandicaps;

async function onEveryScreen() {
  const board = await roundHandicapRows("zz-e1", STAGE.id);
  const state = await eventRoundHandicapRows("zz-e1", [STAGE], db.rows.map((r) => ({ ...r, stageId: STAGE.id })) as never);
  const strokeHandicapFor = strokeHandicapResolver({
    stageById: new Map([[STAGE.id, STAGE]]) as never,
    courseHcp9: courseHcp,
    courseHcp18: courseHcp,
    fallback: new Map(),
    roundHandicapFor: (playerId, stageId) => state.get(roundHandicapKey(stageId, playerId)) ?? null,
  });
  const member = (id: string) => ({ whole: Math.round(exactOf(id)), exact: exactOf(id), parStrokes: 0 });
  return {
    board: IDS.map((id) => playingHandicapInRound(STAGE, board.get(id) ?? null, member(id))),
    card: IDS.map((id) => strokeHandicapFor(id, STAGE.id)),
  };
}

beforeEach(() => {
  db.rows = [];
});

describe("a Best Ball side of four at best 1: the board, the player's card and the money read one figure", () => {
  it("CONTROL: by hand, 75% gives 1, 11, 17, 24 and 85% gives 1, 12, 19, 27", () => {
    const at = (pct: number) => IDS.map((id) => Math.floor(exactOf(id) * pct / 100 + 0.5 + 1e-9));
    expect(at(75)).toEqual([1, 11, 17, 24]);
    expect(at(85)).toEqual([1, 12, 19, 27]);
  });

  it("before a card: the board and the state (card, /me/card, side games, result) both play 75%", async () => {
    const { board, card } = await onEveryScreen();
    expect(board).toEqual([1, 11, 17, 24]);
    expect(card).toEqual([1, 11, 17, 24]);
  });

  it("once frozen at 75, both read the frozen figure", async () => {
    db.rows = IDS.map((playerId) => ({
      playerId,
      override: null,
      frozen: Math.round(exactOf(playerId)),
      frozenExact: exactOf(playerId),
      frozenParStrokes: 0,
      frozenAllowance: 75,
    }));
    const { board, card } = await onEveryScreen();
    expect(card).toEqual(board);
    expect(card).toEqual([1, 11, 17, 24]);
  });

  it("a round frozen before the per-side figure: both keep the 85% it was played at", async () => {
    db.rows = IDS.map((playerId) => ({
      playerId,
      override: null,
      frozen: Math.round(exactOf(playerId)),
      frozenExact: exactOf(playerId),
      frozenParStrokes: 0,
      frozenAllowance: null,
    }));
    const { board, card } = await onEveryScreen();
    expect(card).toEqual(board);
    expect(card).toEqual([1, 12, 19, 27]);
  });
});
