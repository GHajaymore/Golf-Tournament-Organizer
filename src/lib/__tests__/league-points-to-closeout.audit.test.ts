import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { leagueMeetings } from "@/lib/services/league";

/**
 * LEAGUE POINTS COUNT ONLY UP TO THE CLOSEOUT, THROUGH THE WEEK SHEET
 * (foundation audit S3, 6 Dec 2026).
 *
 * Two clubs meet in one league week, one four-ball each of two kinds, scratch
 * and gross so the cards decide it:
 *
 *   closed out   home better ball wins holes 1-4, 5-15 halved, AWAY wins 16-18.
 *                Home leads 4 with 3 to play on the 15th: 4&3. The three holes
 *                the four played on are not part of the match.
 *   to the 18th  home wins hole 1, the rest halved: 1 UP, nothing to cut.
 *
 * By hand, holes system: closed out [4 + 11/2, 5.5] = [9.5, 5.5]; to the 18th
 * [1 + 17/2, 8.5] = [9.5, 8.5]; the meeting 19 v 14 (the old sum gave away 3).
 * Match system: home wins both, 2 v 0.
 */

const prisma = new PrismaClient();
const TAG = "zz-league-closeout";

let eventId = "";
let stageId = "";
let homeId = "";
let awayId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** Home's gross on each hole, and away's, from a string of who wins each hole. */
function strokes(cardOfHoles: string): { home: number[]; away: number[] } {
  const home: number[] = [];
  const away: number[] = [];
  for (const c of cardOfHoles) {
    home.push(c === "A" ? 3 : c === "B" ? 5 : 4);
    away.push(c === "A" ? 5 : c === "B" ? 3 : 4);
  }
  return { home, away };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} thursday night`,
      status: "live",
      shape: "series",
      format: "stroke",
      formationRule: "balanced",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  eventId = event.id;
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100 },
    select: { id: true },
  });
  stageId = stage.id;
  homeId = (await prisma.group.create({ data: { eventId, name: `${TAG} home`, position: 0 }, select: { id: true } })).id;
  awayId = (await prisma.group.create({ data: { eventId, name: `${TAG} away`, position: 1 }, select: { id: true } })).id;
  const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true }, select: { id: true } });

  const cards = ["AAAA" + "H".repeat(11) + "BBB", "A" + "H".repeat(17)];
  for (let p = 0; p < cards.length; p += 1) {
    const s = strokes(cards[p]);
    const sides: string[] = [];
    for (const [which, parent, gross] of [["home", homeId, s.home], ["away", awayId, s.away]] as const) {
      const side = await prisma.team.create({
        data: { eventId, stageId, name: `${TAG} p${p} ${which}`, seed: p + 1, clubGroupId: parent },
        select: { id: true },
      });
      sides.push(side.id);
      for (let i = 0; i < 2; i += 1) {
        const player = await prisma.player.create({
          data: {
            eventId,
            name: `${TAG} p${p}${which}${i}`,
            email: `${TAG}-p${p}${which}${i}@example.invalid`,
            handicap: 0,
            seed: 1,
            status: "confirmed",
            groupId: parent,
          },
          select: { id: true },
        });
        await prisma.teamMember.create({ data: { teamId: side.id, playerId: player.id, position: i } });
        await prisma.teamScorecard.create({
          data: { eventId, stageId, teamId: side.id, playerId: player.id, strokes: JSON.stringify(gross) },
        });
      }
    }
    await prisma.match.create({
      data: {
        eventId, stageId, groupId: carrier.id, round: 1, playerAId: "", playerBId: "",
        teamAId: sides[0], teamBId: sides[1],
        holes: JSON.stringify(new Array(18).fill(null)),
      },
    });
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** The meeting's points, home first, whichever way round the sheet files the clubs. */
async function points(system: "match" | "holes" | "nassau") {
  const [m] = await leagueMeetings(eventId, stageId, system);
  return m.clubAId === homeId ? [m.pointsA, m.pointsB] : [m.pointsB, m.pointsA];
}

describe("the league week sheet counts holes only up to the closeout", () => {
  it("holes: the three holes played on after a 4&3 belong to nobody", async () => {
    // [9.5 + 9.5, 5.5 + 8.5]; summing every hole gave away [19, 17].
    expect(await points("holes")).toEqual([19, 14]);
  });

  it("match: both four-balls are home's", async () => {
    expect(await points("match")).toEqual([2, 0]);
  });

  it("nassau: the back nine is its own match, holes played after the eighteen's closeout count for it", async () => {
    // Closed out card: front A, overall A (4&3), back nine B 2&1 on the 17th = [2, 1].
    // 1 UP card: front A, back nine halved all played = 0.5 each, overall A = [2.5, 0.5].
    expect(await points("nassau")).toEqual([4.5, 1.5]);
  });
});
