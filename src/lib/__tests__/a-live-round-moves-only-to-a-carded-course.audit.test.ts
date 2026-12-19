import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * ONCE PUBLISHED, A ROUND MOVES ONLY TO A COURSE IT CAN BE SCORED ON (H13-11), against real rows.
 *
 * The harm, by hand: the away course is par 73 and nobody has saved its card; the home course is par 70. A gross 90 there is
 * 90 - 73 = 17 over. With no card of its own the round was read off the home card, and the board said 90 - 70 = 20 over.
 * Publishing already stops on a round with no card; a move made afterwards was asked nothing.
 *
 * Both doors that move a round are pressed (`setStageCourse` from Score entry, `saveRound` from Rounds & formats), and the ROWS
 * are read afterwards. Every refusal has its control beside it: the same press with a card saved, from a draft, or in a format
 * that needs less of the card (gross stroke play needs par only, gross match play nothing; Rules of Handicapping 6.2 is why a
 * round off handicap needs the stroke index too). The rows are this file's own, under `zz-cardmove`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-live-round-moves-only-to-a-carded-course.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setStageCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");

const prisma = new PrismaClient();
const TAG = "zz-cardmove";
const RUN = randomBytes(4).toString("hex");

const PAR_70 = [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4, 4, 3, 4, 5];
const PAR_73 = [4, 5, 3, 4, 4, 5, 3, 4, 4, 4, 5, 3, 4, 4, 5, 3, 4, 5];
const holes = (n: number[]) => JSON.stringify(n);
const INDEX = holes(Array.from({ length: 18 }, (_, i) => i + 1));
const YARDS = holes(new Array(18).fill(380));
/** The card an import stores when its source listed pars and no stroke index. */
const NO_INDEX = { pars: holes(PAR_73), yards: YARDS, strokeIndex: holes(new Array(18).fill(0)), source: "imported" };
const NO_CARD = { pars: "", yards: "", strokeIndex: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const f = {} as { org: string; home: string; away: string; bare: string; pars: string };
let made = 0;

interface Asked {
  status?: string;
  shape?: string;
  format?: string;
  basis?: string;
  type?: string;
  holes?: number;
  /** Where the round is before the press; the tournament's own course is `home` unless `home` names another. */
  on?: string | null;
  home?: string;
}

/** A tournament of its own for one case, with one round, and its secretary looking at it. */
async function tournament(over: Asked = {}): Promise<{ event: string; stage: string }> {
  made += 1;
  const home = over.home ?? f.home;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} medal ${made} ${RUN}`, status: over.status ?? "live", shape: over.shape ?? "single", format: "stroke",
      formationRule: "balanced", dates: "", course: `${TAG} home`, city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), courseId: home, teePolicy: "own",
    },
  });
  for (const courseId of new Set([home, ...(over.on ? [over.on] : [])])) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id, position: 0, type: over.type ?? "Stroke Play Round", format: over.format ?? "Stroke Play", holes: over.holes ?? 18,
      scoringBasis: over.basis ?? "net", playedOn: "2031-05-03", nine: "full", courseId: over.on ?? null,
    },
  });
  session.current = { email: `${TAG}-sec-${RUN}@example.invalid`, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, stage: stage.id };
}

const round = (id: string) =>
  prisma.stage.findUniqueOrThrow({ where: { id }, select: { courseId: true, format: true, scoringBasis: true, nine: true, playedOn: true } });
const attached = (eventId: string, courseId: string) => prisma.eventCourse.count({ where: { eventId, courseId } });

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } });
  const course = async (name: string, card: { pars: string; yards: string; strokeIndex: string; source?: string }) =>
    (await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} ${name}`, city: "", ...card } })).id;
  f.org = org.id;
  f.home = await course("home", { pars: holes(PAR_70), yards: YARDS, strokeIndex: INDEX });
  f.away = await course("away", { pars: holes(PAR_73), yards: YARDS, strokeIndex: INDEX });
  f.bare = await course("bare", NO_CARD);
  f.pars = await course("pars only", NO_INDEX);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a published tournament's round is moved", () => {
  it("the fixture is the worked example: home par 70, away par 73", () => {
    const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
    expect([PAR_70.length, PAR_73.length]).toEqual([18, 18]);
    expect([90 - sum(PAR_73), 90 - sum(PAR_70)]).toEqual([17, 20]);
  });

  it("from Score entry: refused where the course has no card, and nothing is written", async () => {
    const t = await tournament();
    const answer = await setStageCourse(t.stage, f.bare);
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("Round 1 stays where it is");
    expect(answer.error).toContain(`${TAG} bare has no course card`);
    expect((await round(t.stage)).courseId).toBeNull();
    // Nor is the course left among the tournament's own.
    expect(await attached(t.event, f.bare)).toBe(0);
    // CONTROL: the par 73 with its card saved is taken by the same press.
    expect(await setStageCourse(t.stage, f.away)).toMatchObject({ ok: true });
    expect((await round(t.stage)).courseId).toBe(f.away);
  });

  it("from Rounds & formats: refused, and the day sent with it is not written either", async () => {
    const t = await tournament();
    const answer = await saveRound(t.stage, { playedOn: "2031-05-04", course: { courseId: f.bare } });
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain(`${TAG} bare has no course card`);
    expect(await round(t.stage)).toMatchObject({ courseId: null, playedOn: "2031-05-03" });
    expect(await attached(t.event, f.bare)).toBe(0);
    expect(await saveRound(t.stage, { playedOn: "2031-05-04", course: { courseId: f.away } })).toMatchObject({ ok: true });
    expect(await round(t.stage)).toMatchObject({ courseId: f.away, playedOn: "2031-05-04" });
  });

  it("a card with pars and no stroke index takes a gross round and not a net one", async () => {
    const net = await tournament({ basis: "net" });
    const answer = await setStageCourse(net.stage, f.pars);
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain(`${TAG} pars only has no course card its format can score against`);
    expect((await round(net.stage)).courseId).toBeNull();
    const gross = await tournament({ basis: "gross" });
    expect(await setStageCourse(gross.stage, f.pars)).toMatchObject({ ok: true });
    expect((await round(gross.stage)).courseId).toBe(f.pars);
  });

  it("a format changed in the same save is the one asked about", async () => {
    // Gross stroke play could go there; Stableford is played off handicap, and the strokes have nowhere to fall.
    const t = await tournament({ basis: "gross" });
    const answer = await saveRound(t.stage, { format: "Stableford", course: { courseId: f.pars } });
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("has no course card its format can score against");
    expect(await round(t.stage)).toMatchObject({ courseId: null, format: "Stroke Play", scoringBasis: "gross" });
    // CONTROL: the same save to the course with a whole card.
    expect(await saveRound(t.stage, { format: "Stableford", course: { courseId: f.away } })).toMatchObject({ ok: true });
    expect(await round(t.stage)).toMatchObject({ courseId: f.away, format: "Stableford" });
  });

  it("a move back to the tournament's own course is asked too, where that has no card", async () => {
    const t = await tournament({ home: f.bare, on: f.away });
    const answer = await setStageCourse(t.stage, f.bare);
    expect(answer.ok).toBe(false);
    expect((await round(t.stage)).courseId).toBe(f.away);
  });
});

describe("CONTROLS: what is not stopped", () => {
  it("gross match play needs no card, so it goes anywhere", async () => {
    const t = await tournament({ type: "Round Robin", format: "Match Play", basis: "gross" });
    expect(await setStageCourse(t.stage, f.bare)).toMatchObject({ ok: true });
    expect((await round(t.stage)).courseId).toBe(f.bare);
  });

  it("a draft may be moved first and given its card after: publishing stops it", async () => {
    const t = await tournament({ status: "draft" });
    expect(await setStageCourse(t.stage, f.bare)).toMatchObject({ ok: true });
    expect((await round(t.stage)).courseId).toBe(f.bare);
  });

  it("a round already on such a course may have its nine set: that is not a move", async () => {
    const t = await tournament({ on: f.bare, holes: 9 });
    expect(await setStageCourse(t.stage, f.bare, "back")).toMatchObject({ ok: true });
    expect(await round(t.stage)).toMatchObject({ courseId: f.bare, nine: "back" });
  });

  it("a casual round takes its home with it, so there is no other card to score it on", async () => {
    const t = await tournament({ shape: "match" });
    expect(await setStageCourse(t.stage, f.bare)).toMatchObject({ ok: true });
    expect((await round(t.stage)).courseId).toBe(f.bare);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).courseId).toBe(f.bare);
  });
});
