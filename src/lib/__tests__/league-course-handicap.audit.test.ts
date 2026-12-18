import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN INTERCLUB LEAGUE FOUR-BALL IS PRICED OFF THE COURSE HANDICAP, LIKE EVERY
 * OTHER READER OF THE SAME MATCH.
 *
 * `leagueMeetings` scored the match off `Player.handicap` — the roster INDEX,
 * applying only the allowance — while the stored result (`recomputeTeamMatch`),
 * the score-entry dots and the printed card convert to the Course Handicap
 * first. On a rated tee those are different numbers, and because a team match
 * takes its strokes off the LOWEST handicap in the four and allocates them per
 * hole, the difference lands on the hardest holes and flips hole winners — so
 * the league table, the holes-won tiebreak and the play-off seeding were scored
 * off a figure the members' own cards never used.
 *
 * `league-week.audit.test.ts` cannot see this: it plays scratch (handicap 0) off
 * unrated tees, where index and Course Handicap coincide. This one gives one
 * player a real index on a slope-140 tee, so the two diverge, and pins that the
 * meeting reads the Course-Handicap answer.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { leagueMeetings } from "@/lib/services/league";

const prisma = new PrismaClient();
const TAG = "zz-league-coursehcp";

// Stroke index 1..18, so a hole's number is its difficulty; par 4 throughout.
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const PARS = new Array(18).fill(4);
const flat = (s: number) => JSON.stringify(new Array(18).fill(s));

/** Slope 140, rating = par: the only thing separating index from Course
 *  Handicap is the slope. Index 10 → Course Handicap round(10 x 140/113) = 12. */
const SLOPE = 155;
const RATING = 72;

let eventId = "";
let stageId = "";
let clubBId = "";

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
    data: { courseId: course.id, name: `${TAG} blues`, courseRating: RATING, slopeRating: SLOPE, par: 72, position: 0 },
  });
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: tee.id } });

  const stage = await prisma.stage.create({
    data: {
      eventId,
      position: 0,
      type: "Round Robin",
      format: "Four-Ball",
      holes: 18,
      // NET: a gross match gives nobody a stroke (`playsOffInMatch`), and this one is about the strokes.
      scoringBasis: "net",
      handicapAllowance: 100,
      courseId: course.id,
    },
    select: { id: true },
  });
  stageId = stage.id;

  const clubA = await prisma.group.create({ data: { eventId, name: `${TAG} club A`, position: 0 }, select: { id: true } });
  const clubB = await prisma.group.create({ data: { eventId, name: `${TAG} club B`, position: 1 }, select: { id: true } });
  const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true }, select: { id: true } });
  clubBId = clubB.id;

  // Side A: two scratch players. Side B: one scratch and one 6-index — the one
  // the slope conversion moves (index 6 -> Course Handicap 8 at slope 155). Kept under ten strokes so
  // the match is never closed out (10 holes up on the 10th) and the count can still move. Everyone plays
  // a flat 4, so the match turns entirely on who receives a stroke where.
  const sideSpecs = [
    { club: clubA.id, tag: "A", players: [0, 0] },
    { club: clubB.id, tag: "B", players: [0, 6] },
  ];
  const sideId: string[] = [];
  for (const spec of sideSpecs) {
    const side = await prisma.team.create({
      data: { eventId, stageId, name: `${TAG} ${spec.tag}`, seed: 1, clubGroupId: spec.club },
      select: { id: true },
    });
    sideId.push(side.id);
    for (let i = 0; i < spec.players.length; i += 1) {
      const p = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${spec.tag}${i}`,
          email: `${TAG}.${spec.tag}${i}@example.invalid`,
          handicap: spec.players[i],
          handicapType: "18",
          seed: 1,
          status: "confirmed",
          groupId: spec.club,
        },
        select: { id: true },
      });
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: p.id, position: i } });
      await prisma.teamScorecard.create({
        data: { eventId, stageId, teamId: side.id, playerId: p.id, strokes: flat(4) },
      });
    }
  }

  await prisma.match.create({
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
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a league four-ball is scored off the Course Handicap", () => {
  it("prices off the Course Handicap — the result moves with the tee's slope", async () => {
    const holesForB = async () => {
      const meetings = await leagueMeetings(eventId, stageId, "holes");
      expect(meetings).toHaveLength(1);
      // The HOLES club B won on the card, not the points: under the holes system a match
      // closed out on the 13th pays 6 + 3.5 and one closed out on the 11th 8 + 1.5, both 9.5,
      // because the halves counted shrink as the lead grows. The holes are what the slope moves.
      const [pairing] = meetings[0].pairings;
      const side = pairing.clubB === clubBId ? "B" : "A";
      return pairing.holes.filter((h) => h === side).length;
    };

    // Slope 155: the 6-index player's Course Handicap is round(6 x 155/113) =
    // round(8.23) = 8 — two strokes more than his raw index would give, so those
    // strokes reach two more holes and flip them: B wins holes 1-8.
    const rated = await holesForB();

    // Flatten the slope to 113 and the rating to par: a Course Handicap then
    // EQUALS the raw index. If the league scored off the raw index all along,
    // nothing about the result can change.
    await prisma.tee.updateMany({
      where: { course: { events: { some: { eventId } } } },
      data: { slopeRating: 113, courseRating: 72 },
    });
    const neutral = await holesForB();

    // The holes moved when the slope did — impossible off the raw index.
    // Reverting the fix (scoring off Player.handicap) makes these equal and
    // turns this red.
    expect(rated, "holes won under a rated tee vs a neutral one").not.toBe(neutral);
    // Worked by hand: 8 holes on the rated tee, 6 (the index itself) on the neutral one.
    expect([rated, neutral]).toEqual([8, 6]);
  });
});

/**
 * AND OFF THE ALLOWANCE OF THAT HANDICAP BEFORE IT IS ROUNDED (Rule 6.2a).
 *
 * The one reader `every-reader-takes-the-allowance-of-one-figure.audit.test.ts`
 * did not put a value behind: breaking the league's pricing to take 90% of the
 * rounded figure left every test green (2026-10-13). After the test above the
 * tees are neutral — slope 113, rating equal to par — so an index is its own
 * course handicap before rounding:
 *
 *     10.5 at 90%   Rule: 9.45, plays off 9      rounded first: 11, 9.9, plays off 10
 *
 * Four identical cards, a four on every hole, and the other three players are
 * scratch — so the match is played off nought, and the one handicapped ball
 * wins exactly the holes it has a stroke on. Stroke index is hole order: nine
 * holes by the Rule, and the 10th halved.
 */
describe("a league four-ball takes its allowance of the handicap before rounding", () => {
  it("gives the 10.5 nine strokes at 90%, so the 10th is halved", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { handicapAllowance: 90 } });
    const b1 = await prisma.player.findFirstOrThrow({ where: { eventId, name: `${TAG} B1` } });
    await prisma.player.update({ where: { id: b1.id }, data: { handicap: 10.5 } });

    const [meeting] = await leagueMeetings(eventId, stageId, "holes");
    expect(meeting.pairings).toHaveLength(1);
    const pairing = meeting.pairings[0];
    // Whichever letter club B's side is filed under in this pairing.
    const theirs = pairing.clubB === clubBId ? "B" : "A";
    expect(pairing.holes.slice(0, 9), "the nine holes the Rule gives a stroke on").toEqual(new Array(9).fill(theirs));
    expect(pairing.holes[9], "a stroke on the 10th is 90% of the ROUNDED handicap").not.toBe(theirs);
  });
});
