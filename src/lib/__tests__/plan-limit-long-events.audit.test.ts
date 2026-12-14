import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * "ONE TOURNAMENT AT A TIME" IS ASKED WHERE A TOURNAMENT STARTS TO COUNT (ruling 6, 14 Dec 2026), on real rows.
 *
 * A Par club with its medal live makes a knockout and a league, and is refused a second medal. An event that stops being a long
 * one is asked at that change, by every press that can do it, and a refusal leaves everything as it was. Two presses at once
 * cannot both pass. A club already over its limit still runs, scores and finishes what it has. Each refusal stands beside the
 * same press with room on the plan, which goes through, so a rule that refuses everything fails as surely as one that asks nothing.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/plan-limit-long-events.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-plan-limit-long";
const EMAIL = `${TAG}@example.invalid`;
const session = { email: EMAIL, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { addStage, cloneEvent, createEvent, createEventFromAnswers, removeStage, setEventStatus } = await import("@/app/actions/tournament");
const { drawLeagueWeek, markAbsentPair, nominatePair, setLeagueSettings } = await import("@/app/actions/league");
const { saveTournamentSettings } = await import("@/app/actions/settings");
const { applySetupProposal } = await import("@/app/actions/setup-suggest");
const { activeEvents } = await import("@/lib/services/limits");
const { changeWithinLimit } = await import("@/lib/services/event-limit");

/** The plan's own sentence (`limitRefusal`), by the words a secretary acts on. */
const ONE_AT_A_TIME = /one tournament at a time .*Complete or delete the one you have/;

let org = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

async function club(planTermsApply = true) {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name }, select: { id: true } });
  session.userId = user.id;
  session.eventId = "";
  const made = await prisma.organization.create({
    data: {
      name: `${TAG} club`,
      kind: "personal",
      subscription: { create: { plan: "free", planTermsApply } },
      members: { create: { userId: user.id, role: "owner" } },
    },
    select: { id: true },
  });
  org = made.id;
}

interface Row {
  shape?: string;
  leaguePoints?: string;
  attendanceMode?: string;
  rounds?: string[];
}
/** An event put there by hand, so a club can hold what no press would give it. Always live. */
async function row(name: string, over: Row = {}): Promise<string> {
  const { rounds = [], ...rest } = over;
  const event = await prisma.event.create({
    data: {
      organizationId: org, name: `${TAG} ${name}`, shape: "single", format: "stroke", formationRule: "balanced", status: "live", launchedAt: new Date(),
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      ...rest,
      stages: {
        create: rounds.map((type, position) => ({
          position, type, format: type === "Stroke Play Round" ? "Stroke Play" : type === "Round Robin" ? "Four-Ball" : "Match Play", holes: 18, scoringBasis: "gross",
        })),
      },
    },
    select: { id: true },
  });
  return event.id;
}
/** The medal that takes the plan's one place. */
const medal = () => row("Spring Medal", { rounds: ["Stroke Play Round"] });
/** The same medal, finished: the place is free again. */
const finish = (id: string) => prisma.event.update({ where: { id }, data: { status: "completed", completedAt: new Date() } });
/** The session stands on this event, as the screen it presses from does. */
const on = (id: string) => void (session.eventId = id);

const counted = async () => (await activeEvents(org)).map((e) => e.name.replace(`${TAG} `, "")).sort();
const names = async () => (await prisma.event.findMany({ where: { organizationId: org }, select: { name: true } })).map((e) => e.name.replace(`${TAG} `, "")).sort();
const roundsOf = async (eventId: string) => (await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true } })).map((s) => s.type);
const settingsOf = (id: string) =>
  prisma.event.findUniqueOrThrow({
    where: { id },
    select: { leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, leaguePlayoffClubs: true, leagueAbsentPair: true, attendanceMode: true, voiceEntry: true },
  });

/** The one create, as the screen sends it. */
const create = (name: string, what: { kind: string; days: number; shape?: "knockout" }) =>
  createEventFromAnswers({ create: { firstDay: "2031-06-07", where: "unset", courseIds: [], name: `${TAG} ${name}`, ...what }, organizationId: org });
const find = (name: string) => prisma.event.findFirstOrThrow({ where: { organizationId: org, name: `${TAG} ${name}` }, select: { id: true } });

beforeAll(scrub);
beforeEach(() => club());
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a Par club with a medal live", () => {
  it("makes a knockout, makes a league, is refused a second medal, then refused turning the knockout into stroke play", async () => {
    const running = await medal();
    expect(await create("Summer Knockout", { kind: "tournament", days: 1, shape: "knockout" })).toMatchObject({ ok: true });
    // Two weeks: Par's other rule, that a tournament's rounds fall within seven days, is not this one and stands as it was.
    expect(await create("Tuesday League", { kind: "league", days: 2 })).toMatchObject({ ok: true });
    expect(await counted(), "neither of the two counts").toEqual(["Spring Medal"]);

    const second = await create("Second Medal", { kind: "tournament", days: 1 });
    expect(second).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await names(), "nothing was made of it").toEqual(["Spring Medal", "Summer Knockout", "Tuesday League"]);

    // Turned into stroke play: the stroke round is added beside the draw, then the draw is deleted.
    const knockout = (await find("Summer Knockout")).id;
    on(knockout);
    expect(await roundsOf(knockout)).toEqual(["Bracket Stage"]);
    expect((await addStage("Stroke Play Round", { format: "Stroke Play" })).error, "the draw is still there").toBeUndefined();
    const draw = await prisma.stage.findFirstOrThrow({ where: { eventId: knockout, type: "Bracket Stage" }, select: { id: true } });
    expect(await removeStage(draw.id, true)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await roundsOf(knockout), "the draw was deleted by a press that was refused").toEqual(["Bracket Stage", "Stroke Play Round"]);

    // CONTROL: the medal finished, the same press goes through, and the event it leaves takes the place.
    await finish(running);
    expect(await removeStage(draw.id, true)).toMatchObject({ ok: true });
    expect(await roundsOf(knockout)).toEqual(["Stroke Play Round"]);
    expect(await counted()).toEqual(["Summer Knockout"]);
    expect(await create("Second Medal", { kind: "tournament", days: 1 })).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
  });

  it("CONTROL: with nothing running the first medal is made, and a series with no table takes the place as a medal does", async () => {
    expect(await create("First Medal", { kind: "tournament", days: 1 })).toMatchObject({ ok: true });
    expect(await createEvent(`${TAG} Series`, "custom", "series")).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await names()).toEqual(["First Medal"]);
  });

  it("copies a knockout, is refused the copy of a medal and of a knockout with no draw left in it", async () => {
    const running = await medal();
    const knockout = await row("Summer Knockout", { shape: "knockout", rounds: ["Bracket Stage"] });
    const hollow = await row("Stroke Knockout", { shape: "knockout", rounds: ["Stroke Play Round"] });
    expect(await cloneEvent(knockout, `${TAG} Knockout again`)).toMatchObject({ ok: true });
    expect(await roundsOf((await find("Knockout again")).id)).toEqual(["Bracket Stage"]);
    expect(await cloneEvent(running, `${TAG} Medal again`)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await cloneEvent(hollow, `${TAG} Hollow again`)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await names()).toEqual(["Knockout again", "Spring Medal", "Stroke Knockout", "Summer Knockout"]);

    // CONTROL: both finished, the medal copies, with its round.
    await finish(running);
    await finish(hollow);
    expect(await cloneEvent(running, `${TAG} Medal again`)).toMatchObject({ ok: true });
    expect(await roundsOf((await find("Medal again")).id)).toEqual(["Stroke Play Round"]);
  });
});

describe("an event that stops being a long one is asked at that change", () => {
  it("a knockout with no draw yet: a stroke round is refused, a draw is not", async () => {
    const running = await medal();
    const knockout = await row("Summer Knockout", { shape: "knockout" });
    on(knockout);
    expect((await addStage("Stroke Play Round", { format: "Stroke Play" })).error).toMatch(ONE_AT_A_TIME);
    expect(await roundsOf(knockout)).toEqual([]);
    expect((await addStage("Bracket Stage")).error).toBeUndefined();
    expect((await addStage("Stroke Play Round", { format: "Stroke Play" })).error, "beside a draw it is a long event still").toBeUndefined();
    expect(await roundsOf(knockout)).toEqual(["Bracket Stage", "Stroke Play Round"]);

    // CONTROL: with room on the plan the stroke round goes on first.
    await finish(running);
    const other = await row("Autumn Knockout", { shape: "knockout" });
    on(other);
    expect((await addStage("Stroke Play Round", { format: "Stroke Play" })).error).toBeUndefined();
    expect(await counted()).toEqual(["Autumn Knockout"]);
  });

  it("the same of rounds taken from a description", async () => {
    await medal();
    const knockout = await row("Summer Knockout", { shape: "knockout" });
    on(knockout);
    const stroke = { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", description: "" };
    const draw = { type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: "gross", description: "" };
    expect(await applySetupProposal([stroke])).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await roundsOf(knockout)).toEqual([]);
    expect(await applySetupProposal([stroke, draw]), "a qualifier and its draw").toMatchObject({ ok: true });
    expect(await roundsOf(knockout)).toEqual(["Stroke Play Round", "Bracket Stage"]);
  });

  it("the weekly sign-up off: refused with no other setting written, unless a league table keeps the season", async () => {
    const running = await medal();
    const league = await row("Tuesday League", { shape: "series", attendanceMode: "opt-out", rounds: ["Stroke Play Round"] });
    on(league);
    const before = await settingsOf(league);
    expect(before.voiceEntry).toBe(true);
    expect(await saveTournamentSettings({ attendanceMode: "everyone", voiceEntry: false })).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await settingsOf(league)).toEqual(before);
    // A save that leaves the sign-up alone is asked nothing.
    expect(await saveTournamentSettings({ voiceEntry: false })).toMatchObject({ ok: true });
    expect(await settingsOf(league)).toMatchObject({ voiceEntry: false, attendanceMode: "opt-out" });

    const table = await row("Interclub League", { shape: "series", attendanceMode: "opt-out", leaguePoints: "holes-and-match", rounds: ["Round Robin"] });
    on(table);
    expect(await saveTournamentSettings({ attendanceMode: "everyone" }), "its table keeps it a season").toMatchObject({ ok: true });

    // CONTROL: with room on the plan the sign-up goes off and the event takes the place.
    await finish(running);
    on(league);
    expect(await saveTournamentSettings({ attendanceMode: "everyone" })).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Tuesday League"]);
  });

  const OFF = { points: "", matchBonus: 3, pairs: 2, playoffs: 0 };
  it("the league table off: refused with no other setting written, unless the weekly sign-up keeps the season", async () => {
    const running = await medal();
    const league = await row("Interclub League", { shape: "series", leaguePoints: "holes-and-match", rounds: ["Round Robin"] });
    on(league);
    const before = await settingsOf(league);
    expect(await setLeagueSettings(OFF)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await setLeagueSettings({ ...OFF, absentPair: "halve" }), "with the absent pair's answer changed in the same press").toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await settingsOf(league)).toEqual(before);
    // A league that keeps its table is asked nothing.
    expect(await setLeagueSettings({ ...OFF, points: "holes-and-match" })).toEqual({ ok: true });
    expect(await settingsOf(league)).toMatchObject({ leagueMatchBonus: 3, leaguePoints: "holes-and-match" });

    const weekly = await row("Tuesday League", { shape: "series", attendanceMode: "opt-in", leaguePoints: "holes-and-match", rounds: ["Round Robin"] });
    on(weekly);
    expect(await setLeagueSettings(OFF), "its weekly sign-up keeps it a season").toEqual({ ok: true });

    // CONTROL: with room on the plan the table goes off and the event takes the place.
    await finish(running);
    on(league);
    expect(await setLeagueSettings(OFF)).toEqual({ ok: true });
    expect(await counted()).toEqual(["Interclub League"]);
  });

  it("the league table off in a press that would also judge a marked pair again: refused, and the match is left as it was", async () => {
    const running = await medal();
    const league = await row("Interclub League", { shape: "series", leaguePoints: "holes-and-match", rounds: ["Round Robin"] });
    on(league);
    const week = (await prisma.stage.findFirstOrThrow({ where: { eventId: league }, select: { id: true } })).id;
    for (const c of [0, 1]) {
      const side = await prisma.group.create({ data: { eventId: league, name: `${TAG} side ${c}`, position: c }, select: { id: true } });
      const roster: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const player = await prisma.player.create({
          data: { eventId: league, name: `${TAG} ${c}-${i}`, email: `${TAG}.${c}.${i}@example.invalid`, handicap: 10, handicapType: "18", seed: c * 4 + i + 1, status: "confirmed", groupId: side.id },
          select: { id: true },
        });
        roster.push(player.id);
      }
      for (const k of [0, 2]) expect(await nominatePair(week, side.id, roster.slice(k, k + 2))).toEqual({ ok: true });
    }
    expect(await drawLeagueWeek(week)).toMatchObject({ ok: true, matches: 2 });
    const match = await prisma.match.findFirstOrThrow({ where: { eventId: league }, orderBy: { id: "asc" }, select: { id: true, teamAId: true } });
    expect(await markAbsentPair(match.id, match.teamAId)).toEqual({ ok: true });
    const marked = () => prisma.match.findUniqueOrThrow({ where: { id: match.id }, select: { holes: true, forfeitedBy: true, resultOnly: true, absentSide: true } });
    const [before, stood] = [await settingsOf(league), await marked()];
    expect(stood.absentSide, "nobody is marked absent, so this tries nothing").toBe(match.teamAId);

    expect(await setLeagueSettings({ ...OFF, absentPair: "halve" })).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await settingsOf(league)).toEqual(before);
    expect(await marked()).toEqual(stood);

    // CONTROL: with room on the plan the same press is kept, and the match is judged by the new answer.
    await finish(running);
    expect(await setLeagueSettings({ ...OFF, absentPair: "halve" })).toEqual({ ok: true });
    expect(await settingsOf(league)).toMatchObject({ leaguePoints: "" });
    expect((await marked()).holes).not.toBe(stood.holes);
  });
});

describe("two presses at once", () => {
  /** A fault that loses the race only sometimes is given several goes. */
  const GOES = 5;

  it("two medals made together: one is made, the other is refused", async () => {
    for (let i = 0; i < GOES; i += 1) {
      await club();
      const both = await Promise.all(["A", "B"].map((k) => createEvent(`${TAG} Medal ${k}`, "custom", "single")));
      expect(both.filter((r) => r.ok), `go ${i}`).toHaveLength(1);
      expect(both.find((r) => !r.ok)?.error).toMatch(ONE_AT_A_TIME);
      expect(await names()).toHaveLength(1);
    }
  });

  it("two leagues turned into medals together, and a medal made beside a third: the place is given once", async () => {
    for (let i = 0; i < GOES; i += 1) {
      await club();
      const off = (id: string) => changeWithinLimit(id, { leaguePoints: "" }, (tx) => tx.event.update({ where: { id }, data: { leaguePoints: "" } }));
      const leagues: string[] = [];
      for (const k of ["A", "B"]) leagues.push(await row(`League ${k}`, { shape: "series", leaguePoints: "holes-and-match", rounds: ["Round Robin"] }));
      const all = await Promise.all([...leagues.map(off), createEvent(`${TAG} Medal`, "custom", "single")]);
      expect(all.filter((r) => r.ok), `go ${i}`).toHaveLength(1);
      expect(await counted()).toHaveLength(1);
    }
  });
});

describe("a club already over its limit", () => {
  it("still changes, plays, closes and finishes what it has; only a new one is refused", async () => {
    const first = await row("Spring Medal");
    await row("Autumn Medal", { rounds: ["Stroke Play Round"] });
    await row("Winter Medal", { rounds: ["Stroke Play Round"] });
    expect(await counted()).toHaveLength(3);
    on(first);
    const added = await addStage("Stroke Play Round", { format: "Stroke Play" });
    expect(added.error).toBeUndefined();
    expect(await removeStage(added.id!, true)).toMatchObject({ ok: true });
    expect(await saveTournamentSettings({ voiceEntry: false })).toMatchObject({ ok: true });
    expect(await setLeagueSettings({ points: "", matchBonus: 2, pairs: 0, playoffs: 0 })).toEqual({ ok: true });
    expect(await setEventStatus(first, "completed", true, true)).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Autumn Medal", "Winter Medal"]);
    // CONTROL: the limit is still there, for a new one.
    expect(await create("Fourth Medal", { kind: "tournament", days: 1 })).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
  });

  it("a casual round is no tournament: its settings are asked nothing, beside a live medal", async () => {
    await medal();
    const casual = await row("Friday Fourball", { shape: "match", attendanceMode: "opt-out", rounds: ["Stroke Play Round"] });
    on(casual);
    expect(await saveTournamentSettings({ attendanceMode: "everyone" })).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Spring Medal"]);
  });

  it("CONTROL: a club not held to the plan's terms is refused nothing", async () => {
    await club(false);
    await medal();
    expect(await create("Second Medal", { kind: "tournament", days: 1 })).toMatchObject({ ok: true });
    const knockout = await row("Summer Knockout", { shape: "knockout" });
    on(knockout);
    expect((await addStage("Stroke Play Round", { format: "Stroke Play" })).error).toBeUndefined();
    expect(await counted()).toEqual(["Second Medal", "Spring Medal", "Summer Knockout"]);
  });
});
