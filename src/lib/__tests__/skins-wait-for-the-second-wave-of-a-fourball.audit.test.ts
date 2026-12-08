import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * QS4: A FOUR-BALL'S SKINS POT IS NOT SETTLED WHILE THE SECOND WAVE IS STILL IN
 * THE CLUBHOUSE.
 *
 * `waitingToStart` excused every format with sides, on the reasoning that a team
 * format files one card for several players. That holds for a SINGLE ball
 * (foursomes, greensomes, scramble). Four-ball, best ball and shamble file one
 * card PER PLAYER, so eight finished cards and eight entrants with none left the
 * pot reading "Bea pays Ann" while any afternoon player could still halve the
 * 1st. Money is final only when no entrant can still change it
 * (`money-layout.ts`).
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-QS4";
const { skinsPotFor } = await import("@/lib/services/skins-pot");

const PAR = [4, 5, 3, 4, 5, 4, 3, 4, 4, 4, 5, 4, 4, 5, 3, 4, 3, 4];
const SI = [11, 13, 17, 15, 3, 5, 9, 7, 1, 18, 14, 6, 16, 4, 10, 8, 12, 2];
/** Ann (the first player) birdies the 1st; everyone else is level par. */
const ANN_CARD = PAR.map((p, i) => (i === 0 ? p - 1 : p));
const LEVEL = PAR.slice();
const NAMES = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay", "Gus", "Hal"];

let organizationId = "";
let courseId = "";

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club` }, select: { id: true } });
  organizationId = org.id;
  const course = await prisma.course.create({
    data: {
      organizationId,
      name: `${TAG} course`,
      city: "",
      pars: JSON.stringify(PAR),
      strokeIndex: JSON.stringify(SI),
      yards: JSON.stringify(new Array(18).fill(0)),
    },
    select: { id: true },
  });
  courseId = course.id;
});

afterAll(async () => {
  await scrub();
  await prisma.$disconnect();
});

/** Eight entrants in a $10 field pot on a round of the given format. */
async function makeRound(format: string) {
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${format} ${Math.random().toString(36).slice(2)}`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `zz-qs4-${Math.random().toString(36).slice(2)}`,
      status: "live",
      shape: "single",
      courseId,
    },
    select: { id: true },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      description: "",
      format,
      holes: 18,
      nine: "full",
      scoringBasis: "gross",
      courseId,
    },
    select: { id: true },
  });
  const players: { id: string }[] = [];
  for (const [i, n] of NAMES.entries()) {
    players.push(
      await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} ${n}`, handicap: 0, seed: i + 1, status: "confirmed" },
        select: { id: true },
      }),
    );
  }
  const pot = await prisma.skinsPot.create({
    data: { eventId: event.id, stageId: stage.id, buyInCents: 1000, net: false, scope: "full", groupKey: "" },
    select: { id: true },
  });
  await prisma.skinsEntry.createMany({ data: players.map((p) => ({ potId: pot.id, playerId: p.id })) });
  const teams = [];
  for (let t = 0; t < 4; t++) {
    teams.push(
      await prisma.team.create({
        data: { eventId: event.id, stageId: stage.id, name: `T${t + 1}`, seed: t + 1 },
        select: { id: true },
      }),
    );
  }
  return { eventId: event.id, stageId: stage.id, players, teams };
}

type Round = Awaited<ReturnType<typeof makeRound>>;

/** One card per PLAYER, as a four-ball stores them, for players [from, to). */
async function fileCards(r: Round, from: number, to: number) {
  await prisma.teamScorecard.createMany({
    data: r.players.slice(from, to).map((p, k) => ({
      eventId: r.eventId,
      stageId: r.stageId,
      teamId: r.teams[Math.floor((from + k) / 2)].id,
      matchId: "",
      playerId: p.id,
      strokes: JSON.stringify(from + k === 0 ? ANN_CARD : LEVEL),
    })),
  });
}

describe("a four-ball field pot in two waves", () => {
  it("is provisional, settles nothing, while eight entrants have no card", async () => {
    const r = await makeRound("Four-Ball");
    await fileCards(r, 0, 4); // the morning wave is in; the afternoon four have no card
    const view = await skinsPotFor(r.eventId, r.stageId, false, "full", "");
    expect(view?.result?.provisional, "four entrants have not teed off").toBe(true);
    expect(view?.transfers, "nobody pays anybody yet").toEqual([]);
  });

  it("settles once every card is in — the control", async () => {
    const r = await makeRound("Four-Ball");
    await fileCards(r, 0, 4);
    await fileCards(r, 4, 8);
    const view = await skinsPotFor(r.eventId, r.stageId, false, "full", "");
    expect(view?.result?.provisional).toBe(false);
    // $80 pot, Ann's only skin: Ann +$70, everyone else -$10.
    const ann = view!.result!.shares.find((s) => view!.nameById[s.playerId]?.endsWith("Ann"));
    expect(ann?.netCents).toBe(7000);
    expect(view!.transfers.length).toBeGreaterThan(0);
  });
});

describe("a foursomes field pot is unchanged", () => {
  it("one ball per side files no player card, so nobody is waited for and nobody is paid", async () => {
    const r = await makeRound("Foursomes");
    await prisma.teamScorecard.create({
      data: { eventId: r.eventId, stageId: r.stageId, teamId: r.teams[0].id, matchId: "", playerId: "", strokes: JSON.stringify(ANN_CARD) },
    });
    const view = await skinsPotFor(r.eventId, r.stageId, false, "full", "");
    expect(view!.result!.claimedSkins).toBe(0);
    expect(view!.result!.shares.every((s) => s.netCents === 0)).toBe(true);
    expect(view!.transfers).toEqual([]);
  });
});
