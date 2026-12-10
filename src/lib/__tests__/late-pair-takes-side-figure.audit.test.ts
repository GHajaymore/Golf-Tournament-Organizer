import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PAIR PUT UP IN A BEST BALL ROUND ALREADY UNDER WAY PLAYS THE PAIR'S FIGURE — THE LEAGUE'S DOOR, ON REAL ROWS.
 *
 * Golf Pro ruling golfpro-f1515-1 (`docs/claude/handicaps-and-tees.md`): a player put on a side in a round already
 * frozen is written the RECEIVING side's figure, never the format's own figure he froze at while on no side. The
 * league's `nominatePair` is one of the doors (the tee sheet's Replace and the Teams screen's add are the others:
 * `substitute-takes-side-figure.audit.test.ts`). Written from the Rules, not from the code.
 *
 * THE FIGURES (Appendix C, a side of TWO at stroke play, `bestBallAllowance(2, n, false)`):
 *   - counting BOTH of its balls: every ball counts, the convention is 100%
 *   - counting ONE: the four-ball figure, 85%
 * and the format's own figure the round froze every player at while on no side is 85%. The allowance is taken of
 * the EXACT Course Handicap and rounded ONCE. The round is unrated (no tees), so each index IS the Course Handicap:
 *
 *                     index    100%            85% (the format's own = a pair counting one)
 *     Ann  (14.6)     14.6    14.6   -> 15    12.41 -> 12
 *     Bea  (12.4)     12.4    12.4   -> 12    10.54 -> 11
 *
 * TWO ROUNDS in one league week-set, each frozen the way a card freezes it, before either pair is put up:
 *   round 1 counts BOTH  -> the pair (Ann, Bea) put up late must play 100: 15 and 12
 *   round 2 counts ONE   -> the pair (Cat, Dee, same indexes) must stay at 85: 12 and 11 (control: nothing moves)
 *
 * NEEDS A060/A061 (`RoundHandicap.frozenAllowance`) applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/late-pair-takes-side-figure.audit.test.ts
 */

const TAG = "zz-audit-late-pair";
const prisma = new PrismaClient();

const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
let signedIn = true;
vi.mock("@/lib/auth", () => ({ getSession: async () => (signedIn ? session : null), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { nominatePair } = await import("@/app/actions/league");
const { freezeRoundHandicaps, roundHandicapsFor } = await import("@/lib/services/round-handicap");

let eventId = "";
let clubId = "";
const stage: Record<string, string> = {};
const p: Record<string, string> = {};

const INDEX: Record<string, number> = { ann: 14.6, bea: 12.4, cat: 14.6, dee: 12.4, bystander: 20.0 };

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
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} league`,
      status: "live",
      shape: "series",
      format: "stroke",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${process.pid}-${Date.now()}`,
      registrationToken: `${TAG}r-${process.pid}-${Date.now()}`,
    },
  });
  eventId = event.id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });
  clubId = (await prisma.group.create({ data: { eventId, name: `${TAG} Cardross`, position: 0 } })).id;

  let seed = 0;
  for (const key of Object.keys(INDEX)) {
    seed += 1;
    p[key] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${key}`, email: `${TAG}.${key}@example.invalid`, handicap: INDEX[key], seed, status: "confirmed", groupId: clubId },
      })
    ).id;
  }

  for (const [position, [key, countBest]] of ([["both", 2], ["one", 1]] as const).entries()) {
    stage[key] = (
      await prisma.stage.create({
        data: { eventId, position, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest },
      })
    ).id;
    // The round is under way: a card is in (the bystander's own, on no side), and it FREEZES everybody as a card does.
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

describe("the league rounds as they froze", () => {
  it("every player, on no side, froze at the format's own 85%: 14.6 plays 12, 12.4 plays 11, in both rounds", async () => {
    for (const key of ["both", "one"]) {
      expect(await figureOf(stage[key], p.ann)).toEqual({ allowance: 85, playing: 12 });
      expect(await figureOf(stage[key], p.bea)).toEqual({ allowance: 85, playing: 11 });
    }
  });
});

describe("nominatePair in a Best Ball round already under way", () => {
  it("only staff may press it: with no session nothing is written and the figures do not move", async () => {
    signedIn = false;
    await expect(nominatePair(stage.both, clubId, [p.ann, p.bea])).rejects.toThrow(/Not authenticated/);
    signedIn = true;
    expect(await prisma.team.count({ where: { eventId } })).toBe(0);
    expect(await figureOf(stage.both, p.ann)).toEqual({ allowance: 85, playing: 12 });
  });

  it("a pair counting BOTH balls, put up after the freeze, plays 100%: Ann 14.6 -> 15, Bea 12.4 -> 12", async () => {
    const done = await nominatePair(stage.both, clubId, [p.ann, p.bea]);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await figureOf(stage.both, p.ann)).toEqual({ allowance: 100, playing: 15 });
    expect(await figureOf(stage.both, p.bea)).toEqual({ allowance: 100, playing: 12 });
  });

  it("control: a pair counting ONE ball plays 85% as it froze, nothing moves: Cat 14.6 -> 12, Dee 12.4 -> 11", async () => {
    const done = await nominatePair(stage.one, clubId, [p.cat, p.dee]);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await figureOf(stage.one, p.cat)).toEqual({ allowance: 85, playing: 12 });
    expect(await figureOf(stage.one, p.dee)).toEqual({ allowance: 85, playing: 11 });
  });

  it("a pair put up in one round re-prices nobody in the other, nor the bystander on no side", async () => {
    expect(await figureOf(stage.one, p.ann)).toEqual({ allowance: 85, playing: 12 });
    expect(await figureOf(stage.both, p.cat)).toEqual({ allowance: 85, playing: 12 });
    expect(await figureOf(stage.both, p.bystander)).toEqual({ allowance: 85, playing: 17 });
  });
});
