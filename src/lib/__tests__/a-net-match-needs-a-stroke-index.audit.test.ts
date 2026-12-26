import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A NET MATCH ON A CARD WITH PARS AND NO STROKE INDEX IS REFUSED, IN WORDS; A GROSS MATCH ON IT STILL SCORES.
 *
 * A directory import can store a card whose stroke index is all zeros. Handicap strokes go on holes by stroke index
 * (Rules of Handicapping 6.2), so with no index a net result would be gross wearing a different label, and it is
 * STORED. Both match paths (a singles match from its two cards, a team match from its sides' cards) refuse it.
 *
 * The CONTROL is the same card and the same two players under a GROSS round: par is all gross needs, so 4 against 5
 * on hole 1 is a win for the 4, and every other hole (4 v 4) is halved.
 *
 *   npx vitest run --config vitest.audit.config.ts a-net-match-needs
 */
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { deriveMatchFromItsCards, recomputeTeamMatch } from "@/lib/services/match-from-cards";

const prisma = new PrismaClient();
const TAG = "zz-net-match-no-index";
const WORDS = "this course card has no stroke index";
const flat = (s: number, first = s) => JSON.stringify([first, ...new Array(17).fill(s)]);

let eventId = "";
let courseId = "";
let groupId = "";
let n = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const course = await prisma.course.create({
    data: {
      organizationId: org.id, name: `${TAG} links`, city: "",
      pars: JSON.stringify(new Array(18).fill(4)), yards: "", strokeIndex: JSON.stringify(new Array(18).fill(0)), source: "imported",
    },
  });
  courseId = course.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} saturday`, status: "live", format: "stroke", formationRule: "balanced",
      dates: "", course: `${TAG} links`, city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: `${TAG}-${process.pid}`, registrationToken: `${TAG}r-${process.pid}`, teePolicy: "one",
    },
  });
  eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId } });
  const tee = await prisma.tee.create({
    data: { courseId, name: `${TAG} whites`, courseRating: 71.0, slopeRating: 125, par: 71, position: 0 },
  });
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: tee.id } });
  groupId = (await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 0, isCarrier: true }, select: { id: true } })).id;
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function stage(format: string, type: string, scoringBasis: string) {
  n += 1;
  return (await prisma.stage.create({
    data: { eventId, position: n, type, format, holes: 18, scoringBasis, handicapAllowance: 0, courseId },
    select: { id: true },
  })).id;
}
const player = (handicap: number) => {
  n += 1;
  return prisma.player.create({
    data: { eventId, name: `${TAG} p${n}`, email: `${TAG}.${n}@example.invalid`, handicap, handicapType: "18", seed: 1, status: "confirmed" },
    select: { id: true },
  });
};

async function singles(scoringBasis: string) {
  const stageId = await stage("Match Play", "Bracket Stage", scoringBasis);
  const [a, b] = [await player(4.3), await player(20.2)];
  const row = await prisma.match.create({
    data: { eventId, stageId, groupId, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(new Array(18).fill(null)) },
  });
  await prisma.matchScorecard.create({ data: { eventId, matchId: row.id, slot: "A", strokes: flat(4) } });
  await prisma.matchScorecard.create({ data: { eventId, matchId: row.id, slot: "B", strokes: flat(4, 5) } });
  return row;
}

async function team(scoringBasis: string) {
  const stageId = await stage("Scramble", "Round Robin", scoringBasis);
  const ids: string[] = [];
  for (const tag of ["A", "B"]) {
    const side = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${tag}${n}`, seed: 1 }, select: { id: true } });
    ids.push(side.id);
    for (const [i, hcp] of [tag === "A" ? 4.3 : 20.2, 11.8].entries()) {
      const p = await player(hcp);
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: p.id, position: i } });
    }
  }
  const row = await prisma.match.create({
    data: { eventId, stageId, groupId, round: 1, playerAId: "", playerBId: "", teamAId: ids[0], teamBId: ids[1], holes: JSON.stringify(new Array(18).fill(null)) },
  });
  await prisma.teamScorecard.create({ data: { eventId, stageId, teamId: ids[0], matchId: row.id, playerId: "", strokes: flat(4) } });
  await prisma.teamScorecard.create({ data: { eventId, stageId, teamId: ids[1], matchId: row.id, playerId: "", strokes: flat(4, 5) } });
  return { row, stageId };
}

const storedHoles = async (id: string) => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true } })).holes);

describe("a singles match on a card with pars and no stroke index", () => {
  it("NET: refused in words, and nothing is stored", async () => {
    const m = await singles("net");
    await expect(deriveMatchFromItsCards(eventId, m, { name: "The committee", playerId: "", by: "staff", drew: "" })).rejects.toThrow(WORDS);
    expect((await storedHoles(m.id)).every((h: unknown) => h === null)).toBe(true);
  });

  it("CONTROL, GROSS: the same card scores. Hole 1 is the 4 against the 5, the other seventeen halved", async () => {
    const m = await singles("gross");
    await deriveMatchFromItsCards(eventId, m, { name: "The committee", playerId: "", by: "staff", drew: "" });
    expect(await storedHoles(m.id)).toEqual(["A", ...new Array(17).fill("H")]);
  });
});

describe("a team match on a card with pars and no stroke index", () => {
  it("NET: refused in words, and nothing is stored", async () => {
    const { row, stageId } = await team("net");
    await expect(
      recomputeTeamMatch(eventId, { id: row.id, stageId, teamAId: row.teamAId, teamBId: row.teamBId }, "Scramble", 18, { name: "The committee", playerId: "", by: "staff", drew: "" }),
    ).rejects.toThrow(WORDS);
    expect((await storedHoles(row.id)).every((h: unknown) => h === null)).toBe(true);
  });

  it("CONTROL, GROSS: the same card scores. Hole 1 is the 4 against the 5, the other seventeen halved", async () => {
    const { row, stageId } = await team("gross");
    await recomputeTeamMatch(eventId, { id: row.id, stageId, teamAId: row.teamAId, teamBId: row.teamBId }, "Scramble", 18, { name: "The committee", playerId: "", by: "staff", drew: "" });
    expect(await storedHoles(row.id)).toEqual(["A", ...new Array(17).fill("H")]);
  });
});
