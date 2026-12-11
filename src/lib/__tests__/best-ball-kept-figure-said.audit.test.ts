import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A BEST BALL SIDE THAT HAS BEGUN AND KEEPS ITS FIGURE IS SAID AS THE FIGURE IT PLAYS — ON REAL ROWS
 * (Golf Pro check of 10 Dec 2026, owed item 1).
 *
 * golfpro-f1515-1: a side's figure is fixed by the shape it began in. Team 7 began the round as a THREE (85, club
 * convention: Appendix C has no row for a side of three) and returned a card; the committee then adds a fourth.
 * The side has begun, so the fourth joins at 85 and nobody is re-priced. A four counting one would be Appendix C's
 * 75, but Team 7 does not play 75 and nothing may say it does:
 *
 *   - the join (`addTeamMember`) says so in ONE line, with no press: the side, the figure it keeps, the shape's;
 *   - the printed card and the report (`teamAllowanceShort` of `bestBallSheetFacts`) name the kept figure as kept.
 *
 * THE ARITHMETIC, by a route the code does not take. The field is unrated, so the decimal index IS the unrounded
 * Course Handicap; the allowance is taken of it and rounded once, half up (6.2a). In whole numbers: tenths x
 * percent is an exact count of thousandths of a stroke, and floor((tenths x pct + 500) / 1000) rounds half up.
 *
 *            index   75%              85%
 *     #1     12.4    9.300  -> 9      10.540 -> 11
 *     #2     18.7    14.025 -> 14     15.895 -> 16
 *     #3      5.2    3.900  -> 4      4.420  -> 4
 *     #4     22.0    16.500 -> 17     18.700 -> 19
 *
 * Team 7 after the join plays 11, 16, 4, 19 (85); a four drawn whole plays 9, 14, 4, 17 (75).
 *
 * THE CONTROL: a side made up after the round froze and not yet played has not begun; it is priced at its shape at
 * every join (`figureAfterSideChange`), so no join of it has anything to say.
 *
 * NEEDS A060 (`RoundHandicap.frozenAllowance`), A061 (`Stage.bestBallAtChange`) and A062 (`SideInRound`) applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/best-ball-kept-figure-said.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addTeamMember } from "@/app/actions/teams";
import { bestBallSheetFacts, freezeRoundHandicaps, roundHandicapsFor } from "@/lib/services/round-handicap";
import { teamsForStage } from "@/lib/services/teams";
import { teamAllowanceShort } from "@/lib/round-allowance";
import { cardOfRow, scoreWrite } from "@/lib/services/side-in-round";

const prisma = new PrismaClient();
const TAG = "zz-audit-kept-figure";
const at = (who: string) => `${TAG}.${who}@example.invalid`;

const INDEX_TENTHS = [124, 187, 52, 220];
/** Rule 6.2a in whole numbers: the allowance of the unrounded figure, rounded once, half up. */
const byHand = (pct: number) => INDEX_TENTHS.map((t) => Math.floor((t * pct + 500) / 1000));

let eventId = "";
let stageId = "";
let staffId = "";
const p: Record<string, string> = {};
const team: Record<string, string> = {};
const STAGE = { format: "Best Ball", type: "Stroke Play Round", countBest: 1, handicapAllowance: 0 };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const allowances = async (keys: string[]) => {
  const list = await roundHandicapsFor(eventId, stageId);
  return keys.map((k) => list.find((r) => r.playerId === p[k])!.allowance);
};
const playing = async (teamId: string) =>
  (await teamsForStage(eventId, stageId, "Best Ball", 0, 18, [])).find((t) => t.id === teamId)!.members.map((m) => m.playing);

beforeAll(async () => {
  await cleanup();
  const orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } })).id;
  staffId = (await prisma.user.create({ data: { email: at("staff"), name: `${TAG} Staff`, password: "x", emailVerifiedAt: new Date() } })).id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} fourball open`,
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${process.pid}-${Date.now()}`,
        format: "stroke",
        status: "draft",
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId, email: at("staff"), name: `${TAG} Staff`, role: "assistant" } });

  // k: Team 7 (began as k1-k3, k4 joins); w: a four drawn whole; l: a side made up after the freeze.
  let seed = 0;
  for (const prefix of ["k", "w", "l"]) {
    for (let i = 0; i < 4; i += 1) {
      seed += 1;
      const key = `${prefix}${i + 1}`;
      p[key] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${key}`, email: at(key), handicap: INDEX_TENTHS[i] / 10, seed, status: "confirmed" } })).id;
    }
  }
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, scoringBasis: "net", holes: 18, ...STAGE } })).id;

  team.k = (await prisma.team.create({ data: { eventId, stageId, name: `${TAG} Team 7`, seed: 1 } })).id;
  await prisma.teamMember.createMany({ data: [1, 2, 3].map((i) => ({ teamId: team.k, playerId: p[`k${i}`], position: i - 1 })) });
  team.w = (await prisma.team.create({ data: { eventId, stageId, name: `${TAG} Team 8`, seed: 2 } })).id;
  await prisma.teamMember.createMany({ data: [1, 2, 3, 4].map((i) => ({ teamId: team.w, playerId: p[`w${i}`], position: i - 1 })) });

  // Team 7 is out as a three: its cards are in, so the round FREEZES (the freeze a card makes, called as it calls it).
  // Each card goes through the one wrap of a card write (`scoreWrite`), as every save path does, so Team 7 has
  // BEGUN by the record (`SideInRound.beganAt`) as well as by its cards: a fixture writing past the wrap would
  // leave a side with cards and no start, which no save can make.
  const fives = new Array<number | null>(18).fill(5);
  for (const i of [1, 2, 3]) {
    const key = { stageId_matchId_teamId_playerId: { stageId, matchId: "", teamId: team.k, playerId: p[`k${i}`] } };
    await scoreWrite(
      eventId,
      { id: stageId, format: STAGE.format },
      { teamId: team.k, playerIds: [p[`k${i}`]], card: fives, before: async (db) => cardOfRow(await db.teamScorecard.findUnique({ where: key, select: { strokes: true } })) },
      async (db) => ({
        landed: true,
        result: await db.teamScorecard.upsert({
          where: key,
          update: { strokes: JSON.stringify(fives) },
          create: { eventId, stageId, matchId: "", teamId: team.k, playerId: p[`k${i}`], strokes: JSON.stringify(fives) },
        }),
      }),
    );
  }
  await freezeRoundHandicaps(eventId, stageId);

  jar.clear();
  await createSession(staffId);
  await setActiveEvent(eventId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the round as it froze", () => {
  it("Team 7 began the round by the record (its first card stamped it), and Team 8, with no card, did not", async () => {
    const rows = await prisma.sideInRound.findMany({ where: { eventId, stageId }, select: { teamId: true, beganAt: true } });
    expect(rows.find((r) => r.teamId === team.k)?.beganAt, "Team 7's cards were seeded past scoreWrite: no start recorded").not.toBeNull();
    expect(rows.find((r) => r.teamId === team.w)?.beganAt ?? null).toBeNull();
  });

  it("Team 7, a three, froze at 85 (club convention); Team 8, a four, at Appendix C's 75: 9, 14, 4, 17", async () => {
    expect(await allowances(["k1", "k2", "k3"])).toEqual([85, 85, 85]);
    expect(await allowances(["w1", "w2", "w3", "w4"])).toEqual([75, 75, 75, 75]);
    expect(byHand(75)).toEqual([9, 14, 4, 17]);
    expect(await playing(team.w)).toEqual(byHand(75));
  });
});

describe("a fourth joins Team 7, which has begun", () => {
  let said: string | undefined;
  beforeAll(async () => {
    const res = await addTeamMember(team.k, p.k4);
    expect(res.ok, JSON.stringify(res)).toBe(true);
    said = res.keptFigure;
  });

  it("the side keeps 85 and nobody is re-priced: 11, 16, 4, 19", async () => {
    expect(await allowances(["k1", "k2", "k3", "k4"])).toEqual([85, 85, 85, 85]);
    expect(byHand(85)).toEqual([11, 16, 4, 19]);
    expect(await playing(team.k)).toEqual(byHand(85));
  });

  it("the join says so in one line: the side, the figure it keeps, and the four's", () => {
    expect(said).toBe(`${TAG} Team 7 keeps 85%, the figure it began the round at. A side of 4 counting 1 ball plays 75%.`);
    expect(said).not.toMatch(/\n/);
  });

  it("the printed card and the report name 85 as kept, never 75 for Team 7", async () => {
    const facts = await bestBallSheetFacts(eventId, { id: stageId, ...STAGE });
    expect(teamAllowanceShort(STAGE, facts)).toBe("75% for sides of 4, 85% kept by a side of 4");
  });
});

describe("CONTROL: a side made up after the freeze, not yet played, has nothing to say", () => {
  it("each join prices it at its shape, ending at 75 (9, 14, 4, 17), and no join carries the line", async () => {
    team.l = (await prisma.team.create({ data: { eventId, stageId, name: `${TAG} Team 9`, seed: 3 } })).id;
    for (const key of ["l1", "l2", "l3", "l4"]) {
      const res = await addTeamMember(team.l, p[key]);
      expect(res.ok, JSON.stringify(res)).toBe(true);
      expect(res.keptFigure, key).toBeUndefined();
    }
    expect(await allowances(["l1", "l2", "l3", "l4"])).toEqual([75, 75, 75, 75]);
    expect(await playing(team.l)).toEqual(byHand(75));
  });
});
