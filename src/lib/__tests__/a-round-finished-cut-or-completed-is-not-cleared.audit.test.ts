import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A ROUND FINISHED, CUT OR COMPLETED AT THE MOMENT OF A CLEAR IS NOT CLEARED (T1, 11 Dec 2026), on two real connections.
 *
 * `clearRoundScores` deletes results. It asked "completed? finished? cut made?" BEFORE it waited for the event's lock, and
 * marking a round finished took no lock at all, so a colleague's press could land in between: the round was cleared after
 * it was final, or closed and cut on cards that had just gone. Each press now takes the event's lock first and asks its
 * checks under it, so whoever comes second is judged on what the first left.
 *
 * `racer` holds the Event row in an outer transaction. The press is started and SEEN to wait for that row (a press that
 * takes no lock fails here), the colleague's change is made, the row is released, and the answer and every row are read.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-finished-cut-or-completed-is-not-cleared.audit.test.ts
 */

const prisma = new PrismaClient();
const racer = new PrismaClient();
const TAG = "zz-round-state-lock";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { generateNextRound, removeStage, setRoundClosed, setStageCut } = await import("@/app/actions/tournament");
const { generateCutRound } = await import("@/lib/services/regroup");
const { EVENT_BUSY_REFUSAL, lockEventFirst } = await import("@/lib/services/round-cards");
const { cutMadeRefusal, finishedRefusal } = await import("@/lib/domain/clear-scores");
const { redrawRefusal } = await import("@/lib/domain/tournament-status");
const { correctionColumns } = await import("./correction-fixture");

type Tx = Prisma.TransactionClient;
/** Gross totals, best first. Cut to two: the first two go through, with nobody level. */
const TOTALS = [70, 72, 75, 80];
const cardOf = (total: number) => JSON.stringify([...new Array(17).fill(4), total - 68]);

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let orgId = "";
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
    await racer.$disconnect();
  }
});

/**
 * A live medal of two rounds, its rounds part open for a correction (what lets a clear through), everybody's Round 1 card
 * in and signed. The players' own signatures settle a card here, so no card is `approved` and a clear is open.
 */
async function build(opts: { cut?: boolean; r1Closed?: boolean } = {}) {
  const name = `${TAG} medal ${randomBytes(3).toString("hex")}`;
  const { id: eventId } = await prisma.event.create({
    data: {
      name, organizationId: orgId, status: "live", launchedAt: new Date(), format: "stroke", scoreApproval: "players",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...correctionColumns(name, "rounds"),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  const base = { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
  const r1 = (await prisma.stage.create({ data: { ...base, position: 0, closedAt: opts.r1Closed ? new Date() : null }, select: { id: true } })).id;
  const r2 = (
    await prisma.stage.create({
      data: { ...base, position: 1, cutEnabled: !!opts.cut, cutScope: "overall", cutMode: "count", cutCount: 2 },
      select: { id: true },
    })
  ).id;
  const players: string[] = [];
  for (const [i, total] of TOTALS.entries()) {
    const { id } = await prisma.player.create({
      data: { eventId, name: `${TAG} p${i + 1}`, email: `${TAG}.p${i + 1}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0 },
      select: { id: true },
    });
    players.push(id);
    await prisma.scorecard.create({ data: { eventId, stageId: r1, playerId: id, strokes: cardOf(total), status: "certified" } });
  }
  return { eventId, r1, r2, players };
}

/** Every card and every round of the event, as stored. */
const rows = async (eventId: string) =>
  JSON.stringify([
    await prisma.scorecard.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
    await prisma.stage.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
  ]);
const round = (id: string) => prisma.stage.findUniqueOrThrow({ where: { id }, select: { closedAt: true, cutMadeAt: true } });
const holders = async (stageId: string, players: string[]) =>
  (await prisma.scorecard.findMany({ where: { stageId }, select: { playerId: true } })).map((c) => players.indexOf(c.playerId) + 1).sort();

/** Polls until `n` backends wait for `pid`, or for one that waits for it (a queue); says so in words if they never do. */
async function waiting(pid: number, n: number): Promise<void> {
  const until = Date.now() + 2500;
  while (Date.now() < until) {
    const [{ count }] = await prisma.$queryRaw<{ count: number }[]>`
      WITH first AS (SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid)))
      SELECT count(DISTINCT a.pid)::int AS count FROM pg_stat_activity a
      WHERE a.pid IN (SELECT pid FROM first) OR EXISTS (SELECT 1 FROM first f WHERE f.pid = ANY(pg_blocking_pids(a.pid)))`;
    if (count >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`press ${n} never waited for the event's lock`);
}

/** The colleague holds the Event row; `presses` are started one by one, each seen to wait; `change` is made; then released. */
async function behind<T extends readonly unknown[]>(
  eventId: string,
  change: (tx: Tx) => Promise<unknown>,
  ...presses: { [K in keyof T]: () => Promise<T[K]> }
): Promise<T> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let held!: (pid: number) => void;
  const heldPid = new Promise<number>((r) => (held = r));
  const colleague = racer.$transaction(
    async (tx) => {
      await lockEventFirst(tx, eventId);
      held((await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`)[0].pid);
      await gate;
      await change(tx);
    },
    { timeout: 20_000, maxWait: 5_000 },
  );
  const started: Promise<unknown>[] = [];
  try {
    const pid = await heldPid;
    for (const press of presses) {
      started.push(press());
      await waiting(pid, started.length);
    }
  } finally {
    release();
    await Promise.allSettled([colleague, ...started]);
  }
  await colleague;
  return (await Promise.all(started)) as unknown as T;
}
const nothing = async () => {};

describe("a clear that waited for the event's lock is judged on what stands when it gets it", () => {
  it("CONTROL: with nothing changed meanwhile, the clear that waited goes through", async () => {
    const t = await build();
    const [cleared] = await behind(t.eventId, nothing, () => clearRoundScores(t.r1));
    expect(cleared).toMatchObject({ ok: true, cleared: 4 });
    expect(await prisma.scorecard.count({ where: { eventId: t.eventId } })).toBe(0);
  });

  it("the tournament completed meanwhile: refused with the way out, and no row is gone", async () => {
    const t = await build();
    const before = await rows(t.eventId);
    const [cleared] = await behind(
      t.eventId,
      (tx) => tx.event.update({ where: { id: t.eventId }, data: { status: "completed", completedAt: new Date() } }),
      () => clearRoundScores(t.r1),
    );
    expect(cleared).toMatchObject({
      ok: false,
      cleared: 0,
      error: "Locked because the tournament is completed. Reopen it on the dashboard to clear scores.",
      lock: { scope: "rounds", by: "completed" },
    });
    expect(await rows(t.eventId)).toBe(before);
    expect(await prisma.auditLog.count({ where: { eventId: t.eventId, action: "clear-round-scores" } })).toBe(0);
  });

  it("a card being approved as the clear gets the lock is waited for, and the clear is refused", async () => {
    const t = await build();
    const card = await prisma.scorecard.findFirstOrThrow({ where: { stageId: t.r1, playerId: t.players[0] }, select: { id: true } });
    let cleared: Promise<unknown> = Promise.resolve();
    await racer.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`;
      await tx.scorecard.update({ where: { id: card.id }, data: { status: "approved", approvedBy: "zz" } });
      cleared = clearRoundScores(t.r1);
      await waiting(pid, 1);
    }, { timeout: 20_000 });
    expect(await cleared).toMatchObject({ ok: false, cleared: 0 });
    expect(await holders(t.r1, t.players)).toEqual([1, 2, 3, 4]);
  });

  it("close versus clear: the round is marked finished first, and the clear behind it is refused", async () => {
    const t = await build();
    const [closed, cleared] = await behind<[unknown, unknown]>(
      t.eventId,
      nothing,
      () => setRoundClosed(t.r1, true),
      () => clearRoundScores(t.r1),
    );
    expect(closed).toEqual({ ok: true });
    expect(cleared).toEqual({ ok: false, cleared: 0, error: finishedRefusal("Round 1") });
    expect((await round(t.r1)).closedAt).not.toBeNull();
    expect(await holders(t.r1, t.players)).toEqual([1, 2, 3, 4]);
  });

  it("cut versus clear: the cut is made with the close, and the clear behind it is refused by the cut", async () => {
    const t = await build({ cut: true });
    const [closed, cleared] = await behind<[unknown, unknown]>(
      t.eventId,
      nothing,
      () => setRoundClosed(t.r1, true),
      () => clearRoundScores(t.r1),
    );
    expect(closed).toEqual({ ok: true });
    expect(cleared).toEqual({ ok: false, cleared: 0, error: cutMadeRefusal("Round 1") });
    expect(await holders(t.r1, t.players)).toEqual([1, 2, 3, 4]);
    // 70 and 72 go through a cut to two; the record is written once, after the close's own line.
    expect(await holders(t.r2, t.players)).toEqual([1, 2]);
    const lines = await prisma.auditLog.findMany({ where: { eventId: t.eventId }, orderBy: { createdAt: "asc" }, select: { action: true } });
    expect(lines.map((l) => l.action)).toEqual(["round-closed", "cut-applied"]);
  });
});

describe("marking a round finished, and its cut, are judged on what stands under the lock", () => {
  it("clear versus close: the cards went first, so the round is asked about and neither closed nor cut", async () => {
    const t = await build({ cut: true });
    const [cleared, closed] = await behind<[unknown, unknown]>(
      t.eventId,
      nothing,
      () => clearRoundScores(t.r1),
      () => setRoundClosed(t.r1, true),
    );
    expect(cleared).toMatchObject({ ok: true, cleared: 4 });
    expect(closed).toMatchObject({ ok: false, needsUnsignedConfirm: true });
    expect((await round(t.r1)).closedAt).toBeNull();
    expect((await round(t.r2)).cutMadeAt).toBeNull();
    expect(await holders(t.r2, t.players)).toEqual([]);
  });

  it("the tournament completed meanwhile: a round is not re-opened", async () => {
    const t = await build({ r1Closed: true });
    const before = await rows(t.eventId);
    const [opened] = await behind(
      t.eventId,
      (tx) => tx.event.update({ where: { id: t.eventId }, data: { status: "completed", completedAt: new Date() } }),
      () => setRoundClosed(t.r1, false),
    );
    expect(opened).toEqual({
      ok: false,
      error: "Locked because the tournament is completed. Reopen it on the dashboard to change a round's finished mark.",
    });
    expect(await rows(t.eventId)).toBe(before);
  });

  it("a cut set after a finished round is not made when that round is re-opened meanwhile; CONTROL: it is made when it stands", async () => {
    for (const reopened of [true, false]) {
      const t = await build({ r1Closed: true });
      const [set] = await behind(
        t.eventId,
        (tx) => (reopened ? tx.stage.update({ where: { id: t.r1 }, data: { closedAt: null } }) : nothing()),
        () => setStageCut(t.r2, true, "count", 2, 50),
      );
      expect(set).toEqual({ ok: true });
      expect((await round(t.r2)).cutMadeAt === null, `re-opened meanwhile: ${reopened}`).toBe(reopened);
      expect(await holders(t.r2, t.players)).toEqual(reopened ? [] : [1, 2]);
    }
  });

  it("the cut drawn into a medal (`generateCutRound`) waits for the lock holding no card: the clear that has it can take them", async () => {
    const t = await build();
    // A card already in Round 2, which the draw deletes first. Adding a card waits for the Event row by its foreign key
    // anyway; what the lock decides is that nothing is held while it waits, so the two cannot meet in a deadlock.
    await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.r2, playerId: t.players[0], strokes: "[]" } });
    const [drawn] = await behind(
      t.eventId,
      (tx) => tx.$queryRaw`SELECT id FROM "Scorecard" WHERE "stageId" = ${t.r2} FOR UPDATE NOWAIT`,
      () => generateCutRound(t.eventId, t.r2, true),
    );
    expect(drawn).toEqual({ ok: true });
    expect(await holders(t.r2, t.players)).toEqual([1, 2, 3, 4]);
  });

  it("the lock held past its wait: closing a round, deleting one and clearing one say so and do nothing; pressed again, each goes through", async () => {
    const t = await build();
    const before = await rows(t.eventId);
    const presses: (() => Promise<unknown>)[] = [() => setRoundClosed(t.r1, true), () => removeStage(t.r2, true), () => clearRoundScores(t.r1)];
    for (const press of presses) {
      const [told] = await behind(t.eventId, () => new Promise((r) => setTimeout(r, 3500)), press);
      expect(told).toMatchObject({ ok: false, error: EVENT_BUSY_REFUSAL });
    }
    expect(await rows(t.eventId)).toBe(before);
    expect(await clearRoundScores(t.r1, [t.players[3]])).toMatchObject({ ok: true, cleared: 1 });
    expect(await setRoundClosed(t.r1, true, true)).toEqual({ ok: true });
    expect(await removeStage(t.r2, true)).toEqual({ ok: true });
    expect(await prisma.stage.count({ where: { eventId: t.eventId } })).toBe(1);
  });
});

const oneHole = JSON.stringify([5, ...new Array(17).fill(null)]);
const blankCard = JSON.stringify(new Array(18).fill(null));
const strokesIn = async (stageId: string) =>
  (await prisma.scorecard.findMany({ where: { stageId }, select: { strokes: true } })).map((c) => c.strokes);

describe("a draw that waited for the event's lock never takes a score saved meanwhile (M1)", () => {
  it("into a medal: the score is kept, and the press says the round has scores", async () => {
    const t = await build();
    const card = await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.r2, playerId: t.players[0], strokes: blankCard }, select: { id: true } });
    const [drawn] = await behind(
      t.eventId,
      (tx) => tx.scorecard.update({ where: { id: card.id }, data: { strokes: oneHole } }),
      () => generateNextRound(t.r2),
    );
    expect(drawn).toEqual({ ok: false, error: redrawRefusal("Round 2", 1) });
    expect(await generateCutRound(t.eventId, t.r2, true)).toEqual({ ok: false, reason: "played", error: redrawRefusal("Round 2", 1) });
    expect(await strokesIn(t.r2)).toEqual([oneHole]);
  });

  it("a hole typed on a blank card takes no event lock: still being saved when the draw has the lock, it is waited for and kept", async () => {
    const t = await build();
    const card = await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.r2, playerId: t.players[0], strokes: blankCard }, select: { id: true } });
    let drawn: Promise<unknown> = Promise.resolve();
    await racer.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`;
      await tx.scorecard.update({ where: { id: card.id }, data: { strokes: oneHole } });
      drawn = generateCutRound(t.eventId, t.r2, true);
      await waiting(pid, 1);
    }, { timeout: 20_000 });
    expect(await drawn).toEqual({ ok: false, reason: "played", error: redrawRefusal("Round 2", 1) });
    expect(await strokesIn(t.r2)).toEqual([oneHole]);
  });

  it("into a round robin: a hole tapped meanwhile keeps its match; CONTROL: with nothing tapped the round is drawn", async () => {
    const t = await build();
    await prisma.stage.update({ where: { id: t.r2 }, data: { type: "Round Robin", format: "Match Play" } });
    const { id: groupId } = await prisma.group.create({ data: { eventId: t.eventId, name: "Flight A", position: 0 }, select: { id: true } });
    await prisma.player.updateMany({ where: { eventId: t.eventId }, data: { groupId } });
    const [first] = await behind(t.eventId, nothing, () => generateCutRound(t.eventId, t.r2, true));
    expect(first).toEqual({ ok: true });
    // Four players, each against each: 4 x 3 / 2.
    const matches = await prisma.match.findMany({ where: { stageId: t.r2 }, orderBy: { id: "asc" }, select: { id: true } });
    expect(matches).toHaveLength(6);
    const tapped = JSON.stringify(["A", ...new Array(17).fill(null)]);
    const [again] = await behind(
      t.eventId,
      (tx) => tx.match.update({ where: { id: matches[0].id }, data: { holes: tapped } }),
      () => generateCutRound(t.eventId, t.r2, true),
    );
    expect(again).toEqual({ ok: false, reason: "played", error: redrawRefusal("Round 2", 1) });
    const after = await prisma.match.findMany({ where: { stageId: t.r2 }, orderBy: { id: "asc" }, select: { id: true, holes: true } });
    expect(after.map((m) => m.id)).toEqual(matches.map((m) => m.id));
    expect(after[0].holes).toBe(tapped);
  });
});

describe("a delete that waited for the event's lock is judged on what stands when it gets it (M2)", () => {
  it("the tournament completed meanwhile: refused with the way out, and both rounds are there", async () => {
    const t = await build();
    const before = await rows(t.eventId);
    const [gone] = await behind(
      t.eventId,
      (tx) => tx.event.update({ where: { id: t.eventId }, data: { status: "completed", completedAt: new Date() } }),
      () => removeStage(t.r2, true),
    );
    expect(gone).toEqual({ ok: false, error: "Locked because the tournament is completed. Reopen it on the dashboard to delete a round." });
    expect(await rows(t.eventId)).toBe(before);
  });

  it("a first score entered meanwhile: refused in words, the round and the score are there; CONTROL: a blank card does not stop it", async () => {
    for (const strokes of [oneHole, blankCard]) {
      const t = await build();
      const [gone] = await behind(
        t.eventId,
        (tx) => tx.scorecard.create({ data: { eventId: t.eventId, stageId: t.r2, playerId: t.players[0], strokes } }),
        () => removeStage(t.r2, true),
      );
      const kept = strokes === oneHole;
      expect(gone).toEqual(
        kept
          ? { ok: false, error: "A score was entered on this round a moment ago, so it was not deleted. Clear its scores on Score entry first." }
          : { ok: true },
      );
      expect(await prisma.stage.count({ where: { id: t.r2 } })).toBe(kept ? 1 : 0);
      expect(await strokesIn(t.r2)).toEqual(kept ? [oneHole] : []);
    }
  });

  it("a side game recorded meanwhile: refused in words, the round and the side game are there", async () => {
    const t = await build();
    const [gone] = await behind(
      t.eventId,
      (tx) => tx.sideGame.create({ data: { eventId: t.eventId, stageId: t.r2, kind: "birdies", buyInCents: 500, entryMode: "opt-in", createdBy: "zz" } }),
      () => removeStage(t.r2, true),
    );
    expect(gone).toEqual({ ok: false, error: "A money record was added to this round a moment ago, so it was not deleted. Press Delete again to see what goes with it." });
    expect(await prisma.stage.count({ where: { id: t.r2 } })).toBe(1);
    expect(await prisma.sideGame.count({ where: { eventId: t.eventId, stageId: t.r2 } })).toBe(1);
  });

  it("a round deleted meanwhile is not marked finished, and the press says so (S3)", async () => {
    const t = await build();
    const [closed] = await behind(
      t.eventId,
      (tx) => tx.stage.delete({ where: { id: t.r2 } }),
      () => setRoundClosed(t.r2, true, true),
    );
    expect(closed).toEqual({ ok: false, error: "That round isn't in this tournament." });
    expect(await prisma.auditLog.count({ where: { eventId: t.eventId, action: "round-closed" } })).toBe(0);
  });
});
