import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * P-COPY-CARD: A COPIED EVENT IS SCORED ON THE CLUB'S CARD OF TODAY (hard cases, written before the build, 22 Dec 2026).
 * Every case after the hand control is RED on main ba8eab5c9, for the fault's reason; the build is done when they pass. The
 * cases a fix could break, green today, are in `a-copied-event-keeps-its-card-where-it-should.audit.test.ts`.
 *
 * The fault (the Negative Tester's hunt, 19 Dec, row 11): a course's card is corrected and the secretary answers "Keep those
 * results as they were". The played tournament is given the OLD card as its own and its link to the course is cut
 * (`keepItsCard`). Copy last event then carries that old card into next year's copy (`CLONED_EVENT_FIELDS`: `customPars`,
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
 * THE COURSE TAKEN OUT OF THE LIBRARY, THEN THE COPY (the Golf Product Lead's ruling of 22 Dec 2026, section 2; rows C7 to C7e).
 * A kept card is a card the club stopped standing behind, and a deleted course is a course it stopped standing behind, so the
 * copy has NO course and NO card: it keeps the course's name as text only, and launch is held for a course until one is chosen.
 * It never re-attaches to a course of the same name added again. A course whose results are still worked out from it cannot be
 * removed at all (`mayBeDeleted`; C7b), and its tees count: so the removals below are of a course with no rated sets, whose played
 * medal was first given its own card by "Keep those results". One answer on the copy's home: the Now stop, the job
 * (What's next, the status card and the one button read it, `eventNext`) all name the course.
 *
 * Read as the board reads a round (`loadEventState(...).strokeCourseFor`), after the real actions: `saveClubCourse` for the
 * correction, `deleteClubCourse` for Remove, `cloneEvent` for the copy, `tournamentStatusNow` and `eventNextFor` for what the
 * copy's screens say. Rows marked `zz-card-copies-c`, invented courses and names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-copied-event-plays-todays-card.audit.test.ts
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
const { cloneEvent, saveCustomCourse, saveEvent } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { tournamentStatusNow } = await import("../services/tournament-status");
const { eventNextFor } = await import("../services/event-next");
const { secretaryHomeFor } = await import("../services/whats-next");
const { courseGoneForMany } = await import("../services/course-gone");
const { todayForEvent } = await import("../services/club-clock");
const { addDays } = await import("../domain/round-dates");

const prisma = new PrismaClient();
const MARK = "zz-card-copies-c";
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

/** A course of the club's, with one rated set of tees (or none, so nothing scored reads the course once the card is kept). Written as a row, so two of one name can exist as older libraries hold them. */
async function course(name: string, pars: number[], index: number[], tees: "rated" | "no tees" = "rated"): Promise<{ id: string; name: string }> {
  const c = await prisma.course.create({
    data: { organizationId: f.org, name: `${MARK} ${name}`, city: "Invented Vale", pars: JSON.stringify(pars), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(index) },
  });
  if (tees === "rated") await prisma.tee.create({ data: { courseId: c.id, name: "White", position: 0, courseRating: 70.4, slopeRating: 126, par: pars.reduce((a, b) => a + b, 0) } });
  return { id: c.id, name: c.name };
}

/** Last season's medal, played: one round of eighteen, two cards returned, at the course given (or on a card typed for itself). */
async function medal(at: { courseId?: string; course: string; typed?: { pars: number[]; index: number[] } }, status = "live"): Promise<{ event: string; stage: string }> {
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
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(new Array(18).fill(5)), status: "entered" } });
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

/** Copy last event, undated (the Tournaments list's door) unless a day is given (the home's door), and the copy's first round. */
async function copyOf(source: string, when?: { startOn: string; endOn: string; countsFor?: string }): Promise<{ event: string; stage: string }> {
  const name = `${MARK} next year ${++made} ${RUN}`;
  const r = await cloneEvent(source, name, when);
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

/** Remove, then "Remove the course", on the Courses list. */
async function removeCourse(c: { id: string }) {
  const r = await deleteClubCourse(c.id);
  expect({ ok: r.ok, error: r.error ?? "" }, "CONTROL: removing the course was refused").toEqual({ ok: true, error: "" });
}

/** The copy as stored, and whether launch is held until a course is chosen (the existing missing-card stop). */
async function copyStands(copy: { event: string }) {
  const e = await prisma.event.findUniqueOrThrow({
    where: { id: copy.event },
    select: { courseId: true, course: true, customPars: true, customStrokeIndex: true, courses: { select: { courseId: true } } },
  });
  const told = (await tournamentStatusNow(copy.event))!;
  return {
    courseId: e.courseId,
    course: e.course,
    customPars: e.customPars,
    customStrokeIndex: e.customStrokeIndex,
    linkedCourses: e.courses.length,
    launchHeldForACourse: told.status.setup.steps.some((s) => s.holds && /course/i.test(s.missing)),
    launchRefused: told.status.refusals.launch !== null,
  };
}
/** No course, no card, the name kept as text, and launch held for the course. */
const NO_COURSE = (name: string) => ({
  courseId: null, course: name, customPars: "", customStrokeIndex: "", linkedCourses: 0, launchHeldForACourse: true, launchRefused: true,
});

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
  it("C1 RED: 'Keep those results', then Copy last event: the copy is on the corrected card; the medal played keeps its own", async () => {
    const links = await course(`Fallowmere Links ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    expect(await card(source), "CONTROL: the medal already played moved off the card it was scored on").toEqual(whole(PARS_A, SI_A, ON_A));
    const copy = await copyOf(source.event);
    expect(await card(copy), "next year's copy is scored on the card the club put right, not on last year's").toEqual(whole(PARS_B, SI_B, ON_B));
  });

  it("C1b RED: the same where last year's medal is COMPLETED, the way a secretary copies it a year on", async () => {
    const links = await course(`Brackwater Old ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name }, "completed");
    await correct(links, PARS_B, SI_B, "keep-history");
    expect(await card(source), "CONTROL: the finished medal moved off the card it was scored on").toEqual(whole(PARS_A, SI_A, ON_A));
    expect(await card(await copyOf(source.event)), "the copy of a finished medal is on last year's card").toEqual(whole(PARS_B, SI_B, ON_B));
  });

  it("C1d: a COMPLETED medal, the correction answered 'Score those results again': it keeps the card it was played on, and its copy plays today's", async () => {
    const links = await course(`Plover Warren ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name }, "completed");
    await correct(links, PARS_B, SI_B, "rescore");
    expect(await card(source), "CONTROL: the finished medal moved off the card it was scored on").toEqual(whole(PARS_A, SI_A, ON_A));
    expect(await card(await copyOf(source.event)), "the copy of a finished medal is on last year's card").toEqual(whole(PARS_B, SI_B, ON_B));
  });

  it("C1e: scored on a card typed for itself because the course had none, the course then given its card with 'Keep those results': the copy plays the course's", async () => {
    const links = await course(`Teal Slack ${RUN}`, [], [], "no tees");
    const source = await medal({ courseId: links.id, course: links.name, typed: { pars: PARS_T, index: SI_T } });
    expect(await card(source), "CONTROL: the medal is not scored on its typed card").toEqual(whole(PARS_T, SI_T, ON_T));
    await correct(links, PARS_B, SI_B, "keep-history");
    expect(await card(source), "CONTROL: the medal played moved off its typed card").toEqual(whole(PARS_T, SI_T, ON_T));
    expect(await card(await copyOf(source.event)), "the copy is on the stand-in typed while the club had no card").toEqual(whole(PARS_B, SI_B, ON_B));
  });

  it("C1f: a medal in the club's Order of Merit, its card corrected and kept: Copy last event says both before the press, and the copy counts AND plays the course's card", async () => {
    // Two questions on one card, joined on 23 Dec: which season the copy counts for, and which card it plays. Neither may take the other's answer away.
    const links = await course(`Curlew Bank ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name }, "completed");
    const merit = await prisma.series.create({ data: { organizationId: f.org, name: `${MARK} Order of Merit ${RUN}` } });
    const { name } = await prisma.event.update({ where: { id: source.event }, data: { seriesId: merit.id }, select: { name: true } });
    await correct(links, PARS_B, SI_B, "keep-history");

    const offered = (await secretaryHomeFor(session.current as Parameters<typeof secretaryHomeFor>[0])).copyable.find((c) => c.id === source.event);
    expect(offered?.courseNote, "the home does not say the copy plays another card").toBe(`${name} was played on an older card of ${links.name}. The copy plays the card ${links.name} has today.`);
    expect(offered?.season?.original, "the home does not ask about the season").toBe(merit.id);

    const day = addDays(await todayForEvent(source.event), 30);
    const copy = await copyOf(source.event, { startOn: day, endOn: day, countsFor: merit.id });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: copy.event }, select: { seriesId: true, courseId: true } })), "the copy lost its season, or its course").toEqual({ seriesId: merit.id, courseId: links.id });
    expect(await card(copy), "the copy that counts is on last year's card").toEqual(whole(PARS_B, SI_B, ON_B));
  });

  it("C1c RED: corrected twice, each time 'Keep those results': the copy is on the latest card, not on either old one", async () => {
    const links = await course(`Saltings Heath ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    await correct(links, PARS_C, SI_C, "keep-history");
    expect(await card(await copyOf(source.event)), "the copy is not on the club's card of today").toEqual(whole(PARS_C, SI_C, ON_C));
  });

  it("C2 RED: two courses of the club share the name; the copy is on the corrected card of the course it was played at", async () => {
    // Two rows of one name: what a library held before the one door refused a second (`course-library.ts`).
    const played = await course(`Kestrel Moor ${RUN}`, PARS_A, SI_A);
    const twin = await prisma.course.create({
      data: { organizationId: f.org, name: played.name, city: "Elsewhere", pars: JSON.stringify(PARS_T), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI_T) },
    });
    const source = await medal({ courseId: played.id, course: played.name });
    await correct(played, PARS_B, SI_B, "keep-history");
    const got = await card(await copyOf(source.event));
    expect(got, "the copy went to the other course of the same name").not.toEqual(whole(PARS_T, SI_T, ON_T));
    expect(got, "the copy is not on the corrected card of the course it was played at").toEqual(whole(PARS_B, SI_B, ON_B));
    expect(JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: twin.id } })).pars), "the other course's card moved").toEqual(PARS_T);
  });
});

describe("corrected while the copy is being made", () => {
  it("C6b RED: already kept once (A to B), a second correction (B to C) lands during the copy: the copy is on C, not on A, and not on B", async () => {
    const links = await course(`Lapwing Carr ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    during.landed = 0;
    during.press = () => correct(links, PARS_C, SI_C, "keep-history");
    const copy = await copyOf(source.event);
    expect(during.landed, "CONTROL: the second correction did not land during the copy").toBe(1);
    const got = await card(copy);
    expect(got, "the copy took the card of the moment it was made, which was corrected before anybody played it").not.toEqual(whole(PARS_B, SI_B, ON_B));
    expect(got, "the copy is not on the club's card of today").toEqual(whole(PARS_C, SI_C, ON_C));
  });
});

describe("the course taken out of the library, then the copy", () => {
  it("C7 RED: A to B with 'Keep those results', the course removed, then the copy: no course, no card, the name as text, launch held for a course", async () => {
    const links = await course(`Curlew Fell ${RUN}`, PARS_A, SI_A, "no tees");
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    await removeCourse(links);
    expect(await card(source), "CONTROL: the medal played moved off the card it was scored on").toEqual(whole(PARS_A, SI_A, ON_A));
    const copy = await copyOf(source.event);
    expect(await copyStands(copy), "the copy plays a card the club took out of its library").toEqual(NO_COURSE(links.name));
  });

  it("C7b (guard): played, never corrected: the course cannot be removed, so the medal and its copy both play it, and nothing asks for a course", async () => {
    const links = await course(`Sedgemere ${RUN}`, PARS_A, SI_A);
    const source = await medal({ courseId: links.id, course: links.name });
    const refused = await deleteClubCourse(links.id);
    expect(refused.ok, "a course somebody's results are worked out from was removed").toBe(false);
    expect(refused.error).toMatch(/was played here/);
    expect(await card(source), "the medal played moved off the card it was scored on").toEqual(whole(PARS_A, SI_A, ON_A));
    const copy = await copyOf(source.event);
    expect(await card(copy), "the copy does not play the course the medal was played at").toEqual(whole(PARS_A, SI_A, ON_A));
    expect(await copyStands(copy)).toMatchObject({ courseId: links.id, customPars: "", launchHeldForACourse: false });
  });

  it("C7d RED: as C7, then a course of the SAME name added again, then the copy: still no course, and not the new one", async () => {
    const links = await course(`Whimbrel Hill ${RUN}`, PARS_A, SI_A, "no tees");
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    await removeCourse(links);
    const again = await saveClubCourse({ name: links.name, city: "Invented Vale", pars: PARS_C, yards: YARDS, strokeIndex: SI_C });
    expect({ ok: again.ok, error: again.error ?? "" }, "CONTROL: the course of the same name was not added again").toEqual({ ok: true, error: "" });
    const copy = await copyOf(source.event);
    const stands = await copyStands(copy);
    expect(stands.courseId, "the copy was attached by name to the course added again").toBeNull();
    expect(stands, "the copy is not left with no course and no card").toEqual(NO_COURSE(links.name));
  });

  it("C7f: C7's copy is given another name on Event details, whose course line is drawn empty: it still asks by the course's name, and a course chosen there answers it", async () => {
    const [links, next] = [await course(`Greenshank Lea ${RUN}`, PARS_A, SI_A, "no tees"), await course(`Turnstone Bay ${RUN}`, PARS_C, SI_C, "no tees")];
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    await removeCourse(links);
    const copy = await copyOf(source.event);
    const row = () => prisma.event.findUniqueOrThrow({ where: { id: copy.event }, select: { id: true, courseId: true, course: true, customPars: true, fromCourseId: true } });
    const asks = async () => (await courseGoneForMany([await row()])).get(copy.event) ?? null;
    expect(await asks(), "CONTROL: the copy does not ask for its course").toBe(links.name);

    session.current = { ...session.current!, eventId: copy.event };
    const rest = { format: "stroke", city: "", address: "", playerCountMode: "registration", courseMode: "fixed" };
    const name = `${MARK} renamed ${made} ${RUN}`;
    expect(await saveEvent({ ...rest, name, course: "", courseId: "" }), "CONTROL: the new name was refused").toMatchObject({ ok: true });
    expect(await asks(), "after a save of its name, the copy no longer says which course it was last played at").toBe(links.name);
    expect(await copyStands(copy)).toEqual(NO_COURSE(links.name));

    expect(await saveEvent({ ...rest, name, course: next.name, courseId: next.id }), "the course chosen was refused").toMatchObject({ ok: true });
    expect(await asks(), "a course was chosen and it still asks").toBeNull();
    expect(await row()).toMatchObject({ courseId: next.id, course: next.name, customPars: "", fromCourseId: "" });
  });

  it("C7g: C7's copy is given a card typed for itself instead of a course: it stops asking, and a copy of IT takes that card as typed", async () => {
    const links = await course(`Sanderling Point ${RUN}`, PARS_A, SI_A, "no tees");
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    await removeCourse(links);
    const copy = await copyOf(source.event);
    expect(await copyStands(copy), "CONTROL: the copy does not start with no course and no card").toEqual(NO_COURSE(links.name));

    session.current = { ...session.current!, eventId: copy.event };
    const typed = `${MARK} Dunlin Sands ${RUN}`;
    expect(await saveCustomCourse(typed, "Invented Vale", PARS_C, YARDS, SI_C), "CONTROL: the card typed was refused").toEqual({ ok: true });
    expect(await card(copy), "CONTROL: the copy is not on the card typed for it").toEqual(whole(PARS_C, SI_C, ON_C));
    const row = await prisma.event.findUniqueOrThrow({ where: { id: copy.event }, select: { id: true, courseId: true, course: true, customPars: true, fromCourseId: true } });
    expect((await courseGoneForMany([row])).get(copy.event) ?? null, "it has a card of its own and still asks for a course").toBeNull();

    const again = await copyOf(copy.event);
    expect(await card(again), "the card typed for the tournament was lost, for the memory of a course it was never played at").toEqual(whole(PARS_C, SI_C, ON_C));
  });

  it("C7e RED: C7's copy says one thing everywhere: the Now stop, What's next, the status card and the one button all name the course", async () => {
    const links = await course(`Dotterel Banks ${RUN}`, PARS_A, SI_A, "no tees");
    const source = await medal({ courseId: links.id, course: links.name });
    await correct(links, PARS_B, SI_B, "keep-history");
    await removeCourse(links);
    // Copied from the home, with its day, so the only thing the copy still needs is its course.
    const day = addDays(await todayForEvent(source.event), 30);
    const copy = await copyOf(source.event, { startOn: day, endOn: day });
    const next = (await eventNextFor(copy.event, await todayForEvent(copy.event)))!;
    expect(next, "CONTROL: the copy has no event home").toBeTruthy();
    const now = next.now === null ? null : next.stops[next.now];
    expect(now?.state, "CONTROL: the copy has no Now stop").toBe("now");
    expect(now?.reason ?? "", "the Now stop on the step bar does not name the course it needs").toMatch(/course/i);
    expect(next.count.done, "the count calls every set-up stop done while the copy has no course").toBeLessThan(next.count.required);
    // What's next, the status card and the primary button read the one job.
    expect(next.job.text, "What's next and the status card do not name the course").toMatch(/course/i);
    expect(next.job.action ?? "", "the one button does not name choosing the course").toMatch(/course/i);
  });
});
