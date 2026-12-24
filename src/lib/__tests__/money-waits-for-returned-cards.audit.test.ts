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
 * AND THE SKINS POT TOO (Golf Product Lead, 22 Dec 2026, Q2): ONE finality rule for all round money. Before the close a
 * skins pot counts a card only once it is returned; the pot's card says "Provisional: every hole is in, but not every
 * card is returned yet. ..." and the money card names the round "(every hole in, cards not returned yet)". Casual rounds
 * are exempt (nobody signs a casual card): their rows are controls. Q3: a card the desk types in Hole by hole on a round
 * where players sign is still `entered`, so it holds the money too (R4).
 *
 * THE FAULT ON MAIN: `roundMoneyFinality` is handed no card status, so four complete ENTERED cards on an open round
 * release the money; and the skins pot is final once every hole is answered (`everyHoleAnswered`), entered cards included.
 *
 * The games: an everyone-in birdie pot at $10, and a $10 gross skins pot with all four ticked in, on a stroke round of
 * par 4s. Ann makes the only birdie (a 3 on the 1st); Bea, Cat and Dot make par everywhere. Worked by hand:
 *   birdie pot  four stakes, $40, all to the one birdie: Ann +$30.00, each of the others -$10.00.
 *   skins       the 1st is Ann's alone (1 skin); 2nd to 18th all 4s, a tie that carries to the end and is never won.
 *               $40 over the 1 skin won: Ann wins $40, +$30.00; the others -$10.00.
 *   Not final: every figure is $0.00.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/money-waits-for-returned-cards.audit.test.ts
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
// The pot's card and the money card are drawn as the screens draw them; the pot's round picker asks the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/prizes",
  useSearchParams: () => new URLSearchParams(""),
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSession, setActiveEvent } from "@/lib/auth";
import { saveScorecard } from "@/app/actions/tournament";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { RoundMoney } from "@/components/RoundMoney";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";
import { CARDS_NOT_RETURNED, HOLES_BLANK, WON_SHOWS_LATER, potCardText, withoutTags } from "./skins-pot-words";

const prisma = new PrismaClient();
const TAG = "zz-money-five-retred";
const club = moneyClub(prisma, TAG);
const DESK = `${TAG}.desk@example.invalid`;
let deskId = "";
const dropUsers = () => prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });

beforeAll(async () => {
  await club.open();
  await dropUsers();
  deskId = (
    await prisma.user.create({ data: { email: DESK, name: `${TAG} desk`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } })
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

const ANN_BIRDIE = LEVEL.map((s, i) => (i === 0 ? 3 : s));
type Status = "entered" | "certified" | "approved";
const returned = (status: Status) =>
  status === "certified"
    ? { status, certifiedBy: "zz marker", certifiedAt: new Date() }
    : status === "approved"
      ? { status, approvedBy: "zz committee", approvedAt: new Date() }
      : { status };

/** An open stroke round, the birdie pot on it, and every card COMPLETE with the status given for each player. */
async function aFullRound(e: MoneyEvent, statusOf: (w: Who) => Status, stage: { closedAt?: Date } = {}) {
  const stageId = await e.stage(stage);
  await e.game(stageId, "birdies");
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? ANN_BIRDIE : LEVEL, returned(statusOf(w)));
  return stageId;
}
const games = async (e: MoneyEvent, w: Who) => (await moneyFor(e.eventId, e.email(w))).gamesCents;

/** A $10 gross skins pot over all eighteen, all four ticked in as paid, and four complete cards only ENTERED. */
async function aSkinsRound(e: MoneyEvent) {
  const stageId = await e.stage();
  await prisma.skinsPot.create({
    data: {
      eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "", buyInCents: 1000,
      entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) },
    },
  });
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? ANN_BIRDIE : LEVEL);
  return stageId;
}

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

  it("R4 the desk types all four complete cards Hole by hole, on a round where players sign: still entered, so $0.00", async () => {
    // Q3 (22 Dec): typed at the desk with no signed paper card in hand, the card is written down, not returned.
    const e = await club.event({ launchedAt: new Date(), scoreApproval: "players" });
    const stageId = await e.stage();
    await e.game(stageId, "birdies");
    await prisma.account.create({ data: { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" } });
    jar.clear();
    await createSession(deskId);
    await setActiveEvent(e.eventId);
    for (const w of WHO) {
      const saved = await saveScorecard(stageId, e.id[w], w === "Ann" ? [...ANN_BIRDIE] : [...LEVEL]);
      expect(saved, `the desk could not save ${w}'s card`).toMatchObject({ ok: true });
    }
    const stored = await prisma.scorecard.findMany({ where: { stageId }, select: { status: true } });
    expect(stored.map((c) => c.status), "a card the desk typed was taken as returned").toEqual(["entered", "entered", "entered", "entered"]);
    expect(await games(e, "Ann"), "the pot paid on four cards typed at the desk and never returned").toBe(0);
    expect(await games(e, "Dot")).toBe(0);
  });
});

describe("a skins pot waits for returned cards too (one finality rule, Q2)", () => {
  it("S1 four complete ENTERED cards, Ann's lone birdie, round open: provisional, Ann $0.00", async () => {
    const e = await club.event();
    const stageId = await aSkinsRound(e);
    const view = await skinsPotFor(e.eventId, stageId, false, "full", "");
    expect(view?.result?.provisional, "the skins pot was final on cards nobody has returned").toBe(true);
    expect(view?.inDispute).toBe(false);
    expect(await games(e, "Ann"), "the skins pot paid Ann off entered cards").toBe(0);
    expect(await games(e, "Bea")).toBe(0);
  });

  it("S1w the pot's card says what it waits on, in the ruled words, and does not blame blank holes", async () => {
    const e = await club.event();
    const stageId = await aSkinsRound(e);
    const said = potCardText(stageId, await skinsPotFor(e.eventId, stageId, false, "full", ""));
    expect(said, "the pot did not say it waits on the cards being returned").toContain(CARDS_NOT_RETURNED);
    expect(said, "the line that follows it changed").toContain(`${CARDS_NOT_RETURNED} ${WON_SHOWS_LATER}`);
    expect(said, "every hole is in, so no hole is blank").not.toContain(HOLES_BLANK);
  });

  it("S1m the money card names the round for what it waits on: \"(every hole in, cards not returned yet)\"", async () => {
    // Round 1 closed and paid (so the card draws its totals and its "Still being played" line); Round 2 open, every
    // card complete and only entered.
    const e = await club.event();
    await aFullRound(e, () => "entered", { closedAt: new Date() });
    const second = await aFullRound(e, () => "entered");
    const view = await roundMoneyFor(e.eventId, e.email("Ann"));
    const r2 = view.rounds.find((r) => r.stageId === second);
    expect(r2, "the money card left the open round out").toBeDefined();
    expect(r2?.final, "the open round's money was called final on entered cards").toBe(false);
    const text = withoutTags(renderToStaticMarkup(createElement(RoundMoney, { view }))).replace(/\s+/g, " ");
    expect(text, "the money card did not say the round waits on its cards").toContain(`${r2?.label} (every hole in, cards not returned yet)`);
  });
});
