import "dotenv/config";
import { describe, it, expect, afterAll, afterEach, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { clubToday } from "@/lib/domain/club-clock";
import { addDays, shortDate } from "@/lib/domain/round-dates";
import { pressOf } from "@/lib/domain/next-press";
import * as ruleDates from "@/lib/domain/rule-dates";

/**
 * THE DAY A LEAGUE MOVES ON BY THE NEW RULE (`ROUND_ROBIN_MOVES_ON_FROM`, the rule's own line, never a second copy of its date),
 * asked when a case runs and never when this file loads: so the file loads, and every case runs and is judged on its own
 * expectation, on a build without the rule as well (the red proof). There no completion is read by any day, and the moment
 * the case runs stands in for it.
 */
const movesOnFrom = (): Date => {
  const day = (ruleDates as Record<string, unknown>).ROUND_ROBIN_MOVES_ON_FROM;
  return day instanceof Date ? day : new Date();
};

/**
 * A LEAGUE IS ON ONE ROUND, AND EVERY SCREEN NAMES IT (the Golf Product Lead's ruling of 18 Dec 2026, its cases 1 to 23, and the
 * second ruling of that day, on a round with every match over and on an overdue one: its cases, "held 1" to "held 18" here).
 *
 * "The league is on its earliest unfinished round, until the next round's own day comes or more than half of the next round
 * is out. Board, table, Score entry and What's next always name that same round."
 *
 * `on(n)` asks all four, from one load of real rows: the board (`boardStage`), the table and Score entry (`activeStage` and the
 * matches handed to them, `domainMatches`) and What's next (`eventNextForMany`, told the club's own day). `names(n, press)` asks
 * them and then the five that tell a secretary what to do (the step bar's Now, its count, What's next, the status card and its
 * button), which must be one job on that round. The counts of "more
 * than half" are worked without rows in `current-round.test.ts`; the two presses on Score entry in
 * `e2e/closing-a-match-round-with-one-out.spec.ts`.
 *
 * Every day here is told from the club's own zone, as the loader reads it, so no case depends on the machine's.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-league-is-on-one-round.audit.test.ts
 */

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const prisma = new PrismaClient();
const TAG = "zz-league-on-one-round";
const SECRETARY = `${TAG}-secretary@example.invalid`;

const { loadEventState } = await import("@/lib/services/tournament");
const { eventNextForMany } = await import("@/lib/services/event-next");
const { tournamentStatusNow } = await import("@/lib/services/tournament-status");
const { matchTableAfter } = await import("@/lib/services/week-view");
const { ROUND_CLOSED_REFUSAL } = await import("@/lib/services/scorecard-write");
const { setRoundClosed, saveMatchHoles, keepMyMatchHoles } = await import("@/app/actions/tournament");

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
afterEach(async () => {
  vi.useRealTimers();
  session = null;
  await cleanup();
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

type Hole = "A" | "B" | "H" | null;
/** A match played to its last hole, every one of them to the first side. */
const WON: Hole[] = new Array<Hole>(18).fill("A");
const UNTOUCHED: Hole[] = new Array<Hole>(18).fill(null);
/** One hole played, seventeen to come. */
const BEGUN: Hole[] = ["A", ...new Array<Hole>(17).fill(null)];

/** Six matches a week among twelve: everybody once, and the second week against somebody new. */
const WEEK_1: [number, number][] = [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9], [10, 11]];
const WEEK_2: [number, number][] = [[0, 2], [1, 3], [4, 6], [5, 7], [8, 10], [9, 11]];
const WEEK_3: [number, number][] = [[0, 3], [1, 2], [4, 7], [5, 6], [8, 11], [9, 10]];

interface Week {
  playedOn?: string;
  /** Each match's card in the order drawn; [] leaves the week undrawn. */
  cards: Hole[][];
  pairs?: [number, number][];
  over?: Partial<Prisma.StageUncheckedCreateInput>;
}

let made = 0;

/** A club in this zone, and its live league with these weeks. */
async function league(weeks: Week[], opts: { zone?: string; event?: Partial<Prisma.EventUncheckedCreateInput>; players?: number } = {}) {
  made += 1;
  const zone = opts.zone ?? "UTC";
  const org = await prisma.organization.create({ data: { name: `${TAG} club ${made}`, kind: "club", timeZone: zone } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} league ${made}`, status: "live", launchedAt: new Date(), shape: "single", format: "match",
      scoreEntryBy: "players", dates: "", course: "Invented Links", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${made}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...opts.event,
    },
  });
  const flight = await prisma.group.create({ data: { eventId: event.id, name: "Flight A", position: 0 } });
  const players: string[] = [];
  for (let i = 0; i < (opts.players ?? 12); i += 1) {
    players.push(
      (await prisma.player.create({
        data: { eventId: event.id, groupId: flight.id, name: `${TAG} P${i}`, email: `${TAG}-${made}-p${i}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 10 },
      })).id,
    );
  }
  await prisma.account.create({ data: { eventId: event.id, email: SECRETARY, name: `${TAG} secretary`, role: "admin" } });

  const rounds: string[] = [];
  const matches: string[][] = [];
  for (const [position, w] of weeks.entries()) {
    const stage = await prisma.stage.create({
      data: {
        eventId: event.id, position, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross",
        playedOn: w.playedOn ?? "", carryForwardEnabled: false, ...w.over,
      },
    });
    rounds.push(stage.id);
    const pairs = w.pairs ?? [WEEK_1, WEEK_2, WEEK_3][position];
    const own: string[] = [];
    for (const [i, card] of w.cards.entries()) {
      const [a, b] = pairs[i];
      own.push(
        (await prisma.match.create({
          data: { eventId: event.id, stageId: stage.id, groupId: flight.id, round: 1, playerAId: players[a], playerBId: players[b], holes: JSON.stringify(card) },
        })).id,
      );
    }
    matches.push(own);
  }

  const state = async () => (await loadEventState(event.id))!;
  /** What's next for this event, told the club's own day. */
  const next = async () => (await eventNextForMany([event.id], clubToday(zone))).get(event.id)!;
  const numberOf = (id: string | null | undefined) => (id ? rounds.indexOf(id) + 1 : 0);
  /** Board, table and Score entry: the round each is on, and the matches they are handed are that round's. */
  const shows = async (n: number, when: string) => {
    const s = await state();
    expect({ board: numberOf(s.boardStage?.id), entry: numberOf(s.activeStage?.id) }, when).toEqual({ board: n, entry: n });
    expect([...new Set(s.domainMatches.map((m) => matches.findIndex((own) => own.includes(m.id)) + 1))], `${when}: whose matches`).toEqual(matches[n - 1].length > 0 ? [n] : []);
    return s;
  };
  /** All four name one round. */
  const on = async (n: number, when: string) => {
    const s = await shows(n, when);
    const home = await next();
    expect(numberOf(home.job.roundId), `${when}: What's next says "${home.job.text}"`).toBe(n);
    return { state: s, home };
  };
  /** Case 22: the step bar's Now and its count, What's next, the status card and its button are one job, on one round. */
  const names = async (n: number, press: { label: string; href: string }, when: string) => {
    const seen = await on(n, when);
    const { home } = seen;
    const closed = await prisma.stage.count({ where: { eventId: event.id, closedAt: { not: null } } });
    expect(home.stops.filter((s) => s.state === "now").map((s) => numberOf(s.roundId)), `${when}: the one Now`).toEqual([n]);
    expect(numberOf(home.stops[home.now!].roundId), `${when}: the step bar's Now`).toBe(n);
    expect(home.count, `${when}: the step bar's count is the rounds closed`).toEqual({ group: "play", done: closed, required: rounds.length, optional: 0 });
    expect([home.job.action, home.job.door], `${when}: What's next`).toEqual([press.label, { kind: "go", href: press.href }]);
    const card = (await tournamentStatusNow(event.id))!.status;
    expect(pressOf(home.job, card.nextAction), `${when}: the status card`).toEqual({ kind: "link", ...press, text: home.job.text });
    return seen;
  };
  const scores = (n: number) => ({ label: `Open Round ${n} scores`, href: `/entry?round=${rounds[n - 1]}` });
  const close = (n: number) => ({ label: `Close Round ${n}`, href: `/stages?round=${rounds[n - 1]}&open=close` });
  const setDay = (n: number) => ({ label: `Set Round ${n}’s day`, href: `/stages?round=${rounds[n - 1]}` });
  const set = (id: string, data: Prisma.MatchUncheckedUpdateInput) => prisma.match.update({ where: { id }, data });
  const closedAt = async (n: number) => (await prisma.stage.findUniqueOrThrow({ where: { id: rounds[n - 1] }, select: { closedAt: true } })).closedAt;
  const asSecretary = () => {
    session = { eventId: event.id, email: SECRETARY, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: "", accountId: "" };
  };
  return { eventId: event.id, players, rounds, matches, state, next, shows, on, names, scores, close, setDay, set, closedAt, asSecretary };
}

/** Scoring the round being played, whichever it is. */
const SCORE_IT = { label: "Open score entry", href: "/entry" };

/** Six matches with this many over, and the rest at one hole. */
const six = (over: number): Hole[][] => WEEK_1.map((_, i) => (i < over ? WON : BEGUN));
const nothing = (): Hole[][] => WEEK_1.map(() => UNTOUCHED);

const pointsOf = (s: NonNullable<Awaited<ReturnType<typeof loadEventState>>>, playerId: string) =>
  s.overall.find((r) => r.player.id === playerId)?.stats.totalPoints ?? 0;

describe("(a) a week's own day opens it, with a match of the week before still out", () => {
  const today = () => clubToday("UTC");

  it("the day before Week 2: every screen is on Week 1 (case 1)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -6), cards: six(5) },
      { playedOn: addDays(today(), 1), cards: nothing() },
    ]);
    const { home } = await d.names(1, d.scores(1), "the day before");
    expect(home.held, "and the sentence names the day Week 2 opens").toEqual({
      roundId: d.rounds[0],
      next: "Round 2",
      text: `Round 1: 5 of 6 matches finished. Round 2 opens on ${shortDate(addDays(today(), 1), "en-US")}, or sooner if you close Round 1.`,
    });
  }, 60_000);

  it("on Week 2's day, nothing scored: every screen is on Week 2 (case 1)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -7), cards: six(5) },
      { playedOn: today(), cards: nothing() },
    ]);
    const { home } = await d.names(2, SCORE_IT, "league night");
    expect(home.held, "nothing holds the league any more").toBeNull();
    expect(await d.closedAt(1), "Week 1 is not closed by it").toBeNull();
  }, 60_000);

  it("the day after, still nothing scored: it does not go back (case 1)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -8), cards: six(5) },
      { playedOn: addDays(today(), -1), cards: nothing() },
    ]);
    await d.on(2, "the day after league night");
  }, 60_000);

  it("Week 2 not drawn: its day opens nothing (case 2)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -7), cards: six(5) },
      { playedOn: today(), cards: [] },
    ]);
    await d.on(1, "an undrawn Week 2");
  }, 60_000);

  it("Week 3 not drawn: its day does not give Week 1 back what Week 2's day took", async () => {
    const d = await league([
      { playedOn: addDays(today(), -14), cards: six(5) },
      { playedOn: addDays(today(), -7), cards: nothing() },
      { playedOn: today(), cards: [] },
    ]);
    await d.shows(2, "an undrawn Week 3");
  }, 60_000);

  it("the day is the club's: the same two weeks at two clubs, either side of midnight (case 3)", async () => {
    // Twenty-five hours apart, so it is never the same day at both.
    const [ahead, behind] = ["Pacific/Kiritimati", "Pacific/Pago_Pago"];
    const night = clubToday(ahead);
    const weeks = (): Week[] => [
      { playedOn: addDays(night, -7), cards: six(5) },
      { playedOn: night, cards: nothing() },
    ];
    await (await league(weeks(), { zone: ahead })).on(2, "where the day has come");
    await (await league(weeks(), { zone: behind })).on(1, "where it is still the day before");
  }, 60_000);

  // Round 2 is Thursday 7 January 2027. Auckland is thirteen hours ahead of UTC that week, Los Angeles eight behind.
  it.each([
    ["Pacific/Auckland", "2027-01-06T11:00:00Z"],
    ["America/Los_Angeles", "2027-01-07T08:00:00Z"],
  ])("%s: a minute before the club's midnight it is Round 1, a minute after it Round 2 (case 3, held 16)", async (zone, midnight) => {
    const minute = 60_000;
    const at = (ms: number) => vi.setSystemTime(new Date(Date.parse(midnight) + ms));
    vi.useFakeTimers({ toFake: ["Date"] }); // Date only: the database's timers run.
    at(-minute);
    const weeks = (over: number): Week[] => [
      { playedOn: "2026-12-31", cards: six(over) },
      { playedOn: "2027-01-07", cards: nothing() },
    ];
    const [oneOut, allIn] = [await league(weeks(5), { zone }), await league(weeks(6), { zone })];
    const before = [await oneOut.names(1, oneOut.scores(1), "one out, a minute before"), await allIn.names(1, allIn.close(1), "all in, a minute before")];
    expect(before.map((b) => b.home.held?.text)).toEqual([
      `Round 1: 5 of 6 matches finished. Round 2 opens on ${shortDate("2027-01-07", "en-US")}, or sooner if you close Round 1.`,
      `Round 1: all 6 matches finished. Round 2 opens on ${shortDate("2027-01-07", "en-US")}, or sooner if you close Round 1.`,
    ]);
    at(minute);
    await oneOut.names(2, SCORE_IT, "one out, a minute after");
    await allIn.names(2, SCORE_IT, "all in, a minute after");
  }, 120_000);

  it("Week 1's late result, entered on Week 2's day, counts in Week 1 and is carried (case 4)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -7), cards: six(5) },
      { playedOn: today(), cards: nothing(), over: { carryForwardEnabled: true, carryForwardPct: 100 } },
    ]);
    const [late, early] = [d.players[10], d.players[0]];
    const before = (await d.on(2, "before it")).state;
    expect(pointsOf(before, early), "CONTROL: a Week 1 winner's points are carried").toBeGreaterThan(0);
    expect(pointsOf(before, late)).toBe(0);
    await d.set(d.matches[0][5], { holes: JSON.stringify(WON) });
    const after = (await d.on(2, "after it")).state;
    expect(pointsOf(after, late), "carried as every Week 1 winner's are").toBe(pointsOf(after, early));
    const week1 = matchTableAfter(after, d.rounds[0]);
    expect(week1.find((r) => r.playerId === late)?.value, "and in Week 1's own table").toBe(week1.find((r) => r.playerId === early)?.value);
  }, 60_000);

  it("three weeks, a match out in each of the first two: Week 3's day is Week 3 (case 5)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -14), cards: six(5) },
      { playedOn: addDays(today(), -7), cards: six(5) },
      { playedOn: today(), cards: nothing() },
    ]);
    await d.on(3, "the third league night");
  }, 60_000);

  it("two rounds on ONE day, half of Round 1 over: the day decides nothing, so Round 1 (case 6)", async () => {
    const d = await league([
      { playedOn: today(), cards: six(3) },
      { playedOn: today(), cards: nothing() },
    ]);
    await d.on(1, "the middle of the day");
  }, 60_000);
});

describe("(b) and (c) with no dates: the last match or a close opens the next round", () => {
  it("5 of 6 over: Round 1, and the sentence and its button say how it ends (case 8)", async () => {
    const d = await league([{ cards: six(5) }, { cards: nothing() }]);
    const { home } = await d.names(1, d.scores(1), "one out");
    const said = "Round 1: 5 of 6 matches finished. Round 2 opens when the last one is in, or when you close Round 1.";
    expect(home.held).toEqual({ roundId: d.rounds[0], next: "Round 2", text: said });
    expect(home.job).toMatchObject({ text: said, action: "Open Round 1 scores", door: { kind: "go", href: `/entry?round=${d.rounds[0]}` } });
  }, 60_000);

  it("4 of 6 over: the same, in the plural (case 8)", async () => {
    const d = await league([{ cards: six(4) }, { cards: nothing() }]);
    const { home } = await d.on(1, "two out");
    expect(home.job.text).toBe("Round 1: 4 of 6 matches finished. Round 2 opens when the last 2 are in, or when you close Round 1.");
  }, 60_000);

  it("the sixth finishes: Round 2 (case 9)", async () => {
    const d = await league([{ cards: six(6) }, { cards: nothing() }]);
    const { home } = await d.names(2, d.setDay(2), "every match in");
    expect(home.held, "nothing holds a league with no day to wait for").toBeNull();
  }, 60_000);

  it("the sixth is conceded, or neither player came: Round 2. 'Play it later' still holds Round 1 (case 9)", async () => {
    const d = await league([{ cards: [...six(5).slice(0, 5), UNTOUCHED] }, { cards: nothing() }]);
    const sixth = d.matches[0][5];
    await d.on(1, "nobody has touched it");
    await d.set(sixth, { forfeitedBy: d.players[11] });
    await d.on(2, "conceded");
    await d.set(sixth, { forfeitedBy: "", absentSide: "both" });
    await d.on(2, "neither came");
    await d.set(sixth, { absentSide: d.players[11] });
    await d.on(1, "one did not come, and they play it later");
  }, 60_000);

  it("an odd field of seven: the bye is no match, so three over is the round (case 10)", async () => {
    const d = await league(
      [
        { cards: [WON, WON, WON], pairs: [[0, 1], [2, 3], [4, 5]] },
        { cards: [UNTOUCHED, UNTOUCHED, UNTOUCHED], pairs: [[0, 2], [1, 6], [3, 4]] },
      ],
      { players: 7 },
    );
    await d.on(2, "three of three");
  }, 60_000);

  it("a withdrawn player's match holds the round until the committee gives it (case 11)", async () => {
    // Nobody in Round 2's draw is the player who went, so that round stands as it was drawn.
    const d = await league([{ cards: [...six(5).slice(0, 5), UNTOUCHED] }, { cards: nothing().slice(0, 4) }]);
    await prisma.player.update({ where: { id: d.players[11] }, data: { status: "withdrawn" } });
    await d.on(1, "withdrawn, the match not given");
    await d.set(d.matches[0][5], { forfeitedBy: d.players[11] });
    await d.on(2, "given to the opponent");
  }, 60_000);

  it.each(["Match Play", "Nassau"])("%s: closing over one unfinished match asks first, and opens Round 2; unticking goes back (case 12)", async (format) => {
    const d = await league([{ cards: six(5), over: { format } }, { cards: nothing(), over: { format } }]);
    d.asSecretary();
    await d.names(1, d.scores(1), "before the close");
    expect(await setRoundClosed(d.rounds[0], true)).toEqual({
      ok: false,
      needsUnsignedConfirm: true,
      error: "1 of 6 matches in Round 1 is not finished. It keeps the holes it has, and the committee decides it. Close Round 1 anyway?",
    });
    expect(await d.closedAt(1), "asked, and nothing written").toBeNull();
    await d.names(1, d.scores(1), "the question answered No");
    expect(await setRoundClosed(d.rounds[0], true, true)).toMatchObject({ ok: true });
    await d.names(2, d.setDay(2), "closed");
    const left = await prisma.match.findUniqueOrThrow({ where: { id: d.matches[0][5] } });
    expect([JSON.parse(left.holes), left.forfeitedBy], "the match keeps the holes it has, and nobody is given it").toEqual([BEGUN, ""]);
    expect(await setRoundClosed(d.rounds[0], false)).toMatchObject({ ok: true });
    await d.names(1, d.scores(1), "opened again");
  }, 60_000);

  it("a round robin that fills a knockout: asked with one match out, no draw is written; closed, the draw is the five who won", async () => {
    // Five matches won, so the first of each pair has a win, and the sixth never begun: nobody is level with them for the fifth place.
    const d = await league([{ cards: [...six(5).slice(0, 5), UNTOUCHED] }, { cards: [], over: { type: "Bracket Stage" } }], {
      event: { qualifyMode: "overall", qualifyOverall: 5, bracketMode: "single" },
    });
    d.asSecretary();
    const draw = async () => (await prisma.event.findUniqueOrThrow({ where: { id: d.eventId }, select: { bracketDraw: true } })).bracketDraw;
    expect(await setRoundClosed(d.rounds[0], true)).toMatchObject({ ok: false, needsUnsignedConfirm: true });
    expect([await d.closedAt(1), await draw()], "asked, and neither the mark nor the draw is written").toEqual([null, ""]);
    expect(await setRoundClosed(d.rounds[0], true, true)).toEqual({ ok: true });
    expect(await d.closedAt(1)).not.toBeNull();
    expect((JSON.parse(await draw()) as string[]).sort()).toEqual([0, 2, 4, 6, 8].map((i) => d.players[i]).sort());
  }, 60_000);

  it("two unfinished: the question says so in the plural", async () => {
    const d = await league([{ cards: six(4) }, { cards: nothing() }]);
    d.asSecretary();
    expect((await setRoundClosed(d.rounds[0], true)).error).toBe(
      "2 of 6 matches in Round 1 are not finished. They keep the holes they have, and the committee decides them. Close Round 1 anyway?",
    );
  }, 60_000);

  it("a match off the 10th is read in the order it was played (case 14)", async () => {
    // Nine up after the 10th to the 18th, ten up with eight to play after the 1st: over, with the 2nd to the 9th never played.
    const offTheTenth: Hole[] = Array.from({ length: 18 }, (_, i) => (i === 0 || i >= 9 ? "A" : null));
    const d = await league([{ cards: [...six(5).slice(0, 5), offTheTenth] }, { cards: nothing() }]);
    await prisma.stage.update({
      where: { id: d.rounds[0] },
      data: {
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: WEEK_1.map(([a, b], i) => ({ name: `Group ${i + 1}`, startHole: i === 5 ? 10 : 1, time: "09:00", playerIds: [d.players[a], d.players[b]] })),
        }),
      },
    });
    await d.on(2, "ten up with eight to play");
  }, 60_000);

  it("a nine-hole round: five up with four to play is over (case 14)", async () => {
    const five: Hole[] = ["A", "A", "A", "A", "A", null, null, null, null];
    const fresh: Hole[] = new Array<Hole>(9).fill(null);
    const d = await league([{ cards: WEEK_1.map(() => five), over: { holes: 9 } }, { cards: WEEK_2.map(() => fresh), over: { holes: 9 } }]);
    await d.on(2, "every match decided");
  }, 60_000);

  it("one drawn round only: no sentence about what opens next (case 15)", async () => {
    const d = await league([{ cards: six(5) }]);
    const { home } = await d.on(1, "one round");
    expect(home.held).toBeNull();
    expect(home.job.text).not.toContain("opens");
  }, 60_000);

  it("two of Round 2 play early: nobody moves, and their result shows where Round 2 is chosen (case 20)", async () => {
    const early = nothing();
    early[1] = WON; // players 1 and 3, who both lost in Round 1
    const d = await league([{ cards: six(4) }, { cards: early }]);
    const { state } = await d.on(1, "one early result");
    const round2 = matchTableAfter(state, d.rounds[1]);
    expect(round2.find((r) => r.playerId === d.players[1])?.value ?? 0).toBeGreaterThan(0);
    expect(round2.find((r) => r.playerId === d.players[3])?.value ?? 0).toBe(0);
  }, 60_000);

  it("a round robin and then a medal with a card in: the board goes to the medal (case 21)", async () => {
    const d = await league([{ cards: six(6) }, { cards: [], over: { type: "Stroke Play Round", format: "Stroke Play" } }]);
    for (const playerId of d.players) {
      await prisma.scorecard.create({ data: { eventId: d.eventId, stageId: d.rounds[1], playerId, strokes: JSON.stringify(new Array(18).fill(4)), status: "approved" } });
    }
    expect((await d.state()).boardStage?.id).toBe(d.rounds[1]);
  }, 60_000);
});

/** The second ruling of 18 Dec 2026, its own cases by number ("held 1" to "held 18"). Held 14, the medal, is `event-next.test.ts`. */
describe("a round with every match over waits for the next round's own day, and an overdue one says what is out", () => {
  const today = () => clubToday("UTC");
  const opensOn = (inDays: number, state: string) =>
    `Round 1: ${state}. Round 2 opens on ${shortDate(addDays(today(), inDays), "en-US")}, or sooner if you close Round 1.`;
  const ALL = "all 6 matches finished";

  it("every match over, Round 2 a week away: Round 1 until it is closed, and back when it is opened again (held 1, 3, 4)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -1), cards: six(6) },
      { playedOn: addDays(today(), 6), cards: nothing() },
    ]);
    const { home } = await d.names(1, d.close(1), "every match over");
    expect(home.job.text).toBe(opensOn(6, ALL));
    expect(home.held).toEqual({ roundId: d.rounds[0], next: "Round 2", text: opensOn(6, ALL) });
    d.asSecretary();
    expect(await setRoundClosed(d.rounds[0], true), "nothing to ask: every match is over").toMatchObject({ ok: true });
    expect((await d.on(2, "closed")).home.held).toBeNull();
    expect(await setRoundClosed(d.rounds[0], false)).toMatchObject({ ok: true });
    await d.names(1, d.close(1), "opened again");
  }, 60_000);

  it("the same on the night itself (held 2)", async () => {
    const d = await league([
      { playedOn: today(), cards: six(6) },
      { playedOn: addDays(today(), 7), cards: nothing() },
    ]);
    const { home } = await d.names(1, d.close(1), "league night, the last match just in");
    expect(home.job.text).toBe(opensOn(7, ALL));
  }, 60_000);

  it("on Round 2's day it is Round 2, with Round 1 never closed (held 5)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -7), cards: six(6) },
      { playedOn: today(), cards: nothing() },
    ]);
    const { home } = await d.names(2, SCORE_IT, "Round 2's day");
    expect(home.held).toBeNull();
    expect(await d.closedAt(1)).toBeNull();
  }, 60_000);

  it("more than half of Round 2 begun before its day is Round 2; exactly half is Round 1 (held 6)", async () => {
    const begun = (n: number) => WEEK_2.map((_, i) => (i < n ? BEGUN : UNTOUCHED));
    const weeks = (n: number): Week[] => [
      { playedOn: addDays(today(), -1), cards: six(6) },
      { playedOn: addDays(today(), 6), cards: begun(n) },
    ];
    const half = await league(weeks(3));
    await half.names(1, half.close(1), "three of six");
    await (await league(weeks(4))).on(2, "four of six");
  }, 60_000);

  it("Round 2 with no day: it opens as soon as Round 1 is over (held 7)", async () => {
    const d = await league([{ playedOn: addDays(today(), -1), cards: six(6) }, { cards: nothing() }]);
    const { home } = await d.names(2, d.setDay(2), "no day to wait for");
    expect(home.held).toBeNull();
  }, 60_000);

  it("a round of one match says the match is finished (held 8)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -1), cards: [WON] },
      { playedOn: addDays(today(), 6), cards: [UNTOUCHED] },
    ]);
    expect((await d.names(1, d.close(1), "one match")).home.job.text).toBe(opensOn(6, "the match is finished"));
  }, 60_000);

  it("the last round, every match over: Close Round 3, and nothing said of a next one (held 9)", async () => {
    const done = { closedAt: new Date("2026-12-01T12:00:00Z") };
    const d = await league([
      { playedOn: addDays(today(), -15), cards: six(6), over: done },
      { playedOn: addDays(today(), -8), cards: six(6), over: done },
      { playedOn: addDays(today(), -1), cards: six(6) },
    ]);
    const { home } = await d.names(3, d.close(3), "the last round");
    expect(home.held).toBeNull();
    expect(home.job.text).not.toContain("opens");
    expect(home.job.text).toBe("Round 3 · every match is finished");
  }, 60_000);

  it.each([
    ["dated: its day opens it (held 10)", 1],
    ["with no day: the last match opens it (held 11)", null],
  ])("Round 1's day gone by with one match out, and Round 2 %s", async (_what, inDays) => {
    const d = await league([
      { playedOn: addDays(today(), -6), cards: six(5) },
      { playedOn: inDays === null ? "" : addDays(today(), inDays), cards: nothing() },
    ]);
    const { home } = await d.names(1, d.scores(1), "overdue, one out");
    expect(home.job.text).toBe(
      inDays === null
        ? "Round 1: 5 of 6 matches finished. Round 2 opens when the last one is in, or when you close Round 1."
        : opensOn(inDays, "5 of 6 matches finished"),
    );
  }, 60_000);

  it("Round 1's day gone by with one match out, and no later round: Close Round 1 (held 12)", async () => {
    const d = await league([{ playedOn: addDays(today(), -6), cards: six(5) }]);
    const { home } = await d.names(1, d.close(1), "the only round");
    expect(home.held).toBeNull();
  }, 60_000);

  it("Round 1's day gone by with no match over: Close Round 1, and the close says how many are out (held 13)", async () => {
    const d = await league([
      { playedOn: addDays(today(), -6), cards: six(0) },
      { playedOn: addDays(today(), 1), cards: nothing() },
    ]);
    const { home } = await d.names(1, d.close(1), "none over");
    expect(home.held).toBeNull();
    d.asSecretary();
    expect(await setRoundClosed(d.rounds[0], true)).toEqual({
      ok: false,
      needsUnsignedConfirm: true,
      error: "6 of 6 matches in Round 1 are not finished. They keep the holes they have, and the committee decides them. Close Round 1 anyway?",
    });
    expect(await d.closedAt(1)).toBeNull();
  }, 60_000);

  it("two rounds on one day, Round 1 over: Round 2, as that day always went (held 15)", async () => {
    const d = await league([
      { playedOn: today(), cards: six(6) },
      { playedOn: today(), cards: nothing() },
    ]);
    await d.on(2, "the afternoon");
  }, 60_000);

  it("completed before Round 2's day: it finished on Round 1 (held 17)", async () => {
    const closed = { closedAt: new Date("2026-12-01T12:00:00Z") };
    const d = await league(
      [
        { playedOn: addDays(today(), -1), cards: six(6), over: closed },
        { playedOn: addDays(today(), 6), cards: nothing(), over: closed },
      ],
      { event: { status: "completed", completedAt: movesOnFrom() } },
    );
    await d.shows(1, "stopped after Round 1");
  }, 60_000);

  it("Round 2 undated while Round 1 is being played: nobody is asked for its day until Round 1 is over (held 18)", async () => {
    const d = await league([{ cards: six(0) }, { cards: nothing() }]);
    const { home } = await d.on(1, "Round 1 under way");
    expect(home.job.key).not.toBe("schedule");
    const card = (await tournamentStatusNow(d.eventId))!.status;
    expect(pressOf(home.job, card.nextAction).kind, "the status card has no button for another round").toBe("none");
    for (const id of d.matches[0]) await d.set(id, { holes: JSON.stringify(WON) });
    await d.names(2, d.setDay(2), "Round 1 over");
  }, 60_000);
});

describe("(d) a finished tournament keeps the round it was read out on", () => {
  const before = () => new Date(movesOnFrom().getTime() - 24 * 60 * 60 * 1000);
  const after = () => new Date(movesOnFrom().getTime() + 60 * 60 * 1000);
  const finishedOn = (completedAt: Date) => ({ status: "completed", completedAt });
  const closed = { closedAt: new Date("2026-12-01T12:00:00Z") };
  const oneNeverTouched = (): Hole[][] => [...six(5).slice(0, 5), UNTOUCHED];

  it("completed before the day, one Round 1 match never touched: board Round 2, table and entry Round 1, as published (case 16)", async () => {
    const d = await league([{ cards: oneNeverTouched(), over: closed }, { cards: six(6), over: closed }], { event: finishedOn(before()) });
    const s = await d.state();
    expect([s.boardStage?.id, s.activeStage?.id]).toEqual([d.rounds[1], d.rounds[0]]);
    expect(s.domainMatches.every((m) => d.matches[0].includes(m.id)), "Round 1's table").toBe(true);
  }, 60_000);

  it("completed before the day, that match at one hole: Round 2 everywhere, as published (case 16)", async () => {
    const d = await league([{ cards: six(5), over: closed }, { cards: six(6), over: closed }], { event: finishedOn(before()) });
    await d.shows(2, "as it was read out");
  }, 60_000);

  it("the same rows completed on the day: Round 2 everywhere (case 17)", async () => {
    const d = await league([{ cards: oneNeverTouched(), over: closed }, { cards: six(6), over: closed }], { event: finishedOn(movesOnFrom()) });
    await d.shows(2, "completed at the first moment of the day");
  }, 60_000);

  it("three rounds drawn, stopped after Round 2: it finished on Round 2 (case 18)", async () => {
    const d = await league([{ cards: six(6), over: closed }, { cards: six(6), over: closed }, { cards: nothing(), over: closed }], { event: finishedOn(after()) });
    await d.shows(2, "Round 3 was never played");
  }, 60_000);

  it("reopened, it is judged by the new rule at once, its rounds still closed (case 19)", async () => {
    const d = await league([{ cards: oneNeverTouched(), over: closed }, { cards: six(6), over: closed }], { event: finishedOn(before()) });
    await prisma.event.update({ where: { id: d.eventId }, data: { status: "live", completedAt: null } });
    await d.shows(2, "reopened");
  }, 60_000);
});

describe("a round closed with a match out (case 23)", () => {
  it("the committee's late result is saved and the round stays closed; a player is refused", async () => {
    const d = await league([{ cards: six(5), over: { closedAt: new Date("2026-12-01T12:00:00Z") } }, { cards: nothing() }]);
    const late = d.matches[0][5];
    const closedOn = await d.closedAt(1);

    const email = `${TAG}-${made}-p10@example.invalid`;
    await prisma.account.create({ data: { eventId: d.eventId, email, name: `${TAG} P10`, role: "player" } });
    session = { eventId: d.eventId, email, viewRole: "player", name: `${TAG} P10`, role: "player", userId: "", accountId: "" };
    expect(await keepMyMatchHoles(late, WON)).toMatchObject({ ok: false, error: ROUND_CLOSED_REFUSAL });
    expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: late } })).holes), "and nothing was written").toEqual(BEGUN);

    d.asSecretary();
    expect(await saveMatchHoles(late, WON, [BEGUN])).toMatchObject({ ok: true });
    expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: late } })).holes)).toEqual(WON);
    expect(await d.closedAt(1), "saving a score never opens a round").toEqual(closedOn);
    await d.on(2, "after the late result");
  }, 60_000);
});
