import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * ONE SAVE FOR A ROUND, against real rows (RD-08, `saveRound`): what only the database can answer.
 *
 *   - its format, holes, course, tees and day are written together, and a part nobody changed keeps what it had;
 *   - one part refused writes NO part: a scored round's new format does not move its day, a course of another club or the tees
 *     of another course leave the format alone, and so does a pair recorded as not turning up for one of a session's matches;
 *   - its Skins games go with its holes and its nine, as they do from each of those controls, and what they play now is said;
 *   - a write that fails half way puts back what was written before it;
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

/** The database goes away once the round's course has been written: the parts written before it go back with it. */
const fault = { on: false };
vi.mock("@/lib/services/round-venue", async (original) => {
  const real = await original<typeof import("@/lib/services/round-venue")>();
  return {
    ...real,
    writeRoundVenue: async (...a: Parameters<typeof real.writeRoundVenue>) => {
      const answer = await real.writeRoundVenue(...a);
      if (fault.on) throw new Error("zz the database went away");
      return answer;
    },
  };
});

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
  // Also in this club's library, and not on the tournament yet.
  const away = await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} ${who} heath`, city: "", ...CARD } });
  const blue = await prisma.tee.create({ data: { courseId: away.id, name: "Blue", gender: "any", courseRating: 73.1, slopeRating: 135, par: 72, position: 0 } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} ${who} medal ${RUN}`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced", dates: "", course: course.name, city: "", address: "",
      regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), courseId: course.id, defaultTeeId: white.id, teePolicy: "own",
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const round = (position: number) => prisma.stage.create({ data: { eventId: event.id, position, ...MEDAL } as never });
  return { org: org.id, event: event.id, course: course.id, yellow: yellow.id, away: away.id, blue: blue.id, scored: (await round(0)).id, open: (await round(1)).id };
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
  fault.on = false;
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
const courseOf = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id } })).courseId;
/** A club of its own for one test, with its event on the screen. */
async function at(who: string) {
  const own = await club(who);
  session.current = { ...(session.current as Session), eventId: own.event };
  return own;
}
const AS_MADE = { format: MEDAL.format, holes: MEDAL.holes, playedOn: MEDAL.playedOn, nine: MEDAL.nine, teeId: MEDAL.teeId };

describe("one save for a round, on real rows", () => {
  it("a refused format leaves the day as it was: all or nothing", async () => {
    const answer = await saveRound(f.mine.scored, { format: "Stableford", playedOn: "2031-05-07" });
    expect(answer.ok).toBe(false);
    expect(answer.error).toBeTruthy();
    expect(await kept(f.mine.scored)).toEqual(AS_MADE);
    // CONTROL: the day alone is hers to move, scores or none.
    expect(await saveRound(f.mine.scored, { playedOn: "2031-05-04" })).toMatchObject({ ok: true });
    expect((await kept(f.mine.scored)).playedOn).toBe("2031-05-04");
  });

  it("a refused day leaves the format as it was: every door is asked before anything is written", async () => {
    // On the free plan's terms a tournament's rounds fall within seven days of each other.
    const par = await at("par");
    await prisma.subscription.create({ data: { organizationId: par.org, plan: "free", planTermsApply: true } });
    const answer = await saveRound(par.open, { format: "Stableford", holes: 9, playedOn: "2031-06-28" });
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("within 7 days");
    expect(await kept(par.open)).toEqual(AS_MADE);
    // CONTROL: the same change on a day inside the week is kept whole.
    expect(await saveRound(par.open, { format: "Stableford", holes: 9, playedOn: "2031-05-07" })).toMatchObject({ ok: true });
    expect(await kept(par.open)).toEqual({ ...AS_MADE, format: "Stableford", holes: 9, playedOn: "2031-05-07" });
  });

  it("another club's course leaves the new format and the new holes unwritten", async () => {
    const own = await at("library");
    expect(await saveRound(own.open, { format: "Stableford", holes: 9, course: { courseId: f.theirs.course } })).toEqual({ ok: false, error: "That course isn't in this club's library." });
    expect(await kept(own.open)).toEqual(AS_MADE);
    expect(await courseOf(own.open)).toBeNull();
    // CONTROL: the same change at a course of this club's library is kept whole, and the tournament has the course.
    expect(await saveRound(own.open, { format: "Stableford", holes: 9, course: { courseId: own.away } })).toMatchObject({ ok: true });
    expect(await kept(own.open)).toEqual({ ...AS_MADE, format: "Stableford", holes: 9 });
    expect(await courseOf(own.open)).toBe(own.away);
    expect(await prisma.eventCourse.count({ where: { eventId: own.event, courseId: own.away } })).toBe(1);
  });

  it("the tees of another course leave the new format unwritten", async () => {
    const own = await at("tees");
    expect(await saveRound(own.open, { format: "Stableford", course: { courseId: own.course, teeId: own.blue } })).toEqual({ ok: false, error: "Those tees aren't on that course." });
    expect(await kept(own.open)).toEqual(AS_MADE);
    // CONTROL: the same tees, with the course they are on.
    expect(await saveRound(own.open, { format: "Stableford", course: { courseId: own.away, teeId: own.blue } })).toMatchObject({ ok: true });
    expect(await kept(own.open)).toEqual({ ...AS_MADE, format: "Stableford", teeId: own.blue });
  });

  it("a pair recorded as not turning up leaves a session's new format and its day unwritten, beside its holes", async () => {
    const own = await at("session");
    const stageId = (await prisma.stage.create({ data: { eventId: own.event, position: 2, ...MEDAL, type: "Team Session", format: "Four-Ball" } as never })).id;
    const team = async (name: string, position: number) => {
      const group = await prisma.group.create({ data: { eventId: own.event, name: `${TAG} ${name}`, position } });
      const player = await prisma.player.create({ data: { eventId: own.event, name: `${TAG} ${name} captain`, email: `${TAG}-${name}-${RUN}@example.invalid`, handicap: 9.1, handicapType: "18", seed: position + 1, status: "confirmed", groupId: group.id } });
      return { group: group.id, player: player.id };
    };
    const [oaks, pines] = [await team("oaks", 0), await team("pines", 1)];
    const blank = { eventId: own.event, stageId, groupId: oaks.group, playerAId: oaks.player, playerBId: pines.player, holes: JSON.stringify(new Array(18).fill(null)) };
    const match = await prisma.match.create({ data: { ...blank, round: 1, absentSide: "both" } });
    await prisma.match.create({ data: { ...blank, round: 2 } });
    const change = { format: "Foursomes", holes: 9 as const, playedOn: "2031-05-08" };
    const answer = await saveRound(stageId, change);
    expect(answer.ok).toBe(false);
    expect(answer.error).toContain("not turning up");
    expect(await kept(stageId)).toEqual({ ...AS_MADE, format: "Four-Ball" });
    // CONTROL: put back, the session and its match are changed together.
    await prisma.match.update({ where: { id: match.id }, data: { absentSide: "" } });
    expect(await saveRound(stageId, change)).toMatchObject({ ok: true });
    expect(await kept(stageId)).toEqual({ ...AS_MADE, ...change });
    expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes)).toHaveLength(9);

    // Singles cannot play a pairs' lineup: a yes given for one match does not clear two, and the holes sent beside it wait too.
    expect(await saveRound(stageId, { format: "Match Play", holes: 18 }, 1)).toMatchObject({ ok: false, needsConfirm: true, matches: 2 });
    expect(await kept(stageId)).toEqual({ ...AS_MADE, ...change });
    expect(await prisma.match.count({ where: { stageId } })).toBe(2);
    expect(await saveRound(stageId, { format: "Match Play", holes: 18 }, 2)).toMatchObject({ ok: true });
    expect(await kept(stageId)).toEqual({ ...AS_MADE, ...change, format: "Match Play", holes: 18 });
    expect(await prisma.match.count({ where: { stageId } })).toBe(0);
  });

  it("a write that fails half way puts back every part written before it", async () => {
    const own = await at("fault");
    const change = { format: "Stableford", holes: 9 as const, playedOn: "2031-05-08", course: { courseId: own.away, teeId: own.blue } };
    fault.on = true;
    await expect(saveRound(own.open, change)).rejects.toThrow("the database went away");
    expect(await kept(own.open)).toEqual(AS_MADE);
    expect(await courseOf(own.open)).toBeNull();
    expect(await prisma.eventCourse.count({ where: { eventId: own.event, courseId: own.away } }), "the course stayed on the tournament").toBe(0);
    // CONTROL: the same press, the database there.
    fault.on = false;
    expect(await saveRound(own.open, change)).toMatchObject({ ok: true });
    expect(await kept(own.open)).toEqual({ format: "Stableford", holes: 9, playedOn: "2031-05-08", nine: "full", teeId: own.blue });
  });

  /** A Skins game people are in, on one nine of the round ("full": all of it). */
  const game = (eventId: string, stageId: string, scope: string) => prisma.skinsPot.create({ data: { eventId, stageId, net: true, scope, groupKey: "", buyInCents: 900 } });
  const NOT_THERE = "Front 9 Skins has no holes on the back nine. Change or remove that game first.";

  it("a round cut to nine takes the nine its Skins game is on, says so, and keeps it when its course is chosen in the same save", async () => {
    const own = await at("cut");
    await game(own.event, own.open, "back");
    const course = { courseId: own.away, teeId: own.blue };
    expect(await saveRound(own.open, { holes: 9, course })).toEqual({ ok: true, said: "This round is now the back nine, as its Skins game is." });
    expect(await kept(own.open)).toEqual({ ...AS_MADE, holes: 9, nine: "back", teeId: own.blue });
    expect(await courseOf(own.open)).toBe(own.away);
    // CONTROL: with no game on it, the same save says nothing of a nine and stores none.
    const plain = await at("cutplain");
    expect(await saveRound(plain.open, { holes: 9, course: { courseId: plain.away, teeId: plain.blue } })).toEqual({ ok: true });
    expect((await kept(plain.open)).nine).toBe("full");
  });

  it("nine holes made eighteen: its Skins game is played over all of them, and the save says so", async () => {
    const own = await at("eighteen");
    await prisma.stage.update({ where: { id: own.open }, data: { holes: 9, nine: "back" } });
    const pot = await game(own.event, own.open, "back");
    const scope = async () => (await prisma.skinsPot.findUniqueOrThrow({ where: { id: pot.id } })).scope;
    // CONTROL: another part of the round saved leaves the game on its nine, and says nothing of it.
    expect(await saveRound(own.open, { format: "Stableford" })).toEqual({ ok: true });
    expect(await scope()).toBe("back");
    expect(await saveRound(own.open, { holes: 18 })).toEqual({ ok: true, said: "Skins is now played over all 18 holes." });
    expect(await scope()).toBe("full");
  });

  it("a nine its Skins game has no holes on is refused, and the format sent with it is not written", async () => {
    const own = await at("othernine");
    await game(own.event, own.open, "front");
    // Cut to nine and put on the back in one save: the holes are what is refused.
    expect(await saveRound(own.open, { format: "Stableford", holes: 9, course: { nine: "back" } })).toEqual({ ok: false, error: NOT_THERE });
    expect(await kept(own.open)).toEqual(AS_MADE);
    // CONTROL: the nine the game is on.
    expect(await saveRound(own.open, { holes: 9, course: { nine: "front" } })).toEqual({ ok: true });
    expect(await kept(own.open)).toEqual({ ...AS_MADE, holes: 9, nine: "front" });
    // And the nine-hole round moved to the other nine: its venue is what is refused.
    expect(await saveRound(own.open, { format: "Stableford", course: { nine: "back" } })).toEqual({ ok: false, error: NOT_THERE });
    expect(await kept(own.open)).toEqual({ ...AS_MADE, holes: 9, nine: "front" });
  });

  it("a round stored on the back is cut to the nine she picks in the same save, where its game is", async () => {
    const own = await at("picked");
    await prisma.stage.update({ where: { id: own.open }, data: { nine: "back" } });
    await game(own.event, own.open, "front");
    // CONTROL: no nine picked, and the round's own has no holes for the game.
    expect(await saveRound(own.open, { holes: 9 })).toEqual({ ok: false, error: NOT_THERE });
    expect(await saveRound(own.open, { holes: 9, course: { nine: "front" } })).toEqual({ ok: true });
    expect(await kept(own.open)).toEqual({ ...AS_MADE, holes: 9, nine: "front" });
  });

  it("a nine sent alone keeps the course and the tees a colleague has just chosen", async () => {
    const own = await at("two");
    expect(await saveRound(own.open, { holes: 9, course: { courseId: own.away, teeId: own.blue, nine: "front" } })).toMatchObject({ ok: true });
    expect(await saveRound(own.open, { course: { nine: "back" } })).toMatchObject({ ok: true });
    expect(await kept(own.open)).toEqual({ ...AS_MADE, holes: 9, nine: "back", teeId: own.blue });
    expect(await courseOf(own.open)).toBe(own.away);
  });

  it("what cannot be read, another event's round and another club's course write nothing", async () => {
    for (const sent of [null, "x", { format: "Croquet" }, { holes: 12 }, { playedOn: "tomorrow" }, { course: { courseId: 4, nine: "back" } }, { course: { courseId: null, nine: "middle" } }, { course: {} }, { course: { nine: "back", teeId: "x" } }]) {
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
