import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * "RE-WORK THIS SIDE'S ALLOWANCE" (F-1515-2), PRESSED ON REAL ROWS.
 *
 * Limit (c) of golfpro-f1515-1: a four whose lone member saved hole 1 before the desk typed his three partners has
 * BEGUN as a side of one, so all four keep 85 where a four counting one is Appendix C's 75. The committee's press
 * writes the shape's figure on every frozen member's row of that side, in that round, and nothing else.
 *
 * THE ARITHMETIC IS THE GOLF PRO'S TABLE (golf-pro-check-side-began, 10 Dec 2026), never `bestBallAllowance`: tee
 * 71.6 / 131, par 72, Course Handicap = Index x 131/113 + (71.6 - 72), the allowance of the UNROUNDED figure,
 * rounded once; the par-73 member (73.9 / 128, index 19.8) 23.3283 plus one par stroke, added whole after:
 *
 *     index   exact CH   at 85   at 75          pair counting both (Round 2)   at 85   at 100
 *     6.4      7.0195      6       5               6.4                           6       7
 *     13.7    15.4823     13      12               19.8                         19      23
 *     19.8*   23.3283     21      18   (* par 73: 19.829 -> 20 + 1; 17.496 -> 17 + 1)
 *     25.1    28.6982     24      22
 *
 * The round froze off that tee, so the fixture writes the rows the freeze would have written (`frozenExact` above),
 * and each card goes through the one wrap of a card write (`scoreWrite`), so a side that scored has BEGUN by the
 * record. A test that took 75% of the ROUNDED 15 for 13.7 would get 11, not 12.
 *
 * Who: the assistant presses (an assistant may change the allowance, GPL 10 Dec); a player and another club's staff
 * are refused with nothing written. Refused too, each with nothing written: a team that is not a side of the round,
 * a finished round, a committee's flat figure, a round kept at the figure it began at, a completed tournament, and a
 * round of matches with a result (the Golf Pro's 4.4: 6 and 20 held, 7 and 23 never written), a round a cut was made
 * out of, a round that is not a Best Ball; and, once the first checks have passed, a tournament completed or a round
 * finished before the write has the event's lock (PE review of #1748, M2).
 *
 * Fixture: zz-marked club and tournament, invented names, `@example.invalid`, deleted in `finally`.
 * NEEDS A060, A061 and A062 applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/rework-side-allowance.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
/** Every screen redraw a press asked for (`refresh` in the action). */
const redraws = vi.hoisted(() => ({ asked: 0 }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => void (redraws.asked += 1), revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addTeamMember, removeTeamMember, reworkSideAllowance } from "@/app/actions/teams";
import { roundHandicapsFor } from "@/lib/services/round-handicap";
import { sideReworkLinesFor } from "@/lib/services/side-rework-lines";
import { REWORK_GIVES_STROKES, REWORK_NOT_A_SIDE, REWORK_NOT_BEST_BALL, REWORK_NOTHING, REWORK_WAY_OUT } from "@/lib/domain/best-ball-side-rework";
import { cardOfRow, scoreWrite } from "@/lib/services/side-in-round";

const prisma = new PrismaClient();
const TAG = "zz-audit-rework-side";
const at = (who: string) => `${TAG}.${who}@example.invalid`;

/** The Golf Pro's exact course handicaps off 71.6 / 131, par 72, and the par-73 member's off 73.9 / 128. */
const exact = (index: number, rating = 71.6, slope = 131, par = 72) => (index * slope) / 113 + (rating - par);
const SEVEN = [
  { key: "k1", index: 6.4, exact: exact(6.4), par: 0 },
  { key: "k2", index: 13.7, exact: exact(13.7), par: 0 },
  { key: "k3", index: 19.8, exact: exact(19.8, 73.9, 128, 73), par: 1 },
  { key: "k4", index: 25.1, exact: exact(25.1), par: 0 },
];

let eventId = "";
let otherEventId = "";
const stage: Record<string, string> = {};
const user: Record<string, string> = {};
const p: Record<string, string> = {};
const team: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function signInAs(who: string, event = eventId) {
  jar.clear();
  await createSession(user[who]);
  await setActiveEvent(event);
}

/** Each named player's playing handicap in a round, as the round's handicap list (the board's resolver) prices it. */
const playing = async (stageId: string, keys: string[]) => {
  const list = await roundHandicapsFor(eventId, stageId);
  return keys.map((k) => list.find((r) => r.playerId === p[k])?.playing ?? null);
};
/** The named players' rows in a round: everything the re-work must leave alone, and the figure it writes. */
const rowsOf = async (stageId: string, keys: string[]) => {
  const rows = await prisma.roundHandicap.findMany({
    where: { eventId, stageId, playerId: { in: keys.map((k) => p[k]) } },
    select: { playerId: true, frozen: true, frozenExact: true, frozenParStrokes: true, frozenPar: true, override: true, frozenAllowance: true, frozenAt: true },
  });
  return keys.map((k) => rows.find((r) => r.playerId === p[k]) ?? null);
};
const figures = async (stageId: string, keys: string[]) => (await rowsOf(stageId, keys)).map((r) => r?.frozenAllowance ?? null);
const cardsNow = () =>
  Promise.all([
    prisma.teamScorecard.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, strokes: true, pickedUp: true } }),
    prisma.scorecard.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, strokes: true, status: true } }),
  ]);
const startsNow = () => prisma.sideInRound.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, teamId: true, stageId: true, beganAt: true, thereAtFreeze: true } });
const recomputed = () => prisma.auditLog.findMany({ where: { eventId, action: "round.recomputed" }, orderBy: { createdAt: "asc" } });

/** One side's card for one member, through the one wrap of a card write, so the side has begun by the record. `score` null empties it. */
async function cardFor(stageId: string, format: string, teamId: string, playerId: string, score: number | null = 5) {
  const fives = new Array<number | null>(18).fill(score);
  const key = { stageId_matchId_teamId_playerId: { stageId, matchId: "", teamId, playerId } };
  await scoreWrite(
    eventId,
    { id: stageId, format },
    { teamId, playerIds: [playerId], card: fives, before: async (db) => cardOfRow(await db.teamScorecard.findUnique({ where: key, select: { strokes: true } })) },
    async (db) => ({
      landed: true,
      result: await db.teamScorecard.upsert({
        where: key,
        update: { strokes: JSON.stringify(fives) },
        create: { eventId, stageId, matchId: "", teamId, playerId, strokes: JSON.stringify(fives) },
      }),
    }),
  );
}

/** The row the freeze would have written off the Golf Pro's tee, at the figure the side began at. */
async function frozenRow(stageId: string, playerId: string, ex: number, par: number, pct: number) {
  await prisma.roundHandicap.create({
    data: { eventId, stageId, playerId, frozen: Math.round(ex), frozenExact: ex, frozenParStrokes: par, frozenPar: 72, frozenAllowance: pct, frozenAt: new Date() },
  });
}

beforeAll(async () => {
  await cleanup();
  const orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } })).id;
  const otherOrgId = (await prisma.organization.create({ data: { name: `${TAG} other club`, kind: "club", timeZone: "UTC" } })).id;
  const event = (organizationId: string, name: string) =>
    prisma.event.create({
      data: {
        organizationId,
        name: `${TAG} ${name}`,
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${name.replace(/\W/g, "")}-${process.pid}-${Date.now()}`,
        format: "stroke",
        status: "draft",
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    });
  eventId = (await event(orgId, "fourball open")).id;
  otherEventId = (await event(otherOrgId, "other open")).id;
  for (const [who, role, ev] of [
    ["organizer", "admin", eventId],
    ["assistant", "assistant", eventId],
    ["player", "player", eventId],
    ["outsider", "admin", otherEventId],
  ] as const) {
    user[who] = (await prisma.user.create({ data: { email: at(who), name: `${TAG} ${who}`, password: "x", emailVerifiedAt: new Date() } })).id;
    await prisma.account.create({ data: { eventId: ev, email: at(who), name: `${TAG} ${who}`, role } });
  }

  // Round 1: a Best Ball medal counting 1. Round 2: the same, counting 2 (a pair counting both). Round 3: a Best Ball
  // round robin counting 2 (a pair counting both in a match), with a match result recorded.
  stage.r1 = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Best Ball", countBest: 1, scoringBasis: "net", holes: 18 } })).id;
  stage.r2 = (await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Best Ball", countBest: 2, scoringBasis: "net", holes: 18 } })).id;
  stage.r3 = (await prisma.stage.create({ data: { eventId, position: 2, type: "Round Robin", format: "Best Ball", countBest: 2, scoringBasis: "net", holes: 18 } })).id;

  // Round 4: frozen, every card since cleared, so no result in it. Round 5: the case #1726 was merged on condition of.
  // Rounds 6 and 7: no sides of their own, so the tournament-wide side plays both. Round 8: a Four-Ball, never by side.
  for (const [i, key] of ["r4", "r5", "r6", "r7", "r8"].entries()) {
    stage[key] = (
      await prisma.stage.create({
        data: { eventId, position: 3 + i, type: "Stroke Play Round", format: key === "r8" ? "Four-Ball" : "Best Ball", countBest: 1, scoringBasis: "net", holes: 18 },
      })
    ).id;
  }

  const indexes: Record<string, number> = Object.fromEntries(SEVEN.map((s) => [s.key, s.index]));
  Object.assign(indexes, { w1: 6.4, w2: 13.7, w3: 19.8, w4: 25.1, q1: 6.4, q2: 19.8, m1: 6.4, m2: 19.8, m3: 13.7, m4: 25.1 });
  let seed = 0;
  for (const [key, index] of Object.entries(indexes)) {
    seed += 1;
    p[key] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${key}`, email: at(key), handicap: index, seed, status: "confirmed" } })).id;
  }
  const side = async (key: string, stageId: string | null, name: string, members: string[]) => {
    team[key] = (await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${name}`, seed: Object.keys(team).length + 1 } })).id;
    await prisma.teamMember.createMany({ data: members.map((m, position) => ({ teamId: team[key], playerId: p[m], position })) });
  };
  await side("seven", stage.r1, "Team 7", ["k1", "k2", "k3", "k4"]);
  await side("eight", stage.r1, "Team 8", ["w1", "w2", "w3", "w4"]);
  await side("pair", stage.r2, "Pair 9", ["q1", "q2"]);
  await side("ten", stage.r3, "Pair 10", ["m1", "m2"]);
  await side("eleven", stage.r3, "Pair 11", ["m3", "m4"]);
  await side("cleared", stage.r4, "Team 12", ["k1", "k2", "k3", "k4"]);
  await side("late", stage.r5, "Team 13", ["k1", "k2", "k3"]);
  await side("wide", null, "Team 14", ["w1", "w2", "w3", "w4"]);
  await side("four", stage.r8, "Pair 15", ["q1", "q2"]);

  // Team 7's lone member scored first (limit (c)); Team 8 scored as a three, then took a substitute: 75, 85, 85, 85.
  await cardFor(stage.r1, "Best Ball", team.seven, p.k1);
  await cardFor(stage.r1, "Best Ball", team.eight, p.w2);
  for (const s of SEVEN) await frozenRow(stage.r1, p[s.key], s.exact, s.par, 85);
  for (const [k, pct] of [["w1", 75], ["w2", 85], ["w3", 85], ["w4", 85]] as const) await frozenRow(stage.r1, p[k], exact(indexes[k]), 0, pct);
  // Pair 9 began as a pair counting 1 (85) before the round counted 2; a pair counting both is 100 (club convention).
  await cardFor(stage.r2, "Best Ball", team.pair, p.q1);
  for (const k of ["q1", "q2"]) await frozenRow(stage.r2, p[k], exact(indexes[k]), 0, 85);
  // Pair 10 held 90 in a match where a pair counting both is 100; the match has a result.
  for (const k of ["m1", "m2", "m3", "m4"]) await frozenRow(stage.r3, p[k], exact(indexes[k]), 0, 90);
  // Round 5: k4's own card came in before he was on a side; then Team 13, a three, saved k1's and began at 85.
  await prisma.scorecard.create({ data: { eventId, stageId: stage.r5, playerId: p.k4, strokes: JSON.stringify(new Array(18).fill(5)) } });
  await cardFor(stage.r5, "Best Ball", team.late, p.k1);
  // Rounds 6 and 7: Team 14 has a card in each, and holds 85 in each (every row below), where a four counting 1 plays 75.
  for (const r of [stage.r6, stage.r7]) await cardFor(r, "Best Ball", team.wide, p.w1);
  const group = await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0, stageId: stage.r3 } });
  await prisma.match.create({ data: { eventId, stageId: stage.r3, groupId: group.id, round: 1, playerAId: "", playerBId: "", teamAId: team.ten, teamBId: team.eleven, holes: JSON.stringify(["A", "H", "B"]) } });
  // Every other confirmed player is frozen too, so a press's freeze writes nothing anybody's assertion has to allow for.
  for (const r of Object.values(stage)) {
    const have = new Set((await prisma.roundHandicap.findMany({ where: { eventId, stageId: r }, select: { playerId: true } })).map((x) => x.playerId));
    for (const [k, index] of Object.entries(indexes)) if (!have.has(p[k])) await frozenRow(r, p[k], exact(index), 0, 85);
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("before the press: Team 7 keeps 85 where a four counting one plays 75", () => {
  it("Team 7 plays 6 13 21 24, the Golf Pro's figures at 85 (the par-73 member's par stroke added after)", async () => {
    expect(await figures(stage.r1, ["k1", "k2", "k3", "k4"])).toEqual([85, 85, 85, 85]);
    expect(await playing(stage.r1, ["k1", "k2", "k3", "k4"])).toEqual([6, 13, 21, 24]);
  });

  it("the team row says so to staff, with the way out; to anybody else the two figures and no way out", async () => {
    const staff = await sideReworkLinesFor(eventId, stage.r1, true);
    expect(staff[team.seven]).toEqual({
      line: `${TAG} Team 7 keeps 85% in this round. A side of 4 counting 1 ball plays 75%. ${REWORK_WAY_OUT}`,
      offered: true,
    });
    expect(staff[team.eight]?.line).toBe(`${TAG} Team 8’s players hold 75% and 85%. A side of 4 counting 1 ball plays 75%. ${REWORK_WAY_OUT}`);
    const other = await sideReworkLinesFor(eventId, stage.r1, false);
    expect(other[team.seven]).toEqual({ line: `${TAG} Team 7 keeps 85% in this round. A side of 4 counting 1 ball plays 75%.`, offered: false });
  });
});

describe("refused, with nothing written", () => {
  let before: Awaited<ReturnType<typeof rowsOf>>;
  beforeAll(async () => {
    before = await rowsOf(stage.r1, ["k1", "k2", "k3", "k4", "w1", "w2", "w3", "w4"]);
  });
  const unchanged = async () => expect(await rowsOf(stage.r1, ["k1", "k2", "k3", "k4", "w1", "w2", "w3", "w4"])).toEqual(before);

  it("a player of the tournament is refused at the gate", async () => {
    await signInAs("player");
    await expect(reworkSideAllowance(team.seven, stage.r1, true)).rejects.toThrow("Organizer access required");
    await unchanged();
  });

  it("another club's staff, with this club's team and round, find no such side in their own tournament", async () => {
    await signInAs("outsider", otherEventId);
    expect(await reworkSideAllowance(team.seven, stage.r1, true)).toEqual({ ok: false, error: REWORK_NOT_A_SIDE });
    await unchanged();
  });

  it("a team that is not a side of the round, and a payload that is not two ids", async () => {
    await signInAs("assistant");
    expect(await reworkSideAllowance(team.pair, stage.r1, true)).toEqual({ ok: false, error: REWORK_NOT_A_SIDE });
    expect(await reworkSideAllowance({} as unknown as string, stage.r1, true)).toEqual({ ok: false, error: REWORK_NOT_A_SIDE });
    await unchanged();
  });

  it("a finished round: untick it first", async () => {
    await signInAs("assistant");
    await prisma.stage.update({ where: { id: stage.r1 }, data: { closedAt: new Date() } });
    try {
      expect((await reworkSideAllowance(team.seven, stage.r1, true)).error).toBe(
        "Round 1 is finished, so its handicaps cannot change. Untick “This round is finished” on Round 1 first.",
      );
      // And the row offers no press on a finished round.
      expect((await sideReworkLinesFor(eventId, stage.r1, true))[team.seven]?.offered).toBe(false);
    } finally {
      await prisma.stage.update({ where: { id: stage.r1 }, data: { closedAt: null } });
    }
    await unchanged();
  });

  it("a committee's flat figure, and a round kept at the figure it began at", async () => {
    await signInAs("assistant");
    await prisma.stage.update({ where: { id: stage.r1 }, data: { handicapAllowance: 80 } });
    try {
      expect((await reworkSideAllowance(team.seven, stage.r1, true)).error).toBe("Round 1 plays 80% on every side, the figure you set. Change it on Rounds & formats.");
    } finally {
      await prisma.stage.update({ where: { id: stage.r1 }, data: { handicapAllowance: 0 } });
    }
    await prisma.stage.update({ where: { id: stage.r1 }, data: { bestBallAtChange: "kept" } });
    try {
      expect((await reworkSideAllowance(team.seven, stage.r1, true)).error).toBe(
        "Round 1 keeps the figure it began at (85%) on every side, so no side has a figure of its own to re-work.",
      );
    } finally {
      await prisma.stage.update({ where: { id: stage.r1 }, data: { bestBallAtChange: "" } });
    }
    await unchanged();
  });

  it("a completed tournament", async () => {
    await signInAs("assistant");
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed" } });
    try {
      const res = await reworkSideAllowance(team.seven, stage.r1, true);
      expect(res.ok).toBe(false);
      // The completion lock's own refusal (its lock and the press in words), not some later rule's.
      expect(res).toHaveProperty("lock");
      expect(res.error).toMatch(/to re-work a side’s allowance\.$/);
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { status: "draft" } });
    }
    await unchanged();
  });

  /**
   * The press, made while a colleague holds the event and then changes it: the press's first checks pass (nothing is
   * committed yet), it is SEEN waiting for the event's lock, and only then is the change made and committed.
   */
  async function pressedWhile(change: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    let press: ReturnType<typeof reworkSideAllowance> | null = null;
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
        const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        press = reworkSideAllowance(team.seven, stage.r1, true);
        press.catch(() => {});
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
    return press!;
  }

  it("a tournament completed after the first check and before the write: refused under the lock, in the same words", async () => {
    await signInAs("assistant");
    try {
      const res = await pressedWhile((tx) => tx.event.update({ where: { id: eventId }, data: { status: "completed" } }));
      expect(res.ok).toBe(false);
      expect(res).toHaveProperty("lock");
      expect(res.error).toMatch(/to re-work a side’s allowance\.$/);
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { status: "draft" } });
    }
    await unchanged();
    expect(await recomputed()).toHaveLength(0);
  });

  it("a round finished after the first check and before the write: refused under the lock, in the same words", async () => {
    await signInAs("assistant");
    try {
      const res = await pressedWhile((tx) => tx.stage.update({ where: { id: stage.r1 }, data: { closedAt: new Date() } }));
      expect(res).toEqual({ ok: false, error: "Round 1 is finished, so its handicaps cannot change. Untick “This round is finished” on Round 1 first." });
    } finally {
      await prisma.stage.update({ where: { id: stage.r1 }, data: { closedAt: null } });
    }
    await unchanged();
    expect(await recomputed()).toHaveLength(0);
  });

  it("a round a cut was made out of: a cut is only ever made out of a finished round, so the finished round refuses", async () => {
    await signInAs("assistant");
    await prisma.stage.update({ where: { id: stage.r1 }, data: { closedAt: new Date() } });
    await prisma.stage.update({ where: { id: stage.r2 }, data: { cutEnabled: true, cutMadeAt: new Date() } });
    try {
      expect(await reworkSideAllowance(team.seven, stage.r1, true)).toEqual({
        ok: false,
        error: "Round 1 is finished, so its handicaps cannot change. Untick “This round is finished” on Round 1 first.",
      });
      expect((await sideReworkLinesFor(eventId, stage.r1, true))[team.seven]?.offered).toBe(false);
    } finally {
      await prisma.stage.update({ where: { id: stage.r2 }, data: { cutEnabled: false, cutMadeAt: null } });
      await prisma.stage.update({ where: { id: stage.r1 }, data: { closedAt: null } });
    }
    await unchanged();
  });

  it("a round that is not a Best Ball: its allowance is not worked by side", async () => {
    await signInAs("assistant");
    const rows = await rowsOf(stage.r8, ["q1", "q2"]);
    expect(rows.map((r) => r?.frozenAllowance)).toEqual([85, 85]);
    expect(await reworkSideAllowance(team.four, stage.r8, true)).toEqual({ ok: false, error: REWORK_NOT_BEST_BALL });
    expect(await rowsOf(stage.r8, ["q1", "q2"])).toEqual(rows);
    expect(await sideReworkLinesFor(eventId, stage.r8, true)).toEqual({});
  });

  it("a round of matches with a result: 6 and 20 held, 7 and 23 never written (the Golf Pro's 4.4)", async () => {
    await signInAs("assistant");
    const res = await reworkSideAllowance(team.ten, stage.r3, true);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Round 3’s matches were played off these strokes. Clear its scores on Score entry first.");
    expect(await figures(stage.r3, ["m1", "m2"])).toEqual([90, 90]);
    expect(await playing(stage.r3, ["m1", "m2"])).toEqual([6, 20]);
    // And the row states the two figures without pointing at the press.
    expect((await sideReworkLinesFor(eventId, stage.r3, true))[team.ten]).toEqual({
      line: `${TAG} Pair 10 keeps 90% in this round. A side of 2 counting both balls plays 100%.`,
      offered: false,
    });
  });
});

describe("the assistant presses for Team 7", () => {
  let cardsBefore: Awaited<ReturnType<typeof cardsNow>>;
  let startsBefore: Awaited<ReturnType<typeof startsNow>>;
  let rowsBefore: Awaited<ReturnType<typeof rowsOf>>;
  let eightBefore: (number | null)[];
  beforeAll(async () => {
    cardsBefore = await cardsNow();
    startsBefore = await startsNow();
    rowsBefore = await rowsOf(stage.r1, ["k1", "k2", "k3", "k4"]);
    eightBefore = await playing(stage.r1, ["w1", "w2", "w3", "w4"]);
  });

  it("is asked once first, with this side's card and both figures, and nothing is written", async () => {
    await signInAs("assistant");
    const res = await reworkSideAllowance(team.seven, stage.r1);
    expect(res).toMatchObject({
      ok: false,
      needsConfirm: true,
      cards: 1,
      headline: `Re-work ${TAG} Team 7 at 75%?`,
      says: `1 card is in for ${TAG} Team 7. Its net scores will be worked again at 75%, the Rules' figure for a side of 4 counting 1 ball. Gross scores stay as entered. The board will change.`,
      confirmLabel: "Re-work at 75%",
      keepLabel: "85%",
    });
    expect(await figures(stage.r1, ["k1", "k2", "k3", "k4"])).toEqual([85, 85, 85, 85]);
    expect(await recomputed()).toHaveLength(0);
  });

  it("confirmed: Team 7 plays 5 12 18 22, at 75, and says so", async () => {
    await signInAs("assistant");
    const res = await reworkSideAllowance(team.seven, stage.r1, true);
    expect(res).toEqual({ ok: true, done: `${TAG} Team 7 now plays 75%. 1 card re-scored.` });
    expect(await figures(stage.r1, ["k1", "k2", "k3", "k4"])).toEqual([75, 75, 75, 75]);
    expect(await playing(stage.r1, ["k1", "k2", "k3", "k4"])).toEqual([5, 12, 18, 22]);
  });

  it("only the figure moved: the frozen handicaps, par strokes and instants of Team 7's rows are as they were", async () => {
    const after = await rowsOf(stage.r1, ["k1", "k2", "k3", "k4"]);
    expect(after.map((r) => ({ ...r, frozenAllowance: 0 }))).toEqual(rowsBefore.map((r) => ({ ...r, frozenAllowance: 0 })));
  });

  it("no other side moved: Team 8 still holds 75, 85, 85, 85 and plays what it played", async () => {
    expect(await figures(stage.r1, ["w1", "w2", "w3", "w4"])).toEqual([75, 85, 85, 85]);
    expect(await playing(stage.r1, ["w1", "w2", "w3", "w4"])).toEqual(eightBefore);
  });

  it("no card and no side's start was written (A062's record untouched)", async () => {
    expect(await cardsNow()).toEqual(cardsBefore);
    expect(await startsNow()).toEqual(startsBefore);
  });

  it("Recent changes holds one line: who, the side, both figures, the shape, and the side's card", async () => {
    const lines = await recomputed();
    expect(lines).toHaveLength(1);
    expect(lines[0].actor).toBe(`${TAG} assistant`);
    expect(lines[0].detail).toContain(`Round 1: ${TAG} Team 7’s allowance re-worked 85% → 75% (side of 4 counting 1 ball) after play. 1 card in Round 1 worked out again`);
  });

  it("the line is gone from Team 7's row, and stays on Team 8's", async () => {
    const lines = await sideReworkLinesFor(eventId, stage.r1, true);
    expect(lines[team.seven]).toBeUndefined();
    expect(lines[team.eight]).toBeDefined();
  });

  it("a second press writes nothing and logs nothing", async () => {
    await signInAs("assistant");
    redraws.asked = 0;
    expect(await reworkSideAllowance(team.seven, stage.r1, true)).toEqual({ ok: true, done: REWORK_NOTHING });
    // Pressed on a screen drawn before the first press: it is drawn again, so the old line goes and the words show (M3).
    expect(redraws.asked, "a stale screen was not drawn again").toBeGreaterThan(0);
    expect(await recomputed()).toHaveLength(1);
    expect(await figures(stage.r1, ["k1", "k2", "k3", "k4"])).toEqual([75, 75, 75, 75]);
  });

  it("from now on the side keeps 75: a partner out leaves three at 75 (the line returns), and back in he joins at 75", async () => {
    await signInAs("organizer");
    expect((await removeTeamMember(team.seven, p.k4, true)).ok).toBe(true);
    expect(await figures(stage.r1, ["k1", "k2", "k3"])).toEqual([75, 75, 75]);
    // The row after a REMOVAL: the figure it keeps (never "began at": it began at 85), and when to leave it alone.
    expect((await sideReworkLinesFor(eventId, stage.r1, true))[team.seven]).toEqual({
      line:
        `${TAG} Team 7 keeps 75% in this round. A side of 3 counting 1 ball plays 85%. If these were the side’s players when it started the round, ` +
        "re-work this side’s allowance, even if one of them arrived late. If a partner withdrew or a player was added to the side " +
        "during the round, leave it: the side keeps its figure.",
      offered: true,
    });
    // The question says the press would give the three strokes, and asking writes nothing.
    const asked = await reworkSideAllowance(team.seven, stage.r1);
    expect(asked.needsConfirm).toBe(true);
    expect(asked.headline).toBe(`Re-work ${TAG} Team 7 at 85%?`);
    // A low net pot with money in it in THIS round is named: its net scores move (T5). One with no stake is not.
    const pot = await prisma.sideGame.create({ data: { eventId, stageId: stage.r1, kind: "low-net", buyInCents: 0 }, select: { id: true } });
    try {
      expect((await reworkSideAllowance(team.seven, stage.r1)).says).not.toMatch(/low net/);
      await prisma.sideGame.update({ where: { id: pot.id }, data: { buyInCents: 500 } });
      expect((await reworkSideAllowance(team.seven, stage.r1)).says).toMatch(/The board will change\. The low net pot in this round is worked on net scores, so who it pays may change too\. This gives the side more strokes\./);
    } finally {
      await prisma.sideGame.delete({ where: { id: pot.id } });
    }
    expect(asked.says).toMatch(/The board will change\. This gives the side more strokes\. A side that lost a partner during the round keeps its figure\.$/);
    expect(await figures(stage.r1, ["k1", "k2", "k3"])).toEqual([75, 75, 75]);
    const back = await addTeamMember(team.seven, p.k4);
    expect(back.ok, JSON.stringify(back)).toBe(true);
    expect(await figures(stage.r1, ["k1", "k2", "k3", "k4"])).toEqual([75, 75, 75, 75]);
    expect((await sideReworkLinesFor(eventId, stage.r1, true))[team.seven]).toBeUndefined();
  });
});

describe("the mixed side and the pair", () => {
  it("Team 8, holding 75 and 85, is re-worked to one figure: every member at 75", async () => {
    await signInAs("organizer");
    // Two members of staff press at once: one writes, the other is told there is nothing left, and each screen redraws.
    redraws.asked = 0;
    const logged = (await recomputed()).length;
    const both = await Promise.all([reworkSideAllowance(team.eight, stage.r1, true), reworkSideAllowance(team.eight, stage.r1, true)]);
    expect(both.map((r) => r.done).sort()).toEqual([REWORK_NOTHING, `${TAG} Team 8 now plays 75%. 1 card re-scored.`].sort());
    expect(both.every((r) => r.ok)).toBe(true);
    expect(redraws.asked).toBeGreaterThanOrEqual(2);
    expect((await recomputed()).length, "two presses at once logged twice").toBe(logged + 1);
    expect(await figures(stage.r1, ["w1", "w2", "w3", "w4"])).toEqual([75, 75, 75, 75]);
    expect(await playing(stage.r1, ["w1", "w2", "w3", "w4"])).toEqual([5, 12, 17, 22]);
  });

  it("Pair 9 in Round 2, counting both: 6 and 19 become 7 and 23, and Round 1 is untouched", async () => {
    await signInAs("organizer");
    const r1 = await rowsOf(stage.r1, ["q1", "q2"]);
    expect(await playing(stage.r2, ["q1", "q2"])).toEqual([6, 19]);
    // The press GIVES strokes here (85 to 100), so the question says so, after a join as after a removal.
    expect((await reworkSideAllowance(team.pair, stage.r2)).says).toMatch(new RegExp(`The board will change\\. ${REWORK_GIVES_STROKES}$`));
    const res = await reworkSideAllowance(team.pair, stage.r2, true);
    expect(res).toEqual({ ok: true, done: `${TAG} Pair 9 now plays 100%. 1 card re-scored.` });
    expect(await figures(stage.r2, ["q1", "q2"])).toEqual([100, 100]);
    expect(await playing(stage.r2, ["q1", "q2"])).toEqual([7, 23]);
    expect(await rowsOf(stage.r1, ["q1", "q2"])).toEqual(r1);
  });
});

describe("the rounds the first design left out (PE review of #1748, M4 and M5)", () => {
  it("a round frozen with no result left in it: not asked, written, and recorded, with no card said to be re-scored", async () => {
    await signInAs("assistant");
    expect(await prisma.teamScorecard.count({ where: { eventId, stageId: stage.r4 } })).toBe(0);
    expect(await prisma.scorecard.count({ where: { eventId, stageId: stage.r4 } })).toBe(0);
    const logged = (await recomputed()).length;
    expect(await reworkSideAllowance(team.cleared, stage.r4)).toEqual({ ok: true, done: `${TAG} Team 12 now plays 75%.` });
    expect(await figures(stage.r4, ["k1", "k2", "k3", "k4"])).toEqual([75, 75, 75, 75]);
    const lines = await recomputed();
    expect(lines, "frozen figures were rewritten with no line in Recent changes").toHaveLength(logged + 1);
    expect(lines[lines.length - 1].actor).toBe(`${TAG} assistant`);
    expect(lines[lines.length - 1].detail).toBe(`Round 4: ${TAG} Team 12’s allowance re-worked 85% → 75% (side of 4 counting 1 ball)`);
  });

  it("the case #1726 was merged on condition of: its own member's card emptied, a card entered before joining still held", async () => {
    await signInAs("organizer");
    // Team 13 began as a three on k1's card; k4 joins with the card he returned before he was on any side.
    const joined = await addTeamMember(team.late, p.k4);
    expect(joined.ok, JSON.stringify(joined)).toBe(true);
    expect(joined.keptFigure).toBe(`${TAG} Team 13 keeps 85% in this round. A side of 4 counting 1 ball plays 75%.`);
    const start = async () => (await startsNow()).find((s) => s.teamId === team.late && s.stageId === stage.r5);
    const began = (await start())?.beganAt;
    expect(began, "the side had not begun").toBeInstanceOf(Date);
    // k1's card is emptied. The side still holds k4's, so it keeps its start, and its figure is the committee's to settle.
    await cardFor(stage.r5, "Best Ball", team.late, p.k1, null);
    expect((await start())?.beganAt).toEqual(began);
    expect(await figures(stage.r5, ["k1", "k2", "k3", "k4"])).toEqual([85, 85, 85, 85]);
    expect((await sideReworkLinesFor(eventId, stage.r5, true))[team.late]?.offered, "no way out for the side left begun").toBe(true);

    const [starts, cards] = [await startsNow(), await cardsNow()];
    const asked = await reworkSideAllowance(team.late, stage.r5);
    // One card is in for the side: k4's. k1's emptied one is not counted.
    expect(asked).toMatchObject({ needsConfirm: true, cards: 1 });
    expect(await reworkSideAllowance(team.late, stage.r5, true)).toEqual({ ok: true, done: `${TAG} Team 13 now plays 75%. 1 card re-scored.` });
    expect(await figures(stage.r5, ["k1", "k2", "k3", "k4"])).toEqual([75, 75, 75, 75]);
    expect(await playing(stage.r5, ["k1", "k2", "k3", "k4"])).toEqual([5, 12, 17, 22]);
    expect(await startsNow(), "the re-work wrote a side's start").toEqual(starts);
    expect(await cardsNow(), "the re-work wrote a card").toEqual(cards);
  });

  it("a tournament-wide side in two Best Ball rounds: only the round named moves", async () => {
    await signInAs("assistant");
    const FOUR = ["w1", "w2", "w3", "w4"];
    const [cards, starts] = [await cardsNow(), await startsNow()];
    const seven = await rowsOf(stage.r7, FOUR);
    expect(await playing(stage.r6, FOUR)).toEqual([6, 13, 19, 24]);
    expect(await reworkSideAllowance(team.wide, stage.r6, true)).toEqual({ ok: true, done: `${TAG} Team 14 now plays 75%. 1 card re-scored.` });
    expect(await playing(stage.r6, FOUR)).toEqual([5, 12, 17, 22]);
    expect(await rowsOf(stage.r7, FOUR), "the other round moved").toEqual(seven);
    expect(await playing(stage.r7, FOUR)).toEqual([6, 13, 19, 24]);
    // And Round 7's row still offers its own press.
    expect((await sideReworkLinesFor(eventId, stage.r7, true))[team.wide]?.offered).toBe(true);
    expect((await sideReworkLinesFor(eventId, stage.r6, true))[team.wide]).toBeUndefined();
    expect(await cardsNow()).toEqual(cards);
    expect(await startsNow()).toEqual(starts);
  });
});
