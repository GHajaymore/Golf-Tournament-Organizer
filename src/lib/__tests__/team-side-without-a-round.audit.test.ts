import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { loadEventState } from "@/lib/services/tournament";
import { liveBoard } from "@/lib/services/live-board";
import { roundReadyToClose } from "@/lib/domain/round-ready";

/**
 * A TEAM SIDE CREATED WITH NO ROUND SET (`createTeam(..., null)`) AND THE ROUND'S "N OF M" (probe, 9 Dec 2026)
 *
 * Found in the PE's re-read of 6e2fe6c0d (#1695). `roundProgress` takes a round's sides as `teamSides.filter(t =>
 * t.stageId === s.id)`, so a side whose `Team.stageId` is null belongs to no round and is skipped.
 *
 * The round: "Best Ball", two to a side, best two balls count, strokes, gross, eighteen par 4s, event live, round not
 * closed. Every player has filed 4s at all eighteen holes on this round (the cards name the round); the side has no
 * round of its own on the Team row.
 *
 * Expected, by hand: one side, both members' cards in at every hole, so the round has 1 side and 1 is in:
 * "1 of 1", FINAL, ready to close. What the app says today: 0 of 0, never FINAL. It errs SAFE (the round stays Live and
 * never shows a false FINAL), but a round whose every card is in cannot finish. The probe is `it.fails`: when the fix
 * lands it goes green and Vitest reports the marker as the thing to remove.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/team-side-without-a-round.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-side-no-round";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const FOURS = JSON.stringify(PARS);

let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** One live Best Ball round with one side of two, every card in. `sideHasRound` is whether the Team row names the round. */
async function build(key: string, sideHasRound: boolean) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${key}`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${key}-${process.pid}-${Date.now()}`,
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
  const team = await prisma.team.create({
    data: { eventId: event.id, stageId: sideHasRound ? stage.id : null, name: `${TAG} side ${key}`, seed: 1 },
  });
  for (const [i, who] of ["Ann", "Bea"].entries()) {
    const p = await prisma.player.create({
      data: {
        eventId: event.id,
        name: `${TAG} ${who} ${key}`,
        email: `${TAG}.${key}.${who}@example.invalid`.toLowerCase(),
        seed: i + 1,
        status: "confirmed",
        handicap: 0,
      },
    });
    await prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position: i } });
    await prisma.teamScorecard.create({
      data: { eventId: event.id, stageId: stage.id, teamId: team.id, playerId: p.id, strokes: FOURS },
    });
  }
  return event.id;
}

/** What the board and the dashboard are handed: the round's progress in sides, FINAL, and "ready to close". */
async function doneness(eventId: string) {
  const bp = (await loadEventState(eventId))!.boardProgress;
  return {
    unit: bp.unit,
    certified: bp.certified,
    total: bp.total,
    readyToClose: roundReadyToClose({ ...bp, needsApproval: false, closed: false }),
    final: (await liveBoard(eventId))!.allIn,
  };
}

let withRound = "";
let withoutRound = "";

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  withRound = await build("with-round", true);
  withoutRound = await build("no-round", false);
}, 60_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("a team side whose Team row names no round, every card in", () => {
  it("CONTROL: a side with its round set, every card in, is 1 of 1, FINAL and ready to close", async () => {
    expect(await doneness(withRound)).toEqual({ unit: "sides", certified: 1, total: 1, readyToClose: true, final: true });
  });

  // THE DEFECT: the side is skipped, so the round counts 0 sides and can never reach FINAL.
  it.fails("the side counts toward the round's sides, and the round reaches FINAL once its card is in", async () => {
    expect(await doneness(withoutRound)).toEqual({ unit: "sides", certified: 1, total: 1, readyToClose: true, final: true });
  });

  // Pins the safe direction of today's fault, so a "fix" that guessed FINAL early would be seen: never a false FINAL.
  it("errs safe today: the round never shows FINAL on a count of nothing", async () => {
    const d = await doneness(withoutRound);
    expect(d.total).toBe(0);
    expect(d.final).toBe(false);
    expect(d.readyToClose).toBe(false);
  });
});
