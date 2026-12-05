import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A PAID SKINS ENTRANT LATER MOVED TO THE WAITLIST (B59 N3, 5 Dec 2026), against real rows.
 *
 * QA placed it on the #1439 gate: the pot played the card of ANY paid entrant, the
 * public board only the field and those who left it, so a payer moved to the waitlist
 * (a manual count trimmed below them: `applyManualCount` moves the highest seeds to
 * "waitlisted" and leaves their skins entry alone) won skins in the money and not on
 * the board. And "Save who paid in" kept the field and its leavers only, so it
 * silently deleted that payer's stake.
 *
 * The ruling, by the Rules: a player not in the field has no score in the
 * competition, so their card wins and halves nothing — pot and board alike, through
 * ONE rule (`aLeaversCardCounts`, which now fails closed: only "confirmed", or a
 * withdrawn player's whole card, counts). Their STAKE is a record, not a refund:
 * TourneyHQ never moves money, so it stays in the pot, named "(waitlisted)", until
 * staff untick it — which is the record of the money handed back.
 *
 * A field of Ann, Bea and Dan (scratch) and Gil (Index 9.4), all four paid $12 into a
 * gross pot; par 4 on every hole, stroke index 1..18, a neutral tee (slope 113, rating
 * = par, so a Course Handicap IS the Index). Every score a par except: Gil a birdie on
 * the 1st (a whole card), Ann a birdie on the 12th. Eve is in the field and not in the
 * pot; Hal has been waitlisted all along and never paid.
 *
 * Worked BY HAND, not through `playSkins`:
 *
 *   CONTROL, Gil still confirmed: hole 1 Gil 3 against three 4s, 1 skin. Holes 2-11
 *     tie and carry; Ann's 3 on the 12th takes 11. Holes 13-18 tie: 6 unclaimed, 12
 *     claimed. Pot 4 x $12 = $48, $4 a skin: Gil wins $4 (net -$8.00), Ann $44
 *     (net +$32.00), Bea and Dan -$12.00. Sum 0.
 *
 *   Gil MOVED TO THE WAITLIST: his card counts for nothing. Holes 1-11 tie and carry;
 *     Ann's 12th takes 12. 6 unclaimed. Pot still $48 (his stake stays): Ann +$36.00,
 *     Bea, Dan and Gil -$12.00. Sum 0. The board names the same: hole 1 carried, the
 *     12th to Ann for 12.
 *
 *   NET, waitlisted: Gil plays 9 (a stroke on holes 1-9), so counted he would net 2 on
 *     the 1st and 3 on 2-9 and take nine skins. Not counted, the net pot is the gross
 *     one: Ann 12 skins, +$36.00; the board agrees hole for hole.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-WLSKINS";
const tag = TAG.toLowerCase();

let session: { eventId: string; email: string; viewRole: string; name: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { setSkinsEntrants, confirmSkinsEntry } = await import("@/app/actions/skins");
const { skinsBoard } = await import("@/lib/services/points-standings");
const { LEAVERS_ASK_REFUSED } = await import("@/lib/domain/left-the-field");

const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const NEUTRAL_TEE = { courseRating: 72, slopeRating: 113, par: 72 };
const BUY_IN = 1200;

/** Par on every hole, with a birdie on each hole named (1-based). */
const card = (birdies: number[] = []): number[] => Array.from({ length: 18 }, (_, i) => (birdies.includes(i + 1) ? 3 : 4));

let orgId = "";
let courseId = "";

async function cleanup() {
  // By the mark, never by exact name.
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Who = "ann" | "bea" | "dan" | "gil" | "eve" | "hal";
interface Case {
  eventId: string;
  stageId: string;
  id: Record<Who, string>;
}

/** One tournament per case, so no case reads another's rows. */
async function makeCase(label: string, opts: { net: boolean; gilStatus: "confirmed" | "waitlisted" }): Promise<Case> {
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
      closedAt: new Date(),
    },
  });

  const id = {} as Record<Who, string>;
  const roster: Array<[Who, number, string]> = [
    ["ann", 0, "confirmed"],
    ["bea", 0, "confirmed"],
    ["dan", 0, "confirmed"],
    ["eve", 0, "confirmed"],
    ["gil", 9.4, "confirmed"],
    ["hal", 0, "waitlisted"],
  ];
  for (const [i, [who, handicap, status]] of roster.entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${who}`, email: `${tag}.${label}.${who}@example.invalid`, handicap, seed: i + 1, status },
    });
    id[who] = p.id;
  }
  const cards: Array<[Who, number[]]> = [
    ["ann", card([12])],
    ["bea", card()],
    ["dan", card()],
    ["gil", card([1])],
  ];
  for (const [who, strokes] of cards) {
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: id[who], strokes: JSON.stringify(strokes), status: "entered" },
    });
  }
  // Ann, Bea, Dan and Gil paid in while all four were in the field.
  await prisma.skinsPot.create({
    data: {
      eventId: event.id,
      stageId: stage.id,
      net: opts.net,
      scope: "full",
      groupKey: "",
      buyInCents: BUY_IN,
      entrants: { create: (["ann", "bea", "dan", "gil"] as Who[]).map((w) => ({ playerId: id[w], confirmed: true })) },
    },
  });
  // Then the manual count trimmed the field below Gil — as `applyManualCount` leaves him: the
  // row moved to "waitlisted", the skins entry untouched.
  if (opts.gilStatus === "waitlisted") {
    await prisma.player.update({ where: { id: id.gil }, data: { status: "waitlisted", promotedAt: null } });
  }
  return { eventId: event.id, stageId: stage.id, id };
}

const potOf = (c: Case, net: boolean) => skinsPotFor(c.eventId, c.stageId, net, "full", "");
const shareOf = (view: Awaited<ReturnType<typeof potOf>>, playerId: string) =>
  view?.result?.shares.find((s) => s.playerId === playerId);
const holesOf = (holes: Array<{ hole: number; playerId: string | null; value: number }>) =>
  holes.map((h) => `${h.hole}:${h.playerId ?? "carried"}:${h.value}`);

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

describe("a paid skins entrant moved to the waitlist: the pot and the board name the same winners", () => {
  it("CONTROL, Gil still confirmed: his birdie on the 1st wins a skin on both — $48 at $4 a skin", async () => {
    const c = await makeCase("control", { net: false, gilStatus: "confirmed" });
    const [pot, board] = await Promise.all([potOf(c, false), skinsBoard(c.eventId, c.stageId, 18, false, SI)]);
    expect(pot?.result?.potCents).toBe(4800);
    expect(pot?.result?.provisional).toBe(false);
    expect(shareOf(pot, c.id.gil)).toMatchObject({ skins: 1, netCents: -800 });
    expect(shareOf(pot, c.id.ann)).toMatchObject({ skins: 11, netCents: 3200 });
    expect(shareOf(pot, c.id.bea)?.netCents).toBe(-1200);
    expect(shareOf(pot, c.id.dan)?.netCents).toBe(-1200);
    expect(pot?.result?.unclaimedSkins).toBe(6);
    expect(pot?.leftIds, "a confirmed entrant was marked out of the field").toEqual([]);
    expect(holesOf(board.outcome.holes)).toEqual(holesOf(pot?.holes ?? []));
    expect(board.outcome.holes.find((h) => h.hole === 1)?.playerId).toBe(c.id.gil);
    expect(board.outcome.holes.find((h) => h.hole === 12)).toMatchObject({ playerId: c.id.ann, value: 11 });
  });

  it("Gil waitlisted: his card wins nothing, his $12 stays, Ann takes all 12 claimed skins (+$36.00)", async () => {
    const c = await makeCase("gross", { net: false, gilStatus: "waitlisted" });
    const [pot, board] = await Promise.all([potOf(c, false), skinsBoard(c.eventId, c.stageId, 18, false, SI)]);
    expect(pot?.result?.potCents, "the waitlisted payer's stake left the pot").toBe(4800);
    expect(pot?.result?.playerCount).toBe(4);
    expect(pot?.result?.provisional).toBe(false);
    expect(shareOf(pot, c.id.gil)?.skins, "a card from outside the field won a skin in the money").toBe(0);
    expect(shareOf(pot, c.id.gil)?.netCents, "moving to the waitlist refunded the stake").toBe(-1200);
    expect(shareOf(pot, c.id.ann)).toMatchObject({ skins: 12, netCents: 3600 });
    expect(shareOf(pot, c.id.bea)?.netCents).toBe(-1200);
    expect(shareOf(pot, c.id.dan)?.netCents).toBe(-1200);
    expect(pot?.result?.claimedSkins).toBe(12);
    expect(pot?.result?.unclaimedSkins).toBe(6);
    expect(pot?.holes.find((h) => h.hole === 1)?.playerId, "hole 1 went to the waitlisted card").toBeNull();
    // The screen says who and why.
    expect(pot?.leftIds).toEqual([c.id.gil]);
    expect(pot?.leftWords).toEqual({ [c.id.gil]: "(waitlisted)" });
    // And the board names the winner the money pays.
    expect(holesOf(board.outcome.holes), "the board and the pot name different skin winners").toEqual(holesOf(pot?.holes ?? []));
    expect(board.outcome.holes.find((h) => h.hole === 12)).toMatchObject({ playerId: c.id.ann, value: 12 });
  });

  it("NET, Gil waitlisted: his nine strokes bring back no card — Ann 12 skins, the board agrees hole for hole", async () => {
    const c = await makeCase("net", { net: true, gilStatus: "waitlisted" });
    const [pot, board] = await Promise.all([potOf(c, true), skinsBoard(c.eventId, c.stageId, 18, true, SI)]);
    expect(shareOf(pot, c.id.gil)?.skins, "a waitlisted card won net skins").toBe(0);
    expect(shareOf(pot, c.id.ann)).toMatchObject({ skins: 12, netCents: 3600 });
    expect(holesOf(board.outcome.holes)).toEqual(holesOf(pot?.holes ?? []));
    expect(board.outcome.standings.find((s) => s.playerId === c.id.gil)?.skins ?? 0).toBe(0);
  });
});

describe("the waitlisted payer's stake, at the endpoints", () => {
  const confirmedIn = async (c: Case) =>
    (
      await prisma.skinsEntry.findMany({
        where: { confirmed: true, pot: { stageId: c.stageId, net: false, scope: "full", groupKey: "" } },
        select: { playerId: true },
      })
    )
      .map((e) => e.playerId)
      .sort();
  const ids = (c: Case, ...who: Who[]) => who.map((w) => c.id[w]).sort();

  it("Save who paid in keeps it (5 x $12 = $60), never adds a waitlisted player new, and unticking it is the refund", async () => {
    const c = await makeCase("save", { net: false, gilStatus: "waitlisted" });
    session = { eventId: c.eventId, email: `${tag}-staff@example.invalid`, viewRole: "admin", name: `${TAG} staff` };
    // What the picker posts: Gil listed ticked "(waitlisted)", Eve ticked in late; Hal (waitlisted, never
    // paid) is in the list too and must NOT be added.
    expect(await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "dan", "eve", "gil", "hal"), "")).toEqual({ ok: true });
    expect(await confirmedIn(c), "Save who paid in deleted the waitlisted payer's stake, or added a waitlisted player").toEqual(
      ids(c, "ann", "bea", "dan", "eve", "gil"),
    );
    expect((await potOf(c, false))?.result?.potCents).toBe(6000);

    expect(await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "dan", "eve"), "")).toEqual({ ok: true });
    expect(await confirmedIn(c)).toEqual(ids(c, "ann", "bea", "dan", "eve"));
    expect((await potOf(c, false))?.result?.potCents).toBe(4800);

    // Handed back, ticking him again does not put a player outside the field into a pot.
    await setSkinsEntrants(c.stageId, false, "full", ids(c, "ann", "bea", "dan", "eve", "gil"), "");
    expect(await confirmedIn(c), "a waitlisted player was added to a pot").toEqual(ids(c, "ann", "bea", "dan", "eve"));
  });

  it("an unpaid ask from a waitlisted player is refused in the rule's words; one from the field is taken (the control)", async () => {
    const c = await makeCase("ask", { net: false, gilStatus: "waitlisted" });
    session = { eventId: c.eventId, email: `${tag}-staff@example.invalid`, viewRole: "admin", name: `${TAG} staff` };
    const potId = (await prisma.skinsPot.findFirstOrThrow({ where: { stageId: c.stageId, groupKey: "" }, select: { id: true } })).id;
    await prisma.skinsEntry.createMany({ data: [{ potId, playerId: c.id.hal, confirmed: false }, { potId, playerId: c.id.eve, confirmed: false }] });
    const askOf = async (who: Who) => (await prisma.skinsEntry.findFirst({ where: { potId, playerId: c.id[who] }, select: { confirmed: true } }))?.confirmed;

    expect(await confirmSkinsEntry(c.stageId, false, "full", "", c.id.hal, true)).toEqual({ ok: false, error: LEAVERS_ASK_REFUSED });
    expect(await askOf("hal"), "a waitlisted player's ask was taken as money").toBe(false);
    expect(await confirmSkinsEntry(c.stageId, false, "full", "", c.id.eve, true)).toEqual({ ok: true });
    expect(await askOf("eve")).toBe(true);
  });
});
