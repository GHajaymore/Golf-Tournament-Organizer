import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { everyRowOf, tablesWritten } from "./every-row-of-a-club";

/**
 * A PUBLISHED ROUND IS NOT MOVED ONTO A CARD THAT WAS EMPTIED WHILE IT WAS BEING MOVED, on real rows (M14b, 27 Dec 2026).
 *
 * Two desks, and a published net medal with a round still to play. One moves the round to the club's other course; the other empties
 * every stroke index box of that course and presses Save. Nothing is to be played there when the save looks, so it is let through. The
 * move asked for the course's card before it held the tournament, and never again: the round went to a course no net score can be
 * worked on, and was read off the tournament's own card (a 90 at a par 73 shown 20 over the par 70, where it is 17). Whichever lands
 * second is the one refused, at both doors that move a round:
 *
 *   C  the card is emptied as the move asks for the tournament's lock   the move is refused in the mover's words; the round stays
 *   D  the move first, then the boxes emptied                           the save is refused, and the card is whole
 *
 * AND WHERE THE SECOND ASK STANDS (the review of 27 Dec, M2). In C both courses are ticked on the tournament, so the card save waits for
 * the tournament and the move's ask would see the emptied card wherever it stood under the lock. A course of the club's that is NOT
 * ticked is the case where its place decides the answer: its card save locks no tournament, only the course's own row, so it lands
 * while the move already holds the tournament. An ask made before the move holds the course row reads the whole card and writes the
 * round onto the emptied one. That row lands the save as the move asks for the course row, and is refused all the same.
 *
 * TIED does not apply: no order is made here. The sentences are typed out as they were ruled, and never read from the code that says
 * them. The rows are this file's own, under `zz-movedcard`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-is-not-moved-onto-an-emptied-card.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * The other desk's write, landing once, as a press asks for the tournament's lock: whatever the press read before that is out of date,
 * and nothing is locked yet, so the write waits for nobody.
 */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0, at: "event" as "event" | "course" }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { holdsTheCourse, landsFreely, takesTheEventLock } = await import("./lands-in-between");
  const client = new Client();
  type Raw = (...args: unknown[]) => Promise<unknown>;
  const inside = (tx: object) =>
    new Proxy(tx, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (key === "$queryRaw") {
          return async (...args: unknown[]) => {
            const run = lands.run;
            // "course": as the move asks for the course's row, which is after it holds the tournament.
            if (run && (lands.at === "course" ? holdsTheCourse : takesTheEventLock)("$queryRaw", args)) {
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

const { saveClubCourse, setStageCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");

const prisma = new PrismaClient();
const TAG = "zz-movedcard";
const RUN = randomBytes(4).toString("hex");

const PAR_70 = [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4, 4, 3, 4, 5];
const PAR_73 = [4, 5, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 5, 3, 4, 5];
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const EMPTY = new Array<number>(18).fill(0);
const HIGH = `${TAG} high links`;
const LOW = `${TAG} low links`;
/** A course of the club's that the tournament does not have: no `EventCourse` row, and no round at it. */
const FAR = `${TAG} far links`;
type Which = "high" | "low" | "far";

let made = 0;
const f = {} as { club: string; email: string; org: string; high: string; low: string; far: string; event: string; name: string; round: string };

async function cleanup(club = TAG) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: club } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

const course = async (name: string, pars: readonly number[]) =>
  (await prisma.course.create({ data: { organizationId: f.org, name, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)), strokeIndex: JSON.stringify(INDEX) } })).id;

/**
 * One test in a club of its own, gone afterwards whatever happened in it. A PUBLISHED net medal for two players off scratch, both
 * courses ticked on it and the par 70 its own; its one round is at `roundAt` (null: it names none, and is played at the par 70).
 */
const inAClub = (name: string, roundAt: "low" | "high" | null, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    f.club = `${TAG} club ${made} ${RUN}`;
    f.email = `${TAG}-sec-${made}-${RUN}@example.invalid`;
    f.name = `${TAG} medal ${made} ${RUN}`;
    try {
      f.org = (await prisma.organization.create({ data: { name: f.club, kind: "club" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.high = await course(HIGH, PAR_73);
      f.low = await course(LOW, PAR_70);
      f.event = (
        await prisma.event.create({
          data: {
            organizationId: f.org, name: f.name, status: "live", shape: "single", format: "stroke", formationRule: "balanced", courseId: f.low, course: LOW,
            dates: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
          },
        })
      ).id;
      for (const courseId of [f.low, f.high]) await prisma.eventCourse.create({ data: { eventId: f.event, courseId } });
      await prisma.account.create({ data: { eventId: f.event, email: f.email, name: `${TAG} secretary`, role: "admin" } });
      for (const seed of [1, 2]) {
        const email = `${TAG}-g${seed}-${made}-${RUN}@example.invalid`;
        await prisma.player.create({ data: { eventId: f.event, name: `${TAG} golfer ${seed}`, email, seed, status: "confirmed", handicap: 0 } });
      }
      f.round = (
        await prisma.stage.create({
          data: {
            eventId: f.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", scoringBasis: "net", handicapAllowance: 100,
            description: "Round 1", courseId: roundAt === null ? null : f[roundAt],
          },
        })
      ).id;
      session.current = { email: f.email, name: `${TAG} secretary`, eventId: f.event, role: "admin", viewRole: "admin" };
      await body();
    } finally {
      session.current = null;
      lands.run = null;
      lands.at = "event";
      await cleanup(f.club);
      await prisma.user.deleteMany({ where: { email: f.email } });
    }
  });

type Answer = { ok: boolean; error?: string };
const pars = { high: PAR_73, low: PAR_70, far: PAR_73 };
const names = { high: HIGH, low: LOW, far: FAR };
/** The course editor's Save on one of the two, with every stroke index box emptied and the pars kept. */
const emptiesTheIndex = (which: Which): Promise<Answer> =>
  saveClubCourse({ id: f[which], name: names[which], city: "", pars: pars[which], yards: pars[which].map(() => 380), strokeIndex: EMPTY });
const indexOf = async (which: Which) => (await prisma.course.findUniqueOrThrow({ where: { id: f[which] }, select: { strokeIndex: true } })).strokeIndex;
const roundIsAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: f.round }, select: { courseId: true } })).courseId;

/** The mover's own sentence for a course whose card cannot score the round. */
const STAYS = (courseName: string) =>
  `Round 1 stays where it is: ${courseName} has no course card its format can score against — par and stroke index. Add the card in the course library on Event details, then choose the course again.`;

/** The two doors that move a round: Score entry's venue, and Save on the round on Rounds & formats. */
const MOVERS: [string, (courseId: string | null) => Promise<Answer>][] = [
  ["Score entry (setStageCourse)", (courseId) => setStageCourse(f.round, courseId)],
  ["Rounds & formats (saveRound)", (courseId) => saveRound(f.round, { course: { courseId } })],
];

/**
 * The other desk empties `which` as `move` asks for the tournament's lock (or, with "course", for the course's own row, which it asks
 * for once it holds the tournament): the move is refused in `words`, and writes nothing.
 */
async function refusedBehindTheSave(which: Which, move: () => Promise<Answer>, words: string, stays: string | null, at: "event" | "course" = "event") {
  let held = new Set<string>();
  lands.ran = 0;
  lands.at = at;
  lands.run = async () => {
    expect(await emptiesTheIndex(which), "the other desk: nothing is to be played there, so its card may be emptied").toMatchObject({ ok: true });
    held = await everyRowOf(prisma, f.club);
  };
  const { ok, error } = await move();
  expect(lands.ran, `fixture: the card was emptied as the move asked for the ${at === "course" ? "course's row" : "tournament's lock"}`).toBe(1);
  expect({ ok, error, written: tablesWritten(held, await everyRowOf(prisma, f.club)) }).toEqual({ ok: false, error: words, written: [] });
  expect(await roundIsAt()).toBe(stays);
  // The save that got there first stands.
  expect(await indexOf(which)).toBe("");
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
  expect([PAR_70, PAR_73].map((card) => card.reduce((a, b) => a + b, 0))).toEqual([70, 73]);
  expect([...INDEX].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
});

describe.each(MOVERS)("%s", (_door, move) => {
  inAClub("CONTROL: with nobody at the other desk the round is moved", null, async () => {
    expect(await move(f.high)).toMatchObject({ ok: true });
    expect(await roundIsAt()).toBe(f.high);
  });

  inAClub("C: the course it is going to has its stroke index emptied as the move asks for the lock: refused, and the round stays", null, async () => {
    await refusedBehindTheSave("high", () => move(f.high), STAYS(HIGH), null);
  });

  inAClub("C, back to the tournament's own course, whose stroke index is emptied meanwhile: refused, and the round stays", "high", async () => {
    await refusedBehindTheSave("low", () => move(null), STAYS(LOW), f.high);
  });

  inAClub("C, at a course of the club's not ticked on the tournament, emptied as the move asks for the course's row: refused, and the round stays", null, async () => {
    f.far = await course(FAR, PAR_73);
    expect(await prisma.eventCourse.count({ where: { eventId: f.event, courseId: f.far } }), "fixture: the tournament does not have the course").toBe(0);
    await refusedBehindTheSave("far", () => move(f.far), STAYS(FAR), null, "course");
    expect(await prisma.eventCourse.count({ where: { eventId: f.event, courseId: f.far } }), "the refused move did not tick it either").toBe(0);
  });

  inAClub("D: the move first: the save that would empty the stroke index is refused, and the card is whole", null, async () => {
    expect(await move(f.high)).toMatchObject({ ok: true });
    const held = await everyRowOf(prisma, f.club);
    const { ok, error } = await emptiesTheIndex("high");
    expect({ ok, error, written: tablesWritten(held, await everyRowOf(prisma, f.club)) }).toEqual({
      ok: false,
      error: `Not saved. Round 1 of ${f.name} is still to be played at ${HIGH} and needs its stroke index. Put the stroke index back for every hole, or choose another course for Round 1 on Rounds & formats first.`,
      written: [],
    });
    expect(await indexOf("high")).toBe(JSON.stringify(INDEX));
  });
});

describe("CONTROL: what is not asked", () => {
  inAClub("a draft is moved to a course with no card: publishing is what stops it", null, async () => {
    await prisma.event.update({ where: { id: f.event }, data: { status: "draft" } });
    expect(await emptiesTheIndex("high")).toMatchObject({ ok: true });
    expect(await setStageCourse(f.round, f.high)).toMatchObject({ ok: true });
    expect(await roundIsAt()).toBe(f.high);
  });
});
