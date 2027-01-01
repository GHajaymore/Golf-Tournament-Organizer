import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * SKINS WITH A PICK-UP, THROUGH THE MONEY LEDGER (S4, Golf Pro, 6 Dec 2026).
 *
 * A skin goes to the low score among the players who HOLE OUT. A lone finisher
 * wins it, with the carry; one blank hole on a card no longer keeps the pot
 * "provisional" for ever once the round is CLOSED; while the round is open the
 * pot stays unsettled and `moneyFor` shows nothing (final only, never live,
 * enforced at the sink `gameNets`). A standard Stableford pick-up is recorded
 * as net double bogey and must never beat a worse score or halve a skin.
 *
 * Four invented players, a $10 gross skins pot ($40). Worked by hand:
 *   hole 1  Ann 3 (a birdie), the others 4          Ann takes it: 1
 *   hole 2  Ann 5, the others have no return        Ann is the only one to hole out: 1
 *   holes 3-17 level, and 18: Dot has no return     ties carry, none are won
 *   Ann 2 skins of 2 won: she takes the $40 pot, +$30; the others -$10.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-SKINSPICKUP";
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const NAMES = ["ann", "bea", "cat", "dot"] as const;
type Who = (typeof NAMES)[number];

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { moneyFor } = await import("@/lib/services/expenses");
const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { skinsBoard } = await import("@/lib/services/points-standings");
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

let eventId = "";
let stageId = "";
const id = {} as Record<Who, string>;
const email = (w: Who) => `${TAG}.${w}@example.invalid`.toLowerCase();

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/**
 * `status` is "entered" unless a test needs the card RETURNED: on a round whose cards are signed, an open round's money
 * waits for every counting card to be returned (`cardHoldsTheMoney`, Golf Product Lead, 22 Dec 2026, D19-MONEY-RETURNED).
 */
async function card(w: Who, strokes: (number | null)[], status: "entered" | "certified" = "entered") {
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: id[w], strokes: JSON.stringify(strokes), status } });
}
/** Par on every hole, then the given holes (1-based) changed; null is no return. */
const round = (change: Record<number, number | null> = {}) => PARS.map((p, i) => (i + 1 in change ? change[i + 1] : p));

/** The medal: Ann birdies 1, is alone on 2 (the others did not return it), Dot has no return on 18. */
async function aMedalWithPickUps() {
  await card("ann", round({ 1: 3, 2: 5 }));
  await card("bea", round({ 2: null }));
  await card("cat", round({ 2: null }));
  await card("dot", round({ 2: null, 18: null }));
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      shape: "single",
      moneyMode: "split",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  for (const [i, w] of NAMES.entries()) {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${w}`, email: email(w), seed: i + 1, status: "confirmed", handicap: 0 },
    });
    id[w] = p.id;
  }
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" },
  });
  stageId = stage.id;
  const pot = await prisma.skinsPot.create({ data: { eventId, stageId, buyInCents: 1000, net: false } });
  await prisma.skinsEntry.createMany({ data: NAMES.map((w) => ({ potId: pot.id, playerId: id[w], confirmed: true })) });
});

beforeEach(async () => {
  await prisma.scorecard.deleteMany({ where: { eventId } });
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null, format: "Individual Stroke Play", scoringBasis: "gross", holes: 18 } });
  await prisma.player.updateMany({ where: { eventId }, data: { status: "confirmed" } });
  session = null;
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("a skins pot with holes nobody returned", () => {
  it("while the round is open stays unsettled and shows no money", async () => {
    await aMedalWithPickUps();
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.result?.provisional).toBe(true);
    expect(view?.transfers).toEqual([]);
    const ann = await moneyFor(eventId, email("ann"));
    expect(ann.gamesCents, "a blank on an open round is not yet, never a result").toBe(0);
    expect(ann.transfers).toEqual([]);
  });

  it("once the round is closed a blank is no score: the lone finisher wins and the pot settles", async () => {
    await aMedalWithPickUps();
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.result?.provisional).toBe(false);
    expect(view?.holes.find((h) => h.hole === 2)?.playerId, "Ann alone holed out on 2").toBe(id.ann);
    expect((await moneyFor(eventId, email("ann"))).gamesCents).toBe(3000);
    expect((await moneyFor(eventId, email("dot"))).gamesCents).toBe(-1000);
    expect((await moneyFor(eventId, email("bea"))).gamesCents).toBe(-1000);
  });

  it("is also settled when the event is completed", async () => {
    await aMedalWithPickUps();
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed" } });
    try {
      expect((await moneyFor(eventId, email("ann"))).gamesCents).toBe(3000);
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    }
  });

  it("when everybody picked up a hole it carries to the next one somebody wins", async () => {
    // Hole 3: all four have no return. Hole 4: Ann alone wins, taking hole 3's skin too.
    await card("ann", round({ 3: null, 4: 3 }));
    await card("bea", round({ 3: null, 4: null }));
    await card("cat", round({ 3: null, 4: null }));
    await card("dot", round({ 3: null, 4: null }));
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.holes.find((h) => h.hole === 3)?.carried).toBe(true);
    const hole4 = view?.holes.find((h) => h.hole === 4);
    expect([hole4?.playerId, hole4?.value]).toEqual([id.ann, 4]); // holes 1 and 2 tied at par, hole 3 all blank: three carried, plus its own
  });
});

describe("a Stableford pick-up", () => {
  it("is no score: it does not beat a worse score or halve a skin", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { format: "Stableford", scoringBasis: "net" } });
    // Hole 1, par 4, no strokes: net double bogey is 6, how a pick-up is recorded.
    // Bea picked up (6); Ann holed out in 7, the others in 8. Ann is the low score who HOLED OUT.
    await card("ann", round({ 1: 7 }));
    await card("bea", round({ 1: 6 }));
    await card("cat", round({ 1: 8 }));
    await card("dot", round({ 1: 8 }));
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.holes.find((h) => h.hole === 1)?.playerId).toBe(id.ann);
  });

  it("every card full and returned on an OPEN round: the pot is final and already what the close pays", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { format: "Stableford", scoringBasis: "net" } });
    // Hole 1, par 4: Ann holes 7, the others pick up (6). Hole 2, par 5: Bea holes 4. The rest level.
    // One skin each of two won: $40 / 2 = $20, so Ann and Bea +$10, Cat and Dot -$10.
    // Returned (signed): since 22 Dec an open round's pot also waits for returned cards (D19-MONEY-RETURNED); "open pays
    // what the close pays" is kept once every counting card is returned, which is what this row pins.
    await card("ann", round({ 1: 7 }), "certified");
    await card("bea", round({ 1: 6, 2: 4 }), "certified");
    await card("cat", round({ 1: 6 }), "certified");
    await card("dot", round({ 1: 6 }), "certified");
    const cents = () => Promise.all(NAMES.map(async (w) => (await moneyFor(eventId, email(w))).gamesCents));
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.result?.provisional).toBe(false);
    expect(await cents()).toEqual([1000, 1000, -1000, -1000]);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await cents(), "closing the round moves no money").toEqual([1000, 1000, -1000, -1000]);
  });

  it("one hole still blank on one card: provisional, and no money", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { format: "Stableford", scoringBasis: "net" } });
    await card("ann", round({ 1: 7 }));
    await card("bea", round({ 1: 6, 2: 4 }));
    await card("cat", round({ 1: 6 }));
    await card("dot", round({ 1: 6, 18: null }));
    expect((await skinsPotFor(eventId, stageId, false, "full", ""))?.result?.provisional).toBe(true);
    expect((await moneyFor(eventId, email("bea"))).gamesCents).toBe(0);
  });
});

describe("the live board and the pot say the same thing", () => {
  const winnerOf2 = (o: { holes: readonly { hole: number; playerId: string | null }[] }) => o.holes.find((h) => h.hole === 2)?.playerId ?? null;

  it("on a closed round the lone finisher's hole is won on the board AND paid by the pot", async () => {
    await aMedalWithPickUps();
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const board = await skinsBoard(eventId, stageId, 18, false, SI);
    expect(winnerOf2(board.outcome), "the board shows Ann winning hole 2").toBe(id.ann);
    expect(board.outcome.standings.find((s) => s.playerId === id.ann)?.skins).toBe(2);
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(winnerOf2(view!)).toBe(id.ann);
    expect((await moneyFor(eventId, email("ann"))).gamesCents).toBe(3000);
  });

  it("on an open round neither shows hole 2 as won", async () => {
    await aMedalWithPickUps();
    const board = await skinsBoard(eventId, stageId, 18, false, SI);
    expect(winnerOf2(board.outcome)).toBeNull();
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(winnerOf2(view!)).toBeNull();
    expect(view?.result?.provisional).toBe(true);
  });

  /**
   * A PLAYER WHO LEFT AFTER THE ROUND: whose card counts is one question (`aLeaversCardCounts`), asked by board and pot.
   *
   * All par but Dot 2 at the 3rd, and Dot 2 and Ann 2 at the 7th (both par 3). By hand:
   *   Dot's card counts   1 and 2 tie and carry, Dot takes the 3rd: 2 + 1 = 3. 4 to 6 carry, the 7th is tied by Dot and
   *                       Ann, the rest tie. The only skins won are Dot's, so the $40 is his: +$30.
   *   it does not         1 to 6 tie and carry, Ann alone at the 7th: 6 + 1 = 7. The only skins won, so +$30 to her.
   */
  const DOT_3 = [["dot", 3, 3]]; // who, on which hole, for how many skins
  const ANN_7 = [["ann", 7, 7]];
  const theFour = async (dot: (number | null)[], holes = 18) => {
    await card("ann", round({ 7: 2 }).slice(0, holes));
    await card("bea", round().slice(0, holes));
    await card("cat", round().slice(0, holes));
    await card("dot", dot.slice(0, holes));
  };
  const DOTS = round({ 3: 2, 7: 2 });
  const close = () => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  const dotIs = (status: string) => prisma.player.update({ where: { id: id.dot }, data: { status } });
  const everySkin = (o: { holes: readonly { hole: number; playerId: string | null; value: number }[] }) =>
    o.holes.filter((h) => h.playerId).map((h) => [NAMES.find((w) => id[w] === h.playerId), h.hole, h.value]);
  const both = async (holes = 18) => {
    const { outcome } = await skinsBoard(eventId, stageId, holes, false, SI);
    const view = (await skinsPotFor(eventId, stageId, false, "full", ""))!;
    return { won: { board: everySkin(outcome), pot: everySkin(view) }, listed: outcome.standings.map((s) => s.playerId), view };
  };

  it("finished the round, then withdrew: his 3 skins stand on both, and Ann has none", async () => {
    await theFour(DOTS);
    await close();
    await dotIs("withdrawn");
    expect((await moneyFor(eventId, email("dot"))).gamesCents).toBe(3000);
    expect((await both()).won).toEqual({ board: DOT_3, pot: DOT_3 });
  });

  it("the same on a round of nine, nine scores each", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { holes: 9 } });
    await theFour(DOTS, 9);
    await close();
    await dotIs("withdrawn");
    expect((await both(9)).won).toEqual({ board: DOT_3, pot: DOT_3 });
  });

  it("put back with the field full, so on the waitlist: his 3 skins still stand on both", async () => {
    await theFour(DOTS);
    await close();
    await dotIs("waitlisted");
    expect((await both()).won).toEqual({ board: DOT_3, pot: DOT_3 });
  });

  it("control: withdrawn after 6 holes of an open round, his card counts on neither", async () => {
    await theFour(DOTS.map((s, i) => (i < 6 ? s : null)));
    await dotIs("withdrawn");
    const { won, listed, view } = await both();
    expect(won).toEqual({ board: ANN_7, pot: ANN_7 });
    expect(listed).not.toContain(id.dot);
    expect(view.result?.provisional).toBe(true);
  });

  it("control: disqualified with a full card, it counts on neither", async () => {
    await theFour(DOTS);
    await close();
    await dotIs("disqualified");
    const { won, listed } = await both();
    expect(won).toEqual({ board: ANN_7, pot: ANN_7 });
    expect(listed).not.toContain(id.dot);
  });
});
