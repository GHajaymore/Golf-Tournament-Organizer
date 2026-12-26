import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * A ROUND'S FIRST CARD LANDING WHILE SOMEBODY IS PUT ON A SIDE (N-JOIN, 12 Dec 2026), ON REAL ROWS.
 *
 * In Best Ball each player's handicap allowance is his SIDE's, and the round's first card freezes it. A join writes
 * the membership and, in a round already frozen, the side's figure, in one transaction. The two overlapped: the freeze
 * read the sides before the join was committed, and the join read no frozen row, so each worked from what the other
 * was about to change. A pair counting both balls that became a three was frozen at 100% for the two and 85% for the
 * third. One side, two figures, and no later card or press that would put it right.
 *
 * Here the two writes are made to overlap, not raced: the join is held open, written and not committed, until the card's
 * save is SEEN waiting on it. The card is one opened and saved empty before (the phone does this), so saving its first
 * hole changes a row that is there and waits for nobody; only the freeze is left to wait.
 *
 * THE FIGURES, in whole numbers by a route the code does not take. The allowance is taken of the UNROUNDED Course
 * Handicap and rounded once, a half upwards (Rules of Handicapping 6.2a). Unrated rounds, where the index IS the Course
 * Handicap, so tenths x percent is an exact count of thousandths of a stroke:
 *
 *   four, best 1 ............ 75%   (Appendix C)
 *   three, best 1 or 2 ...... 85%   (club convention, no row)
 *   pair counting both ...... 100%  (club convention, no row)
 *
 *     index    75%            85%            100%
 *     12.4      9.300 ->  9   10.540 -> 11   12
 *     18.7     14.025 -> 14   15.895 -> 16   19
 *      5.2      3.900 ->  4    4.420 ->  4    5
 *     14.6     10.950 -> 11   12.410 -> 12   15
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-first-card-waits-for-a-join.audit.test.ts
 */

const TAG = "zz-audit-first-card-join";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { addTeamMember } = await import("@/app/actions/teams");
const { correctRoundStrokes } = await import("@/app/actions/committee-figure");
const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { freezeRoundHandicaps, joinerTakesSideFigure, roundHandicapsFor, setBestBallCount, sideLostAMember } = await import("@/lib/services/round-handicap");
const { DEFAULT_SETTINGS } = await import("@/lib/tournament-settings");
const { scoreForASide } = await import("./side-card-fixture");

const prisma = new PrismaClient();
const INDEX = { one: 12.4, two: 18.7, three: 5.2, four: 14.6, scorer: 20.3, none: 0 } as const;
type Who = keyof typeof INDEX;
const byHand = (who: Who, pct: number) => Math.floor((Math.round(INDEX[who] * 10) * pct + 500) / 1000);

const EMPTY = new Array<number | null>(18).fill(null);
const ONE_HOLE = EMPTY.map((s, i) => (i === 0 ? 5 : s));

let orgId = "";
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { organization: { name: { startsWith: TAG } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A tournament of one Best Ball round, one side of it, and a player on no side who will return the first card. */
async function roundWith(countBest: number, onSide: Who[]) {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${made}`,
      status: "draft",
      format: "stroke",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${process.pid}-${made}-${Date.now()}`,
      registrationToken: `${TAG}r-${process.pid}-${made}-${Date.now()}`,
    },
  });
  const eventId = event.id;
  const p = {} as Record<Who, string>;
  for (const [i, [who, handicap]] of Object.entries(INDEX).entries()) {
    p[who as Who] = (
      await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${who}`,
          email: `${TAG}.${made}.${who}@example.invalid`,
          handicap,
          seed: i + 1,
          status: "confirmed",
          ...(who === "none" ? { handicapSource: "none" } : {}),
        },
      })
    ).id;
  }
  const stageId = (
    await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest } })
  ).id;
  const teamId = (await prisma.team.create({ data: { eventId, stageId, name: `${TAG} side ${made}`, seed: 1 } })).id;
  await prisma.teamMember.createMany({ data: onSide.map((who, position) => ({ teamId, playerId: p[who], position })) });
  const save = (strokes: (number | null)[]) => writeScorecard({ eventId, stageId, playerId: p.scorer, strokes, settings: DEFAULT_SETTINGS, role: "admin", by: "zz desk" });
  // The card opened and saved with nothing on it: a row, and no round begun by it.
  await save(EMPTY);
  expect(await prisma.roundHandicap.count({ where: { stageId, frozen: { not: null } } }), "an empty card froze the round").toBe(0);
  return { eventId, stageId, teamId, p, firstCard: () => save(ONE_HOLE) };
}
type Round = Awaited<ReturnType<typeof roundWith>>;

const join = (r: Round, who: Who, position: number) => async (tx: Prisma.TransactionClient) => {
  await tx.teamMember.create({ data: { teamId: r.teamId, playerId: r.p[who], position } });
  await joinerTakesSideFigure(tx, r.eventId, r.teamId, r.p[who]);
};

/**
 * `press` made while a change of sides holds the event: the change is written and NOT committed, the press is seen
 * waiting behind it, and only then does the change commit. Answers what the press came to.
 */
async function pressedDuring<T>(eventId: string, change: (tx: Prisma.TransactionClient) => Promise<unknown>, press: () => Promise<T>, lock: "UPDATE" | "KEY SHARE" = "UPDATE"): Promise<T> {
  let pressed: Promise<T> | null = null;
  await prisma.$transaction(
    async (tx) => {
      if (lock === "UPDATE") await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
      else await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR KEY SHARE`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await change(tx);
      pressed = press();
      pressed.catch(() => {});
      let waiting = 0;
      // `pg_locks`, never `pg_stat_activity`: that is read once a transaction, so a connection opened since is not in it.
      for (let i = 0; i < 200 && waiting === 0; i += 1) {
        await new Promise((done) => setTimeout(done, 25));
        [{ n: waiting }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
      }
      expect(waiting, "the two writes never overlapped").toBeGreaterThan(0);
    },
    { timeout: 15_000 },
  );
  return pressed!;
}

/** What each ball is priced at, as every screen reads it. */
async function figures(r: Round, who: Who[]) {
  const rows = await roundHandicapsFor(r.eventId, r.stageId);
  return who.map((w) => {
    const row = rows.find((x) => x.playerId === r.p[w]);
    return { who: w, allowance: row?.allowance, playing: row?.playing };
  });
}
const all = (who: Who[], pct: number) => who.map((w) => ({ who: w, allowance: pct, playing: byHand(w, pct) }));

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the round's first card lands while a side is being changed", () => {
  it("a pair counting both balls is joined by a third: all three play 85%, never 100, 100 and 85", async () => {
    const r = await roundWith(2, ["one", "two"]);
    const saved = await pressedDuring(r.eventId, join(r, "three", 2), r.firstCard);
    expect(saved.ok).toBe(true);
    expect(await figures(r, ["one", "two", "three"])).toEqual(all(["one", "two", "three"], 85));
    expect((["one", "two", "three"] as Who[]).map((w) => byHand(w, 85))).toEqual([11, 16, 4]);
    // The sides the freeze records are the sides it priced.
    expect(await prisma.sideInRound.findMany({ where: { stageId: r.stageId }, select: { teamId: true, thereAtFreeze: true } })).toEqual([{ teamId: r.teamId, thereAtFreeze: true }]);
  });

  it("a three is joined by a fourth: all four play Appendix C's 75%", async () => {
    const r = await roundWith(1, ["one", "two", "three"]);
    await pressedDuring(r.eventId, join(r, "four", 3), r.firstCard);
    expect(await figures(r, ["one", "two", "three", "four"])).toEqual(all(["one", "two", "three", "four"], 75));
    expect((["one", "two", "three", "four"] as Who[]).map((w) => byHand(w, 75))).toEqual([9, 14, 4, 11]);
  });

  it("a four loses a partner: the three left, and the one on no side, play 85%", async () => {
    const r = await roundWith(1, ["one", "two", "three", "four"]);
    await pressedDuring(
      r.eventId,
      async (tx) => {
        await tx.teamMember.deleteMany({ where: { teamId: r.teamId, playerId: r.p.four } });
        await sideLostAMember(tx, r.eventId, r.teamId);
      },
      r.firstCard,
    );
    expect(await figures(r, ["one", "two", "three", "four"])).toEqual(all(["one", "two", "three", "four"], 85));
  });

  it("the other order, the side not yet scored: the join waits for the freeze, and all three play a three's 85% (N-BBSTART)", async () => {
    const r = await roundWith(2, ["one", "two"]);
    session.eventId = r.eventId;
    const joined = await pressedDuring(r.eventId, (tx) => freezeRoundHandicaps(r.eventId, r.stageId, tx), () => addTeamMember(r.teamId, r.p.three), "KEY SHARE");
    expect(joined).toEqual({ ok: true });
    expect(await figures(r, ["one", "two", "three"])).toEqual(all(["one", "two", "three"], 85));
  });

  it("the other order, the side already scoring: the join waits for the freeze and takes the side's 100% with his partners", async () => {
    const r = await roundWith(2, ["one", "two"]);
    await scoreForASide({ ...r, playerId: r.p.one }, ONE_HOLE);
    session.eventId = r.eventId;
    const joined = await pressedDuring(r.eventId, (tx) => freezeRoundHandicaps(r.eventId, r.stageId, tx), () => addTeamMember(r.teamId, r.p.three), "KEY SHARE");
    expect(joined.ok, JSON.stringify(joined)).toBe(true);
    expect(await figures(r, ["one", "two", "three"])).toEqual(all(["one", "two", "three"], 100));
    expect(joined.keptFigure).toBe(`${TAG} side ${made} keeps 100% in this round. A side of 3 counting 2 balls plays 85%.`);
  });
});

describe("the same overlap at the other two writes worked out from a round's sides", () => {
  it("how many scores count is changed while a fourth joins: the new count prices the side of four, every ball at 75%", async () => {
    const r = await roundWith(2, ["one", "two", "three"]);
    await r.firstCard();
    expect(await figures(r, ["one", "two", "three"])).toEqual(all(["one", "two", "three"], 85));
    await pressedDuring(r.eventId, join(r, "four", 3), () => setBestBallCount(r.eventId, r.stageId, 1, 1, 2));
    expect(await figures(r, ["one", "two", "three", "four"])).toEqual(all(["one", "two", "three", "four"], 75));
  });

  it("the committee's strokes for a player frozen by the join: his side's 100% stays, not the 85% of a player on no side", async () => {
    const r = await roundWith(2, ["one", "two"]);
    await scoreForASide({ ...r, playerId: r.p.one }, ONE_HOLE);
    await r.firstCard();
    // He was entered after the round froze: a card is in and he has no frozen handicap yet.
    await prisma.roundHandicap.deleteMany({ where: { stageId: r.stageId, playerId: r.p.none } });
    session.eventId = r.eventId;
    const done = await pressedDuring(r.eventId, join(r, "none", 2), () => correctRoundStrokes(r.stageId, r.p.none, 10, `${TAG} reason`));
    expect(done).toEqual({ ok: true });
    const row = await prisma.roundHandicap.findFirstOrThrow({ where: { stageId: r.stageId, playerId: r.p.none }, select: { frozen: true, frozenAllowance: true } });
    expect(row).toEqual({ frozen: 10, frozenAllowance: 100 });
  });
});
