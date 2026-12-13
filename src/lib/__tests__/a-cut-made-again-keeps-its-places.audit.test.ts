import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A CUT MADE AGAIN GIVES NOBODY'S PLACE AWAY, AND ONE THAT NO LONGER FITS THE SCORES SAYS SO (hunt H3, F3 and F7, 12 Dec 2026).
 *
 * By hand. Round 1, gross, off scratch: p1 70, p2 71, p3 72, p4 73, p5 74; cut to three and ties, so p1, p2 and p3.
 *  F3: p1 withdraws and Round 1 is unmarked and marked finished with no score changed. The same scores give the same
 *      field: p1, p2, p3. (Replacing a qualifier is for the Terms of the Competition, Committee Procedures 5A.) The place
 *      went to p4, and p1 put back in led Round 1 and read "missed the cut".
 *  F7: p5's card is corrected to 70 (Rule 20.2d). Through now: p1, p5, p2. p3 is out. Nothing said so.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cut-made-again-keeps-its-places.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-cut-again";
const session = { email: "", name: "", eventId: "", role: "admin", viewRole: "admin" };
const asStaff = () => Object.assign(session, { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, role: "admin", viewRole: "admin" });
asStaff();
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setRoundClosed } = await import("@/app/actions/tournament");
const { strokeCutField, strokeCutOutcomeOf, cutIfTheyStarted } = await import("@/lib/services/stroke-cut");
const { cutNowOf } = await import("@/lib/services/cut-now");
const { loadEventState } = await import("@/lib/services/tournament");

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

const strokesFor = (total: number) => JSON.stringify([...new Array(17).fill(4), total - 68]);
const FIRST_HOLE = JSON.stringify([4, ...new Array(17).fill(null)]);

/** Two medals and the cut between them; `totals` null for a player with no card. */
async function medals(totals: (number | null)[], cut: Record<string, unknown> = { cutMode: "count", cutCount: 3 }) {
  const { id: eventId } = await prisma.event.create({
    data: {
      name: `${TAG} ${randomBytes(3).toString("hex")}`, organizationId: orgId, status: "live", launchedAt: new Date(), format: "stroke", scoreApproval: "players",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  const medal = { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
  const r1 = (await prisma.stage.create({ data: { ...medal, position: 0 }, select: { id: true } })).id;
  const r2 = (await prisma.stage.create({ data: { ...medal, position: 1, cutEnabled: true, cutScope: "overall", ...cut }, select: { id: true } })).id;
  const p: string[] = [];
  for (const [i, total] of totals.entries()) {
    const { id } = await prisma.player.create({
      data: { eventId, name: `${TAG} p${i + 1}`, email: `${TAG}.p${i + 1}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0 },
      select: { id: true },
    });
    p.push(id);
    if (total !== null) await prisma.scorecard.create({ data: { eventId, stageId: r1, playerId: id, strokes: strokesFor(total), status: "certified" } });
  }
  return { eventId, r1, r2, p };
}
type T = Awaited<ReturnType<typeof medals>>;
const numbers = (t: T, ids: Iterable<string>) => [...ids].map((id) => t.p.indexOf(id) + 1).sort((a, b) => a - b);
const field = async (t: T) => {
  const ids = await strokeCutField(t.eventId, t.r2);
  return ids && numbers(t, ids);
};
const missed = async (t: T) => numbers(t, (await loadEventState(t.eventId))!.strokeStandings.filter((s) => s.missedCut).map((s) => s.player.id));
const status = (t: T, n: number, to: string) => prisma.player.update({ where: { id: t.p[n - 1] }, data: { status: to } });
const correct = (t: T, n: number, total: number) =>
  prisma.scorecard.updateMany({ where: { stageId: t.r1, playerId: t.p[n - 1] }, data: { strokes: strokesFor(total) } });
const untickAndTick = async (t: T) => {
  expect(await setRoundClosed(t.r1, false)).toEqual({ ok: true });
  expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
};
const FIVE = [70, 71, 72, 73, 74];

describe("F3: the same scores give the same field, whoever has left since", () => {
  it.each(["withdrawn", "disqualified"])("a qualifier who has %s keeps the place, and it is there if they are put back in", async (left) => {
    const t = await medals(FIVE);
    expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
    expect(await field(t)).toEqual([1, 2, 3]);

    await status(t, 1, left);
    await untickAndTick(t);
    expect(await field(t), "nobody new").toEqual([1, 2, 3]);
    expect(await missed(t)).toEqual([4, 5]);

    await status(t, 1, "confirmed");
    expect(await missed(t)).toEqual([4, 5]);
    expect(await field(t)).toEqual([1, 2, 3]);
  });

  it("a score that really changed still moves the line, the withdrawn player counted where the score puts them", async () => {
    const t = await medals(FIVE);
    await setRoundClosed(t.r1, true);
    await status(t, 1, "withdrawn");
    await setRoundClosed(t.r1, false);
    await correct(t, 4, 70);
    expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
    // 70, 70, 71: p1, p4 and p2. p3's 72 is fourth.
    expect(await field(t)).toEqual([1, 2, 4]);
  });

  it("CONTROL: a player who withdrew BEFORE the cut never made it, so the place is the next player's", async () => {
    const t = await medals(FIVE);
    await status(t, 1, "withdrawn");
    expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
    expect(await field(t)).toEqual([2, 3, 4]);
  });
});

describe("F7: a card corrected after the cut", () => {
  it("is said by name, and one press makes the cut on the scores as they stand", async () => {
    const t = await medals(FIVE);
    expect(await cutNowOf(t.eventId), "no cut made yet").toBeNull();
    await setRoundClosed(t.r1, true);
    expect(await cutNowOf(t.eventId), "made on these scores").toBeNull();

    await correct(t, 5, 70);
    expect(await cutNowOf(t.eventId)).toMatchObject({
      says: `${TAG} p5 goes through and has no Round 2 card, and ${TAG} p3 does not.`,
      tied: false, kind: "card", feederId: t.r1, feederName: "Round 1", nextId: t.r2, nextName: "Round 2",
    });
    // The card's button: Round 1 marked finished again.
    expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
    expect(await field(t)).toEqual([1, 2, 5]);
    expect(await cutNowOf(t.eventId)).toBeNull();
  });

  it("a player who has played in Round 2 keeps the card, is named, and is not asked about for ever", async () => {
    const t = await medals(FIVE);
    await setRoundClosed(t.r1, true);
    await prisma.scorecard.updateMany({ where: { stageId: t.r2, playerId: t.p[2] }, data: { strokes: FIRST_HOLE } });
    await correct(t, 5, 70);
    expect((await cutNowOf(t.eventId))?.says).toBe(
      `${TAG} p5 goes through and has no Round 2 card. ${TAG} p3 is outside it too, but has already played in Round 2, so that card stays.`,
    );
    await setRoundClosed(t.r1, true);
    expect(await field(t)).toEqual([1, 2, 3, 5]);
    expect(await cutNowOf(t.eventId)).toBeNull();
  });

  it("CONTROL: a correction that moves nobody across the line, a withdrawal, and a Round 2 already finished say nothing", async () => {
    const t = await medals(FIVE);
    await setRoundClosed(t.r1, true);
    await correct(t, 4, 80);
    expect(await cutNowOf(t.eventId)).toBeNull();
    await status(t, 1, "withdrawn");
    expect(await cutNowOf(t.eventId)).toBeNull();
    await correct(t, 5, 69);
    expect(await cutNowOf(t.eventId), "control: it is asked").not.toBeNull();
    await prisma.stage.update({ where: { id: t.r2 }, data: { closedAt: new Date() } });
    expect(await cutNowOf(t.eventId)).toBeNull();
  });
});

describe("N-NRMARK: who a percentage cut counts as having started", () => {
  const EIGHT_OF_TEN = [70, 71, 72, 73, 74, 75, 76, 77, null, null];
  /** By hand, top 50%: 8 started, 4 through; 10 started, 5 through; 9 started, half is 4.5, so 5. */
  it("says who is not counted and both figures, and a hole entered puts a player in the count", async () => {
    const t = await medals(EIGHT_OF_TEN, { cutMode: "percent", cutPercent: 50 });
    const noCard = [t.p[8], t.p[9]];
    const made = (await strokeCutOutcomeOf(t.eventId, t.r1))!;
    expect(made.outcome.through.size).toBe(4);
    expect(cutIfTheyStarted(made, noCard)).toEqual({ names: [`${TAG} p9`, `${TAG} p10`], starters: 8, ifStarted: { starters: 10, through: 5 } });

    await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.r1, playerId: t.p[8], strokes: FIRST_HOLE, status: "certified" } });
    const after = (await strokeCutOutcomeOf(t.eventId, t.r1))!;
    expect(after.outcome.through.size, "half of nine, rounded up").toBe(5);
    expect(cutIfTheyStarted(after, [t.p[9]])).toEqual({ names: [`${TAG} p10`], starters: 9, ifStarted: { starters: 10, through: 5 } });
    // The press closes the round: the no-return is counted, and is not one of those through (Rule 3.3c).
    expect(await setRoundClosed(t.r1, true, true)).toEqual({ ok: true });
    expect(await field(t)).toEqual([1, 2, 3, 4, 5]);
  });

  it("CONTROL: a cut to a number of players does not ask", async () => {
    const t = await medals(EIGHT_OF_TEN);
    expect(cutIfTheyStarted((await strokeCutOutcomeOf(t.eventId, t.r1))!, [t.p[8], t.p[9]])).toBeNull();
  });
});
