import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (F-R2, the re-read of #1892, 23 Dec 2026): a player put on a set of tees WHILE that set is
 * being removed, on real rows, through the two presses a secretary makes: Remove on the tee list (`deleteTee`) and the player's
 * tees on the roster (`setPlayerTee`).
 *
 * `deleteTee` holds every tournament at the set's course, asks what holds the set (`removalRefusalFor`), and then deletes it; every
 * link to it empties itself (`onDelete: SetNull`). `setPlayerTee` takes no lock. A put that lands AFTER the holder read and before the
 * delete is answered "Saved", and the delete then takes the player off the set: the roster said Blue, the card is priced off White.
 *
 * Only two answers are honest, and the rows accept either:
 *   (a) the remove is refused, because the put made the set held, and the player stays on it;
 *   (b) the put is refused (or told busy), and the player keeps the tees he had.
 * Never: the put told Saved and the player then off the set.
 *
 * HOW THIS DIFFERS FROM `what-the-course-doors-leave-alone`'s R3: there the other desk's write is a raw row write landed as the
 * remove OPENS its transaction, before its holder read, so the read sees it. Here the put is the app's own door, landed AFTER the
 * holder read, inside the remove's transaction and before its delete: the place only a lock on the put's side can cover. The staging
 * wraps `removalRefusalFor` (it is handed the remove's transaction) and, once it has answered, starts the put and lets the remove go
 * on as soon as the put has either finished or is SEEN waiting behind the remove's connection (`pg_locks`, keyed on its backend
 * pid). A put that does neither within 5 s fails in words as the staging's own fault ("Read before the lock" faults, STANDARDS).
 *
 * BY HAND, Rules of Handicapping 6.1a (Course Handicap = Index x Slope / 113 + (Course Rating - Par)), the card's par 71, 100%, Dan 12.4:
 *   off White 70.1 / 125: 1550.0 / 113 = 13.717; - 0.9 = 12.817  ->  13   (the tournament's tees: where an emptied link sends him)
 *   off Blue  73.5 / 139: 1723.6 / 113 = 15.253; + 2.5 = 17.753  ->  18   (the set he is put on)
 *   off Gold  72.0 / 130: 1612.0 / 113 = 14.265; + 1.0 = 15.265  ->  15   (his own set, in R1b and R3)
 *
 * R1 and R1b are red until `setPlayerTee` asks for the set again behind the Event lock (the design note for F-R2). R2 and R3 are
 * CONTROLS, green today and after it. Rows are this file's, under `zz-tee-put-in-a-remove`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-player-put-on-tees-during-a-remove-is-kept-or-refused.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * THE OTHER DESK'S PUT, AFTER THE REMOVE'S HOLDER READ AND BEFORE ITS DELETE. `put` is pressed once, from inside the remove's
 * transaction once `removalRefusalFor` has answered; `answer` is the put's answer (or what it threw), read by the row after the
 * remove has answered. `waited`: the put was seen waiting behind the remove (a lock on its side), not finished before it.
 */
const lands = vi.hoisted(() => ({
  put: null as null | (() => Promise<unknown>),
  answer: null as null | Promise<unknown>,
  ran: 0,
  waited: false,
  failed: "",
}));
vi.mock("@/lib/services/tees-in-use", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/tees-in-use")>();
  return {
    ...real,
    removalRefusalFor: async (...args: Parameters<typeof real.removalRefusalFor>) => {
      const said = await real.removalRefusalFor(...args);
      const put = lands.put;
      if (!put) return said;
      lands.put = null;
      const [tx] = args;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      let settled = false;
      const answer = put().then(
        (a) => a,
        (e: unknown) => ({ thrown: e instanceof Error ? e.message : String(e) }),
      );
      lands.answer = answer;
      void answer.then(() => {
        settled = true;
      });
      // `pg_locks`, never `pg_stat_activity`: that is read once a transaction, so a connection opened since is not in it.
      for (let i = 0; i < 200 && !settled && !lands.waited; i += 1) {
        await new Promise((done) => setTimeout(done, 25));
        const [{ n }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
        lands.waited = n > 0;
      }
      if (!settled && !lands.waited) {
        lands.failed = "STAGING: the put neither finished nor was seen waiting behind the remove within 5 s.";
        throw new Error(lands.failed);
      }
      lands.ran += 1;
      return said;
    },
  };
});

const { deleteTee, setPlayerTee } = await import("@/app/actions/courses");
const { loadEventState } = await import("@/lib/services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-tee-put-in-a-remove";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

/** Rules of Handicapping 6.1a in whole tenths, rounded half up once: a route the app does not take. */
const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);
const OFF_WHITE = byTheRule(124, 701, 125, CARD_PAR);
const OFF_BLUE = byTheRule(124, 735, 139, CARD_PAR);
const OFF_GOLD = byTheRule(124, 720, 130, CARD_PAR);

type Answer = { ok: boolean; error: string };
type Landed = { ok: boolean; error?: string } | { thrown: string };

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface Made {
  name: string;
  event: string;
  round: string;
  dan: string;
  danName: string;
  white: string;
  blue: string;
  gold: string;
}

/**
 * A live one-day medal at one course, the tournament's tees White, players choosing their own ("own"), no score yet. White, Blue and
 * Gold; Dan 12.4 is the field, on no set of his own (`danOn`: on Gold). Nothing holds Blue: nobody names it and nobody is priced off it.
 */
async function medal(danOn: "none" | "gold" = "none"): Promise<Made> {
  made += 1;
  const course = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${TAG} links ${made}`, city: "",
      pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)),
    },
  });
  const set = (name: string, courseRating: number, slopeRating: number, position: number) =>
    prisma.tee.create({ data: { courseId: course.id, name, gender: "any", courseRating, slopeRating, par: CARD_PAR, position } });
  const white = await set("White", 70.1, 125, 0);
  const blue = await set("Blue", 73.5, 139, 1);
  const gold = await set("Gold", 72.0, 130, 2);
  const name = `${TAG} autumn medal ${made} ${RUN}`;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name, status: "live", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), courseId: course.id, teePolicy: "own", defaultTeeId: white.id,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const round = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const danName = `${TAG} Dan`;
  const dan = await prisma.player.create({
    data: {
      eventId: event.id, name: danName, email: `${TAG}-dan-${made}-${RUN}@example.invalid`, seed: 1, status: "confirmed", handicap: 12.4, gender: "M",
      ...(danOn === "gold" ? { teeId: gold.id } : {}),
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { name, event: event.id, round: round.id, dan: dan.id, danName, white: white.id, blue: blue.id, gold: gold.id };
}

const answered = (r: { ok: boolean; error?: string }): Answer => ({ ok: r.ok, error: r.error ?? "" });
const danTees = async (t: Made) => (await prisma.player.findUniqueOrThrow({ where: { id: t.dan }, select: { teeId: true } })).teeId;
const stillThere = async (id: string) => (await prisma.tee.count({ where: { id } })) === 1;
const strokes = async (t: Made) => (await loadEventState(t.event))!.strokeHandicapFor(t.dan, t.round);
/** The ruled holder sentence (the Golf Product Lead, 22 Dec, D12): the player is named, and is where the cure is. */
const heldByDan = (t: Made) =>
  `${t.danName} in ${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for ${t.danName} first.`;

/** Remove `remove`, with the other desk's put of Dan on `put` landing after the remove's holder read: both answers. */
async function removeWhilePut(t: Made, remove: string, put: string): Promise<{ removed: Answer; put: Landed; waited: boolean }> {
  lands.ran = 0;
  lands.waited = false;
  lands.failed = "";
  lands.put = () => setPlayerTee(t.dan, put);
  const removed = answered(await deleteTee(remove));
  lands.put = null;
  expect(lands.failed, "the staging's own fault, no finding").toBe("");
  expect(lands.ran, `fixture: the put landed after the remove's holder read (${removed.error})`).toBe(1);
  return { removed, put: (await lands.answer) as Landed, waited: lands.waited };
}

/** The put answered in words, never thrown (a set gone under a write the door did not ask again is a foreign-key error). */
function inWords(put: Landed): Answer {
  expect("thrown" in put ? put.thrown : "", "the put answers in words; it threw").toBe("");
  return answered(put as { ok: boolean; error?: string });
}

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the figures, worked by hand", () => {
  it("Dan 12.4 is 13 off White, 18 off Blue and 15 off Gold, on a par-71 card", () => {
    expect(CARD_PAR).toBe(71);
    expect([OFF_WHITE, OFF_BLUE, OFF_GOLD]).toEqual([13, 18, 15]);
    expect(Math.abs((12.4 * 139) / 113 + (73.5 - 71) - 17.753)).toBeLessThan(0.001);
  });
});

describe("F-R2: a player put on a set while it is removed is kept on it, or told it was not saved", () => {
  it("R1: Dan, on no set of his own, is put on Blue after the remove of Blue has read what holds it", async () => {
    const t = await medal();
    expect(await strokes(t), "fixture: Dan is off White before either press").toBe(OFF_WHITE);
    const { removed, put: landed } = await removeWhilePut(t, t.blue, t.blue);
    const put = inWords(landed);
    if (put.ok) {
      // (a) Told Saved: he is on Blue, Blue is there, and so the remove was refused, naming him.
      expect(await danTees(t), "the put was told Saved, and the remove then took Dan off Blue (the foreign key emptied it)").toBe(t.blue);
      expect(await stillThere(t.blue), "the put was told Saved, and Blue was removed from under it").toBe(true);
      expect(removed, "Blue now holds Dan, so its remove is refused in the holder sentence").toEqual({ ok: false, error: heldByDan(t) });
      expect(await strokes(t), `told Saved on Blue (${OFF_BLUE}), priced off White (${OFF_WHITE})`).toBe(OFF_BLUE);
    } else {
      // (b) Not saved: said in words, Blue went, and Dan keeps what he had.
      expect(put.error, "a put that is not saved says why").not.toBe("");
      expect(removed, removed.error).toEqual({ ok: true, error: "" });
      expect(await stillThere(t.blue), "Blue was removed").toBe(false);
      expect(await danTees(t), "Dan keeps no set of his own").toBeNull();
      expect(await strokes(t)).toBe(OFF_WHITE);
    }
  });

  it("R1b: Dan, on Gold, is put on Blue after the remove of Blue has read what holds it: he keeps Gold or is on Blue, never neither", async () => {
    const t = await medal("gold");
    expect(await strokes(t), "fixture: Dan is off his own Gold before either press").toBe(OFF_GOLD);
    const { removed, put: landed } = await removeWhilePut(t, t.blue, t.blue);
    const put = inWords(landed);
    if (put.ok) {
      expect(await danTees(t), "the put was told Saved, and the remove then took Dan off Blue, and off Gold, to nothing").toBe(t.blue);
      expect(await stillThere(t.blue), "the put was told Saved, and Blue was removed from under it").toBe(true);
      expect(removed, "Blue now holds Dan, so its remove is refused in the holder sentence").toEqual({ ok: false, error: heldByDan(t) });
      expect(await strokes(t)).toBe(OFF_BLUE);
    } else {
      expect(put.error, "a put that is not saved says why").not.toBe("");
      expect(removed, removed.error).toEqual({ ok: true, error: "" });
      expect(await stillThere(t.blue), "Blue was removed").toBe(false);
      expect(await danTees(t), "Dan keeps his own Gold: a refused put changes nothing").toBe(t.gold);
      expect(await strokes(t), `Dan keeps Gold (${OFF_GOLD})`).toBe(OFF_GOLD);
    }
  });

  it("R2 CONTROL: Dan is put on Blue first, and saved; then Blue's remove is refused, naming him, and he stays on it", async () => {
    const t = await medal();
    expect(answered(await setPlayerTee(t.dan, t.blue))).toEqual({ ok: true, error: "" });
    expect(answered(await deleteTee(t.blue))).toEqual({ ok: false, error: heldByDan(t) });
    expect(await stillThere(t.blue), "Blue stays").toBe(true);
    expect(await danTees(t)).toBe(t.blue);
    expect(await strokes(t), `Dan off Blue (${OFF_BLUE})`).toBe(OFF_BLUE);
  });

  it("R3 CONTROL: Dan is put on Gold while Blue is removed: both are done, whatever the put waits for", async () => {
    const t = await medal();
    const { removed, put: landed } = await removeWhilePut(t, t.blue, t.gold);
    expect(removed, removed.error).toEqual({ ok: true, error: "" });
    expect(inWords(landed), "an unrelated put is not refused by the remove").toEqual({ ok: true, error: "" });
    expect(await stillThere(t.blue), "Blue was removed").toBe(false);
    expect(await stillThere(t.gold)).toBe(true);
    expect(await danTees(t)).toBe(t.gold);
    expect(await strokes(t), `Dan off Gold (${OFF_GOLD})`).toBe(OFF_GOLD);
  });
});
