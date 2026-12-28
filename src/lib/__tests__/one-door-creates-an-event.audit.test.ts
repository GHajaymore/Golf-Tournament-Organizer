import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { shapeToOpenOn } from "@/lib/domain/start-from";
import { TOURNAMENT_TEMPLATES } from "@/lib/tournament-templates";

/**
 * ONE DOOR CREATES AN EVENT (R5b), against real rows.
 *
 * The one create is drawn by three doors (the gate, Tournaments, `/new`) and each calls the same action,
 * `createEventFromAnswers`, with the three questions' answers. Given equal answers the three must leave EQUAL rows:
 * the same shape, the bracket a new event starts with (`newEventDefaults`: "single"), the kind, the scoring a new round
 * starts with (`scoringForNewRound`), the days the rounds are on. The answers are then held one by one to what each
 * stores:
 *
 *   one course     the club's home course is linked (an EventCourse, and the event's own course)
 *   decide later   NO EventCourse row, whatever the club's home is
 *   two or more    an EventCourse per course chosen; another club's course is refused and nothing is made
 *   open           the players arrange their own: \`courseMode\` "open" and no EventCourse
 *
 * and the days are worked by hand from the first day: a two-day event's rounds on day 1 and day 2, a league's weeks
 * seven days apart (week four is 21 days after week one). Nothing is read back through the code under test.
 *
 * CONTROL (proved by breaking it): the writer without \`...newEventDefaults()\` leaves bracketMode "split" and the equal-rows
 * test goes red; the writer that links the home course whatever the answer goes red on "decide later".
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-ONEDOOR";
const CLUB_SECRETARY = `${TAG}-club@example.invalid`.toLowerCase();
const NEWCOMER = `${TAG}-newcomer@example.invalid`.toLowerCase();

const session = { email: CLUB_SECRETARY, name: `${TAG} Rowan`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { createEvent, createEventFromAnswers } = await import("@/app/actions/tournament");
const { clubToday } = await import("@/lib/domain/club-clock");
const { addDays } = await import("@/lib/domain/round-dates");

const card = {
  city: "Invented Bay",
  pars: JSON.stringify([4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5]),
  yards: JSON.stringify([380, 510, 165, 420, 395, 405, 150, 410, 525, 400, 385, 175, 430, 540, 395, 160, 415, 505]),
  strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
  source: "manual",
};

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.updateMany({ where: { name: { startsWith: TAG } }, data: { defaultCourseId: null } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  // The newcomer's club is made BY the create, under the name the newcomer typed (it carries the mark).
  const users = await prisma.user.findMany({ where: { email: { in: [CLUB_SECRETARY, NEWCOMER] } }, select: { id: true } });
  const owned = (await prisma.organizationMember.findMany({ where: { userId: { in: users.map((u) => u.id) } }, select: { organizationId: true } })).map((m) => m.organizationId);
  await prisma.event.deleteMany({ where: { organizationId: { in: owned } } });
  await prisma.organization.updateMany({ where: { id: { in: owned } }, data: { defaultCourseId: null } });
  await prisma.organization.deleteMany({ where: { id: { in: owned } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { in: [CLUB_SECRETARY, NEWCOMER] } } });
}

/** A named club with a home course and a second course, owned by the club secretary. */
async function club() {
  // Each test is the club's secretary until it says otherwise (the gate test signs in as a newcomer).
  session.email = CLUB_SECRETARY;
  session.name = `${TAG} Rowan`;
  const user = await prisma.user.create({ data: { email: CLUB_SECRETARY, name: session.name }, select: { id: true } });
  const org = await prisma.organization.create({ data: { name: `${TAG} Heath Club`, kind: "club", country: "US" }, select: { id: true } });
  await prisma.subscription.create({ data: { organizationId: org.id, plan: "society", planTermsApply: false } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
  const home = await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} Larchmere Links`, ...card }, select: { id: true } });
  const second = await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} Hollins Moss`, ...card }, select: { id: true } });
  await prisma.organization.update({ where: { id: org.id }, data: { defaultCourseId: home.id } });
  return { orgId: org.id, home: home.id, second: second.id };
}

const FIRST = addDays(clubToday(""), 14);
type Create = { kind: string; firstDay: string; days: number; where: string; name: string; courseIds?: string[] };
const answers = (name: string, over: Partial<Create> = {}): Create => ({ kind: "championship", firstDay: FIRST, days: 2, where: "one", name, ...over });

/** What a door left, with the names and ids taken out: the part that must be equal between doors. */
async function rowsOf(name: string) {
  const e = await prisma.event.findFirstOrThrow({
    where: { name },
    select: {
      id: true, shape: true, bracketMode: true, playKind: true, status: true, startOn: true, endOn: true, scoreKeeping: true, courseMode: true,
      courseId: true, stages: { orderBy: { position: "asc" }, select: { type: true, format: true, holes: true, playedOn: true, scoreKeeping: true, endCheck: true, scoringBasis: true } },
      courses: { select: { courseId: true } },
    },
  });
  return { id: e.id, venues: e.courses.map((c) => c.courseId), courseId: e.courseId, courseMode: e.courseMode, equal: { shape: e.shape, bracketMode: e.bracketMode, playKind: e.playKind, status: e.status, startOn: e.startOn, endOn: e.endOn, scoreKeeping: e.scoreKeeping, stages: e.stages } };
}

beforeAll(scrub);
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the three doors, given equal answers, leave equal rows", () => {
  it("the gate (a newcomer's first event), Tournaments (a club, chosen) and /new (a club, silently the first) agree", async () => {
    await scrub();
    const c = await club();

    // /new: no club chosen: the person's first.
    session.email = CLUB_SECRETARY;
    const viaNew = await createEventFromAnswers({ create: answers(`${TAG} via new`) });
    expect(viaNew, "/new refused").toMatchObject({ ok: true });
    // Tournaments: the club chosen from the picker.
    const viaEvents = await createEventFromAnswers({ create: answers(`${TAG} via events`), organizationId: c.orgId });
    expect(viaEvents, "Tournaments refused").toMatchObject({ ok: true });
    // The gate: a newcomer with no club, who names it in the same breath.
    await prisma.user.create({ data: { email: NEWCOMER, name: `${TAG} Newcomer` } });
    session.email = NEWCOMER;
    session.name = `${TAG} Newcomer`;
    const viaGate = await createEventFromAnswers({ create: answers(`${TAG} via gate`), orgName: `${TAG} Gate Society`, orgKind: "community" });
    expect(viaGate, `the gate refused: ${(viaGate as { error?: string }).error}`).toMatchObject({ ok: true });

    const [a, b, g] = await Promise.all([rowsOf(`${TAG} via new`), rowsOf(`${TAG} via events`), rowsOf(`${TAG} via gate`)]);
    expect(b.equal, "Tournaments and /new made different events").toEqual(a.equal);
    expect(g.equal, "the gate and /new made different events").toEqual(a.equal);

    // And what they hold is what the Rules and the writer's defaults say, worked by hand, not read back from the code.
    expect(a.equal.shape).toBe("series");
    expect(a.equal.bracketMode, "a new event starts on ONE bracket").toBe("single");
    expect(a.equal.playKind).toBe("championship");
    expect(a.equal.status).toBe("draft");
    expect(a.equal.stages.map((s) => s.playedOn), "the two rounds are on day one and day two").toEqual([FIRST, addDays(FIRST, 1)]);
    // A new tournament's round starts with one scorer per group and the end-of-round check on (`scoringDefaults`).
    expect(a.equal.stages.map((s) => [s.scoreKeeping, s.endCheck])).toEqual([["group", "on"], ["group", "on"]]);
    expect(a.equal.scoreKeeping, "the event has not said: its rounds say it").toBe("");
  });
});

describe("where it is played, one answer at a time", () => {
  it("one course links the club's home course, as every create always has", async () => {
    await scrub();
    const c = await club();
    await createEventFromAnswers({ create: answers(`${TAG} one`) });
    const r = await rowsOf(`${TAG} one`);
    expect(r.venues).toEqual([c.home]);
    expect(r.courseId).toBe(c.home);
    expect(r.courseMode).toBe("fixed");
  });

  it("decide later links NO course, though the club has a home one", async () => {
    await scrub();
    await club();
    const res = await createEventFromAnswers({ create: answers(`${TAG} later`, { where: "unset" }) });
    expect(res).toMatchObject({ ok: true });
    const r = await rowsOf(`${TAG} later`);
    expect(r.venues, "an EventCourse was written for Decide later").toEqual([]);
    expect(r.courseId).toBeNull();
  });

  it("two or more courses links each one chosen, in the order chosen", async () => {
    await scrub();
    const c = await club();
    const res = await createEventFromAnswers({ create: answers(`${TAG} several`, { where: "several", courseIds: [c.second, c.home] }) });
    expect(res).toMatchObject({ ok: true });
    const r = await rowsOf(`${TAG} several`);
    expect([...r.venues].sort()).toEqual([c.home, c.second].sort());
    expect(r.courseId, "the first chosen is the event's own course").toBe(c.second);
  });

  it("a course that is another club's is refused, and nothing is made", async () => {
    await scrub();
    const c = await club();
    const other = await prisma.organization.create({ data: { name: `${TAG} Other Club`, kind: "club" }, select: { id: true } });
    const foreign = await prisma.course.create({ data: { organizationId: other.id, name: `${TAG} Theirs`, ...card }, select: { id: true } });
    const res = await createEventFromAnswers({ create: answers(`${TAG} stolen`, { where: "several", courseIds: [c.home, foreign.id] }) });
    expect(res.ok).toBe(false);
    expect(await prisma.event.count({ where: { name: `${TAG} stolen` } }), "an event was made anyway").toBe(0);
  });

  it("the players arrange their own: the open mode and no course", async () => {
    await scrub();
    await club();
    await createEventFromAnswers({ create: answers(`${TAG} open`, { where: "open" }) });
    const r = await rowsOf(`${TAG} open`);
    expect(r.courseMode).toBe("open");
    expect(r.venues).toEqual([]);
  });
});

describe("the days, worked by hand from the first day", () => {
  it("a league's rounds are a week apart: week four is 21 days after week one", async () => {
    await scrub();
    await club();
    const res = await createEventFromAnswers({ create: answers(`${TAG} league`, { kind: "league", days: 4 }) });
    expect(res).toMatchObject({ ok: true });
    const r = await rowsOf(`${TAG} league`);
    expect(r.equal.stages.map((s) => s.playedOn)).toEqual([FIRST, addDays(FIRST, 7), addDays(FIRST, 14), addDays(FIRST, 21)]);
    expect(r.equal.playKind).toBe("league");
  });
});

describe("the boundary refuses what the screen never offers, and makes nothing", () => {
  it.each([
    ["an unknown kind", { kind: "wedding" }],
    ["a first day that is not a day", { firstDay: "2027-02-31" }],
    ["three-and-a-half days", { days: 3.5 }],
    ["a Where nobody offers", { where: "somewhere" }],
    ["two or more courses with one", { where: "several", courseIds: ["x"] }],
  ])("%s", async (_n, over) => {
    await scrub();
    await club();
    const res = await createEventFromAnswers({ create: answers(`${TAG} refused`, over as Partial<Create>) });
    expect(res.ok).toBe(false);
    expect(res.error, "refused with no words").toBeTruthy();
    expect(await prisma.event.count({ where: { name: `${TAG} refused` } })).toBe(0);
  });

  it("a day already gone at the club is refused in words", async () => {
    await scrub();
    await club();
    const res = await createEventFromAnswers({ create: answers(`${TAG} yesterday`, { firstDay: addDays(clubToday(""), -3) }) });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already passed/);
  });

  it("CONTROL: the old door (the questionnaire's answers, no create) still works the way it did", async () => {
    await scrub();
    await club();
    const res = await createEventFromAnswers({
      answers: { running: "day", sides: "own", scoring: "stroke", basis: "net", firstDay: FIRST, count: 1, keeper: "players", courseId: "", teeId: "", cardChecked: false, fixCard: false, name: `${TAG} old door` },
    });
    expect(res).toMatchObject({ ok: true });
    const r = await rowsOf(`${TAG} old door`);
    expect(r.equal.stages.map((s) => s.playedOn)).toEqual([FIRST]);
    expect(r.equal.playKind, "the old door stores no kind").toBe("tournament");
  });
});

describe("what the old door's knockout stores, and a picker that has gone stale", () => {
  it("the old door's knockout leaves the bracket stage with NO day, as it always did (a bracket is arranged over weeks)", async () => {
    await scrub();
    await club();
    const res = await createEventFromAnswers({
      answers: { running: "knockout", sides: "own", scoring: "match", basis: "net", firstDay: FIRST, count: 1, keeper: "players", courseId: "", teeId: "", cardChecked: false, fixCard: false, name: `${TAG} old knockout` },
    });
    expect(res).toMatchObject({ ok: true });
    const r = await rowsOf(`${TAG} old knockout`);
    expect(r.equal.stages.map((s) => [s.type, s.playedOn])).toEqual([["Bracket Stage", ""]]);
    expect(r.equal.startOn, "the event itself starts on the first day").toBe(FIRST);
  });

  it("a club the caller is not in falls to the caller's first club: the words and the filing are the same club's", async () => {
    await scrub();
    const c = await club();
    // The caller's own club speaks the UK register; a stranger's club (not theirs) speaks the US one.
    await prisma.organization.update({ where: { id: c.orgId }, data: { country: "GB" } });
    const stranger = await prisma.organization.create({ data: { name: `${TAG} Stranger Club`, kind: "club", country: "US" }, select: { id: true } });
    const plain = await createEventFromAnswers({ create: answers(`${TAG} plain`, { kind: "tournament", days: 1 }) });
    expect(plain).toMatchObject({ ok: true });
    const stale = await createEventFromAnswers({ create: answers(`${TAG} stale`, { kind: "tournament", days: 1 }), organizationId: stranger.id });
    expect(stale).toMatchObject({ ok: true });
    const [p, s] = await Promise.all([rowsOf(`${TAG} plain`), rowsOf(`${TAG} stale`)]);
    expect(s.equal, "a stale picker built the answers in another club's words").toEqual(p.equal);
    const filed = await prisma.event.findFirstOrThrow({ where: { name: `${TAG} stale` }, select: { organizationId: true } });
    expect(filed.organizationId, "filed under the caller's own first club").toBe(c.orgId);
  });
});

describe("a starting point, from the old form and from the new one", () => {
  const SET = {
    shape: true, format: true, bracketMode: true, status: true, courseId: true, leaderboardVisibility: true, scoreEntryBy: true, scoreEntryWindow: true, voiceEntry: true, playerAccess: true,
    scoreApproval: true, attestBy: true, attendanceMode: true, teePolicy: true, capacity: true,
    stages: { orderBy: { position: "asc" as const }, select: { type: true, format: true, holes: true, nine: true, description: true, scoringBasis: true, scoreInput: true, matchKeptBy: true, scoreKeeping: true, endCheck: true } },
    _count: { select: { groups: true, players: true } },
  };
  const of = (name: string) => prisma.event.findFirstOrThrow({ where: { name }, select: SET });

  it("leaves the same event, whichever it is; the new one also has its day", async () => {
    await scrub();
    await club();
    const tried: string[] = [];
    for (const t of TOURNAMENT_TEMPLATES) {
      const [was, now] = [`${TAG} old ${t.key}`, `${TAG} new ${t.key}`];
      expect(await createEvent(was, t.key, shapeToOpenOn(t.key)), t.key).toMatchObject({ ok: true });
      expect(await createEventFromAnswers({ create: { ...answers(now, { kind: "tournament", days: t.rounds.length > 1 ? 2 : 1 }), template: t.key } }), t.key).toMatchObject({ ok: true });
      expect(await of(now), `${t.key}: the new form made another event`).toEqual(await of(was));
      const made = await prisma.event.findFirstOrThrow({ where: { name: now }, select: { startOn: true, regDeadline: true } });
      expect(made, t.key).toEqual({ startOn: FIRST, regDeadline: addDays(FIRST, -1) });
      tried.push(t.key);
    }
    expect(tried).toContain("team-cup");
    // A cup arrives with no flights, which is what lets its two teams be named (`makeCupTeams`): the first thing Team cup asks.
    const cup = await of(`${TAG} new team-cup`);
    expect([cup._count.groups, cup.stages.map((s) => s.type)]).toEqual([0, ["Team Session", "Team Session", "Team Session"]]);
  }, 120_000);

  it("one nobody offers makes nothing", async () => {
    const res = await createEventFromAnswers({ create: { ...answers(`${TAG} none`), template: "copy:somebody" } });
    expect(res).toEqual({ ok: false, error: "Choose one of the starting points." });
    expect(await prisma.event.count({ where: { name: `${TAG} none` } })).toBe(0);
  });
});
