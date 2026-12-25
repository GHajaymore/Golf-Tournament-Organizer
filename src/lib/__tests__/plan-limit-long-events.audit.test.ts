import "dotenv/config";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { completeAnyway } from "./complete-anyway";

/**
 * "ONE TOURNAMENT AT A TIME" IS ASKED WHERE A TOURNAMENT STARTS TO COUNT (rulings 6, 14 and 15, 14 Dec 2026), on real rows.
 *
 * A club with its medal live makes a knockout, adds its qualifying round, and is refused a second medal; with no bracket in it the
 * knockout is refused at Publish. A weekly sign-up is a long event only where its rounds are more than a week apart. An event that
 * stops being a long one is asked at that change, by every press that can do it, and a refusal leaves everything as it was. Two
 * presses at once cannot both pass. A club already over its limit still runs, scores and finishes what it has. Each refusal stands beside the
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

const { addStage, cloneEvent, createEvent, createEventFromAnswers, publishToPlayers, removeStage, setEventStatus, setStagePlayedOn } = await import("@/app/actions/tournament");
const { drawLeagueWeek, markAbsentPair, nominatePair, setLeagueSettings } = await import("@/app/actions/league");
const { saveRound } = await import("@/app/actions/rounds");
const { saveTournamentSettings } = await import("@/app/actions/settings");
const { applySetupProposal } = await import("@/app/actions/setup-suggest");
const { activeEvents } = await import("@/lib/services/limits");
const { changeWithinLimit } = await import("@/lib/services/event-limit");
const { publishToPlayersNow } = await import("@/lib/services/publish-to-players");

/** The plan's own sentence (`limitRefusal`), by the words a secretary acts on. */
const ONE_AT_A_TIME = /one tournament at a time\. Complete or delete the one you have/;
/** Publish's own, word for word (ruling 14). */
const NO_BRACKET = "This knockout has no bracket yet. Add it, or finish your other tournament first.";
/** The other rule of the Par terms, word for word (ruling 13): not this limit, and it stands as it was. */
const WITHIN_A_WEEK = "On the Par plan a tournament's rounds fall within 7 days. A season needs a paid plan.";

let org = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

/**
 * `terms`: the Par terms hold. Without them the club is asked no limit, unless it `pays` through a provider: then one tournament at
 * a time is asked and its rounds may fall as far apart as it likes, which is the club a season can be tried on.
 */
async function club(planTermsApply = true, pays = false, house: { defaultAttendanceMode?: string } = {}) {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name }, select: { id: true } });
  session.userId = user.id;
  session.eventId = "";
  const made = await prisma.organization.create({
    data: {
      name: `${TAG} club`,
      kind: "personal",
      ...house,
      subscription: { create: { plan: "free", planTermsApply, ...(pays ? { provider: "zz-provider" } : {}) } },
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
  /** The rounds' days, in order. */
  days?: string[];
  /** Still being set up, with all that Publish asks for: a field, a day and a card. */
  draft?: boolean;
}
/** An event put there by hand, so a club can hold what no press would give it. Live unless it is said to be a draft. */
async function row(name: string, over: Row = {}): Promise<string> {
  const { rounds = [], days = [], draft = false, ...rest } = over;
  const event = await prisma.event.create({
    data: {
      organizationId: org, name: `${TAG} ${name}`, shape: "single", format: "stroke", formationRule: "balanced", status: draft ? "draft" : "live", launchedAt: draft ? null : new Date(),
      dates: "Soon", course: `${TAG} Links`, city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      ...rest,
      ...(draft
        ? { players: { create: [0, 1, 2, 3].map((i) => ({ name: `${TAG} player ${i}`, email: `${TAG}.${i}@example.invalid`, handicap: 10 + i, handicapSource: "manual", seed: i + 1, status: "confirmed" })) } }
        : {}),
      stages: {
        create: rounds.map((type, position) => ({
          position, type, format: type === "Stroke Play Round" ? "Stroke Play" : type === "Round Robin" ? "Four-Ball" : "Match Play", holes: 18, scoringBasis: "gross", playedOn: days[position] ?? "",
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
const TWO = ["Stroke Play Round", "Stroke Play Round"];
/** Two weeks of a season: fourteen days apart. */
const WEEKS = ["2031-06-03", "2031-06-17"];
const statusOf = (id: string) => prisma.event.findUniqueOrThrow({ where: { id }, select: { status: true, launchedAt: true } });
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
  it("makes a knockout and its qualifying round, is refused a second medal, and is refused publishing the knockout with no bracket", async () => {
    const running = await medal();
    expect(await create("Summer Knockout", { kind: "tournament", days: 1, shape: "knockout" })).toMatchObject({ ok: true });
    expect(await counted(), "the knockout counts").toEqual(["Spring Medal"]);
    const second = await create("Second Medal", { kind: "tournament", days: 1 });
    expect(second).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await names(), "nothing was made of it").toEqual(["Spring Medal", "Summer Knockout"]);

    // The classic club championship, by hand with all Publish asks for: the qualifying round goes on before the bracket.
    const championship = await row("Club Championship", { shape: "knockout", draft: true });
    on(championship);
    expect((await addStage("Stroke Play Round", { format: "Stroke Play" })).error, "a qualifying round was asked the limit").toBeUndefined();
    expect(await counted(), "still being set up, it is taken at its word").toEqual(["Spring Medal"]);
    expect(await publishToPlayers(championship)).toEqual({ ok: false, error: NO_BRACKET });
    expect(await statusOf(championship)).toEqual({ status: "draft", launchedAt: null });

    expect((await addStage("Bracket Stage")).error).toBeUndefined();
    expect(await publishToPlayers(championship), "with its bracket it is published beside the medal").toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Spring Medal"]);

    // CONTROL: the medal finished, one with no bracket is published too, and takes the place.
    await finish(running);
    const hollow = await row("Stroke Knockout", { shape: "knockout", draft: true, rounds: ["Stroke Play Round"] });
    on(hollow);
    expect(await publishToPlayers(hollow)).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Stroke Knockout"]);
    expect(await create("Second Medal", { kind: "tournament", days: 1 })).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
  });

  it("the knockout turned into stroke play while it is being set up: the bracket goes, and Publish is refused", async () => {
    await medal();
    const knockout = await row("Summer Knockout", { shape: "knockout", draft: true, rounds: ["Bracket Stage", "Stroke Play Round"] });
    on(knockout);
    const draw = await prisma.stage.findFirstOrThrow({ where: { eventId: knockout, type: "Bracket Stage" }, select: { id: true } });
    expect(await removeStage(draw.id, true)).toMatchObject({ ok: true });
    expect(await publishToPlayers(knockout)).toEqual({ ok: false, error: NO_BRACKET });
    expect(await statusOf(knockout)).toEqual({ status: "draft", launchedAt: null });
    // A medal and a league are never told of a bracket: CONTROL, a medal already made is published as it always was.
    const other = await row("Autumn Medal", { draft: true, rounds: ["Stroke Play Round"] });
    on(other);
    expect(await publishToPlayers(other)).toMatchObject({ ok: true });
  });

  it("CONTROL: with nothing running the first medal is made, and a series with no table takes the place as a medal does", async () => {
    expect(await create("First Medal", { kind: "tournament", days: 1 })).toMatchObject({ ok: true });
    expect(await createEvent(`${TAG} Series`, "custom", "series")).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await names()).toEqual(["First Medal"]);
  });

  it("a ten-week league is refused by the Par terms, not by this limit, in the ruling's words", async () => {
    expect(await create("Tuesday League", { kind: "league", days: 10 }), "with nothing running at all").toMatchObject({ ok: false, error: WITHIN_A_WEEK });
    expect(await names()).toEqual([]);
    // CONTROL: where the terms do not hold it is made, and beside a live medal.
    await club(false, true);
    await medal();
    expect(await create("Tuesday League", { kind: "league", days: 10 })).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Spring Medal"]);
    expect(await create("Second Medal", { kind: "tournament", days: 1 }), "CONTROL: the limit is asked of this club").toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
  });

  it("a weekly sign-up as the club's standard makes no medal a long event", async () => {
    await club(true, false, { defaultAttendanceMode: "opt-in" });
    expect(await createEvent(`${TAG} First Medal`, "custom", "single")).toMatchObject({ ok: true });
    const first = (await find("First Medal")).id;
    expect((await settingsOf(first)).attendanceMode, "the club's standard did not reach it, so this tries nothing").toBe("opt-in");
    expect(await counted()).toEqual(["First Medal"]);
    expect(await createEvent(`${TAG} Second Medal`, "custom", "single")).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    // Two rounds a week apart are no season either; more than a week apart are.
    await row("Seven Days", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: ["2031-06-03", "2031-06-10"] });
    await row("Eight Days", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: ["2031-06-03", "2031-06-11"] });
    await row("No Days Yet", { shape: "series", attendanceMode: "opt-out", rounds: TWO });
    expect(await counted()).toEqual(["First Medal", "No Days Yet", "Seven Days"]);
  });

  it("copies a knockout, is refused the copy of a medal, and judges a copied season by the copy's own days", async () => {
    await club(false, true);
    const running = await medal();
    const knockout = await row("Summer Knockout", { shape: "knockout", rounds: ["Bracket Stage"] });
    const season = await row("Tuesday League", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: WEEKS });
    expect(await cloneEvent(knockout, `${TAG} Knockout again`)).toMatchObject({ ok: true });
    expect(await roundsOf((await find("Knockout again")).id)).toEqual(["Bracket Stage"]);
    expect(await cloneEvent(running, `${TAG} Medal again`)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await cloneEvent(season, `${TAG} League again`, { startOn: "2032-06-01", endOn: "" })).toMatchObject({ ok: true });
    expect(await cloneEvent(season, `${TAG} League with no days`)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await names()).toEqual(["Knockout again", "League again", "Spring Medal", "Summer Knockout", "Tuesday League"]);

    // CONTROL: the medal finished, it copies, with its round.
    await finish(running);
    expect(await cloneEvent(running, `${TAG} Medal again`)).toMatchObject({ ok: true });
    expect(await roundsOf((await find("Medal again")).id)).toEqual(["Stroke Play Round"]);
  });
});

describe("a copy keeps to the Par week", () => {
  it("a lapsed club's archived season is not copied over more than seven days, and the same season in one week is", async () => {
    const archive = async (id: string) => void (await prisma.event.update({ where: { id }, data: { status: "completed", completedAt: new Date(), archivedAt: new Date() } }));
    const season = await row("Tuesday League", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: WEEKS });
    const week = await row("Club Week", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: ["2031-06-03", "2031-06-10"] });
    await archive(season);
    await archive(week);
    expect(await cloneEvent(season, `${TAG} League again`, { startOn: "2032-06-01", endOn: "" })).toEqual({ ok: false, error: WITHIN_A_WEEK });
    expect(await names(), "a refused copy left something behind").toEqual(["Club Week", "Tuesday League"]);
    // CONTROLS: seven days apart is a copy, and so is a season with no days yet, which is asked when each is given one.
    expect(await cloneEvent(week, `${TAG} Week again`, { startOn: "2032-06-01", endOn: "" })).toMatchObject({ ok: true });
    await finish((await find("Week again")).id);
    expect(await cloneEvent(season, `${TAG} League with no days`)).toMatchObject({ ok: true });
  });
});

describe("an event that stops being a long one is asked at that change", () => {
  it("a completed season takes no place, so its weekly sign-up goes off beside a live medal", async () => {
    await medal();
    const league = await row("Tuesday League", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: WEEKS });
    on(league);
    expect(await saveTournamentSettings({ attendanceMode: "everyone" }), "CONTROL: running, it is asked").toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    await finish(league);
    expect(await saveTournamentSettings({ attendanceMode: "everyone" })).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Spring Medal"]);
  });

  it("a published knockout that loses its last bracket: refused in the plan's words, and the bracket stays", async () => {
    const running = await medal();
    const knockout = await row("Summer Knockout", { shape: "knockout", rounds: ["Bracket Stage", "Stroke Play Round"] });
    on(knockout);
    const draw = await prisma.stage.findFirstOrThrow({ where: { eventId: knockout, type: "Bracket Stage" }, select: { id: true } });
    expect(await removeStage(draw.id, true)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await roundsOf(knockout), "the bracket was deleted by a press that was refused").toEqual(["Bracket Stage", "Stroke Play Round"]);

    // CONTROL: the medal finished, the same press goes through, and the event it leaves takes the place.
    await finish(running);
    expect(await removeStage(draw.id, true)).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Summer Knockout"]);
  });

  it("rounds taken from a description are asked nothing: a knockout may hold its qualifier first", async () => {
    await medal();
    const knockout = await row("Summer Knockout", { shape: "knockout", draft: true });
    on(knockout);
    expect(await applySetupProposal([{ type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", description: "" }])).toMatchObject({ ok: true });
    expect(await roundsOf(knockout)).toEqual(["Stroke Play Round"]);
    expect(await publishToPlayers(knockout)).toEqual({ ok: false, error: NO_BRACKET });
  });

  it("a weekly sign-up whose rounds are brought inside one week: refused by the move and by the delete, with every day as it was", async () => {
    await club(false, true);
    const running = await medal();
    const league = await row("Tuesday League", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: WEEKS });
    on(league);
    const rounds = await prisma.stage.findMany({ where: { eventId: league }, orderBy: { position: "asc" }, select: { id: true } });
    const days = async () => (await prisma.stage.findMany({ where: { eventId: league }, orderBy: { position: "asc" }, select: { playedOn: true } })).map((s) => s.playedOn);
    expect(await setStagePlayedOn(rounds[1].id, "2031-06-10")).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    // And by the one save of the redesigned Rounds & formats, which puts back the format sent with the day.
    const formatNow = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: rounds[1].id }, select: { format: true } })).format;
    const formatWas = await formatNow();
    expect(formatWas).not.toBe("Stableford");
    expect(await saveRound(rounds[1].id, { format: "Stableford", playedOn: "2031-06-10" })).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await formatNow()).toBe(formatWas);
    expect(await setStagePlayedOn(rounds[1].id, ""), "a day taken away").toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await removeStage(rounds[1].id, true)).toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    expect(await days()).toEqual(WEEKS);
    // A week rained off and played later is no such change.
    expect(await setStagePlayedOn(rounds[1].id, "2031-06-24")).toMatchObject({ ok: true });
    expect(await days()).toEqual([WEEKS[0], "2031-06-24"]);

    // CONTROL: with room on the plan the move goes through and the event takes the place.
    await finish(running);
    expect(await setStagePlayedOn(rounds[1].id, "2031-06-10")).toMatchObject({ ok: true });
    expect(await counted()).toEqual(["Tuesday League"]);
  });

  it("the weekly sign-up off: refused with no other setting written, unless a league table keeps the season", async () => {
    const running = await medal();
    const league = await row("Tuesday League", { shape: "series", attendanceMode: "opt-out", rounds: TWO, days: WEEKS });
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

    const weekly = await row("Tuesday League", { shape: "series", attendanceMode: "opt-in", leaguePoints: "holes-and-match", rounds: ["Round Robin", "Round Robin"], days: WEEKS });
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

describe("two knockouts with no bracket, published together", () => {
  it("one takes the place, the other is refused and stays a draft", async () => {
    for (let i = 0; i < 3; i += 1) {
      await club();
      const two: string[] = [];
      for (const k of ["A", "B"]) two.push(await row(`Knockout ${k}`, { shape: "knockout", draft: true, rounds: ["Stroke Play Round"] }));
      const both = await Promise.all(two.map((id) => publishToPlayersNow(id, new Date("2031-06-01T09:00:00Z"))));
      expect(both.filter((r) => r.ok), `go ${i}`).toHaveLength(1);
      expect(both.find((r) => !r.ok)).toEqual({ ok: false, error: NO_BRACKET });
      expect((await Promise.all(two.map(statusOf))).map((e) => e.status).sort()).toEqual(["draft", "live"]);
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
    expect(await completeAnyway((yes) => setEventStatus(first, "completed", true, yes))).toMatchObject({ ok: true });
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

  it("a casual round given a league table and then without it is asked nothing; CONTROL: a tournament is, by the same two presses", async () => {
    await medal();
    const table = (points: string) => setLeagueSettings({ points, matchBonus: 2, pairs: 0, playoffs: 0 });
    const casual = await row("Friday Fourball", { shape: "match", rounds: ["Round Robin"] });
    const league = await row("Interclub League", { shape: "series", rounds: ["Round Robin"] });
    for (const id of [casual, league]) {
      on(id);
      expect(await table("holes-and-match")).toEqual({ ok: true });
      expect((await settingsOf(id)).leaguePoints).toBe("holes-and-match");
    }
    expect(await table(""), "CONTROL: the tournament would count from here, and the medal has the one place").toMatchObject({ ok: false, error: expect.stringMatching(ONE_AT_A_TIME) });
    on(casual);
    expect(await table("")).toEqual({ ok: true });
    expect((await settingsOf(casual)).leaguePoints).toBe("");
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
