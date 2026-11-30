import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A CARRIER'S NAME IS THE ROUND'S OWN WORD (B149), against real rows.
 *
 * A league week's carrier group was named "<format> — Round <position + 1>": the wrong word for a week and a count that
 * includes a cut. Now it is the round's label (`roundOrWeekLabel`). The old name is still how a carrier made before
 * `Group.stageId` existed is found, so that adoption is proved here too.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-carrier-name";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek } = await import("@/app/actions/league");
const { carrierNamesFor, matchCarrierGroup } = await import("@/lib/services/match-carrier");

let leagueEventId = "";
let plainEventId = "";
const weeks: string[] = [];
let plainRounds: string[] = [];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(orgId: string, name: string, league: boolean) {
  return prisma.event.create({
    data: {
      organizationId: orgId,
      name,
      status: "live",
      shape: league ? "series" : "tournament",
      format: "stroke",
      formationRule: "balanced",
      leaguePoints: league ? "match" : "",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
    },
    select: { id: true },
  });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  leagueEventId = (await makeEvent(org.id, `${TAG} league`, true)).id;
  plainEventId = (await makeEvent(org.id, `${TAG} cup`, false)).id;
  session.eventId = leagueEventId;

  const clubs: string[] = [];
  for (let c = 0; c < 2; c += 1) {
    clubs.push((await prisma.group.create({ data: { eventId: leagueEventId, name: `${TAG} club ${c}`, position: c }, select: { id: true } })).id);
  }
  // A stroke night first, so the week's number cannot be read off the stage position.
  await prisma.stage.create({ data: { eventId: leagueEventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  for (let w = 0; w < 2; w += 1) {
    const s = await prisma.stage.create({
      data: { eventId: leagueEventId, position: w + 1, type: "Round Robin", format: "Four-Ball", holes: 18 },
      select: { id: true },
    });
    weeks.push(s.id);
    for (let c = 0; c < 2; c += 1) {
      for (let p = 0; p < 2; p += 1) {
        await prisma.team.create({
          data: { eventId: leagueEventId, stageId: s.id, clubGroupId: clubs[c], name: `${TAG} w${w} c${c} p${p}`, seed: p + 1 },
        });
      }
    }
  }

  // A tournament with a cut between its rounds: the Qualification stage is not a round of golf.
  const kinds: Array<[string, string]> = [["Stroke Play Round", "Stroke Play"], ["Qualification", "Cut"], ["Round Robin", "Match Play"]];
  plainRounds = [];
  for (let i = 0; i < kinds.length; i += 1) {
    const s = await prisma.stage.create({
      data: { eventId: plainEventId, position: i, type: kinds[i][0], format: kinds[i][1], holes: 18 },
      select: { id: true },
    });
    plainRounds.push(s.id);
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a carrier group is named in the round's own word", () => {
  it("a drawn league week's carrier reads exactly 'Four-Ball — Week 2' and 'Four-Ball — Week 3'", async () => {
    expect(await drawLeagueWeek(weeks[0])).toMatchObject({ ok: true });
    expect(await drawLeagueWeek(weeks[1])).toMatchObject({ ok: true });
    const carriers = await prisma.group.findMany({
      where: { eventId: leagueEventId, isCarrier: true },
      select: { name: true, stageId: true },
    });
    const byStage = new Map(carriers.map((g) => [g.stageId, g.name]));
    expect(byStage.get(weeks[0])).toBe("Four-Ball — Week 2");
    expect(byStage.get(weeks[1])).toBe("Four-Ball — Week 3");
  });

  it("a tournament's carrier says Round, counted over playing rounds (a cut is not one)", async () => {
    const stage = await prisma.stage.findUniqueOrThrow({ where: { id: plainRounds[2] }, select: { id: true, format: true, position: true } });
    expect(await carrierNamesFor(prisma, plainEventId, stage)).toEqual({
      name: "Match Play — Round 2",
      legacy: "Match Play — Round 3",
    });
  });

  it("a carrier made before the stageId column, named the old way, is still found and adopted", async () => {
    const old = await prisma.group.create({
      data: { eventId: plainEventId, name: "Match Play — Round 3", position: 9, stageId: null, isCarrier: false },
      select: { id: true },
    });
    const stage = await prisma.stage.findUniqueOrThrow({ where: { id: plainRounds[2] }, select: { id: true, format: true, position: true } });
    const names = await carrierNamesFor(prisma, plainEventId, stage);
    const found = await matchCarrierGroup(plainEventId, stage.id, names.name, names.legacy);
    expect(found).toBe(old.id);
    expect(await prisma.group.findUniqueOrThrow({ where: { id: old.id }, select: { stageId: true, isCarrier: true } })).toEqual({
      stageId: stage.id,
      isCarrier: true,
    });
  });
});
