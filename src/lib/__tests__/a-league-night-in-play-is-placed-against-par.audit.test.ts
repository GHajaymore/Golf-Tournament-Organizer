import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

import { weekViewFor } from "@/lib/services/week-view";

/**
 * A LEAGUE NIGHT STILL BEING PLAYED IS PLACED AGAINST PAR FOR THE HOLES PLAYED,
 * NOT ON THE RAW TOTAL (old draft #1493; QA's gate, section 101.1, 2 Jan 2027).
 *
 * While a night is open the cards are different distances round. Two cards
 * over different numbers of holes are compared the way every leaderboard
 * compares them: the score so far against the par of the holes played. A raw
 * total cannot do it, because in stroke play the raw total only goes UP as a
 * player goes round, so the fewest holes played is always "1st".
 *
 * Rules of Golf, Rule 3.3a: the winner of stroke play is the player who
 * completes the round in the fewest total strokes. Nobody six holes in has a
 * total for the round; what they have is a score for six holes, and six holes
 * in 25 on six par 4s (par 24) is ONE OVER, which is behind a finished round
 * of 72 on eighteen par 4s (par 72), which is LEVEL.
 *
 * EVERY EXPECTED FIGURE IS WORKED BY HAND in the comment above its row, from
 * the cards, on par 4 at every hole, stroke index 1 to 18 in hole order, on a
 * course with no rating at a 100% allowance (so a course handicap is the index
 * and the playing handicap is the same whole number). None is read from the
 * app. Each row prints the sheet as a member reads it, so a red names what was
 * printed.
 *
 * Invented names throughout.
 *
 *   npx vitest run --config vitest.audit.config.ts a-league-night-in-play-is-placed-against-par
 */

const prisma = new PrismaClient();
const TAG = "zz-night-in-play";
const PARS: number[] = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

type Card = (number | null)[];

/** Eighteen holes, every one in `each` strokes but the first `extra` holes, which take one more. */
const round = (each: number, extra = 0): Card => PARS.map((_, i) => each + (i < extra ? 1 : 0));
/** The first six holes only, as given; the other twelve not yet played. */
const sixHoles = (first: number[]): Card => PARS.map((_, i) => (i < 6 ? first[i] : null));

let orgId = "";
let courseId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

interface Night {
  eventId: string;
  stageId: string;
}

/** One league night of its own: a league, one week, the people named and their cards. */
async function night(
  name: string,
  scoringBasis: "gross" | "net",
  closed: boolean,
  field: Array<{ who: string; handicap: number; card: Card }>,
): Promise<Night> {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      shape: "series",
      format: "stroke",
      status: "live",
      dates: "",
      course: `${TAG} links`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name.replace(/\W/g, "")}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
      customYards: JSON.stringify(new Array(18).fill(380)),
      courseId,
    },
    select: { id: true },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      description: "Week 1",
      type: "Stroke Play Round",
      format: "Stroke Play",
      holes: 18,
      nine: "full",
      scoringBasis,
      handicapAllowance: 100,
      courseId,
      closedAt: closed ? new Date() : null,
    },
    select: { id: true },
  });
  for (const [i, f] of field.entries()) {
    const player = await prisma.player.create({
      data: {
        eventId: event.id,
        name: `${TAG} ${f.who}`,
        email: `${TAG}-${event.id.slice(-6)}-${f.who}@example.invalid`.toLowerCase(),
        seed: i + 1,
        status: "confirmed",
        handicap: f.handicap,
        handicapType: "18",
      },
      select: { id: true },
    });
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: player.id, strokes: JSON.stringify(f.card) },
    });
  }
  return { eventId: event.id, stageId: stage.id };
}

/**
 * This week, as a member reads it: "name place, figure thru holes", in the
 * sheet's own order, on the figure the night is ranked on.
 */
async function printed(n: Night, figure: "gross" | "net"): Promise<string[]> {
  const view = await weekViewFor(n.eventId, n.stageId);
  expect(view, "the week sheet did not build").toBeTruthy();
  expect(view!.stageId, "the sheet opened a different round").toBe(n.stageId);
  expect(view!.basis, "the night is ranked on another figure than the one this row set").toBe(figure);
  return view!.results.map(
    (r) => `${r.name.replace(`${TAG} `, "")} ${r.position === null ? "no place" : `place ${r.position}`}, ${r[figure]} thru ${r.thru}`,
  );
}

let openGross: Night;
let openNet: Night;
let closedGross: Night;
let levelGross: Night;

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  courseId = (
    await prisma.course.create({
      data: {
        organizationId: orgId,
        name: `${TAG} links`,
        city: "",
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(new Array(18).fill(380)),
        strokeIndex: JSON.stringify(SI),
      },
      select: { id: true },
    })
  ).id;

  // Ann is round in eighteen 4s. Bea has played six: five 4s and a 5.
  const annLevel = { who: "Ann", handicap: 0, card: round(4) };
  const beaOneOverThruSix = { who: "Bea", handicap: 0, card: sixHoles([4, 4, 4, 4, 4, 5]) };

  openGross = await night("open gross", "gross", false, [annLevel, beaOneOverThruSix]);
  closedGross = await night("closed gross", "gross", true, [annLevel, beaOneOverThruSix]);
  // On net Ann plays off 18 and is round in eighteen 5s; Bea plays off scratch, the same six holes.
  openNet = await night("open net", "net", false, [{ who: "Ann", handicap: 18, card: round(5) }, beaOneOverThruSix]);
  // Ann round in eighteen 4s, Bea six 4s and no more yet, Cal round in two 5s and sixteen 4s.
  levelGross = await night("level gross", "gross", false, [
    annLevel,
    { who: "Bea", handicap: 0, card: sixHoles([4, 4, 4, 4, 4, 4]) },
    { who: "Cal", handicap: 0, card: round(4, 2) },
  ]);
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a gross league night still open", () => {
  /**
   * BY HAND.
   *   Ann  18 holes x 4 = 72 strokes. Par for her 18 holes: 18 x 4 = 72. 72 - 72 = LEVEL.
   *   Bea  4+4+4+4+4+5 = 25 strokes over 6 holes. Par for her 6 holes: 6 x 4 = 24. 25 - 24 = ONE OVER.
   * Level is better than one over: Ann is first and Bea second.
   * The raw totals say the opposite (25 is fewer than 72), which is the fault: six holes "1st" over a level round.
   */
  it("a level 72 thru 18 is placed above 25 thru 6", async () => {
    expect(
      await printed(openGross, "gross"),
      "the open night's places, as printed on the week sheet (Ann is level par thru 18, Bea one over thru 6)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea place 2, 25 thru 6"]);
  });

  /**
   * BY HAND.
   *   Ann  72 strokes on a par of 72: LEVEL.
   *   Bea  6 x 4 = 24 strokes on a par of 6 x 4 = 24: LEVEL.
   *   Cal  5+5 and sixteen 4s = 10 + 64 = 74 strokes on a par of 72: TWO OVER.
   * Ann and Bea stand level and share first; no countback separates a card still in play from one that is in.
   * Two share first, so the next place is third (as every board numbers a tie): Cal is third.
   * On raw totals Bea's 24 is "1st" alone and Ann's 72 "2nd".
   */
  it("two who stand level thru different holes share the place, and the next is third", async () => {
    const rows = await printed(levelGross, "gross");
    expect(
      // Ann and Bea are level, so which is listed first is not the point: read by name.
      [...rows].sort(),
      "the open night's places, as printed (Ann level thru 18 and Bea level thru 6 share first; Cal is two over)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea place 1, 24 thru 6", "Cal place 3, 74 thru 18"]);
    expect(rows[2], "the player two over is listed beneath the two who are level").toBe("Cal place 3, 74 thru 18");
  });
});

describe("a net league night still open", () => {
  /**
   * BY HAND. Stroke index 1 to 18, so a playing handicap of 18 is one stroke at every hole.
   *   Ann  off 18: 18 holes x 5 = 90 gross, less 18 strokes = net 72. Par for 18 holes 72. 72 - 72 = LEVEL.
   *   Bea  off scratch: 4+4+4+4+4+5 = 25 gross over 6 holes, no strokes = net 25. Par for 6 holes 24. ONE OVER.
   * Ann is first on net. (On gross she would be eighteen over and behind Bea, so a sheet that placed a net
   * night on gross against par would fail here too.) Raw net totals say 25 before 72: the fault.
   */
  it("a level net 72 thru 18 is placed above net 25 thru 6", async () => {
    expect(
      await printed(openNet, "net"),
      "the open net night's places, as printed (Ann is level on net thru 18, Bea one over thru 6)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea place 2, 25 thru 6"]);
  });
});

describe("THE CONTROL: the same gross night once the committee has closed it", () => {
  /**
   * BY HAND. Nobody is still out. Rule 3.3c: a round with a hole not holed out is not completed, and holds no
   * place. Ann completed it in 72 and is first; Bea's six holes in 25 are listed beneath without a place.
   * This is right on main today and a cure of the open night must leave it exactly so.
   */
  it("is unchanged: the 72 is first and the six holes are listed beneath without a place", async () => {
    expect(
      await printed(closedGross, "gross"),
      "the closed night's places, as printed (only Ann completed the round)",
    ).toEqual(["Ann place 1, 72 thru 18", "Bea no place, 25 thru 6"]);
  });
});
