import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-MONEY-RETURNED, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026). RED on main ba8eab5c9 for the
 * fault's reason; the controls are in `money-waits-for-returned-cards-controls.audit.test.ts`.
 *
 * THE RULING (Golf Pro, walk A, 6 Dec 2026, WA-2b): before the round is closed, "every hole returned" may count a card
 * only once it is RETURNED: `certified` (the marker and the player say the scores are right, Rule 3.3b(2)) or `approved`
 * (the committee has accepted it). A card that is only `entered` is written down, not returned, and can still be
 * changed, so the amount can still change: final only, never live (`docs/claude/money.md`). Otherwise the round waits
 * for the close or for completion, which release it as they do today.
 *
 * THE FAULT ON MAIN: `roundMoneyFinality` is handed no card status, so four complete ENTERED cards on an open round
 * release the money.
 *
 * The game: an everyone-in birdie pot at $10 on a stroke round of par 4s. Ann makes the only birdie (a 3 on the 1st);
 * Bea, Cat and Dot make par everywhere. Worked by hand: four stakes, $40, all to the one birdie: Ann +$30.00, each of
 * the others -$10.00. Not final: every figure is $0.00.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/money-waits-for-returned-cards.audit.test.ts
 */
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-money-five-retred");
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const ANN_BIRDIE = LEVEL.map((s, i) => (i === 0 ? 3 : s));
type Status = "entered" | "certified" | "approved";
const returned = (status: Status) =>
  status === "certified"
    ? { status, certifiedBy: "zz marker", certifiedAt: new Date() }
    : status === "approved"
      ? { status, approvedBy: "zz committee", approvedAt: new Date() }
      : { status };

/** An open stroke round, the birdie pot on it, and every card COMPLETE with the status given for each player. */
async function aFullRound(e: MoneyEvent, statusOf: (w: Who) => Status) {
  const stageId = await e.stage();
  await e.game(stageId, "birdies");
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? ANN_BIRDIE : LEVEL, returned(statusOf(w)));
  return stageId;
}
const games = async (e: MoneyEvent, w: Who) => (await moneyFor(e.eventId, e.email(w))).gamesCents;

describe("money is final only on returned cards", () => {
  it("R1 four complete cards, all only ENTERED, round open: nothing is final, every figure $0.00", async () => {
    const e = await club.event();
    await aFullRound(e, () => "entered");
    expect(await games(e, "Ann"), "the pot paid on cards nobody has returned").toBe(0);
    expect(await games(e, "Bea")).toBe(0);
  });

  it("R2 three returned and one still ENTERED: one card can still change, so nothing is final", async () => {
    const e = await club.event();
    await aFullRound(e, (w) => (w === "Dot" ? "entered" : "certified"));
    expect(await games(e, "Ann"), "the pot paid with Dot's card not returned").toBe(0);
  });

  it("R3 the player's own round line says not final while a card is only entered", async () => {
    const e = await club.event();
    await aFullRound(e, (w) => (w === "Ann" ? "entered" : "approved"));
    expect((await roundMoneyFor(e.eventId, e.email("Bea"))).rounds[0], "the round line called the money final").toMatchObject({ final: false });
  });
});
