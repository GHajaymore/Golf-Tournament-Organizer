import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * NEW HOLES TAKE THE ROUND'S MATCHES WITH THEM, ON REAL ROWS (14 Dec 2026): a round robin drawn by Generate flights and a
 * league week drawn by Draw this week, each set from nine to eighteen and from eighteen to nine, then a result typed in.
 * The same presses in memory, with every refusal, are in `new-holes-take-the-matches-with-them.test.ts`; what only the
 * database decides is here: the matches the app's own draws write, and a hole that lands while the press waits its turn.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/new-holes-take-the-matches-with-them.audit.test.ts
 */
const TAG = "zz-new-holes";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek, markAbsentPair, nominatePair } = await import("@/app/actions/league");
const { applyMatchResult, regenGroups, setStageHoles } = await import("@/app/actions/tournament");
const { resolveMatch } = await import("@/lib/domain/match");

const prisma = new PrismaClient();
const OK = { ok: true };
let organizationId = "";
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(data: Partial<Prisma.EventUncheckedCreateInput>) {
  const { id } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${++made}`, status: "draft", shape: "single", format: "match", dates: "", course: "", city: "", address: "", regDeadline: "",
      capacity: 0, shareToken: `${TAG}-${process.pid}-${made}-${Date.now()}`, customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), ...data,
    },
  });
  session.eventId = id;
  return id;
}
const makePlayer = async (eventId: string, n: number, groupId: string | null) =>
  (await prisma.player.create({ data: { eventId, name: `${TAG} ${n}`, email: `${TAG}.${made}.${n}@example.invalid`, handicap: 0, seed: n, status: "confirmed", groupId } })).id;

/** Four players in one flight, drawn all against all by Generate flights, then the tournament under way. */
async function roundRobin(holes: number) {
  const eventId = await makeEvent({});
  const round = (await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes, scoringBasis: "gross", matchKeptBy: "holes" } })).id;
  for (let n = 1; n <= 4; n += 1) await makePlayer(eventId, n, null);
  expect(await regenGroups("balanced", "count", 1)).toEqual(OK);
  await prisma.event.update({ where: { id: eventId }, data: { status: "live", launchedAt: new Date() } });
  expect(await prisma.match.count({ where: { eventId, stageId: round } }), "four players, all against all").toBe(6);
  return { eventId, round };
}

/** Two clubs of two pairs, put up and drawn by the league's own presses. */
async function leagueWeek(holes: number) {
  const eventId = await makeEvent({ status: "live", launchedAt: new Date(), shape: "series", format: "stroke", leaguePoints: "match", leaguePairs: 2 });
  const round = (await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Four-Ball", holes, scoringBasis: "gross", matchKeptBy: "holes" } })).id;
  for (const c of [0, 1]) {
    const club = (await prisma.group.create({ data: { eventId, name: `${TAG} club ${c}`, position: c } })).id;
    const who: string[] = [];
    for (let i = 1; i <= 4; i += 1) who.push(await makePlayer(eventId, c * 4 + i, club));
    for (const pair of [who.slice(0, 2), who.slice(2)]) expect(await nominatePair(round, club, pair)).toEqual(OK);
  }
  expect(await drawLeagueWeek(round)).toMatchObject({ ok: true, matches: 2 });
  return { eventId, round };
}

const matchesOf = (stageId: string) => prisma.match.findMany({ where: { stageId }, orderBy: { id: "asc" } });
const lengths = async (stageId: string) => [...new Set((await matchesOf(stageId)).map((m) => (JSON.parse(m.holes) as unknown[]).length))];
const holesOf = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).holes;
const resultOf = async (id: string) => {
  const holes = JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id } })).holes);
  return [holes.length, resolveMatch(holes).winner, resolveMatch(holes).resultText];
};

/** Somebody else holds the event while the press is made; the press is seen waiting, and then their change lands. */
async function pressedWhile<T>(eventId: string, press: () => Promise<T>, change: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<T> {
  let pressed: Promise<T> | null = null;
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      pressed = press();
      pressed.catch(() => {});
      let waiting = 0;
      for (let i = 0; i < 100 && waiting === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        [{ n: waiting }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
      }
      expect(waiting, "the press never waited for the event's lock").toBeGreaterThan(0);
      await change(tx);
    },
    { timeout: 15_000 },
  );
  return pressed!;
}

beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
}, 60_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe.each([["a round robin", roundRobin], ["a league week", leagueWeek]] as const)("%s, drawn by the app", (_, setUp) => {
  it("nine made eighteen: every match is eighteen, and a 7&6 is taken as typed", async () => {
    const { round } = await setUp(9);
    expect(await lengths(round)).toEqual([9]);
    expect(await setStageHoles(round, 18)).toEqual(OK);
    expect([await holesOf(round), await lengths(round)]).toEqual([18, [18]]);
    const [match] = await matchesOf(round);
    // The match's number, which the page's next press says it has seen (`OrderAnswer`): 1 is the new length, 2 is this result.
    expect(await applyMatchResult(match.id, "A", "7&6")).toEqual({ ...OK, writeNo: 2 });
    expect(await resultOf(match.id)).toEqual([18, "A", "7&6"]);
  });

  it("eighteen made nine: a 7&6 is refused and a 3&2 ends on the 7th", async () => {
    const { round } = await setUp(18);
    expect(await setStageHoles(round, 9)).toEqual(OK);
    expect([await holesOf(round), await lengths(round)]).toEqual([9, [9]]);
    const [match] = await matchesOf(round);
    await expect(applyMatchResult(match.id, "B", "7&6")).rejects.toThrow('"7&6" can\'t happen over 9 holes.');
    expect(await applyMatchResult(match.id, "B", "3&2")).toEqual({ ...OK, writeNo: 2 });
    expect(await resultOf(match.id)).toEqual([9, "B", "3&2"]);
    // Now it has a result, so the length is not changed again and the result is not blanked.
    expect(await setStageHoles(round, 18)).toMatchObject({ ok: false });
    expect(await resultOf(match.id)).toEqual([9, "B", "3&2"]);
  });

  it("a hole tapped while the press waited: refused, and the hole and the length stay", async () => {
    const { eventId, round } = await setUp(18);
    const [match] = await matchesOf(round);
    const tapped = JSON.stringify(["A", ...new Array(17).fill(null)]);
    const r = await pressedWhile(eventId, () => setStageHoles(round, 9), (tx) => tx.match.update({ where: { id: match.id }, data: { holes: tapped } }));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("scores") });
    expect([await holesOf(round), await lengths(round)]).toEqual([18, [18]]);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes).toBe(tapped);
  });
});

it("a league match neither pair came to holds the round's length until it is put back", async () => {
  const { round } = await leagueWeek(9);
  const [match] = await matchesOf(round);
  expect(await markAbsentPair(match.id, "both")).toEqual(OK);
  expect(await setStageHoles(round, 18)).toMatchObject({ ok: false, error: expect.stringContaining("Press Put it back on that match") });
  expect([await holesOf(round), await lengths(round)]).toEqual([9, [9]]);
  expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).absentSide).toBe("both");
  expect(await markAbsentPair(match.id, "")).toEqual(OK);
  expect(await setStageHoles(round, 18)).toEqual(OK);
  expect(await lengths(round)).toEqual([18]);
});

it("a week drawn again while its holes were being changed is as long as the round is now", async () => {
  const { eventId, round } = await leagueWeek(18);
  const drawn = await pressedWhile(eventId, () => drawLeagueWeek(round, true), (tx) => tx.stage.update({ where: { id: round }, data: { holes: 9 } }));
  expect(drawn).toMatchObject({ ok: true, matches: 2 });
  expect([await holesOf(round), await lengths(round)]).toEqual([9, [9]]);
});
