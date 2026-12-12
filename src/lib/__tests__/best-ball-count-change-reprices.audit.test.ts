import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/** One browser's cookie jar, so a console session round-trips for real. */
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => { const value = jar.get(name); return value === undefined ? undefined : { name, value }; },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { setStageCountBest } from "@/app/actions/teams";
import { bestBallSheetFacts, freezeRoundHandicaps } from "../services/round-handicap";
import { teamsForStage } from "../services/teams";
import { teamAllowanceWords } from "../round-allowance";

/**
 * A BEST BALL ROUND'S COUNT CHANGED AFTER ITS FIRST CARD RE-PRICES EVERY BALL, ON REAL ROWS (Golf Product Lead
 * ruling, point 5, 9 Dec 2026; with the second read's point 6).
 *
 * `matrix-best-ball-count-change.test.ts` holds the arithmetic to Appendix C. This presses the action as the
 * secretary would (`setStageCountBest`, through a real console session) and reads what every screen reads: the
 * frozen rows, the Teams screen and the board (`teamsForStage`), the rules sheet (`bestBallSheetFacts` and
 * `teamAllowanceWords`) and Recent changes.
 *
 * The field is unrated on purpose: with no tees the index IS the exact course handicap, so every figure below is
 * worked by hand from the decimal index, the percentage taken of it and rounded once (.5 up):
 *
 *            index   75%              85%              100%
 *     A1      9.6    7.2    -> 7      8.16   -> 8
 *     A2     15.3    11.475 -> 11     13.005 -> 13
 *     A3     20.8    15.6   -> 16     17.68  -> 18
 *     A4     26.4    19.8   -> 20     22.44  -> 22
 *     B1      7.7                     6.545  -> 7      8
 *     B2     13.9                     11.815 -> 12     14
 *     B3     24.6                     20.91  -> 21     25
 *     C1     11.2                     9.52   -> 10     11
 *     C2     19.4                     16.49  -> 16     19
 *
 * Best 1: a four 75 (the Rules), a three 85 and a pair 85. Best 2: a four 85 (the Rules), a three 85 (convention),
 * a pair 100 (convention, both balls count).
 *
 * NEEDS MIGRATIONS A060 (`RoundHandicap.frozenAllowance`) and A061 (`Stage.bestBallAtChange`) applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/best-ball-count-change-reprices.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-COUNT-REPRICE";
const LABEL = "Saturday best ball";

let eventId = "";
const stage: Record<string, string> = {};
const team: Record<string, string> = {};
const player: Record<string, string> = {};
const INDEX: Record<string, number> = {
  a1: 9.6, a2: 15.3, a3: 20.8, a4: 26.4,
  b1: 7.7, b2: 13.9, b3: 24.6,
  c1: 11.2, c2: 19.4,
  d1: 9.6, d2: 15.3, d3: 20.8, d4: 26.4,
  e1: 9.6, e2: 15.3, e3: 20.8, e4: 26.4,
};
const PARS = new Array(18).fill(4);

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
}

async function asOrganizer() {
  const email = `${TAG.toLowerCase()}-org-${Date.now()}@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: `${TAG} Org`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.account.create({ data: { eventId, email, name: `${TAG} Org`, role: "admin" } });
  jar.clear();
  await createSession(user.id);
  // createSession clears the active-event cookie, so this comes second.
  await setActiveEvent(eventId);
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open`,
      dates: "", course: "Home", city: "", address: "", regDeadline: "",
      status: "draft",
      shareToken: `${TAG}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;

  let seed = 0;
  for (const [who, index] of Object.entries(INDEX)) {
    seed += 1;
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), seed, status: "confirmed", handicap: index },
    });
    player[who] = p.id;
  }

  // "main": a four, a three and a pair at best 1. "committee": a four under the committee's 80%. "short": a four
  // that will lose a partner after its first card.
  const round = async (key: string, position: number, description: string, handicapAllowance = 0) => {
    const s = await prisma.stage.create({
      data: { eventId, position, description, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest: 1, handicapAllowance },
    });
    stage[key] = s.id;
  };
  await round("main", 0, LABEL);
  await round("committee", 1, "Committee round", 80);
  await round("short", 2, "Short side round");

  const draw = async (key: string, stageKey: string, members: string[]) => {
    const t = await prisma.team.create({ data: { eventId, stageId: stage[stageKey], name: `${TAG} ${key}`, seed: 1 } });
    await prisma.teamMember.createMany({ data: members.map((m, i) => ({ teamId: t.id, playerId: player[m], position: i })) });
    team[key] = t.id;
    // Every ball's card is in: a five on every hole.
    await prisma.teamScorecard.createMany({
      data: members.map((m) => ({ eventId, stageId: stage[stageKey], teamId: t.id, playerId: player[m], strokes: JSON.stringify(new Array(18).fill(5)) })),
    });
  };
  await draw("A", "main", ["a1", "a2", "a3", "a4"]);
  await draw("B", "main", ["b1", "b2", "b3"]);
  await draw("C", "main", ["c1", "c2"]);
  await draw("D", "committee", ["d1", "d2", "d3", "d4"]);
  await draw("E", "short", ["e1", "e2", "e3", "e4"]);

  // The first card froze each round, as the card write does.
  for (const key of ["main", "committee", "short"]) await freezeRoundHandicaps(eventId, stage[key]);
  await asOrganizer();
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const figures = async (stageKey: string) =>
  Object.fromEntries(
    (await prisma.roundHandicap.findMany({ where: { stageId: stage[stageKey] }, select: { playerId: true, frozenAllowance: true } })).map((r) => [
      Object.keys(player).find((k) => player[k] === r.playerId),
      r.frozenAllowance,
    ]),
  );

/**
 * The rest of the event's field in "main": the freeze writes a row for every player of the event, not only the
 * round's sides, and a player on no side of the round is frozen at the round's recommendation (85 at stroke play,
 * `allowancesToFreeze`). The re-price gives him the same (`repriceWrites`), at any count: nobody's side moved.
 */
const OFF_SIDE = { d1: 85, d2: 85, d3: 85, d4: 85, e1: 85, e2: 85, e3: 85, e4: 85 };

const playing = async (stageKey: string, teamKey: string) => {
  const own = await prisma.stage.findUniqueOrThrow({ where: { id: stage[stageKey] }, select: { handicapAllowance: true } });
  const teams = await teamsForStage(eventId, stage[stageKey], "Best Ball", own.handicapAllowance, 18, [], null);
  return teams.find((t) => t.id === team[teamKey])!.members.map((m) => m.playing);
};

const sheet = async (stageKey: string) => {
  const s = await prisma.stage.findUniqueOrThrow({ where: { id: stage[stageKey] } });
  return teamAllowanceWords(s, await bestBallSheetFacts(eventId, s));
};

describe("a four, a three and a pair frozen at best 1", () => {
  it("CONTROL: the freeze wrote 75 for the four, 85 for the three and the pair; they play 7 11 16 20, 7 12 21, 10 16", async () => {
    expect(await figures("main")).toEqual({ a1: 75, a2: 75, a3: 75, a4: 75, b1: 85, b2: 85, b3: 85, c1: 85, c2: 85, ...OFF_SIDE });
    expect(await playing("main", "A")).toEqual([7, 11, 16, 20]);
    expect(await playing("main", "B")).toEqual([7, 12, 21]);
    expect(await playing("main", "C")).toEqual([10, 16]);
  });

  it("best 2 is asked first, naming both figures for each size of side, and nothing is written", async () => {
    const res = await setStageCountBest(stage.main, 2);
    expect(res).toMatchObject({
      ok: false,
      needsConfirm: true,
      cards: 9,
      headline: "Count best 2 instead of best 1?",
      says:
        `9 cards are in. Every card in ${LABEL} will be re-scored with 2 balls counting, and handicaps move from 75% to 85% for sides of 4 (the Rules' figure), stay at 85% for sides of 3 (club convention) and move from 85% to 100% for sides of 2 (club convention). The board will change.`,
      confirmLabel: "Change and re-score",
      keepLabel: "best 1",
    });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: stage.main } })).countBest, "asked and wrote anyway").toBe(1);
    expect(await figures("main")).toMatchObject({ a1: 75, c1: 85 });
  });

  it("confirmed: every ball in the round is re-priced; the four plays 85 (8 13 18 22), the three 85 (7 12 21), the pair 100 (11 19)", async () => {
    const res = await setStageCountBest(stage.main, 2, true);
    expect(res).toEqual({ ok: true, done: `${LABEL} now counts best 2. 9 cards re-scored at 85% for sides of 4, 85% for sides of 3 and 100% for sides of 2.` });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: stage.main } })).countBest).toBe(2);
    expect(await figures("main")).toEqual({ a1: 85, a2: 85, a3: 85, a4: 85, b1: 85, b2: 85, b3: 85, c1: 100, c2: 100, ...OFF_SIDE });
    expect(await playing("main", "A")).toEqual([8, 13, 18, 22]);
    expect(await playing("main", "B")).toEqual([7, 12, 21]);
    expect(await playing("main", "C")).toEqual([11, 19]);
  });

  it("the rules sheet states the figures the balls now play", async () => {
    expect(await sheet("main")).toBe("Of each player's handicap. Sides of 2: 100%, club convention. Sides of 3: 85%, club convention. Sides of 4: 85%, the Rules' figure.");
  });

  it("the committee's record holds who, the old count and figure, and the new", async () => {
    const line = await prisma.auditLog.findFirst({ where: { eventId, action: "round.recomputed" }, orderBy: { createdAt: "desc" } });
    expect(line?.actor).toBe(`${TAG} Org`);
    expect(line?.detail).toContain(`${LABEL}: count best 1 → best 2; handicaps 75% → 85% for sides of 4, 85% → 85% for sides of 3, 85% → 100% for sides of 2 after play.`);
  });

  it("changed back to best 1: every ball plays its first figure again", async () => {
    expect(await setStageCountBest(stage.main, 1)).toMatchObject({ ok: false, needsConfirm: true });
    expect((await setStageCountBest(stage.main, 1, true)).ok).toBe(true);
    expect(await figures("main")).toEqual({ a1: 75, a2: 75, a3: 75, a4: 75, b1: 85, b2: 85, b3: 85, c1: 85, c2: 85, ...OFF_SIDE });
    expect(await playing("main", "A")).toEqual([7, 11, 16, 20]);
    expect(await playing("main", "C")).toEqual([10, 16]);
  });

  it("a finished round is refused in words, even when told, and nothing is written", async () => {
    await prisma.stage.update({ where: { id: stage.main }, data: { closedAt: new Date() } });
    try {
      for (const force of [false, true]) {
        expect(await setStageCountBest(stage.main, 2, force)).toEqual({
          ok: false,
          error: `${LABEL} is finished, so its count cannot change. Untick “This round is finished” on ${LABEL} first.`,
        });
      }
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: stage.main } })).countBest).toBe(1);
      expect(await figures("main")).toMatchObject({ a1: 75, c1: 85 });
    } finally {
      await prisma.stage.update({ where: { id: stage.main }, data: { closedAt: null } });
    }
  });
});

describe("a committee's own figure", () => {
  it("80% before and after; the confirm says so", async () => {
    // A four at 80%, by hand: 7.68 -> 8, 12.24 -> 12, 16.64 -> 17, 21.12 -> 21.
    expect(await playing("committee", "D")).toEqual([8, 12, 17, 21]);
    const asked = await setStageCountBest(stage.committee, 2);
    expect(asked.says).toBe("4 cards are in. Every card in Committee round will be re-scored with 2 balls counting. Handicaps stay at 80%, the figure you set. The board will change.");
    expect((await setStageCountBest(stage.committee, 2, true)).ok).toBe(true);
    expect(await playing("committee", "D")).toEqual([8, 12, 17, 21]);
  });
});

describe("point 6: a four that loses a partner after its first card", () => {
  it("keeps 75% and the sheet says so, not the three's 85%", async () => {
    await prisma.teamMember.deleteMany({ where: { teamId: team.E, playerId: player.e4 } });
    expect(await playing("short", "E")).toEqual([7, 11, 16]);
    expect(await sheet("short")).toBe("Of each player's handicap. Sides of 3: 75%, the figure this side keeps.");
  });

  it("a change of count re-prices it as the three it now is: best 2, 85% (8 13 18)", async () => {
    expect((await setStageCountBest(stage.short, 2, true)).ok).toBe(true);
    expect(await figures("short")).toMatchObject({ e1: 85, e2: 85, e3: 85 });
    expect(await playing("short", "E")).toEqual([8, 13, 18]);
    expect(await sheet("short")).toBe("Of each player's handicap. Sides of 3: 85%, club convention.");
  });
});

/**
 * LAUNCHED, WITH NO COMMITTEE CORRECTION OPEN (Golf Product Lead ruling, 10 Dec 2026, "a Best Ball count under the
 * 'rounds' lock"). An event is launched before its first score, so "cards are in" and "launched" are the same moment:
 * a Best Ball count follows its allowance out of the launch lock and reaches the confirm above, as the Organizer and as
 * an assistant alike. A Four-Ball's count stays under the lock (the control); completion refuses both, with Reopen.
 *
 * A fresh four ("live", cards in, frozen at best 1: 7 11 16 20 at 75%, as the CONTROL above works them), a Best Ball
 * round with no cards ("unplayed") and a Four-Ball round ("fourBall"), added after the draft walk above is done.
 */
describe("launched, no correction open: a Best Ball count asks first, like its allowance", () => {
  const LIVE = (what: string) => `Locked because the tournament is live. Make a committee correction to ${what}.`;
  const LIVE_LABEL = "Sunday best ball";

  async function asStaff(role: "admin" | "assistant", name: string) {
    const email = `${TAG.toLowerCase()}-${role}-${Date.now()}@example.invalid`;
    const user = await prisma.user.create({ data: { email, name: `${TAG} ${name}`, password: "x", emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId, email, name: `${TAG} ${name}`, role } });
    jar.clear();
    await createSession(user.id);
    await setActiveEvent(eventId);
  }

  beforeAll(async () => {
    const make = async (key: string, position: number, description: string, format: string) => {
      const s = await prisma.stage.create({
        data: { eventId, position, description, type: "Stroke Play Round", format, scoringBasis: "net", holes: 18, countBest: 1, handicapAllowance: 0 },
      });
      stage[key] = s.id;
    };
    await make("live", 3, LIVE_LABEL, "Best Ball");
    await make("unplayed", 4, "Monday best ball", "Best Ball");
    await make("fourBall", 5, "Tuesday four-ball", "Four-Ball");
    const members: string[] = [];
    for (const [who, index] of [["f1", 9.6], ["f2", 15.3], ["f3", 20.8], ["f4", 26.4]] as const) {
      const p = await prisma.player.create({
        data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), seed: 100 + members.length, status: "confirmed", handicap: index },
      });
      player[who] = p.id;
      members.push(who);
    }
    const t = await prisma.team.create({ data: { eventId, stageId: stage.live, name: `${TAG} F`, seed: 1 } });
    await prisma.teamMember.createMany({ data: members.map((m, i) => ({ teamId: t.id, playerId: player[m], position: i })) });
    team.F = t.id;
    await prisma.teamScorecard.createMany({
      data: members.map((m) => ({ eventId, stageId: stage.live, teamId: t.id, playerId: player[m], strokes: JSON.stringify(new Array(18).fill(5)) })),
    });
    await freezeRoundHandicaps(eventId, stage.live);
    // Launched, as `launchTournament` leaves it; no committee correction open on any scope.
    await prisma.event.update({ where: { id: eventId }, data: { status: "live", correctionScope: null, correctionReason: null, correctionBy: null, correctionUntil: null } });
    await asStaff("admin", "Live Org");
  });

  const count = async (key: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stage[key] }, select: { countBest: true } })).countBest;

  /**
   * The rest of the event's field in "live", as `OFF_SIDE` is in "main": the freeze writes a row for every player of the
   * event, and the seventeen players drawn only in the earlier rounds (e4 included: he left side E, not the event) are
   * on no side here, frozen at the round's recommendation (85 at stroke play) and re-priced to the same at any count.
   */
  const LIVE_OFF_SIDE = {
    a1: 85, a2: 85, a3: 85, a4: 85, b1: 85, b2: 85, b3: 85, c1: 85, c2: 85,
    d1: 85, d2: 85, d3: 85, d4: 85, e1: 85, e2: 85, e3: 85, e4: 85,
  };

  it("CONTROL: launched, no correction open; the four is frozen at 75% and plays 7 11 16 20", async () => {
    const ev = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true, correctionScope: true } });
    expect(ev).toEqual({ status: "live", correctionScope: null });
    expect(await figures("live")).toEqual({ f1: 75, f2: 75, f3: 75, f4: 75, ...LIVE_OFF_SIDE });
    expect(await playing("live", "F")).toEqual([7, 11, 16, 20]);
  });

  it("CONTROL: a launched Four-Ball still refuses its count with the live sentence, even when told, and writes nothing", async () => {
    expect(await setStageCountBest(stage.fourBall, 2, true)).toEqual({
      ok: false,
      error: LIVE("change how many scores count"),
      lock: expect.objectContaining({ scope: "rounds", by: "launch", correctable: true }),
    });
    expect(await count("fourBall")).toBe(1);
  });

  it("as the Organizer: the count is asked first (no launch sentence); confirmed, every ball plays 85% and Recent changes holds the line", async () => {
    const asked = await setStageCountBest(stage.live, 2);
    expect(asked).toMatchObject({ ok: false, needsConfirm: true, cards: 4, headline: "Count best 2 instead of best 1?", confirmLabel: "Change and re-score" });
    expect(asked.error, "the launch lock answered").toBeUndefined();
    expect(await count("live"), "asked and wrote anyway").toBe(1);
    expect(await setStageCountBest(stage.live, 2, true)).toEqual({ ok: true, done: `${LIVE_LABEL} now counts best 2. 4 cards re-scored at 85%.` });
    expect(await count("live")).toBe(2);
    expect(await figures("live")).toEqual({ f1: 85, f2: 85, f3: 85, f4: 85, ...LIVE_OFF_SIDE });
    expect(await playing("live", "F")).toEqual([8, 13, 18, 22]);
    const line = await prisma.auditLog.findFirst({ where: { eventId, action: "round.recomputed" }, orderBy: { createdAt: "desc" } });
    expect(line?.actor).toBe(`${TAG} Live Org`);
    expect(line?.detail).toContain(`${LIVE_LABEL}: count best 1 → best 2; handicaps 75% → 85% for sides of 4 after play.`);
  });

  it("as an assistant: the same confirm and the same result, with no 'Ask the Organizer'", async () => {
    await asStaff("assistant", "Live Assistant");
    const asked = await setStageCountBest(stage.live, 1);
    expect(asked).toMatchObject({ ok: false, needsConfirm: true, cards: 4, headline: "Count best 1 instead of best 2?" });
    expect(JSON.stringify(asked)).not.toContain("Ask the Organizer");
    expect((await setStageCountBest(stage.live, 1, true)).ok).toBe(true);
    expect(await count("live")).toBe(1);
    expect(await figures("live")).toEqual({ f1: 75, f2: 75, f3: 75, f4: 75, ...LIVE_OFF_SIDE });
    expect(await playing("live", "F")).toEqual([7, 11, 16, 20]);
    const line = await prisma.auditLog.findFirst({ where: { eventId, action: "round.recomputed" }, orderBy: { createdAt: "desc" } });
    expect(line?.actor).toBe(`${TAG} Live Assistant`);
  });

  it("a launched Best Ball round with no cards changes its count on one press, like its allowance", async () => {
    expect(await setStageCountBest(stage.unplayed, 2)).toEqual({ ok: true });
    expect(await count("unplayed")).toBe(2);
  });

  it("completed: refused with the completed sentence, Reopen to the Organizer and 'Ask the Organizer' to an assistant; nothing written", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed" } });
    try {
      const completed = "Locked because the tournament is completed.";
      expect(await setStageCountBest(stage.live, 2, true)).toMatchObject({
        ok: false,
        error: `${completed} Ask the Organizer to reopen it on the dashboard to change how many scores count.`,
        lock: { scope: "rounds", by: "completed" },
      });
      await asStaff("admin", "Live Org Again");
      expect(await setStageCountBest(stage.live, 2, true)).toMatchObject({
        ok: false,
        error: `${completed} Reopen it on the dashboard to change how many scores count.`,
      });
      expect(await count("live")).toBe(1);
      expect(await figures("live")).toEqual({ f1: 75, f2: 75, f3: 75, f4: 75, ...LIVE_OFF_SIDE });
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    }
  });
});
