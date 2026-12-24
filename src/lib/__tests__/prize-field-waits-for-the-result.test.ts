import { describe, it, expect, vi } from "vitest";

const decided = vi.hoisted(() => ({ by: "table" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/services/tournament-status", () => ({ tournamentStatusNow: async () => null }));
vi.mock("@/lib/services/tournament", () => ({ standingRows: () => [], resultView: (s: unknown) => s, decidedBy: () => decided.by, titleMatch: () => null, flightFinals: () => new Map(), notWorkedOutIn: () => ({ rounds: [], nobodyIsPlaced: false }), waitingRound: () => null }));
vi.mock("@/lib/services/me", () => ({ flightStandings: () => [] }));

import { prizeFieldFor } from "@/lib/services/prize-field";
import { PRIZE_AWARD_WAITS } from "@/lib/domain/prize-award";

/** The board's live leader must not be offered as "1." while the award is refused (WA-1). */
const state = {
  // Always on a real state: one draw, as every stroke-play event has.
  event: { status: "live", bracketMode: "single" },
  brackets: { winners: { rounds: [] }, consolation: { rounds: [] } },
  activeStage: { format: "Stroke Play" },
  boardIsStroke: true,
  groups: [],
  stages: [],
  confirmed: [
    { id: "b", name: "zz Bee" },
    { id: "a", name: "zz Ay" },
  ],
  strokeStandings: [{ player: { id: "b", name: "zz Bee" }, ranked: true, rank: 1 }],
  strokeStandingsOn: () => [
    { player: { id: "b", name: "zz Bee" }, ranked: true, rank: 1 },
    { player: { id: "a", name: "zz Ay" }, ranked: false, rank: 0 },
  ],
} as never;

describe("prizeFieldFor places nobody until play is over", () => {
  it("live: no place anywhere, name order, and the refusal is returned", () => {
    const f = prizeFieldFor(state, { step: "live" });
    expect(f.awardRefusal).toBe(PRIZE_AWARD_WAITS);
    expect(f.players.map((p) => [p.name, p.place])).toEqual([["zz Ay", null], ["zz Bee", null]]);
    expect(f.byScore.net!.every((p) => p.place === null)).toBe(true);
  });
  it("control: play over keeps the board's places and no refusal", () => {
    const f = prizeFieldFor(state, { step: "play-over" });
    expect(f.awardRefusal).toBeNull();
    expect(f.byScore.net!.find((p) => p.name === "zz Bee")!.place).toBe(1);
  });
  it("play over, and the rounds make no total: no refusal, and nobody placed", () => {
    decided.by = "nothing";
    const f = prizeFieldFor(state, { step: "play-over" });
    decided.by = "table";
    expect(f.awardRefusal).toBeNull();
    expect(f.byScore.net!.map((p) => p.place)).toEqual([null, null]);
  });
});
