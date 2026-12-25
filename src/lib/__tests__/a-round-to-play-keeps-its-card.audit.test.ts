import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { everyRowOf, tablesWritten } from "./every-row-of-a-club";

/**
 * A COURSE KEEPS ITS CARD WHILE A PUBLISHED ROUND IS STILL TO BE PLAYED ON IT, on real rows (golf ruling, 24 Dec 2026, batch b, 1).
 *
 * Every stroke index box of a course was emptied and Saved, and a published round still to be played there was then scored on the
 * tournament's other course: a 90 at a par 73 read +20 off the par 70 where it is +17. The whole press is refused, as Publish, a move of
 * the round and Re-score refuse it already, and nothing of it is kept.
 *
 * BY HAND: 4 4 3 4 4 4 3 4 5 is 35, and home 4 4 3 4 4 4 3 4 5 is 35: par 70. 4 5 3 4 4 5 3 4 4 is 36, and home 4 5 3 4 4 5 3 4 5 is 37:
 * par 73. Eighteen fives are 90: 17 over the 73, and 20 over the 70. Both players are off scratch.
 *
 * At Take the directory's card she typed nothing and there are no boxes, so the same refusal says "Not taken" and to leave the card as it
 * is (sheet t of the same day, 2b). A gross round on a card of pars and eighteen noughts is asked for its pars alone: there was no index.
 *
 * The sentences are typed out as they were ruled, and never read from the code that says them. The rows are this file's own, under
 * `zz-keepscard`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-to-play-keeps-its-card.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** The card the stand-in directory hands back, set by the row that takes it. */
const { directory, DIRECTORY_ID } = vi.hoisted(() => ({
  DIRECTORY_ID: "zz-keepscard-directory",
  directory: { card: null as null | { pars: number[]; index: number[] } },
}));
vi.mock("@/lib/services/course-directory", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/course-directory")>();
  return {
    ...real,
    fetchLiveDirectoryCourse: async (id: string) =>
      id === DIRECTORY_ID && directory.card
        ? {
            id, name: "zz directory course", city: "", state: "", country: "", website: "", address: "",
            card: { usable: true as const, pars: directory.card.pars, strokeIndex: directory.card.index, yards: directory.card.pars.map(() => 380) },
            tees: [],
          }
        : null,
  };
});

/**
 * Another desk's write, landing once, as the save asks for its first tournament's lock: whatever it read before that is out of date, and
 * nothing is locked yet, so the write waits for nobody.
 */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely, takesTheEventLock } = await import("./lands-in-between");
  const client = new Client();
  type Raw = (...args: unknown[]) => Promise<unknown>;
  const inside = (tx: object) =>
    new Proxy(tx, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (key === "$queryRaw") {
          return async (...args: unknown[]) => {
            const run = lands.run;
            if (run && takesTheEventLock("$queryRaw", args)) {
              lands.run = null;
              await landsFreely(run);
              lands.ran += 1;
            }
            return (value as Raw).call(target, ...args);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const open = client.$transaction.bind(client) as unknown as (work: unknown, how?: unknown) => Promise<unknown>;
  const opened = (work: unknown, how?: unknown) =>
    open(typeof work === "function" ? (tx: object) => (work as (t: object) => Promise<unknown>)(inside(tx)) : work, how);
  return {
    prisma: new Proxy(client, {
      get(target, key) {
        if (key === "$transaction") return opened;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  };
});

const { applySourceCard, saveClubCourse } = await import("@/app/actions/courses");
const { loadEventState } = await import("../services/tournament");
const { freezeRoundHandicaps } = await import("../services/round-handicap");
const { takenFromTheCard } = await import("../services/course-after-scores");

const prisma = new PrismaClient();
const TAG = "zz-keepscard";
const RUN = randomBytes(4).toString("hex");

const PAR_70 = [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4, 4, 3, 4, 5];
const PAR_73 = [4, 5, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 5, 3, 4, 5];
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const EMPTY = new Array<number>(18).fill(0);
const FIVES = new Array<number>(18).fill(5);

const HIGH = `${TAG} high links`;
const LOW = `${TAG} low links`;
const RESCORE_REFUSES =
  "Rounds have already been scored on this course, and this save would take away its pars or stroke index, which would leave those results with nothing to be scored against. Keep the old card for those results, or fill in every hole.";

let made = 0;
const f = {} as { org: string; casual: string; email: string; club: string; high: string; low: string };

async function course(name: string, pars: readonly number[], index: readonly number[]): Promise<string> {
  const card = { pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)), strokeIndex: JSON.stringify(index) };
  const sourceUrl = `https://api.opengolfapi.org/api/v1/courses/${DIRECTORY_ID}`;
  return (await prisma.course.create({ data: { organizationId: f.org, name, city: "", sourceUrl, ...card } })).id;
}

async function cleanup(club = TAG) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: club } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

interface Made {
  event: string;
  name: string;
  rounds: string[];
  players: string[];
}
interface Wanted {
  /** The courses ticked on it. The tournament's own is said in `event`. */
  venues?: string[];
  event?: Record<string, unknown>;
  rounds?: Record<string, unknown>[];
  casual?: boolean;
}

/** A published tournament for two players off scratch, with the rounds asked for. */
async function tournament(called: string, want: Wanted): Promise<Made> {
  const name = `${TAG} ${called} ${made} ${RUN}`;
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: want.casual ? f.casual : f.org, name, status: "live", shape: want.casual ? "match" : "single", format: "stroke", formationRule: "balanced",
      expiresAt: want.casual ? new Date(Date.now() + 86_400_000) : null,
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), ...want.event,
    },
  });
  for (const courseId of want.venues ?? []) await prisma.eventCourse.create({ data: { eventId: event, courseId } });
  await prisma.account.create({ data: { eventId: event, email: f.email, name: `${TAG} secretary`, role: "admin" } });
  const players: string[] = [];
  for (const seed of [1, 2]) {
    const email = `${TAG}-g${seed}-${randomBytes(4).toString("hex")}-${RUN}@example.invalid`;
    players.push((await prisma.player.create({ data: { eventId: event, name: `${TAG} golfer ${seed}`, email, seed, status: "confirmed", handicap: 0 } })).id);
  }
  const rounds: string[] = [];
  for (const [position, more] of (want.rounds ?? [{}]).entries()) {
    const { id } = await prisma.stage.create({
      data: {
        eventId: event, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", scoringBasis: "net", handicapAllowance: 100,
        description: `Round ${position + 1}`, ...more,
      },
    });
    rounds.push(id);
  }
  return { event, name, rounds, players };
}

/** One test in a club of its own, gone afterwards whatever happened in it. The secretary has a tournament open that is at no course. */
const inAClub = (name: string, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    f.club = `${TAG} club ${made} ${RUN}`;
    f.email = `${TAG}-sec-${made}-${RUN}@example.invalid`;
    try {
      f.org = (await prisma.organization.create({ data: { name: f.club, kind: "club" } })).id;
      f.casual = (await prisma.organization.create({ data: { name: `${f.club} player`, kind: "personal" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.high = await course(HIGH, PAR_73, INDEX);
      f.low = await course(LOW, PAR_70, INDEX);
      const desk = await tournament("desk", { rounds: [] });
      session.current = { email: f.email, name: `${TAG} secretary`, eventId: desk.event, role: "admin", viewRole: "admin" };
      await body();
    } finally {
      session.current = null;
      directory.card = null;
      lands.run = null;
      await cleanup(f.club);
      await prisma.user.deleteMany({ where: { email: f.email } });
    }
  });

/** Two courses: the tournament's own is the par 70, and Round 2 is at the par 73. */
const twoCourses = (called = "medal", event: Record<string, unknown> = {}) =>
  tournament(called, { venues: [f.low, f.high], event: { courseId: f.low, course: LOW, ...event }, rounds: [{}, { courseId: f.high }] });

type Emptied = "index" | "card";
type Answer = { ok: boolean; error?: string; needsConfirm?: boolean };
/** The course editor's Save on the par 73, with what is said changed. */
const save = (change: Partial<Parameters<typeof saveClubCourse>[0]>, played?: "keep-history" | "rescore"): Promise<Answer> =>
  saveClubCourse({ id: f.high, name: HIGH, city: "", pars: PAR_73, yards: PAR_73.map(() => 380), strokeIndex: INDEX, played, ...change });
/** Every stroke index box emptied, the pars kept; or every box of the card. */
const empties = (what: Emptied, played?: "keep-history" | "rescore") => save(what === "index" ? { strokeIndex: EMPTY } : { pars: EMPTY, strokeIndex: EMPTY }, played);

/** Take the directory's card, which is nine holes of pars and has no stroke index for them. */
const takesNineHoles = (): Promise<Answer> => {
  directory.card = { pars: PAR_73.slice(0, 9), index: new Array<number>(9).fill(0) };
  return applySourceCard(f.high, "ask", { saw: { pars: PAR_73, strokeIndex: INDEX }, shown: { pars: directory.card.pars, strokeIndex: directory.card.index } });
};

const holds = (id = f.high) => prisma.course.findUniqueOrThrow({ where: { id }, select: { name: true, pars: true, strokeIndex: true } });

/** What a save took from the card: `par` is a card that had no stroke index to lose. */
type Taken = Emptied | "par";
const putBack: Record<Taken, string> = { par: "needs its par. Put the par back for every hole", index: "needs its stroke index. Put the stroke index back for every hole", card: "needs its par and stroke index. Put them back for every hole" };
const oneRound = (what: Taken, round: string, t: Made) =>
  `Not saved. ${round} of ${t.name} is still to be played at ${HIGH} and ${putBack[what]}, or choose another course for ${round} on Rounds & formats first.`;
const putAllBack = { index: "need its stroke index. Put the stroke index back for every hole", card: "need its par and stroke index. Put them back for every hole" };
/** And at Take the directory's card, whose card has no stroke index. */
const notTaken = (round: string, t: Made) =>
  `Not taken. ${round} of ${t.name} is still to be played at ${HIGH} and needs its stroke index, which the directory's card does not have. Leave the card as it is, or choose another course for ${round} on Rounds & formats first.`;
const manyRounds = (what: Emptied, count: number, round: string, t: Made) =>
  `Not saved. ${count} rounds are still to be played at ${HIGH}, starting with ${round} of ${t.name}, and ${putAllBack[what]}, or choose another course for each of them on Rounds & formats first.`;

/** Refused in these words, and not one row of the club is written: the card is whole, and so is every tournament. */
async function refusedWhole(act: () => Promise<Answer>, error: string) {
  const held = await everyRowOf(prisma, f.club);
  const { ok, error: said } = await act();
  expect({ answer: { ok, error: said }, written: tablesWritten(held, await everyRowOf(prisma, f.club)) }).toEqual({ answer: { ok: false, error }, written: [] });
}
/** Saved, and the course holds what was sent. */
async function saved(act: () => Promise<Answer>, card: { pars: string; strokeIndex: string }) {
  expect(await act()).toMatchObject({ ok: true });
  expect(await holds()).toMatchObject(card);
}
const NO_INDEX = { pars: JSON.stringify(PAR_73), strokeIndex: "" };

/** A card of fives from each player in a round, and the handicaps stored with it as the app stores them with its first card. */
async function play(t: Made, round: number) {
  for (const playerId of t.players) {
    await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.rounds[round - 1], playerId, status: "approved", strokes: JSON.stringify(FIVES) } });
  }
  await freezeRoundHandicaps(t.event, t.rounds[round - 1]);
}
/** The board, player by player: his gross, and what it is to par. */
async function board(t: Made) {
  const { strokeStandings } = (await loadEventState(t.event))!;
  return t.players.map((id) => {
    const { gross, toParShown } = strokeStandings.find((s) => s.player.id === id)!;
    return [gross, toParShown];
  });
}

beforeAll(async () => {
  await cleanup();
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

it("CONTROL: the cards are a par 70 and a par 73, each with every index once", () => {
  expect([PAR_70, PAR_73].map((pars) => pars.reduce((a, b) => a + b, 0))).toEqual([70, 73]);
  expect([...INDEX].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
});

describe("a published round is still to be played there: nothing is saved", () => {
  inAClub("two courses, and every stroke index box emptied on the one Round 2 is at: refused, and a 90 there reads 17 over", async () => {
    const t = await twoCourses();
    await refusedWhole(() => empties("index"), oneRound("index", "Round 2", t));
    expect(await holds()).toEqual({ name: HIGH, pars: JSON.stringify(PAR_73), strokeIndex: JSON.stringify(INDEX) });
    await play(t, 2);
    expect(await board(t)).toEqual([[90, 17], [90, 17]]);
  });

  inAClub("the pars emptied with it: refused, and both are said", async () => {
    const t = await twoCourses();
    await refusedWhole(() => empties("card"), oneRound("card", "Round 2", t));
  });

  inAClub("one course only, the round naming none: the same refusal, the index emptied or the whole card", async () => {
    const t = await tournament("medal", { venues: [f.high] });
    await refusedWhole(() => empties("index"), oneRound("index", "Round 1", t));
    await refusedWhole(() => empties("card"), oneRound("card", "Round 1", t));
  });

  inAClub("the tournament's own course, ticked on no list: the same refusal", async () => {
    const t = await tournament("medal", { event: { courseId: f.high, course: HIGH } });
    await refusedWhole(() => empties("index"), oneRound("index", "Round 1", t));
  });

  inAClub("two rounds at it: they are counted, and the first is named", async () => {
    const t = await tournament("medal", { venues: [f.low, f.high], rounds: [{ courseId: f.low }, { courseId: f.high }, { courseId: f.high }] });
    await refusedWhole(() => empties("index"), manyRounds("index", 2, "Round 2", t));
    await refusedWhole(() => empties("card"), manyRounds("card", 2, "Round 2", t));
  });

  inAClub("a round of each of two tournaments: both are counted, and the older tournament's is named", async () => {
    const second = await twoCourses("autumn", { createdAt: new Date("2031-02-01T12:00:00Z") });
    const first = await twoCourses("spring", { createdAt: new Date("2031-01-01T12:00:00Z") });
    expect(first.name).not.toBe(second.name);
    await refusedWhole(() => empties("index"), manyRounds("index", 2, "Round 2", first));
  });

  inAClub("a new name for the course in the same press: neither is saved, and the round is said to be at the course as it is called now", async () => {
    const t = await twoCourses();
    await refusedWhole(() => save({ name: `${HIGH} again`, strokeIndex: EMPTY }), oneRound("index", "Round 2", t));
  });

  inAClub("as the screen sends it, the row she emptied alone and the card the editor was opened on: refused in the same words", async () => {
    const t = await twoCourses();
    const press = { id: f.high, name: HIGH, city: "", strokeIndex: EMPTY, saw: { pars: PAR_73, strokeIndex: INDEX } };
    await refusedWhole(() => saveClubCourse(press), oneRound("index", "Round 2", t));
  });

  inAClub("a gross round needs the course's pars: refused where its course had pars and eighteen noughts, and its pars alone are asked for", async () => {
    await prisma.course.update({ where: { id: f.high }, data: { strokeIndex: JSON.stringify(EMPTY) } });
    const t = await tournament("scratch medal", { venues: [f.high], rounds: [{ scoringBasis: "gross" }] });
    await refusedWhole(() => empties("card"), oneRound("par", "Round 1", t));
  });

  /*
   * The pars gone and the index left typed. Neither door lets such a card through to the one write today: the editor asks for the par of
   * the first hole, and the directory's own check refuses a card with no pars. What was taken is said right all the same, for a third.
   */
  inAClub("the pars emptied and the index left typed: the editor asks for the first hole's par, and what was taken is the pars alone", async () => {
    await twoCourses();
    await refusedWhole(() => save({ pars: EMPTY }), "Par is needed for hole 1.");
    const [card, index] = [JSON.stringify(PAR_73), JSON.stringify(INDEX)];
    const taken = (pars: string, strokeIndex: string) => takenFromTheCard({ pars: card, strokeIndex: index }, { pars, strokeIndex });
    expect([taken("", index), taken("", ""), taken("", JSON.stringify(EMPTY)), taken(card, "")]).toEqual(["par", "both", "both", "index"]);
  });

  inAClub("it is published while the boxes are being saved: refused as well", async () => {
    const t = await twoCourses("medal", { status: "draft" });
    let held = new Set<string>();
    lands.ran = 0;
    lands.run = async () => {
      await prisma.event.update({ where: { id: t.event }, data: { status: "live" } });
      held = await everyRowOf(prisma, f.club);
    };
    const { ok, error } = await empties("index");
    expect(lands.ran, "fixture: it was published as the save asked for the tournament's lock").toBe(1);
    expect({ ok, error, written: tablesWritten(held, await everyRowOf(prisma, f.club)) }).toEqual({ ok: false, error: oneRound("index", "Round 2", t), written: [] });
  });

  inAClub("the directory's card of nine holes has no stroke index: it is not taken, and the card is to be left as it is", async () => {
    const t = await twoCourses();
    await refusedWhole(takesNineHoles, notTaken("Round 2", t));
  });

  inAClub("two rounds at it, and the same card of the directory's: they are counted, and the first is named", async () => {
    const t = await tournament("medal", { venues: [f.low, f.high], rounds: [{ courseId: f.low }, { courseId: f.high }, { courseId: f.high }] });
    await refusedWhole(
      takesNineHoles,
      `Not taken. 2 rounds are still to be played at ${HIGH}, starting with Round 2 of ${t.name}, and need its stroke index, which the directory's card does not have. Leave the card as it is, or choose another course for each of them on Rounds & formats first.`,
    );
  });
});

describe("where somebody has scored on it, that is asked about first", () => {
  inAClub("a round played there: Re-score is refused in the words it always had", async () => {
    const t = await tournament("medal", { venues: [f.high], rounds: [{}, {}] });
    await play(t, 1);
    expect(await empties("index")).toMatchObject({ ok: false, needsConfirm: true });
    await refusedWhole(() => empties("index", "rescore"), RESCORE_REFUSES);
    expect(await board(t)).toEqual([[90, 17], [90, 17]]);
  });

  inAClub("one tournament was played there and another is still to play: Keep is refused for the second, and the first is not kept by halves", async () => {
    const played = await tournament("spring", { event: { courseId: f.high, course: HIGH }, venues: [f.high] });
    await play(played, 1);
    const t = await twoCourses("autumn");
    expect(await empties("index")).toMatchObject({ ok: false, needsConfirm: true });
    await refusedWhole(() => empties("index", "keep-history"), oneRound("index", "Round 2", t));
    expect(await board(played)).toEqual([[90, 17], [90, 17]]);
  });

  inAClub("CONTROL: with nothing still to play, Keep is saved and the round keeps its card", async () => {
    const t = await tournament("medal", { event: { courseId: f.high, course: HIGH }, venues: [f.high] });
    await play(t, 1);
    await saved(() => empties("index", "keep-history"), NO_INDEX);
    expect(await board(t)).toEqual([[90, 17], [90, 17]]);
  });
});

describe("CONTROL: what is still saved", () => {
  inAClub("a draft, a completed tournament, and a course on no tournament", async () => {
    const t = await twoCourses("medal", { status: "draft" });
    await saved(() => empties("index"), NO_INDEX);
    await saved(() => save({}), { pars: JSON.stringify(PAR_73), strokeIndex: JSON.stringify(INDEX) });
    await prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
    await saved(() => empties("index"), NO_INDEX);
    await saved(() => save({}), { pars: JSON.stringify(PAR_73), strokeIndex: JSON.stringify(INDEX) });
    await prisma.event.delete({ where: { id: t.event } });
    await saved(() => empties("card"), { pars: "", strokeIndex: "" });
  });

  inAClub("a member's casual round is at it", async () => {
    await tournament("quiet game", { casual: true, venues: [f.high], event: { courseId: f.high, course: HIGH }, rounds: [{ courseId: f.high }] });
    await saved(() => empties("index"), NO_INDEX);
  });

  inAClub("the course already held eighteen noughts: they stay, and its pars and its town are saved", async () => {
    await prisma.course.update({ where: { id: f.high }, data: { strokeIndex: JSON.stringify(EMPTY) } });
    await twoCourses();
    await saved(() => save({ city: "Zz Town", strokeIndex: EMPTY }), { pars: JSON.stringify(PAR_73), strokeIndex: JSON.stringify(EMPTY) });
    // The net round had no index there before this save either: Publish stops that, and this save takes nothing from it.
    // The noughts are what the course held, so this press changed the pars alone and wrote nothing over them. With no pars it is no card.
    await saved(() => empties("card"), { pars: "", strokeIndex: JSON.stringify(EMPTY) });
  });

  inAClub("two indexes changed over and none left blank, with a published round to play there", async () => {
    await twoCourses();
    const swapped = INDEX.map((v) => (v === 1 ? 2 : v === 2 ? 1 : v));
    await saved(() => save({ strokeIndex: swapped }), { pars: JSON.stringify(PAR_73), strokeIndex: JSON.stringify(swapped) });
  });

  inAClub("the rounds to play are at the other course, or need no card, or the round was closed with nobody in it", async () => {
    await tournament("away", { venues: [f.low, f.high], rounds: [{ courseId: f.low }] });
    await tournament("scratch singles", { venues: [f.high], rounds: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }] });
    await tournament("rained off", { venues: [f.high], rounds: [{ closedAt: new Date("2031-05-03T12:00:00Z") }] });
    await saved(() => empties("index"), NO_INDEX);
  });
});
