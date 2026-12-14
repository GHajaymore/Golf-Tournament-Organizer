import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * ONE SAVE FOR A ROUND, against real rows (RD-08, `saveRound`): what only the database can answer.
 *
 *   - its format, holes, course, tees and day are written together;
 *   - one part refused writes NO part: a scored round's new format does not move its day;
 *   - a payload that cannot be read, another event's round and a player's press write nothing.
 *
 * The rows are read afterwards, not only the answer. They are this file's own, under `zz-saveround`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/save-round.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveRound } = await import("@/app/actions/rounds");

const prisma = new PrismaClient();
const TAG = "zz-saveround";
const RUN = randomBytes(4).toString("hex");
const CARD = {
  pars: JSON.stringify([4, 4, 3, 5, 4, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5]),
  yards: JSON.stringify(new Array(18).fill(380)),
  strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
};
const MEDAL = { type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2031-05-03", nine: "full", teeId: null as string | null };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function club(who: string) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${who}`, kind: "club" } });
  const course = await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} ${who} links`, city: "", ...CARD } });
  const white = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 72.4, slopeRating: 131, par: 72, position: 0 } });
  const yellow = await prisma.tee.create({ data: { courseId: course.id, name: "Yellow", gender: "any", courseRating: 69, slopeRating: 120, par: 72, position: 1 } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} ${who} medal ${RUN}`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced", dates: "", course: course.name, city: "", address: "",
      regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), courseId: course.id, defaultTeeId: white.id, teePolicy: "own",
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const round = (position: number) => prisma.stage.create({ data: { eventId: event.id, position, ...MEDAL } as never });
  return { org: org.id, event: event.id, course: course.id, yellow: yellow.id, scored: (await round(0)).id, open: (await round(1)).id };
}

const f = {} as { mine: Awaited<ReturnType<typeof club>>; theirs: Awaited<ReturnType<typeof club>> };
beforeAll(async () => {
  await cleanup();
  f.mine = await club("mine");
  f.theirs = await club("theirs");
  const player = await prisma.player.create({ data: { eventId: f.mine.event, name: `${TAG} Ottoline Brack`, email: `${TAG}-p-${RUN}@example.invalid`, handicap: 12.4, handicapType: "18", seed: 1, status: "confirmed" } });
  await prisma.scorecard.create({ data: { eventId: f.mine.event, stageId: f.mine.scored, playerId: player.id, strokes: JSON.stringify(new Array(18).fill(5)), status: "entered" } });
});
beforeEach(() => {
  session.current = { email: `${TAG}-sec-${RUN}@example.invalid`, name: `${TAG} secretary`, eventId: f.mine.event, role: "admin", viewRole: "admin" };
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const kept = (id: string) => prisma.stage.findUniqueOrThrow({ where: { id }, select: { format: true, holes: true, playedOn: true, nine: true, teeId: true } });
const AS_MADE = { format: MEDAL.format, holes: MEDAL.holes, playedOn: MEDAL.playedOn, nine: MEDAL.nine, teeId: MEDAL.teeId };

describe("one save for a round, on real rows", () => {
  it("a refused format leaves the day as it was: all or nothing", async () => {
    const answer = await saveRound(f.mine.scored, { format: "Stableford", playedOn: "2031-05-07" });
    expect(answer.ok).toBe(false);
    expect(answer.error).toBeTruthy();
    expect(answer.error, "part of it was written first").not.toContain("Part of this round was saved");
    expect(await kept(f.mine.scored)).toEqual(AS_MADE);
    // CONTROL: the day alone is hers to move, scores or none.
    expect(await saveRound(f.mine.scored, { playedOn: "2031-05-04" })).toMatchObject({ ok: true });
    expect((await kept(f.mine.scored)).playedOn).toBe("2031-05-04");
  });

  it("a refused day leaves the format as it was: every door is asked before anything is written", async () => {
    // On the free plan's terms a tournament's rounds fall within seven days of each other.
    const par = await club("par");
    await prisma.subscription.create({ data: { organizationId: par.org, plan: "free", planTermsApply: true } });
    session.current = { ...(session.current as Session), eventId: par.event };
    const answer = await saveRound(par.open, { format: "Stableford", holes: 9, playedOn: "2031-06-28" });
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("within 7 days");
    expect(answer.error, "part of it was written first").not.toContain("Part of this round was saved");
    expect(await kept(par.open)).toEqual(AS_MADE);
    // CONTROL: the same change on a day inside the week is kept whole.
    expect(await saveRound(par.open, { format: "Stableford", holes: 9, playedOn: "2031-05-07" })).toMatchObject({ ok: true });
    expect(await kept(par.open)).toEqual({ ...AS_MADE, format: "Stableford", holes: 9, playedOn: "2031-05-07" });
  });

  it("what cannot be read, another event's round and another club's course write nothing", async () => {
    for (const sent of [null, "x", { format: "Croquet" }, { holes: 12 }, { playedOn: "tomorrow" }, { course: { courseId: 4, nine: "back" } }, { course: { courseId: null, nine: "middle" } }]) {
      expect((await saveRound(f.mine.open, sent as never)).ok, JSON.stringify(sent)).toBe(false);
    }
    expect(await saveRound(f.theirs.open, { playedOn: "2031-05-07" })).toEqual({ ok: false, error: "That round isn’t in this tournament." });
    expect((await saveRound(f.mine.open, { course: { courseId: f.theirs.course, nine: "full" } })).ok).toBe(false);
    expect(await kept(f.mine.open)).toEqual(AS_MADE);
    expect(await kept(f.theirs.open)).toEqual(AS_MADE);
  });

  it("a player's press is refused, and an assistant's is not", async () => {
    session.current = { ...(session.current as Session), role: "player", viewRole: "player" };
    await expect(saveRound(f.mine.open, { playedOn: "2031-05-07" })).rejects.toThrow(/organizer or assistant/);
    expect(await kept(f.mine.open)).toEqual(AS_MADE);
    session.current = { ...(session.current as Session), role: "assistant", viewRole: "assistant" };
    expect(await saveRound(f.mine.open, { playedOn: "2031-05-05" })).toMatchObject({ ok: true });
    expect((await kept(f.mine.open)).playedOn).toBe("2031-05-05");
  });

  it("the format, nine holes, the back nine, its tees and the day are kept together", async () => {
    const answer = await saveRound(f.mine.open, { format: "Stableford", holes: 9, playedOn: "2031-05-06", course: { courseId: f.mine.course, nine: "back", teeId: f.mine.yellow } });
    expect(answer).toMatchObject({ ok: true });
    expect(await kept(f.mine.open)).toEqual({ format: "Stableford", holes: 9, playedOn: "2031-05-06", nine: "back", teeId: f.mine.yellow });
  });
});
