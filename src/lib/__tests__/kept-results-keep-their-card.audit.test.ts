import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

/** The corrected card, hoisted because the stand-in directory below hands the same one back. Par 35 + 36 = 71. */
const { NEW, DIRECTORY_ID } = vi.hoisted(() => ({
  DIRECTORY_ID: "zz-keep-card-directory",
  NEW: {
    pars: [4, 4, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 4, 3, 4, 5],
    index: [8, 2, 16, 4, 12, 10, 18, 6, 14, 7, 1, 15, 3, 9, 11, 17, 5, 13],
    yards: Array.from({ length: 18 }, (_, i) => 401 + i),
  },
}));
vi.mock("@/lib/services/course-directory", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/course-directory")>();
  return {
    ...real,
    fetchLiveDirectoryCourse: async (id: string) =>
      id === DIRECTORY_ID
        ? {
            id, name: "ZZ directory course", city: "", state: "", country: "", website: "", address: "",
            card: { usable: true as const, pars: NEW.pars, strokeIndex: NEW.index, yards: NEW.yards },
            tees: [],
          }
        : null,
  };
});

import { createSession, setActiveEvent } from "@/lib/auth";
import { applySourceCard, saveClubCourse } from "@/app/actions/courses";
import { freezeRoundHandicaps } from "@/lib/services/round-handicap";
import { loadEventState } from "@/lib/services/tournament";

/**
 * RESULTS THAT ARE KEPT KEEP THE CARD THEY WERE SCORED ON, WHICHEVER CARD THAT WAS.
 *
 * A club may have a course by name only. A tournament there is scored on a card typed for itself at Score entry.
 * When the club's course is given its card later, the screen asks about the rounds already scored, and
 * "Keep those results as they were" must leave that tournament on its typed card, hole for hole.
 *
 * Worked by hand. Three cards, so a round that moved says where it moved to:
 *
 *     TYPED  36 + 36 = 72     the tournament's own
 *     OLD    37 + 36 = 73     what a course held before
 *     NEW    35 + 36 = 71     the correction
 *
 *     Ash   off 5, a 5 at the 1st and the 10th and TYPED's par everywhere else: 74, net 69.
 *           net to par: TYPED -3, OLD -4, NEW -2.
 *     Birch off 0, TYPED's par on every hole: 72, net 72.
 *           net to par: TYPED 0, OLD -1, NEW +1.
 *
 * Stableford (2 for a net par). Ash's five strokes fall on the holes of index 1 to 5: the 4th, 11th, 2nd, 13th and 8th
 * on TYPED. 36 points for playing to par, 5 more for the strokes, 2 fewer for the two bogeys: 39. On NEW the 74 is three
 * over, so 36 + 5 - 3 = 38. Birch: 36 on TYPED, and one over NEW is 35. No hole is worse than a net bogey, so the points
 * follow the strokes one for one.
 *
 * Every row first asserts the figures BEFORE the press (`CONTROL:`). A red there is the fixture, never the fault.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

interface Card {
  pars: number[];
  index: number[];
  yards: number[];
}

const TYPED: Card = {
  pars: [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5],
  index: [7, 3, 15, 1, 9, 11, 17, 5, 13, 8, 2, 16, 4, 12, 10, 18, 6, 14],
  yards: Array.from({ length: 18 }, (_, i) => 301 + i),
};
const OLD: Card = {
  pars: [5, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 4, 3, 4, 5],
  index: [9, 3, 15, 1, 11, 5, 17, 7, 13, 10, 4, 16, 2, 12, 6, 18, 8, 14],
  yards: Array.from({ length: 18 }, (_, i) => 351 + i),
};
const ASH = [5, 5, 3, 4, 4, 4, 3, 5, 4, 5, 4, 3, 5, 4, 4, 3, 4, 5];
const BIRCH = TYPED.pars;

/** Gross, then net to par, of Ash and of Birch. */
const ON_TYPED = [[74, -3], [72, 0]];
const ON_OLD = [[74, -4], [72, -1]];
const ON_NEW = [[74, -2], [72, 1]];

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-KEEP-CARD";
let clubId = "";
let personalId = "";
let n = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
}

const stored = (card: Card | null) => ({
  pars: card ? JSON.stringify(card.pars) : "",
  yards: card ? JSON.stringify(card.yards) : "",
  strokeIndex: card ? JSON.stringify(card.index) : "",
});

const makeCourse = async (label: string, card: Card | null) =>
  (await prisma.course.create({ data: { organizationId: clubId, name: `${TAG} ${label} ${++n}`, city: "", ...stored(card) } })).id;

interface Setup {
  /** The tournament's own course (`Event.courseId`), or null for one that names none. */
  course: string | null;
  /** The card typed for this tournament, or null. */
  typed: Card | null;
  /** Every course it is played at. Left out: the tournament's own. */
  venues?: string[];
  /** The round's own course. */
  roundAt?: string;
  format?: "Stroke Play" | "Stableford" | "Match Play";
  basis?: "gross" | "net" | "stableford";
  /** The front nine only. */
  nine?: boolean;
  scored?: boolean;
  closed?: boolean;
  completed?: boolean;
  casual?: boolean;
  teeId?: string;
  /** Ash's and Birch's handicaps. */
  off?: [number, number];
  /** Match play: the match's own course. */
  matchAt?: string;
}

interface Played {
  eventId: string;
  name: string;
  stageId: string;
  matchId: string;
}

async function play(label: string, s: Setup): Promise<Played> {
  const scored = s.scored ?? true;
  const matchPlay = s.format === "Match Play";
  const name = `${TAG} ${label} ${++n}`;
  const card = stored(s.typed);
  const event = await prisma.event.create({
    data: {
      organizationId: s.casual ? personalId : clubId,
      name,
      status: s.completed ? "completed" : "live",
      completedAt: s.completed ? new Date() : null,
      shape: s.casual ? "match" : "series",
      expiresAt: s.casual ? new Date(Date.now() + 86_400_000) : null,
      format: matchPlay ? "matchplay" : "stroke",
      formationRule: "balanced",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      courseId: s.course,
      defaultTeeId: s.teeId ?? null,
      customPars: card.pars, customYards: card.yards, customStrokeIndex: card.strokeIndex,
      shareToken: `audit-keep-card-${Date.now()}-${Math.random()}`,
      registrationToken: `r-${Date.now()}-${Math.random()}`,
    },
  });
  for (const courseId of s.venues ?? (s.course ? [s.course] : [])) {
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  }
  const group = await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id, position: 0,
      type: matchPlay ? "Round Robin" : "Stroke Play Round",
      format: s.format ?? "Stroke Play",
      scoringBasis: s.basis ?? "net",
      holes: s.nine ? 9 : 18,
      nine: s.nine ? "front" : "full",
      // Every stroke of the handicap: nought would be the recommended 95%.
      handicapAllowance: 100,
      courseId: s.roundAt ?? null,
      closedAt: s.closed ? new Date() : null,
    },
  });
  const entrants: string[] = [];
  for (const [i, who] of ["Ash", "Birch"].entries()) {
    const p = await prisma.player.create({
      data: {
        eventId: event.id, name: `${TAG} ${who}`, email: `${TAG.toLowerCase()}-${who.toLowerCase()}-${++n}@example.invalid`,
        handicap: (s.off ?? [5, 0])[i], seed: i + 1, status: "confirmed", groupId: group.id,
      },
    });
    entrants.push(p.id);
  }
  let matchId = "";
  if (matchPlay) {
    matchId = (
      await prisma.match.create({
        data: {
          eventId: event.id, stageId: stage.id, groupId: group.id, round: 1,
          playerAId: entrants[0], playerBId: entrants[1], courseId: s.matchAt ?? null,
          holes: scored ? JSON.stringify(["A", "B", "A", ...new Array<string>(15).fill("H")]) : "[]",
          scoredAt: scored ? new Date() : null,
        },
      })
    ).id;
  } else if (scored) {
    for (const [i, strokes] of [ASH, BIRCH].entries()) {
      await prisma.scorecard.create({
        data: {
          eventId: event.id, stageId: stage.id, playerId: entrants[i], status: "approved",
          strokes: JSON.stringify(s.nine ? strokes.slice(0, 9) : strokes),
        },
      });
    }
    // What the app itself does as a round's first card is saved.
    expect(await freezeRoundHandicaps(event.id, stage.id), "CONTROL: both handicaps are stored with the round").toBe(2);
  }
  return { eventId: event.id, name, stageId: stage.id, matchId };
}

/** The club's Commissioner, signed in, with this tournament open. */
async function signIn(eventId: string) {
  const email = `${TAG.toLowerCase()}-org-${++n}-${Date.now()}@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: `${TAG} Org`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.account.create({ data: { eventId, email, name: `${TAG} Org`, role: "admin" } });
  await prisma.organizationMember.create({ data: { organizationId: clubId, userId: user.id, role: "owner" } });
  jar.clear();
  await createSession(user.id);
  await setActiveEvent(eventId);
}

type Press = "keep-history" | "rescore";

/** Save the course with a card, as the course editor does. */
const correct = (id: string, played?: Press, card: Card = NEW) =>
  saveClubCourse({ id, name: `${TAG} corrected`, city: "", pars: card.pars, yards: card.yards, strokeIndex: card.index, played });

/** What somebody looking at the round is shown: the card it is drawn on, and each player's gross and net to par. */
async function drawn(p: Played, shows: "toPar" | "points" = "toPar") {
  const state = (await loadEventState(p.eventId))!;
  const card = state.strokeCourseFor(p.stageId);
  const figures = ["Ash", "Birch"].map((who) => {
    const row = state.strokeStandings.find((s) => s.player.name.endsWith(who));
    // Adding nought turns a minus nought into nought.
    return row ? [row.gross, (shows === "points" ? row.points : row.toParShown) + 0] : [];
  });
  return { pars: card.pars, index: card.holeDifficulty, figures };
}

const on = (card: Card, figures: number[][]) => ({ pars: card.pars, index: card.index, figures });

/** The tournament's own typed card, all three columns. */
const typedCardOf = (eventId: string) =>
  prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { customPars: true, customYards: true, customStrokeIndex: true } });
const typedColumns = (card: Card) => ({
  customPars: JSON.stringify(card.pars), customYards: JSON.stringify(card.yards), customStrokeIndex: JSON.stringify(card.index),
});

/** Every stored row a correction has no business touching. */
async function record(p: Played) {
  return {
    event: await prisma.event.findUniqueOrThrow({
      where: { id: p.eventId },
      select: { name: true, status: true, completedAt: true, defaultTeeId: true, teePolicy: true },
    }),
    rounds: await prisma.stage.findMany({ where: { eventId: p.eventId }, orderBy: { id: "asc" } }),
    cards: await prisma.scorecard.findMany({ where: { eventId: p.eventId }, orderBy: { id: "asc" } }),
    handicaps: await prisma.roundHandicap.findMany({ where: { eventId: p.eventId }, orderBy: { id: "asc" } }),
    matches: await prisma.match.findMany({ where: { eventId: p.eventId }, orderBy: { id: "asc" } }),
    players: await prisma.player.findMany({ where: { eventId: p.eventId }, orderBy: { id: "asc" } }),
  };
}

const courseRow = (id: string) =>
  prisma.course.findUniqueOrThrow({ where: { id }, select: { pars: true, yards: true, strokeIndex: true } });

beforeAll(async () => {
  await scrub();
  clubId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  personalId = (await prisma.organization.create({ data: { name: `${TAG} personal`, kind: "personal" } })).id;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the fixture, by hand", () => {
  it("CONTROL: the three cards are 72, 73 and 71, each with every index once, and the strokes are 74 and 72", () => {
    const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
    expect([TYPED, OLD, NEW].map((c) => sum(c.pars))).toEqual([72, 73, 71]);
    for (const c of [TYPED, OLD, NEW]) {
      expect([...c.index].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    }
    expect([sum(ASH), sum(BIRCH)]).toEqual([74, 72]);
  });
});

/** 1. A course by name only, a typed card, scores in, the course's card added, Keep. */
interface KeepRow {
  title: string;
  setup?: Omit<Setup, "course" | "typed" | "venues">;
  /** The tournament is played at a second course too. */
  second?: boolean;
  /** The correction gives the course its pars and no stroke index. */
  noIndex?: boolean;
  holes?: 9;
  shows?: "points";
  figures?: number[][];
}

const KEPT: KeepRow[] = [
  { title: "a net medal" },
  { title: "a tournament played at two courses", second: true },
  { title: "a Stableford, 39 points and 36", setup: { format: "Stableford", basis: "stableford" }, shows: "points", figures: [[74, 39], [72, 36]] },
  { title: "a gross round over the front nine, 37 and 36 on a par of 36", setup: { basis: "gross", nine: true }, holes: 9, figures: [[37, 1], [36, 0]] },
  { title: "a course given its pars and no stroke index", noIndex: true },
  { title: "a closed round", setup: { closed: true } },
  { title: "a completed tournament", setup: { closed: true, completed: true } },
];

describe("1 and 4. Keep, where the course had no card and the tournament plays its own typed card", () => {
  it.each(KEPT)("$title keeps its typed card, its figures and its stored rows", async (row) => {
    const courseId = await makeCourse("name only", null);
    const venues = row.second ? [courseId, await makeCourse("second", OLD)] : [courseId];
    const t = await play("typed", { ...row.setup, course: courseId, typed: TYPED, venues });
    const holes = row.holes ?? 18;
    const want = { pars: TYPED.pars.slice(0, holes), figures: row.figures ?? ON_TYPED };
    const seen = async () => {
      const d = await drawn(t, row.shows);
      return { pars: d.pars, figures: d.figures };
    };
    expect(await seen(), "CONTROL: drawn on the typed card before the press").toEqual(want);
    const [before, indexBefore] = [await record(t), (await drawn(t)).index];
    await signIn(t.eventId);

    const card = row.noIndex ? { ...NEW, index: new Array<number>(18).fill(0) } : NEW;
    const res = await correct(courseId, "keep-history", card);
    expect(res, "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect((await courseRow(courseId)).pars, "CONTROL: the course has its new card").toBe(JSON.stringify(NEW.pars));

    expect.soft(await typedCardOf(t.eventId), "STORED: the tournament's typed card was not kept").toEqual(typedColumns(TYPED));
    expect.soft(await seen(), "DRAWN: the kept results moved to another card").toEqual(want);
    expect.soft((await drawn(t)).index, "DRAWN: the kept round's stroke index moved").toEqual(indexBefore);
    expect.soft(await record(t), "STORED: a round, a score or a handicap changed").toEqual(before);
  });

  it("rated tees: the tees, the stored handicap of 6 and the net of 68 stay, four under the typed card", async () => {
    // Course Handicap by hand: 6.0 x 125 / 113 + (71.2 - 72) = 5.84, so 6. Birch: 0.7 x 125 / 113 - 0.8 = -0.03, so 0.
    const courseId = await makeCourse("name only", null);
    const tee = await prisma.tee.create({ data: { courseId, name: "White", courseRating: 71.2, slopeRating: 125, par: 72 } });
    const t = await play("tees", { course: courseId, typed: TYPED, teeId: tee.id, off: [6, 0.7] });
    const want = on(TYPED, [[74, -4], [72, 0]]);
    expect(await drawn(t), "CONTROL: 74 off 6 is 68, four under 72").toEqual(want);
    const before = await record(t);
    expect(before.handicaps.map((h) => (h.frozen ?? NaN) + 0).sort((a, b) => a - b), "CONTROL: the stored handicaps").toEqual([0, 6]);
    await signIn(t.eventId);

    expect(await correct(courseId, "keep-history"), "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect.soft(await typedCardOf(t.eventId), "STORED: the tournament's typed card was not kept").toEqual(typedColumns(TYPED));
    expect.soft(await drawn(t), "DRAWN: the kept results moved to another card").toEqual(want);
    expect.soft(await record(t), "STORED: a round, a score or a handicap changed").toEqual(before);
    expect.soft(await prisma.tee.findUniqueOrThrow({ where: { id: tee.id } }), "STORED: the tees changed").toEqual(tee);
  });

  it("the second door, taking the directory's card, keeps the typed card too", async () => {
    const courseId = await makeCourse("name only", null);
    await prisma.course.update({
      where: { id: courseId },
      data: { sourceUrl: `https://api.opengolfapi.org/api/v1/courses/${DIRECTORY_ID}` },
    });
    const t = await play("directory", { course: courseId, typed: TYPED });
    expect(await drawn(t), "CONTROL: drawn on the typed card before the press").toEqual(on(TYPED, ON_TYPED));
    await signIn(t.eventId);

    // What the check compared (D22): the club has this course by name only, so its card is empty.
    const judged = { club: { pars: [], strokeIndex: [] }, source: { pars: NEW.pars, strokeIndex: NEW.index } };
    expect(await applySourceCard(courseId, "keep-history", judged), "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect.soft(await typedCardOf(t.eventId), "STORED: the tournament's typed card was not kept").toEqual(typedColumns(TYPED));
    expect.soft(await drawn(t), "DRAWN: the kept results moved to another card").toEqual(on(TYPED, ON_TYPED));
  });

  it("the first press asks, names the tournament, and writes nothing", async () => {
    const courseId = await makeCourse("name only", null);
    const t = await play("asked", { course: courseId, typed: TYPED });
    const before = await record(t);
    await signIn(t.eventId);

    expect(await correct(courseId)).toMatchObject({ ok: false, needsConfirm: true, cards: 2, events: [t.name], cannotKeep: { away: [], noCard: [] } });
    expect(await courseRow(courseId), "asked and wrote anyway").toEqual(stored(null));
    expect(await typedCardOf(t.eventId)).toEqual(typedColumns(TYPED));
    expect(await drawn(t)).toEqual(on(TYPED, ON_TYPED));
    expect(await record(t)).toEqual(before);
  });

  it("a tournament scored with no card at all has nothing to keep, so Keep is not offered", async () => {
    const courseId = await makeCourse("name only", null);
    const t = await play("no card", { course: courseId, typed: null, basis: "gross" });
    await signIn(t.eventId);
    const asked = await correct(courseId);
    expect(asked, "CONTROL: it asks").toMatchObject({ ok: false, needsConfirm: true });
    expect(asked.cannotKeep, "OFFERED: Keep, where there is no card to keep").toEqual({ away: [], noCard: [t.name] });
  });
});

describe("2. Keep, where the course already held the card in use: the control", () => {
  it.each([
    ["and the tournament has no card of its own", null, false],
    ["and the tournament also has a typed card it does not use", TYPED, false],
    ["and the tournament is completed", null, true],
  ] as [string, Card | null, boolean][])("the results stay on the course's old card, %s", async (_, typed, completed) => {
    const courseId = await makeCourse("has a card", OLD);
    const t = await play("old card", { course: courseId, typed, closed: completed, completed });
    expect(await drawn(t), "CONTROL: drawn on the course's card").toEqual(on(OLD, ON_OLD));
    const before = await record(t);
    await signIn(t.eventId);

    expect(await correct(courseId, "keep-history")).toMatchObject({ ok: true });
    expect.soft(await drawn(t), "DRAWN: the kept results moved").toEqual(on(OLD, ON_OLD));
    expect.soft(await record(t)).toEqual(before);
    expect.soft(await courseRow(courseId), "the course has its new card").toEqual(stored(NEW));
  });
});

describe("3. Re-score, where the course had no card", () => {
  it("the results are worked out again on the new card, and no score or stored handicap changes", async () => {
    const courseId = await makeCourse("name only", null);
    const t = await play("rescored", { course: courseId, typed: TYPED });
    expect(await drawn(t), "CONTROL: drawn on the typed card before the press").toEqual(on(TYPED, ON_TYPED));
    const before = await record(t);
    await signIn(t.eventId);

    expect(await correct(courseId, "rescore")).toMatchObject({ ok: true });
    expect.soft(await drawn(t)).toEqual(on(NEW, ON_NEW));
    expect.soft(await record(t)).toEqual(before);
  });
});

describe("5. Other rounds, and other tournaments of the club", () => {
  it("a match play round keeps the typed card, its holes, and the index its toughest holes are read from", async () => {
    const courseId = await makeCourse("name only", null);
    const t = await play("match play", { course: courseId, typed: TYPED, format: "Match Play" });
    const shown = async () => {
      const state = (await loadEventState(t.eventId))!;
      return { pars: state.strokeCourseFor(t.stageId).pars, toughest: state.countbackCardFor({ id: t.matchId }) };
    };
    const want = { pars: TYPED.pars, toughest: TYPED.index };
    expect(await shown(), "CONTROL: drawn on the typed card before the press").toEqual(want);
    const before = await record(t);
    await signIn(t.eventId);

    expect(await correct(courseId, "keep-history"), "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect.soft(await typedCardOf(t.eventId), "STORED: the tournament's typed card was not kept").toEqual(typedColumns(TYPED));
    expect.soft(await shown(), "DRAWN: the kept match moved to another card").toEqual(want);
    expect.soft(await record(t), "STORED: the match changed").toEqual(before);
  });

  it("a round played at another course stays on that course's card, and the tournament's typed card stays", async () => {
    const courseId = await makeCourse("name only", null);
    const away = await makeCourse("away", OLD);
    const t = await play("away round", { course: courseId, typed: TYPED, venues: [courseId, away], roundAt: away });
    expect(await drawn(t), "CONTROL: drawn on its own course's card").toEqual(on(OLD, ON_OLD));
    await signIn(t.eventId);

    expect(await correct(courseId, "keep-history"), "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect.soft(await drawn(t), "DRAWN: the away round moved").toEqual(on(OLD, ON_OLD));
    expect.soft(await typedCardOf(t.eventId), "STORED: the tournament's typed card was not kept").toEqual(typedColumns(TYPED));
  });

  it.each(["round", "match"] as const)(
    "a %s at the name-only course of its own cannot be kept: refused in words, and nothing is written",
    async (which) => {
      const courseId = await makeCourse("name only", null);
      const t = await play(`${which} at it`, {
        course: null, typed: TYPED, venues: [courseId],
        ...(which === "round" ? { roundAt: courseId } : { format: "Match Play" as const, matchAt: courseId }),
      });
      const before = await record(t);
      const pars = (await drawn(t)).pars;
      expect(pars, "CONTROL: scored on the typed card").toEqual(TYPED.pars);
      await signIn(t.eventId);

      const res = await correct(courseId, "keep-history");
      expect(res.ok).toBe(false);
      expect(res.error).toContain(t.name);
      expect.soft(await courseRow(courseId), "refused and wrote anyway").toEqual(stored(null));
      expect.soft(await typedCardOf(t.eventId)).toEqual(typedColumns(TYPED));
      expect.soft((await drawn(t)).pars).toEqual(pars);
      expect.soft(await record(t)).toEqual(before);
    },
  );

  it("two tournaments at the same course, each with its own typed card, each keep their own", async () => {
    const courseId = await makeCourse("name only", null);
    const first = await play("first", { course: courseId, typed: TYPED });
    const other = await play("other", { course: courseId, typed: OLD, closed: true, completed: true });
    expect([await drawn(first), await drawn(other)], "CONTROL: each on its own card").toEqual([on(TYPED, ON_TYPED), on(OLD, ON_OLD)]);
    await signIn(first.eventId);

    expect(await correct(courseId, "keep-history"), "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect.soft(await typedCardOf(first.eventId), "STORED: the open tournament's typed card was not kept").toEqual(typedColumns(TYPED));
    expect.soft(await typedCardOf(other.eventId), "STORED: the other tournament's typed card was not kept").toEqual(typedColumns(OLD));
    expect.soft(await drawn(first), "DRAWN: the open tournament moved").toEqual(on(TYPED, ON_TYPED));
    expect.soft(await drawn(other), "DRAWN: the other tournament moved").toEqual(on(OLD, ON_OLD));
  });

  it("a typed card on a tournament that names no course is in use already: saved without a question, nothing moves", async () => {
    const courseId = await makeCourse("name only", null);
    const t = await play("names none", { course: null, typed: TYPED, venues: [courseId] });
    const before = await record(t);
    await signIn(t.eventId);

    expect(await correct(courseId)).toMatchObject({ ok: true });
    expect.soft(await typedCardOf(t.eventId)).toEqual(typedColumns(TYPED));
    expect.soft(await drawn(t)).toEqual(on(TYPED, ON_TYPED));
    expect.soft(await record(t)).toEqual(before);
  });
});

describe("6. Casual rounds at the club's course", () => {
  /** A club tournament scored there too, so the screen asks and either button can be pressed. */
  const beside = (courseId: string) => play("beside", { course: courseId, typed: null });

  it.each(["keep-history", "rescore"] as const)("a casual round with a score stays on the card it was played on (%s)", async (press) => {
    const courseId = await makeCourse("has a card", OLD);
    const club = await beside(courseId);
    const casual = await play("casual scored", { course: null, typed: null, venues: [courseId], roundAt: courseId, casual: true });
    expect(await drawn(casual), "CONTROL: drawn on the club's card").toEqual(on(OLD, ON_OLD));
    const before = await record(casual);
    await signIn(club.eventId);

    expect(await correct(courseId, press), "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect(await drawn(club), "CONTROL: the club's own round did as the button says").toEqual(
      press === "rescore" ? on(NEW, ON_NEW) : on(OLD, ON_OLD),
    );
    expect.soft(await drawn(casual), "DRAWN: the casual round moved to the corrected card").toEqual(on(OLD, ON_OLD));
    // The scores and the handicaps only: how the round remembers its card is the builder's.
    const after = await record(casual);
    expect.soft([after.cards, after.handicaps], "STORED: a score or a handicap changed").toEqual([before.cards, before.handicaps]);
  });

  it("a casual round with a score, at a course by name only, stays on its own typed card", async () => {
    const courseId = await makeCourse("name only", null);
    const casual = await play("casual typed", { course: null, typed: TYPED, venues: [courseId], roundAt: courseId, casual: true });
    const club = await play("beside", { course: courseId, typed: TYPED });
    expect(await drawn(casual), "CONTROL: drawn on its typed card").toEqual(on(TYPED, ON_TYPED));
    await signIn(club.eventId);

    expect(await correct(courseId, "rescore"), "CONTROL: the press is taken").toMatchObject({ ok: true });
    expect(await drawn(casual), "DRAWN: the casual round moved to the corrected card").toEqual(on(TYPED, ON_TYPED));
  });

  it("with only a casual round scored there, nothing is asked, and the casual round still stays on its card", async () => {
    const courseId = await makeCourse("has a card", OLD);
    const club = await play("not started", { course: courseId, typed: null, scored: false });
    const casual = await play("casual alone", { course: null, typed: null, venues: [courseId], roundAt: courseId, casual: true });
    expect(await drawn(casual), "CONTROL: drawn on the club's card").toEqual(on(OLD, ON_OLD));
    await signIn(club.eventId);

    expect(await correct(courseId), "ASKED: about a round that is not the club's").toMatchObject({ ok: true });
    expect(await drawn(casual), "DRAWN: the casual round moved to the corrected card").toEqual(on(OLD, ON_OLD));
  });

  it.each(["keep-history", "rescore"] as const)("a casual round with no score is played on the corrected card (%s)", async (press) => {
    const courseId = await makeCourse("has a card", OLD);
    const club = await beside(courseId);
    const casual = await play("casual unscored", { course: null, typed: null, venues: [courseId], roundAt: courseId, casual: true, scored: false });
    await signIn(club.eventId);

    expect(await correct(courseId, press)).toMatchObject({ ok: true });
    const d = await drawn(casual);
    expect([d.pars, d.index]).toEqual([NEW.pars, NEW.index]);
  });

  it("the question names and counts the club's own rounds only, never a casual one", async () => {
    const courseId = await makeCourse("has a card", OLD);
    const club = await beside(courseId);
    await play("casual unsaid", { course: null, typed: null, venues: [courseId], roundAt: courseId, casual: true });
    await signIn(club.eventId);
    expect(await correct(courseId)).toMatchObject({ ok: false, needsConfirm: true, cards: 2, events: [club.name], cannotKeep: { away: [], noCard: [] } });
  });
});

describe("7. The press repeated", () => {
  it("Keep pressed twice with the same card: the second press changes nothing, and the typed card is still there", async () => {
    const courseId = await makeCourse("name only", null);
    const t = await play("twice", { course: courseId, typed: TYPED });
    await signIn(t.eventId);

    expect(await correct(courseId, "keep-history"), "CONTROL: the first press is taken").toMatchObject({ ok: true });
    const once = [await typedCardOf(t.eventId), await drawn(t)];
    expect(await correct(courseId, "keep-history"), "CONTROL: the second press is taken").toMatchObject({ ok: true });
    expect.soft([await typedCardOf(t.eventId), await drawn(t)], "REPEATED: the second press changed something").toEqual(once);
    expect.soft(await typedCardOf(t.eventId), "STORED: the tournament's typed card was not kept").toEqual(typedColumns(TYPED));
    expect.soft(await drawn(t), "DRAWN: the kept results moved to another card").toEqual(on(TYPED, ON_TYPED));
  });

  it.each([
    ["by name only, the round scored on a typed card", null, TYPED, ON_TYPED],
    ["with a card, the round scored on it", OLD, null, ON_OLD],
  ] as [string, Card | null, Card | null, number[][]][])(
    "the course corrected a second time, Keep both times: a course %s stays where it was scored",
    async (_, courseCard, typed, figures) => {
      const courseId = await makeCourse("corrected twice", courseCard);
      const t = await play("corrected twice", { course: courseId, typed });
      const want = on((courseCard ?? typed)!, figures);
      expect(await drawn(t), "CONTROL: before any press").toEqual(want);
      await signIn(t.eventId);

      expect(await correct(courseId, "keep-history"), "CONTROL: the first press is taken").toMatchObject({ ok: true });
      // A second mistake found: the 2nd and the 6th change places, so par stays 71 and two holes move.
      const again: Card = { ...NEW, pars: [4, 5, 3, 4, 4, 4, 3, 4, 4, 4, 5, 3, 4, 4, 4, 3, 4, 5] };
      expect(await correct(courseId, "keep-history", again), "CONTROL: the second press is taken").toMatchObject({ ok: true });
      expect((await courseRow(courseId)).pars, "CONTROL: the course has its second card").toBe(JSON.stringify(again.pars));
      expect.soft(await drawn(t), "DRAWN: the kept results moved to another card").toEqual(want);
    },
  );
});
