import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";
import { roundHandicapsFor, freezeRoundHandicaps } from "../services/round-handicap";
import { handicapsForRound, frozenParNotice } from "../services/handicaps";

/**
 * A COURSE HANDICAP IS WORKED FROM THE PAR OF THE CARD BEING SCORED, ON REAL ROWS (GP-1a, 6 Dec 2026).
 *
 * The ruling's own case: a card of 72, a set of whites TYPED at par 70 (CR 69.4, Slope 124), and a
 * ladies' set typed 72 (CR 73.1, Slope 130). Every reader of a round (the board, the round's own
 * handicap list, the list a card's tee name comes from) must price off 72, the par the holes are
 * counted against, so that net to-par = gross - CR - Index x Slope/113 (Rule 6.1). Worked in whole
 * numbers by the Golf Pro's route; the old code gave every one of these two strokes more (and 12.5 at
 * 95%, one).
 *
 * And the frozen round (the Golf Pro's follow-up (b)): a round frozen by the old code (`frozenPar` null)
 * keeps the figures it froze, and the committee is told; a round whose freeze wrote `frozenPar` is not.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-card-par";
const CARD = new Array(18).fill(4);
const CARD_PAR = 72;

const WHITE = { cr10: 694, slope: 124, typed: 70 };
const RED = { cr10: 731, slope: 130, typed: 72 };
const FIELD = {
  low: { i10: 42, set: WHITE },
  mid: { i10: 125, set: WHITE },
  high: { i10: 183, set: WHITE },
  lady: { i10: 183, set: RED },
} as const;
type Who = keyof typeof FIELD;

/** The numerator over 1130 of `Index x Slope/113 + CR - P`, P the card's par: in whole numbers. */
const numer = (who: Who, par = CARD_PAR) => FIELD[who].i10 * FIELD[who].set.slope + 113 * (FIELD[who].set.cr10 - 10 * par);
const halfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));
/** Rule 6.1b: a nine's index is half the 18-hole index ROUNDED TO A TENTH (5.1c, .05 up); tenths in, tenths out. */
const halfIndex10 = (i10: number) => Math.floor((i10 + 1) / 2);
/** A nine's numerator over 2260: (I9 x S/113 + CR/2 - P/2) in whole numbers. */
const nineNumer = (who: Who, par = CARD_PAR) => 2 * halfIndex10(FIELD[who].i10) * FIELD[who].set.slope + 113 * (FIELD[who].set.cr10 - 10 * par);
const byTheRules = (who: Who, pct: number) => halfUp(pct * numer(who), 113_000);

const ids = { event: "", medal: "", ninety: "", nine: "", white: "", red: "" };
const player = {} as Record<Who, string>;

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
      pars: JSON.stringify(CARD),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.white = (await prisma.tee.create({
    data: { courseId: course.id, name: `${TAG} white`, courseRating: WHITE.cr10 / 10, slopeRating: WHITE.slope, par: WHITE.typed, position: 0 },
  })).id;
  ids.red = (await prisma.tee.create({
    data: { courseId: course.id, name: `${TAG} red`, gender: "women", courseRating: RED.cr10 / 10, slopeRating: RED.slope, par: RED.typed, position: 1 },
  })).id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      dates: "",
      course: `${TAG} links`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      courseId: course.id,
      defaultTeeId: ids.white,
      teePolicy: "own",
    },
  });
  ids.event = event.id;
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const make = (position: number, extra: Record<string, unknown>) =>
    prisma.stage.create({
      data: { eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", ...extra },
    });
  ids.medal = (await make(0, { handicapAllowance: 100 })).id;
  ids.ninety = (await make(1, { handicapAllowance: 95 })).id;
  ids.nine = (await make(2, { handicapAllowance: 100, holes: 9, nine: "back" })).id;
  for (const [i, who] of (Object.keys(FIELD) as Who[]).entries()) {
    player[who] = (await prisma.player.create({
      data: {
        eventId: event.id,
        name: `${TAG} ${who}`,
        email: `${TAG}.${who}@example.invalid`,
        seed: i + 1,
        status: "confirmed",
        handicap: FIELD[who].i10 / 10,
        teeId: FIELD[who].set === RED ? ids.red : ids.white,
      },
    })).id;
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a Course Handicap is worked from the card's par, by every reader of the round", () => {
  it("the board, the round's list and the card's list price the medal off the card's 72", async () => {
    const state = (await loadEventState(ids.event))!;
    const list = await roundHandicapsFor(ids.event, ids.medal);
    const card = await handicapsForRound(ids.event, 18, ids.white, { stage: null }, 100);
    for (const who of Object.keys(FIELD) as Who[]) {
      const want = byTheRules(who, 100);
      expect(state.strokeHandicapFor(player[who], ids.medal), `board, ${who}`).toBe(want);
      expect(list.find((r) => r.playerId === player[who])!.playing, `round's list, ${who}`).toBe(want);
      expect(card.find((r) => r.playerId === player[who])!.courseHandicap, `card's list, ${who}`).toBe(want);
    }
    // The ruling's figures, said outright: 4.2 plays off 2 and 18.3 off 17 on the whites, the lady 22.
    expect([byTheRules("low", 100), byTheRules("high", 100), byTheRules("lady", 100)]).toEqual([2, 17, 22]);
  });

  it("at 95% too, where 12.5 is the index only one stroke out under the typed par", async () => {
    const state = (await loadEventState(ids.event))!;
    for (const who of Object.keys(FIELD) as Who[]) {
      expect(state.strokeHandicapFor(player[who], ids.ninety), who).toBe(byTheRules(who, 95));
    }
    expect(halfUp(95 * numer("mid", WHITE.typed), 113_000) - byTheRules("mid", 95)).toBe(1);
    expect(halfUp(95 * numer("high", WHITE.typed), 113_000) - byTheRules("high", 95)).toBe(2);
  });

  it("a nine is half the eighteen's Course Handicap, off the card's par halved (36), on either nine", async () => {
    const state = (await loadEventState(ids.event))!;
    for (const who of Object.keys(FIELD) as Who[]) {
      expect(state.strokeHandicapFor(player[who], ids.nine), who).toBe(halfUp(nineNumer(who), 2260));
    }
  });
});

describe("a round frozen off the typed par keeps it, and the committee is told (follow-up (b))", () => {
  it("names the whites, typed 70 on a card of 72, for a round the old code froze (frozenPar null)", async () => {
    await prisma.roundHandicap.create({
      data: {
        eventId: ids.event,
        stageId: ids.medal,
        playerId: player.low,
        // What the old code froze: 4.2 off the whites typed 70 is 4, where the card gives 2.
        frozen: 4,
        frozenExact: 4.0088,
        frozenParStrokes: 0,
        // frozenPar left null: the old code did not write it.
        frozenAt: new Date(),
      },
    });
    const notice = await frozenParNotice(ids.event);
    expect(notice).toContain(`${TAG} white 70 (the card adds up to 72)`);
    expect(notice).not.toContain(`${TAG} red`);
    // Never re-scored: the board reads the figure the round froze.
    const state = (await loadEventState(ids.event))!;
    expect(state.strokeHandicapFor(player.low, ids.medal)).toBe(4);
  });

  it("says nothing of a round whose freeze recorded the card par (frozenPar 72)", async () => {
    await prisma.roundHandicap.updateMany({
      where: { eventId: ids.event },
      data: { frozenPar: CARD_PAR },
    });
    expect(await frozenParNotice(ids.event)).toBeNull();
  });
});

describe("the freeze writes frozenPar, and the notice says nothing of a round it froze", () => {
  it("an eighteen and a nine both record the card's 72 (the eighteen's, before a nine halves it)", async () => {
    for (const stageId of [ids.ninety, ids.nine]) {
      expect(await freezeRoundHandicaps(ids.event, stageId), stageId).toBe(4);
      const rows = await prisma.roundHandicap.findMany({ where: { eventId: ids.event, stageId } });
      expect(rows.map((r) => r.frozenPar), stageId).toEqual([CARD_PAR, CARD_PAR, CARD_PAR, CARD_PAR]);
    }
    expect(await frozenParNotice(ids.event)).toBeNull();
  });
});
