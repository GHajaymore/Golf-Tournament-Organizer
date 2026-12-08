import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE TEAM BOARD, OFF REAL ROWS: A BEST-TWO SIDE IS PLAYED TO A MAXIMUM (FA2, 2026-12-08).
 *
 * The matrix works the arithmetic from the Rules (Maximum Score, Rule 21.2, at net double
 * bogey). This proves the BOARD hands it what it needs: the picks stored beside the strokes
 * (`TeamScorecard.pickedUp`), a withdrawn partner as not playing, and the round's `closedAt`.
 *
 * The fixture: tees 72.0 / 125, par 72, every player off index 0, so every Course Handicap is
 * 0 and a net is the gross. A Best Ball stroke round of 18 par 4s, the committee counting TWO.
 * Everybody makes 4 on holes 2-18 unless said; hole 1, worked by hand:
 *
 *   zz A   5, and three PICKED UP          5 + 6 = 11   +3
 *   zz B   5, 5, 6, 7                       5 + 5 = 10   +2   (ranks ahead of A)
 *   zz C   5, and three BLANK               waiting: not played, level; at the close, 5 + 6: +3
 *   zz D   one starter (5), three WITHDRAWN with no card: each hole 4 + a missing 6, +2,
 *          and hole 1 5 + 6, +3: +37 over 18, "Playing 1 short"
 *
 *   npx vitest run --config vitest.audit.config.ts a-best-two-side-is-played-to-a-maximum
 */

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { teamStandings } from "@/lib/services/teams";
import { TEAM_MAXIMUM_SCORE_FROM } from "@/lib/domain/team";

const prisma = new PrismaClient();
const TAG = "zz-best-two-maximum";

const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const PARS = new Array(18).fill(4);

let eventId = "";
let stageId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Ball = { first: number | "picked" | "blank"; withdrawn?: boolean };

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
      name: `${TAG} saturday`,
      status: "live",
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
      teePolicy: "one",
    },
  });
  eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  const tee = await prisma.tee.create({
    // Rated at its own par (72, the card's), so index 0 is a Course Handicap of exactly 0: a tee of par 71 against
    // this card made everybody a -1 who gave a stroke back at SI 18, +2 on every side (seen on the first run).
    data: { courseId: course.id, name: `${TAG} whites`, courseRating: 72.0, slopeRating: 125, par: 72, position: 0 },
  });
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: tee.id } });

  const stage = await prisma.stage.create({
    data: {
      eventId,
      position: 0,
      type: "Stroke Play Round",
      format: "Best Ball",
      holes: 18,
      scoringBasis: "net",
      handicapAllowance: 0,
      // The committee's term: two scores count.
      countBest: 2,
      courseId: course.id,
    },
    select: { id: true },
  });
  stageId = stage.id;

  const sides: Record<string, Ball[]> = {
    A: [{ first: 5 }, { first: "picked" }, { first: "picked" }, { first: "picked" }],
    B: [{ first: 5 }, { first: 5 }, { first: 6 }, { first: 7 }],
    C: [{ first: 5 }, { first: "blank" }, { first: "blank" }, { first: "blank" }],
    D: [{ first: 5 }, { first: "blank", withdrawn: true }, { first: "blank", withdrawn: true }, { first: "blank", withdrawn: true }],
  };
  for (const [tag, balls] of Object.entries(sides)) {
    const side = await prisma.team.create({
      data: { eventId, stageId, name: `${TAG} ${tag}`, seed: 1 },
      select: { id: true },
    });
    for (let i = 0; i < balls.length; i += 1) {
      const b = balls[i];
      const p = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${tag}${i}`,
          email: `${TAG}.${tag}${i}@example.invalid`,
          handicap: 0,
          handicapType: "18",
          seed: 1,
          status: b.withdrawn ? "withdrawn" : "confirmed",
        },
        select: { id: true },
      });
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: p.id, position: i } });
      // A withdrawn partner returned nothing at all: no card.
      if (b.withdrawn) continue;
      const strokes = [typeof b.first === "number" ? b.first : null, ...new Array(17).fill(4)];
      const pickedUp = [b.first === "picked", ...new Array(17).fill(false)];
      await prisma.teamScorecard.create({
        data: { eventId, stageId, teamId: side.id, matchId: "", playerId: p.id, strokes: JSON.stringify(strokes), pickedUp: JSON.stringify(pickedUp) },
      });
    }
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const board = async () => {
  const rows = await teamStandings(eventId, stageId, "Best Ball", PARS, SI, "net", 0, null, 2);
  return Object.fromEntries(rows.map((r) => [r.name.slice(TAG.length + 1), r]));
};
const closeAt = (at: Date | null) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: at } });

describe("the team board, counting two, off real rows", () => {
  it("open: a pick-up is charged, a blank waits, a withdrawn partner's score is charged and said", async () => {
    await closeAt(null);
    const b = await board();
    expect(b.A.toPar, "A: 5 + a picked-up 6").toBe(3);
    expect(b.A.played).toBe(18);
    expect(b.B.toPar, "B: 5 + 5").toBe(2);
    expect(b.B.place! < b.A.place!, "two bogeys rank ahead of a bogey and pick-ups").toBe(true);
    expect(b.C.played, "C's hole 1 waits for its second score").toBe(17);
    expect(b.C.toPar, "a blank is never a pick-up").toBe(0);
    expect(b.D.toPar, "D: +3 on hole 1, +2 on each of the other 17").toBe(3 + 17 * 2);
    expect(b.D.short).toBe(1);
    expect(b.A.short).toBe(0);
  });

  it("closed after the ruling: C's three blanks on hole 1 are charged, so 5 + 6", async () => {
    await closeAt(new Date(TEAM_MAXIMUM_SCORE_FROM.getTime() + 86_400_000));
    const b = await board();
    expect(b.C.played).toBe(18);
    expect(b.C.toPar).toBe(3);
    expect(b.A.toPar).toBe(3);
  });

  it("closed BEFORE the ruling: the result it was closed on stands (5A(7)) — the shorter sum, +1", async () => {
    await closeAt(new Date(TEAM_MAXIMUM_SCORE_FROM.getTime() - 86_400_000));
    const b = await board();
    expect(b.C.toPar).toBe(1);
    expect(b.A.toPar).toBe(1);
    expect(b.D.short, "nothing is said short on a round scored as it was posted").toBe(0);
  });
});
