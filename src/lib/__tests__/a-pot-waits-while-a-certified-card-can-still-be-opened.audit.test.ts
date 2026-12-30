import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A POT WAITS OUT THE 15 MINUTES (Golf rulings of 27 Dec 2026, sheet c, no. 3; MODERATE, signed card part 2, by 15 Jan 2027).
 * HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 28 Dec 2026).
 *
 * THE RULING, not the code: "A certified card holds the round's money for as long as its player may still open it: 15
 * minutes where nobody approves, until the committee approves it where staff approve. Closing the round or Make results
 * final releases it at once, as now." The money rule asks "can the amount still change", and inside that time it can, by
 * the player's own press (Change my card). Committee Procedures 5A(5): the card is returned 15 minutes after it is
 * certified, or when the committee approves it.
 *
 * The ruling's cases (four in a skins pot, players sign, nobody approves; certified 10:50, 10:58, 11:01, 11:05):
 *   nothing more happens                          Provisional to 11:19:59, final at 11:20:00
 *   the round is closed at 11:08                  final at 11:08
 *   staff approve; three approved, one certified  Provisional until it is approved or the round is closed
 *
 * The clock here is the real one, so the certificates are dated back from now: 20, 12, 9 and 5 minutes ago is the
 * ruling's table read at 11:10, with ten minutes of the last card's fifteen still to run.
 *
 * THE FAULT ON LIVE (0a0f222e5): a card is returned for money the moment it is certified, so the pot reads final at 11:05
 * and goes back to Provisional if the card is opened at 11:10. A figure shown as final and then taken back is how
 * somebody pays the wrong amount at the bar.
 *
 * The game, by hand: a $10 gross skins pot over eighteen par 4s, all four in and paid. Ann makes the only birdie (a 3 on
 * the 1st); everybody else makes 4 everywhere. The 1st is Ann's alone, one skin; the 2nd to the 18th are tied and never
 * won. Four stakes, $40, over the one skin won: Ann +$30.00, each of the others -$10.00. Not final: every figure $0.00.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-pot-waits-while-a-certified-card-can-still-be-opened.audit.test.ts
 */
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { moneyFor } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-pot-waits-15");
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const ANN_BIRDIE = LEVEL.map((s, i) => (i === 0 ? 3 : s));
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
const certified = (m: number) => ({ status: "certified", certifiedBy: "zz marker", certifiedAt: minutesAgo(m) });
const approved = (m: number) => ({ ...certified(m), status: "approved", approvedBy: "zz committee", approvedAt: minutesAgo(m - 1) });

/** A $10 gross skins pot over all eighteen, all four in as paid, and four complete cards as `cardOf` says. */
async function aSkinsRound(e: MoneyEvent, cardOf: (w: Who) => ReturnType<typeof certified>, stage: { closedAt?: Date } = {}) {
  const stageId = await e.stage(stage);
  await prisma.skinsPot.create({
    data: {
      eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "", buyInCents: 1000,
      entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) },
    },
  });
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? ANN_BIRDIE : LEVEL, cardOf(w));
  return stageId;
}
const figures = async (e: MoneyEvent) => {
  const out = {} as Record<Who, number>;
  for (const w of WHO) out[w] = (await moneyFor(e.eventId, e.email(w))).gamesCents;
  return out;
};
const provisional = async (e: MoneyEvent, stageId: string) => (await skinsPotFor(e.eventId, stageId, false, "full", ""))?.result?.provisional;
const PAID = { Ann: 3000, Bea: -1000, Cat: -1000, Dot: -1000 };
const NOTHING = { Ann: 0, Bea: 0, Cat: 0, Dot: 0 };
/** The ruling's table read at 11:10: certified 10:50, 10:58, 11:01 and 11:05. */
const AT_TEN_PAST: Record<Who, number> = { Ann: 20, Bea: 12, Cat: 9, Dot: 5 };
const playersSign = { launchedAt: new Date(), scoreApproval: "players" };
const staffApprove = { launchedAt: new Date(), scoreApproval: "staff" };

describe("a certified card holds the pot for as long as its player may still open it", () => {
  it.fails("RED UNTIL THE POT WAITS OUT THE 15 MINUTES (that change takes `.fails` off): players sign, the last card certified 5 minutes ago: the pot reads Provisional and nobody is shown a figure, for that card can still be changed", async () => {
    const e = await club.event(playersSign);
    const stageId = await aSkinsRound(e, (w) => certified(AT_TEN_PAST[w]));
    expect(await provisional(e, stageId), "the pot read final with ten of the last card's fifteen minutes still to run").toBe(true);
    expect(await figures(e), "Ann was shown +$30.00 while Dot could still open her card").toEqual(NOTHING);
  });

  it("CONTROL (green today): players sign, every card certified more than 15 minutes ago: final, Ann +$30.00", async () => {
    const e = await club.event(playersSign);
    const stageId = await aSkinsRound(e, (w) => certified(AT_TEN_PAST[w] + 15));
    expect(await provisional(e, stageId)).toBe(false);
    expect(await figures(e)).toEqual(PAID);
  });

  it("CONTROL (green today): the same cards as the red row, and the round closed: final at once, Ann +$30.00", async () => {
    const e = await club.event(playersSign);
    const stageId = await aSkinsRound(e, (w) => certified(AT_TEN_PAST[w]), { closedAt: new Date() });
    expect(await provisional(e, stageId)).toBe(false);
    expect(await figures(e)).toEqual(PAID);
  });

  it.fails("RED UNTIL THE POT WAITS FOR THE COMMITTEE (that change takes `.fails` off): staff approve, three approved and one certified an hour ago: the pot reads Provisional until the committee approves her card", async () => {
    // An hour, so the fifteen minutes are not what holds it: where staff approve she may open it until it is approved.
    const e = await club.event(staffApprove);
    const stageId = await aSkinsRound(e, (w) => (w === "Dot" ? certified(60) : approved(60)));
    expect(await provisional(e, stageId), "the pot read final on a card its player can still open").toBe(true);
    expect(await figures(e)).toEqual(NOTHING);
  });

  it("CONTROL (green today): staff approve, all four approved: final, Ann +$30.00", async () => {
    const e = await club.event(staffApprove);
    const stageId = await aSkinsRound(e, () => approved(60));
    expect(await provisional(e, stageId)).toBe(false);
    expect(await figures(e)).toEqual(PAID);
  });
});
