import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * WHICH COURSE, CARD AND TEES A ROUND HAS, AND NOTHING SCORED UNTIL IT HAS ONE (piece 1 of the course design, 19 Dec 2026), on
 * real rows: every place a course can be set, for a round of cards and a round of matches, read as the board reads it.
 *
 * BY HAND, Rules of Handicapping 6.1a: index x slope / 113 + (Course Rating - par), rounded once. Both players 20.6.
 *   first links, White 70.1 / 125, par 71     21.888   22
 *   first links, Blue 72.4 / 133, par 71      25.646   26
 *   first links, Red 68.0 / 118, par 71       18.511   19, a woman's
 *   second links, White 72.9 / 131, par 72    24.781   25
 *   second links, Blue 74.4 / 137, par 72     27.375   27
 *   nine holes: half of 22.788 + 35.05 - 35.5 = 10.944   11, and half of 23.881 + 36.45 - 36 = 12.391   12
 *   no set of tees at all                     20.6     21
 *
 * The rows are this file's own, under `zz-nocourse`, deleted in a `finally`.
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
/** The round code's session on a player's phone. */
interface Phone { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string }
const phone: { current: Phone | null } = { current: null };
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => phone.current, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setStageCourse } = await import("@/app/actions/courses");
const { savePlayMatchCard, savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");
const { applyMatchResult, importScores, importTeamScores, keepMyMatchCard, publishToPlayers, saveMatchHoles, saveMatchScorecard, saveScorecard, saveTeamScorecard } =
  await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { roundCardLines } = await import("../services/round-card-lines");
const { mayHaveNoCourseChosen, roundsStillToGetACourse, roundWithNoCourse } = await import("../services/course-not-chosen");

const prisma = new PrismaClient();
const TAG = "zz-nocourse";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const PAR_72 = new Array<number>(18).fill(4);
const INDEX = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
const YARDS = JSON.stringify(new Array<number>(18).fill(380));
const FIVES = new Array<number>(18).fill(5);
const OWN_CARD = { course: "zz typed links", customPars: JSON.stringify(PAR_71), customYards: YARDS, customStrokeIndex: INDEX };
const DONE = { ok: true, error: "" };
const REFUSED = { ok: false, error: "Round 1 has no course yet, so scores can't go in. Choose its course on Rounds & formats first." };
const PLAYER_REFUSED = {
  ok: false,
  error: "Scores can't go in yet, because no course has been chosen for Round 1. Ask the organizer to choose it. Write your scores down until then.",
};
/** The same two people, where the round has its course and that course has no card (the golf ruling, 24 Dec 2026, 3a). */
const NO_CARD = `zz-nocourse bare links has no course card with par and stroke index`;
const CARD_REFUSED = { ok: false, error: `Round 1 can't take scores yet: ${NO_CARD}. Add the card in the course library on Event details first.` };
const PLAYER_CARD_REFUSED = {
  ok: false,
  error: `Scores can't go in yet, because ${NO_CARD} for Round 1. Ask the organizer to add it. Write your scores down until then.`,
};
const HALVED = new Array<"H">(18).fill("H");

const f = {} as { org: string; first: string; second: string };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);

type TeeSet = [name: string, rating: number, slope: number, gender?: string];
/** A course whose first set nobody has rated, then the sets given. */
async function course(name: string, pars: number[], sets: TeeSet[]): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: YARDS, strokeIndex: INDEX },
  });
  const gold: TeeSet = ["Gold", 0, 0];
  for (const [position, [set, courseRating, slopeRating, gender]] of [gold, ...sets].entries()) {
    await prisma.tee.create({ data: { courseId: id, name: set, position, courseRating, slopeRating, par: total(pars), gender: gender ?? "any" } });
  }
  return id;
}
const teeOf = async (courseId: string, name: string) => (await prisma.tee.findFirstOrThrow({ where: { courseId, name } })).id;

interface Made {
  event: string;
  one: string;
  two: string;
  ann: string;
  ben: string;
}
interface Wanted {
  venues?: string[];
  event?: Record<string, unknown>;
  one?: Record<string, unknown>;
  ann?: Record<string, unknown>;
}
const MATCHES = { type: "Round Robin", format: "Match Play" };

const emailOf = (seed: number) => `${TAG}-g${seed}-${made}-${RUN}@example.invalid`;
const asSecretary = (t: { event: string }) => {
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: t.event, role: "admin", viewRole: "admin" };
};

async function tournament(want: Wanted = {}): Promise<Made> {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), ...want.event,
    },
  });
  for (const courseId of want.venues ?? [f.first, f.second]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const round = (position: number, more: Record<string, unknown> = {}) =>
    prisma.stage.create({
      data: {
        eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100,
        playedOn: `2031-05-0${position + 3}`, nine: "full", ...more,
      },
    });
  const one = await round(0, want.one);
  const two = await round(1, { courseId: (want.venues ?? [f.first])[0] ?? null });
  const golfer = async (name: string, seed: number, more: Record<string, unknown> = {}) =>
    (await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email: emailOf(seed), seed, status: "confirmed", handicap: 20.6, ...more },
    })).id;
  const ann = await golfer("Ann", 1, want.ann);
  const ben = await golfer("Ben", 2);
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  await prisma.account.create({ data: { eventId: event.id, email: emailOf(1), name: `${TAG} Ann`, role: "player" } });
  const t = { event: event.id, one: one.id, two: two.id, ann, ben };
  asSecretary(t);
  return t;
}
const asAnn = (t: { event: string }) => {
  session.current = { email: emailOf(1), name: `${TAG} Ann`, eventId: t.event, role: "player", viewRole: "player" };
};

/** A match between the two in Round 1, with what a case sets on it. */
async function match(t: Made, more: Record<string, unknown> = {}): Promise<string> {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  return (await prisma.match.create({ data: { eventId: t.event, stageId: t.one, groupId: group.id, round: 1, playerAId: t.ann, playerBId: t.ben, holes: "[]", ...more } })).id;
}

type Answer = { ok: boolean; error: string };
/** An action's answer, a thrown refusal being a refusal too. One card saved on its own is refused in `refused`, beside no conflict. */
async function press(act: () => Promise<{ ok?: boolean; error?: string; refused?: string }>): Promise<Answer> {
  try {
    const r = await act();
    const error = r.error ?? r.refused ?? "";
    return { ok: r.ok ?? !error, error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** What the board reads Round 1 off: the par of its card, and what Ann and Ben are given. */
async function read(t: Made) {
  const state = (await loadEventState(t.event))!;
  return { par: total(state.strokeCourseFor(t.one).pars), strokes: [t.ann, t.ben].map((p) => state.strokeHandicapFor(p, t.one)) };
}
const gets = async (t: Made, id: string) => (await loadEventState(t.event))!.matchHandicapFor(t.ann, id);
const statusOf = async (t: Made) => (await roundCardLines(t.event)).find((l) => l.stageId === t.one)?.status;
/** Every score the tournament holds, wherever one is kept. */
async function scores(t: Made): Promise<number> {
  const where = { eventId: t.event };
  const [cards, sideCards, matchCards, played] = await Promise.all([
    prisma.scorecard.count({ where }),
    prisma.teamScorecard.count({ where }),
    prisma.matchScorecard.count({ where }),
    prisma.match.count({ where: { ...where, holes: { not: "[]" } } }),
  ]);
  return cards + sideCards + matchCards + played;
}

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
  f.first = await course("first links", PAR_71, [["White", 70.1, 125], ["Blue", 72.4, 133], ["Red", 68, 118, "women"]]);
  f.second = await course("second links", PAR_72, [["White", 72.9, 131], ["Blue", 74.4, 137]]);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a round of cards reads the course, card and tees somebody gave it", () => {
  const states: [string, () => Promise<Wanted>, { par: number; strokes: number[] }][] = [
    ["the round names the first of two", async () => ({ one: { courseId: f.first } }), { par: 71, strokes: [22, 22] }],
    ["the round names the second of two", async () => ({ one: { courseId: f.second } }), { par: 72, strokes: [25, 25] }],
    ["the round names its tees too", async () => ({ one: { courseId: f.second, teeId: await teeOf(f.second, "Blue") } }), { par: 72, strokes: [27, 27] }],
    ["the tournament names the second, and the round follows it", async () => ({ event: { courseId: f.second } }), { par: 72, strokes: [25, 25] }],
    ["the round names the first, the tournament the second", async () => ({ event: { courseId: f.second }, one: { courseId: f.first } }), { par: 71, strokes: [22, 22] }],
    ["the tournament has one course and names none", async () => ({ venues: [f.first] }), { par: 71, strokes: [22, 22] }],
    ["a card typed for the tournament, beside its only course's tees", async () => ({ venues: [f.first], event: OWN_CARD }), { par: 71, strokes: [22, 22] }],
    ["a player is on tees of his own", async () => ({ one: { courseId: f.first }, ann: { teeId: await teeOf(f.first, "Blue") } }), { par: 71, strokes: [26, 22] }],
    ["a woman plays the ladies' set", async () => ({ one: { courseId: f.first }, ann: { gender: "female" } }), { par: 71, strokes: [19, 22] }],
    ["players choose, and there is only one course", async () => ({ venues: [f.first], event: { courseMode: "open" } }), { par: 71, strokes: [22, 22] }],
  ];
  for (const [name, want, right] of states) {
    it(`${name}: before a card is in, and after`, async () => {
      const t = await tournament(await want());
      expect(await read(t)).toEqual(right);
      for (const p of [t.ann, t.ben]) expect(await press(() => saveScorecard(t.one, p, FIVES))).toEqual(DONE);
      expect(await read(t)).toEqual(right);
    });
  }

  it("the back nine of each course is worked from nine holes", async () => {
    for (const [courseId, nine] of [[f.first, 11], [f.second, 12]] as const) {
      const t = await tournament({ one: { courseId, holes: 9, nine: "back" } });
      expect((await read(t)).strokes).toEqual([nine, nine]);
    }
  });
});

describe("a match reads its own course, then its round's", () => {
  it("at each, with its own tees where it has them", async () => {
    const t = await tournament({ one: { ...MATCHES, courseId: f.first } });
    const follows = await match(t);
    const away = await match(t, { courseId: f.second });
    const offBlue = await match(t, { courseId: f.second, teeId: await teeOf(f.second, "Blue") });
    expect([await gets(t, follows), await gets(t, away), await gets(t, offBlue)]).toEqual([22, 25, 27]);
  });
});

describe("two courses, and nobody has said which", () => {
  it("Home says so before the day, for that round and no other, until its course is chosen", async () => {
    const t = await tournament();
    const said = async () => roundsStillToGetACourse((await loadEventState(t.event))!);
    expect(await said()).toEqual([{ stageId: t.one, said: REFUSED.error, unscored: true }]);
    expect(await press(() => setStageCourse(t.one, f.second))).toEqual(DONE);
    expect(await said()).toEqual([]);
    const gross = await tournament({ one: { ...MATCHES, scoringBasis: "gross" } });
    expect(await roundsStillToGetACourse((await loadEventState(gross.event))!), "a round that needs no card").toEqual([]);
  });

  // Score entry asks the round's own row on every draw, and only where this says it may have a course to choose.
  it("what a screen has loaded says which rounds are worth asking: never no of one whose course nobody has chosen", async () => {
    const asked = async (t: Made, stageId: string) => [mayHaveNoCourseChosen((await loadEventState(t.event))!, stageId), (await roundWithNoCourse(stageId, null))?.at ?? null];
    const t = await tournament();
    expect(await asked(t, t.one)).toEqual([true, "not-chosen"]);
    expect(await asked(t, t.two), "a round that names its course").toEqual([false, null]);
    const away = await tournament({ venues: [f.first, f.second], one: { courseId: await course("links taken off it", PAR_71, []) } });
    expect(await asked(away, away.one), "a course no longer on the tournament").toEqual([true, "not-chosen"]);
    const sole = await tournament({ venues: [f.first] });
    expect(await asked(sole, sole.one), "one course: it is that one").toEqual([false, null]);
    const none = await tournament({ venues: [] });
    expect(await asked(none, none.one), "none at all: Score entry has its own words for that").toEqual([false, "none"]);
  });

  it("a round of cards takes none from the secretary, and takes them once the course is chosen", async () => {
    const t = await tournament();
    expect(await statusOf(t)).toBe("missing");
    expect((await read(t)).strokes, "tees were taken off a course nobody chose").toEqual([21, 21]);
    expect([await press(() => saveScorecard(t.one, t.ann, FIVES)), await press(() => saveScorecard(t.one, t.ben, FIVES))]).toEqual([REFUSED, REFUSED]);
    expect(await scores(t)).toBe(0);
    expect(await press(() => setStageCourse(t.one, f.second))).toEqual(DONE);
    expect(await press(() => saveScorecard(t.one, t.ann, FIVES))).toEqual(DONE);
    expect(await read(t)).toEqual({ par: 72, strokes: [25, 25] });
  });

  it("a player saving his own card is told who can choose it, and to keep his scores", async () => {
    const t = await tournament();
    asAnn(t);
    expect(await press(() => saveScorecard(t.one, t.ann, FIVES))).toEqual(PLAYER_REFUSED);
    expect(await scores(t)).toBe(0);
  });

  it("nobody is priced off tees at one course while the rest are off none", async () => {
    const his = await tournament({ event: { teePolicy: "own" }, ann: { teeId: await teeOf(f.first, "Blue") } });
    expect(await press(() => saveScorecard(his.one, his.ann, FIVES))).toEqual(REFUSED);
    const hers = await tournament({ ann: { gender: "female" } });
    expect((await read(hers)).strokes).toEqual([21, 21]);
    expect(await press(() => saveScorecard(hers.one, hers.ann, FIVES))).toEqual(REFUSED);
  });

  it("a round of matches takes no card, no tapped hole and no typed result", async () => {
    const t = await tournament({ one: MATCHES });
    const id = await match(t);
    const tried = [
      await press(() => saveMatchScorecard(id, "A", FIVES)),
      await press(() => saveMatchHoles(id, HALVED)),
      await press(() => applyMatchResult(id, "A", "2&1")),
    ];
    expect(tried).toEqual([REFUSED, REFUSED, REFUSED]);
    expect(await scores(t)).toBe(0);
  });

  it("a match that names its own course is scored there, and the one beside it is not", async () => {
    const t = await tournament({ one: MATCHES });
    const bare = await match(t);
    const named = await match(t, { courseId: f.second });
    expect(await press(() => saveMatchScorecard(named, "A", FIVES))).toEqual(DONE);
    expect(await gets(t, named)).toBe(25);
    expect(await press(() => saveMatchScorecard(bare, "A", FIVES))).toEqual(REFUSED);
    // Nor is the round ready to publish, until every one of its matches names a course.
    expect(await statusOf(t)).toBe("missing");
    await prisma.match.update({ where: { id: bare }, data: { courseId: f.first } });
    expect(await statusOf(t)).toBe("ready");
  });

  it("where players choose, a round of cards is asked for its course and a match is asked as it is scored", async () => {
    const medal = await tournament({ event: { courseMode: "open" } });
    expect(await statusOf(medal)).toBe("missing");
    expect(await press(() => saveScorecard(medal.one, medal.ann, FIVES))).toEqual(REFUSED);
    const league = await tournament({ event: { courseMode: "open" }, one: MATCHES });
    const id = await match(league, { courseId: f.first });
    expect(await statusOf(league)).toBe("ready");
    expect(await press(() => saveMatchScorecard(id, "A", FIVES))).toEqual(DONE);
    expect(await gets(league, id)).toBe(22);
    const unasked = await tournament({ event: { courseMode: "open" }, one: MATCHES });
    const bare = await match(unasked);
    expect(await press(() => saveMatchHoles(bare, HALVED)), "a match is not stopped by its round").toEqual(DONE);
  });

  it("a round already being scored goes on taking its cards when the course goes missing", async () => {
    const t = await tournament({ venues: [f.first] });
    expect(await press(() => saveScorecard(t.one, t.ann, FIVES))).toEqual(DONE);
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
    expect(await press(() => saveScorecard(t.one, t.ben, FIVES))).toEqual(DONE);
    // Both are given what the round froze with at its first card: 22, at the only course there was.
    expect((await read(t)).strokes).toEqual([22, 22]);
  });
});

describe("every other way a score comes in is refused the same, and takes it once the course is chosen", () => {
  /** What a press is given: the match between the two, or their side. */
  interface On { t: Made; match: string; side: string }
  interface Door {
    name: string;
    one: Record<string, unknown>;
    words: Answer;
    /** Who won each hole, or a result, is taken as it is given: no card is needed for it. */
    tapped?: boolean;
    /** Signs in as whoever presses it, then presses it. */
    act: (on: On) => Promise<{ ok: boolean; error?: string }>;
  }
  const onHisPhone = (t: Made) => {
    phone.current = { eventId: t.event, stageId: t.one, playerId: t.ann, playerName: `${TAG} Ann`, roundLabel: "Round 1" };
  };
  const SIDES = { format: "Four-Ball" };
  const sideOf = async (t: Made) =>
    (await prisma.team.create({ data: { eventId: t.event, stageId: t.one, name: `${TAG} side`, members: { create: [{ playerId: t.ann }, { playerId: t.ben }] } } })).id;
  const doors: Door[] = [
    { name: "a round code's tapped holes", one: MATCHES, tapped: true, words: PLAYER_REFUSED, act: async ({ t, match: id }) => (onHisPhone(t), savePlayMatchHoles(id, HALVED)) },
    { name: "a round code's typed result", one: MATCHES, tapped: true, words: PLAYER_REFUSED, act: async ({ t, match: id }) => (onHisPhone(t), savePlayMatchResult(id, "A", "2&1")) },
    { name: "a round code's card for a match", one: MATCHES, words: PLAYER_REFUSED, act: async ({ t, match: id }) => (onHisPhone(t), savePlayMatchCard(id, FIVES)) },
    { name: "a signed-in player's card for a match", one: MATCHES, words: PLAYER_REFUSED, act: async ({ t, match: id }) => (asAnn(t), keepMyMatchCard(id, FIVES)) },
    { name: "a player's card for his side", one: SIDES, words: PLAYER_REFUSED, act: async ({ t, side }) => (asAnn(t), saveTeamScorecard(side, t.ann, "", FIVES)) },
    { name: "a file of cards", one: {}, words: REFUSED, act: async ({ t }) => importScores(t.one, "strokes", [{ playerId: t.ann, strokes: FIVES }]) },
    { name: "a file of cards for sides", one: SIDES, words: REFUSED, act: async ({ t, side }) => importTeamScores(t.one, [{ teamId: side, playerId: t.ann, strokes: FIVES }]) },
  ];
  for (const door of doors) {
    it(door.name, async () => {
      const t = await tournament({ one: door.one });
      const on: On = { t, side: door.one === SIDES ? await sideOf(t) : "", match: door.one === MATCHES ? await match(t) : "" };
      try {
        const { ok, error, ...rest } = await door.act(on);
        expect({ ok, error }).toEqual(door.words);
        // No card comes back beside it: a phone takes in the card it is handed, and sends its own again.
        expect(Object.keys(rest).filter((k) => ["card", "cells", "theirs", "holes"].includes(k))).toEqual([]);
        expect(await scores(t)).toBe(0);
        asSecretary(t);
        expect(await press(() => setStageCourse(t.one, f.second))).toEqual(DONE);
        expect(await press(() => door.act(on)), "refused with its course chosen").toEqual(DONE);
        expect(await scores(t)).toBeGreaterThan(0);
      } finally {
        phone.current = null;
      }
    });
  }

  /** A second course of the same club, with no card until it is given one. */
  async function atABareCourse(one: Record<string, unknown>) {
    const { id } = await prisma.course.create({ data: { organizationId: f.org, name: `${TAG} bare links`, city: "", pars: "", yards: "", strokeIndex: "" } });
    const t = await tournament({ venues: [id], one });
    const on: On = { t, side: one === SIDES ? await sideOf(t) : "", match: one === MATCHES ? await match(t) : "" };
    return { t, on, giveItItsCard: () => prisma.course.update({ where: { id }, data: { pars: JSON.stringify(PAR_71), yards: YARDS, strokeIndex: INDEX } }) };
  }
  const desk: Door[] = [
    { name: "the secretary's card", one: {}, words: REFUSED, act: ({ t }) => press(() => saveScorecard(t.one, t.ann, FIVES)) },
    { name: "a player's own card", one: {}, words: PLAYER_REFUSED, act: ({ t }) => (asAnn(t), press(() => saveScorecard(t.one, t.ann, FIVES))) },
    { name: "the secretary's card for a match", one: MATCHES, words: REFUSED, act: ({ match: id }) => press(() => saveMatchScorecard(id, "A", FIVES)) },
  ];
  for (const door of [...desk, ...doors]) {
    it(`${door.name}, its course having no card: ${door.tapped ? "taken" : "refused, nothing stored, and taken once the card is in"}`, async () => {
      const { t, on, giveItItsCard } = await atABareCourse(door.one);
      try {
        const { ok, error } = await press(() => door.act(on));
        expect({ ok, error }).toEqual(door.tapped ? DONE : door.words === REFUSED ? CARD_REFUSED : PLAYER_CARD_REFUSED);
        if (door.tapped) return;
        expect(await scores(t)).toBe(0);
        await giveItItsCard();
        asSecretary(t);
        expect(await press(() => door.act(on)), "refused with its card in").toEqual(DONE);
        expect(await scores(t)).toBeGreaterThan(0);
      } finally {
        phone.current = null;
      }
    });
  }
});

describe("and it is not published", () => {
  for (const [name, one] of [["a round of cards", {}], ["a round of matches", MATCHES]] as const) {
    it(`${name}, until its course is chosen`, async () => {
      const t = await tournament({ event: { status: "draft" }, one });
      if ("type" in one) await match(t);
      const first = await press(() => publishToPlayers(t.event));
      expect(first).toMatchObject({ ok: false, error: expect.stringContaining("no course") });
      expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).status).toBe("draft");
      expect(await press(() => setStageCourse(t.one, f.first))).toEqual(DONE);
      expect(await statusOf(t)).toBe("ready");
      expect((await press(() => publishToPlayers(t.event))).error).not.toContain("no course");
    });
  }
});
