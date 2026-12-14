import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { leagueMeetings, leaguePlayoffs, leagueTable } from "@/lib/services/league";
import { teamMatchBoard } from "@/lib/services/teams";
import { LeagueMeetings } from "@/components/LeagueMeetings";

/**
 * A LEAGUE MEETING IS COMPLETE ONLY WHEN EVERY PAIRING IS FINISHED
 * (QA gate on the team-match train, 8 Dec 2026).
 *
 * The meeting's points come from `pairingFinished` (league-meeting.ts), and a
 * Nassau pairing is finished only when all three of its matches are decided.
 * `complete` asked `matchIsOver`, a second rule: a Nassau closed out on the
 * eighteen with its back nine still live counted as a meeting with a result,
 * on 0-0 points — Played went up, the head-to-head took a halve, and a level
 * play-off meeting asked the organizer for a play-off hole while the back
 * nine was still being played.
 *
 * Two clubs, a season week and a play-off final (top 2), one four-ball each,
 * scratch and gross so the cards decide it. Home's better ball, hole by hole:
 *
 *   LIVE      A A A A A A A H H | A H . . . . . . .
 *             Front nine: home 5 up with 4 to play at the 5th, decided.
 *             The eighteen: 8 up with 7 to play at the 11th, closed out 8&7.
 *             Back nine: home 1 up with 7 to play, STILL LIVE.
 *   FINISHED  the same, then 12-18 halved: the back nine is home's, 1 up.
 *
 * By hand:
 *   nassau, LIVE      not finished: no points, not Played, no play-off hole.
 *   nassau, FINISHED  front, back and overall to home: 3-0. Holes won (up to
 *                     the eighteen's closeout, as the points count them): 8-0.
 *   nassau, LIVE, round CLOSED  the players walked in (Golf Pro, 8 Dec 2026): the
 *                     undecided back nine is halved, 2.5-0.5, Played 1, holes 8-0.
 *   match,  LIVE      (control) 8&7 is a finished match: 1-0, Played 1, holes 8-0.
 */

const prisma = new PrismaClient();
const TAG = "zz-league-meeting-finished";

const LIVE = "AAAAAAAHH" + "AH" + ".......";
const FINISHED = "AAAAAAAHH" + "AH" + "HHHHHHH";

let eventId = "";
let seasonStageId = "";
let homeId = "";
let awayId = "";
/** The season week's two sides, home then away. */
let weekSides: string[] = [];
/** Every scorecard, with the side it belongs to, so a test can rewrite the cards. */
const scorecards: { id: string; home: boolean }[] = [];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** One side's gross on each hole from a string of who won it; "." is not played. */
function gross(card: string, home: boolean): (number | null)[] {
  return [...card].map((c) => {
    if (c === ".") return null;
    if (c === "H") return 4;
    return (c === "A") === home ? 3 : 5;
  });
}

/** The stored match card (home is side A), as the score entry writes it: the pairs' table reads this. */
function stored(card: string): ("A" | "B" | "H" | null)[] {
  return [...card].map((c) => (c === "A" || c === "B" || c === "H" ? c : null));
}

async function setCards(card: string) {
  for (const s of scorecards) {
    await prisma.teamScorecard.update({
      where: { id: s.id },
      data: { strokes: JSON.stringify(gross(card, s.home)) },
    });
  }
  await prisma.match.updateMany({ where: { eventId }, data: { holes: JSON.stringify(stored(card)) } });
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
      leaguePlayoffClubs: 2,
      // What the pairs' table (`teamMatchBoard`) scores by; the league readers are told the system.
      leaguePoints: "nassau",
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
  homeId = (await prisma.group.create({ data: { eventId, name: `${TAG} home`, position: 0 }, select: { id: true } })).id;
  awayId = (await prisma.group.create({ data: { eventId, name: `${TAG} away`, position: 1 }, select: { id: true } })).id;
  const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true }, select: { id: true } });

  // Position 0 is the season week; position 1, the last team round, is the
  // play-off final for a top two.
  for (let w = 0; w < 2; w += 1) {
    const stage = await prisma.stage.create({
      data: { eventId, position: w, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100 },
      select: { id: true },
    });
    if (w === 0) seasonStageId = stage.id;
    const sides: string[] = [];
    if (w === 0) weekSides = sides;
    for (const [which, parent] of [["home", homeId], ["away", awayId]] as const) {
      const side = await prisma.team.create({
        data: { eventId, stageId: stage.id, name: `${TAG} w${w} ${which}`, seed: 1, clubGroupId: parent },
        select: { id: true },
      });
      sides.push(side.id);
      for (let i = 0; i < 2; i += 1) {
        const player = await prisma.player.create({
          data: {
            eventId,
            name: `${TAG} w${w}${which}${i}`,
            email: `${TAG}-w${w}${which}${i}@example.invalid`,
            handicap: 0,
            seed: 1,
            status: "confirmed",
            groupId: parent,
          },
          select: { id: true },
        });
        await prisma.teamMember.create({ data: { teamId: side.id, playerId: player.id, position: i } });
        const sc = await prisma.teamScorecard.create({
          data: { eventId, stageId: stage.id, teamId: side.id, playerId: player.id, strokes: JSON.stringify(gross(LIVE, which === "home")) },
          select: { id: true },
        });
        scorecards.push({ id: sc.id, home: which === "home" });
      }
    }
    await prisma.match.create({
      data: {
        eventId, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: "", playerBId: "",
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

type System = "match" | "nassau";

/** The season week's meeting, home first. */
async function meeting(system: System) {
  const [m] = await leagueMeetings(eventId, seasonStageId, system);
  const homeFirst = m.clubAId === homeId;
  return { complete: m.complete, points: homeFirst ? [m.pointsA, m.pointsB] : [m.pointsB, m.pointsA] };
}

/** The table's columns for each club, home first. */
async function table(system: System) {
  const t = await leagueTable(eventId, system);
  const row = (id: string) => {
    const r = t.rows.find((x) => x.clubId === id);
    if (!r) throw new Error(`no row for ${id}`);
    return { points: r.points, played: r.played, won: r.won, holesWon: r.holesWon, holesLost: r.holesLost };
  };
  return { home: row(homeId), away: row(awayId), unsettled: t.unsettled };
}

async function playoffs(system: System) {
  const p = await leaguePlayoffs(eventId, system);
  if (!p) throw new Error("the league has no play-offs");
  return { awaitingHole: p.rounds[0].awaitingHole, champion: p.champion };
}

describe("a league meeting is complete only when every pairing is finished", () => {
  it("nassau: a match won on the eighteen with its back nine live is not a result", async () => {
    await setCards(LIVE);
    expect(await meeting("nassau")).toEqual({ complete: false, points: [0, 0] });
    expect(await table("nassau")).toEqual({
      home: { points: 0, played: 0, won: 0, holesWon: 0, holesLost: 0 },
      away: { points: 0, played: 0, won: 0, holesWon: 0, holesLost: 0 },
      unsettled: 1,
    });
    // The final is level on 0-0 only because nothing is finished: no play-off hole is asked for.
    expect(await playoffs("nassau")).toEqual({ awaitingHole: [], champion: null });
  });

  it("nassau: once the back nine is decided, the meeting is a result, 3-0", async () => {
    await setCards(FINISHED);
    expect(await meeting("nassau")).toEqual({ complete: true, points: [3, 0] });
    expect(await table("nassau")).toEqual({
      home: { points: 3, played: 1, won: 1, holesWon: 8, holesLost: 0 },
      away: { points: 0, played: 1, won: 0, holesWon: 0, holesLost: 8 },
      unsettled: 0,
    });
    expect(await playoffs("nassau")).toEqual({ awaitingHole: [], champion: homeId });
  });

  it("nassau walk-in: the same live card once the organizer CLOSES the round is finished, the back nine halved", async () => {
    // Golf Pro, 8 Dec 2026: front A 1, overall A 1, the undecided back nine ½ each (not to home, who leads it): 2.5-0.5.
    await setCards(LIVE);
    await prisma.stage.updateMany({ where: { eventId }, data: { closedAt: new Date("2026-12-03T20:00:00Z") } });
    try {
      expect(await meeting("nassau")).toEqual({ complete: true, points: [2.5, 0.5] });
      expect(await table("nassau")).toEqual({
        home: { points: 2.5, played: 1, won: 1, holesWon: 8, holesLost: 0 },
        away: { points: 0.5, played: 1, won: 0, holesWon: 0, holesLost: 8 },
        unsettled: 0,
      });
      expect(await playoffs("nassau")).toEqual({ awaitingHole: [], champion: homeId });
    } finally {
      // Reopened, it is live again and the half is withdrawn.
      await prisma.stage.updateMany({ where: { eventId }, data: { closedAt: null } });
    }
    expect(await meeting("nassau")).toEqual({ complete: false, points: [0, 0] });
  });

  it("CONTROL match play: the same live card is a finished match, 8&7", async () => {
    await setCards(LIVE);
    expect(await meeting("match")).toEqual({ complete: true, points: [1, 0] });
    expect(await table("match")).toEqual({
      home: { points: 1, played: 1, won: 1, holesWon: 8, holesLost: 0 },
      away: { points: 0, played: 1, won: 0, holesWon: 0, holesLost: 8 },
      unsettled: 0,
    });
    expect(await playoffs("match")).toEqual({ awaitingHole: [], champion: homeId });
  });
});

/**
 * THE SCREENS SAY WHAT THE TABLE SAYS (Principal Engineer's read, 8 Dec 2026). The same Nassau walk-in (LIVE card,
 * back nine undecided), by hand: round CLOSED, front A 1 + overall A 1 + back nine halved = 2.5 - 0.5, Played 1;
 * round OPEN, not finished: Played 0, nothing.
 *   - the pairs' table (`teamMatchBoard`, the leaderboard's and the public board's) must read as the league table;
 *   - the meeting card's row (`LeagueMeetings`) must read as the meeting total above it.
 */
describe("a closed Nassau walk-in reads the same on every screen", () => {
  async function pairsTable() {
    const rows = await teamMatchBoard(eventId, seasonStageId, "Four-Ball");
    const row = (id: string) => {
      const r = rows.find((x) => x.teamId === id);
      if (!r) throw new Error(`no pairs' row for ${id}`);
      return { played: r.played, wins: r.wins, points: r.points };
    };
    return { home: row(weekSides[0]), away: row(weekSides[1]) };
  }
  async function card() {
    const meetings = await leagueMeetings(eventId, seasonStageId, "nassau");
    return renderToStaticMarkup(createElement(LeagueMeetings, { meetings, system: "nassau", desk: null }));
  }
  const count = (html: string, text: string) => html.split(text).length - 1;

  it("round closed: the pairs' table is Played 1, 2.5 - 0.5, as the league table", async () => {
    await setCards(LIVE);
    await prisma.stage.update({ where: { id: seasonStageId }, data: { closedAt: new Date("2026-12-03T20:00:00Z") } });
    try {
      expect(await pairsTable()).toEqual({
        home: { played: 1, wins: 1, points: 2.5 },
        away: { played: 1, wins: 0, points: 0.5 },
      });
      // The meeting card: the total and its one row both 2.50 - 0.50; never the live 2.00 - 0.00.
      const html = await card();
      expect(count(html, "2.50 – 0.50"), html).toBe(2);
      expect(html).not.toContain("2.00 – 0.00");
      expect(html).not.toContain("points count when it is finished.");
    } finally {
      await prisma.stage.update({ where: { id: seasonStageId }, data: { closedAt: null } });
    }
  });

  it("CONTROL round open: the pairs' table moves nothing, and the row is a dash under a 0.00 - 0.00 total", async () => {
    await setCards(LIVE);
    expect(await pairsTable()).toEqual({
      home: { played: 0, wins: 0, points: 0 },
      away: { played: 0, wins: 0, points: 0 },
    });
    const html = await card();
    expect(count(html, "0.00 – 0.00"), html).toBe(1);
    expect(html).not.toContain("2.00 – 0.00");
    expect(html).toContain("back nine unfinished");
    expect(html).toContain("is not in the table yet.");
  });
});
