import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { teamStandings } from "@/lib/services/teams";

/**
 * FA3c: A CLOSED STROKE ROUND DOES NOT PLACE A SIDE THAT STOPPED SHORT (Golf Pro ruling, 8 Dec 2026, Q4, HIGH).
 *
 * Rules of Golf, by hand, no code route. Stroke play needs a score for every hole (Rule 3.3b(3), 3.3c): a side
 * whose card holds twelve holes in a round of eighteen has not returned the round, and the Committee has closed it.
 * (Four-ball, Rule 23.2: the side's score for a hole is the better ball's.) Stableford is different: a hole
 * without a score is a hole of no points (Rule 21.1), so a short card is still a return and keeps its place.
 *
 * THE FIXTURE. Par 4 on all 18 holes (par 72), stroke index 1 to 18, every player on handicap 0 so net equals gross
 * and there is no allowance to work. Each side: ball a is the scoring ball, ball b is all sixes and never counts.
 *
 *   Hazel  ball a: twelve 3s then nothing                    = 36 for 12 holes, par for 12 = 48, so -12
 *   Cherry ball a: fifteen 4s and three 3s                   = 60 + 9 = 69, par 72, so -3
 *   Ash    ball a: sixteen 4s and two 3s                     = 64 + 6 = 70, par 72, so -2
 *   Hazel, whole: twelve 3s and six 4s                       = 36 + 24 = 60, par 72, so -12
 *
 * STROKE, ROUND CLOSED: Cherry 1st (-3), Ash 2nd (-2), Hazel unplaced (12 of 18 holes). Today Hazel is 1st.
 * STROKE, ROUND OPEN: the round is still on, Hazel leads through 12 on -12: Hazel 1, Cherry 2, Ash 3.
 * STROKE, EVERY CARD WHOLE (Hazel whole, -12): closed and open both read Hazel 1, Cherry 2, Ash 3.
 *
 * STABLEFORD (par 4, handicap 0: a 3 is 3 points, a 4 is 2, a 5 is 1, a 6 is 0, Rule 21.1), better ball:
 *   Hazel  twelve 3s then nothing                      = 12 x 3 = 36
 *   Cherry fifteen 4s and three 5s                     = 30 + 3 = 33
 *   Ash    eighteen 5s                                 = 18
 * CLOSED: Hazel 1 (36), Cherry 2 (33), Ash 3 (18): the short card is a return.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/matrix-team-round-short-side.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-SHORTSIDE";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const rep = (n: number, v: number) => new Array(n).fill(v);

const HAZEL_SHORT = rep(12, 3);
const HAZEL_WHOLE = [...rep(12, 3), ...rep(6, 4)];
const CHERRY = [...rep(15, 4), ...rep(3, 3)];
const ASH = [...rep(16, 4), ...rep(2, 3)];
const CHERRY_SF = [...rep(15, 4), ...rep(3, 5)];
const ASH_SF = rep(18, 5);
const SIX = (n: number) => rep(n, 6);

let eventId = "";
const stages: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function side(stageId: string, name: string, seed: number, a: number[]) {
  const team = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${name}`, seed } });
  for (const [i, strokes] of [a, SIX(a.length)].entries()) {
    const player = await prisma.player.create({
      data: { eventId, name: `${TAG} ${name} ${i} ${stageId.slice(-4)}`, email: "", handicap: 0, seed: seed * 2 + i, status: "confirmed" },
    });
    await prisma.teamMember.create({ data: { teamId: team.id, playerId: player.id, position: i } });
    await prisma.teamScorecard.create({
      data: { eventId, stageId, matchId: "", teamId: team.id, playerId: player.id, strokes: JSON.stringify(strokes) },
    });
  }
}

async function round(key: string, position: number, basis: string, closed: boolean, hazel: number[], cherry: number[], ash: number[]) {
  const s = await prisma.stage.create({
    data: {
      eventId, position, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: basis,
      closedAt: closed ? new Date() : null,
    },
  });
  stages[key] = s.id;
  await side(s.id, "Hazel", 1, hazel);
  await side(s.id, "Cherry", 2, cherry);
  await side(s.id, "Ash", 3, ash);
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id, name: `${TAG} four-ball`, status: "live", format: "stroke", dates: "", course: "Home", city: "",
        address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`, customPars: JSON.stringify(PARS),
        customYards: JSON.stringify(rep(18, 380)),
        customStrokeIndex: JSON.stringify(SI),
      },
    })
  ).id;
  await round("strokeClosedShort", 0, "net", true, HAZEL_SHORT, CHERRY, ASH);
  await round("strokeOpenShort", 1, "net", false, HAZEL_SHORT, CHERRY, ASH);
  await round("strokeClosedWhole", 2, "net", true, HAZEL_WHOLE, CHERRY, ASH);
  await round("strokeOpenWhole", 3, "net", false, HAZEL_WHOLE, CHERRY, ASH);
  await round("sfClosedShort", 4, "stableford", true, HAZEL_SHORT, CHERRY_SF, ASH_SF);
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const short = (n: string) => n.replace(`${TAG} `, "");
async function board(key: string, basis: string) {
  const rows = await teamStandings(eventId, stages[key], "Four-Ball", PARS, SI, basis);
  return rows.map((r) => [short(r.name), r.place, r.ranked, r.toPar, r.points] as const);
}

describe("FA3c: a closed four-ball stroke round and the side that stopped after twelve holes", () => {
  it("CONTROL: the fixture's figures are the hand-worked ones", () => {
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    expect(sum(HAZEL_SHORT) - 48).toBe(-12);
    expect(sum(CHERRY) - 72).toBe(-3);
    expect(sum(ASH) - 72).toBe(-2);
    expect(sum(HAZEL_WHOLE) - 72).toBe(-12);
  });

  // DEFECT FA3c: `teamStandings` ranks on `rankedFigureKnown` alone and never asks whether a CLOSED stroke round's
  // card is whole, so the 12-hole side is placed 1st over sides that played eighteen. Flip to `it` when the fix lands.
  it.fails("a side with 12 of 18 holes holds no place: Cherry (-3) is 1st, Ash (-2) is 2nd, Hazel is unplaced", async () => {
    const rows = await board("strokeClosedShort", "net");
    expect(rows.map((r) => [r[0], r[1], r[2]])).toEqual([
      ["Cherry", 1, true],
      ["Ash", 2, true],
      ["Hazel", null, false],
    ]);
  });

  it("CONTROL (Stableford): a short card is still a return and keeps its place: Hazel 36, Cherry 33, Ash 18", async () => {
    const rows = await board("sfClosedShort", "stableford");
    expect(rows.map((r) => [r[0], r[1], r[2], r[4]])).toEqual([
      ["Hazel", 1, true, 36],
      ["Cherry", 2, true, 33],
      ["Ash", 3, true, 18],
    ]);
  });

  it("CONTROL (open round): the round is still on, so Hazel is ranked through 12 holes: Hazel 1 (-12), Cherry 2, Ash 3", async () => {
    const rows = await board("strokeOpenShort", "net");
    expect(rows.map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ["Hazel", 1, true, -12],
      ["Cherry", 2, true, -3],
      ["Ash", 3, true, -2],
    ]);
  });

  it("CONTROL (every card whole): closed equals open, Hazel 1 (-12), Cherry 2 (-3), Ash 3 (-2)", async () => {
    const closed = await board("strokeClosedWhole", "net");
    const open = await board("strokeOpenWhole", "net");
    expect(closed).toEqual(open);
    expect(closed.map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ["Hazel", 1, true, -12],
      ["Cherry", 2, true, -3],
      ["Ash", 3, true, -2],
    ]);
  });
});
