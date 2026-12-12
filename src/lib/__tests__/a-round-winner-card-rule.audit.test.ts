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
 * WHICH CARDS MAY WIN A ROUND (B65 parts 1 and 2, ruled 2026-12-05, gate 1 on #1467).
 *
 * The round's winner (`roundOutcomesFor`) let only a card holding every hole
 * win, for every format. Right for strokes, wrong for standard Stableford:
 *
 *  - STROKES. "A player must hole out at each hole in a round", or is
 *    disqualified (Rule 3.3c); the winner "completes all rounds in the fewest
 *    total strokes" (Rule 3.3a). A fourteen-hole card is never a round's score.
 *  - STANDARD STABLEFORD. "A player who does not hole out under the Rules for
 *    any reason gets zero points for the hole" (Rule 21.1b(1)); the card may
 *    show "no score" for it (Rule 21.1b(2)). Zero is the table's floor, so a
 *    short card stands on its points and may win, as the leaderboard ranks it.
 *  - MODIFIED STABLEFORD. Not in the Rules, and no floor: a blank scores 0, a
 *    bogey -1, a double -3. A card that stopped would gain by stopping, so only
 *    a full card wins. And it is scored on ITS table, not the standard one.
 *  - A withdrawn or disqualified player is no contender, whatever their card.
 *
 * And for all: nobody has won a round somebody is still playing, so while the
 * round is open a fourteen-hole card keeps it pending.
 *
 * Worked by hand, par 4 on every hole, scratch players, so net = gross.
 * Standard points: birdie 3, par 2, bogey 1, double 0. Modified: birdie +2,
 * par 0, bogey -1, double or worse -3.
 *   STROKES (gross)
 *     Ann 14 holes, 10 birdies, 4 pars: 46.       Bea 18, 2 birdies: 70.
 *     Cat 18, 2 bogeys: 74.                        Closed: Bea 70.
 *   STABLEFORD (net)
 *     Ann 14 holes, 10 birdies, 4 pars: 30 + 8 = 38.
 *     Bea 18 pars: 36.   Cat 16 pars, 2 bogeys: 32 + 2 = 34.
 *     Wes WITHDRAWN, 14 holes, 12 birdies, 2 pars: 36 + 4 = 40.
 *     Dot DISQUALIFIED, 18 holes, 5 birdies, 13 pars: 15 + 26 = 41.
 *     Closed: Ann 38 (Wes and Dot are not contenders).
 *   MODIFIED STABLEFORD (net)
 *     X 18 holes, 6 birdies, 9 pars, 3 doubles: modified 12 + 0 - 9 = +3 (standard 18 + 18 + 0 = 36).
 *     Y 18 holes, 1 birdie, 17 pars:            modified 2 + 0 = +2      (standard 3 + 34 = 37).
 *     Z 14 holes, 3 birdies, 11 pars:           modified 6 + 0 = +6, but short (standard 9 + 22 = 31).
 *     Closed: X 3 (on the standard table it would be Y 37; with Z's short card, Z 6).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-winner-card-rule.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-round-winner-card-rule";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

type Kind = "strokes" | "points" | "modified";

/**
 * A card: the first `birdies` holes one under, then pars, then `bogeys` and
 * `doubles` on the last holes it holds; blank past `thru`.
 */
const card = (o: { birdies?: number; bogeys?: number; doubles?: number; thru?: number }) => {
  const thru = o.thru ?? 18;
  const doublesFrom = thru - (o.doubles ?? 0);
  const bogeysFrom = doublesFrom - (o.bogeys ?? 0);
  return JSON.stringify(
    PARS.map((p, i) => {
      if (i >= thru) return null;
      if (i < (o.birdies ?? 0)) return p - 1;
      if (i >= doublesFrom) return p + 2;
      if (i >= bogeysFrom) return p + 1;
      return p;
    }),
  );
};

const FIELDS: Record<Kind, Array<{ name: string; strokes: string; status?: string }>> = {
  strokes: [
    { name: "Ann", strokes: card({ birdies: 10, thru: 14 }) },
    { name: "Bea", strokes: card({ birdies: 2 }) },
    { name: "Cat", strokes: card({ bogeys: 2 }) },
  ],
  points: [
    { name: "Ann", strokes: card({ birdies: 10, thru: 14 }) },
    { name: "Bea", strokes: card({}) },
    { name: "Cat", strokes: card({ bogeys: 2 }) },
    { name: "Wes", strokes: card({ birdies: 12, thru: 14 }), status: "withdrawn" },
    { name: "Dot", strokes: card({ birdies: 5 }), status: "disqualified" },
  ],
  modified: [
    { name: "X", strokes: card({ birdies: 6, doubles: 3 }) },
    { name: "Y", strokes: card({ birdies: 1 }) },
    { name: "Z", strokes: card({ birdies: 3, thru: 14 }) },
  ],
};

const FORMAT: Record<Kind, { format: string; scoringBasis: string }> = {
  strokes: { format: "Individual Stroke Play", scoringBasis: "gross" },
  points: { format: "Stableford", scoringBasis: "net" },
  modified: { format: "Modified Stableford", scoringBasis: "net" },
};

const rounds: Record<Kind, { eventId: string; stageId: string }> = {
  strokes: { eventId: "", stageId: "" },
  points: { eventId: "", stageId: "" },
  modified: { eventId: "", stageId: "" },
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function seed(orgId: string, kind: Kind) {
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
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", holes: 18, description: "", ...FORMAT[kind] },
  });
  for (const [i, { name, strokes, status }] of FIELDS[kind].entries()) {
    const p = await prisma.player.create({
      data: {
        eventId: event.id,
        name: `${TAG} ${name}`,
        email: `${TAG}.${kind}.${name}@example.invalid`.toLowerCase(),
        seed: i + 1,
        handicap: 0,
        status: status ?? "confirmed",
      },
    });
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes, status: "approved" } });
  }
  rounds[kind] = { eventId: event.id, stageId: stage.id };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  for (const kind of ["strokes", "points", "modified"] as const) await seed(org.id, kind);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function outcome(kind: Kind): Promise<RoundOutcome> {
  const state = await loadEventState(rounds[kind].eventId);
  if (!state) throw new Error("the event did not load");
  const [only] = await roundOutcomesFor(state);
  return only.outcome;
}

const winnersOf = (o: RoundOutcome) =>
  o.kind === "stroke" ? o.winners.map((w) => `${w.name.replace(`${TAG} `, "")} ${w.score}`) : [`(${o.kind})`];

const close = (kind: Kind) =>
  prisma.stage.update({ where: { id: rounds[kind].stageId }, data: { closedAt: new Date() } });

describe("a round with a fourteen-hole card, while it is open", () => {
  for (const kind of ["strokes", "points", "modified"] as const) {
    it(`${kind}: has no winner yet, and says a card is still out`, async () => {
      const o = await outcome(kind);
      expect(o.kind, JSON.stringify(o)).toBe("pending");
      // A withdrawn player's short card is as far as it will get; nobody waits on it.
      expect(o.kind === "pending" ? o.note : "").toMatch(/^1 still on the course/);
    });
  }
});

describe("the same round, once the committee has closed it", () => {
  it("strokes: the short card cannot win; the best full card does (Rule 3.3c)", async () => {
    await close("strokes");
    expect(winnersOf(await outcome("strokes"))).toEqual(["Bea 70"]);
  });

  it("standard Stableford: the short card stands on its points and wins (Rule 21.1b); a withdrawn or disqualified card does not", async () => {
    await close("points");
    expect(
      winnersOf(await outcome("points")),
      "a blank Stableford hole scores zero; it does not void the card. Wes (WD, 40) and Dot (DQ, 41) are not contenders",
    ).toEqual(["Ann 38"]);
  });

  it("Modified Stableford: scored on its own table, and a short card cannot win", async () => {
    await close("modified");
    expect(
      winnersOf(await outcome("modified")),
      "Y 37 is the standard table; Z 6 is a short card gaining 0 on four blank holes",
    ).toEqual(["X 3"]);
  });
});
