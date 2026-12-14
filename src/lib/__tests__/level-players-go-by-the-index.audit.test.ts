import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState, standingRows } from "../services/tournament";
import { generateCutRound } from "../services/regroup";
import { matchTableAfter } from "../services/week-view";

/**
 * TWO PLAYERS LEVEL ON EVERY STEP BUT THE LOWER HANDICAP INDEX (ruling 9, 14 Dec 2026), on real rows: the board's place, and who
 * the cut sends through.
 *
 * BY HAND. Four flights of two, so nobody meets anybody he is level with, and every match is won 3 up. The winners have a win
 * each and the losers none. Off a set rated 72.0, slope 120, par 72, a Course Handicap is Index x 120 / 113: 10.1 gives 10.73
 * and 10.4 gives 11.04, both 11, so on the figure they play off the two share third. Top 3 go through.
 */
const prisma = new PrismaClient();
const TAG = "zz-audit-lower-index";
const PARS = JSON.stringify([4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5]);
const SI = JSON.stringify([7, 15, 17, 1, 9, 5, 11, 3, 13, 8, 2, 18, 6, 14, 10, 16, 4, 12]);
const WON = JSON.stringify([...new Array(3).fill("A"), ...new Array(15).fill("H")]);

type Entry = { handicap: number; handicapSource?: string; handicapType?: string };
let orgId = "";
let n = 0;

const clean = () => prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
beforeAll(async () => {
  await clean();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
});
afterAll(async () => {
  await clean();
  await prisma.$disconnect();
});

/** Ann and Bob win off 2.0 and 4.0. Cat and Dee win too, Cat entered first; each loser is off 30. */
async function seed(cat: Entry, dee: Entry, typedForDee: number | null = null) {
  n += 1;
  const course = await prisma.course.create({ data: { organizationId: orgId, name: `${TAG} course ${n}`, pars: PARS, yards: JSON.stringify(new Array(18).fill(350)), strokeIndex: SI } });
  const tee = await prisma.tee.create({ data: { courseId: course.id, name: "White", courseRating: 72, slopeRating: 120, par: 72 } });
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${n}`, dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0, status: "live", shape: "series",
      format: "match", formationRule: "balanced", shareToken: `${TAG}-${Date.now()}-${n}`, courseId: course.id, defaultTeeId: tee.id, tiebreakers: JSON.stringify(["lower-handicap"]),
    },
  });
  const eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  const round = { eventId, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "net", courseId: course.id };
  const r1 = (await prisma.stage.create({ data: { ...round, position: 0 } })).id;
  const r2 = (await prisma.stage.create({ data: { ...round, position: 1, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 3, cutTies: "countback" } })).id;
  const ids: Record<string, string> = {};
  for (const [i, [name, entry]] of ([["ann", { handicap: 2 }], ["bob", { handicap: 4 }], ["cat", cat], ["dee", dee]] as [string, Entry][]).entries()) {
    const groupId = (await prisma.group.create({ data: { eventId, name: `${i + 1}`, position: i } })).id;
    for (const [who, data, seed] of [[name, entry, i + 1], [`${name}-loser`, { handicap: 30 }, i + 11]] as [string, Entry, number][]) {
      ids[who] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: `${TAG}-${who}-${n}@example.invalid`, seed, status: "confirmed", groupId, ...data } })).id;
    }
    await prisma.match.create({ data: { eventId, stageId: r1, groupId, round: 1, playerAId: ids[name], playerBId: ids[`${name}-loser`], holes: WON } });
  }
  if (typedForDee !== null) await prisma.roundHandicap.create({ data: { eventId, stageId: r1, playerId: ids.dee, override: typedForDee } });
  const named = (id: string) => Object.keys(ids).find((k) => ids[k] === id) ?? id;
  return {
    ids,
    places: async () => {
      const rows = standingRows((await loadEventState(eventId, r1))!);
      return ["cat", "dee"].map((who) => rows.find((r) => r.id === ids[who])!.rank);
    },
    /**
     * Round 1's table ONCE ROUND 2 IS DRAWN. The board of an event of matches is the round being played's, so from the draw it
     * is Round 2's, with nobody placed yet; Round 1's is read on its week sheet and in the report.
     */
    placesAfter: async () => {
      const table = matchTableAfter((await loadEventState(eventId))!, r1);
      return ["cat", "dee"].map((who) => table.find((r) => r.playerId === ids[who])!.position);
    },
    cut: async () => {
      const made = await generateCutRound(eventId, r2, true);
      const met = await prisma.match.findMany({ where: { stageId: r2 }, select: { playerAId: true, playerBId: true } });
      return { made: made.ok, through: [...new Set(met.flatMap((m) => [named(m.playerAId), named(m.playerBId)]))].sort() };
    },
  };
}

describe("the lower handicap index, on the board and at the cut", () => {
  it("10.1 is third and goes through; 10.4 is fourth and does not, and an index changed afterwards moves neither", async () => {
    const e = await seed({ handicap: 10.4 }, { handicap: 10.1 });
    expect(await e.places()).toEqual([4, 3]);
    expect(await e.cut()).toEqual({ made: true, through: ["ann", "bob", "dee"] });

    await prisma.player.update({ where: { id: e.ids.cat }, data: { handicap: 7.2 } });
    expect(await e.placesAfter()).toEqual([4, 3]);
    expect(await e.cut(), "drawn again").toEqual({ made: true, through: ["ann", "bob", "dee"] });
  });

  it("CONTROL: 10.4 and 10.4 share third, and no cut is made through them", async () => {
    const e = await seed({ handicap: 10.4 }, { handicap: 10.4 });
    expect(await e.places()).toEqual([3, 3]);
    expect(await e.cut()).toEqual({ made: false, through: [] });
  });

  it("no handicap index and 11 typed for the round is ahead of 12.0; CONTROL: with nothing typed he is behind it", async () => {
    const none = { handicap: 0, handicapSource: "none" };
    const typed = await seed({ handicap: 12 }, none, 11);
    expect(await typed.places()).toEqual([4, 3]);
    expect((await typed.cut()).through).toEqual(["ann", "bob", "dee"]);

    const bare = await seed({ handicap: 12 }, none);
    expect(await bare.places()).toEqual([3, 4]);
    expect((await bare.cut()).through).toEqual(["ann", "bob", "cat"]);
  });
});
