import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * THE FREEZE RECORDS THE PAR IT WAS WORKED FROM (GP-1a, 6 Dec 2026).
 *
 * `RoundHandicap.frozenPar` is written once, in the same statement as `frozen`: the eighteen-hole
 * par of the card the Course Handicap was worked from (`cardParOf`). Null means a round frozen
 * before the column existed, that is by the code that read the typed `Tee.par`; `frozenParNotice`
 * names exactly those rounds, with no clock to guess from.
 *
 * Here the set is typed 70 on a course whose card adds up to 72. A freeze that records the typed
 * par, or none, goes red.
 */
const db = vi.hoisted(() => ({
  createMany: vi.fn(),
  updateMany: vi.fn(),
  rows: [] as { playerId: string; override: number | null; frozen: number | null }[],
  noTees: false,
}));

const CARD_72 = JSON.stringify(new Array(18).fill(4));
const TEE = {
  id: "t1",
  courseId: "c1",
  name: "zz-white",
  gender: "M",
  position: 0,
  courseRating: 69.4,
  slopeRating: 124,
  par: 70,
  pars: "",
  yards: "",
  strokeIndex: "",
  course: { pars: CARD_72, strokeIndex: "" },
};
const PLAYER = { id: "p1", handicap: 12.5, handicapType: "18", teeId: null, gender: "M", groupId: null };

vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({
  prisma: {
    // The freeze also writes the allowance it priced at (S7, `frozenAllowance`), so it reads the round's format.
    stage: { findFirst: async () => ({ holes: 18, teeId: "t1", courseId: "c1", format: "Stroke Play", type: "Stroke Play Round", countBest: 0 }) },
    event: { findUnique: async () => ({ teePolicy: "own", defaultTeeId: "t1", courseId: "c1" }) },
    tee: { findMany: async () => (db.noTees ? [] : [TEE]) },
    group: { findMany: async () => [] },
    player: { findMany: async () => [PLAYER] },
    roundHandicap: {
      findMany: async () => db.rows,
      createMany: (a: unknown) => db.createMany(a),
      updateMany: (a: unknown) => db.updateMany(a),
    },
    $transaction: async (ops: unknown[]) => ops,
  },
}));

import { freezeRoundHandicaps } from "../services/round-handicap";

beforeEach(() => {
  db.createMany.mockReset();
  db.updateMany.mockReset();
  db.rows = [];
  db.noTees = false;
});

describe("the freeze writes the par of the card it worked from", () => {
  it("a new row carries frozenPar 72, the card's, not the typed 70", async () => {
    expect(await freezeRoundHandicaps("e1", "s1")).toBe(1);
    expect(db.createMany).toHaveBeenCalledTimes(1);
    const [row] = db.createMany.mock.calls[0][0].data;
    expect(row.frozenPar).toBe(72);
  });

  it("a row already held (an override, say) is frozen with frozenPar in the same statement", async () => {
    db.rows = [{ playerId: "p1", override: null, frozen: null }];
    expect(await freezeRoundHandicaps("e1", "s1")).toBe(1);
    expect(db.updateMany).toHaveBeenCalledTimes(1);
    expect(db.updateMany.mock.calls[0][0].data.frozenPar).toBe(72);
    expect(db.updateMany.mock.calls[0][0].where.frozen).toBeNull();
  });

  it("a player on no tees freezes with frozenPar 0, never null: null would name a round the NEW code froze", async () => {
    db.noTees = true;
    expect(await freezeRoundHandicaps("e1", "s1")).toBe(1);
    const [row] = db.createMany.mock.calls[0][0].data;
    expect(row.frozenPar).toBe(0);
    db.createMany.mockReset();
    db.rows = [{ playerId: "p1", override: null, frozen: null }];
    await freezeRoundHandicaps("e1", "s1");
    expect(db.updateMany.mock.calls[0][0].data.frozenPar).toBe(0);
  });
});
