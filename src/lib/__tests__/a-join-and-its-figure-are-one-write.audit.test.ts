import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * A PLAYER IS ON A SIDE AT THE SIDE'S FIGURE, OR HE IS NOT ON IT: NOTHING IN BETWEEN — ON REAL ROWS.
 *
 * In a Best Ball round already frozen, whoever joins a side is written that side's allowance beside his frozen handicap
 * (golfpro-f1515-1). Until 11 Dec 2026 the doors wrote the membership, committed it, and only then wrote the figure. A
 * failure between the two (a dropped connection is enough) left a substitute on a side of four at 85%, a pair the
 * captain could not put up again, or two cup sides with no match. Here the second write is MADE to fail, at each door,
 * and the database must read exactly as it did before the press; then the same press goes through and the figures are
 * right. The draw never asked for the figure at all.
 *
 * And each door asks AGAIN, once it holds the event, whether the tournament was completed while it waited; the draw
 * reads there which other rounds to fill, and never fills a finished one, whose strokes are its result.
 *
 * THE FIGURES, from the Rules by a route the code does not take: whole numbers only, nothing rounded before the end.
 * The allowance is taken of the UNROUNDED Course Handicap and rounded once, a half upwards (Rules of Handicapping 6.2a).
 *
 *   a side of four, best 1, stroke play ........ 75%   (Appendix C's own row)
 *   a player on no side, stroke play ........... 85%   (the format's own), in a match session 90%
 *   a side of three, best 1 or 2 ............... 85%   (club convention, no row for a three)
 *   a pair counting both balls ................. 100%  (club convention, no row)
 *
 * Unrated rounds, where the index IS the Course Handicap. Tenths x percent is an exact count of thousandths of a stroke:
 *
 *     index    75%           85%           90%           100%
 *     12.4      9.300 ->  9  10.540 -> 11  11.160 -> 11  12
 *     18.7     14.025 -> 14  15.895 -> 16                19
 *      5.2      3.900 ->  4   4.420 ->  4                 5
 *     14.6     10.950 -> 11  12.410 -> 12  13.140 -> 13  15
 *
 * The draw's rounds are rated, 71.6 / 131, par 72 (the Golf Pro's table of 10 Dec 2026, worked by hand there):
 * Course Handicap = index x 131/113 - 0.4, so 1130 of them make (tenths x 131 - 452).
 *
 *     index    exact     85%    100%
 *      6.4      7.0195    6       7
 *     13.7     15.4823   13      15
 *     19.8     22.5540   19      23
 *     25.1     28.6982   24      29
 *     10.2     11.4248   10      11     (confirmed after the first card, so not frozen with the rest)
 *
 * NEEDS A060 to A062 applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-join-and-its-figure-are-one-write.audit.test.ts
 */

/** Which write fails: the figure's (a frozen row given an allowance and nothing else), or a match being made. */
const fault = vi.hoisted(() => ({ on: "" as "" | "figure" | "match", hits: 0 }));
const FAILED = "zz the database went away";

// The app's own client, with one write that can be made to fail, inside a transaction or out of one.
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const fail = () => {
    fault.hits += 1;
    throw new Error(FAILED);
  };
  return {
    prisma: new Client().$extends({
      query: {
        roundHandicap: {
          updateMany: ({ args, query }) => {
            const data = args.data as Record<string, unknown>;
            return fault.on === "figure" && "frozenAllowance" in data && !("frozen" in data) ? fail() : query(args);
          },
        },
        match: { create: ({ args, query }) => (fault.on === "match" ? fail() : query(args)) },
      },
    }),
  };
});

const TAG = "zz-audit-one-write";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { addTeamMember, removeTeamMember, autoDrawTeams } = await import("@/app/actions/teams");
const { nominatePair } = await import("@/app/actions/league");
const { addCupMatch } = await import("@/app/actions/cup");
const { replaceInTeeSheet } = await import("@/app/actions/tee-sheet");
const { freezeRoundHandicaps, roundHandicapsFor } = await import("@/lib/services/round-handicap");
const { clubToday } = await import("@/lib/domain/club-clock");

const prisma = new PrismaClient();
const FIVES = JSON.stringify(new Array(18).fill(5));
/** The unrated rounds' answer: tenths x percent in thousandths, a half upwards. */
const byHand = (index: number, pct: number) => Math.floor((Math.round(index * 10) * pct + 500) / 1000);
/** The rated rounds' answer, counted in 113,000ths of a stroke. */
const byHandRated = (index: number, pct: number) => Math.floor(((Math.round(index * 10) * 131 - 452) * pct + 56_500) / 113_000);

let orgId = "";
let events = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { organization: { name: { startsWith: TAG } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(what: string, data: Record<string, unknown> = {}): Promise<string> {
  events += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${what}`,
      status: "draft",
      format: "stroke",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${process.pid}-${events}-${Date.now()}`,
      registrationToken: `${TAG}r-${process.pid}-${events}-${Date.now()}`,
      ...data,
    },
  });
  return event.id;
}

const makePlayer = async (eventId: string, who: string, handicap: number, seed: number, groupId?: string) =>
  (
    await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}.${seed}@example.invalid`.toLowerCase(), handicap, seed, status: "confirmed", groupId },
    })
  ).id;

const makeRound = async (eventId: string, position: number, countBest: number, data: Record<string, unknown> = {}) =>
  (
    await prisma.stage.create({
      data: { eventId, position, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest, ...data },
    })
  ).id;

const makeSide = async (eventId: string, stageId: string, name: string, playerIds: string[]) => {
  const team = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${name}`, seed: 1 } });
  await prisma.teamMember.createMany({ data: playerIds.map((playerId, position) => ({ teamId: team.id, playerId, position })) });
  return team.id;
};

/** The round gets its first card, from this player and on no side, and freezes as a card freezes it. */
async function firstCard(eventId: string, stageId: string, playerId: string) {
  await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: FIVES } });
  await freezeRoundHandicaps(eventId, stageId);
}

const membersOf = async (teamId: string) =>
  (await prisma.teamMember.findMany({ where: { teamId }, orderBy: { position: "asc" }, select: { playerId: true } })).map((m) => m.playerId);

/** What a player's ball is priced at, as every screen reads it. */
async function figureOf(eventId: string, stageId: string, playerId: string) {
  const row = (await roundHandicapsFor(eventId, stageId)).find((r) => r.playerId === playerId);
  return { allowance: row?.allowance, playing: row?.playing };
}

/** Everything a half-made press could leave behind, read straight from the rows. */
async function everything(eventId: string) {
  const [teams, members, rows, matches, players, stages, week, log] = await Promise.all([
    prisma.team.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, stageId: true, name: true } }),
    prisma.teamMember.findMany({ where: { team: { eventId } }, orderBy: [{ teamId: "asc" }, { position: "asc" }], select: { teamId: true, playerId: true, position: true } }),
    prisma.roundHandicap.findMany({ where: { eventId }, orderBy: [{ stageId: "asc" }, { playerId: "asc" }], select: { stageId: true, playerId: true, frozen: true, frozenExact: true, frozenAllowance: true } }),
    prisma.match.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true } }),
    prisma.player.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, status: true } }),
    prisma.stage.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, teeSheet: true } }),
    prisma.roundAttendance.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, status: true } }),
    prisma.auditLog.count({ where: { eventId } }),
  ]);
  return { teams, members, rows, matches, players, stages, week, log };
}

/** Press with the write made to fail: the press fails, the failing write WAS reached, and nothing is changed. */
async function failsWhole(eventId: string, on: "figure" | "match", press: () => Promise<unknown>) {
  const before = await everything(eventId);
  fault.on = on;
  fault.hits = 0;
  await expect(press()).rejects.toThrow(FAILED);
  expect(fault.hits, "the write that fails was never reached").toBeGreaterThan(0);
  fault.on = "";
  expect(await everything(eventId)).toEqual(before);
}

/**
 * The press, made while a colleague holds the event and then changes something: its first checks pass (nothing is
 * committed yet), it is SEEN waiting for the event's lock, and only then is the change made and committed.
 */
async function pressedWhile<T>(eventId: string, press: () => Promise<T>, change: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<T> {
  let pressed: Promise<T> | null = null;
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      pressed = press();
      pressed.catch(() => {});
      let waiting = 0;
      for (let i = 0; i < 200 && waiting === 0; i += 1) {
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

/** The tournament is completed while the press waits: refused in the lock's own words, and nothing is written. */
async function refusedOnceCompleted(eventId: string, what: string, press: () => Promise<{ ok: boolean; error?: string }>) {
  const { status } = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } });
  const before = await everything(eventId);
  try {
    const res = await pressedWhile(eventId, press, (tx) => tx.event.update({ where: { id: eventId }, data: { status: "completed" } }));
    expect(res.ok, JSON.stringify(res)).toBe(false);
    expect(res.error).toContain("completed");
    expect(res.error?.endsWith(` to ${what}.`), res.error).toBe(true);
    expect(await everything(eventId)).toEqual(before);
  } finally {
    await prisma.event.update({ where: { id: eventId }, data: { status } });
  }
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } })).id;
});

beforeEach(() => {
  fault.on = "";
});

afterAll(async () => {
  fault.on = "";
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("Teams & pairs: a player added to a side, and one taken off", () => {
  let eventId = "";
  let stageId = "";
  const p: Record<string, string> = {};
  const side: Record<string, string> = {};

  beforeAll(async () => {
    eventId = await makeEvent("teams");
    const index: Record<string, number> = { first: 20.3, b1: 12.4, b2: 18.7, b3: 5.2, b4: 22.1, q1: 12.4, q2: 18.7, q3: 5.2, q4: 14.6 };
    for (const [i, [who, h]] of Object.entries(index).entries()) p[who] = await makePlayer(eventId, who, h, i + 1);
    stageId = await makeRound(eventId, 0, 1);
    side.four = await makeSide(eventId, stageId, "four", [p.b1, p.b2, p.b3, p.b4]);
    await firstCard(eventId, stageId, p.first);
    // One of the four goes home, and somebody not in the field when the round froze is confirmed in their place.
    await prisma.teamMember.deleteMany({ where: { teamId: side.four, playerId: p.b4 } });
    p.late = await makePlayer(eventId, "late", 14.6, 20);
    side.late = await makeSide(eventId, stageId, "made up late", []);
  });
  beforeEach(() => {
    session.eventId = eventId;
  });

  it("the figure fails: he is not on the side, and he is not frozen either", async () => {
    await failsWhole(eventId, "figure", () => addTeamMember(side.four, p.late));
    expect(await membersOf(side.four)).toEqual([p.b1, p.b2, p.b3]);
    expect(await prisma.roundHandicap.count({ where: { stageId, playerId: p.late } })).toBe(0);
  });

  it("the tournament is completed while the join waits: refused, and he is not on the side", async () => {
    await refusedOnceCompleted(eventId, "change teams", () => addTeamMember(side.four, p.late));
  });

  it("pressed again it goes through: 14.6 at the four's 75% plays 11, and the other three stay at 9, 14, 4", async () => {
    expect(await addTeamMember(side.four, p.late)).toEqual({ ok: true });
    expect(await membersOf(side.four)).toEqual([p.b1, p.b2, p.b3, p.late]);
    expect(await figureOf(eventId, stageId, p.late)).toEqual({ allowance: 75, playing: 11 });
    const others = await Promise.all([p.b1, p.b2, p.b3].map((id) => figureOf(eventId, stageId, id)));
    expect(others.map((f) => f.playing)).toEqual([9, 14, 4]);
    expect([12.4, 18.7, 5.2, 14.6].map((i) => byHand(i, 75))).toEqual([9, 14, 4, 11]);
  });

  it("two partners added in the same instant to a side made up late: each prices it with the other there, all four at 75%", async () => {
    expect(await addTeamMember(side.late, p.q1)).toEqual({ ok: true });
    expect(await addTeamMember(side.late, p.q2)).toEqual({ ok: true });
    const both = await Promise.all([addTeamMember(side.late, p.q3), addTeamMember(side.late, p.q4)]);
    expect(both).toEqual([{ ok: true }, { ok: true }]);
    const rows = await prisma.teamMember.findMany({ where: { teamId: side.late }, orderBy: { position: "asc" }, select: { position: true } });
    expect(rows.map((r) => r.position)).toEqual([0, 1, 2, 3]);
    const figures = await Promise.all([p.q1, p.q2, p.q3, p.q4].map((id) => figureOf(eventId, stageId, id)));
    expect(figures).toEqual([9, 14, 4, 11].map((playing) => ({ allowance: 75, playing })));
  });

  it("the tournament is completed while a removal waits: refused, and he is still on the side", async () => {
    await refusedOnceCompleted(eventId, "change teams", () => removeTeamMember(side.late, p.q4));
  });

  it("a removal whose figure fails leaves all four on at 75%; pressed again the three left play 85%: 11, 16, 4", async () => {
    await failsWhole(eventId, "figure", () => removeTeamMember(side.late, p.q4));
    expect(await membersOf(side.late)).toHaveLength(4);
    expect(await removeTeamMember(side.late, p.q4)).toEqual({ ok: true });
    const figures = await Promise.all([p.q1, p.q2, p.q3].map((id) => figureOf(eventId, stageId, id)));
    expect(figures).toEqual([11, 16, 4].map((playing) => ({ allowance: 85, playing })));
    expect([12.4, 18.7, 5.2].map((i) => byHand(i, 85))).toEqual([11, 16, 4]);
  });
});

describe("the tee sheet's Replace", () => {
  let eventId = "";
  let stageId = "";
  const p: Record<string, string> = {};
  const side: Record<string, string> = {};
  const savedAt = async () => (JSON.parse((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).teeSheet) as { savedAt: string }).savedAt;

  beforeAll(async () => {
    eventId = await makeEvent("replace", { status: "live" });
    const index: Record<string, number> = { first: 20.3, b1: 12.4, b2: 18.7, b3: 5.2, b4: 22.1, c1: 12.4, c2: 18.7, c3: 5.2, c4: 22.1, sub: 14.6 };
    for (const [i, [who, h]] of Object.entries(index).entries()) p[who] = await makePlayer(eventId, who, h, i + 1);
    const [y, m, d] = clubToday("UTC").split("-").map(Number);
    stageId = await makeRound(eventId, 0, 1, {
      playedOn: new Date(Date.UTC(y, m - 1, d + 1, 12)).toISOString().slice(0, 10),
      teeSheet: JSON.stringify({
        savedAt: "2026-12-11T08:00:00.000Z",
        startType: "tee",
        groups: [
          { name: "Group 1", startHole: 1, time: "7:00 AM", playerIds: [p.b1, p.b2, p.b3, p.b4] },
          { name: "Group 2", startHole: 1, time: "7:10 AM", playerIds: [p.c1, p.c2, p.c3, p.c4] },
        ],
      }),
    });
    side.b = await makeSide(eventId, stageId, "side B", [p.b1, p.b2, p.b3, p.b4]);
    side.c = await makeSide(eventId, stageId, "side C", [p.c1, p.c2, p.c3, p.c4]);
    await firstCard(eventId, stageId, p.first);
  });
  beforeEach(() => {
    session.eventId = eventId;
  });

  it("a member steps in and the figure fails: the sheet, the side, the absentee and the record are as they were", async () => {
    const base = await savedAt();
    await failsWhole(eventId, "figure", () => replaceInTeeSheet(stageId, base, p.b4, { kind: "member", playerId: p.sub }, "no-show"));
    expect(await membersOf(side.b)).toEqual([p.b1, p.b2, p.b3, p.b4]);
    expect(await savedAt()).toBe(base);
  });

  it("the tournament is completed while the Replace waits: refused, and the sheet and the side are as they were", async () => {
    const base = await savedAt();
    await refusedOnceCompleted(eventId, "change the tee sheet", () => replaceInTeeSheet(stageId, base, p.b4, { kind: "member", playerId: p.sub }, "no-show"));
  });

  it("pressed again he is on side B at its 75%: 14.6 plays 11, not the 12 he froze at on no side", async () => {
    expect(await figureOf(eventId, stageId, p.sub)).toEqual({ allowance: 85, playing: 12 });
    const done = await replaceInTeeSheet(stageId, await savedAt(), p.b4, { kind: "member", playerId: p.sub }, "no-show");
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await membersOf(side.b)).toEqual([p.b1, p.b2, p.b3, p.sub]);
    expect(await figureOf(eventId, stageId, p.sub)).toEqual({ allowance: 75, playing: 11 });
    expect([byHand(14.6, 75), byHand(14.6, 85)]).toEqual([11, 12]);
  });

  it("a guest made by the press: the figure fails and the guest was never made; pressed again he plays 11 at 75%", async () => {
    const base = await savedAt();
    const guest = { kind: "guest" as const, name: `${TAG} guest`, index: "14.6" };
    await failsWhole(eventId, "figure", () => replaceInTeeSheet(stageId, base, p.c4, guest, "cancelled"));
    expect(await prisma.player.count({ where: { eventId, name: guest.name } })).toBe(0);
    const done = await replaceInTeeSheet(stageId, base, p.c4, guest, "cancelled");
    expect(done.ok, JSON.stringify(done)).toBe(true);
    const made = await prisma.player.findFirstOrThrow({ where: { eventId, name: guest.name } });
    expect(await membersOf(side.c)).toEqual([p.c1, p.c2, p.c3, made.id]);
    // Frozen inside the press that made him, and at the side's figure.
    expect(await prisma.roundHandicap.findFirst({ where: { stageId, playerId: made.id }, select: { frozenExact: true, frozenAllowance: true } })).toEqual({ frozenExact: 14.6, frozenAllowance: 75 });
    expect(await figureOf(eventId, stageId, made.id)).toEqual({ allowance: 75, playing: 11 });
  });
});

describe("the league's pair", () => {
  it("the figure fails: no pair, so the captain can put it up again, and both balls count at 100%: 15 and 12", async () => {
    const eventId = await makeEvent("league", { status: "live", shape: "series" });
    session.eventId = eventId;
    const club = (await prisma.group.create({ data: { eventId, name: `${TAG} Cardross`, position: 0 } })).id;
    const first = await makePlayer(eventId, "first", 20.3, 1, club);
    const ann = await makePlayer(eventId, "ann", 14.6, 2, club);
    const bea = await makePlayer(eventId, "bea", 12.4, 3, club);
    const week = await makeRound(eventId, 0, 2);
    await firstCard(eventId, week, first);

    await failsWhole(eventId, "figure", () => nominatePair(week, club, [ann, bea]));
    expect(await prisma.team.count({ where: { eventId } })).toBe(0);
    expect(await figureOf(eventId, week, ann)).toEqual({ allowance: 85, playing: 12 });
    // Nor once the season is completed while the press waits.
    await refusedOnceCompleted(eventId, "nominate a pair", () => nominatePair(week, club, [ann, bea]));

    expect(await nominatePair(week, club, [ann, bea])).toEqual({ ok: true });
    expect(await figureOf(eventId, week, ann)).toEqual({ allowance: 100, playing: 15 });
    expect(await figureOf(eventId, week, bea)).toEqual({ allowance: 100, playing: 12 });
    expect([byHand(14.6, 85), byHand(14.6, 100), byHand(12.4, 100)]).toEqual([12, 15, 12]);
  });
});

describe("the cup's match", () => {
  it("the figure fails, or the match does: no sides and no match either way; then both pairs play 100%: 15 and 12", async () => {
    const eventId = await makeEvent("cup", { status: "live" });
    session.eventId = eventId;
    const blues = (await prisma.group.create({ data: { eventId, name: `${TAG} Blues`, position: 0 } })).id;
    const whites = (await prisma.group.create({ data: { eventId, name: `${TAG} Whites`, position: 1 } })).id;
    const first = await makePlayer(eventId, "first", 20.3, 1, blues);
    const a = [await makePlayer(eventId, "ann", 14.6, 2, blues), await makePlayer(eventId, "bea", 12.4, 3, blues)];
    const b = [await makePlayer(eventId, "cat", 14.6, 4, whites), await makePlayer(eventId, "dee", 12.4, 5, whites)];
    const stageId = await makeRound(eventId, 0, 2, { type: "Team Session", description: `${TAG} morning` });
    await firstCard(eventId, stageId, first);

    for (const on of ["figure", "match"] as const) {
      await failsWhole(eventId, on, () => addCupMatch(stageId, a, b));
      expect(await prisma.team.count({ where: { eventId } }), on).toBe(0);
      // In a match session everybody on no side froze at 90%.
      expect(await figureOf(eventId, stageId, a[0]), on).toEqual({ allowance: 90, playing: 13 });
    }

    // Nor once the cup is completed while the press waits.
    await refusedOnceCompleted(eventId, "add a match", () => addCupMatch(stageId, a, b));

    expect(await addCupMatch(stageId, a, b)).toEqual({ ok: true });
    expect(await prisma.match.count({ where: { eventId, stageId } })).toBe(1);
    const figures = await Promise.all([...a, ...b].map((id) => figureOf(eventId, stageId, id)));
    expect(figures).toEqual([15, 12, 15, 12].map((playing) => ({ allowance: 100, playing })));
    expect([byHand(14.6, 90), byHand(14.6, 100), byHand(12.4, 100)]).toEqual([13, 15, 12]);
  });
});

describe("the draw, into a round whose first card came in before it had sides", () => {
  let eventId = "";
  const stage: Record<string, string> = {};
  const index = new Map<string, number>();
  let late = "";
  const OFF_SIDE = 85;
  const AT: Record<number, { 85: number; 100: number }> = { 6.4: { 85: 6, 100: 7 }, 13.7: { 85: 13, 100: 15 }, 19.8: { 85: 19, 100: 23 }, 25.1: { 85: 24, 100: 29 }, 10.2: { 85: 10, 100: 11 } };

  /** Every side of a round with the size it was drawn at and each member's figure. */
  async function sidesOf(stageId: string) {
    const list = new Map((await roundHandicapsFor(eventId, stageId)).map((r) => [r.playerId, r]));
    const teams = await prisma.team.findMany({ where: { eventId, stageId }, orderBy: { seed: "asc" }, select: { id: true, members: { orderBy: { position: "asc" }, select: { playerId: true } } } });
    return teams.map((t) => t.members.map((m) => ({ index: index.get(m.playerId)!, allowance: list.get(m.playerId)!.allowance, playing: list.get(m.playerId)!.playing })));
  }
  /** A pair counting both plays 100%, a three counting two 85%: the figure of the side's own shape, on every member. */
  const right = (sides: Awaited<ReturnType<typeof sidesOf>>) =>
    sides.map((side) => {
      const pct = side.length === 2 ? 100 : 85;
      return side.map((m) => ({ index: m.index, allowance: pct, playing: AT[m.index][pct] }));
    });

  beforeAll(async () => {
    const course = await prisma.course.create({ data: { organizationId: orgId, name: `${TAG} links`, pars: JSON.stringify(new Array(18).fill(4)), yards: JSON.stringify(new Array(18).fill(400)), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)) } });
    const tee = await prisma.tee.create({ data: { courseId: course.id, name: `${TAG} white`, courseRating: 71.6, slopeRating: 131, par: 72 } });
    eventId = await makeEvent("draw", { courseId: course.id, defaultTeeId: tee.id });
    const ids: string[] = [];
    for (const [i, h] of [6.4, 13.7, 19.8, 25.1].entries()) {
      const id = await makePlayer(eventId, `d${i + 1}`, h, i + 1);
      index.set(id, h);
      ids.push(id);
    }
    // Two rounds counting both balls with a card in, and one with none.
    for (const [position, key] of ["pressed", "filled", "untouched"].entries()) stage[key] = await makeRound(eventId, position, 2);
    await firstCard(eventId, stage.pressed, ids[0]);
    await firstCard(eventId, stage.filled, ids[1]);
    // And one played with no sides drawn and marked finished: its strokes are its result.
    stage.finished = await makeRound(eventId, 3, 2);
    await firstCard(eventId, stage.finished, ids[2]);
    await prisma.stage.update({ where: { id: stage.finished }, data: { closedAt: new Date() } });
    late = await makePlayer(eventId, "d5", 10.2, 5);
    index.set(late, 10.2);
  });
  beforeEach(() => {
    session.eventId = eventId;
  });

  it("the table above, worked again in whole numbers", () => {
    for (const [i, at] of Object.entries(AT)) expect([byHandRated(Number(i), 85), byHandRated(Number(i), 100)], i).toEqual([at[85], at[100]]);
  });

  it("the premise: the four in the field froze at the format's own 85%: 6, 13, 19, 24", async () => {
    const list = (await roundHandicapsFor(eventId, stage.pressed)).filter((r) => r.frozen !== null);
    expect(list.map((r) => [r.allowance, r.playing])).toEqual([6, 13, 19, 24].map((playing) => [OFF_SIDE, playing]));
  });

  it("the figure fails: no round has a side, and nobody's figure moved", async () => {
    await failsWhole(eventId, "figure", () => autoDrawTeams(stage.pressed));
    expect(await prisma.team.count({ where: { eventId } })).toBe(0);
  });

  it("the tournament is completed while the draw waits: refused, and no round has a side", async () => {
    await refusedOnceCompleted(eventId, "change teams", () => autoDrawTeams(stage.pressed));
    expect(await prisma.team.count({ where: { eventId } })).toBe(0);
  });

  it("pressed again, every side plays the figure for its own shape in each round that was frozen, the late player too", async () => {
    expect(await autoDrawTeams(stage.pressed)).toEqual({ ok: true, alsoRounds: 2 });
    for (const key of ["pressed", "filled"]) {
      const sides = await sidesOf(stage[key]);
      expect(sides.map((s) => s.length).sort(), key).toEqual([2, 3]);
      expect(sides, key).toEqual(right(sides));
    }
    const frozenLate = await prisma.roundHandicap.findMany({ where: { eventId, playerId: late }, select: { stageId: true, frozen: true } });
    expect(frozenLate.map((r) => r.stageId).sort()).toEqual([stage.pressed, stage.filled].sort());
    expect(frozenLate.every((r) => r.frozen === 11)).toBe(true);
  });

  it("the finished round nobody named was left alone: no sides, and the four still at 85%: 6, 13, 19, 24", async () => {
    expect(await prisma.team.count({ where: { stageId: stage.finished } })).toBe(0);
    const rows = (await roundHandicapsFor(eventId, stage.finished)).filter((r) => r.frozen !== null);
    expect(rows.map((r) => [r.allowance, r.playing])).toEqual([6, 13, 19, 24].map((playing) => [OFF_SIDE, playing]));
    const stored = await prisma.roundHandicap.findMany({ where: { stageId: stage.finished }, select: { frozenAllowance: true } });
    expect(stored.map((r) => r.frozenAllowance)).toEqual([OFF_SIDE, OFF_SIDE, OFF_SIDE, OFF_SIDE]);
  });

  it("a round with no card is priced from its sides as drawn, and nothing is frozen in it", async () => {
    const sides = await sidesOf(stage.untouched);
    expect(sides).toEqual(right(sides));
    expect(await prisma.roundHandicap.count({ where: { stageId: stage.untouched } })).toBe(0);
  });

  it("a redraw whose figure fails leaves the sides that were there", async () => {
    await prisma.scorecard.deleteMany({ where: { eventId, stageId: stage.pressed } });
    const before = await sidesOf(stage.pressed);
    await failsWhole(eventId, "figure", () => autoDrawTeams(stage.pressed, true));
    expect(await sidesOf(stage.pressed)).toEqual(before);
    expect((await autoDrawTeams(stage.pressed, true)).ok).toBe(true);
    const sides = await sidesOf(stage.pressed);
    expect(sides).toEqual(right(sides));
  });

  it("a round marked finished while the draw waits is not filled: the rounds to fill are read under the lock", async () => {
    const gap = await makeRound(eventId, 4, 2);
    await firstCard(eventId, gap, [...index.keys()][0]);
    const done = await pressedWhile(eventId, () => autoDrawTeams(stage.pressed, true), (tx) => tx.stage.update({ where: { id: gap }, data: { closedAt: new Date() } }));
    expect(done).toEqual({ ok: true, alsoRounds: 0 });
    expect(await prisma.team.count({ where: { stageId: gap } })).toBe(0);
    const stored = await prisma.roundHandicap.findMany({ where: { stageId: gap }, select: { frozenAllowance: true } });
    expect(stored.map((r) => r.frozenAllowance)).toEqual(new Array(5).fill(OFF_SIDE));
  });
});
