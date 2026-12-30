import "dotenv/config";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { everyRowOf, tablesWritten } from "./every-row-of-a-club";

/**
 * PUBLISH ASKS FOR THE COURSE CARD AGAIN ONCE IT HOLDS THE TOURNAMENT, on real rows (M14a, 27 Dec 2026).
 *
 * Two desks. One empties every stroke index box of the course a draft's net round is at and presses Save; the other presses Publish to
 * players. The save is let through, because the tournament is a draft when it looks. Publish read its rule before it held the
 * tournament, so it went live on a round no net score can be worked on. Whichever lands second is the one refused:
 *
 *   A  the card is emptied as Publish asks for the tournament's lock   Publish is refused in launch's own words, and stays a draft
 *   B  Publish first, then the boxes emptied                           the save is refused, and the card is whole
 *
 * The sentences are typed out as they were ruled, and never read from the code that says them. The rows are this file's own, under
 * `zz-publishcard`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/publish-asks-its-card-under-the-lock.audit.test.ts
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

/**
 * The other desk's write, landing once, as a press asks for the tournament's lock: whatever the press read before that is out of date,
 * and nothing is locked yet, so the write waits for nobody.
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

const { createSession, setActiveEvent } = await import("@/lib/auth");
const { publishToPlayers } = await import("@/app/actions/tournament");
const { saveClubCourse } = await import("@/app/actions/courses");
const { setupRailFor } = await import("../services/tournament-status");

const prisma = new PrismaClient();
const TAG = "zz-publishcard";
const RUN = randomBytes(4).toString("hex");

const PAR_73 = [4, 5, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 5, 3, 4, 5];
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const EMPTY = new Array<number>(18).fill(0);
const LINKS = `${TAG} high links`;

let made = 0;
const f = {} as { club: string; email: string; org: string; course: string; event: string; name: string };

async function cleanup(club = TAG) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: club } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

/**
 * One test in a club of its own, gone afterwards whatever happened in it: a DRAFT net medal, dated, with one golfer in it, its one round
 * at the par 73, which has its card and no tees (so no tees are owed: ruling H16.6). The secretary is signed in on it.
 */
const inAClub = (name: string, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    f.club = `${TAG} club ${made} ${RUN}`;
    f.email = `${TAG}-sec-${made}-${RUN}@example.invalid`;
    f.name = `${TAG} medal ${made} ${RUN}`;
    try {
      f.org = (await prisma.organization.create({ data: { name: f.club, kind: "club" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.course = (
        await prisma.course.create({
          data: { organizationId: f.org, name: LINKS, city: "", pars: JSON.stringify(PAR_73), yards: JSON.stringify(PAR_73.map(() => 380)), strokeIndex: JSON.stringify(INDEX) },
        })
      ).id;
      f.event = (
        await prisma.event.create({
          data: {
            organizationId: f.org, name: f.name, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
            dates: "14 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
          },
        })
      ).id;
      await prisma.eventCourse.create({ data: { eventId: f.event, courseId: f.course } });
      await prisma.stage.create({
        data: {
          eventId: f.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", scoringBasis: "net", handicapAllowance: 100,
          description: "Round 1", courseId: f.course,
        },
      });
      await prisma.player.create({
        data: { eventId: f.event, name: `${TAG} golfer`, email: `${TAG}-g-${made}-${RUN}@example.invalid`, seed: 1, status: "confirmed", handicap: 10 },
      });
      await prisma.account.create({ data: { eventId: f.event, email: f.email, name: `${TAG} secretary`, role: "admin" } });
      jar.clear();
      await createSession(user.id);
      await setActiveEvent(f.event);
      await body();
    } finally {
      jar.clear();
      lands.run = null;
      await cleanup(f.club);
      await prisma.user.deleteMany({ where: { email: f.email } });
    }
  });

/** The course editor's Save with every stroke index box emptied and the pars kept. */
const emptiesTheIndex = () => saveClubCourse({ id: f.course, name: LINKS, city: "", pars: PAR_73, yards: PAR_73.map(() => 380), strokeIndex: EMPTY });
const stands = () => prisma.event.findUniqueOrThrow({ where: { id: f.event }, select: { status: true, launchedAt: true } });
const card = () => prisma.course.findUniqueOrThrow({ where: { id: f.course }, select: { pars: true, strokeIndex: true } });
const launchedLines = () => prisma.auditLog.count({ where: { eventId: f.event, action: "tournament-launched" } });

/** Launch's own sentence for a round whose course has no card it can be scored on. */
const NEEDS_ITS_CARD = `Round 1 at ${LINKS} needs its course card — par and stroke index — before publishing, because the format scores against them. Add the card in the course library on Event details, then publish.`;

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

inAClub("CONTROL: with nobody at the other desk it is published, and one line says so", async () => {
  expect((await setupRailFor(f.event))!.launch.refusal, "fixture: nothing stops this launch").toBeNull();
  expect(await publishToPlayers(f.event)).toMatchObject({ ok: true });
  expect((await stands()).status).toBe("live");
  expect(await launchedLines()).toBe(1);
});

inAClub("A: the stroke index is emptied as Publish asks for the tournament's lock: refused in launch's words, and it stays a draft", async () => {
  expect((await setupRailFor(f.event))!.launch.refusal, "fixture: nothing stopped this launch when Publish was pressed").toBeNull();
  let held = new Set<string>();
  lands.ran = 0;
  lands.run = async () => {
    expect(await emptiesTheIndex(), "the other desk: a draft's card may be emptied").toMatchObject({ ok: true });
    held = await everyRowOf(prisma, f.club);
  };
  const { ok, error } = await publishToPlayers(f.event);
  expect(lands.ran, "fixture: the card was emptied as Publish asked for the tournament's lock").toBe(1);
  expect({ ok, error, written: tablesWritten(held, await everyRowOf(prisma, f.club)) }).toEqual({ ok: false, error: NEEDS_ITS_CARD, written: [] });
  expect(await stands()).toEqual({ status: "draft", launchedAt: null });
  expect(await launchedLines()).toBe(0);
  // The save that got there first stands, and the launch box now says what Publish said.
  expect(await card()).toEqual({ pars: JSON.stringify(PAR_73), strokeIndex: "" });
  expect((await setupRailFor(f.event))!.launch.refusal).toBe(NEEDS_ITS_CARD);
});

inAClub("B: Publish first: the save that would empty the stroke index is refused, and the card is whole", async () => {
  expect(await publishToPlayers(f.event)).toMatchObject({ ok: true });
  const held = await everyRowOf(prisma, f.club);
  const { ok, error } = await emptiesTheIndex();
  expect({ ok, error, written: tablesWritten(held, await everyRowOf(prisma, f.club)) }).toEqual({
    ok: false,
    error: `Not saved. Round 1 of ${f.name} is still to be played at ${LINKS} and needs its stroke index. Put the stroke index back for every hole, or choose another course for Round 1 on Rounds & formats first.`,
    written: [],
  });
  expect(await card()).toEqual({ pars: JSON.stringify(PAR_73), strokeIndex: JSON.stringify(INDEX) });
  expect((await stands()).status).toBe("live");
});
