import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readVerbatim } from "./source";
import { PrismaClient } from "@prisma/client";

/**
 * A061's DATA STEP, ON REAL ROWS (Golf Product Lead ruling 9, 9 Dec 2026): every UNPLAYED Best Ball round of an
 * event UNDER WAY (any round of it played, in any format, or a knockout winner recorded: PE review of #1701, M1) is
 * marked "kept" (it keeps 85%, 90% in a match), every Best Ball round of
 * an event with nothing played is marked "moved" (it takes the per-side figure and the organizer is told). A played
 * round, a round with the committee's own figure, another format and the demo club are never marked.
 *
 * READ-ONLY. The migration's own CTE, CASE, FROM and WHERE are read out of the file and run as a SELECT over this
 * file's zz- events only, so the dev database's other rows are never written, and the step is proved before the
 * migration is ever applied (the column it adds is not needed to run it).
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-A061-UNDER-WAY";
/** SQL, not TypeScript: the file IS the subject, read whole (its `--` lines hold no clause the step uses). */
const SQL = readVerbatim("prisma/migrations/A061_best_ball_event_under_way_keeps_its_figure/migration.sql");

/** The step as the file has it: which rounds are played, what each is marked, and which are marked. */
function stepParts() {
  const body = SQL.slice(SQL.indexOf("WITH played AS ("), SQL.lastIndexOf("END $$;"));
  const cte = body.slice(0, body.indexOf('UPDATE "Stage" s'));
  const update = body.slice(body.indexOf('UPDATE "Stage" s'));
  const mark = update.slice(update.indexOf("CASE"), update.indexOf("END") + 3);
  const from = update.slice(update.indexOf('FROM "Event" e'), update.indexOf("WHERE e."));
  const where = update.slice(update.indexOf("WHERE e."), update.lastIndexOf(";"));
  return { cte, mark, from, where };
}

const eventIds: string[] = [];
const stage: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const club = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const demo = await prisma.organization.create({ data: { name: `${TAG} demo`, kind: "club", isDemo: true } });

  const played = Array.from({ length: 18 }, (_, i) => (i < 9 ? 5 : null));
  const event = async (key: string, organizationId: string) => {
    const e = await prisma.event.create({
      data: {
        organizationId,
        name: `${TAG} ${key}`,
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${key}-${process.pid}-${Date.now()}`,
      },
    });
    eventIds.push(e.id);
    const [a, b] = await Promise.all(
      ["a", "b"].map((who, i) =>
        prisma.player.create({
          data: { eventId: e.id, name: `${TAG} ${key} ${who}`, email: `${TAG}.${key}.${who}@example.invalid`.toLowerCase(), seed: i + 1, status: "confirmed", handicap: 10 },
        }),
      ),
    );
    let position = 0;
    const round = async (name: string, data: { format?: string; type?: string; handicapAllowance?: number } = {}) => {
      const s = await prisma.stage.create({
        data: {
          eventId: e.id,
          position: position++,
          type: data.type ?? "Stroke Play Round",
          format: data.format ?? "Best Ball",
          scoringBasis: "net",
          holes: 18,
          handicapAllowance: data.handicapAllowance ?? 0,
        },
      });
      stage[`${key}.${name}`] = s.id;
      return s.id;
    };
    const card = async (stageId: string, strokes: (number | null)[]) => {
      const t = await prisma.team.create({ data: { eventId: e.id, stageId, name: `${TAG} side ${stageId.slice(-4)}`, seed: 1 } });
      await prisma.teamScorecard.create({ data: { eventId: e.id, stageId, teamId: t.id, playerId: a.id, strokes: JSON.stringify(strokes) } });
    };
    const match = async (stageId: string, data: { holes?: string; forfeitedBy?: string }) => {
      const flight = await prisma.group.create({ data: { eventId: e.id, name: `${TAG} draw ${stageId.slice(-4)}`, position: 0 } });
      await prisma.match.create({
        data: { eventId: e.id, stageId, groupId: flight.id, round: 1, playerAId: a.id, playerBId: b.id, holes: data.holes ?? "[]", forfeitedBy: data.forfeitedBy ?? "" },
      });
    };
    return { id: e.id, a, round, card, match };
  };

  // Under way at stroke play: round 1 played; round 2 is kept; the committee's round and another format are not.
  const under = await event("under", club.id);
  await under.card(await under.round("r1"), played);
  await under.round("r2");
  await under.round("committee", { handicapAllowance: 80 });
  await under.round("fourball", { format: "Four-Ball" });
  // A match night under way (a hole decided, no card): its next night is kept.
  const night = await event("night", club.id);
  await night.match(await night.round("r1", { type: "Round Robin" }), { holes: JSON.stringify(["A", "H", null]) });
  await night.round("r2", { type: "Round Robin" });
  // Played only as far as a frozen row: under way.
  const frozen = await event("frozen", club.id);
  const f1 = await frozen.round("r1");
  await prisma.roundHandicap.create({ data: { eventId: frozen.id, stageId: f1, playerId: frozen.a.id, frozen: 12, frozenExact: 11.6, frozenAt: new Date() } });
  await frozen.round("r2");
  // A forfeit is a result: under way.
  const forfeit = await event("forfeit", club.id);
  await forfeit.match(await forfeit.round("r1", { type: "Round Robin" }), { forfeitedBy: "A" });
  await forfeit.round("r2", { type: "Round Robin" });
  // Set up, nothing played (one empty card, one card of noughts): both rounds move, and are told.
  const setUp = await event("setup", club.id);
  await setUp.card(await setUp.round("r1"), new Array(18).fill(null));
  await setUp.card(await setUp.round("r2"), [0, 0, null]);
  // A stroke-play round 1 played puts the event under way: its Best Ball round 2 is kept (a league's stroke week, a
  // two-day event whose first day was a medal).
  const other = await event("other", club.id);
  await other.card(await other.round("medal", { format: "Stroke Play" }), played);
  await other.round("r2");
  // A knockout with a winner recorded (keyed by the event, no card, no match row): under way.
  const knockout = await event("knockout", club.id);
  await prisma.bracketWinner.create({ data: { eventId: knockout.id, key: "winners-0-0", winnerId: knockout.a.id, result: "3&2" } });
  await knockout.round("r1");
  // The demo club: never marked, played or not.
  const demoUnder = await event("demo", demo.id);
  await demoUnder.card(await demoUnder.round("r1"), played);
  await demoUnder.round("r2");
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("A061's data step: an event under way keeps its figure; an event not started is told", () => {
  it("marks exactly the unplayed Best Ball rounds: kept where the event is under way, moved where it is not", async () => {
    const { cte, mark, from, where } = stepParts();
    expect(cte, "the step's CTE was not found in the file").toMatch(/^WITH played AS \(/);
    expect(mark, "the step's CASE was not found in the file").toMatch(/^CASE[\s\S]*'kept'[\s\S]*'moved'[\s\S]*END$/);
    expect(from, "the step's FROM was not found in the file").toMatch(/^FROM "Event" e JOIN "Organization" o/);
    expect(where, "the step's WHERE was not found in the file").toMatch(/^WHERE e\."id" = s\."eventId"/);
    const picked = await prisma.$queryRawUnsafe<{ id: string; mark: string }[]>(
      `${cte} SELECT s."id" AS id, ${mark} AS mark FROM "Stage" s, ${from.replace(/^FROM /, "")} ${where} AND s."eventId" = ANY($1::text[])`,
      eventIds,
    );
    const byKey = Object.fromEntries(Object.entries(stage).map(([k, id]) => [k, picked.find((p) => p.id === id)?.mark ?? null]));
    expect(byKey).toEqual({
      "under.r1": null,
      "under.r2": "kept",
      "under.committee": null,
      "under.fourball": null,
      "night.r1": null,
      "night.r2": "kept",
      "frozen.r1": null,
      "frozen.r2": "kept",
      "forfeit.r1": null,
      "forfeit.r2": "kept",
      "setup.r1": "moved",
      "setup.r2": "moved",
      "other.medal": null,
      "other.r2": "kept",
      "knockout.r1": "kept",
      "demo.r1": null,
      "demo.r2": null,
    });
  });

  it("runs once: the mark is made only in the run that creates the column, and moves no figure", () => {
    const guard = SQL.indexOf("IF EXISTS (");
    const leave = SQL.indexOf("RETURN;");
    const alter = SQL.indexOf('ALTER TABLE "Stage" ADD COLUMN "bestBallAtChange"');
    const update = SQL.indexOf('UPDATE "Stage" s');
    expect(guard, "the column check must come first").toBeGreaterThan(-1);
    expect(guard < leave && leave < alter && alter < update, "check, leave, add the column, then mark: in that order").toBe(true);
    expect(SQL.slice(guard, leave)).toMatch(/column_name = 'bestBallAtChange'/);
    // The step writes the mark and nothing else: no figure, no frozen row, no card.
    expect(SQL.slice(update).match(/SET "(\w+)"/g)).toEqual(['SET "bestBallAtChange"']);
    expect(SQL).not.toMatch(/UPDATE "(RoundHandicap|Scorecard|TeamScorecard|MatchScorecard|Match)"/);
  });

  it("CONTROL: the fixture is in the database the SELECT read (seventeen rounds across eight events)", async () => {
    expect(eventIds).toHaveLength(8);
    expect(await prisma.stage.count({ where: { eventId: { in: eventIds } } })).toBe(17);
  });
});
