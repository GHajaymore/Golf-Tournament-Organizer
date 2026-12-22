import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-WD-STAKE, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026). Every row here is RED on main
 * ba8eab5c9 for the fault's own reason; the rows that must stay green are in
 * `a-withdrawn-payer-keeps-the-skins-stake-controls.audit.test.ts`, so planted faults have a green baseline.
 *
 * THE RULING (QA & Test Director with the Golf Pro, 5 Dec 2026, section 1; the Golf Pro's no-show ruling of 8 Dec):
 *   - A stake is paid or it is not. Withdrawing is not a refund, and TourneyHQ only records money. A withdrawn
 *     entrant's stake stays in the pot until staff untick them, which is the refund record.
 *   - A skin is won off a returned score (Rule 3.3b). A withdrawn entrant whose card for THIS round has a score on
 *     every hole keeps it; one with an incomplete card (or none) is treated as having no card: it wins nothing, is
 *     compared on no hole, and holds the pot open for nobody. Gross and net alike.
 *
 * THE FAULT ON MAIN: "Save who paid in" (`setSkinsEntrants`) keeps confirmed players only, then deletes every
 * confirmed row and writes the list again, so a withdrawn payer's stake leaves the pot unseen; and a withdrawn
 * player's half card still wins a skin and still holds an open round's pot provisional.
 *
 * Every figure is worked by hand below, hole by hole, from the cards: four invented players on a card of par 4s,
 * scratch, a $10 gross skins pot. The pot is the number of stakes times $10; a player's figure is what they win less
 * their own stake.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-withdrawn-payer-keeps-the-skins-stake.audit.test.ts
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
// W5b draws the pot's own card (`SkinsPotClient`), whose round picker and presses ask the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/prizes",
  useSearchParams: () => new URLSearchParams(""),
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { setSkinsEntrants } from "@/app/actions/skins";
import { moneyFor } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { LEVEL, moneyClub, type MoneyEvent, type Who } from "./money-fixture";
import { CARDS_NOT_RETURNED, HOLES_BLANK, potCardText } from "./skins-pot-words";

const prisma = new PrismaClient();
const TAG = "zz-money-five-wdred";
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

/** The club's secretary, signed in on this event, as the desk is on the day. */
async function asSecretaryOf(e: MoneyEvent) {
  await prisma.account.create({ data: { eventId: e.eventId, email: SECRETARY, name: `${TAG} secretary`, role: "admin" } });
  jar.clear();
  await createSession(secretaryId);
  await setActiveEvent(e.eventId);
}

/** Par 4 on every hole, with a birdie 3 on the holes named. */
const birdiesOn = (...holes: number[]) => LEVEL.map((s, i) => (holes.includes(i + 1) ? 3 : s));
/** The same card with nothing after the 9th: a player who walked in at the turn. */
const outAtTheTurn = (card: readonly (number | null)[]) => card.map((s, i) => (i < 9 ? s : null));

async function skinsPot(e: MoneyEvent, stageId: string, paid: readonly string[], groupKey = "") {
  return (
    await prisma.skinsPot.create({
      data: {
        eventId: e.eventId, stageId, net: false, scope: "full", groupKey, buyInCents: 1000,
        entrants: { create: paid.map((playerId) => ({ playerId, confirmed: true })) },
      },
      select: { id: true },
    })
  ).id;
}
const paidIn = async (potId: string) =>
  (await prisma.skinsEntry.findMany({ where: { potId, confirmed: true }, select: { playerId: true } })).map((r) => r.playerId).sort();
const games = async (e: MoneyEvent, w: Who | string) => (await moneyFor(e.eventId, e.email(w))).gamesCents;
const withdraw = (playerId: string) => prisma.player.update({ where: { id: playerId }, data: { status: "withdrawn" } });

describe("Save who paid in keeps a withdrawn payer's stake (the stake never leaves by itself)", () => {
  it("W1 withdrawn before teeing off, then a late payer is ticked in: five stakes, $50, Ann takes it (+$40)", async () => {
    const e = await club.event();
    const stageId = await e.stage();
    const eve = await e.player("Eve", { seed: 5 });
    const potId = await skinsPot(e, stageId, [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot]);
    await withdraw(e.id.Cat);
    await asSecretaryOf(e);
    // The desk ticks Eve in. The screen still holds Cat's tick (her id rides in the list it sends).
    const said = await setSkinsEntrants(stageId, false, "full", [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot, eve], "");
    expect(said).toEqual({ ok: true });
    expect(await paidIn(potId), "ticking in a late payer took the withdrawn player's paid stake out of the pot").toEqual(
      [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot, eve].sort(),
    );
    // The round: Ann birdies the 12th, everybody else who plays makes par; Cat has no card.
    // Holes 1-11 tie and carry, Ann takes the 12th with them (12 skins), 13-18 tie: Ann holds every skin won.
    for (const w of ["Ann", "Bea", "Dot"] as const) await e.card(stageId, e.id[w], w === "Ann" ? birdiesOn(12) : LEVEL);
    await e.card(stageId, eve, LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const view = await skinsPotFor(e.eventId, stageId, false, "full", "");
    expect(view?.result?.potCents, "5 stakes of $10").toBe(5000);
    expect(await games(e, "Ann"), "Ann wins the $50 less her own $10").toBe(4000);
    expect(await games(e, "Cat"), "Cat's $10 is in the pot she paid into").toBe(-1000);
  });

  it("W2 withdrawn after the round is closed and the pot settled: the same four ticked again keep $40 (+$30 to Ann)", async () => {
    const e = await club.event();
    const stageId = await e.stage({ closedAt: new Date() });
    const potId = await skinsPot(e, stageId, [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot]);
    // Every card full: Ann birdies the 12th. Cat finished her round, so her card counts; she then withdrew.
    for (const w of ["Ann", "Bea", "Cat", "Dot"] as const) await e.card(stageId, e.id[w], w === "Ann" ? birdiesOn(12) : LEVEL);
    expect(await games(e, "Ann"), "CONTROL: before the withdrawal the pot pays Ann $40 less her stake").toBe(3000);
    await withdraw(e.id.Cat);
    await asSecretaryOf(e);
    expect(await setSkinsEntrants(stageId, false, "full", [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot], "")).toEqual({ ok: true });
    expect(await paidIn(potId), "saving the same four after the close dropped the withdrawn player's stake").toEqual(
      [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot].sort(),
    );
    expect(await games(e, "Ann"), "a settled pot shrank after the money had been handed over").toBe(3000);
    expect(await games(e, "Cat")).toBe(-1000);
  });

  it("W3 a group's own pot: the withdrawn payer, now off the sheet, is kept past the group check", async () => {
    const e = await club.event();
    const sheet = (ids: string[]) => JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ids }] });
    const stageId = await e.stage({ teeSheet: sheet([e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot]) });
    const potId = await skinsPot(e, stageId, [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot], "Group 1");
    await withdraw(e.id.Cat);
    // Withdrawing takes her off the sheet; Group 1 now tees off as three.
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: sheet([e.id.Ann, e.id.Bea, e.id.Dot]) } });
    await asSecretaryOf(e);
    expect(await setSkinsEntrants(stageId, false, "full", [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot], "Group 1")).toEqual({ ok: true });
    expect(await paidIn(potId), "the group's pot lost a paid stake because its payer left the sheet").toEqual(
      [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot].sort(),
    );
  });
});

describe("a withdrawn player's half card wins nothing and holds nothing open (Rule 3.3b: no returned card)", () => {
  /**
   * Cat walks in at the turn with a birdie on the 1st; Ann birdies the 12th; Bea and Dot make par everywhere.
   * Ruled: Cat's card is no card. Holes 1-11: Ann, Bea and Dot all 4, a tie that carries. 12th: Ann 3 alone, 12 skins.
   * 13-18 tie: 6 unclaimed. Pot 4 x $10 = $40 (Cat's stake stays), every skin won is Ann's: Ann +$30.00, the rest -$10.00.
   * Main lets Cat's 3 on the 1st take a skin: 1 of 12 claimed, $3.33, so Ann +$26.67 and Cat -$6.67.
   *
   * On an OPEN round (Golf Product Lead, 22 Dec 2026, Q1 and Q2) the card level comes first: Cat's half card is no card,
   * so it neither holds the pot open nor needs returning. Then ONE finality rule for all round money: before the close a
   * skins pot counts a card only once it is returned (`certified` or `approved`). So W5 returns the three full cards and
   * leaves Cat's `entered`, and W5b leaves all three `entered`: provisional until the close, which pays the same $30.00.
   */
  const SIGNED = { status: "certified", certifiedBy: "zz marker", certifiedAt: new Date() } as const;
  const walkedIn = async (e: MoneyEvent, stage: { closedAt?: Date }, fullCards: Parameters<MoneyEvent["card"]>[3] = {}) => {
    const stageId = await e.stage(stage);
    await skinsPot(e, stageId, [e.id.Ann, e.id.Bea, e.id.Cat, e.id.Dot]);
    await e.card(stageId, e.id.Ann, birdiesOn(12), fullCards);
    await e.card(stageId, e.id.Bea, LEVEL, fullCards);
    await e.card(stageId, e.id.Cat, outAtTheTurn(birdiesOn(1)));
    await e.card(stageId, e.id.Dot, LEVEL, fullCards);
    await withdraw(e.id.Cat);
    return stageId;
  };

  it("W4 round closed: the 1st is not Cat's skin, Ann takes all twelve won, +$30.00; Cat -$10.00", async () => {
    const e = await club.event();
    const stageId = await walkedIn(e, { closedAt: new Date() });
    const view = await skinsPotFor(e.eventId, stageId, false, "full", "");
    expect(view?.holes.find((h) => h.hole === 1)?.playerId ?? null, "a skin was won off a card that was never returned").toBeNull();
    expect(view?.result?.skinsByPlayer.find((s) => s.playerId === e.id.Cat)?.skins ?? 0).toBe(0);
    expect(view?.holes.find((h) => h.hole === 12)).toMatchObject({ playerId: e.id.Ann, value: 12 });
    expect(await games(e, "Ann")).toBe(3000);
    expect(await games(e, "Cat"), "her stake stays: she paid it").toBe(-1000);
    expect(await games(e, "Bea")).toBe(-1000);
  });

  it("W5 round still open, the three full cards RETURNED, Cat's half card only entered: final now, and pays what the close would", async () => {
    const e = await club.event();
    const stageId = await walkedIn(e, {}, SIGNED);
    const view = await skinsPotFor(e.eventId, stageId, false, "full", "");
    expect(view?.result?.provisional, "a card nobody will finish holds the pot open for the three who did").toBe(false);
    expect(await games(e, "Ann")).toBe(3000);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await games(e, "Ann"), "closing the round moved the money").toBe(3000);
  });

  it("W5b round open, the three full cards only ENTERED: provisional for the cards, $0, then the close pays Ann +$30.00", async () => {
    const e = await club.event();
    const stageId = await walkedIn(e, {});
    const view = await skinsPotFor(e.eventId, stageId, false, "full", "");
    expect(view?.result?.provisional, "a pot paid off cards nobody has returned").toBe(true);
    expect(await games(e, "Ann")).toBe(0);
    const said = potCardText(stageId, view);
    expect(said, "the pot did not say it waits on the cards being returned").toContain(CARDS_NOT_RETURNED);
    expect(said, "the pot blamed blank holes: Cat's are not still to come").not.toContain(HOLES_BLANK);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await games(e, "Ann"), "the close pays what returned cards would: Cat's 1st is nobody's").toBe(3000);
    expect(await games(e, "Cat")).toBe(-1000);
  });
});
