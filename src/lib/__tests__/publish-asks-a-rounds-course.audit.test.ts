import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD: PUBLISHING ASKS A ROUND NAMING NO COURSE FOR ITS COURSE, on real rows, through the presses
 * a secretary makes (the Golf Product Lead's ruling of 23 Dec 2026 with its "Confirmed after the design" section, which wins where
 * the two differ; the Principal Engineer's design of the same day, sections 3, 7 and 8). Pure cases: `domain/__tests__/course-owed.test.ts`.
 *
 * THE FIXTURE, "PC" (ruling 6): `zz Autumn Medal`, a DRAFT made by Copy last event (`cloneEvent`) from last year's tournament that keeps
 * no set, so nothing on it is played. Last year's was made that way by the presses that make one: a card typed onto the tournament
 * (par 71, the kept card), its only course zz Ardmore with no tees, then zz Second Links ticked beside it (`setEventCourses`, which
 * writes "keeps no set" because the only course has no set). Then White 70.1 / 125 was added at zz Ardmore in the tee editor
 * (`saveTee`), so every course of the tournament is rated. zz Second Links: White 72.9 / 131 at POSITION 0, Blue 74.9 / 137 at
 * POSITION 1, par 72 (with equal positions the name decides, and "Blue" sorts first). Net medal, 100%. Rounds name no course.
 *
 * THE FIGURES, Rules of Handicapping 6.1: Course Handicap = Handicap Index x Slope / 113 + (Course Rating - Par), par the card the
 * round is scored on; 6.2, the allowance (100% here) taken of the exact figure and rounded once. Worked here in TENTHS, all integers
 * (index x 10 x slope + (rating x 10 - par x 10) x 113, over 1130), which is not the route `courseHandicapExact` takes. Where the round's
 * place has no rated set the Handicap Index is played as it is (ruling D19). The absolute rows (ruling 3 and its section 4):
 *
 *   Gus 20.6   the index as it is 20.6 -> 21   Ardmore White 2575.0 / 113 = 22.788 - 0.9 = 21.888 -> 22
 *              Second Links White 2698.6 / 113 = 23.881 + 0.9 = 24.781 -> 25   Blue 2822.2 / 113 = 24.975 + 2.9 = 27.875 -> 28
 *   Hal 5.0    5 -> 5   Ardmore 625.0 / 113 = 5.531 - 0.9 = 4.631 -> 5   Second Links White 655.0 / 113 = 5.796 + 0.9 = 6.696 -> 7
 *              Blue 685.0 / 113 = 6.062 + 2.9 = 8.962 -> 9
 *   A singles match, the full difference: on the index 16, at Ardmore 17, off Second Links White 18, off Blue 19. None near a half.
 *
 * WHAT IS RED BEFORE THE BUILD, BY DESIGN: every row that pins the new ask (the sentence at a door, `facts.courseOwed` naming a round,
 * the tees refusal moved onto the round). The CONTROLS (PC5, PC6, PC16, PC19, PC25, PC26) hold today and after. `facts.courseOwed` is
 * read through `courseOwedOf`, which reads `undefined` as nothing owed, so a control cannot pass for want of the field.
 *
 * ROWS STAGED BY HAND, where no door makes the state (each says so where it is made): PC19's tournament with no kept card, PC26's
 * tournament naming zz Ardmore while it keeps no set, PC27's round naming a course the tournament is not attached to, PC16's completed
 * tournament, the skins pot of PC9, and every card in (a scorecard row and the save door's freeze, as the round E files do).
 *
 * Throwaway club `zz-owedcourse-audit`, invented names, `@example.invalid`; deleted before and in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/publish-asks-a-rounds-course.audit.test.ts
 */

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
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addStage, cloneEvent, publishToPlayers, setEventStatus } from "@/app/actions/tournament";
import { saveClubCourse, saveTee, setEventCourses, setMatchCourse, setStageCourse } from "@/app/actions/courses";
import { setStageAllowance } from "@/app/actions/teams";
import { setupRailFor, tournamentStatusNow } from "@/lib/services/tournament-status";
import { loadEventState } from "@/lib/services/tournament";
import { freezeRoundHandicaps } from "@/lib/services/round-handicap";
import { clubToday } from "@/lib/domain/club-clock";

const prisma = new PrismaClient();
const TAG = "zz-owedcourse-audit";
const RUN = randomBytes(4).toString("hex");
const ZONE = "UTC";
const EMAIL = `${TAG}-secretary-${RUN}@example.invalid`;

/** Rules of Handicapping 6.1 and 6.2 in tenths, integers only: index x 10 x slope + (rating x 10 - par x 10) x 113, over 1130, rounded once. */
const byHand = (indexTenths: number, ratingTenths: number, slope: number, par: number) => {
  const times1130 = indexTenths * slope + (ratingTenths - par * 10) * 113;
  return Math.floor((2 * times1130 + 1130) / 2260);
};
const GUS = { index: Math.floor((2 * 206 + 10) / 20), ardmore: byHand(206, 701, 125, 71), slWhite: byHand(206, 729, 131, 72), slBlue: byHand(206, 749, 137, 72) };
const HAL = { index: Math.floor((2 * 50 + 10) / 20), ardmore: byHand(50, 701, 125, 71), slWhite: byHand(50, 729, 131, 72), slBlue: byHand(50, 749, 137, 72) };

/** zz Ardmore's card, the one typed onto the tournament: par 71, an unsorted card with no four par 5s in a row. */
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const YARDS = new Array<number>(18).fill(380);
/** zz Second Links' own card, par 72. */
const PAR_72 = new Array<number>(18).fill(4);

/** The ruling's words, section 2, exact. */
const ONE = (label: string) => `${label} has no course, so its players would get strokes off the Handicap Index as it is. Choose its course on Rounds & formats before publishing.`;
const MANY = (labels: string) =>
  `${labels} have no course, so their players would get strokes off the Handicap Index as it is. Choose each one's course on Rounds & formats before publishing.`;
const COURSE_WAY = (label: string, stageId: string) => ({ says: `Choose ${label}’s course on Rounds & formats`, href: `/stages?round=${encodeURIComponent(stageId)}` });
const TEES_FOR = (label: string) => `Choose the tees for ${label} first. Handicaps are worked from the tees played.`;
const TEES_WAY = (label: string, stageId: string) => ({ says: `Choose ${label}’s tees on Rounds & formats`, href: `/stages?round=${encodeURIComponent(stageId)}` });
const KEEPS_NO_SET = { defaultTeeId: null, defaultTeeKept: true };
/** Any word of this ruling, for the rows that must not say it. */
const ANY_OF_IT = /Handicap Index as it is|(has|have) no course chosen\.|’s course on Rounds/;

let orgId = "";
let userId = "";
let made = 0;

const clubDayFrom = (d: number) => {
  const [y, m, day] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + d, 12)).toISOString().slice(0, 10);
};

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { name: { startsWith: TAG } }] } });
  await prisma.course.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { name: { startsWith: TAG } }] } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface RoundSpec {
  type?: string;
  format?: string;
  basis?: string;
}
interface Options {
  /** The rounds, in play order. One net medal unless said. */
  rounds?: RoundSpec[];
  /** White is added at zz Ardmore in the tee editor before the copy. False: zz Ardmore still has no tees (PC5, PC17). */
  ardmoreRated?: boolean;
  /** `playKind` of last year's (a league: "league"). */
  playKind?: string;
  /** Who is entered in the copy, by name and index. Gus 20.6 unless said. */
  field?: [string, number][];
}
interface Made {
  event: string;
  source: string;
  ardmore: string;
  second: string;
  slWhite: string;
  slBlue: string;
  /** The copy's rounds, in play order. */
  stages: string[];
  /** The copy's players, by name. */
  player: Record<string, string>;
}

/** A course with its card; zz Second Links with its two sets, White first by position. */
async function courses() {
  made += 1;
  const ardmore = await prisma.course.create({
    data: { organizationId: orgId, name: `${TAG} Ardmore ${made}`, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
  const second = await prisma.course.create({
    data: {
      organizationId: orgId, name: `${TAG} Second Links ${made}`, city: "",
      pars: JSON.stringify(PAR_72), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const slWhite = await prisma.tee.create({ data: { courseId: second.id, name: "White", gender: "any", courseRating: 72.9, slopeRating: 131, par: 72, position: 0 } });
  const slBlue = await prisma.tee.create({ data: { courseId: second.id, name: "Blue", gender: "any", courseRating: 74.9, slopeRating: 137, par: 72, position: 1 } });
  return { ardmore, second, slWhite, slBlue };
}

const ardmoreWhite = (ardmore: string) => saveTee(ardmore, { name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 71 });

/** Fixture PC: last year's, made to keep no set by the presses, played; this year's copied from it. */
async function autumn(o: Options = {}): Promise<Made> {
  const { ardmore, second, slWhite, slBlue } = await courses();
  const rounds = o.rounds ?? [{}];
  const lastYear = "2025-10-04";
  const lastDay = (i: number) => new Date(Date.UTC(2025, 9, 4 + 7 * i, 12)).toISOString().slice(0, 10);
  const source = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} Autumn Medal ${made} last year ${RUN}`, status: "draft", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "4 Oct 2025", startOn: lastYear, endOn: lastDay(rounds.length - 1), course: `${TAG} Ardmore card`,
      city: "", address: "", regDeadline: "", capacity: 40, shareToken: `${TAG}-${RUN}-${made}-src`, teePolicy: "own", moneyMode: "none",
      playKind: o.playKind ?? "tournament",
      // The kept card: zz Ardmore's, typed onto the tournament, which names no course of its own.
      customPars: JSON.stringify(PARS), customYards: JSON.stringify(YARDS), customStrokeIndex: JSON.stringify(SI),
    },
  });
  await prisma.eventCourse.create({ data: { eventId: source.id, courseId: ardmore.id } });
  for (const [position, s] of rounds.entries()) {
    await prisma.stage.create({
      data: {
        eventId: source.id, position, holes: 18, scoringBasis: s.basis ?? "net", handicapAllowance: 100, nine: "full", playedOn: lastDay(position),
        type: s.type ?? "Stroke Play Round", format: s.format ?? "Stroke Play",
      },
    });
  }
  await prisma.account.create({ data: { eventId: source.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  await setActiveEvent(source.id);
  // zz Second Links ticked beside zz Ardmore, which has no tees: the tournament keeps no set.
  expect(await setEventCourses([ardmore.id, second.id]), "the fixture: zz Second Links ticked").toEqual({ ok: true });
  expect(await prisma.event.findUniqueOrThrow({ where: { id: source.id }, select: { defaultTeeId: true, defaultTeeKept: true } }), "the fixture: last year's keeps no set").toEqual(KEEPS_NO_SET);
  if (o.ardmoreRated !== false) expect(await ardmoreWhite(ardmore.id), "the fixture: White added at zz Ardmore").toMatchObject({ ok: true });
  // Played: a card in on its first round, then completed (staged: a whole season's presses are not this file's).
  const firstRound = await prisma.stage.findFirstOrThrow({ where: { eventId: source.id, position: 0 } });
  const lastYearsGolfer = await prisma.player.create({
    data: { eventId: source.id, name: `${TAG} Gus`, email: `${TAG}-gus-${made}-src-${RUN}@example.invalid`, handicap: 20.6, handicapSource: "manual", seed: 1, status: "confirmed" },
  });
  await prisma.scorecard.create({ data: { eventId: source.id, stageId: firstRound.id, playerId: lastYearsGolfer.id, strokes: JSON.stringify(new Array(18).fill(5)), status: "approved" } });
  await prisma.event.update({ where: { id: source.id }, data: { status: "completed", launchedAt: new Date(Date.UTC(2025, 9, 1)), completedAt: new Date(Date.UTC(2025, 9, 30)) } });

  // Copy last event, as the secretary's home does it: this year's, dated a week ahead. The copy is the open event after it.
  const name = `${TAG} Autumn Medal ${made} ${RUN}`;
  const copied = await cloneEvent(source.id, name, { startOn: clubDayFrom(7) });
  expect(copied, copied.error).toMatchObject({ ok: true });
  const copy = await prisma.event.findFirstOrThrow({ where: { organizationId: orgId, name } });
  await setActiveEvent(copy.id);
  const stages = (await prisma.stage.findMany({ where: { eventId: copy.id }, orderBy: { position: "asc" }, select: { id: true } })).map((s) => s.id);
  const player: Record<string, string> = {};
  for (const [i, [who, handicap]] of (o.field ?? [["Gus", 20.6]]).entries()) {
    player[who] = (
      await prisma.player.create({
        data: { eventId: copy.id, name: `${TAG} ${who}`, email: `${TAG}-${who.toLowerCase()}-${made}-${RUN}@example.invalid`, handicap, handicapSource: "manual", seed: i + 1, status: "confirmed" },
      })
    ).id;
  }
  return { event: copy.id, source: source.id, ardmore: ardmore.id, second: second.id, slWhite: slWhite.id, slBlue: slBlue.id, stages, player };
}

/** The fact the build adds to `TournamentFacts`, or null where it says nothing (and while it does not exist). */
type Owed = { rounds: readonly { id: string; label: string }[] };
const courseOwedOf = (facts: object): Owed | null => (facts as { courseOwed?: Owed | null }).courseOwed ?? null;
const named = (...rounds: [string, string][]): Owed => ({ rounds: rounds.map(([id, label]) => ({ id, label })) });

async function told(eventId: string) {
  const t = (await tournamentStatusNow(eventId))!;
  return { status: t.status, facts: t.facts, owed: courseOwedOf(t.facts), tees: t.facts.teesOwed ?? null, refusal: t.status.refusals.launch };
}
const strokes = async (eventId: string, playerId: string, stageId: string) => (await loadEventState(eventId))!.strokeHandicapFor(playerId, stageId);
const statusOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } })).status;
const stands = async (eventId: string) => ({
  event: await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true, launchedAt: true, updatedAt: true } }),
  lines: await prisma.auditLog.count({ where: { eventId } }),
});

/** Every door at once: what each says, and that none of them wrote anything. */
async function everyDoorRefuses(eventId: string, words: string, wayOut: { says: string; href: string }) {
  const before = await stands(eventId);
  expect(await publishToPlayers(eventId), "Publish to players").toMatchObject({ ok: false, error: words });
  expect(await setEventStatus(eventId, "live"), "the status door").toMatchObject({ ok: false, error: words });
  expect((await setupRailFor(eventId))!.launch.refusal, "the launch box").toBe(words);
  const { status } = (await tournamentStatusNow(eventId))!;
  expect(status.refusals.launch, "the machine").toBe(words);
  expect(status.nextAction, "the button").toMatchObject({ kind: "launch", enabled: false, disabledBecause: words, wayOut });
  expect(await stands(eventId), "a refused press wrote something").toEqual(before);
}

async function publishes(eventId: string) {
  expect((await setupRailFor(eventId))!.launch.refusal).toBeNull();
  const res = await publishToPlayers(eventId);
  expect(res, res.error).toMatchObject({ ok: true });
  expect(await statusOf(eventId)).toBe("live");
}

/** A card in on a round, frozen as the save door freezes it. */
async function cardIn(eventId: string, stageId: string, playerId: string) {
  await prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(new Array(18).fill(5)) } });
  await freezeRoundHandicaps(eventId, stageId);
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club", timeZone: ZONE }, select: { id: true } })).id;
  await prisma.subscription.create({ data: { organizationId: orgId, plan: "society", planTermsApply: false } });
  userId = (await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } })).id;
  await prisma.organizationMember.create({ data: { organizationId: orgId, userId, role: "owner" } });
}, 120_000);
beforeEach(async () => {
  jar.clear();
  await createSession(userId);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the figures, worked by hand (Rules of Handicapping 6.1, 6.2)", () => {
  it("Gus 20.6: 21 on the index, 22 at zz Ardmore White, 25 off zz Second Links White, 28 off its Blue", () => {
    expect(GUS).toEqual({ index: 21, ardmore: 22, slWhite: 25, slBlue: 28 });
    // The absolute row, in decimals: 20.6 x 131 / 113 + (72.9 - 72) = 23.881 + 0.9 = 24.781.
    expect(Math.abs((20.6 * 131) / 113 + (72.9 - 72) - 24.781)).toBeLessThan(0.001);
  });

  it("Hal 5.0: 5, 5, 7, 9; a singles match gives Gus 16, 17, 18, 19", () => {
    expect(HAL).toEqual({ index: 5, ardmore: 5, slWhite: 7, slBlue: 9 });
    expect([GUS.index - HAL.index, GUS.ardmore - HAL.ardmore, GUS.slWhite - HAL.slWhite, GUS.slBlue - HAL.slBlue]).toEqual([16, 17, 18, 19]);
    // Nearest to a half: Hal at zz Ardmore, 625 / 113 - 0.9 = 4.631, 0.131 from it.
    expect(Math.abs(625 / 113 - 0.9 - 4.631)).toBeLessThan(0.001);
  });
});

describe("PC18, PC1: the copy is asked from its first load, at every door, and the app names no course", () => {
  it("PC18: Copy last event from last year's (played, keeps no set): asked from its first load; no round of it holds a course the app wrote", async () => {
    const t = await autumn({ rounds: [{}, {}] });
    expect(await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { defaultTeeId: true, defaultTeeKept: true, courseId: true } }), "the mark travels with the copy").toEqual({ ...KEEPS_NO_SET, courseId: null });
    expect((await prisma.stage.findMany({ where: { eventId: t.event }, select: { courseId: true } })).map((s) => s.courseId)).toEqual([null, null]);
    const now = await told(t.event);
    expect(now.refusal).toBe(MANY("Round 1 and Round 2"));
    expect(now.owed).toEqual(named([t.stages[0], "Round 1"], [t.stages[1], "Round 2"]));
  });

  it("PC1: Publish is refused in the one-round sentence at every door; still a draft; no tees asked; Gus 21", async () => {
    const t = await autumn();
    await everyDoorRefuses(t.event, ONE("Round 1"), COURSE_WAY("Round 1", t.stages[0]));
    const now = await told(t.event);
    expect(now.owed).toEqual(named([t.stages[0], "Round 1"]));
    expect(now.tees, "a tournament that keeps no set is asked no tees for a round naming no course").toBeNull();
    expect(await statusOf(t.event)).toBe("draft");
    expect(await strokes(t.event, t.player.Gus, t.stages[0]), "the index as it is").toBe(GUS.index);
  });

  it("PC27: a round naming a course the tournament is no longer attached to counts as naming none: asked as PC1", async () => {
    const t = await autumn();
    // Staged by hand: every door that takes a course off the tournament also clears the rounds that name it (`setEventCourses`).
    const far = await prisma.course.create({
      data: { organizationId: orgId, name: `${TAG} Far Links ${made}`, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
    });
    await prisma.tee.create({ data: { courseId: far.id, name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 71, position: 0 } });
    await prisma.stage.update({ where: { id: t.stages[0] }, data: { courseId: far.id } });
    await everyDoorRefuses(t.event, ONE("Round 1"), COURSE_WAY("Round 1", t.stages[0]));
  });
});

describe("PC3, PC4, PC7: the course chosen, the ask goes; where the course has a choice of tees, the round's tees are asked next", () => {
  it("PC3: zz Ardmore chosen for Round 1: the ask is gone, Publish is taken, Gus 22 (never 21)", async () => {
    const t = await autumn();
    expect((await told(t.event)).refusal, "the fixture is asked first").toBe(ONE("Round 1"));
    expect(await setStageCourse(t.stages[0], t.ardmore)).toEqual({ ok: true });
    const now = await told(t.event);
    expect(now.owed).toBeNull();
    expect(now.refusal).toBeNull();
    await publishes(t.event);
    expect(await strokes(t.event, t.player.Gus, t.stages[0]), "21 is the index as it is: the round was published at no course").toBe(GUS.ardmore);
  });

  it.each([
    ["Blue", "slBlue", 28],
    ["White", "slWhite", 25],
  ] as const)("PC4: zz Second Links chosen: the course ask goes and Round 1's own tees are asked; %s chosen, published, Gus %i", async (_set, key, figure) => {
    const t = await autumn();
    expect(await setStageCourse(t.stages[0], t.second)).toEqual({ ok: true });
    expect((await told(t.event)).owed, "the course ask is gone").toBeNull();
    // The tees ask of a tournament that keeps no set is the round's own (Golf's confirmation, 2): never Event details'.
    await everyDoorRefuses(t.event, TEES_FOR("Round 1"), TEES_WAY("Round 1", t.stages[0]));
    expect((await told(t.event)).tees).toEqual({ rounds: [{ id: t.stages[0], label: "Round 1" }], on: "round" });
    expect(await setStageCourse(t.stages[0], t.second, undefined, true, t[key])).toEqual({ ok: true });
    await publishes(t.event);
    expect(figure).toBe(key === "slBlue" ? GUS.slBlue : GUS.slWhite);
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(figure);
  });

  it("PC7: zz Second Links the ONLY course: asked in the same sentence, Stage.courseId still null, no tees asked; chosen, as PC4", async () => {
    const t = await autumn();
    // zz Ardmore unticked: the press that leaves one course on it.
    expect(await setEventCourses([t.second])).toEqual({ ok: true });
    expect(await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { defaultTeeId: true, defaultTeeKept: true } }), "the fixture: still keeps no set").toEqual(KEEPS_NO_SET);
    await everyDoorRefuses(t.event, ONE("Round 1"), COURSE_WAY("Round 1", t.stages[0]));
    const now = await told(t.event);
    expect(now.tees, "Event details holds no tees ask it cannot answer (design 3)").toBeNull();
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.stages[0] }, select: { courseId: true } })).courseId, "the app named the course itself").toBeNull();
    expect(await setStageCourse(t.stages[0], t.second)).toEqual({ ok: true });
    await everyDoorRefuses(t.event, TEES_FOR("Round 1"), TEES_WAY("Round 1", t.stages[0]));
    expect(await setStageCourse(t.stages[0], t.second, undefined, true, t.slBlue)).toEqual({ ok: true });
    await publishes(t.event);
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(GUS.slBlue);
  });

  it("PC23: Round 1 names zz Second Links with no tees, Round 2 names none: the course sentence names Round 2 only; then the tees for Round 1", async () => {
    const t = await autumn({ rounds: [{}, {}] });
    expect(await setStageCourse(t.stages[0], t.second)).toEqual({ ok: true });
    await everyDoorRefuses(t.event, ONE("Round 2"), COURSE_WAY("Round 2", t.stages[1]));
    expect((await told(t.event)).owed).toEqual(named([t.stages[1], "Round 2"]));
    expect(await setStageCourse(t.stages[1], t.ardmore)).toEqual({ ok: true });
    await everyDoorRefuses(t.event, TEES_FOR("Round 1"), TEES_WAY("Round 1", t.stages[0]));
  });
});

/**
 * PC28 (Golf's ruling of 28 Dec 2026): THE WAY OUT for a round meant for the card typed on the tournament, which is the card of a course
 * that is not among the club's. She adds it as a course of the club, ticks it for the tournament and chooses it on the round.
 */
describe("PC28: the round is meant for the kept typed card, so its course is made one of the club's", () => {
  /** The three presses, from the refused Publish. The new course, its pars and stroke index the typed card's. */
  async function herCourseMadeOne() {
    const t = await autumn();
    await everyDoorRefuses(t.event, ONE("Round 1"), COURSE_WAY("Round 1", t.stages[0]));
    const added = await saveClubCourse({ name: `${TAG} Hillside ${made}`, pars: PARS, yards: YARDS, strokeIndex: SI });
    expect(added, added.error).toMatchObject({ ok: true });
    const hers = (await prisma.course.findFirstOrThrow({ where: { organizationId: orgId, name: `${TAG} Hillside ${made}` }, select: { id: true } })).id;
    expect(await setEventCourses([t.ardmore, t.second, hers]), "ticked beside the other two").toEqual({ ok: true });
    return { ...t, hers };
  }

  it("with no tees: chosen on Round 1, neither its course nor its tees are asked, Publish is taken, Gus 21, the index as it is", async () => {
    const t = await herCourseMadeOne();
    expect(await setStageCourse(t.stages[0], t.hers)).toEqual({ ok: true });
    const now = await told(t.event);
    expect(now.owed, "still asked for its course").toBeNull();
    expect(now.tees, "asked for tees a course with none cannot give").toBeNull();
    expect(now.refusal).toBeNull();
    expect(JSON.stringify(now.status), "a word of the ask is left on a screen").not.toMatch(ANY_OF_IT);
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(GUS.index);
    await publishes(t.event);
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(GUS.index);
  });

  it("CONTROL: the same course given White 70.1 / 125, par 71: published, and Gus is 22 off it", async () => {
    const t = await herCourseMadeOne();
    expect(await ardmoreWhite(t.hers)).toMatchObject({ ok: true });
    expect(await setStageCourse(t.stages[0], t.hers)).toEqual({ ok: true });
    await publishes(t.event);
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(GUS.ardmore);
  });
});

describe("the controls: nothing asked where the ruling asks nothing", () => {
  it("PC5 CONTROL: zz Ardmore has NO tees: no ask, Publish is not refused for it, no tees asked, Gus 21", async () => {
    const t = await autumn({ ardmoreRated: false });
    const now = await told(t.event);
    expect(now.owed).toBeNull();
    expect(now.tees).toBeNull();
    expect(JSON.stringify(now.status)).not.toMatch(ANY_OF_IT);
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(GUS.index);
    await publishes(t.event);
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(GUS.index);
  });

  it("PC6 CONTROL: an ordinary one-course tournament, no mark, Round 1 naming no course: no ask; Gus 22", async () => {
    const { ardmore } = await courses();
    const white = await prisma.tee.create({ data: { courseId: ardmore.id, name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 71, position: 0 } });
    const e = await prisma.event.create({
      data: {
        organizationId: orgId, name: `${TAG} Club Medal ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke", dates: "Soon",
        startOn: clubDayFrom(7), endOn: clubDayFrom(7), course: ardmore.name, courseId: ardmore.id, city: "", address: "", regDeadline: "",
        shareToken: `${TAG}-${RUN}-${made}-club`, teePolicy: "own", moneyMode: "none",
      },
    });
    await prisma.eventCourse.create({ data: { eventId: e.id, courseId: ardmore.id } });
    const stage = await prisma.stage.create({ data: { eventId: e.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: clubDayFrom(7) } });
    const gus = await prisma.player.create({ data: { eventId: e.id, name: `${TAG} Gus`, email: `${TAG}-gus-club-${made}-${RUN}@example.invalid`, handicap: 20.6, handicapSource: "manual", seed: 1, status: "confirmed" } });
    await prisma.account.create({ data: { eventId: e.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
    await setActiveEvent(e.id);
    expect(white.position).toBe(0);
    const now = await told(e.id);
    expect(now.owed).toBeNull();
    expect(now.refusal).toBeNull();
    expect(await strokes(e.id, gus.id, stage.id)).toBe(GUS.ardmore);
  });

  it("PC16 CONTROL: a completed tournament that keeps no set, Round 2 never played and never shut: no word of it", async () => {
    const t = await autumn({ rounds: [{}, {}] });
    await cardIn(t.event, t.stages[0], t.player.Gus);
    // Staged by hand: completed as last season's is (the presses of a whole event are not this row's).
    await prisma.event.update({ where: { id: t.event }, data: { status: "completed", launchedAt: new Date(), completedAt: new Date() } });
    const now = await told(t.event);
    expect(now.owed).toBeNull();
    expect(JSON.stringify(now.status)).not.toMatch(ANY_OF_IT);
  });

  it("PC19 CONTROL: no kept card on the tournament: the card sentence, once; this ruling's sentence nowhere", async () => {
    const t = await autumn();
    // Staged by hand: the kept card taken off (no door clears a typed card and leaves the mark).
    await prisma.event.update({ where: { id: t.event }, data: { customPars: "", customYards: "", customStrokeIndex: "" } });
    const card = "Round 1 has no course, and the tournament has more than one. Choose its course on Rounds & formats before publishing.";
    const now = await told(t.event);
    expect(now.refusal).toBe(card);
    expect(now.owed, "a round the card refusal names is not named again").toBeNull();
    expect(JSON.stringify(now.status)).not.toContain("Handicap Index as it is");
  });

  it("PC25 CONTROL (F4): NO mark, two courses, a typed card, Round 1 naming no course: the course sentence nowhere", async () => {
    const { ardmore, second } = await courses();
    await prisma.tee.create({ data: { courseId: ardmore.id, name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 71, position: 0 } });
    // Staged by hand: the unmarked tournament of F4, its card typed and two courses on it, made at once.
    const e = await prisma.event.create({
      data: {
        organizationId: orgId, name: `${TAG} Typed Medal ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke", dates: "Soon",
        startOn: clubDayFrom(7), endOn: clubDayFrom(7), course: `${TAG} typed card`, city: "", address: "", regDeadline: "",
        shareToken: `${TAG}-${RUN}-${made}-typed`, teePolicy: "own", moneyMode: "none",
        customPars: JSON.stringify(PARS), customYards: JSON.stringify(YARDS), customStrokeIndex: JSON.stringify(SI),
      },
    });
    for (const c of [ardmore, second]) await prisma.eventCourse.create({ data: { eventId: e.id, courseId: c.id } });
    await prisma.stage.create({ data: { eventId: e.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: clubDayFrom(7) } });
    await prisma.player.create({ data: { eventId: e.id, name: `${TAG} Gus`, email: `${TAG}-gus-typed-${made}-${RUN}@example.invalid`, handicap: 20.6, handicapSource: "manual", seed: 1, status: "confirmed" } });
    await prisma.account.create({ data: { eventId: e.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
    await setActiveEvent(e.id);
    const now = await told(e.id);
    expect(now.owed).toBeNull();
    expect(now.refusal ?? "").not.toContain("Handicap Index as it is");
  });

  it("PC26 CONTROL: keeps no set, Event.courseId IS zz Ardmore (White there), Round 1 naming no course: not asked; Gus 22", async () => {
    const t = await autumn();
    // Staged by hand: no door names a course for a tournament that keeps no set without also clearing what it reads (Keep those results cuts the link).
    await prisma.event.update({ where: { id: t.event }, data: { courseId: t.ardmore } });
    const now = await told(t.event);
    expect(now.owed).toBeNull();
    expect(now.refusal ?? "").not.toContain("Handicap Index as it is");
    expect(await strokes(t.event, t.player.Gus, t.stages[0])).toBe(GUS.ardmore);
  });
});

describe("each kind of round, and what has started", () => {
  it("PC9: Round 1 gross with no net side game: no ask; a net skins pot with a stake put on it: asked", async () => {
    const t = await autumn({ rounds: [{ basis: "gross" }] });
    const before = await told(t.event);
    expect(before.owed).toBeNull();
    expect(before.refusal).toBeNull();
    // Staged by hand, as `publish-needs-tees.audit.test.ts` does: the pot as the side-games screen stores it.
    await prisma.skinsPot.create({ data: { eventId: t.event, stageId: t.stages[0], net: true, buyInCents: 500 } });
    const after = await told(t.event);
    expect(after.refusal).toBe(ONE("Round 1"));
    expect(after.owed).toEqual(named([t.stages[0], "Round 1"]));
  });

  it("PC10: Round 1 has a card in, Round 3 is shut: the sentence names Round 2 only; Round 1 stays 21, for the card in and for a player let in after", async () => {
    const t = await autumn({ rounds: [{}, {}, {}] });
    await cardIn(t.event, t.stages[0], t.player.Gus);
    await prisma.stage.update({ where: { id: t.stages[2] }, data: { closedAt: new Date() } });
    const now = await told(t.event);
    expect(now.refusal).toBe(ONE("Round 2"));
    expect(now.owed).toEqual(named([t.stages[1], "Round 2"]));
    expect(await strokes(t.event, t.player.Gus, t.stages[0]), "frozen at the card").toBe(GUS.index);
    const late = await prisma.player.create({
      data: { eventId: t.event, name: `${TAG} Ike`, email: `${TAG}-ike-${made}-${RUN}@example.invalid`, handicap: 20.6, handicapSource: "manual", seed: 9, status: "confirmed" },
    });
    expect(await strokes(t.event, late.id, t.stages[0]), "a player let in after the first card").toBe(GUS.index);
  });

  it("PC12: Round 1 a knockout round; one match names zz Second Links itself: asked; zz Ardmore named on the round: that match 25 v 7 (18), the other 22 v 5 (17)", async () => {
    const t = await autumn({ rounds: [{ type: "Bracket Stage", format: "Match Play" }], field: [["Gus", 20.6], ["Hal", 5.0], ["Ivo", 20.6], ["Kim", 5.0]] });
    const carrier = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} fixtures`, position: 0, isCarrier: true } });
    const there = await prisma.match.create({ data: { eventId: t.event, stageId: t.stages[0], groupId: carrier.id, round: 1, playerAId: t.player.Gus, playerBId: t.player.Hal, holes: "[]" } });
    const other = await prisma.match.create({ data: { eventId: t.event, stageId: t.stages[0], groupId: carrier.id, round: 1, playerAId: t.player.Ivo, playerBId: t.player.Kim, holes: "[]" } });
    // The match's venue, named as a player reporting it names it.
    expect(await setMatchCourse(there.id, t.second)).toMatchObject({ ok: true });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: there.id }, select: { teeId: true } })).teeId, "the match names no set: zz Second Links' default by position, White").toBeNull();
    const now = await told(t.event);
    expect(now.refusal, "the round names no course, whatever one match names").toBe(ONE("Round 1"));
    expect(await setStageCourse(t.stages[0], t.ardmore)).toEqual({ ok: true });
    const state = (await loadEventState(t.event))!;
    const pair = (m: string, a: string, b: string) => [state.matchHandicapFor(t.player[a], m), state.matchHandicapFor(t.player[b], m)];
    expect(pair(there.id, "Gus", "Hal"), "the match at zz Second Links, off White, its own card's par 72").toEqual([GUS.slWhite, HAL.slWhite]);
    expect(pair(other.id, "Ivo", "Kim"), "every other match at the round's zz Ardmore").toEqual([GUS.ardmore, HAL.ardmore]);
    expect([GUS.slWhite - HAL.slWhite, GUS.ardmore - HAL.ardmore]).toEqual([18, 17]);
  });

  it("PC13: a league, Weeks 1 and 2 played, Weeks 3 and 4 naming no course: asked, as 'Week 3 and Week 4'", async () => {
    const t = await autumn({ playKind: "league", rounds: [{}, {}, {}, {}] });
    await cardIn(t.event, t.stages[0], t.player.Gus);
    await cardIn(t.event, t.stages[1], t.player.Gus);
    const now = await told(t.event);
    expect(now.refusal).toBe(MANY("Week 3 and Week 4"));
    expect(now.owed).toEqual(named([t.stages[2], "Week 3"], [t.stages[3], "Week 4"]));
  });
});

describe("after publishing, a tee added later, and the press from a second phone", () => {
  it("PC15: published, then Round 2 added naming no course: nothing refused or held; the round's line is there; Gus 21; its course chosen: 22, the line gone", async () => {
    const t = await autumn();
    expect(await setStageCourse(t.stages[0], t.ardmore)).toEqual({ ok: true });
    await publishes(t.event);
    const added = await addStage("Stroke Play Round", { format: "Stroke Play" });
    expect(added.error).toBeUndefined();
    const two = added.id!;
    expect(await setStageAllowance(two, 100)).toMatchObject({ ok: true });
    const now = await told(t.event);
    expect(now.status.step).toBe("live");
    expect(now.status.refusals.play, "Score entry opens: every score door asks this").toBeNull();
    expect(now.status.setup.steps.some((s) => s.holds), "a stop holds under the lock").toBe(false);
    expect(JSON.stringify(now.status.setup.steps)).not.toContain("no course chosen");
    expect(now.status.nextAction?.disabledBecause ?? "").not.toContain("no course");
    expect(now.owed, "the round's line on Rounds & formats").toEqual(named([two, "Round 2"]));
    expect(await strokes(t.event, t.player.Gus, two)).toBe(GUS.index);
    expect(await setStageCourse(two, t.ardmore)).toEqual({ ok: true });
    expect((await told(t.event)).owed).toBeNull();
    expect(await strokes(t.event, t.player.Gus, two)).toBe(GUS.ardmore);
  });

  it("PC17: PC5, then White added at zz Ardmore in the tee editor: the press is taken; the next load asks; Gus still 21", async () => {
    const t = await autumn({ ardmoreRated: false });
    expect((await told(t.event)).owed, "the fixture: zz Ardmore had no tees").toBeNull();
    const saved = await ardmoreWhite(t.ardmore);
    // The editor's own word for it ("Saved.") is TL5's, tees-added-later's row; here the press is taken with no refusal.
    expect(saved, saved.error).toMatchObject({ ok: true });
    const now = await told(t.event);
    expect(now.refusal).toBe(ONE("Round 1"));
    expect(now.owed).toEqual(named([t.stages[0], "Round 1"]));
    expect(await strokes(t.event, t.player.Gus, t.stages[0]), "no figure moves").toBe(GUS.index);
  });

  it("PC20: her Publish was pressable; a colleague sets Round 1's course back to none; her press is refused at the door, nothing published, no tee sheet out", async () => {
    const t = await autumn();
    expect(await setStageCourse(t.stages[0], t.ardmore)).toEqual({ ok: true });
    expect((await told(t.event)).refusal, "her dialog opened on a tournament ready to publish").toBeNull();
    // The colleague's phone: the round's Course put back to its blank.
    expect(await setStageCourse(t.stages[0], null)).toEqual({ ok: true });
    const before = await stands(t.event);
    expect(await publishToPlayers(t.event)).toMatchObject({ ok: false, error: ONE("Round 1") });
    expect(await stands(t.event)).toEqual(before);
    expect(await statusOf(t.event)).toBe("draft");
    expect(await prisma.stage.count({ where: { eventId: t.event, teeSheetPublished: true } }), "a tee sheet was shown to players").toBe(0);
  });
});
