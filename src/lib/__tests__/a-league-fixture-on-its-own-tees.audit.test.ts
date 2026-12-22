import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A LEAGUE FIXTURE PLAYED FROM ITS OWN TEES GIVES ITS OWN TEES' STROKES IN THE TABLE (12 Dec 2026).
 *
 * A pair in a league says where it played and off which set (`nameMatchVenue`), and the stored result is priced off
 * that. `leagueMeetings` reads the cards again for the points, and gave the week's strokes instead.
 *
 * Worked on paper from the Rules of Handicapping (6.1, 6.2a, Appendix C), par 72 for both sets, a four on every hole
 * from both sides, so the match turns only on the strokes:
 *
 *            index   Whites 72.3 / 136   Blues 70.1 / 120
 *   Alder     7.6       9.4469               6.1708
 *   Birch    12.4      15.2239              11.2681
 *   Cedar    18.5      22.5655              17.7460
 *   Damson   23.3      28.3425              22.8434
 *
 *   foursomes, 50% of the combined unrounded figures, rounded once:
 *   Alder & Birch    12.3354 -> 12        8.7195 -> 9
 *   Cedar & Damson   25.4540 -> 25       20.2947 -> 20
 *   received              13                  11      on S.I. 1 to that number
 *
 * Off the Blues B wins 1, 2, 4, 5, 6, 8 and 10: seven up, six to play after the 12th. 7&6, so SEVEN holes count in a
 * table read by the corrected rules (Rule 3.2a(3)); off the Whites it would have been 8&7, and eight.
 *
 * A season COMPLETED BEFORE the change, counted over the whole card, keeps the thirteen its published table was worked on: nothing about a finished
 * season moves because the app did. One still in play takes the eleven for every week of it, the weeks already scored
 * among them, and its table says its points were corrected.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-league-fixture-on-its-own-tees.audit.test.ts
 */

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { leagueFixtureVenue, leagueMeetings, leagueTable } from "@/lib/services/league";
import { LEAGUE_OWN_TEES_FROM } from "@/lib/domain/rule-dates";

const prisma = new PrismaClient();
const TAG = "zz-league-own-tees";

// Not in hole order, so a stroke on the wrong hole shows; par 4 throughout.
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6];
const PARS = new Array(18).fill(4);
const flat = (s: number) => JSON.stringify(new Array(18).fill(s));

let eventId = "";
let stageId = "";
let clubAId = "";
let clubBId = "";
let matchId = "";
let blueId = "";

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
      organizationId: org.id,
      name: `${TAG} links`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
  });

  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} thursday`,
      status: "live",
      shape: "series",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: `${TAG} links`,
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${process.pid}`,
      registrationToken: `${TAG}r-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      // One set of tees for everyone, so the conversion is unambiguous.
      teePolicy: "one",
    },
  });
  eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });

  const tee = await prisma.tee.create({
    data: { courseId: course.id, name: `${TAG} whites`, courseRating: 72.3, slopeRating: 136, par: 72, position: 0 },
  });
  blueId = (
    await prisma.tee.create({
      data: { courseId: course.id, name: `${TAG} blues`, courseRating: 70.1, slopeRating: 120, par: 72, position: 1 },
    })
  ).id;
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: tee.id } });

  const stage = await prisma.stage.create({
    data: {
      eventId,
      position: 0,
      type: "Round Robin",
      format: "Foursomes",
      holes: 18,
      scoringBasis: "net",
      // Nought: the committee has said nothing, so Appendix C's 50% applies.
      handicapAllowance: 0,
      courseId: course.id,
    },
    select: { id: true },
  });
  stageId = stage.id;

  const clubA = await prisma.group.create({ data: { eventId, name: `${TAG} club A`, position: 0 }, select: { id: true } });
  const clubB = await prisma.group.create({ data: { eventId, name: `${TAG} club B`, position: 1 }, select: { id: true } });
  const carrier = await prisma.group.create({
    data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true },
    select: { id: true },
  });
  clubAId = clubA.id;
  clubBId = clubB.id;

  const sideSpecs = [
    { club: clubA.id, tag: "A", indexes: [7.6, 12.4] },
    { club: clubB.id, tag: "B", indexes: [18.5, 23.3] },
  ];
  const sideId: string[] = [];
  for (const spec of sideSpecs) {
    const side = await prisma.team.create({
      data: { eventId, stageId, name: `${TAG} ${spec.tag}`, seed: 1, clubGroupId: spec.club },
      select: { id: true },
    });
    sideId.push(side.id);
    for (let i = 0; i < spec.indexes.length; i += 1) {
      const p = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${spec.tag}${i}`,
          email: `${TAG}.${spec.tag}${i}@example.invalid`,
          handicap: spec.indexes[i],
          handicapType: "18",
          seed: 1,
          status: "confirmed",
          groupId: spec.club,
        },
        select: { id: true },
      });
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: p.id, position: i } });
    }
    // ONE card for the side, filed under no player — how a shared ball is kept.
    await prisma.teamScorecard.create({
      data: { eventId, stageId, teamId: side.id, playerId: "", strokes: flat(4) },
    });
  }

  const match = await prisma.match.create({
    data: {
      eventId,
      stageId,
      groupId: carrier.id,
      round: 1,
      playerAId: "",
      playerBId: "",
      teamAId: sideId[0],
      teamBId: sideId[1],
      holes: JSON.stringify(new Array(18).fill(null)),
    },
  });
  matchId = match.id;
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Where club B is given a stroke, so wins the hole: S.I. 1 to `received`. Every other hole is halved. */
const wonByB = (received: number, b: string) => SI.map((si) => (si <= received ? b : "H"));

const AFTER = LEAGUE_OWN_TEES_FROM;
const BEFORE = new Date(LEAGUE_OWN_TEES_FROM.getTime() - 1);

/**
 * The pairing's holes and the two clubs' holes won, with the fixture played off `teeId` and scored long before the
 * change, in a season begun before it and completed at `completedAt` (null: still in play).
 */
async function read(teeId: string | null, completedAt: Date | null) {
  await prisma.match.update({ where: { id: matchId }, data: { teeId, scoredAt: new Date("2026-11-19T20:00:00Z") } });
  await prisma.event.update({
    where: { id: eventId },
    data: { createdAt: new Date("2026-11-01T09:00:00Z"), status: completedAt ? "completed" : "live", completedAt },
  });
  const meetings = await leagueMeetings(eventId, stageId, "holes");
  expect(meetings).toHaveLength(1);
  const [p] = meetings[0].pairings;
  const table = await leagueTable(eventId, "holes");
  const won = (id: string) => table.rows.find((r) => r.clubId === id)!.holesWon;
  return { holes: p.holes, b: p.clubB === clubBId ? "B" : "A", won: [won(clubAId), won(clubBId)], corrected: table.corrected };
}

describe("a league fixture played from its own tees", () => {
  it("off the fixture's Blues club B receives 11 while the season is in play, however long ago the week was scored", async () => {
    const r = await read(blueId, null);
    expect(r.holes).toEqual(wonByB(11, r.b));
    expect(r.won).toEqual([0, 7]);
    expect(r.corrected).toContain("own-tees");
  });

  it("and the same in a season completed since", async () => {
    const r = await read(blueId, AFTER);
    expect(r.holes).toEqual(wonByB(11, r.b));
    expect(r.won).toEqual([0, 7]);
  });

  it("a season completed before the change keeps the 13 its table was published on, and is told nothing", async () => {
    const r = await read(blueId, BEFORE);
    expect(r.holes).toEqual(wonByB(13, r.b));
    expect(r.won).toEqual([0, 13]);
    expect(r.corrected).toEqual([]);
  });

  it("CONTROL: a fixture that names no tees is played off the week's Whites, 13, and nothing was corrected", async () => {
    const r = await read(null, null);
    expect(r.holes).toEqual(wonByB(13, r.b));
    expect(r.corrected).not.toContain("own-tees");
  });
});

describe("leagueFixtureVenue", () => {
  it("is the fixture's own tees, course or nine, and the week's (null) when it names neither or the season was completed before", () => {
    const inPlay = { status: "live", completedAt: null };
    const named = { courseKept: false };
    expect(leagueFixtureVenue({ teeId: "t", courseId: null, nine: "full", ...named }, inPlay)).toEqual({ teeId: "t", courseId: null, nine: "full", ...named });
    expect(leagueFixtureVenue({ teeId: null, courseId: null, nine: "back", ...named }, inPlay)).toEqual({ teeId: null, courseId: null, nine: "back", ...named });
    expect(leagueFixtureVenue({ teeId: null, courseId: "c", nine: "", ...named }, { status: "completed", completedAt: AFTER })).toEqual({ teeId: null, courseId: "c", nine: "", ...named });
    expect(leagueFixtureVenue({ teeId: null, courseId: null, nine: "full", ...named }, inPlay)).toBeNull();
    expect(leagueFixtureVenue({ teeId: "t", courseId: "c", nine: "back", ...named }, { status: "completed", completedAt: BEFORE })).toBeNull();
    // A course the app only kept says so to whoever prices it: the week's frozen strokes hold there.
    expect(leagueFixtureVenue({ teeId: null, courseId: "c", nine: "full", courseKept: true }, inPlay)).toMatchObject({ courseId: "c", courseKept: true });
  });
});
