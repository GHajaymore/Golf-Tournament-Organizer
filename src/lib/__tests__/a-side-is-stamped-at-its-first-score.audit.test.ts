import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { ScoreDb } from "@/lib/services/side-in-round";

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
 * Slice 2, before any reader uses the stamp (the second read of #1721):
 *
 *   - F1: the same card sent again after he joins starts nothing, by the plain save and by the compare-and-swap;
 *   - F2: a card emptied (an empty save, or the committee clearing chosen players) that leaves its side holding no
 *     card starts the side again; a side still holding a card keeps its start;
 *   - the Golf Pro's note: the only member of a one-player side substituted, the side starts again;
 *   - F3: the save's transaction is measured, and the figure printed beside its stated limit.
 *
 * NEEDS A062 applied (CI's fresh database has it; the development database has it once the main session
 * applies it after the merge).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-side-is-stamped-at-its-first-score.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-side-stamp";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { writeScorecard } = await import("@/lib/services/scorecard-write");
const { scoreWrite, cardOfRow, SCORE_WRITE_TRANSACTION } = await import("@/lib/services/side-in-round");
const { joinerTakesSideFigure, sideLostAMember } = await import("@/lib/services/round-handicap");
const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { saveTeamScorecard, importScores, importTeamScores } = await import("@/app/actions/tournament");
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

const save = (stageKey: string, who: string, strokes: (number | null)[], readCard?: (number | null)[]) =>
  writeScorecard({ eventId, stageId: stage[stageKey], playerId: player[who], strokes, settings: DEFAULT_SETTINGS, role: "admin", by: "zz desk", ...(readCard ? { readCard } : {}) });

/** What a player's own card in the Best Ball round holds, read on the client `scoreWrite` hands over. */
const ownCard = (who: string) => async (db: ScoreDb) =>
  cardOfRow(await db.scorecard.findFirst({ where: { eventId, stageId: stage.bb, playerId: player[who] }, select: { strokes: true } }));

/** A new side of the Best Ball round, its members put on it through the membership writer (`join`). */
async function newSide(key: string, members: string[]) {
  team[key] = (await prisma.team.create({ data: { eventId, stageId: stage.bb, name: `${TAG} side ${key}`, seed: Object.keys(team).length + 1 } })).id;
  for (const m of members) await join(key, m);
}

/** The holes from 1 to `n` scored 4, the rest to come. */
const holesTo = (n: number) => Array.from({ length: 18 }, (_, i) => (i < n ? 4 : null));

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
  await joinerTakesSideFigure(prisma, eventId, team[side], player[who]);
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

  const people = ["a1", "a2", "d1", "e1", "e2", "f1", "g1", "g2", "h1", "lone", "late", "r1", "s1", "s2", "u1", "u2", "v1", "v2", "v3", "m1", "m2", "x1", "y1", "z1"];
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
    const landed = await scoreWrite(eventId, { id: stage.bb, format: "Best Ball" }, { teamId: null, playerIds: [player.d1], card: ONE_HOLE, before: ownCard("d1") }, async (db) => {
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
    const won = await scoreWrite(eventId, { id: stage.bb, format: "Best Ball" }, { teamId: null, playerIds: [player.d1], card: ONE_HOLE, before: ownCard("d1") }, async (db) => {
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
      scoreWrite(eventId, { id: stage.bb, format: "Best Ball" }, { teamId: team[teamKey], playerIds: who ? [player[who]] : [], card: ONE_HOLE, before: async (db) =>
        cardOfRow(await db.teamScorecard.findUnique({ where: { stageId_matchId_teamId_playerId: { stageId: stage.bb, matchId: "", teamId: team[teamKey], playerId: who ? player[who] : "" } }, select: { strokes: true } })) }, async (db) => ({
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
    await sideLostAMember(prisma, eventId, team.A);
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

  it("F1: the same card sent again after he joins does not start the side, by either save path; a new hole does", async () => {
    await newSide("R", []);
    // Entered on no side, then put on R (the side the committee makes up at the tee).
    expect((await save("bb", "r1", ONE_HOLE)).ok).toBe(true);
    await join("R", "r1");
    // The same card again: the plain save (the screen that saves and certifies together, a re-import) ...
    expect((await save("bb", "r1", ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).R?.began ?? null, "an unchanged re-save started the side").toBeNull();
    // ... and the compare-and-swap save (an offline queue replaying what it read).
    expect((await save("bb", "r1", ONE_HOLE, ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).R?.began ?? null, "an unchanged replay started the side").toBeNull();
    // The control: his first new hole on the side starts it.
    expect((await save("bb", "r1", TWO_HOLES, ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).R?.began, "a new hole on the side did not start it").not.toBeNull();
  });

  it("F2: a card emptied that leaves its side with no card starts the side again; a side still holding a card keeps its start", async () => {
    await newSide("S", ["s1", "s2"]);
    expect((await save("bb", "s1", ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).S?.began).not.toBeNull();
    // The mis-keyed hole cleared by an empty save: the side holds no card, so it has not begun.
    expect((await save("bb", "s1", EMPTY)).ok).toBe(true);
    expect((await records("bb")).S?.began ?? null, "a side whose only card was emptied kept its start").toBeNull();
    // The control: with his partner's card in, emptying his own leaves the side begun, at its first instant.
    expect((await save("bb", "s1", ONE_HOLE)).ok).toBe(true);
    const at = (await records("bb")).S!.began!.getTime();
    expect((await save("bb", "s2", ONE_HOLE)).ok).toBe(true);
    expect((await save("bb", "s1", EMPTY)).ok).toBe(true);
    expect((await records("bb")).S?.began?.getTime(), "a side still holding a card lost its start").toBe(at);
    // The committee clears the partner's card (chosen players): the side now holds nothing, and starts again.
    const res = await clearRoundScores(stage.bb, [player.s2]);
    expect(res.ok, res.error).toBe(true);
    expect((await records("bb")).S?.began ?? null, "clearing the side's last card kept its start").toBeNull();
    // Only the start goes: the side's row and what the freeze recorded are not the clearer's.
    expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage.bb, teamId: team.S } })).toBe(1);
  });

  it("the only member of a one-player side substituted (the tee sheet's replace): the side starts again; a side keeping a member does not", async () => {
    await newSide("U", ["u1"]);
    expect((await save("bb", "u1", ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).U?.began).not.toBeNull();
    // The replace's own two writes: the substitute takes the absentee's place in the side, then joins its figure
    // (`tee-sheet.ts`, the swap and `joinerTakesSideFigure`).
    await prisma.teamMember.updateMany({ where: { teamId: team.U, playerId: player.u1 }, data: { playerId: player.u2 } });
    await joinerTakesSideFigure(prisma, eventId, team.U, player.u2);
    expect((await records("bb")).U ?? null, "a side whose only member was substituted kept the old member's start").toBeNull();
    // The control: a two-player side with one member substituted keeps the member who began it, and its start.
    await newSide("V", ["v1", "v2"]);
    expect((await save("bb", "v1", ONE_HOLE)).ok).toBe(true);
    const at = (await records("bb")).V!.began!.getTime();
    await prisma.teamMember.updateMany({ where: { teamId: team.V, playerId: player.v2 }, data: { playerId: player.v3 } });
    await joinerTakesSideFigure(prisma, eventId, team.V, player.v3);
    expect((await records("bb")).V?.began?.getTime()).toBe(at);
  });

  /*
   * F1 AT EVERY OTHER DOOR (PE review of #1726, C1): each reads its own row for what it held, inside the write's
   * transaction, and a wrong key or no read brings the bug back for that door alone. Through the real actions.
   * (The round code's side card, `savePlayMatchCard`, is held by the sweep in `a-side-begins-in-one-place.test.ts`.)
   */
  it("F1, a file imported twice (importScores): his own card, entered on no side, imported again after he joins starts nothing; a new hole does", async () => {
    const imported = (card: (number | null)[]) => importScores(stage.bb, "strokes", [{ playerId: player.x1, strokes: card }]);
    await newSide("X", []);
    expect((await imported(ONE_HOLE)).ok).toBe(true);
    await join("X", "x1");
    expect((await imported(ONE_HOLE)).ok).toBe(true);
    expect((await records("bb")).X?.began ?? null, "the same file imported again started the side").toBeNull();
    expect((await imported(TWO_HOLES)).ok).toBe(true);
    expect((await records("bb")).X?.began, "a new hole from the file did not start the side").not.toBeNull();
  });

  /**
   * A side card in, the side emptied (it starts again, and its old cards start nobody who refills it), refilled by
   * the same player: the card re-sent starts nothing, a new hole does. `send` is the door under test.
   */
  async function sideCardResent(key: string, who: string, send: (card: (number | null)[]) => Promise<{ ok: boolean }>) {
    await newSide(key, [who]);
    expect((await send(ONE_HOLE)).ok).toBe(true);
    expect((await records("bb"))[key]?.began, "the door's first card did not start the side").not.toBeNull();
    await prisma.teamMember.deleteMany({ where: { teamId: team[key] } });
    await sideLostAMember(prisma, eventId, team[key]);
    expect((await records("bb"))[key] ?? null).toBeNull();
    await join(key, who);
    expect((await send(ONE_HOLE)).ok).toBe(true);
    expect((await records("bb"))[key]?.began ?? null, "the same side card sent again started the side").toBeNull();
    expect((await send(TWO_HOLES)).ok).toBe(true);
    expect((await records("bb"))[key]?.began, "a new hole on the side card did not start the side").not.toBeNull();
  }

  it("F1, a side card re-sent from the console (saveTeamScorecard) starts nothing; a new hole does", async () => {
    await sideCardResent("Y", "y1", (card) => saveTeamScorecard(team.Y, player.y1, "", card));
  });

  it("F1, a side's file imported twice (importTeamScores) starts nothing; a new hole does", async () => {
    await sideCardResent("Z", "z1", (card) => importTeamScores(stage.bb, [{ playerId: player.z1, teamId: team.Z, strokes: card }]));
  });

  it("F3: a Best Ball save's transaction, measured on real rows, is far inside its stated limit", async () => {
    await newSide("M", ["m1"]);
    const upsert = (stageKey: string, who: string, card: (number | null)[]) =>
      scoreWrite(
        eventId,
        { id: stage[stageKey], format: stageKey === "bb" ? "Best Ball" : "Stroke Play" },
        {
          teamId: null,
          playerIds: [player[who]],
          card,
          before: async (db) => cardOfRow(await db.scorecard.findFirst({ where: { eventId, stageId: stage[stageKey], playerId: player[who] }, select: { strokes: true } })),
        },
        async (db) => ({
          landed: true,
          result: await db.scorecard.upsert({
            where: { stageId_playerId: { stageId: stage[stageKey], playerId: player[who] } },
            update: { strokes: JSON.stringify(card) },
            create: { eventId, stageId: stage[stageKey], playerId: player[who], strokes: JSON.stringify(card) },
          }),
        }),
      );
    /** A round entered hole by hole: each save's milliseconds. */
    const round = async (stageKey: string, who: string) => {
      const ms: number[] = [];
      for (let n = 1; n <= 18; n += 1) {
        const t0 = performance.now();
        await upsert(stageKey, who, holesTo(n));
        ms.push(performance.now() - t0);
      }
      return ms;
    };
    const median = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)];
    const fmt = (ms: number) => `${ms.toFixed(1)} ms`;
    // Before A062's wrap (any other format: the write alone, no transaction), and Best Ball's transaction.
    const plain = await round("medal", "m2");
    const wrapped = await round("bb", "m1");
    expect((await records("bb")).M?.began, "the measured saves did not run the stamp").not.toBeNull();
    console.log(
      `F3 (A062 slice 2): a hole saved, 18 in turn on this database. Without the transaction (another format): median ${fmt(median(plain))}, max ${fmt(Math.max(...plain))}. ` +
        `Best Ball, in its transaction: first hole (stamps) ${fmt(wrapped[0])}, median ${fmt(median(wrapped))}, max ${fmt(Math.max(...wrapped))}. ` +
        `Stated limit: ${SCORE_WRITE_TRANSACTION.timeout} ms to finish, ${SCORE_WRITE_TRANSACTION.maxWait} ms to get a connection.`,
    );
    // Far inside: a tenth of the limit, on a database one hop away. The figure prints with `--silent=false`.
    expect(Math.max(...wrapped)).toBeLessThan(SCORE_WRITE_TRANSACTION.timeout / 10);
  });

  it("the committee's whole-round clear removes every stamp of the round", async () => {
    expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage.bb } })).toBeGreaterThan(0);
    // The control: the round holds side cards (F's own, Y's and Z's), which the clear must take with the stamps.
    expect(await prisma.teamScorecard.count({ where: { eventId, stageId: stage.bb } })).toBeGreaterThan(0);
    const res = await clearRoundScores(stage.bb);
    expect(res.ok, res.error).toBe(true);
    expect(await prisma.sideInRound.count({ where: { eventId, stageId: stage.bb } })).toBe(0);
    // And the side cards go with them (N4, 11 Dec 2026), so a stamp and its card can never part again.
    expect(await prisma.teamScorecard.count({ where: { eventId, stageId: stage.bb } }), "side cards outlived the whole-round clear").toBe(0);
  });
});
