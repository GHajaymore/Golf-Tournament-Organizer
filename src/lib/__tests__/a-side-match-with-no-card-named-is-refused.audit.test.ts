import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A NET SIDE MATCH WITH NO CARD NAMED IS REFUSED IN THE MISSING-INDEX WORDS, AND NEVER DEALT ON AN
 * INVENTED INDEX (row 10, Fable's SHOULD 1 on #1666).
 *
 * Handicap strokes go on holes by the stroke index of the card played (Rules of Handicapping 6.2). Where
 * neither the match, nor its round, nor the tournament names a card, there is no index, and the stored
 * result of a NET side match must not be written: the same refusal, in the same words, as a card with
 * pars and no index (`a-net-match-needs-a-stroke-index.audit.test.ts`). `resolveCourse`'s fallback has no
 * index today; this pins that the stored result is refused on it, so a fallback that ever grew one (a
 * preset by name, a demo card) goes red here rather than deciding holes nobody played.
 *
 * Two ways a real tournament names no card: it has no course at all, and it has TWO venues while the
 * round names neither (which one the tournament "is" was never said; `soleVenueCourse`).
 * CONTROL: the same two-venue tournament with the round naming one venue scores, so the refusal is about
 * the card and nothing else. Both sides are the same two indexes on no rated tee, so neither receives a
 * stroke: hole 1 is the 4 against the 5, the other seventeen halved.
 *
 *   npx vitest run --config vitest.audit.config.ts a-side-match-with-no-card-named
 */
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { recomputeTeamMatch } from "@/lib/services/match-from-cards";

const prisma = new PrismaClient();
const TAG = "zz-side-no-card";
const WORDS = "this course card has no stroke index";
const flat = (s: number, first = s) => JSON.stringify([first, ...new Array(17).fill(s)]);
const BY = { name: "The committee", playerId: "" };

let orgId = "";
let n = 0;
const venues: string[] = [];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function event(label: string, venueIds: string[]) {
  n += 1;
  const e = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${label}`, status: "live", format: "stroke", formationRule: "balanced",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: `${TAG}-${process.pid}-${n}`, registrationToken: `${TAG}r-${process.pid}-${n}`, teePolicy: "one",
    },
    select: { id: true },
  });
  for (const courseId of venueIds) await prisma.eventCourse.create({ data: { eventId: e.id, courseId } });
  const groupId = (await prisma.group.create({ data: { eventId: e.id, name: `${TAG} fixtures`, position: 0, isCarrier: true }, select: { id: true } })).id;
  return { eventId: e.id, groupId };
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  for (const [name, si] of [
    ["east", Array.from({ length: 18 }, (_, i) => i + 1)],
    ["west", Array.from({ length: 18 }, (_, i) => 18 - i)],
  ] as const) {
    const c = await prisma.course.create({
      data: {
        organizationId: orgId, name: `${TAG} ${name}`, city: "",
        pars: JSON.stringify(new Array(18).fill(4)), yards: "", strokeIndex: JSON.stringify(si), source: "manual",
      },
      select: { id: true },
    });
    venues.push(c.id);
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A net scramble side match in a round that names `roundCourseId` (or nothing), both cards in. */
async function sideMatch(where: { eventId: string; groupId: string }, roundCourseId: string | null) {
  const { eventId, groupId } = where;
  n += 1;
  const stageId = (await prisma.stage.create({
    data: { eventId, position: n, type: "Round Robin", format: "Scramble", holes: 18, scoringBasis: "net", handicapAllowance: 0, courseId: roundCourseId },
    select: { id: true },
  })).id;
  const ids: string[] = [];
  for (const side of ["A", "B"]) {
    const team = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${side}${n}`, seed: 1 }, select: { id: true } });
    ids.push(team.id);
    for (const [i, hcp] of [12.4, 7.6].entries()) {
      n += 1;
      const p = await prisma.player.create({
        data: { eventId, name: `${TAG} p${n}`, email: `${TAG}.${n}@example.invalid`, handicap: hcp, handicapType: "18", seed: 1, status: "confirmed" },
        select: { id: true },
      });
      await prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position: i } });
    }
  }
  const row = await prisma.match.create({
    data: { eventId, stageId, groupId, round: 1, playerAId: "", playerBId: "", teamAId: ids[0], teamBId: ids[1], holes: JSON.stringify(new Array(18).fill(null)) },
  });
  await prisma.teamScorecard.create({ data: { eventId, stageId, teamId: ids[0], matchId: row.id, playerId: "", strokes: flat(4) } });
  await prisma.teamScorecard.create({ data: { eventId, stageId, teamId: ids[1], matchId: row.id, playerId: "", strokes: flat(4, 5) } });
  return { id: row.id, stageId, teamAId: ids[0], teamBId: ids[1] };
}

const storedHoles = async (id: string) =>
  JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true } })).holes) as unknown[];

describe("a NET side match where nothing names a card", () => {
  it("a tournament with no course at all: refused in the missing-index words, nothing stored", async () => {
    const where = await event("no course", []);
    const m = await sideMatch(where, null);
    await expect(recomputeTeamMatch(where.eventId, m, "Scramble", 18, BY)).rejects.toThrow(WORDS);
    expect((await storedHoles(m.id)).every((h) => h === null)).toBe(true);
  });

  it("two venues and a round naming neither: refused in the same words, nothing stored", async () => {
    const where = await event("two venues", venues);
    const m = await sideMatch(where, null);
    await expect(recomputeTeamMatch(where.eventId, m, "Scramble", 18, BY)).rejects.toThrow(WORDS);
    expect((await storedHoles(m.id)).every((h) => h === null)).toBe(true);
  });

  it("CONTROL: the same tournament, the round naming one venue, scores (hole 1 to the 4, seventeen halved)", async () => {
    const where = await event("two venues, round named", venues);
    const m = await sideMatch(where, venues[0]);
    await recomputeTeamMatch(where.eventId, m, "Scramble", 18, BY);
    expect(await storedHoles(m.id)).toEqual(["A", ...new Array(17).fill("H")]);
  });
});
