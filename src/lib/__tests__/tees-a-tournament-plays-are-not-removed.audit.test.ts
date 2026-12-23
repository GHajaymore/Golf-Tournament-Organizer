import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { roundsPlayedOff } from "@/lib/domain/course-after-scores-words";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (round E, the tees group): H13-12 "Tees a tournament is playing can be removed",
 * on real rows, through the press a secretary makes (`deleteTee`, the tee list's Remove).
 *
 * Every link to a set empties itself when the set is deleted (`onDelete: SetNull`), so removing the White that a live
 * tournament plays from moves its next round, silently, to whatever set comes next. The question before it says only
 * that a tee reference is cleared.
 *
 * The cure (PE build note, pe-review-1830-1831 PR 2): REFUSE while a tournament that is published and not completed
 * names the set, at any of its levels (`Event.defaultTeeId`, and `teeId` on `Stage`, `Match`, `Group`, `Player`), or
 * plays from it through the fallback once scores are in; say the tournament's name and what to do. An unused set still goes.
 * The Golf Product Lead, 22 Dec (golf-ruling-tees-round-e, 2), widened it: refused for a tournament in ANY state, draft,
 * live or completed, that names the set on any of the five links, or that is published or completed and priced off it
 * by the fallback. A draft reaching it only by the fallback does not hold it, nor does `Course.standingTeeId` alone.
 * The words are ruled: "<tournament> is set to play off these tees, so they cannot be removed. Choose other tees for
 * <tournament> first." (not yet played) and "Round 1 of <tournament> was played off these tees, so they cannot be
 * removed. You can rename them." (played). Where the link is lower than the tournament, the "set to play" sentence names
 * what holds the set: "Round 2 of <tournament> ...", "A match in Round 2 of <tournament> ..." (22 Dec, D12 and D12b).
 *
 * AMENDED by the Golf Product Lead, 23 Dec (golf-ruling-remove-tees): a set SCORED off is refused in #1881's sentence
 * (`roundsPlayedOff` / `matchesPlayedOff`), said first where it is also named; the "played" sentence above is retired. A
 * COMPLETED tournament holds only a set scored off it, so a set it merely names goes (R1). Scored and named, the scored
 * sentence only (R4).
 *
 * By hand, Rules of Handicapping 6.1a, the card's par 71, 100%, Dan 12.4:
 *   off White 70.1 / 125: 1550.0 / 113 = 13.717; - 0.9 = 12.817  ->  13
 *   off Blue  73.5 / 139: 1723.6 / 113 = 15.253; + 2.5 = 17.753  ->  18   (where the removal moves him)
 *
 * Rows are this file's, under `zz-tees-in-play`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/tees-a-tournament-plays-are-not-removed.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { deleteTee } = await import("@/app/actions/courses");
const { loadEventState } = await import("@/lib/services/tournament");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");

const prisma = new PrismaClient();
const TAG = "zz-tees-in-play";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);
const OFF_WHITE = byTheRule(124, 701, 125, CARD_PAR);
const OFF_BLUE = byTheRule(124, 735, 139, CARD_PAR);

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
  course: string;
  event: string;
  one: string;
  two: string;
  dan: string;
  white: string;
  blue: string;
  gold: string;
}

/**
 * A live two-day medal at one course: White first, Blue second, Gold third and played by nobody. Dan 12.4 is the field.
 * `tees` says which set the tournament names (none: the fallback, White). `roundTwo` makes the second day a round of
 * matches, or leaves it out ("none": a one-day medal, `two` is then ""). `draft`: the tournament is not yet published.
 */
async function medal(over: { tees?: "white" | "blue" | "none"; roundTwo?: "matches" | "none"; draft?: boolean } = {}): Promise<Made> {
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
  const tees = over.tees ?? "white";
  const name = `${TAG} spring medal ${made} ${RUN}`;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name, status: over.draft ? "draft" : "live", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), courseId: course.id, teePolicy: "own",
      defaultTeeId: tees === "white" ? white.id : tees === "blue" ? blue.id : null,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  const round = (position: number, matches: boolean) =>
    prisma.stage.create({
      data: {
        eventId: event.id, position, type: matches ? "Round Robin" : "Stroke Play Round", format: matches ? "Match Play" : "Stroke Play",
        holes: 18, scoringBasis: "net", handicapAllowance: 100,
      },
    });
  const one = await round(0, false);
  const two = over.roundTwo === "none" ? null : await round(1, over.roundTwo === "matches");
  const dan = await prisma.player.create({
    data: { eventId: event.id, name: `${TAG} Dan`, email: `${TAG}-dan-${made}-${RUN}@example.invalid`, seed: 1, status: "confirmed", handicap: 12.4, gender: "M" },
  });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { name, course: course.id, event: event.id, one: one.id, two: two?.id ?? "", dan: dan.id, white: white.id, blue: blue.id, gold: gold.id };
}

/** Day one is in: Dan's card, and the round frozen at it, as the save door does. */
async function dayOneIn(t: Made) {
  await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.one, playerId: t.dan, strokes: JSON.stringify(new Array(18).fill(5)) } });
  await freezeRoundHandicaps(t.event, t.one);
}

const dayTwo = async (t: Made) => (await loadEventState(t.event))!.strokeHandicapFor(t.dan, t.two);
const stillThere = async (id: string) => (await prisma.tee.count({ where: { id } })) === 1;

/**
 * The refusal the cure owes: not done, the set still there, the tournament named in it, and day two still off White.
 * `words`: the ruled sentence, where the row pins it (the Golf Product Lead, 22 Dec, 2).
 */
async function refusedAndUnmoved(t: Made, read: () => Promise<number> = () => dayTwo(t), words?: string) {
  expect(await read(), "the fixture: day two is off White before the press").toBe(OFF_WHITE);
  const res = await deleteTee(t.white);
  expect(res.ok, "White was removed from under a tournament that plays from it").toBe(false);
  expect(res.error ?? "", "the refusal names the tournament").toContain(t.name);
  if (words !== undefined) expect(res.error).toBe(words);
  expect(await stillThere(t.white)).toBe(true);
  expect(await read(), `day two moved off White (${OFF_WHITE}) to Blue (${OFF_BLUE})`).toBe(OFF_WHITE);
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
  it("Dan 12.4 is 13 off White and 18 off Blue, on a par-71 card", () => {
    expect(CARD_PAR).toBe(71);
    expect([OFF_WHITE, OFF_BLUE]).toEqual([13, 18]);
    expect(Math.abs((12.4 * 139) / 113 + (73.5 - 71) - 17.753)).toBeLessThan(0.001);
  });
});

describe("H13-12: a set a live tournament plays from is not removed", () => {
  it("the tournament's own tees, day one in: refused, and day two stays off White", async () => {
    const t = await medal();
    await dayOneIn(t);
    await refusedAndUnmoved(t);
  });

  it("the tees nobody chose but the field plays from (the first by position), day one in: refused", async () => {
    const t = await medal({ tees: "none" });
    await dayOneIn(t);
    await refusedAndUnmoved(t);
  });

  it("a round's own tees: refused", async () => {
    const t = await medal({ tees: "blue" });
    await prisma.stage.update({ where: { id: t.two }, data: { teeId: t.white } });
    await refusedAndUnmoved(t);
  });

  it("a flight's tees: refused", async () => {
    const t = await medal({ tees: "blue" });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} seniors`, position: 0, teeId: t.white } });
    await prisma.player.update({ where: { id: t.dan }, data: { groupId: flight.id } });
    await refusedAndUnmoved(t);
  });

  it("one player's tees, set by the organizer: refused", async () => {
    const t = await medal({ tees: "blue" });
    await prisma.player.update({ where: { id: t.dan }, data: { teeId: t.white } });
    await refusedAndUnmoved(t);
  });

  it("a match's tees: refused", async () => {
    const t = await medal({ tees: "blue", roundTwo: "matches" });
    const eli = await prisma.player.create({
      data: { eventId: t.event, name: `${TAG} Eli`, email: `${TAG}-eli-${made}-${RUN}@example.invalid`, seed: 2, status: "confirmed", handicap: 20.6, gender: "M" },
    });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
    const m = await prisma.match.create({
      data: { eventId: t.event, stageId: t.two, groupId: flight.id, round: 1, playerAId: t.dan, playerBId: eli.id, holes: "[]", teeId: t.white },
    });
    await refusedAndUnmoved(t, async () => (await loadEventState(t.event))!.matchHandicapFor(t.dan, m.id));
  });

  it("CONTROL: a set nobody plays from (Gold) is removed, and nobody's strokes move", async () => {
    const t = await medal();
    await dayOneIn(t);
    const res = await deleteTee(t.gold);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await stillThere(t.gold)).toBe(false);
    expect(await dayTwo(t)).toBe(OFF_WHITE);
  });
});

describe("H13-12, every state (the Golf Product Lead, 22 Dec, amended 23 Dec): a draft holds the set it names, a completed tournament only the set scored off it", () => {
  it("a DRAFT names White, no scores: refused, 'is set to play off these tees', naming the draft, White stays", async () => {
    const t = await medal({ draft: true });
    await refusedAndUnmoved(
      t,
      () => dayTwo(t),
      `${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for ${t.name} first.`,
    );
  });

  it("a COMPLETED tournament played off White: refused in #1881's scored sentence, 'Round 1 of ... was played off White', naming it", async () => {
    const t = await medal({ roundTwo: "none" });
    await dayOneIn(t);
    await prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
    await refusedAndUnmoved(
      t,
      async () => (await loadEventState(t.event))!.strokeHandicapFor(t.dan, t.one),
      roundsPlayedOff(1, { round: "Round 1", tournament: t.name }, "White"),
    );
  });

  it("R1 (23 Dec): a COMPLETED tournament names White, nobody scored off it (day one in off Blue): White goes, and Dan's 18 off Blue does not move", async () => {
    const t = await medal({ roundTwo: "none" });
    await prisma.stage.update({ where: { id: t.one }, data: { teeId: t.blue } });
    await dayOneIn(t);
    await prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
    const dayOne = async () => (await loadEventState(t.event))!.strokeHandicapFor(t.dan, t.one);
    const named = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { defaultTeeId: true } });
    expect({ named: named.defaultTeeId, dayOne: await dayOne() }, "the fixture: the tournament names White, day one is in off Blue").toEqual({ named: t.white, dayOne: OFF_BLUE });
    const res = await deleteTee(t.white);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await stillThere(t.white)).toBe(false);
    expect(await dayOne(), `Dan moved off Blue (${OFF_BLUE})`).toBe(OFF_BLUE);
  });

  it("R4 (23 Dec): scored AND named, live, day one in off White and day two names White: the scored sentence only, never 'is set to play'", async () => {
    const t = await medal();
    await dayOneIn(t);
    await prisma.stage.update({ where: { id: t.two }, data: { teeId: t.white } });
    await refusedAndUnmoved(t, () => dayTwo(t), roundsPlayedOff(1, { round: "Round 1", tournament: t.name }, "White"));
  });

  /**
   * D12 (second read of the ruling, 22 Dec, correction 2): the "played" sentence only where a scored round, match or
   * card actually used this set. A live tournament on Blue has day one in OFF BLUE; White is named only by something
   * not yet played. "Round 1 ... was played off these tees ... You can rename them" would be untrue and hide the cure.
   * The Golf Product Lead, 22 Dec ("N6f and 4(a)", D12 and D12b): the "set to play" sentence names the thing that holds
   * the set, because the link is lower than the tournament and its tees show Blue with nothing to change:
   *   a round: "Round 2 of <name> is set to play off these tees, so they cannot be removed. Choose other tees for Round 2 first."
   *   a match: "A match in Round 2 of <name> is set to play off these tees, so they cannot be removed. Choose other tees for that match first."
   */
  const roundSetToPlay = (t: Made) =>
    `Round 2 of ${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for Round 2 first.`;
  const matchSetToPlay = (t: Made) =>
    `A match in Round 2 of ${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for that match first.`;
  const dayOneOffBlue = async (t: Made) => {
    await dayOneIn(t);
    expect(await (await loadEventState(t.event))!.strokeHandicapFor(t.dan, t.one), "the fixture: day one is in off Blue").toBe(OFF_BLUE);
  };

  it("D12: live on Blue, day one in off Blue, White named only by day two (not yet played): refused, 'Round 2 of ... is set to play off these tees', never 'was played'", async () => {
    const t = await medal({ tees: "blue" });
    await dayOneOffBlue(t);
    await prisma.stage.update({ where: { id: t.two }, data: { teeId: t.white } });
    await refusedAndUnmoved(t, () => dayTwo(t), roundSetToPlay(t));
  });

  it("D12b: live on Blue, day one in off Blue, White named only by a match still to play: refused, 'A match in Round 2 of ... is set to play off these tees', never 'was played'", async () => {
    const t = await medal({ tees: "blue", roundTwo: "matches" });
    await dayOneOffBlue(t);
    const eli = await prisma.player.create({
      data: { eventId: t.event, name: `${TAG} Eli`, email: `${TAG}-eli-${made}-${RUN}@example.invalid`, seed: 2, status: "confirmed", handicap: 20.6, gender: "M" },
    });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
    const m = await prisma.match.create({
      data: { eventId: t.event, stageId: t.two, groupId: flight.id, round: 1, playerAId: t.dan, playerBId: eli.id, holes: "[]", teeId: t.white },
    });
    await refusedAndUnmoved(t, async () => (await loadEventState(t.event))!.matchHandicapFor(t.dan, m.id), matchSetToPlay(t));
  });

  it("CONTROL: a draft reaching White only by the fallback (nobody chose, nothing priced): removed", async () => {
    const t = await medal({ tees: "none", draft: true });
    expect(await dayTwo(t), "the fixture: the fallback is White").toBe(OFF_WHITE);
    const res = await deleteTee(t.white);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await stillThere(t.white)).toBe(false);
  });

  it("CONTROL: White is only the course's standard tees (the tournament plays Blue): removed, the standard emptied, nobody's strokes move", async () => {
    const t = await medal({ tees: "blue" });
    await prisma.course.update({ where: { id: t.course }, data: { standingTeeId: t.white } });
    await dayOneIn(t);
    const dayOne = async () => (await loadEventState(t.event))!.strokeHandicapFor(t.dan, t.one);
    expect([await dayOne(), await dayTwo(t)], "the fixture: both days off Blue").toEqual([OFF_BLUE, OFF_BLUE]);
    const res = await deleteTee(t.white);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await stillThere(t.white)).toBe(false);
    expect((await prisma.course.findUniqueOrThrow({ where: { id: t.course }, select: { standingTeeId: true } })).standingTeeId).toBeNull();
    expect([await dayOne(), await dayTwo(t)]).toEqual([OFF_BLUE, OFF_BLUE]);
  });
});
