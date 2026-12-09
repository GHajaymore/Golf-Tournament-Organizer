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
import { strokeCutOutcomeOf } from "@/lib/services/stroke-cut";

/**
 * A PERCENTAGE CUT IS SIZED ON THE PLAYERS WHO STARTED, ON REAL ROWS (FV5; the
 * Golf Pro's ruling of 8 Dec 2026).
 *
 * "Top 50%" is taken of the players who teed off in the competition's first
 * round — a no-return counts, so does a player withdrawn or disqualified after
 * starting; a player who never teed off does not — and the places are filled
 * from the ranked cards. Asked of both readers that make and show the cut: the
 * cut itself (`strokeCutOutcomeOf`, which `applyStrokeCut`, its refusal and the
 * dashboard's preview go through) and the board (`advancingIds`).
 *
 * Expected sizes are worked by hand in each case's comment.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-cut-starters";
const PARS = new Array(18).fill(4);

/** A card of fours with `last` on the 18th; blank past `thru`. */
const card = (last: number, thru = 18) => JSON.stringify(PARS.map((p, i) => (i >= thru ? null : i === 17 ? last : p)));
const EMPTY = JSON.stringify(new Array(18).fill(null));

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let orgId = "";

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function event(name: string, rounds: number, cutPercent: number) {
  const ev = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      status: "live",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}-${Math.random()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  const base = { eventId: ev.id, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
  const stages: string[] = [];
  for (let r = 0; r < rounds; r += 1) {
    const last = r === rounds - 1;
    stages.push(
      (
        await prisma.stage.create({
          data: {
            ...base,
            position: r,
            description: `Round ${r + 1}`,
            // Every round before the last is closed: a cut is made when the round it is taken out of is.
            ...(last ? {} : { closedAt: new Date() }),
            ...(last ? { cutEnabled: true, cutScope: "overall", cutMode: "percent", cutPercent, cutTies: "ties" } : {}),
          },
          select: { id: true },
        })
      ).id,
    );
  }
  const ids: Record<string, string> = {};
  const player = async (label: string, status = "confirmed") => {
    ids[label] = (
      await prisma.player.create({
        data: { eventId: ev.id, name: `${TAG} ${label}`, email: `${TAG}-${name}-${label}@example.invalid`.toLowerCase(), seed: Object.keys(ids).length + 1, status },
        select: { id: true },
      })
    ).id;
    return ids[label];
  };
  const score = (stageId: string, playerId: string, strokes: string, status = "approved") =>
    prisma.scorecard.create({ data: { eventId: ev.id, stageId, playerId, strokes, status } });
  return { eventId: ev.id, stages, ids, player, score };
}

describe("FV5: a percentage cut out of one round", () => {
  it("50% of ten starters is five, from six ranked cards (it was three, 50% of the six)", async () => {
    const e = await event("one-round", 2, 50);
    const [r1] = e.stages;
    // Six ranked cards, 70 to 75.
    for (let i = 1; i <= 6; i += 1) await e.score(r1, await e.player(`s${i}`), card(1 + i));
    // Two no-returns: nine holes each. Started; never through.
    for (const n of ["n1", "n2"]) await e.score(r1, await e.player(n), card(4, 9), "entered");
    // Withdrew after five holes, and disqualified after a full round: both started.
    await e.score(r1, await e.player("w1", "withdrawn"), card(4, 5), "entered");
    await e.score(r1, await e.player("q1", "disqualified"), card(2));
    // Never teed off: a blank card, and a withdrawal before the start with none.
    await e.score(r1, await e.player("x1"), EMPTY, "entered");
    await e.player("d1", "withdrawn");

    // Starters: s1-s6, n1, n2, w1, q1 = 10. ceil(10 x 50 / 100) = 5, capped at 6 ranked: 5.
    const want = ["s1", "s2", "s3", "s4", "s5"].map((l) => e.ids[l]).sort();

    const made = (await strokeCutOutcomeOf(e.eventId, r1))!;
    const starters = made.state.cutStarters.map((p) => p.id).sort();
    expect(starters).toEqual(["s1", "s2", "s3", "s4", "s5", "s6", "n1", "n2", "w1", "q1"].map((l) => e.ids[l]).sort());
    expect([...made.outcome.through].sort(), "the cut sends five").toEqual(want);
    // The board, ranked as of the round the cut is taken out of, lights the same five.
    const board = (await loadEventState(e.eventId, r1))!;
    expect([...board.advancingIds].sort(), "the board lights five").toEqual(want);
  });
});

describe("FV5: a cut after 36 holes is sized on who started round 1", () => {
  it("eight started round 1, two did not come back for round 2: 50% is four", async () => {
    const e = await event("two-rounds", 3, 50);
    const [r1, r2] = e.stages;
    // a1-a8 play round 1; a1-a6 play round 2 (36-hole totals 140 to 145 by the last hole of round 2).
    for (let i = 1; i <= 8; i += 1) {
      const id = await e.player(`a${i}`);
      await e.score(r1, id, card(2));
      if (i <= 6) await e.score(r2, id, card(1 + i));
    }
    // Played round 2 only: did not start the competition's first round, so not in its base.
    await e.score(r2, await e.player("z9"), card(4));

    // Starters of round 1: a1-a8 = 8. ceil(8 x 50 / 100) = 4 of the 6 ranked over 36 holes.
    // (On the six ranked cards it was 3; counting z9 it would be 5.)
    const want = ["a1", "a2", "a3", "a4"].map((l) => e.ids[l]).sort();
    const made = (await strokeCutOutcomeOf(e.eventId, r2))!;
    expect([...made.outcome.through].sort()).toEqual(want);
    expect(made.state.cutStarters.map((p) => p.id).sort()).toEqual(["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"].map((l) => e.ids[l]).sort());
  });
});

/**
 * THE SECOND CUT (the Golf Pro's RULING second-cut, 8 Dec 2026): a cut's base is the players in the field of
 * the first round after the previous cut who STARTED that round (a hole entered on its card). Never the
 * original field, never the ranked cards alone, and never a survivor who holds a card but never teed off.
 */
describe("FV5: a second cut in one event is sized on the players who made the first and started after it", () => {
  /** Ten play round 1 (closed), a count cut to `survivors` is made into round 2, round 2 is closed. */
  async function twoCuts(name: string, survivors: number, round2: (i: number) => string | null) {
    const e = await event(name, 3, 50);
    const [r1, r2] = e.stages;
    await prisma.stage.update({
      where: { id: r2 },
      data: { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: survivors, cutMadeAt: new Date() },
    });
    for (let i = 1; i <= 10; i += 1) {
      const id = await e.player(`b${i}`);
      await e.score(r1, id, card(2));
      // As `applyStrokeCut` leaves it: the survivors, and nobody else, hold a round 2 card.
      if (i <= survivors) await e.score(r2, id, round2(i) ?? EMPTY, "entered");
    }
    return { e, made: (await strokeCutOutcomeOf(e.eventId, r2))! };
  }
  const labels = (e: { ids: Record<string, string> }, ...l: string[]) => l.map((x) => e.ids[x]).sort();

  it("six make the first cut, two of them return no round 2 card: 50% of the six is three", async () => {
    // b1-b4 finish round 2 (36-hole totals 140 to 143); b5 and b6 stop after nine holes: started, no return.
    const { e, made } = await twoCuts("second-cut", 6, (i) => (i <= 4 ? card(1 + i) : card(4, 9)));
    // Base b1-b6 = 6: ceil(6 x 50 / 100) = 3 of the 4 ranked. (On the ranked cards 2; on the original 10, 5 capped at 4.)
    expect(made.state.cutStarters.map((p) => p.id).sort()).toEqual(labels(e, "b1", "b2", "b3", "b4", "b5", "b6"));
    expect([...made.outcome.through].sort()).toEqual(labels(e, "b1", "b2", "b3"));
  });

  it("seven make it, one holds a blank round 2 card (never teed off): the base is six, so three, not four", async () => {
    // b1-b4 finish; b5, b6 nine holes each; b7 a card with nothing on it.
    const { e, made } = await twoCuts("second-cut-blank", 7, (i) => (i <= 4 ? card(1 + i) : i <= 6 ? card(4, 9) : null));
    // Base b1-b6 = 6: 3 places. Counting b7, who holds a card but never started round 2, it would be ceil(3.5) = 4.
    expect(made.state.cutStarters.map((p) => p.id).sort()).toEqual(labels(e, "b1", "b2", "b3", "b4", "b5", "b6"));
    expect([...made.outcome.through].sort()).toEqual(labels(e, "b1", "b2", "b3"));
  });
});
