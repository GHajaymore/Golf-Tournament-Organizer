import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A BEST BALL SIDE IS STAMPED AT ITS OWN FIRST SCORE (A062 slice 1, GPL ruling 10 Dec 2026; PE design section 2).
 *
 * A side has begun a round when a hole score is saved in that round for one of its members WHILE HE IS ON THE
 * SIDE (or on the side's own card). Nothing else starts it. Slice 1 RECORDS that instant (`SideInRound.beganAt`)
 * through the one wrap of every card write (`scoreWrite`), and what the round's first freeze saw
 * (`thereAtFreeze`); no figure reads either yet. Real rows, through the real save paths (`writeScorecard`, the
 * membership writer, the whole-round clear), on a zz- club:
 *
 *   - a score for a player on no side stamps nothing; the first freeze records the sides that had a member;
 *   - a score for a member stamps his side, once: a later save never moves the instant;
 *   - an empty save, a refused compare-and-swap, and a round in another format stamp nothing;
 *   - a card entered BEFORE he was put on the side does not start it; his first save after does;
 *   - two first saves at once leave one row;
 *   - a partner card filed under a side he has left stamps nothing; a side's own card stamps it;
 *   - a side emptied starts again (a removal, and a join that leaves the joiner alone after his old partner's
 *     entry was deleted); the committee's whole-round clear removes every stamp of the round.
 *
 * NEEDS A062 applied (CI's fresh database has it; the development database has it once the main session
 * applies it after the merge).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-side-is-stamped-at-its-first-score.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-side-stamp";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { scoreWrite } = await import("@/lib/services/side-in-round");
const { joinerTakesSideFigure, sideLostAMember } = await import("@/lib/services/round-handicap");
const { clearRoundScores } = await import("@/app/actions/tournament");
const { DEFAULT_SETTINGS } = await import("@/lib/tournament-settings");
const { correctionColumns } = await import("./correction-fixture");

let eventId = "";
const stage: Record<string, string> = {};
const player: Record<string, string> = {};
const team: Record<string, string> = {};

/** One hole scored, the rest to come. */
const ONE_HOLE = [5, ...new Array<number | null>(17).fill(null)];
const TWO_HOLES = [5, 4, ...new Array<number | null>(16).fill(null)];
const EMPTY = new Array<number | null>(18).fill(null);

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const save = (stageKey: string, who: string, strokes: (number | null)[]) =>
  writeScorecard({ eventId, stageId: stage[stageKey], playerId: player[who], strokes, settings: DEFAULT_SETTINGS, role: "admin" });

/** Each side's record for a round, by its key: `{ began, there }`, or null where it has none. */
async function records(stageKey: string): Promise<Record<string, { began: Date | null; there: boolean } | null>> {
  const rows = await prisma.sideInRound.findMany({ where: { eventId, stageId: stage[stageKey] } });
  return Object.fromEntries(
    Object.entries(team).map(([key, id]) => {
      const r = rows.find((x) => x.teamId === id);
      return [key, r ? { began: r.beganAt, there: r.thereAtFreeze } : null];
    }),
  );
}

async function join(side: string, who: string) {
  const position = await prisma.teamMember.count({ where: { teamId: team[side] } });
  await prisma.teamMember.create({ data: { teamId: team[side], playerId: player[who], position } });
  await joinerTakesSideFigure(eventId, team[side], player[who]);
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const name = `${TAG} fourball`;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name,
      status: "live",
      // The committee's whole-round clear asks the rounds' lock.
      ...correctionColumns(name, "rounds"),
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });

  stage.bb = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest: 1 } })).id;
  stage.medal = (await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", holes: 18 } })).id;

  const people = ["a1", "a2", "d1", "e1", "e2", "f1", "g1", "g2", "h1", "lone", "late"];
  for (const [i, who] of people.entries()) {
    player[who] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 10 + i },
      })
    ).id;
  }
  // The round's own sides, drawn before it begins. C is set up empty (the night before, filled at the tee).
  const side = async (key: string, members: string[]) => {
    team[key] = (await prisma.team.create({ data: { eventId, stageId: stage.bb, name: `${TAG} side ${key}`, seed: Object.keys(team).length + 1 } })).id;
    if (members.length) await prisma.teamMember.createMany({ data: members.map((m, position) => ({ teamId: team[key], playerId: player[m], position })) });
  };
  await side("A", ["a1", "a2"]);
  await side("C", []);
  await side("D", ["d1"]);
  await side("F", ["f1"]);
  await side("G", ["g1"]);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a Best Ball side is stamped at its own first score, and nothing else stamps it", () => {
  it("a score for a player on no side stamps nothing; the round's first freeze records the sides that had a member", async () => {
    expect((await save("bb", "lone", ONE_HOLE)).ok).toBe(true);
    // The control: the save froze the round, so the freeze ran.
    expect(await prisma.roundHandicap.count({ where: { eventId, stageId: stage.bb, frozen: { not: null } } })).toBeGreaterThan(0);
    expect(await records("bb")).toEqual({
      A: { began: null, there: true },
      C: null,
      D: { began: null, there: true },
      F: { began: null, there: true },
      G: { began: null, there: true },
    });
  });

  it("a score for a member stamps his side, and a later save never moves the instant", async () => {
    const before = Date.now();
    expect((await save("bb", "a1", ONE_HOLE)).ok).toBe(true);
    const first = (await records("bb")).A;
    expect(first?.began, "the member's first score did not stamp his side").not.toBeNull();
    expect(first!.began!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(first?.there, "the stamp overwrote what the freeze recorded").toBe(true);
    // His partner's first score, and his own next hole: the side began once.
    expect((await save("bb", "a2", ONE_HOLE)).ok).toBe(true);
    expect((await save("bb", "a1", TWO_HOLES)).ok).toBe(true);
    expect((await records("bb")).A?.began?.getTime()).toBe(first!.began!.getTime());
    // Nobody else began.
    expect((await records("bb")).D?.began).toBeNull();
  });

  it("an empty save stamps nothing", async () => {
    expect((await save("bb", "d1", EMPTY)).ok).toBe(true);
    expect((await records("bb")).D?.began).toBeNull();
  });

  it("a refused compare-and-swap stamps nothing, and writes nothing", async () => {
    const landed = await scoreWrite(eventId, { id: stage.bb, format: "Best Ball" }, { teamId: null, playerIds: [player.d1], card: ONE_HOLE }, async (db) => {
      // The row d1's empty save made, compared against strokes it does not hold: matches nothing.
      const won = await db.scorecard.updateMany({
        where: { eventId, stageId: stage.bb, playerId: player.d1, strokes: "zz-not-the-card-read" },
        data: { strokes: JSON.stringify(ONE_HOLE) },
      });
      return { landed: won.count > 0, result: won.count > 0 };
    });
    expect(landed).toBe(false);
    expect((await records("bb")).D?.began).toBeNull();
    // The control: the same swap compared against what IS stored lands, and stamps.
    const stored = await prisma.scorecard.findFirstOrThrow({ where: { eventId, stageId: stage.bb, playerId: player.d1 }, select: { strokes: true } });
    const won = await scoreWrite(eventId, { id: stage.bb, format: "Best Ball" }, { teamId: null, playerIds: [player.d1], card: ONE_HOLE }, async (db) => {
      const w = await db.scorecard.updateMany({
        where: { eventId, stageId: stage.bb, playerId: player.d1, strokes: stored.strokes },
        data: { strokes: JSON.stringify(ONE_HOLE) },
      });
      return { landed: w.count > 0, result: w.count > 0 };
    });
    expect(won).toBe(true);
    expect((await records("bb")).D?.began).not.toBeNull();
  });

  it("a round in another format stamps nothing", async () => {
    expect((await save("medal", "f1", ONE_HOLE)).ok).toBe(true);
    expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage.medal } })).toBe(0);
    expect((await records("bb")).F?.began).toBeNull();
  });

  it("a card entered before he was put on the side does not start it; his first save after does", async () => {
    expect((await save("bb", "late", ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).C, "a score on no side made the empty side a record").toBeNull();
    await join("C", "late");
    expect((await records("bb")).C?.began ?? null, "joining with a card already in started the side").toBeNull();
    expect((await save("bb", "late", TWO_HOLES)).ok).toBe(true);
    expect((await records("bb")).C?.began, "his first save on the side did not stamp it").not.toBeNull();
  });

  it("two first saves at once leave one row", async () => {
    team.E = (await prisma.team.create({ data: { eventId, stageId: stage.bb, name: `${TAG} side E`, seed: 9 } })).id;
    await join("E", "e1");
    await join("E", "e2");
    const [one, two] = await Promise.all([save("bb", "e1", ONE_HOLE), save("bb", "e2", ONE_HOLE)]);
    expect(one.ok && two.ok).toBe(true);
    const rows = await prisma.sideInRound.findMany({ where: { eventId, stageId: stage.bb, teamId: team.E } });
    expect(rows).toHaveLength(1);
    expect(rows[0].beganAt).not.toBeNull();
    const at = rows[0].beganAt!.getTime();
    expect((await save("bb", "e1", TWO_HOLES)).ok).toBe(true);
    expect((await records("bb")).E?.began?.getTime()).toBe(at);
  });

  it("a partner card filed under a side he is not on stamps nothing; a side's own card stamps it", async () => {
    const card = (teamKey: string, who: string | null) =>
      scoreWrite(eventId, { id: stage.bb, format: "Best Ball" }, { teamId: team[teamKey], playerIds: who ? [player[who]] : [], card: ONE_HOLE }, async (db) => ({
        landed: true,
        result: await db.teamScorecard.upsert({
          where: { stageId_matchId_teamId_playerId: { stageId: stage.bb, matchId: "", teamId: team[teamKey], playerId: who ? player[who] : "" } },
          update: { strokes: JSON.stringify(ONE_HOLE) },
          create: { eventId, stageId: stage.bb, matchId: "", teamId: team[teamKey], playerId: who ? player[who] : "", strokes: JSON.stringify(ONE_HOLE) },
        }),
      }));
    await card("F", "lone");
    expect((await records("bb")).F?.began, "a card for somebody not on the side started it").toBeNull();
    await card("F", null);
    expect((await records("bb")).F?.began, "the side's own card did not start it").not.toBeNull();
  });

  it("a side emptied of every member starts again, by a removal or at the next join after its entries went", async () => {
    // A removal that leaves nobody.
    expect((await records("bb")).A?.began).not.toBeNull();
    await prisma.teamMember.deleteMany({ where: { teamId: team.A } });
    await sideLostAMember(eventId, team.A);
    expect((await records("bb")).A, "an emptied side kept its start").toBeNull();
    // A side begun, whose only member's ENTRY is deleted (the membership goes by cascade, through no action):
    // cleared when the next player joins it alone.
    expect((await save("bb", "g1", ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).G?.began).not.toBeNull();
    await prisma.player.delete({ where: { id: player.g1 } });
    expect(await prisma.teamMember.count({ where: { teamId: team.G } })).toBe(0);
    await join("G", "g2");
    expect((await records("bb")).G?.began ?? null, "the refilled side kept the old side's start").toBeNull();
    // A join to a side that still has a member clears nothing.
    await join("F", "h1");
    expect((await records("bb")).F?.began, "a join to a begun side with members cleared its start").not.toBeNull();
  });

  it("the committee's whole-round clear removes every stamp of the round", async () => {
    expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage.bb } })).toBeGreaterThan(0);
    const res = await clearRoundScores(stage.bb);
    expect(res.ok, res.error).toBe(true);
    expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage.bb } })).toBe(0);
  });
});
