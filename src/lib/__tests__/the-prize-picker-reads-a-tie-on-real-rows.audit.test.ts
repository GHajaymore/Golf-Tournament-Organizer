import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { loadEventState } from "@/lib/services/tournament";
import { prizeFieldFor } from "@/lib/services/prize-field";
import { pickerFor } from "@/lib/domain/one-prize";

/**
 * THE PRIZE PICKER, ON REAL ROWS, WHERE TWO PLAYERS ARE LEVEL AT THE TOP (FB5, #1752).
 *
 * `one-prize.test.ts` hands the picker invented options. This one lets the real board make them: a stroke
 * round on a par-72 card (every par a 4), three scratch players, three stored cards.
 *
 *     Ayla   eighteen 4s = 72    Bram   eighteen 4s = 72    Cora   eighteen 5s = 90
 *
 * Worked from the Rules of Golf (Rule 3.3, the lower total wins; Rule 5.1 ties are the committee's, here no
 * countback can part two identical cards): Ayla and Bram share first, "T1"; Cora is third, "3".
 *
 * While nobody holds a prize, the picker for a counting line offers Ayla and Bram as level and suggests NEITHER
 * ("the committee decides"). Once Ayla holds the gross prize she is refused the net, so Bram is alone among those
 * who may take it: he is suggested, and still printed "T1" because the board's place is shared. Level with a
 * player who may not take the prize leaves nothing to decide.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-PICKERTIE";
const ids: Record<string, string> = {};
let eventId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id,
        name: `${TAG} medal`,
        status: "live",
        format: "stroke",
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${process.pid}`,
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(380)),
        customStrokeIndex: JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]),
      },
    })
  ).id;
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net" },
  });
  // A seed each: the board reads the field by seed, and two of the same seed come back in either order.
  for (const [who, score, seed] of [["Ayla", 4, 1], ["Bram", 4, 2], ["Cora", 5, 3]] as const) {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: `${TAG}-${who}@example.invalid`.toLowerCase(), status: "confirmed", seed, handicap: 0 },
    });
    ids[who] = p.id;
    await prisma.scorecard.create({
      data: { eventId, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(new Array(18).fill(score)), status: "approved" },
    });
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const nameOf = (id: string) => Object.keys(ids).find((k) => ids[k] === id);

describe("the picker on a real tie for first", () => {
  it("CONTROL: the board shares first between Ayla and Bram and puts Cora third", async () => {
    const state = (await loadEventState(eventId))!;
    const field = prizeFieldFor(state, { step: "completed" });
    expect(field.byScore.net!.map((o) => [nameOf(o.id), o.place])).toEqual([["Ayla", 1], ["Bram", 1], ["Cora", 3]]);
  });

  it("nobody holds a prize: the two are level, T1, and neither is suggested", async () => {
    const state = (await loadEventState(eventId))!;
    const field = prizeFieldFor(state, { step: "completed" });
    const prizes = [{ id: "n", category: "Best net", winnerId: null, counts: true }];
    const picker = pickerFor(field.byScore.net!, prizes, "n", true);
    expect(picker.free.map((o) => [nameOf(o.id), o.placeText, o.tied, o.suggested, o.undecided])).toEqual([
      ["Ayla", "T1", true, false, true],
      ["Bram", "T1", true, false, true],
      ["Cora", "3", false, false, false],
    ]);
  });

  it("Ayla holds the gross prize: Bram is alone among those who may take the net, so he is suggested, still T1", async () => {
    const state = (await loadEventState(eventId))!;
    const field = prizeFieldFor(state, { step: "completed" });
    const prizes = [
      { id: "g", category: "Best gross", winnerId: ids.Ayla, counts: true },
      { id: "n", category: "Best net", winnerId: null, counts: true },
    ];
    const picker = pickerFor(field.byScore.net!, prizes, "n", true);
    expect(picker.free.map((o) => [nameOf(o.id), o.placeText, o.suggested, o.undecided])).toEqual([
      ["Bram", "T1", true, false],
      ["Cora", "3", false, false],
    ]);
    expect(picker.holding.map((o) => [nameOf(o.id), o.holds])).toEqual([["Ayla", "Best gross"]]);
  });
});
