import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { completeAnyway } from "./complete-anyway";

/**
 * A CLEAR PRESSED WHILE THE ROUND BEFORE IS RE-OPENED KEEPS THE CUT'S PLAYERS (the second read of T1-2, 11 Dec 2026).
 *
 * The committee unmarks Round 1 to correct a card, and before marking it finished again somebody clears Round 2. The
 * clear asked "is the round before closed today" and took every card, blank ones included. Marking Round 1 finished
 * heals that, for the cut is made again; completing the tournament did not: it closed both rounds over the old cut, the
 * one player typed back in was the whole field, the others read "Missed the cut", and a pot paid on one card of four.
 * Two halves, each held here: the clear gives every holder a blank card back, and Complete waits for the cut.
 *
 * Six invented players, all off scratch. Round 1: 70 71 72 73 73 75. The cut is the top four AND TIES, so five go
 * through and the sixth is out. Cards are typed as rows: which hole a card scored is not the question here.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/clearing-with-the-round-before-reopened-keeps-the-cut.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-clear-reopened";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { setEventStatus, setRoundClosed } = await import("@/app/actions/tournament");
const { strokeCutField } = await import("@/lib/services/stroke-cut");
const { loadEventState } = await import("@/lib/services/tournament");
const { sidePotStates } = await import("@/lib/services/expenses");
const { correctionColumns } = await import("./correction-fixture");

const TOTALS = [70, 71, 72, 73, 73, 75];
const BLANK = JSON.stringify(new Array(18).fill(null));
const FOURS = new Array(18).fill(4);
const BIRDIE = JSON.stringify([3, ...FOURS.slice(1)]);
/** A round of `total`: seventeen fours and the rest on the last. */
const roundOf = (total: number) => JSON.stringify([...FOURS.slice(1), total - 68]);
const REFUSED =
  "Round 1 was re-opened after its cut was made, so who made the cut isn’t settled. Tick “This round is finished” on Round 1 on Rounds & formats to make the cut again, then finish.";
let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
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

/** A live championship of two medals, Round 1 in and signed, a $5 birdie pot on Round 2 for the first four. */
async function championship() {
  const name = `${TAG} ${randomBytes(3).toString("hex")}`;
  const { id: eventId } = await prisma.event.create({
    data: {
      name, organizationId: orgId, status: "live", launchedAt: new Date(), format: "stroke", scoreApproval: "players",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(FOURS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...correctionColumns(name, "rounds"),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  const medal = { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
  const r1 = (await prisma.stage.create({ data: { ...medal, position: 0 }, select: { id: true } })).id;
  const r2 = (await prisma.stage.create({ data: { ...medal, position: 1, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 4 }, select: { id: true } })).id;
  const p: string[] = [];
  for (const [i, total] of TOTALS.entries()) {
    const { id } = await prisma.player.create({
      data: { eventId, name: `${TAG} p${i + 1}`, email: `${TAG}.p${i + 1}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0 },
      select: { id: true },
    });
    p.push(id);
    await prisma.scorecard.create({ data: { eventId, stageId: r1, playerId: id, strokes: roundOf(total), status: "certified" } });
  }
  const pot = await prisma.sideGame.create({ data: { eventId, stageId: r2, kind: "birdies", buyInCents: 500, entryMode: "opt-in", createdBy: "zz" } });
  await prisma.sideGameEntry.createMany({ data: p.slice(0, 4).map((playerId) => ({ sideGameId: pot.id, playerId, confirmed: true })) });
  return { eventId, r1, r2, p };
}
type T = Awaited<ReturnType<typeof championship>>;

const numbers = (t: T, ids: Iterable<string>) => [...ids].map((id) => t.p.indexOf(id) + 1).sort();
const cardsOf = async (t: T) => {
  const cards = await prisma.scorecard.findMany({ where: { stageId: t.r2 }, select: { playerId: true, strokes: true } });
  return { holders: numbers(t, cards.map((c) => c.playerId)), blank: numbers(t, cards.filter((c) => c.strokes === BLANK).map((c) => c.playerId)) };
};
const field = async (t: T) => {
  const ids = await strokeCutField(t.eventId, t.r2);
  return ids && numbers(t, ids);
};
const missed = async (t: T) => numbers(t, (await loadEventState(t.eventId))!.strokeStandings.filter((s) => s.missedCut).map((s) => s.player.id));
/** A card for `n` in a round, typed over whatever they hold. */
const type = async (t: T, stageId: string, n: number, strokes: string) => {
  const playerId = t.p[n - 1];
  const { count } = await prisma.scorecard.updateMany({ where: { stageId, playerId }, data: { strokes, status: "certified" } });
  if (count === 0) await prisma.scorecard.create({ data: { eventId: t.eventId, stageId, playerId, strokes, status: "certified" } });
};
const stands = async (t: T) => {
  const rounds = await prisma.stage.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" }, select: { closedAt: true } });
  const { status } = await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { status: true } });
  return { status, closed: rounds.map((r) => r.closedAt !== null) };
};

/** The cut made, the first two out on Round 2, then Round 1 unmarked to correct a card. */
async function cutThenReopened() {
  const t = await championship();
  expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
  expect(await field(t), "top four and ties").toEqual([1, 2, 3, 4, 5]);
  await type(t, t.r2, 1, BIRDIE);
  await type(t, t.r2, 2, JSON.stringify(FOURS));
  expect(await setRoundClosed(t.r1, false)).toEqual({ ok: true });
  return t;
}

describe("Round 1 unmarked after its cut, then Round 2 cleared", () => {
  it("the five who came through hold a blank card, and the cut made again follows the corrected card: one in, one out", async () => {
    const t = await cutThenReopened();
    // While Round 1 is open the committee may put the sixth in. He cannot start a card himself (`toldCutField`).
    await type(t, t.r2, 6, JSON.stringify([5, ...new Array(17).fill(null)]));

    expect(await clearRoundScores(t.r2)).toMatchObject({ ok: true, cleared: 3 });
    expect(await cardsOf(t), "nobody who held a card lost it").toEqual({ holders: [1, 2, 3, 4, 5, 6], blank: [1, 2, 3, 4, 5, 6] });

    // The fifth's 73 was a 76, the sixth's 75 a 73. Top four and ties: 70 71 72 73 73.
    await type(t, t.r1, 5, roundOf(76));
    await type(t, t.r1, 6, roundOf(73));
    expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2, 3, 4, 6], blank: [1, 2, 3, 4, 6] });
    expect(await missed(t)).toEqual([5]);
  });

  it("a blank card given back to somebody the cut left out goes when Round 1 is marked finished again", async () => {
    const t = await cutThenReopened();
    await type(t, t.r2, 6, JSON.stringify([5, ...new Array(17).fill(null)]));
    await clearRoundScores(t.r2);
    expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2, 3, 4, 5], blank: [1, 2, 3, 4, 5] });
    expect(await missed(t)).toEqual([6]);
  });

  it("one ticked player is given a blank card back, and the others' scores stand", async () => {
    const t = await cutThenReopened();
    expect(await clearRoundScores(t.r2, [t.p[0]])).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2, 3, 4, 5], blank: [1, 3, 4, 5] });
  });

  it("one card typed back in, then Complete: refused in words, and nothing moves until the cut is made again", async () => {
    const t = await cutThenReopened();
    await clearRoundScores(t.r2);
    await type(t, t.r2, 1, BIRDIE);
    expect(await completeAnyway((yes) => setEventStatus(t.eventId, "completed", true, yes))).toEqual({ ok: false, error: REFUSED, wayOut: { says: "Open Rounds & formats", href: "/stages" } });
    expect(await stands(t)).toEqual({ status: "live", closed: [false, false] });

    // The way out it names: the five are in the round, and it completes with only the sixth cut.
    expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
    expect(await field(t)).toEqual([1, 2, 3, 4, 5]);
    expect(await completeAnyway((yes) => setEventStatus(t.eventId, "completed", true, yes))).toEqual({ ok: true });
    expect(await stands(t)).toEqual({ status: "completed", closed: [true, true] });
    expect(await missed(t)).toEqual([6]);
  });

  it("MONEY: the pot pays nobody on one card, through Complete and the cut made again, until every card is in", async () => {
    const t = await cutThenReopened();
    const paid = async () => (await sidePotStates(t.eventId, t.r2)).results.size;
    await clearRoundScores(t.r2);
    await type(t, t.r2, 1, BIRDIE);
    expect(await paid()).toBe(0);
    await completeAnyway((yes) => setEventStatus(t.eventId, "completed", true, yes));
    expect(await paid(), "Complete paid the pot on one card of four").toBe(0);
    await setRoundClosed(t.r1, true);
    expect(await paid(), "still one card of four").toBe(0);
    // CONTROL: the rest come in, and the pot is settled.
    for (const n of [2, 3, 4, 5]) await type(t, t.r2, n, JSON.stringify(FOURS));
    expect(await paid()).toBe(1);
  });
});

describe("CONTROL: a cut that was never made does not hold Complete", () => {
  it("completing makes no cut (Ajay, 5 Oct 2026): the rounds close and nobody reads as having missed one", async () => {
    const t = await championship();
    for (const n of [1, 2, 3, 4, 5, 6]) await type(t, t.r2, n, JSON.stringify(FOURS));
    expect(await completeAnyway((yes) => setEventStatus(t.eventId, "completed", true, yes))).toEqual({ ok: true });
    expect(await stands(t)).toEqual({ status: "completed", closed: [true, true] });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.r2 }, select: { cutMadeAt: true } })).cutMadeAt).toBeNull();
    expect(await missed(t)).toEqual([]);
  });
});
