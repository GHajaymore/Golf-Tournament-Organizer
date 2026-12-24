import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A PUBLISHED ROUND WITH NO SCORES IS MADE A FORMAT ITS COURSE HAS NO CARD FOR, then scores go in, then the card is saved, on real
 * rows (Test Engineer, 24 Dec 2026). Tests only, written from the app's own rule and the Rules of Golf.
 *
 * WHAT IS RIGHT, AND WHERE IT IS WRITTEN.
 *   - What a round needs of a card is one rule, `roundCardStatus` (docs/one-rule-one-place.md). Publishing stops on it, and so does
 *     moving a published round to another course. A new format asks the same of the course the round is already on, so it is the same
 *     question, and the golf ruling of 24 Dec 2026 answers it: refused, in words that name the course. A draft may still be made so.
 *   - Net and Stableford give strokes by the stroke index (Rules of Handicapping 6.2; Rule 21.1b), so pars alone are not enough.
 *   - A strokes card is what somebody entered: no later card of the course changes it, and what it is worth changes only when the
 *     secretary, told which tournament it is, says so.
 *
 * TWO CHANGES, one for each half of a card:
 *   A. a gross medal at a course with pars and no stroke index (what an import stores) is made Stableford;
 *   B. gross match play at a course with no card at all is made Four-Ball.
 *
 * A, BY HAND (Rule 21.1b: net bogey 1 point, net par 2, two over or more 0). Handicaps 0, 9 and 18, at 100%. Each plays every hole one
 * over par, and Ben (9) takes an 8 on the 14th, a par five and the hardest hole:
 *   Ann, 0       no stroke                       18 x 1                      = 18
 *   Ben, 9       a stroke on indexes 1 to 9      8 x 2 + 9 x 1 + 0 (14th)    = 25     (26 were the 14th not given its stroke)
 *   Cal, 18      a stroke on every hole          18 x 2                      = 36
 *
 * B, BY HAND (Rule 23: the lower ball of each side; no par and no index come into a gross match). Ann four on every hole but five on
 * the 2nd, Ben four on every hole but five on the 1st and 18th, their partners sixes: Ann's side wins the 1st, loses the 2nd, halves
 * fifteen, wins the 18th. 1 up.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-format-that-needs-a-card-its-course-lacks.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveClubCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");
const { saveMatchHoles, saveScorecard, saveTeamScorecard, setStageFormat } = await import("@/app/actions/tournament");
const { roundsMissingCards } = await import("@/lib/services/round-card-lines");
const { weekViewFor } = await import("@/lib/services/week-view");

const prisma = new PrismaClient();
const TAG = "zz-format-needs-card";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const INDEX = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
const every = (n: number) => new Array<number>(18).fill(n);
const J = (n: readonly unknown[]) => JSON.stringify(n);
/** What each course holds: a whole card; the card an import stores when its source listed no index; and nothing. */
const CARDS = {
  whole: { pars: J(PARS), yards: "[]", strokeIndex: J(INDEX), source: "entered" },
  pars: { pars: J(PARS), yards: "[]", strokeIndex: J(every(0)), source: "imported" },
  none: { pars: "", yards: "", strokeIndex: "", source: "entered" },
};
type Holds = keyof typeof CARDS;

let org = "";
let made = 0;

async function cleanup() {
  const clubs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const organizationId = { in: clubs.map((c) => c.id) };
  await prisma.event.deleteMany({ where: { organizationId } });
  await prisma.course.deleteMany({ where: { organizationId } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface Round {
  type: string;
  format: string;
  scoringBasis: string;
  handicapAllowance?: number;
  matchKeptBy?: string;
}
const MEDAL: Round = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" };
const MATCHES: Round = { type: "Round Robin", format: "Match Play", scoringBasis: "gross" };
/** The two rounds as today's format press leaves them, with a 100% allowance so the points below are whole handicaps. */
const STABLEFORD: Round = { type: "Stroke Play Round", format: "Stableford", scoringBasis: "net", handicapAllowance: 100 };
const FOUR_BALL: Round = { type: "Round Robin", format: "Four-Ball", scoringBasis: "gross", matchKeptBy: "cards" };

interface Made {
  eventId: string;
  eventName: string;
  stageId: string;
  courseId: string;
  courseName: string;
}

/** A tournament of its own at a course of its own, with one round, and its secretary, who keeps the club's courses, looking at it. */
async function tournament(holds: Holds, round: Round, status = "live"): Promise<Made> {
  made += 1;
  const courseName = `${TAG} links ${made} ${RUN}`;
  const eventName = `${TAG} day ${made} ${RUN}`;
  const { id: courseId } = await prisma.course.create({ data: { organizationId: org, name: courseName, city: "", ...CARDS[holds] } });
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId: org, name: eventName, status, shape: "single", format: "stroke", formationRule: "balanced", dates: "", course: courseName,
      city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), courseId, teePolicy: "own",
    },
  });
  await prisma.eventCourse.create({ data: { eventId, courseId } });
  const { id: stageId } = await prisma.stage.create({
    data: { eventId, position: 0, holes: 18, playedOn: "2031-05-03", nine: "full", lineupPublished: true, ...round },
  });
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId, role: "admin", viewRole: "admin" };
  return { eventId, eventName, stageId, courseId, courseName };
}

async function golfer(eventId: string, name: string, seed: number, handicap = 0): Promise<string> {
  const email = `${TAG}-${name}-${made}-${RUN}@example.invalid`.toLowerCase();
  return (await prisma.player.create({ data: { eventId, name: `${TAG} ${name}`, email, seed, handicap, status: "confirmed" } })).id;
}

type Answer = { ok: boolean; error: string };
/** An action's answer, a thrown refusal being a refusal too. */
async function press(act: () => Promise<{ ok?: boolean; error?: string; refused?: string }>): Promise<Answer> {
  try {
    const r = await act();
    const error = r.error ?? r.refused ?? "";
    return { ok: r.ok ?? !error, error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const settings = (id: string) =>
  prisma.stage.findUniqueOrThrow({ where: { id }, select: { format: true, scoringBasis: true, handicapAllowance: true, allowanceWeights: true } });
/** The secretary types the course's whole card in and presses Save, with an answer to the question or none yet. */
const saveCard = (t: Made, played?: "rescore" | "keep-history") =>
  saveClubCourse({ id: t.courseId, name: t.courseName, city: "", pars: PARS, yards: [], strokeIndex: INDEX, ...(played ? { played } : {}) });
const cardOf = (t: Made) => prisma.course.findUniqueOrThrow({ where: { id: t.courseId }, select: { pars: true, strokeIndex: true } });

beforeAll(async () => {
  await cleanup();
  org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: org, userId: user.id, role: "owner" } });
}, 60_000);
beforeEach(() => {
  session.current = null;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Rounds & formats has a door for the format alone, and a Save for the whole round. */
type Door = "the format's own press" | "Save on the round";
const DOORS: Record<Door, (stageId: string, format: string) => Promise<{ ok: boolean; error?: string }>> = {
  "the format's own press": (stageId, format) => setStageFormat(stageId, format),
  "Save on the round": (stageId, format) => saveRound(stageId, { format }),
};
const EACH_DOOR = Object.keys(DOORS) as Door[];

describe("the format is changed on a published round with no scores", () => {
  const CHANGES: { what: string; holds: Holds; from: Round; to: string }[] = [
    { what: "A. a gross medal to Stableford, at pars with no stroke index", holds: "pars", from: MEDAL, to: "Stableford" },
    { what: "B. gross match play to Four-Ball, at a course with no card", holds: "none", from: MATCHES, to: "Four-Ball" },
  ];
  const ROWS = CHANGES.flatMap((c) => EACH_DOOR.map((door) => ({ ...c, door })));

  it.each(ROWS)("D. $what, by $door: refused, naming the course, and nothing is written", async ({ holds, from, to, door }) => {
    const t = await tournament(holds, from);
    expect(await roundsMissingCards(t.eventId), "FIXTURE: the round needs nothing its course lacks, so it could be published").toEqual([]);
    const before = await settings(t.stageId);
    const answer = await press(() => DOORS[door](t.stageId, to));
    expect(answer.ok, `TAKEN: a published round is now ${to} on a card that cannot score it, and nobody was told`).toBe(false);
    expect(answer.error, "the words name the course").toContain(t.courseName);
    expect(answer.error, "and what it is short of").toMatch(/course card|stroke index/i);
    expect(await settings(t.stageId)).toEqual(before);
    expect(await roundsMissingCards(t.eventId)).toEqual([]);
  });

  it.each(ROWS)("CONTROL D1. $what, by $door, where the course has its whole card: taken", async ({ from, to, door }) => {
    const t = await tournament("whole", from);
    expect(await press(() => DOORS[door](t.stageId, to))).toMatchObject({ ok: true });
    expect((await settings(t.stageId)).format).toBe(to);
    expect(await roundsMissingCards(t.eventId)).toEqual([]);
  });

  it.each(ROWS)("CONTROL D2. $what, by $door, in a draft: taken, and publishing is what names the course", async ({ holds, from, to, door }) => {
    const t = await tournament(holds, from, "draft");
    expect(await press(() => DOORS[door](t.stageId, to))).toMatchObject({ ok: true });
    expect((await settings(t.stageId)).format).toBe(to);
    expect((await roundsMissingCards(t.eventId)).map((r) => r.course)).toEqual([t.courseName]);
  });

  it.each(EACH_DOOR)("CONTROL D3. by %s: a format this course can score, and the way back from one it cannot, are taken", async (door) => {
    // Gross skins are the lowest score on a hole: par is on the card, and no stroke is given.
    const skins = await tournament("pars", MEDAL);
    expect(await press(() => DOORS[door](skins.stageId, "Skins"))).toMatchObject({ ok: true });
    expect(await settings(skins.stageId)).toMatchObject({ format: "Skins", scoringBasis: "gross" });
    expect(await roundsMissingCards(skins.eventId)).toEqual([]);
    const back = await tournament("none", FOUR_BALL);
    expect(await press(() => DOORS[door](back.stageId, "Match Play"))).toMatchObject({ ok: true });
    expect((await settings(back.stageId)).format).toBe("Match Play");
    expect(await roundsMissingCards(back.eventId)).toEqual([]);
  });
});

/**
 * The round is written here as today's press leaves it, so these rows go on asking about a tournament that is already in this state
 * once the press is refused.
 */
describe("A. a published Stableford with no stroke index is played, and then the index is saved", () => {
  const overPar = (at14: number) => PARS.map((p, h) => (h === 13 ? p + at14 : p + 1));
  const ANN = overPar(1);
  const BEN = overPar(3);
  const CAL = overPar(1);
  const RIGHT = [
    { name: "Cal", points: 36, position: 1 },
    { name: "Ben", points: 25, position: 2 },
    { name: "Ann", points: 18, position: 3 },
  ];

  async function played() {
    const t = await tournament("pars", STABLEFORD);
    const cards = [
      { id: await golfer(t.eventId, "Ann", 1, 0), strokes: ANN },
      { id: await golfer(t.eventId, "Ben", 2, 9), strokes: BEN },
      { id: await golfer(t.eventId, "Cal", 3, 18), strokes: CAL },
    ];
    for (const c of cards) expect(await press(() => saveScorecard(t.stageId, c.id, c.strokes)), "STAGING: the card is taken").toMatchObject({ ok: true });
    /** The strokes as each player's row holds them. */
    const stored = async () => {
      const rows = await prisma.scorecard.findMany({ where: { eventId: t.eventId } });
      return cards.map((c) => JSON.parse(rows.find((r) => r.playerId === c.id)?.strokes ?? "null") as unknown);
    };
    return { t, stored, entered: cards.map((c) => c.strokes) };
  }
  /** The day's table as everybody reads it. */
  const board = async (t: Made) =>
    ((await weekViewFor(t.eventId, t.stageId))?.results ?? []).map(({ name, points, position }) => ({ name: name.replace(`${TAG} `, ""), points, position }));

  it("the worked example is what the header says", () => {
    const points = (strokes: readonly number[], given: (h: number) => number) =>
      strokes.reduce((sum, s, h) => sum + Math.max(0, 2 - (s - given(h) - PARS[h])), 0);
    const nine = (h: number) => (INDEX[h] <= 9 ? 1 : 0);
    expect([points(ANN, () => 0), points(BEN, nine), points(CAL, () => 1)]).toEqual([18, 25, 36]);
    // The stroke of the 14th given on index 10 instead.
    expect(points(BEN, (h) => (INDEX[h] >= 2 && INDEX[h] <= 10 ? 1 : 0))).toBe(26);
  });

  it("CONTROL A1. every stroke is kept as it was entered, and the round is still named as short of its card", async () => {
    const { t, stored, entered } = await played();
    expect(await stored()).toEqual(entered);
    expect((await roundsMissingCards(t.eventId)).map((r) => ({ stageId: r.stageId, course: r.course }))).toEqual([{ stageId: t.stageId, course: t.courseName }]);
  });

  it("CONTROL A2. the index is saved: the secretary is asked first, told which tournament it is, and nothing has moved", async () => {
    const { t, stored, entered } = await played();
    const [card, shown] = [await cardOf(t), await board(t)];
    const asked = await saveCard(t);
    expect(asked).toMatchObject({ ok: false, needsConfirm: true, cards: 3, events: [t.eventName] });
    expect(await cardOf(t)).toEqual(card);
    expect(await board(t)).toEqual(shown);
    expect(await stored()).toEqual(entered);
  });

  it("CONTROL A3. answered Re-score: the points are the Rules' own, in the right order, off the strokes as they were entered", async () => {
    const { t, stored, entered } = await played();
    expect(await saveCard(t, "rescore")).toMatchObject({ ok: true });
    expect(await board(t)).toEqual(RIGHT);
    expect(await stored()).toEqual(entered);
    expect(await roundsMissingCards(t.eventId)).toEqual([]);
  });

  /**
   * KEEP, WHERE THERE IS NO CARD TO KEEP. The app's own words for a round scored with no card are "it has no old card to keep", and
   * by `roundCardStatus` this round has none it can be scored on. Kept, the tournament is cut from its course and holds pars with no
   * index: a card typed for a scored round is refused, and so is a new course for it, so the points could never be put right without
   * taking every score off.
   */
  it("A4. answered Keep: refused with the way on, or the round has a card it can be scored on; never kept with no way out", async () => {
    const { t, stored, entered } = await played();
    const kept = await press(() => saveCard(t, "keep-history"));
    expect(await stored()).toEqual(entered);
    if (kept.ok) {
      expect(await roundsMissingCards(t.eventId), "kept on a card with no stroke index, which nothing can now be added to").toEqual([]);
      expect(await board(t)).toEqual(RIGHT);
      return;
    }
    expect(kept.error, "the refusal names the tournament").toContain(t.eventName);
    expect(await saveCard(t, "rescore"), "and the other answer is still there").toMatchObject({ ok: true });
    expect(await board(t)).toEqual(RIGHT);
  });
});

describe("B. a published Four-Ball at a course with no card is played, and then the card is saved", () => {
  const ANN = every(4).map((n, h) => (h === 1 ? 5 : n));
  const BEN = every(4).map((n, h) => (h === 0 || h === 17 ? 5 : n));
  const SIXES = every(6);
  type Hole = "A" | "B" | "H";
  const WON: Hole[] = ["A", "B", ...new Array<Hole>(15).fill("H"), "A"];

  /** Two pairs, one match, nothing entered. */
  async function drawn(matchKeptBy: "cards" | "holes") {
    const t = await tournament("none", { ...FOUR_BALL, matchKeptBy });
    const { eventId, stageId } = t;
    const flight = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
    const carrier = await prisma.group.create({ data: { eventId, name: "Four-Ball", position: 1, stageId, isCarrier: true } });
    const side = async (name: string, members: string[]) =>
      (
        await prisma.team.create({
          data: { eventId, stageId, name: `${TAG} ${name}`, clubGroupId: flight.id, members: { create: members.map((playerId, position) => ({ playerId, position })) } },
        })
      ).id;
    const [ann, amy, ben, bob] = [await golfer(eventId, "Ann", 1), await golfer(eventId, "Amy", 2), await golfer(eventId, "Ben", 3), await golfer(eventId, "Bob", 4)];
    const [a, b] = [await side("blues", [ann, amy]), await side("whites", [ben, bob])];
    const { id: matchId } = await prisma.match.create({
      data: { eventId, stageId, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: a, teamBId: b, holes: "[]" },
    });
    const cards = [
      { teamId: a, playerId: ann, strokes: ANN },
      { teamId: a, playerId: amy, strokes: SIXES },
      { teamId: b, playerId: ben, strokes: BEN },
      { teamId: b, playerId: bob, strokes: SIXES },
    ];
    return { t, matchId, cards };
  }
  const holesOf = async (matchId: string) => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).holes) as unknown;
  const strokesOf = async (matchId: string, cards: { playerId: string }[]) => {
    const rows = await prisma.teamScorecard.findMany({ where: { matchId } });
    return cards.map((c) => JSON.parse(rows.find((r) => r.playerId === c.playerId)?.strokes ?? "null") as unknown);
  };

  it("B1. four whole cards go in before the course has one: the match is decided from them, or the scorer is told why not", async () => {
    const { matchId, cards } = await drawn("cards");
    const answers: Answer[] = [];
    for (const c of cards) answers.push(await press(() => saveTeamScorecard(c.teamId, c.playerId, matchId, c.strokes)));
    const refused = answers.filter((r) => !r.ok);
    if (refused.length > 0) {
      for (const r of refused) expect(r.error, "refused, and the words say what is missing").toMatch(/course|card/i);
      return;
    }
    expect(await strokesOf(matchId, cards), "every card is kept as it was entered").toEqual(cards.map((c) => c.strokes));
    expect(await holesOf(matchId), "four cards were taken, all told yes, and the match is still not played").toEqual(WON);
  });

  it("CONTROL B2. those cards are in and the course's card is saved: asked first, then the match is decided, and no stroke has moved", async () => {
    const { t, matchId, cards } = await drawn("cards");
    // Written as today's save leaves them: the four cards kept, and the match with nothing on it.
    for (const { teamId, playerId, strokes } of cards) {
      await prisma.teamScorecard.create({ data: { eventId: t.eventId, stageId: t.stageId, teamId, matchId, playerId, strokes: J(strokes) } });
    }
    const asked = await saveCard(t);
    expect(asked).toMatchObject({ ok: false, needsConfirm: true, events: [t.eventName] });
    expect(asked.cannotKeep?.noCard, "scored with no card, so there is none to keep").toEqual([t.eventName]);
    expect(await holesOf(matchId)).toEqual([]);
    expect(await saveCard(t, "rescore")).toMatchObject({ ok: true });
    expect(await holesOf(matchId)).toEqual(WON);
    expect(await strokesOf(matchId, cards)).toEqual(cards.map((c) => c.strokes));
    expect(await roundsMissingCards(t.eventId)).toEqual([]);
  });

  it("CONTROL B3. a match kept by tapping who won each hole stays as it was tapped when the course's card is saved", async () => {
    const { t, matchId } = await drawn("holes");
    const tapped: Hole[] = ["B", "B", ...new Array<Hole>(15).fill("H"), "A"];
    expect(await press(() => saveMatchHoles(matchId, tapped)), "STAGING: the taps are taken").toMatchObject({ ok: true });
    expect(await holesOf(matchId)).toEqual(tapped);
    expect(await saveCard(t, "rescore")).toMatchObject({ ok: true });
    expect(await holesOf(matchId)).toEqual(tapped);
  });
});
