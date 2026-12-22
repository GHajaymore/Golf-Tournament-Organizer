import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-MONEY-RETURNED, THE CONTROLS (Test Engineer, 22 Dec 2026): GREEN on main ba8eab5c9 and green after the build. The
 * red rows are in `money-waits-for-returned-cards.audit.test.ts`; the ruling is WA-2b (Golf Pro, 6 Dec 2026): returned
 * means `certified` or `approved`, and the close or completion still release entered cards.
 *
 * The same game: an everyone-in birdie pot at $10, Ann's 3 on the 1st the only birdie. Final: Ann +$30.00, the others
 * -$10.00 each. Not final: $0.00.
 *
 * AND THE SKINS POT (Golf Product Lead, 22 Dec 2026, Q2): one finality rule for all round money. A $10 gross skins pot, all
 * four ticked in, Ann the only birdie (the 1st, 1 skin; 2nd to 18th tied and never won): final = Ann wins the $40, +$30.00,
 * the others -$10.00. Returned cards, the close, and a CASUAL round (nobody signs a casual card, so every hole in is final)
 * release it; a hole really blank still holds it, in the words it has always had (S5, which also proves the card is drawn).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/money-waits-for-returned-cards-controls.audit.test.ts
 */
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));
// S5 draws the pot's own card (`SkinsPotClient`), whose round picker and presses ask the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/prizes",
  useSearchParams: () => new URLSearchParams(""),
}));

import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";
import { CARDS_NOT_RETURNED, HOLES_BLANK, potCardText } from "./skins-pot-words";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-money-five-retok");
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const ANN_BIRDIE = LEVEL.map((s, i) => (i === 0 ? 3 : s));
type Status = "entered" | "certified" | "approved" | "disputed";
const marks = (status: Status) =>
  status === "certified"
    ? { status, certifiedBy: "zz marker", certifiedAt: new Date() }
    : status === "approved"
      ? { status, approvedBy: "zz committee", approvedAt: new Date() }
      : { status };

async function aRound(e: MoneyEvent, statusOf: (w: Who) => Status, o: { closed?: boolean; dotStopsAt?: number } = {}) {
  const stageId = await e.stage(o.closed ? { closedAt: new Date() } : {});
  await e.game(stageId, "birdies");
  const stop = o.dotStopsAt ?? 18;
  for (const w of WHO) {
    const card = w === "Ann" ? ANN_BIRDIE : w === "Dot" ? LEVEL.map((s, i) => (i < stop ? s : null)) : LEVEL;
    await e.card(stageId, e.id[w], card, marks(statusOf(w)));
  }
  return stageId;
}
const figures = async (e: MoneyEvent) => {
  const out = {} as Record<Who, number>;
  for (const w of WHO) out[w] = (await moneyFor(e.eventId, e.email(w))).gamesCents;
  return out;
};
const PAID = { Ann: 3000, Bea: -1000, Cat: -1000, Dot: -1000 };
const NOTHING = { Ann: 0, Bea: 0, Cat: 0, Dot: 0 };

describe("returned cards, the close and completion release the money", () => {
  it("C1 every card certified, round open: final, Ann +$30.00", async () => {
    const e = await club.event();
    await aRound(e, () => "certified");
    expect(await figures(e)).toEqual(PAID);
    expect((await roundMoneyFor(e.eventId, e.email("Ann"))).rounds[0]).toMatchObject({ final: true, yourCents: 3000 });
  });

  it("C2 every card approved, round open: final", async () => {
    const e = await club.event();
    await aRound(e, () => "approved");
    expect(await figures(e)).toEqual(PAID);
  });

  it("C3 certified and approved mixed: every card returned, final", async () => {
    const e = await club.event();
    await aRound(e, (w) => (w === "Ann" || w === "Cat" ? "approved" : "certified"));
    expect(await figures(e)).toEqual(PAID);
  });

  it("C4 cards only entered, but the round is CLOSED: the close releases them, as today", async () => {
    const e = await club.event();
    await aRound(e, () => "entered", { closed: true });
    expect(await figures(e)).toEqual(PAID);
  });

  it("C5 cards only entered, but the tournament is COMPLETED: final", async () => {
    const e = await club.event({ status: "completed", completedAt: new Date() });
    await aRound(e, () => "entered");
    expect(await figures(e)).toEqual(PAID);
  });

  it("C6 every card certified but Dot has no score on the 18th, round open: not final", async () => {
    const e = await club.event();
    await aRound(e, () => "certified", { dotStopsAt: 17 });
    expect(await figures(e)).toEqual(NOTHING);
  });

  it("C7 three returned and Dot's card disputed, round open: not final", async () => {
    const e = await club.event();
    await aRound(e, (w) => (w === "Dot" ? "disputed" : "approved"));
    expect(await figures(e)).toEqual(NOTHING);
  });

  it("R-C8 a CASUAL round, every card complete and only entered, round open: final, Ann +$30.00 (nobody signs a casual card)", async () => {
    const e = await club.event({ shape: "match" });
    await aRound(e, () => "entered");
    expect(await figures(e)).toEqual(PAID);
  });
});

/** A $10 gross skins pot over all eighteen with all four ticked in as paid, on a round of complete cards (Dot's as told). */
async function aSkinsRound(e: MoneyEvent, statusOf: (w: Who) => Status, o: { closed?: boolean; dotStopsAt?: number } = {}) {
  const stageId = await e.stage(o.closed ? { closedAt: new Date() } : {});
  await prisma.skinsPot.create({
    data: {
      eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "", buyInCents: 1000,
      entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) },
    },
  });
  const stop = o.dotStopsAt ?? 18;
  for (const w of WHO) {
    const card = w === "Ann" ? ANN_BIRDIE : w === "Dot" ? LEVEL.map((s, i) => (i < stop ? s : null)) : LEVEL;
    await e.card(stageId, e.id[w], card, marks(statusOf(w)));
  }
  return stageId;
}
const potOf = (e: MoneyEvent, stageId: string) => skinsPotFor(e.eventId, stageId, false, "full", "");

describe("a skins pot: what returned cards, the close and a casual round release (Q2)", () => {
  it("S2 every card certified, round open: final, Ann +$30.00", async () => {
    const e = await club.event();
    const stageId = await aSkinsRound(e, () => "certified");
    expect((await potOf(e, stageId))?.result?.provisional).toBe(false);
    expect(await figures(e)).toEqual(PAID);
  });

  it("S3 cards only entered, but the round is CLOSED: the close releases them, Ann +$30.00", async () => {
    const e = await club.event();
    const stageId = await aSkinsRound(e, () => "entered", { closed: true });
    expect((await potOf(e, stageId))?.result?.provisional).toBe(false);
    expect(await figures(e)).toEqual(PAID);
  });

  it("S4 a CASUAL round, cards only entered, round open: final, Ann +$30.00 (the cure must not reach a casual round)", async () => {
    const e = await club.event({ shape: "match" });
    const stageId = await aSkinsRound(e, () => "entered");
    expect((await potOf(e, stageId))?.result?.provisional, "a casual round's pot waited on a signature nobody gives").toBe(false);
    expect(await figures(e)).toEqual(PAID);
  });

  it("S5 every card certified but Dot has no score on the 18th: provisional for the HOLE, in the words it has always had", async () => {
    const e = await club.event();
    const stageId = await aSkinsRound(e, () => "certified", { dotStopsAt: 17 });
    const view = await potOf(e, stageId);
    expect(view?.result?.provisional).toBe(true);
    expect(await figures(e)).toEqual(NOTHING);
    const said = potCardText(stageId, view);
    expect(said, "a blank hole was not said").toContain(HOLES_BLANK);
    expect(said, "every card is returned: the pot waits on a hole, not a card").not.toContain(CARDS_NOT_RETURNED);
  });
});
