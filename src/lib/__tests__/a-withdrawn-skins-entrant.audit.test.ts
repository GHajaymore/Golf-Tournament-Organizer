import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A WITHDRAWN PLAYER IN A SKINS POT (B59 N2, ruled 5 Dec 2026), against real rows.
 *
 * The rule: a withdrawn entrant's STAKE stays in the pot (withdrawing is not a
 * refund; staff unticking them is the record of one). Their CARD for this round
 * counts only if it has a score on every hole of the round; otherwise it is no
 * card — it wins nothing, is compared on no hole and holds nothing open. Gross
 * and net alike (`aLeaversCardCounts`).
 *
 * Measured before the fix (the ruling's probe): a player withdrawn at the turn
 * with a birdie on the 1st took a skin, and their nine blank holes held the pot
 * "provisional" for ever — even after the committee closed the round — so
 * `gameNets` skipped it and $40 was reported to nobody. And "Save who paid in"
 * silently deleted a withdrawn payer's stake, because the action kept confirmed
 * players only and then replaced every confirmed row.
 *
 * Every figure below was worked BY HAND from the ruling, not through
 * `playSkins`. A field of four — Ann, Bea, Cat, Dan — a $10 pot each, par 4 on
 * every hole, stroke index 1..18, every score a par except the birdies named.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-WDSKINS";
const tag = TAG.toLowerCase();

let session: { eventId: string; email: string; viewRole: string; name: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { roundMoneyFor } = await import("@/lib/services/expenses");
const { setSkinsEntrants, confirmSkinsEntry } = await import("@/app/actions/skins");
const { skinsBoard } = await import("@/lib/services/points-standings");
const { LEAVERS_ASK_REFUSED } = await import("@/lib/domain/left-the-field");

const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
/** Slope 113 and rating equal to par: a Course Handicap IS the Index. */
const NEUTRAL_TEE = { courseRating: 72, slopeRating: 113, par: 72 };
const BUY_IN = 1000;

/** Par on every hole, with a birdie on each hole named (1-based). */
const card = (birdies: number[] = [], holes = 18): (number | null)[] =>
  Array.from({ length: 18 }, (_, i) => (i >= holes ? null : birdies.includes(i + 1) ? 3 : 4));

let orgId = "";
let courseId = "";

async function cleanup() {
  // By the mark, never by exact name: an exact-name delete left rows behind and broke audit-guards once.
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Who = "ann" | "bea" | "cat" | "dan" | "eve" | "fay";
interface Case {
  eventId: string;
  stageId: string;
  id: Record<Who, string>;
  email: Record<Who, string>;
}

/**
 * One tournament per case, so no case reads another's rows.
 *
 * Cat is entered with a 9.4 Index (Course Handicap 9.4 off the neutral tee,
 * playing 9 at 100%, so a stroke on SI 1-9 = holes 1-9); everybody else is
 * scratch. Eve is in the field and not in the pot; Fay is withdrawn and never
 * was in it.
 */
async function makeCase(
  label: string,
  opts: { net: boolean; cat: (number | null)[] | null; ann: (number | null)[]; closed: boolean },
): Promise<Case> {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${label}`,
      status: "live",
      dates: "",
      course: `${TAG} home`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${tag}-${label}-${randomBytes(6).toString("hex")}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      teePolicy: "one",
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const tee = await prisma.tee.findFirstOrThrow({ where: { courseId }, select: { id: true } });
  await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: tee.id } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      format: "Stroke Play",
      holes: 18,
      scoringBasis: opts.net ? "net" : "gross",
      handicapAllowance: 100,
      courseId,
      closedAt: opts.closed ? new Date() : null,
    },
  });

  const id = {} as Record<Who, string>;
  const email = {} as Record<Who, string>;
  const roster: Array<[Who, number, string]> = [
    ["ann", 0, "confirmed"],
    ["bea", 0, "confirmed"],
    ["cat", 9.4, "confirmed"],
    ["dan", 0, "confirmed"],
    ["eve", 0, "confirmed"],
    ["fay", 0, "withdrawn"],
  ];
  for (const [i, [who, handicap, status]] of roster.entries()) {
    const addr = `${tag}.${label}.${who}@example.invalid`;
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${who}`, email: addr, handicap, seed: i + 1, status },
    });
    id[who] = p.id;
    email[who] = addr;
  }

  const cards: Array<[Who, (number | null)[] | null]> = [
    ["ann", opts.ann],
    ["bea", card()],
    ["cat", opts.cat],
    ["dan", card()],
  ];
  for (const [who, strokes] of cards) {
    if (!strokes) continue;
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: id[who], strokes: JSON.stringify(strokes), status: "entered" },
    });
  }

  // Ann, Bea, Cat and Dan paid in BEFORE Cat left: four confirmed stakes.
  await prisma.skinsPot.create({
    data: {
      eventId: event.id,
      stageId: stage.id,
      net: opts.net,
      scope: "full",
      groupKey: "",
      buyInCents: BUY_IN,
      entrants: { create: (["ann", "bea", "cat", "dan"] as Who[]).map((w) => ({ playerId: id[w], confirmed: true })) },
    },
  });
  // Then Cat withdrew — as the Withdraw press leaves her: the row kept, the stake untouched.
  await prisma.player.update({ where: { id: id.cat }, data: { status: "withdrawn" } });
  return { eventId: event.id, stageId: stage.id, id, email };
}

const potOf = (c: Case, net: boolean) => skinsPotFor(c.eventId, c.stageId, net, "full", "");
const shareOf = (view: Awaited<ReturnType<typeof potOf>>, playerId: string) =>
  view?.result?.shares.find((s) => s.playerId === playerId);

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  orgId = org.id;
  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG} home`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  courseId = course.id;
  await prisma.tee.create({ data: { courseId, name: `${TAG} whites`, ...NEUTRAL_TEE, position: 0 } });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("B: withdrawn at the turn (a nine-hole card with a birdie on the 1st), Ann birdies the 12th", () => {
  /**
   * By hand: Cat's card is dropped. Holes 1-11 tie among Ann, Bea and Dan and
   * carry; Ann's birdie on 12 takes 12 skins; 13-18 tie, so 6 are unclaimed.
   * Pot 4 x $10 = $40, all to Ann: Ann +$30.00, Bea, Cat and Dan -$10.00 each.
   */
  const expectB = (view: Awaited<ReturnType<typeof potOf>>, c: Case) => {
    expect(view?.result?.potCents, "Cat's stake left the pot").toBe(4000);
    expect(view?.result?.playerCount).toBe(4);
    expect(shareOf(view, c.id.cat)?.skins, "a card never returned won a skin").toBe(0);
    expect(shareOf(view, c.id.ann)?.skins).toBe(12);
    expect(view?.result?.claimedSkins).toBe(12);
    expect(view?.result?.unclaimedSkins).toBe(6);
    expect(shareOf(view, c.id.ann)?.netCents).toBe(3000);
    expect(shareOf(view, c.id.bea)?.netCents).toBe(-1000);
    expect(shareOf(view, c.id.cat)?.netCents, "withdrawing refunded the stake").toBe(-1000);
    expect(shareOf(view, c.id.dan)?.netCents).toBe(-1000);
    expect(view?.holes.find((h) => h.hole === 1)?.playerId, "hole 1 went to the withdrawn card").toBeNull();
    expect(view?.holes.find((h) => h.hole === 12)).toMatchObject({ playerId: c.id.ann, value: 12 });
  };

  it("the round CLOSED: the pot is final, and settles Bea, Cat and Dan to Ann", async () => {
    const c = await makeCase("b-closed", { net: false, cat: card([1], 9), ann: card([12]), closed: true });
    const view = await potOf(c, false);
    expectB(view, c);
    expect(view?.result?.provisional, "a half card held a closed round's pot open").toBe(false);
    const transfers = (view?.transfers ?? []).map((t) => [t.fromPlayerId, t.toPlayerId, t.cents]);
    expect(transfers).toHaveLength(3);
    for (const who of ["bea", "cat", "dan"] as Who[]) expect(transfers).toContainEqual([c.id[who], c.id.ann, 1000]);
    expect(view?.leftIds, "the screen is not told Cat has left").toEqual([c.id.cat]);
  });

  it("the round still OPEN: the same figures, and not provisional — the three still playing have finished", async () => {
    const c = await makeCase("b-open", { net: false, cat: card([1], 9), ann: card([12]), closed: false });
    const view = await potOf(c, false);
    expectB(view, c);
    expect(view?.result?.provisional).toBe(false);
  });

  it("gameNets, through roundMoneyFor, reports it once the round is closed", async () => {
    const c = await makeCase("b-money", { net: false, cat: card([1], 9), ann: card([12]), closed: true });
    const money = await roundMoneyFor(c.eventId, c.email.ann);
    const row = money.rounds.find((r) => r.stageId === c.stageId);
    expect(row?.final, "the round's money was never reported").toBe(true);
    expect(row?.yourCents, "Ann's $30 went to nobody").toBe(3000);
    const standing = Object.fromEntries((row?.standing ?? []).map((s) => [s.playerId, s.netCents]));
    expect(standing).toEqual({ [c.id.ann]: 3000, [c.id.bea]: -1000, [c.id.cat]: -1000, [c.id.dan]: -1000 });
    // And Cat, who has left, still finds her own money.
    const hers = await roundMoneyFor(c.eventId, c.email.cat);
    expect(hers.rounds.find((r) => r.stageId === c.stageId)?.yourCents).toBe(-1000);
  });
});

describe("B-net: the same, in a NET pot, where Cat's strokes would make her front nine net birdies", () => {
  it("pays exactly as B: handicaps do not bring an unreturned card back", async () => {
    /**
     * Cat: Index 9.4, slope 113, rating = par 72, allowance 100 -> Course
     * Handicap 9.4, playing 9, a stroke on SI 1-9 (holes 1-9). Her front-nine
     * pars would be net 3s against everybody's 4s and take holes 1-9 if her card
     * counted. Ruled: it does not. Ann +$30, Bea, Cat, Dan -$10.
     */
    const c = await makeCase("b-net", { net: true, cat: card([1], 9), ann: card([12]), closed: true });
    const view = await potOf(c, true);
    expect(view?.result?.potCents).toBe(4000);
    expect(shareOf(view, c.id.cat)?.skins, "a withdrawn card won on its strokes").toBe(0);
    expect(shareOf(view, c.id.ann)?.skins).toBe(12);
    expect(view?.result?.unclaimedSkins).toBe(6);
    expect(shareOf(view, c.id.ann)?.netCents).toBe(3000);
    for (const who of ["bea", "cat", "dan"] as Who[]) expect(shareOf(view, c.id[who])?.netCents, who).toBe(-1000);
    expect(view?.result?.provisional).toBe(false);
  });
});

describe("finished the round, then withdrew (the control: a returned card stands)", () => {
  it("keeps Cat's skin on the 1st: Cat 1, Ann 11, 6 unclaimed, $40 split 1:11", async () => {
    /**
     * By hand: Cat's birdie on 1 wins it alone (value 1). Holes 2-11 tie and
     * carry; Ann's birdie on 12 takes 11. 13-18 tie: 6 unclaimed, 12 claimed.
     * 4000 cents by 1:11 is 333.33 and 3666.67; largest remainder gives the odd
     * cent to Ann. Cat $3.33 (-$6.67), Ann $36.67 (+$26.67), Bea and Dan -$10.
     */
    const c = await makeCase("finished", { net: false, cat: card([1]), ann: card([12]), closed: true });
    const view = await potOf(c, false);
    expect(shareOf(view, c.id.cat)).toMatchObject({ skins: 1, wonCents: 333, netCents: -667 });
    expect(shareOf(view, c.id.ann)).toMatchObject({ skins: 11, wonCents: 3667, netCents: 2667 });
    expect(shareOf(view, c.id.bea)?.netCents).toBe(-1000);
    expect(shareOf(view, c.id.dan)?.netCents).toBe(-1000);
    expect(view?.result?.unclaimedSkins).toBe(6);
    expect(view?.result?.provisional).toBe(false);
  });
});

describe("D: withdrawn before teeing off, no card (the control, unchanged)", () => {
  it("Cat's stake stays; Ann takes the pot", async () => {
    const c = await makeCase("d", { net: false, cat: null, ann: card([12]), closed: false });
    const view = await potOf(c, false);
    expect(view?.result?.potCents).toBe(4000);
    expect(shareOf(view, c.id.ann)?.netCents).toBe(3000);
    expect(shareOf(view, c.id.cat)?.netCents).toBe(-1000);
    expect(view?.result?.provisional).toBe(false);
  });
});

describe("the public skins board asks the pot's card rule, so the two name the same winners", () => {
  /** Who took which hole, and for how many — the board's and the pot's, side by side. */
  const holesOf = (holes: Array<{ hole: number; playerId: string | null; value: number }>) =>
    holes.map((h) => `${h.hole}:${h.playerId ?? "carried"}:${h.value}`);

  it("finished, then withdrew: the board counts the returned card, as the pot does (Cat takes the 1st on both)", async () => {
    const c = await makeCase("board-finished", { net: false, cat: card([1]), ann: card([12]), closed: true });
    const [pot, board] = await Promise.all([potOf(c, false), skinsBoard(c.eventId, c.stageId, 18, false, SI)]);
    expect(holesOf(board.outcome.holes), "the board and the pot name different skin winners").toEqual(holesOf(pot?.holes ?? []));
    expect(board.outcome.holes.find((h) => h.hole === 1)?.playerId, "the board dropped a returned card").toBe(c.id.cat);
  });

  it("finished, then withdrew, NET: the board prices Cat's card off her own handicap, as the pot does", async () => {
    /**
     * By hand, from the B-net set-up: Cat plays 9 (a stroke on SI 1-9 = holes 1-9) and returns a
     * whole card, par everywhere but a birdie on the 1st. Net: hole 1 Cat 2 against 4s, holes 2-9
     * Cat 3 against 4s — she wins all nine outright, 9 skins. Holes 10-11 tie and carry; Ann's
     * birdie on 12 takes 3. Holes 13-18 tie: 6 unclaimed, 12 claimed. $40 by 9:3 = $30 and $10:
     * Cat +$20.00, Ann $0.00, Bea and Dan -$10.00.
     */
    const c = await makeCase("board-finished-net", { net: true, cat: card([1]), ann: card([12]), closed: true });
    const [pot, board] = await Promise.all([potOf(c, true), skinsBoard(c.eventId, c.stageId, 18, true, SI)]);
    expect(shareOf(pot, c.id.cat)).toMatchObject({ skins: 9, netCents: 2000 });
    expect(shareOf(pot, c.id.ann)).toMatchObject({ skins: 3, netCents: 0 });
    expect(shareOf(pot, c.id.bea)?.netCents).toBe(-1000);
    expect(shareOf(pot, c.id.dan)?.netCents).toBe(-1000);
    expect(holesOf(board.outcome.holes), "the board priced the leaver's card differently from the pot").toEqual(holesOf(pot?.holes ?? []));
    expect(board.outcome.standings.find((s) => s.playerId === c.id.cat)?.skins).toBe(9);
  });

  it("a waitlisted or pending row's card is on neither the board nor the pot, however good", async () => {
    const c = await makeCase("board-waitlist", { net: false, cat: card([1]), ann: card([12]), closed: true });
    // Rows outside the competition that hold a card (a manual count forced past the field keeps one):
    // each eagles a hole that would otherwise carry, so counting either would change who wins.
    for (const [who, status, hole] of [["gil", "waitlisted", 5], ["hal", "pending", 7]] as const) {
      const p = await prisma.player.create({
        data: { eventId: c.eventId, name: `${TAG} ${who}`, email: `${tag}.board-waitlist.${who}@example.invalid`, handicap: 0, seed: 20, status },
      });
      const strokes = card().map((s, i) => (i + 1 === hole ? 2 : s));
      await prisma.scorecard.create({ data: { eventId: c.eventId, stageId: c.stageId, playerId: p.id, strokes: JSON.stringify(strokes), status: "entered" } });
    }
    const [pot, board] = await Promise.all([potOf(c, false), skinsBoard(c.eventId, c.stageId, 18, false, SI)]);
    expect(holesOf(board.outcome.holes), "the board counted a card from outside the competition").toEqual(holesOf(pot?.holes ?? []));
    expect(board.outcome.holes.find((h) => h.hole === 12)).toMatchObject({ playerId: c.id.ann, value: 11 });
  });

  it("B, walked off at the turn: neither the board nor the pot counts the card", async () => {
    const c = await makeCase("board-b", { net: false, cat: card([1], 9), ann: card([12]), closed: true });
    const [pot, board] = await Promise.all([potOf(c, false), skinsBoard(c.eventId, c.stageId, 18, false, SI)]);
    expect(holesOf(board.outcome.holes)).toEqual(holesOf(pot?.holes ?? []));
    expect(board.outcome.standings.find((s) => s.playerId === c.id.cat)?.skins ?? 0).toBe(0);
    expect(board.outcome.holes.find((h) => h.hole === 12)).toMatchObject({ playerId: c.id.ann, value: 12 });
  });
});

describe("taking an ask from somebody who has left the field, at the endpoint", () => {
  it("is refused in the rule's words, and the ask stays an ask; an ask from the field is taken (the control)", async () => {
    const c = await makeCase("ask", { net: false, cat: card([1], 9), ann: card(), closed: false });
    session = { eventId: c.eventId, email: `${tag}-staff@example.invalid`, viewRole: "admin", name: `${TAG} staff` };
    const potId = (await prisma.skinsPot.findFirstOrThrow({ where: { stageId: c.stageId, groupKey: "" }, select: { id: true } })).id;
    // Fay (withdrawn) and Eve (in the field) both asked in and have not paid.
    await prisma.skinsEntry.createMany({ data: [{ potId, playerId: c.id.fay, confirmed: false }, { potId, playerId: c.id.eve, confirmed: false }] });
    const askOf = async (who: Who) => (await prisma.skinsEntry.findFirst({ where: { potId, playerId: c.id[who] }, select: { confirmed: true } }))?.confirmed;

    expect(await confirmSkinsEntry(c.stageId, false, "full", "", c.id.fay, true)).toEqual({ ok: false, error: LEAVERS_ASK_REFUSED });
    expect(await askOf("fay"), "a withdrawn player's ask was taken as money").toBe(false);

    expect(await confirmSkinsEntry(c.stageId, false, "full", "", c.id.eve, true)).toEqual({ ok: true });
    expect(await askOf("eve")).toBe(true);

    // Handing a leaver's stake back is never refused.
    expect(await confirmSkinsEntry(c.stageId, false, "full", "", c.id.cat, false)).toEqual({ ok: true });
    expect(await askOf("cat")).toBe(false);
  });
});

describe("Save who paid in, with a withdrawn payer in the pot", () => {
  const confirmedIn = async (c: Case, groupKey = "") =>
    (
      await prisma.skinsEntry.findMany({
        where: { confirmed: true, pot: { stageId: c.stageId, net: false, scope: "full", groupKey } },
        select: { playerId: true },
      })
    )
      .map((e) => e.playerId)
      .sort();
  const ids = (c: Case, ...who: Who[]) => who.map((w) => c.id[w]).sort();

  it("ticking in a late payer keeps the withdrawn payer's stake: 5 x $10 = $50", async () => {
    const c = await makeCase("save", { net: false, cat: card([1], 9), ann: card(), closed: false });
    session = { eventId: c.eventId, email: `${tag}-staff@example.invalid`, viewRole: "admin", name: `${TAG} staff` };
    // What the picker posts: everyone ticked, Cat's id among them (she is listed, ticked, "(withdrawn)").
    // Fay — withdrawn, never in this pot — is in the list too: she must NOT be added.
    const res = await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "cat", "dan", "eve", "fay"), "");
    expect(res).toEqual({ ok: true });
    expect(await confirmedIn(c), "Save who paid in deleted the withdrawn payer's stake, or added a new withdrawn one").toEqual(
      ids(c, "ann", "bea", "cat", "dan", "eve"),
    );
    expect((await potOf(c, false))?.result?.potCents).toBe(5000);

    // Unticking Cat IS the record of her money handed back: 4 rows, $40, and an audit line.
    const before = await prisma.auditLog.count({ where: { eventId: c.eventId, action: "skins.entrants" } });
    expect(await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "dan", "eve"), "")).toEqual({ ok: true });
    expect(await confirmedIn(c)).toEqual(ids(c, "ann", "bea", "dan", "eve"));
    expect((await potOf(c, false))?.result?.potCents).toBe(4000);
    expect(await prisma.auditLog.count({ where: { eventId: c.eventId, action: "skins.entrants" } })).toBe(before + 1);

    // And once handed back, ticking her again does not put a player who has left into anything.
    await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "cat", "dan", "eve"), "");
    expect(await confirmedIn(c), "a withdrawn player was added to a pot").toEqual(ids(c, "ann", "bea", "dan", "eve"));
  });

  it("a GROUP's pot keeps the withdrawn payer past the group check, though the redrawn sheet no longer holds her", async () => {
    const c = await makeCase("group", { net: false, cat: card([1], 9), ann: card(), closed: false });
    session = { eventId: c.eventId, email: `${tag}-staff@example.invalid`, viewRole: "admin", name: `${TAG} staff` };
    // Group 1 was Ann, Bea, Cat and Dan; withdrawing Cat took her off the sheet.
    await prisma.stage.update({
      where: { id: c.stageId },
      data: {
        teeSheet: JSON.stringify({
          savedAt: "",
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [c.id.ann, c.id.bea, c.id.dan] },
            { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [c.id.eve] },
          ],
        }),
      },
    });
    await prisma.skinsPot.create({
      data: {
        eventId: c.eventId,
        stageId: c.stageId,
        net: false,
        scope: "full",
        groupKey: "Group 1",
        buyInCents: 500,
        entrants: { create: (["ann", "bea", "cat", "dan"] as Who[]).map((w) => ({ playerId: c.id[w], confirmed: true })) },
      },
    });
    expect(await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "cat", "dan"), "Group 1")).toEqual({ ok: true });
    expect(await confirmedIn(c, "Group 1"), "the group check dropped or refused a paid stake").toEqual(ids(c, "ann", "bea", "cat", "dan"));
    // CONTROL: the group check still stands for somebody in the field who is not in the group.
    const refused = await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "cat", "dan", "eve"), "Group 1");
    expect(refused.ok).toBe(false);
    expect(await confirmedIn(c, "Group 1")).toEqual(ids(c, "ann", "bea", "cat", "dan"));
  });
});
