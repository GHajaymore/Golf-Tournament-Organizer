import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * P-COPY-CARD, THE GUARDS THE BUILD MUST KEEP (hard cases, written before the build, 22 Dec 2026). GREEN on main ba8eab5c9:
 * these are the cases a fix for the fault below could break, kept apart from the red ones in
 * `a-copied-event-plays-todays-card.audit.test.ts` so the planted faults have a green file to turn red. A re-scored card, a card
 * typed for the tournament itself (beside a club course of the same name), a copy made before the correction, a correction
 * that lands while the copy is made, and (C7c, the Golf Product Lead's ruling of 22 Dec) a medal nobody played whose course is
 * removed: the delete keeps no card for it, so its copy has no course and no card and launch is held until one is chosen.
 *
 * The fault (the Negative Tester's hunt, 19 Dec, row 11): a course's card is corrected and the secretary answers "Keep those
 * results as they were". The played tournament is given the OLD card as its own and its link to the course is cut
 * (`settlePlayedCards`). Copy last event then carries that old card into next year's copy (`CLONED_EVENT_FIELDS`: `customPars`,
 * `customStrokeIndex`, and `courseId` now empty), so a competition nobody has played is scored on a card the club has put right.
 *
 * WHAT IS RIGHT, from the Rules, by a route the code does not take. A copy is a NEW competition: its terms are set for it
 * (Committee Procedures, 5A), and the course is played as the club's card says now. Handicap strokes are given in the order of
 * the stroke index on that card (Rules of Handicapping, Rule 6.2 and Appendix E), so a player receiving ONE stroke takes it
 * at the hole whose index is 1. Only the played tournament keeps the card it was scored on.
 *
 * THE CARDS, worked by hand from their holes (every one passes `cardRefusal`: not sorted, no four 5s in a row):
 *   A, as played      4 4 3 5 4 4 3 4 5 | 4 3 4 4 5 3 4 4 4   36 + 35 = 71   index 1 at hole 4
 *   B, corrected      hole 7 is a 4, and holes 4 and 9 swap indexes 1 and 3   36 + 1 + 35 = 72   index 1 at hole 9
 *   C, again          B with hole 17 a 3 and hole 18 a 5 (72 still), holes 10 and 18 swap indexes 10 and 4   index 1 at hole 9
 *   T, another card   5 4 4 3 4 4 5 3 4 | 4 4 4 3 5 4 4 3 4   36 + 35 = 71   index 1 at hole 5
 * ONE ABSOLUTE ROW: next year's copy of a medal played on A and corrected to B is par 72, hole 7 a par 4, its one stroke at hole 9.
 *
 * Read as the board reads a round (`loadEventState(...).strokeCourseFor`), after the real actions: `saveClubCourse` for the
 * correction, `cloneEvent` for the copy. Rows marked `zz-card-copies-k`, invented courses and names, `@example.invalid`,
 * deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-copied-event-keeps-its-card-where-it-should.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole: string; userId: string; accountId: string };
const session: { current: Session | null } = { current: null };
/** A press that lands while the copy is being made: between its reading of the source and its writing of the copy. */
const during: { press: (() => Promise<void>) | null; landed: number } = { press: null, landed: 0 };

vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
// `cloneEvent` asks which of the source's rounds were played after it has read the source and before it writes the copy.
vi.mock("@/lib/services/best-ball-at-change", async (original) => {
  const real = await original<typeof import("@/lib/services/best-ball-at-change")>();
  return {
    ...real,
    playedRounds: async (...args: Parameters<typeof real.playedRounds>) => {
      const press = during.press;
      during.press = null;
      if (press) {
        await press();
        during.landed += 1;
      }
      return real.playedRounds(...args);
    },
  };
});

const { deleteClubCourse, saveClubCourse } = await import("@/app/actions/courses");
const { cloneEvent } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { tournamentStatusNow } = await import("../services/tournament-status");

const prisma = new PrismaClient();
const MARK = "zz-card-copies-k";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-secretary-${RUN}@example.invalid`;

const PARS_A = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4, 5, 3, 4, 4, 4];
const SI_A = [9, 5, 17, 1, 11, 7, 15, 13, 3, 10, 18, 6, 12, 2, 16, 8, 14, 4];
const PARS_B = PARS_A.map((p, i) => (i === 6 ? 4 : p));
const SI_B = SI_A.map((s, i) => (i === 3 ? 3 : i === 8 ? 1 : s));
const PARS_C = PARS_B.map((p, i) => (i === 16 ? 3 : i === 17 ? 5 : p));
const SI_C = SI_B.map((s, i) => (i === 9 ? 4 : i === 17 ? 10 : s));
const PARS_T = [5, 4, 4, 3, 4, 4, 5, 3, 4, 4, 4, 4, 3, 5, 4, 4, 3, 4];
const SI_T = [3, 15, 7, 11, 1, 17, 5, 13, 9, 4, 16, 8, 12, 2, 18, 6, 14, 10];
const YARDS = new Array<number>(18).fill(360);

/** What a secretary and a player read off a round's card: its par, hole 7, and where a one-stroke player takes the stroke. */
const summary = (pars: readonly number[], index: readonly number[]) => ({
  par: pars.reduce((a, b) => a + b, 0),
  holeSeven: pars[6],
  oneStrokeAt: index.indexOf(1) + 1,
});
// The figures above, by hand. If these move, the cards were mistyped, not the app.
const ON_A = { par: 71, holeSeven: 3, oneStrokeAt: 4 };
const ON_B = { par: 72, holeSeven: 4, oneStrokeAt: 9 };
const ON_C = { par: 72, holeSeven: 4, oneStrokeAt: 9 };
const ON_T = { par: 71, holeSeven: 5, oneStrokeAt: 5 };

const f = { org: "", user: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

/** A course of the club's, with one rated set of tees. Written as a row, so two of one name can exist as older libraries hold them. */
async function course(name: string, pars: number[], index: number[]): Promise<{ id: string; name: string }> {
  const c = await prisma.course.create({
    data: { organizationId: f.org, name: `${MARK} ${name}`, city: "Invented Vale", pars: JSON.stringify(pars), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(index) },
  });
  await prisma.tee.create({ data: { courseId: c.id, name: "White", position: 0, courseRating: 70.4, slopeRating: 126, par: pars.reduce((a, b) => a + b, 0) } });
  return { id: c.id, name: c.name };
}

/** Last season's medal, played: one round of eighteen, two cards returned, at the course given (or on a card typed for itself). */
async function medal(
  at: { courseId?: string; course: string; typed?: { pars: number[]; index: number[] } },
  status = "live",
  cardsIn = 2,
): Promise<{ event: string; stage: string }> {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${MARK} spring medal ${made} ${RUN}`, status, shape: "single", format: "stroke", formationRule: "balanced",
      dates: "", course: at.course, city: "", address: "", regDeadline: "", capacity: 40, shareToken: `${MARK}-${RUN}-${made}`,
      ...(status === "completed" ? { completedAt: new Date() } : {}),
      ...(at.courseId ? { courseId: at.courseId } : {}),
      ...(at.typed ? { customPars: JSON.stringify(at.typed.pars), customYards: JSON.stringify(YARDS), customStrokeIndex: JSON.stringify(at.typed.index) } : {}),
    },
  });
  if (at.courseId) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: at.courseId } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 95, playedOn: "2026-05-09", nine: "full" },
  });
  for (const n of [1, 2]) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${MARK} golfer ${n}`, email: `${MARK}-g${n}-${made}-${RUN}@example.invalid`, seed: n, status: "confirmed", handicap: 12.4 + n },
    });
    if (n <= cardsIn) await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(new Array(18).fill(5)), status: "entered" } });
  }
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${MARK} secretary`, eventId: event.id, role: "admin", viewRole: "admin", userId: f.user, accountId: "" };
  return { event: event.id, stage: stage.id };
}

/** The course's card corrected on the Courses screen, the question answered as the secretary chose. */
async function correct(c: { id: string; name: string }, pars: number[], index: number[], played: "keep-history" | "rescore") {
  const r = await saveClubCourse({ id: c.id, name: c.name, city: "Invented Vale", pars, yards: YARDS, strokeIndex: index, played });
  expect({ ok: r.ok, error: r.error ?? "" }, "CONTROL: the correction itself was refused").toEqual({ ok: true, error: "" });
}

/** Copy last event, undated (the Tournaments list's door), and the copy's first round. */
async function copyOf(source: string): Promise<{ event: string; stage: string }> {
  const name = `${MARK} next year ${++made} ${RUN}`;
  const r = await cloneEvent(source, name);
  expect({ ok: r.ok, error: r.error ?? "" }, "CONTROL: the copy itself was refused").toEqual({ ok: true, error: "" });
  const copy = await prisma.event.findFirstOrThrow({ where: { organizationId: f.org, name }, include: { stages: { orderBy: { position: "asc" } } } });
  return { event: copy.id, stage: copy.stages[0].id };
}

/** The card a round is scored on, as the board reads it. */
async function card(t: { event: string; stage: string }) {
  const c = (await loadEventState(t.event))!.strokeCourseFor(t.stage);
  return { ...summary(c.pars, c.holeDifficulty), pars: c.pars, index: c.holeDifficulty };
}
const whole = (pars: number[], index: number[], on: typeof ON_A) => ({ ...on, pars, index });

beforeAll(async () => {
  await cleanup();
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${MARK} secretary`, password: "x:unusable", emailVerifiedAt: new Date() } });
  f.user = user.id;
  // A paid club, so no plan limit stands between the secretary and a copy: the limit is not what is asked here.
  f.org = (await prisma.organization.create({
    data: { name: `${MARK} club ${RUN}`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] }, subscription: { create: { plan: "society", planTermsApply: false } } },
  })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the cards, by hand", () => {
  it("CONTROL: each card's par, hole 7 and its index-1 hole are the figures worked above", () => {
    expect([summary(PARS_A, SI_A), summary(PARS_B, SI_B), summary(PARS_C, SI_C), summary(PARS_T, SI_T)]).toEqual([ON_A, ON_B, ON_C, ON_T]);
    for (const index of [SI_A, SI_B, SI_C, SI_T]) expect([...index].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });
});

describe("corrected after the source was played, before the copy", () => {
  it("C3 GREEN (control): 'Re-score them on the new card', then the copy: both on the corrected card", async () => {
    const links = await course(`Pennock Downs ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "rescore");
    expect(await card(source), "re-scored, the medal is not on the corrected card").toEqual(whole(PARS_B, SI_B, ON_B));
    expect(await card(await copyOf(source.event)), "the copy of a re-scored medal is not on the corrected card").toEqual(whole(PARS_B, SI_B, ON_B));
  });

  it("C4 GREEN (guard): a medal played on a card TYPED for itself keeps that card in its copy, even beside a club course of the same name", async () => {
    // The club's own course is called what the typed card is called, and has another card. A copy that looked the course up
    // by name would take it; the typed card IS this tournament's card and nothing corrected it.
    const named = await course(`Thornbury Common ${RUN}`, PARS_A, SI_A);
    const source = await medal({ course: named.name, typed: { pars: PARS_T, index: SI_T } });
    await correct(named, PARS_B, SI_B, "keep-history");
    expect(await card(source), "CONTROL: the typed card was not the medal's").toEqual(whole(PARS_T, SI_T, ON_T));
    expect(await card(await copyOf(source.event)), "the copy lost the card typed for the tournament").toEqual(whole(PARS_T, SI_T, ON_T));
  });
});

describe("corrected after the copy", () => {
  it("C5 GREEN (guard): the copy made first, then the card corrected with 'Keep those results': the copy, unplayed, follows the course", async () => {
    const links = await course(`Gorsey Bank ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name });
    const copy = await copyOf(source.event);
    expect(await card(copy), "CONTROL: the copy was not on the course's card when it was made").toEqual(whole(PARS_A, SI_A, ON_A));
    await correct(links, PARS_B, SI_B, "keep-history");
    expect(await card(source), "CONTROL: the medal played moved off its card").toEqual(whole(PARS_A, SI_A, ON_A));
    expect(await card(copy), "an unplayed copy was given last year's card as if it had been played on it").toEqual(whole(PARS_B, SI_B, ON_B));
  });
});

describe("corrected while the copy is being made", () => {
  it("C6 GREEN (guard): a correction kept on the played medal lands between the copy's read and its write: the copy is on the corrected card", async () => {
    const links = await course(`Ravensholm ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name });
    during.landed = 0;
    during.press = () => correct(links, PARS_B, SI_B, "keep-history");
    const copy = await copyOf(source.event);
    expect(during.landed, "CONTROL: the correction did not land during the copy, so this case proves nothing").toBe(1);
    expect(await card(source), "CONTROL: the medal played moved off its card").toEqual(whole(PARS_A, SI_A, ON_A));
    expect(await card(copy), "a correction made while the copy was made left the copy on the old card").toEqual(whole(PARS_B, SI_B, ON_B));
  });
});

describe("the course taken out of the library, then the copy", () => {
  it("C7c GREEN (guard): a medal nobody has played, its course removed, then the copy: no course, no card, the name as text, launch held for a course", async () => {
    const links = await course(`Redshank Leys ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name }, "draft", 0);
    const r = await deleteClubCourse(links.id);
    expect({ ok: r.ok, error: r.error ?? "" }, "CONTROL: removing the course was refused").toEqual({ ok: true, error: "" });
    const kept = await prisma.event.findUniqueOrThrow({ where: { id: source.event }, select: { courseId: true, customPars: true, customStrokeIndex: true } });
    expect(kept, "a medal nobody has played was given the removed course's card (only a played one keeps it)").toEqual({ courseId: null, customPars: "", customStrokeIndex: "" });
    const copy = await copyOf(source.event);
    const e = await prisma.event.findUniqueOrThrow({
      where: { id: copy.event },
      select: { courseId: true, course: true, customPars: true, customStrokeIndex: true, courses: { select: { courseId: true } } },
    });
    const told = (await tournamentStatusNow(copy.event))!;
    expect(
      {
        courseId: e.courseId, course: e.course, customPars: e.customPars, customStrokeIndex: e.customStrokeIndex, linkedCourses: e.courses.length,
        launchHeldForACourse: told.status.setup.steps.some((s) => s.holds && /course/i.test(s.missing)),
      },
      "the copy of a medal whose course was removed came with a course or a card",
    ).toEqual({ courseId: null, course: links.name, customPars: "", customStrokeIndex: "", linkedCourses: 0, launchHeldForACourse: true });
  });
});
