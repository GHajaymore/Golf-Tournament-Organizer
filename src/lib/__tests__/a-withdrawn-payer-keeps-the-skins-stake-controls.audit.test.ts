import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-WD-STAKE, THE CONTROLS (Test Engineer, 22 Dec 2026): what must stay true before and after the build. GREEN on
 * main ba8eab5c9; the red rows are in `a-withdrawn-payer-keeps-the-skins-stake.audit.test.ts`. Same ruling (5 Dec,
 * section 1): a stake stays until staff untick it, a finished card counts whoever withdrew afterwards, a disqualified
 * card never counts, and the desk never puts a withdrawn player INTO a pot they were not in.
 *
 * Four invented players on par 4s, scratch, $10 gross skins. Figures by hand from the cards, hole by hole.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-withdrawn-payer-keeps-the-skins-stake-controls.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { setSkinsEntrants } from "@/app/actions/skins";
import { moneyFor } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { LEVEL, moneyClub, type MoneyEvent, type Who } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-money-five-wdok";
const club = moneyClub(prisma, TAG);
const SECRETARY = `${TAG}.secretary@example.invalid`;
let secretaryId = "";

async function dropUsers() {
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

beforeAll(async () => {
  await club.open();
  await dropUsers();
  secretaryId = (
    await prisma.user.create({
      data: { email: SECRETARY, name: `${TAG} secretary`, password: "x:unusable", emailVerifiedAt: new Date() },
      select: { id: true },
    })
  ).id;
}, 60_000);

afterAll(async () => {
  try {
    await club.scrub();
    await dropUsers();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

async function asSecretaryOf(e: MoneyEvent) {
  await prisma.account.create({ data: { eventId: e.eventId, email: SECRETARY, name: `${TAG} secretary`, role: "admin" } });
  jar.clear();
  await createSession(secretaryId);
  await setActiveEvent(e.eventId);
}

const birdiesOn = (...holes: number[]) => LEVEL.map((s, i) => (holes.includes(i + 1) ? 3 : s));

async function skinsPot(e: MoneyEvent, stageId: string, paid: readonly string[]) {
  return (
    await prisma.skinsPot.create({
      data: {
        eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "", buyInCents: 1000,
        entrants: { create: paid.map((playerId) => ({ playerId, confirmed: true })) },
      },
      select: { id: true },
    })
  ).id;
}
const paidIn = async (potId: string) =>
  (await prisma.skinsEntry.findMany({ where: { potId, confirmed: true }, select: { playerId: true } })).map((r) => r.playerId).sort();
const games = async (e: MoneyEvent, w: Who) => (await moneyFor(e.eventId, e.email(w))).gamesCents;
const four = (e: MoneyEvent) => [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot];

describe("a withdrawn payer: what stays as it is", () => {
  it("C1 withdrawn before teeing off, no card, nothing re-saved: $40, Ann +$30.00, Cat -$10.00", async () => {
    // Holes 1-11 tie among the three who played and carry; Ann's birdie on the 12th takes 12; 13-18 tie.
    const e = await club.event();
    const stageId = await e.stage({ closedAt: new Date() });
    await skinsPot(e, stageId, four(e));
    for (const w of ["Ann", "Bea", "Dot"] as const) await e.card(stageId, e.id[w], w === "Ann" ? birdiesOn(12) : LEVEL);
    await prisma.player.update({ where: { id: e.id.Cat }, data: { status: "withdrawn" } });
    expect((await skinsPotFor(e.eventId, stageId, false, "full", ""))?.result?.potCents).toBe(4000);
    expect(await games(e, "Ann")).toBe(3000);
    expect(await games(e, "Cat")).toBe(-1000);
    expect(await games(e, "Bea")).toBe(-1000);
  });

  it("C2 finished the round, then withdrew: her card counts; Cat 1 skin $3.33 (-$6.67), Ann 11 skins $36.67 (+$26.67)", async () => {
    // Cat alone birdies the 1st (1 skin). 2-11 tie and carry; Ann's birdie on the 12th takes 11. 13-18 unclaimed.
    // $40 over 12 skins won: Cat 4000/12 = 333.33, Ann 4000 x 11/12 = 3666.67. Whole cents 333 + 3666 = 3999; the one
    // cent left goes to the larger remainder (Ann, .67 against .33): Cat 333, Ann 3667.
    const e = await club.event();
    const stageId = await e.stage({ closedAt: new Date() });
    await skinsPot(e, stageId, four(e));
    await e.card(stageId, e.id.Ann, birdiesOn(12));
    await e.card(stageId, e.id.Bea, LEVEL);
    await e.card(stageId, e.id.Cat, birdiesOn(1));
    await e.card(stageId, e.id.Dot, LEVEL);
    await prisma.player.update({ where: { id: e.id.Cat }, data: { status: "withdrawn" } });
    expect(await games(e, "Cat")).toBe(333 - 1000);
    expect(await games(e, "Ann")).toBe(3667 - 1000);
    expect(await games(e, "Bea")).toBe(-1000);
  });

  it("C3 the desk unticks the withdrawn payer: that is the refund record, three stakes, $30, Ann +$20.00", async () => {
    const e = await club.event();
    const stageId = await e.stage({ closedAt: new Date() });
    const potId = await skinsPot(e, stageId, four(e));
    for (const w of ["Ann", "Bea", "Dot"] as const) await e.card(stageId, e.id[w], w === "Ann" ? birdiesOn(12) : LEVEL);
    await prisma.player.update({ where: { id: e.id.Cat }, data: { status: "withdrawn" } });
    await asSecretaryOf(e);
    expect(await setSkinsEntrants(stageId, false, "full", [e.id.Ann, e.id.Bea, e.id.Dot], "")).toEqual({ ok: true });
    expect(await paidIn(potId)).toEqual([e.id.Ann, e.id.Bea, e.id.Dot].sort());
    expect(await games(e, "Ann")).toBe(2000);
    expect(await games(e, "Cat")).toBe(0);
  });

  it("C4 a withdrawn player who never paid in is never put into the pot by the desk's list", async () => {
    const e = await club.event();
    const stageId = await e.stage();
    const eve = await e.player("Eve", { seed: 5, status: "withdrawn" });
    const potId = await skinsPot(e, stageId, four(e));
    await asSecretaryOf(e);
    expect(await setSkinsEntrants(stageId, false, "full", [...four(e), eve], "")).toEqual({ ok: true });
    expect(await paidIn(potId), "a withdrawn player was entered into a pot they never paid into").toEqual(four(e).sort());
  });

  it("C5 disqualified with a full card: the card is dropped, the stake stays; Ann's birdie on the 2nd takes 2, +$30.00", async () => {
    // Cat birdies 1 and 2 and is disqualified. Without her card: the 1st ties and carries, Ann's 3 on the 2nd takes 2
    // skins, 3-18 tie. Every skin won is Ann's: $40, Ann +$30.00, Cat -$10.00.
    const e = await club.event();
    const stageId = await e.stage({ closedAt: new Date() });
    await skinsPot(e, stageId, four(e));
    await e.card(stageId, e.id.Ann, birdiesOn(2));
    await e.card(stageId, e.id.Bea, LEVEL);
    await e.card(stageId, e.id.Cat, birdiesOn(1, 2));
    await e.card(stageId, e.id.Dot, LEVEL);
    await prisma.player.update({ where: { id: e.id.Cat }, data: { status: "disqualified" } });
    const view = await skinsPotFor(e.eventId, stageId, false, "full", "");
    expect(view?.holes.find((h) => h.hole === 2)).toMatchObject({ playerId: e.id.Ann, value: 2 });
    expect(await games(e, "Ann")).toBe(3000);
    expect(await games(e, "Cat")).toBe(-1000);
  });
});
