import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readVerbatim } from "./source";
import { PrismaClient } from "@prisma/client";

/**
 * A060's DATA STEP, ON REAL ROWS (PE review M3, 9 Dec 2026): a Best Ball round that was PLAYED before the
 * per-side figure, and has no frozen row to pin it, is given the figure it was played at (85, 90 in a match)
 * as its committee figure, so the deploy re-prices nothing. Every other round is left alone.
 *
 * READ-ONLY. The migration's own WHERE clause and CASE are read out of the file and run as a SELECT over this
 * file's zz- event only, so the dev database's other rows are never written and the step is proved before the
 * migration is ever applied. The column it adds (`frozenAllowance`) is not touched.
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-A060-PLAYED-BESTBALL";
/** SQL, not TypeScript: the file IS the subject, read whole (its `--` lines hold no clause the step uses). */
const SQL = readVerbatim("prisma/migrations/A060_round_handicap_frozen_allowance/migration.sql");

/** The step's CASE (what it writes) and WHERE (which rounds), exactly as the file has them. */
function stepParts() {
  const update = SQL.slice(SQL.indexOf('UPDATE "Stage" s'));
  const figure = update.slice(update.indexOf("CASE"), update.indexOf("END") + 3);
  const where = update.slice(update.indexOf("WHERE"), update.lastIndexOf(";"));
  return { figure, where };
}

let eventId = "";
const stage: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open`,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${Date.now()}`,
    },
  });
  eventId = event.id;
  const [a, b] = await Promise.all(
    ["a", "b"].map((who, i) =>
      prisma.player.create({
        data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), seed: i + 1, status: "confirmed", handicap: 10 },
      }),
    ),
  );

  let position = 0;
  const round = async (key: string, data: { format?: string; type?: string; handicapAllowance?: number }) => {
    const s = await prisma.stage.create({
      data: {
        eventId,
        position: position++,
        type: data.type ?? "Stroke Play Round",
        format: data.format ?? "Best Ball",
        scoringBasis: "net",
        holes: 18,
        handicapAllowance: data.handicapAllowance ?? 0,
      },
    });
    stage[key] = s.id;
    return s.id;
  };
  const card = async (stageId: string, strokes: (number | null)[]) => {
    const t = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} side ${stageId.slice(-4)}`, seed: 1 } });
    await prisma.teamScorecard.create({ data: { eventId, stageId, teamId: t.id, playerId: a.id, strokes: JSON.stringify(strokes) } });
  };
  const played = Array.from({ length: 18 }, (_, i) => (i < 9 ? 5 : null));

  // Played at stroke play, nothing frozen, no committee figure: pinned at 85.
  await card(await round("stroke", {}), played);
  // A card of 10s only (a digit 1 then 0): still a returned card.
  await card(await round("tens", {}), [10, ...new Array(17).fill(null)]);
  // A match decided hole by hole, nothing frozen: pinned at 90.
  const match = await round("match", { type: "Round Robin" });
  const flight = await prisma.group.create({ data: { eventId, name: `${TAG} draw`, position: 0 } });
  await prisma.match.create({
    data: { eventId, stageId: match, groupId: flight.id, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(["A", "H", "B", null]) },
  });
  // Frozen already: the code's own pin (a frozen row with no figure) holds it.
  const frozen = await round("frozen", {});
  await card(frozen, played);
  await prisma.roundHandicap.create({ data: { eventId, stageId: frozen, playerId: a.id, frozen: 12, frozenExact: 11.6, frozenAt: new Date() } });
  // The committee set its own figure: theirs stands.
  await card(await round("committee", { handicapAllowance: 80 }), played);
  // Drawn, not played (an empty card, a card of noughts and nulls): takes the new figures.
  await card(await round("empty", {}), new Array(18).fill(null));
  await card(await round("noughts", {}), [0, 0, null]);
  // Another format with a card: not Best Ball, not touched.
  await card(await round("fourball", { format: "Four-Ball" }), played);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("A060's data step: a played Best Ball round keeps the figure it was played at", () => {
  it("picks exactly the played, unfrozen, un-set Best Ball rounds, at 85 (stroke) and 90 (a match)", async () => {
    const { figure, where } = stepParts();
    expect(figure, "the step's CASE was not found in the file").toMatch(/^CASE[\s\S]*90[\s\S]*85[\s\S]*END$/);
    expect(where, "the step's WHERE was not found in the file").toMatch(/^WHERE lower\(trim\(s\."format"\)\) = 'best ball'/);
    const picked = await prisma.$queryRawUnsafe<{ id: string; figure: number }[]>(
      `SELECT s."id" AS id, ${figure} AS figure FROM "Stage" s ${where} AND s."eventId" = $1`,
      eventId,
    );
    const byKey = Object.fromEntries(Object.entries(stage).map(([k, id]) => [k, picked.find((p) => p.id === id)?.figure ?? null]));
    expect(byKey).toEqual({
      stroke: 85,
      tens: 85,
      match: 90,
      frozen: null,
      committee: null,
      empty: null,
      noughts: null,
      fourball: null,
    });
  });

  it("CONTROL: the fixture is in the database the SELECT read (eight rounds of this event)", async () => {
    expect(await prisma.stage.count({ where: { eventId } })).toBe(8);
  });
});
