import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

// The board is `unstable_cache`d in production. Identity here, so each read
// reflects the rows as they stand.
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { loadEventState } from "@/lib/services/tournament";
import { roundOutcomesFor } from "@/lib/services/tournament-result";
import type { RoundOutcome } from "@/lib/domain/tournament-result";

/**
 * WHICH CARDS MAY WIN A ROUND (B65 parts 1 and 2, ruled 2026-12-05).
 *
 * The round's winner (`roundOutcomesFor`) let only a card holding every hole
 * win, for every format. Right for strokes, wrong for points:
 *
 *  - STROKES. "A player must hole out at each hole in a round", or is
 *    disqualified (Rule 3.3c); the winner "completes all rounds in the fewest
 *    total strokes" (Rule 3.3a). A fourteen-hole card is never a round's score.
 *  - POINTS. "A player who does not hole out under the Rules for any reason
 *    gets zero points for the hole" (Rule 21.1b(1)); the card may show "no
 *    score" for it (Rule 21.1b(2)). A short card stands on its points, and
 *    the leaderboard already ranks it so: the round's winner disagreed.
 *
 * And for both: nobody has won a round somebody is still playing, so while the
 * round is open a fourteen-hole card keeps it pending.
 *
 * Worked by hand, par 4 on every hole, scratch players, so net = gross:
 *   Ann  14 holes: ten birdies, four pars.  Strokes 10x3 + 4x4 = 46.
 *                                           Points  10x3 + 4x2 = 38.
 *   Bea  18 holes. On strokes two birdies, sixteen pars: 6 + 64 = 70.
 *                  On points eighteen pars: 18x2 = 36 (two birdies would tie Ann).
 *   Cat  18 holes: sixteen pars, two bogeys. Strokes 64 + 10 = 74. Points 32 + 2 = 34.
 * Strokes, closed: Bea 70 wins; Ann's 46 is not a score. Points, closed: Ann
 * 38 beats Bea 36 and Cat 34.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-winner-card-rule.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-round-winner-card-rule";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

/** A card: the first `birdies` holes one under, then pars, `bogeys` at the end, blank past `thru`. */
const card = (o: { birdies?: number; bogeys?: number; thru?: number }) =>
  JSON.stringify(
    PARS.map((p, i) => {
      if (i >= (o.thru ?? 18)) return null;
      if (i < (o.birdies ?? 0)) return p - 1;
      if (i >= 18 - (o.bogeys ?? 0)) return p + 1;
      return p;
    }),
  );

const rounds: Record<"strokes" | "points", { eventId: string; stageId: string }> = {
  strokes: { eventId: "", stageId: "" },
  points: { eventId: "", stageId: "" },
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function seed(orgId: string, kind: "strokes" | "points") {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${kind}`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${kind}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      format: kind === "strokes" ? "Individual Stroke Play" : "Stableford",
      holes: 18,
      scoringBasis: kind === "strokes" ? "gross" : "net",
      description: "",
    },
  });
  const cards: Array<[string, string]> = [
    ["Ann", card({ birdies: 10, thru: 14 })],
    ["Bea", kind === "strokes" ? card({ birdies: 2 }) : card({})],
    ["Cat", card({ bogeys: 2 })],
  ];
  for (const [i, [name, strokes]] of cards.entries()) {
    const p = await prisma.player.create({
      data: {
        eventId: event.id,
        name: `${TAG} ${name}`,
        email: `${TAG}.${kind}.${name}@example.invalid`.toLowerCase(),
        seed: i + 1,
        handicap: 0,
        status: "confirmed",
      },
    });
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes, status: "approved" } });
  }
  rounds[kind] = { eventId: event.id, stageId: stage.id };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  await seed(org.id, "strokes");
  await seed(org.id, "points");
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function outcome(kind: "strokes" | "points"): Promise<RoundOutcome> {
  const state = await loadEventState(rounds[kind].eventId);
  if (!state) throw new Error("the event did not load");
  const [only] = await roundOutcomesFor(state);
  return only.outcome;
}

const winnersOf = (o: RoundOutcome) =>
  o.kind === "stroke" ? o.winners.map((w) => `${w.name.replace(`${TAG} `, "")} ${w.score}`) : [`(${o.kind})`];

const close = (kind: "strokes" | "points") =>
  prisma.stage.update({ where: { id: rounds[kind].stageId }, data: { closedAt: new Date() } });

describe("a round with a fourteen-hole card, while it is open", () => {
  for (const kind of ["strokes", "points"] as const) {
    it(`${kind}: has no winner yet, and says a card is still out`, async () => {
      const o = await outcome(kind);
      expect(o.kind, JSON.stringify(o)).toBe("pending");
      expect(o.kind === "pending" ? o.note : "").toMatch(/1 still on the course/);
    });
  }
});

describe("the same round, once the committee has closed it", () => {
  it("strokes: the short card cannot win; the best full card does (Rule 3.3c)", async () => {
    await close("strokes");
    const o = await outcome("strokes");
    expect(winnersOf(o)).toEqual(["Bea 70"]);
  });

  it("points: the short card stands on its points and wins (Rule 21.1b)", async () => {
    await close("points");
    const o = await outcome("points");
    expect(winnersOf(o), "a blank Stableford hole scores zero; it does not void the card").toEqual(["Ann 38"]);
  });
});
