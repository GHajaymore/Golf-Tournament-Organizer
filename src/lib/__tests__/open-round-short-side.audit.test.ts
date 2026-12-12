import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { loadEventState } from "@/lib/services/tournament";
import { roundOutcomesFor } from "@/lib/services/tournament-result";
import { teamStandings } from "@/lib/services/teams";
import { liveBoard } from "@/lib/services/live-board";
import { roundReadyToClose, roundReadyWord } from "@/lib/domain/round-ready";

/**
 * AN OPEN ROUND, EVERY SIDE THRU 18, ONE SIDE A BALL SHORT AT ONE HOLE. WHO DOES THE ROUND LINE NAME?
 * (reviewer's follow-up on #1686, probed on #1688 and fixed after it, 9 Dec 2026)
 *
 * The round: "Best Ball", sides of three, the round counts the best TWO balls (`Stage.countBest` 2), strokes, gross,
 * scratch (handicap 0), eighteen par 4s (a side's par is 8 a hole, 144). The event is LIVE and the round is NOT closed.
 *
 *   Side Q  Dot, Eve 4s at every hole, Fay 5s: best two 4 + 4 = 8 at each of 18 holes = 144 (level par).
 *   Side X  Ann 3 at the 1st, 4s after; Bea 4s at holes 1-17, NO SCORE yet at the 18th; Cy 5s at holes 1-17, none at 18.
 *           Hole 1: 3 + 4 = 7. Holes 2-17: 16 x (4 + 4) = 128. Holes 1-17 = 135 (par 136, -1).
 *           Hole 18: Ann's 4 alone, ONE ball where the round counts two, so the side has no score there YET.
 *           X has BEGUN 18 holes (thru 18) and COMPLETED 17.
 *
 * What the Rules say. The round is not over: Bea's 18th may still be entered. A best-two side's score at a hole is two
 * balls (Rule 3.3c, through the committee's terms of a form the Rules do not name), and until X has two at the 18th it
 * has no total. But whatever Bea (or Cy) holes the ball in, X cannot lose to Q on the paper:
 *   Bea 4 (the control below): X = 135 + (4 + 4) = 143 gross, to Q's 144.  X wins by one.
 *   Bea 5 / Cy 5: X = 135 + (4 + 5) = 144, level with Q: a tie, not a Q win.
 * Q wins outright only if the best-two at the 18th were 10 or more (Ann 4 + 6 or worse), a double bogey in the
 * ball that counts. So at the moment the cards stand, with X's 18th short, X is NOT out of it: the answer for the
 * round is "not decided", not "Q, 144".
 *
 * Expected, by hand:
 *   the board (open round, provisional): X 1st, thru 18, on -1 (139 over par 140, charged par only for the balls that
 *     counted); Q 2nd, thru 18, level par.
 *   the round line (open round): "1 side still on the course" (pending), as the sibling cells' BEST_TWO_LIVE says,
 *     OR at least not "Q, 144 gross, unofficial".
 *
 * What the line said before the fix (measured on #1688): `sidesOut` counted begun sides with `played < 18`; X's
 * `played` is 18 (begun), so nobody was out; the winner filter then counts COMPLETE holes (`t.complete ?? t.played >= 18`),
 * X has 17 and was dropped, and the line named Q on 144 gross, marked unofficial, while the board placed X 1st.
 * The rule: on an UNCLOSED stroke round a begun side is out until its card is in (`sideCardState`, domain/side-card.ts):
 * every ball that counts at a hole is there, or nobody is left to add it. Stableford needs any ball at each hole.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/open-round-short-side.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-open-short-side";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

type Hole = number | null;
const fours = (changed: Record<number, Hole> = {}): Hole[] =>
  Array.from({ length: 18 }, (_, i) => (i + 1 in changed ? changed[i + 1] : 4));
const sum = (xs: Hole[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

type Side = { side: string; players: Array<{ who: string; strokes: Hole[] }> };
const SIDE_Q: Side = {
  side: "Q",
  players: [
    { who: "Dot", strokes: fours() },
    { who: "Eve", strokes: fours() },
    { who: "Fay", strokes: Array.from({ length: 18 }, () => 5) },
  ],
};
const sideX = (beaAt18: Hole): Side => ({
  side: "X",
  players: [
    { who: "Ann", strokes: fours({ 1: 3 }) },
    { who: "Bea", strokes: fours({ 18: beaAt18 }) },
    { who: "Cy", strokes: [...Array.from({ length: 17 }, () => 5), null] },
  ],
});

type Fixture = { key: string; sides: Side[]; eventId: string; stageId: string };
const SHORT: Fixture = { key: "open-short", sides: [SIDE_Q, sideX(null)], eventId: "", stageId: "" };
const ENTERED: Fixture = { key: "open-entered", sides: [SIDE_Q, sideX(4)], eventId: "", stageId: "" };

let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function build(fx: Fixture) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${fx.key}`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${fx.key}-${process.pid}-${Date.now()}`,
      leaderboardVisibility: "public",
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      description: "Round 1",
      type: "Stroke Play Round",
      format: "Best Ball",
      scoringBasis: "gross",
      handicapAllowance: 100,
      countBest: 2,
      holes: 18,
      closedAt: null,
    },
  });
  for (const [s, { side, players }] of fx.sides.entries()) {
    const team = await prisma.team.create({ data: { eventId: event.id, stageId: stage.id, name: `${TAG} side ${side}`, seed: s + 1 } });
    for (const [i, { who, strokes }] of players.entries()) {
      const p = await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${who} ${fx.key}`,
          email: `${TAG}.${fx.key}.${who}@example.invalid`.toLowerCase(),
          seed: s * 3 + i + 1,
          status: "confirmed",
          handicap: 0,
        },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position: i } });
      await prisma.teamScorecard.create({
        data: { eventId: event.id, stageId: stage.id, teamId: team.id, playerId: p.id, strokes: JSON.stringify(strokes) },
      });
    }
  }
  fx.eventId = event.id;
  fx.stageId = stage.id;
}

const board = (fx: Fixture) => teamStandings(fx.eventId, fx.stageId, "Best Ball", PARS, SI, "gross", 100, null, 2);
const lineOf = async (fx: Fixture) => (await roundOutcomesFor((await loadEventState(fx.eventId))!))[0].outcome;
const side = (s: string) => `${TAG} side ${s}`;
/** What the board and the dashboard are handed: the round's progress in sides, FINAL, and "ready to close". */
const doneness = async (fx: Fixture) => {
  const bp = (await loadEventState(fx.eventId))!.boardProgress;
  return {
    unit: bp.unit,
    certified: bp.certified,
    total: bp.total,
    readyToClose: roundReadyToClose({ ...bp, needsApproval: false, closed: false }),
    final: (await liveBoard(fx.eventId))!.allIn,
  };
};
/** The paper: the two best balls added at a hole, or null where fewer than two are in. */
const best2 = (players: Side["players"], hole: number) => {
  const balls = players.map((p) => p.strokes[hole]).filter((s): s is number => s != null).sort((a, b) => a - b);
  return balls.length >= 2 ? balls[0] + balls[1] : null;
};
const total = (players: Side["players"]) =>
  Array.from({ length: 18 }, (_, h) => best2(players, h)).reduce<number>((a, b) => a + (b ?? 0), 0);

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  await build(SHORT);
  await build(ENTERED);
}, 60_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("an open best-two stroke round, every side thru 18, side X a ball short at the 18th", () => {
  it("the paper: Q 144; X 135 over seventeen complete holes, the 18th one ball; with Bea's 4 entered X is 143", () => {
    expect(total(SIDE_Q.players)).toBe(144);
    expect(total(SHORT.sides[1].players)).toBe(135);
    expect(best2(SHORT.sides[1].players, 17)).toBeNull();
    expect(total(ENTERED.sides[1].players)).toBe(143);
    expect(sum(SHORT.sides[1].players[0].strokes)).toBe(3 + 17 * 4);
  });

  it("the board places X provisionally 1st (thru 18, 17 complete), Q 2nd", async () => {
    const rows = await board(SHORT);
    expect(rows.map((r) => [r.name, r.place, r.played, r.complete])).toEqual([
      [side("X"), 1, 18, 17],
      [side("Q"), 2, 18, 18],
    ]);
  });

  // THE FINDING, FIXED. X is the board's 1st and its second ball at the 18th may still be entered (a 4 wins it by one,
  // a 5 ties): the line waits, as it does for a side that has not reached the 18th. It named Q on 144 gross before.
  it("the line does not name Q while X is a ball short: it waits ('1 side still on the course')", async () => {
    expect(await lineOf(SHORT)).toMatchObject({ kind: "pending", note: "1 side still on the course" });
  });

  // THE PE REVIEW ON #1695 (MUST-2): `roundProgress` counted a side returned on any ball, so on this very fixture the
  // public board said FINAL and the dashboard "Every side's card is in" while the line said X was still out.
  it("the board is not FINAL and the dashboard does not say every side's card is in while X is a ball short", async () => {
    expect(await doneness(SHORT)).toEqual({ unit: "sides", certified: 1, total: 2, readyToClose: false, final: false });
    expect(roundReadyWord("sides")).toBe("Every side's card is in");
  });

  it("CONTROL: with Bea's 4 entered both sides are in, the board is FINAL-ready and the round ready to close", async () => {
    expect(await doneness(ENTERED)).toEqual({ unit: "sides", certified: 2, total: 2, readyToClose: true, final: true });
  });

  it("CONTROL: with Bea's 4 at the 18th entered, X is 143, the board's 1st, and the line names X (unofficial)", async () => {
    const rows = await board(ENTERED);
    expect(rows.map((r) => [r.name, r.place, r.played, r.complete])).toEqual([
      [side("X"), 1, 18, 18],
      [side("Q"), 2, 18, 18],
    ]);
    const outcome = await lineOf(ENTERED);
    if (outcome.kind !== "team") throw new Error(`the round line is ${outcome.kind}`);
    expect(outcome.winners).toEqual([{ name: side("X"), score: "143 gross" }]);
    expect(outcome.unofficial).toBe(true);
  });
});
