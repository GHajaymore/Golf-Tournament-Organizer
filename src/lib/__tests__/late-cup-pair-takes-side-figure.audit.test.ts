import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PAIR LINED UP IN A BEST BALL CUP SESSION ALREADY UNDER WAY PLAYS THE PAIR'S FIGURE — THE CUP'S DOOR, ON REAL ROWS.
 *
 * Golf Pro ruling golfpro-f1515-1 (`docs/claude/handicaps-and-tees.md`): a player put on a side in a round already
 * frozen is written the RECEIVING side's figure, never the figure he froze at while on no side. The cup's
 * `addCupMatch` makes a pair for the session and is one of the doors (`late-pair-takes-side-figure.audit.test.ts`
 * is the league's). Written from the Rules, not from the code.
 *
 * THE FIGURES (Appendix C, a side of TWO, a cup session being MATCH play, `bestBallAllowance(2, n, true)`):
 *   - counting BOTH of its balls: every ball counts, the convention is 100%
 *   - counting ONE: the four-ball match play figure, 90%
 * and a Team Session froze every player at its own 90% while on no side. The allowance is taken of the EXACT
 * Course Handicap and rounded ONCE. The round is unrated (no tees), so each index IS the Course Handicap:
 *
 *                     index    100%            90% (as frozen = a pair counting one)
 *     Ann  (14.6)     14.6    14.6   -> 15    13.14 -> 13
 *     Bea  (12.4)     12.4    12.4   -> 12    11.16 -> 11
 *
 * THREE SESSIONS, each frozen the way a card freezes it, before a pair is lined up:
 *   "Best Ball", counting BOTH  -> the pair added late must play 100: 15 and 12
 *   "Best Ball", counting ONE   -> control, stays at 90: 13 and 11
 *   "Four-Ball", the count set to both so a wrong write would show -> not a "Best Ball", so nothing is written: 13 and 11
 *
 * NEEDS A060/A061 (`RoundHandicap.frozenAllowance`) applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/late-cup-pair-takes-side-figure.audit.test.ts
 */

const TAG = "zz-audit-late-cup-pair";
const prisma = new PrismaClient();

const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
let signedIn = true;
vi.mock("@/lib/auth", () => ({ getSession: async () => (signedIn ? session : null), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { addCupMatch } = await import("@/app/actions/cup");
const { freezeRoundHandicaps, roundHandicapsFor } = await import("@/lib/services/round-handicap");

let eventId = "";
const stage: Record<string, string> = {};
const p: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const figureOf = async (stageId: string, playerId: string) => {
  const row = (await roundHandicapsFor(eventId, stageId)).find((r) => r.playerId === playerId);
  return { allowance: row?.allowance, playing: row?.playing };
};

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} org`, kind: "society", timeZone: "UTC" } });
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id,
        name: `${TAG} cup`,
        status: "live",
        dates: "",
        course: "",
        city: "",
        address: "",
        regDeadline: "",
        capacity: 0,
        shareToken: `${TAG}-${process.pid}-${Date.now()}`,
      },
    })
  ).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });
  const blues = await prisma.group.create({ data: { eventId, name: `${TAG} Blues`, position: 0 } });
  const whites = await prisma.group.create({ data: { eventId, name: `${TAG} Whites`, position: 1 } });

  const roster: [string, number, string][] = [
    ["ann", 14.6, blues.id],
    ["bea", 12.4, blues.id],
    ["bystander", 20.0, blues.id],
    ["cat", 14.6, whites.id],
    ["dee", 12.4, whites.id],
  ];
  let seed = 0;
  for (const [key, handicap, groupId] of roster) {
    seed += 1;
    p[key] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${key}`, email: `${TAG}.${key}@example.invalid`, handicap, seed, status: "confirmed", groupId },
      })
    ).id;
  }

  const sessions: [string, string, number][] = [
    ["both", "Best Ball", 2],
    ["one", "Best Ball", 1],
    ["fourball", "Four-Ball", 2],
  ];
  for (const [position, [key, format, countBest]] of sessions.entries()) {
    stage[key] = (
      await prisma.stage.create({
        data: { eventId, position, type: "Team Session", format, holes: 18, scoringBasis: "net", countBest, description: `${TAG} ${key}` },
      })
    ).id;
    // The session is under way: a card is in (the bystander's own, on no side), and it FREEZES everybody as a card does.
    await prisma.scorecard.create({ data: { eventId, stageId: stage[key], playerId: p.bystander, strokes: JSON.stringify(new Array(18).fill(5)) } });
    await freezeRoundHandicaps(eventId, stage[key]);
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the cup sessions as they froze", () => {
  it("every player, on no side, froze at the Team Session's 90%: 14.6 plays 13, 12.4 plays 11, in all three", async () => {
    for (const key of ["both", "one", "fourball"]) {
      expect(await figureOf(stage[key], p.ann)).toEqual({ allowance: 90, playing: 13 });
      expect(await figureOf(stage[key], p.bea)).toEqual({ allowance: 90, playing: 11 });
    }
  });
});

describe("addCupMatch in a session already under way", () => {
  it("only staff may press it: with no session nothing is written and the figures do not move", async () => {
    signedIn = false;
    await expect(addCupMatch(stage.both, [p.ann, p.bea], [p.cat, p.dee])).rejects.toThrow(/Not authenticated/);
    signedIn = true;
    expect(await prisma.team.count({ where: { eventId } })).toBe(0);
    expect(await figureOf(stage.both, p.ann)).toEqual({ allowance: 90, playing: 13 });
  });

  it("a Best Ball pair counting BOTH balls, lined up after the freeze, plays 100% on both sides: 14.6 -> 15, 12.4 -> 12", async () => {
    const done = await addCupMatch(stage.both, [p.ann, p.bea], [p.cat, p.dee]);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    for (const [who, playing] of [[p.ann, 15], [p.bea, 12], [p.cat, 15], [p.dee, 12]] as const) {
      expect(await figureOf(stage.both, who)).toEqual({ allowance: 100, playing });
    }
  });

  it("control: a Best Ball pair counting ONE ball plays 90% as it froze, nothing moves: 14.6 -> 13, 12.4 -> 11", async () => {
    const done = await addCupMatch(stage.one, [p.ann, p.bea], [p.cat, p.dee]);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    for (const [who, playing] of [[p.ann, 13], [p.bea, 11], [p.cat, 13], [p.dee, 11]] as const) {
      expect(await figureOf(stage.one, who)).toEqual({ allowance: 90, playing });
    }
  });

  it("a Four-Ball session is not a Best Ball one: the match is made, nothing is written, the figure is the one it froze at", async () => {
    const done = await addCupMatch(stage.fourball, [p.ann, p.bea], [p.cat, p.dee]);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await prisma.team.count({ where: { eventId, stageId: stage.fourball } })).toBe(2);
    for (const [who, playing] of [[p.ann, 13], [p.bea, 11], [p.cat, 13], [p.dee, 11]] as const) {
      expect(await figureOf(stage.fourball, who)).toEqual({ allowance: 90, playing });
    }
  });

  it("a pair lined up in one session re-prices nobody in another, nor the bystander on no side", async () => {
    expect(await figureOf(stage.one, p.ann)).toEqual({ allowance: 90, playing: 13 });
    expect(await figureOf(stage.both, p.bystander)).toEqual({ allowance: 90, playing: 18 });
  });
});
