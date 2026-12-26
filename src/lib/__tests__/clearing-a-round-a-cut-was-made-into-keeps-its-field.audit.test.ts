import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A ROUND A CUT WAS MADE INTO KEEPS ITS FIELD WHEN IT IS CLEARED (PE review, 11 Dec 2026).
 *
 * Who made a cut is recorded only as who holds a card for the next round. `clearRoundScores` deleted those cards, so the
 * whole field read "Missed the cut", and the first card typed back in was the whole field, so a pot paid on it.
 * A clear takes scores, not players: whoever held a card holds a blank one afterwards, and nobody else is given one.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/clearing-a-round-a-cut-was-made-into-keeps-its-field.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-clear-cut-into";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { generateNextRound, setRoundClosed } = await import("@/app/actions/tournament");
const { strokeCutField } = await import("@/lib/services/stroke-cut");
const { loadEventState } = await import("@/lib/services/tournament");
const { sidePotStates } = await import("@/lib/services/expenses");
const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { DEFAULT_SETTINGS } = await import("@/lib/tournament-settings");
const { correctionColumns } = await import("./correction-fixture");
const { needsTeams } = await import("@/lib/formats");

/** Round 1, best first. Cut to two: the first two go through, nobody level. */
const TOTALS = [70, 72, 75, 80];
const N = null;
const BLANK = JSON.stringify(new Array(18).fill(N));
const FULL = [3, ...new Array(17).fill(4)]; // one birdie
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

/** A live tournament of two rounds and four players, the first two in Flight A and the others in Flight B, all off scratch. */
async function tournament(format: "stroke" | "match", first: Record<string, unknown>, second: Record<string, unknown>) {
  const name = `${TAG} ${randomBytes(3).toString("hex")}`;
  const { id: eventId } = await prisma.event.create({
    data: {
      name, organizationId: orgId, status: "live", launchedAt: new Date(), format, scoreApproval: "players",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...correctionColumns(name, "rounds"),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  const medal = { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
  const r1 = (await prisma.stage.create({ data: { ...medal, position: 0, ...first }, select: { id: true } })).id;
  const r2 = (await prisma.stage.create({ data: { ...medal, position: 1, cutMode: "count", ...second }, select: { id: true } })).id;
  const flights: string[] = [];
  for (const [position, f] of ["Flight A", "Flight B"].entries()) {
    flights.push((await prisma.group.create({ data: { eventId, name: f, position }, select: { id: true } })).id);
  }
  const p: string[] = [];
  for (const i of [0, 1, 2, 3]) {
    const { id } = await prisma.player.create({
      data: { eventId, name: `${TAG} p${i + 1}`, email: `${TAG}.p${i + 1}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0, groupId: flights[i < 2 ? 0 : 1] },
      select: { id: true },
    });
    p.push(id);
  }
  const type = (playerId: string, strokes: (number | null)[]) =>
    writeScorecard({ eventId, stageId: r2, playerId, strokes, settings: DEFAULT_SETTINGS, role: "admin", by: "zz desk" });
  return { eventId, r1, r2, p, flights, type };
}
type T = Awaited<ReturnType<typeof tournament>>;

/** Two medals: Round 1 in and signed, then marked finished through the real door, which makes the cut where there is one. */
async function medals(cut: "overall" | "perFlight" | null) {
  const t = await tournament("stroke", {}, { cutEnabled: cut !== null, cutScope: cut ?? "overall", cutCount: cut === "perFlight" ? 1 : 2 });
  for (const [i, total] of TOTALS.entries()) {
    await prisma.scorecard.create({
      data: { eventId: t.eventId, stageId: t.r1, playerId: t.p[i], strokes: JSON.stringify([...new Array(17).fill(4), total - 68]), status: "certified" },
    });
  }
  expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
  return t;
}

/** A round robin player 1 and player 2 win, then a medal in `format`, its cards given out to the top two by the real press. */
async function afterARoundRobin(format: string) {
  const t = await tournament("match", { type: "Round Robin", format: "Match Play" }, { format, cutEnabled: true, cutScope: "overall", cutCount: 2 });
  for (const [a, b] of [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]) {
    await prisma.match.create({
      data: { eventId: t.eventId, stageId: t.r1, groupId: t.flights[0], round: 1, playerAId: t.p[a], playerBId: t.p[b], holes: JSON.stringify(["A", ...new Array(17).fill("H")]) },
    });
  }
  // A cut of players into sides is refused since 12 Dec 2026 (ruling 7): the cards an older one gave out are written here.
  if (needsTeams(format)) await prisma.scorecard.createMany({ data: [t.p[0], t.p[1]].map((playerId) => ({ eventId: t.eventId, stageId: t.r2, playerId, strokes: BLANK })) });
  else expect(await generateNextRound(t.r2)).toEqual({ ok: true });
  return t;
}

const numbers = (t: T, ids: Iterable<string>) => [...ids].map((id) => t.p.indexOf(id) + 1).sort();
/** Who the app says may play the round; null when it is open to everybody. */
const field = async (t: T) => {
  const ids = await strokeCutField(t.eventId, t.r2);
  return ids && numbers(t, ids);
};
/** Who holds a card for the round, and who holds one with nothing on it. */
const cardsOf = async (t: T) => {
  const cards = await prisma.scorecard.findMany({ where: { stageId: t.r2 } });
  return { holders: numbers(t, cards.map((c) => c.playerId)), blank: numbers(t, cards.filter((c) => c.strokes === BLANK && c.status === "entered").map((c) => c.playerId)) };
};
/** Who the board says missed the cut. */
const missed = async (t: T) => numbers(t, (await loadEventState(t.eventId))!.strokeStandings.filter((s) => s.missedCut).map((s) => s.player.id));
const lines = (t: T) => prisma.auditLog.count({ where: { eventId: t.eventId, action: "clear-round-scores" } });

describe("clearing a round a cut was made into", () => {
  it("the whole round: the scores go, the players who made it stay, and only a card with a score is counted", async () => {
    const t = await medals("overall");
    expect(await field(t)).toEqual([1, 2]);
    await t.type(t.p[0], [5, 4, 4, ...new Array(15).fill(N)]);

    expect(await clearRoundScores(t.r2)).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2], blank: [1, 2] });
    expect(await field(t)).toEqual([1, 2]);
    expect(await missed(t)).toEqual([3, 4]);
    expect((await loadEventState(t.eventId))!.roundFieldSize(t.r2)).toBe(2);

    // Cleared again with nothing in it: the field stands, nothing is counted, and the log gains no line.
    expect(await lines(t)).toBe(1);
    expect(await clearRoundScores(t.r2)).toMatchObject({ ok: true, cleared: 0 });
    expect(await lines(t)).toBe(1);
    expect(await field(t)).toEqual([1, 2]);
  });

  it("one ticked player: their score goes, and they are still in the round", async () => {
    const t = await medals("overall");
    await t.type(t.p[0], FULL);
    await t.type(t.p[1], FULL);
    expect(await clearRoundScores(t.r2, [t.p[0]])).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2], blank: [1] });
    expect(await missed(t)).toEqual([3, 4]);
    const other = await prisma.scorecard.findFirstOrThrow({ where: { stageId: t.r2, playerId: t.p[1] } });
    expect(JSON.parse(other.strokes)).toEqual(FULL);
  });

  it("a player who missed the cut, ticked, is not brought in by the clear", async () => {
    const t = await medals("overall");
    await t.type(t.p[0], FULL);
    expect(await clearRoundScores(t.r2, [t.p[2], t.p[0]])).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2], blank: [1, 2] });
    expect(await missed(t)).toEqual([3, 4]);
  });

  it("a cut taken flight by flight: one from each flight stays, not the best two", async () => {
    const t = await medals("perFlight");
    expect(await field(t)).toEqual([1, 3]);
    await t.type(t.p[2], FULL);
    expect(await clearRoundScores(t.r2)).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1, 3], blank: [1, 3] });
    expect(await missed(t)).toEqual([2, 4]);
  });

  it("MONEY: the first card typed back in pays nobody; the pot waits for the other player who made it", async () => {
    const t = await medals("overall");
    const pot = await prisma.sideGame.create({ data: { eventId: t.eventId, stageId: t.r2, kind: "birdies", buyInCents: 500, entryMode: "opt-in", createdBy: "zz" } });
    await prisma.sideGameEntry.createMany({ data: [t.p[0], t.p[1]].map((playerId) => ({ sideGameId: pot.id, playerId, confirmed: true })) });
    // Each card is returned (signed) once typed: since 22 Dec an open round's money also waits for returned cards
    // (D19-MONEY-RETURNED), so an `entered` card would hold the pot whatever the field, and the first check would prove nothing.
    const signed = (playerId: string) => prisma.scorecard.updateMany({ where: { stageId: t.r2, playerId }, data: { status: "certified" } });
    await clearRoundScores(t.r2);
    await t.type(t.p[0], FULL);
    await signed(t.p[0]);
    expect((await sidePotStates(t.eventId, t.r2)).results.size, "one card of two in").toBe(0);
    // CONTROL: both in and returned, and the pot is settled.
    await t.type(t.p[1], new Array(18).fill(4));
    await signed(t.p[1]);
    expect((await sidePotStates(t.eventId, t.r2)).results.size).toBe(1);
  });
});

describe("clearing a medal whose cards were given out from a round robin's cut", () => {
  it("the players who came through keep their card, blank, whole round or one ticked", async () => {
    const t = await afterARoundRobin("Individual Stroke Play");
    expect(await cardsOf(t)).toEqual({ holders: [1, 2], blank: [1, 2] });
    await t.type(t.p[0], FULL);
    await t.type(t.p[1], FULL);
    expect(await clearRoundScores(t.r2, [t.p[1]])).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2], blank: [2] });
    expect(await clearRoundScores(t.r2)).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1, 2], blank: [1, 2] });
  });

  it("a team format: the side's cards go, and the players who came through still hold theirs", async () => {
    const t = await afterARoundRobin("Four-Ball");
    const { id: teamId } = await prisma.team.create({
      data: { eventId: t.eventId, stageId: t.r2, name: `${TAG} side`, members: { create: [t.p[0], t.p[1]].map((playerId, position) => ({ playerId, position })) } },
      select: { id: true },
    });
    for (const playerId of [t.p[0], t.p[1]]) {
      await prisma.teamScorecard.create({ data: { eventId: t.eventId, stageId: t.r2, teamId, playerId, matchId: "", strokes: JSON.stringify(FULL) } });
    }
    expect(await clearRoundScores(t.r2)).toMatchObject({ ok: true, cleared: 2 });
    expect(await prisma.teamScorecard.count({ where: { stageId: t.r2 } })).toBe(0);
    expect(await prisma.teamMember.count({ where: { teamId } })).toBe(2);
    expect(await cardsOf(t)).toEqual({ holders: [1, 2], blank: [1, 2] });
  });
});

describe("CONTROL: a round with no cut into it is cleared as before", () => {
  it("no card is kept, and every card is counted", async () => {
    const t = await medals(null);
    await t.type(t.p[0], FULL);
    await t.type(t.p[1], FULL);
    expect(await clearRoundScores(t.r2, [t.p[1]])).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsOf(t)).toEqual({ holders: [1], blank: [] });
    expect(await clearRoundScores(t.r2)).toMatchObject({ ok: true, cleared: 1 });
    expect(await prisma.scorecard.count({ where: { stageId: t.r2 } })).toBe(0);
    expect(await field(t)).toBeNull();
    expect(await missed(t)).toEqual([]);
  });
});
