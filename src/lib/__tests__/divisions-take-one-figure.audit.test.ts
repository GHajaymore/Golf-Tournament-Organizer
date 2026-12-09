import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { divisionHandicaps } from "../services/division-handicap";
import { loadEventState } from "../services/tournament";
import { divisionFigure } from "../domain/division-figure";
import { formGroups } from "../domain/grouping";

/**
 * DIVISIONS TAKE ONE FIGURE, ON REAL ROWS (row 5a; the Golf Pro's ruling 3, 8 Dec 2026): the exact
 * Course Handicap for the tees each player plays in the FIRST PLAYING ROUND, read by
 * `divisionHandicaps(eventId)`.
 *
 * The ruling's case 8 (tees set at three levels, through `teeIdFor`) and case 9 (a first round of
 * nine: every player on the nine-hole figure, none mixed with an eighteen) against rows in the
 * database, and the pin between two routes: the figure equals what the board's own per-round map
 * (`loadEventState`, built by `courseHcpByStage`) holds for the first round, while a committee's
 * figure for that round moves the board and not the division.
 *
 * Every expectation is the Rule worked in whole numbers, indexes in tenths:
 *
 *   eighteen   F  = (Index x 10) x Slope + (CR x 10 - Par x 10) x 113               in 1/1130ths
 *   nine       2F = (half index x 20) x Slope + (CR x 10 - Par x 10) x 113          in 1/2260ths
 *
 *   hard 74.5 / 145, easy 69.5 / 105, neutral 72.0 / 113, all on a par-72 card.
 *
 * Fixture: one zz- organization, course and two events, invented names, @example.invalid, deleted
 * in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts divisions-take-one-figure
 */

const prisma = new PrismaClient();
const TAG = "zz-division-figure";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

const RATINGS = {
  neutral: { courseRating: 72.0, slopeRating: 113, cr10: 720 },
  hard: { courseRating: 74.5, slopeRating: 145, cr10: 745 },
  easy: { courseRating: 69.5, slopeRating: 105, cr10: 695 },
} as const;
type TeeKey = keyof typeof RATINGS;

/** The Rule over eighteen, in 1/1130ths. */
const f18 = (i10: number, tee: TeeKey) => i10 * RATINGS[tee].slopeRating + (RATINGS[tee].cr10 - 720) * 113;
/** Rule 6.1b's half index in tenths, by cases: even halves exactly, odd goes to the larger. */
const halfTenths = (i10: number) => (i10 % 2 === 0 ? i10 / 2 : (i10 + 1) / 2);
/** The Rule over nine, in 1/2260ths: the half index, and the rating and par halved. */
const f9x2 = (i10: number, tee: TeeKey) => 2 * halfTenths(i10) * RATINGS[tee].slopeRating + (RATINGS[tee].cr10 - 720) * 113;

let orgId = "";
const tee: Record<TeeKey, string> = { neutral: "", hard: "", easy: "" };
/** Case 8's event: three of the same index, one per level, and B on her own easy set. */
const eight = { id: "", r1: "", r2: "", players: {} as Record<string, string> };
/** Case 9's event: a first round of nine, a second of eighteen. */
const nine = { id: "", r1: "", r2: "", players: {} as Record<string, string> };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(name: string, defaultTeeId: string, courseId: string, holes: [number, number]) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      dates: "",
      course: `${TAG} course`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      courseId,
      defaultTeeId,
      teePolicy: "own",
    },
  });
  const [r1, r2] = await Promise.all(
    holes.map((h, position) =>
      prisma.stage.create({
        data: { eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: h },
      }),
    ),
  );
  return { id: event.id, r1: r1.id, r2: r2.id };
}

async function addPlayer(
  eventId: string,
  key: string,
  data: { handicap: number; seed: number; teeId?: string; groupId?: string; status?: string },
) {
  const p = await prisma.player.create({
    data: {
      eventId,
      name: `${TAG} ${key}`,
      email: `${TAG}.${key}@example.invalid`.toLowerCase(),
      status: data.status ?? "confirmed",
      handicap: data.handicap,
      seed: data.seed,
      teeId: data.teeId ?? null,
      groupId: data.groupId ?? null,
    },
  });
  return p.id;
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} society`, kind: "club" } });
  orgId = org.id;
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${TAG} course`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  const keys: TeeKey[] = ["neutral", "hard", "easy"];
  for (const [position, k] of keys.entries()) {
    const t = await prisma.tee.create({
      data: {
        courseId: course.id,
        name: `${TAG} ${k}`,
        courseRating: RATINGS[k].courseRating,
        slopeRating: RATINGS[k].slopeRating,
        par: 72,
        position,
      },
    });
    tee[k] = t.id;
  }

  // Case 8: the tournament's set is HARD; a flight claims EASY; one player has NEUTRAL of her own.
  Object.assign(eight, await makeEvent("eight", tee.hard, course.id, [18, 18]));
  await prisma.eventCourse.create({ data: { eventId: eight.id, courseId: course.id } });
  const flight = await prisma.group.create({ data: { eventId: eight.id, name: `${TAG} flight`, position: 0, teeId: tee.easy } });
  eight.players = {
    a1: await addPlayer(eight.id, "a1", { handicap: 10.4, seed: 1 }),
    a2: await addPlayer(eight.id, "a2", { handicap: 10.4, seed: 2, groupId: flight.id }),
    a3: await addPlayer(eight.id, "a3", { handicap: 10.4, seed: 3, teeId: tee.neutral }),
    b: await addPlayer(eight.id, "b", { handicap: 12.0, seed: 4, teeId: tee.easy }),
    waiting: await addPlayer(eight.id, "waiting", { handicap: 7.7, seed: 5, status: "waitlisted" }),
  };

  // Case 9: the tournament's set is NEUTRAL; a first round of NINE, then an eighteen.
  Object.assign(nine, await makeEvent("nine", tee.neutral, course.id, [9, 18]));
  await prisma.eventCourse.create({ data: { eventId: nine.id, courseId: course.id } });
  nine.players = {
    a: await addPlayer(nine.id, "a", { handicap: 10.4, seed: 3, teeId: tee.hard }),
    b: await addPlayer(nine.id, "b", { handicap: 12.0, seed: 4, teeId: tee.easy }),
    c: await addPlayer(nine.id, "c", { handicap: 20.0, seed: 5 }),
    d: await addPlayer(nine.id, "d", { handicap: 2.0, seed: 6 }),
    q: await addPlayer(nine.id, "q", { handicap: 10.6, seed: 1 }),
    r: await addPlayer(nine.id, "r", { handicap: 10.5, seed: 2 }),
  };
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** The players' figures by key, from the loader. */
async function figuresOf(ev: { id: string; players: Record<string, string> }) {
  const figures = await divisionHandicaps(ev.id);
  const rows = await prisma.player.findMany({ where: { eventId: ev.id }, select: { id: true, handicap: true } });
  const index = new Map(rows.map((r) => [r.id, r.handicap]));
  const out: Record<string, number> = {};
  for (const [k, id] of Object.entries(ev.players)) out[k] = divisionFigure(figures, { id, handicap: index.get(id)! });
  return { figures, out };
}

async function divisionsOf(ev: { id: string; players: Record<string, string> }, count: number): Promise<string[][]> {
  const figures = await divisionHandicaps(ev.id);
  const rows = await prisma.player.findMany({ where: { eventId: ev.id, status: "confirmed" }, select: { id: true, handicap: true, seed: true } });
  const keyOf = new Map(Object.entries(ev.players).map(([k, id]) => [id, k]));
  const players = rows.map((r) => ({ id: r.id, name: r.id, seed: r.seed, handicap: divisionFigure(figures, r) }));
  return formGroups(players, "divisions", { mode: "count", value: count }).map((g) => g.playerIds.map((id) => keyOf.get(id)!));
}

describe("case 8: the tees come through teeIdFor at all three levels", () => {
  it("under 'own': the tournament's hard set, the flight's easy one, her own neutral one", async () => {
    const { out } = await figuresOf(eight);
    expect(out.a1).toBeCloseTo(17_905 / 1130, 9); // 104 x 145 + 2,825: 15.845
    expect(out.a2).toBeCloseTo(8_095 / 1130, 9); // 104 x 105 - 2,825: 7.164
    expect(out.a3).toBeCloseTo(11_752 / 1130, 9); // 104 x 113: 10.400
    expect(out.b).toBeCloseTo(9_775 / 1130, 9); // 120 x 105 - 2,825: 8.650
    expect([f18(104, "hard"), f18(104, "easy"), f18(104, "neutral"), f18(120, "easy")]).toEqual([17_905, 8_095, 11_752, 9_775]);
    // One index, three figures: the flight's 10.4 ahead of B's 12.0, her own between B and the tournament's.
    expect(await divisionsOf(eight, 2)).toEqual([
      ["a2", "b"],
      ["a3", "a1"],
    ]);
  });

  it("under one set for everyone, all three 10.4s are the hard set's 17,905, and B is 20,225", async () => {
    await prisma.event.update({ where: { id: eight.id }, data: { teePolicy: "one" } });
    try {
      const { out } = await figuresOf(eight);
      for (const k of ["a1", "a2", "a3"]) expect(out[k], k).toBeCloseTo(17_905 / 1130, 9);
      expect(out.b).toBeCloseTo(f18(120, "hard") / 1130, 9);
      expect(f18(120, "hard")).toBe(20_225);
    } finally {
      await prisma.event.update({ where: { id: eight.id }, data: { teePolicy: "own" } });
    }
  });

  it("under 'by flight': the flight's set for a2, and the players' own sets are not honoured", async () => {
    await prisma.event.update({ where: { id: eight.id }, data: { teePolicy: "flight" } });
    try {
      const { out } = await figuresOf(eight);
      expect(out.a1).toBeCloseTo(17_905 / 1130, 9);
      expect(out.a2).toBeCloseTo(8_095 / 1130, 9);
      expect(out.a3).toBeCloseTo(17_905 / 1130, 9);
      expect(out.b).toBeCloseTo(20_225 / 1130, 9);
    } finally {
      await prisma.event.update({ where: { id: eight.id }, data: { teePolicy: "own" } });
    }
  });

  it("the FIRST ROUND's own set beats the tournament's: the round names neutral, a1 is 10.400", async () => {
    await prisma.stage.update({ where: { id: eight.r1 }, data: { teeId: tee.neutral } });
    try {
      const { out } = await figuresOf(eight);
      expect(out.a1).toBeCloseTo(11_752 / 1130, 9);
      // What the round does not decide stays: the flight's set and her own.
      expect(out.a2).toBeCloseTo(8_095 / 1130, 9);
      expect(out.a3).toBeCloseTo(11_752 / 1130, 9);
    } finally {
      await prisma.stage.update({ where: { id: eight.r1 }, data: { teeId: null } });
    }
  });

  it("and only the first: the SECOND round naming a set moves nobody", async () => {
    await prisma.stage.update({ where: { id: eight.r2 }, data: { teeId: tee.neutral } });
    try {
      const { out } = await figuresOf(eight);
      expect(out.a1).toBeCloseTo(17_905 / 1130, 9);
    } finally {
      await prisma.stage.update({ where: { id: eight.r2 }, data: { teeId: null } });
    }
  });

  it("holds only the confirmed field: a waitlisted entry is not in it, and falls back to the Index", async () => {
    const { figures, out } = await figuresOf(eight);
    expect(figures.has(eight.players.waiting)).toBe(false);
    expect(out.waiting).toBe(7.7);
  });
});

describe("case 9: a first round of nine puts every player on the nine-hole figure", () => {
  it("A, B, C, D are the Rule's nine-hole figures, in the order D, B, A, C", async () => {
    const { out } = await figuresOf(nine);
    expect([f9x2(104, "hard"), f9x2(120, "easy"), f9x2(200, "neutral"), f9x2(20, "neutral")]).toEqual([17_905, 9_775, 22_600, 2_260]);
    expect(out.a).toBeCloseTo(17_905 / 2260, 9); // 7.923
    expect(out.b).toBeCloseTo(9_775 / 2260, 9); // 4.325
    expect(out.c).toBeCloseTo(22_600 / 2260, 9); // 10.000
    expect(out.d).toBeCloseTo(2_260 / 2260, 9); // 1.000
  });

  it("10.6 and 10.5 both halve to 5.3, so they are level and Q (seed 1) is ahead of R", async () => {
    const { out } = await figuresOf(nine);
    expect(f9x2(106, "neutral")).toBe(f9x2(105, "neutral"));
    expect(out.q).toBeCloseTo(f9x2(106, "neutral") / 2260, 9);
    expect(out.r).toBeCloseTo(out.q, 9);
    expect(await divisionsOf(nine, 2)).toEqual([
      ["d", "b", "q"],
      ["r", "a", "c"],
    ]);
  });

  it("with the eighteen first, nobody is on a nine: R (10.5) is ahead of Q (10.6)", async () => {
    await prisma.stage.update({ where: { id: nine.r1 }, data: { holes: 18 } });
    await prisma.stage.update({ where: { id: nine.r2 }, data: { holes: 9 } });
    try {
      const { out } = await figuresOf(nine);
      expect(out.a).toBeCloseTo(f18(104, "hard") / 1130, 9);
      expect(out.b).toBeCloseTo(f18(120, "easy") / 1130, 9);
      expect(out.q).toBeCloseTo(f18(106, "neutral") / 1130, 9);
      expect(out.r).toBeCloseTo(f18(105, "neutral") / 1130, 9);
      expect(await divisionsOf(nine, 2)).toEqual([
        ["d", "b", "r"],
        ["q", "a", "c"],
      ]);
    } finally {
      await prisma.stage.update({ where: { id: nine.r1 }, data: { holes: 9 } });
      await prisma.stage.update({ where: { id: nine.r2 }, data: { holes: 18 } });
    }
  });
});

describe("the pin between two routes: the board's first-round map holds the same figure", () => {
  for (const which of ["eight", "nine"] as const) {
    it(`${which}: every confirmed player's exact figure is the board's for the first round`, async () => {
      const ev = which === "eight" ? eight : nine;
      const figures = await divisionHandicaps(ev.id);
      const state = await loadEventState(ev.id);
      expect(state).toBeTruthy();
      const confirmed = await prisma.player.findMany({ where: { eventId: ev.id, status: "confirmed" }, select: { id: true, handicap: true } });
      expect(confirmed.length).toBeGreaterThan(3);
      for (const p of confirmed) {
        expect(state!.strokeHandicapPartsFor(p.id, ev.r1).courseExact).toBeCloseTo(divisionFigure(figures, p), 9);
      }
    });
  }

  it("a committee's figure for the round moves the board, not the division", async () => {
    const id = nine.players.c;
    await prisma.roundHandicap.create({ data: { eventId: nine.id, stageId: nine.r1, playerId: id, override: 3 } });
    try {
      const state = await loadEventState(nine.id);
      expect(state!.strokeHandicapPartsFor(id, nine.r1).courseExact).toBe(3);
      const { out } = await figuresOf(nine);
      expect(out.c).toBeCloseTo(22_600 / 2260, 9);
    } finally {
      await prisma.roundHandicap.deleteMany({ where: { stageId: nine.r1, playerId: id } });
    }
  });
});
