import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { boardWords } from "./no-index-fixture";
import { pressedWhileHeld } from "./pressed-while-held";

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
 * WHAT GOLF CHANGED IN THESE ROWS (24 Dec 2026, thirteenth sheet). D gains the exact sentence. The first card of strokes at such a course
 * is refused too, so `played()` writes its three cards straight to the rows, as B2 does: these rows go on asking about a tournament
 * already in this state. B1 asks for the refusal, for all four and in its words. Beside them: a gross medal is still offered Keep, a
 * round with a score in it takes its next card, a gross match takes its first, and a phone's queued card is refused and not lost.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-format-that-needs-a-card-its-course-lacks.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveClubCourse, setStageCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");
const { saveMatchHoles, saveMatchScorecard, saveScorecard, saveTeamScorecard, setStageFormat, setStageScoringBasis } = await import("@/app/actions/tournament");
const { roundsMissingCards } = await import("@/lib/services/round-card-lines");
const { weekViewFor } = await import("@/lib/services/week-view");
const { eventPairTotals } = await import("@/lib/services/pair-totals");
const { prizeAwardWhenNow, prizeFieldFor } = await import("@/lib/services/prize-field");
const { strokeCutJudged } = await import("@/lib/services/stroke-cut");
const { boardWaitsFor, loadEventState, standingRows } = await import("@/lib/services/tournament");
const { cardRevision } = await import("@/lib/domain/pending-card");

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
  holes?: number;
  nine?: string;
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

/** Golf's words, for the round of each tournament here. */
const NO_CARD = "has no course card with par and stroke index";
const noScoresYet = (t: Made) => `Round 1 can't take scores yet: ${t.courseName} ${NO_CARD}. Add the card in the course library on Event details first.`;
const asAnAssistant = () => {
  session.current = { ...session.current!, role: "assistant", viewRole: "assistant" };
};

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
    expect(answer.error).toBe(`Round 1 stays ${from.format}: ${t.courseName} ${NO_CARD}. Add the card in the course library on Event details, then change the format again.`);
    expect(await settings(t.stageId)).toEqual(before);
    expect(await roundsMissingCards(t.eventId)).toEqual([]);
  });

  it.each(EACH_DOOR)("D4. an assistant, by %s: refused, and told who has the course library", async (door) => {
    const t = await tournament("pars", MEDAL);
    await prisma.account.updateMany({ where: { eventId: t.eventId }, data: { role: "assistant" } });
    asAnAssistant();
    expect(await press(() => DOORS[door](t.stageId, "Stableford"))).toEqual({
      ok: false,
      error: `Round 1 stays Stroke Play: ${t.courseName} ${NO_CARD}. Ask an Organizer to add its card in Event details → Courses, then change the format again.`,
    });
    expect((await settings(t.stageId)).format).toBe("Stroke Play");
  });

  it("D5. the medal is made net instead: the same refusal, of its scoring", async () => {
    const t = await tournament("pars", MEDAL);
    expect(await press(() => setStageScoringBasis(t.stageId, "net"))).toEqual({
      ok: false,
      error: `Round 1 stays gross: ${t.courseName} ${NO_CARD}. Add the card in the course library on Event details, then change the scoring again.`,
    });
    expect((await settings(t.stageId)).scoringBasis).toBe("gross");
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
    // Written as today's save leaves them: the press itself is refused at this course now (B1 and A6).
    for (const c of cards) await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.stageId, playerId: c.id, strokes: J(c.strokes) } });
    /** The strokes as each player's row holds them. */
    const stored = async () => {
      const rows = await prisma.scorecard.findMany({ where: { eventId: t.eventId } });
      return cards.map((c) => JSON.parse(rows.find((r) => r.playerId === c.id)?.strokes ?? "null") as unknown);
    };
    return { t, stored, entered: cards.map((c) => c.strokes), ids: cards.map((c) => c.id) };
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
    expect(kept.error).toBe(
      `${t.eventName} was scored on a card with no stroke index, so it has no old card to keep. Nothing was saved. Re-score gives it this card. The scores entered stay as they are.`,
    );
    expect(await saveCard(t, "rescore"), "and the other answer is still there").toMatchObject({ ok: true });
    expect(await board(t)).toEqual(RIGHT);
  });

  it("A5. a gross medal scored on the same pars: Keep is offered and taken, and its totals do not move", async () => {
    const t = await tournament("pars", MEDAL);
    const ann = await golfer(t.eventId, "Ann", 1, 0);
    expect(await press(() => saveScorecard(t.stageId, ann, ANN)), "gross needs the pars alone").toMatchObject({ ok: true });
    const total = async () => {
      const s = (await loadEventState(t.eventId))!.strokeStandings.find((row) => row.player.id === ann);
      return { gross: s?.gross, toPar: s?.toPar, ranked: s?.ranked };
    };
    const before = await total();
    expect(before.gross, "CONTROL: par and eighteen").toBe(PARS.reduce((sum, p) => sum + p, 18));
    expect(await saveCard(t)).toMatchObject({ needsConfirm: true, cannotKeep: { away: [], noCard: [] } });
    expect(await saveCard(t, "keep-history")).toMatchObject({ ok: true });
    expect(await total()).toEqual(before);
  });

  it("A6. the first card is refused, and one more is taken where the round already holds one", async () => {
    const bare = await tournament("pars", STABLEFORD);
    const first = await golfer(bare.eventId, "Ann", 1, 0);
    expect(await press(() => saveScorecard(bare.stageId, first, ANN))).toEqual({ ok: false, error: noScoresYet(bare) });
    expect(await prisma.scorecard.count({ where: { eventId: bare.eventId } })).toBe(0);
    const { t } = await played();
    const late = await golfer(t.eventId, "Dee", 4, 0);
    expect(await press(() => saveScorecard(t.stageId, late, CAL)), "scoring has begun").toMatchObject({ ok: true });
  });

  it("A7. a card a phone held is refused in the player's words, with the card as it stands, so the phone keeps its own", async () => {
    const t = await tournament("pars", STABLEFORD);
    const ann = await golfer(t.eventId, "Ann", 1, 0);
    const { email } = await prisma.player.findUniqueOrThrow({ where: { id: ann } });
    await prisma.account.create({ data: { eventId: t.eventId, email, name: `${TAG} Ann`, role: "player" } });
    session.current = { email, name: `${TAG} Ann`, eventId: t.eventId, role: "player", viewRole: "player" };
    const nothing = new Array<null>(18).fill(null);
    // As the phone sends it when it is back in signal: the holes, and the card it last read.
    expect(await saveScorecard(t.stageId, ann, ANN, cardRevision(nothing))).toMatchObject({
      ok: false,
      refused: `Scores can't go in yet, because ${t.courseName} ${NO_CARD} for Round 1. Ask the organizer to add it. Write your scores down until then.`,
      conflict: { strokes: nothing },
    });
    expect(await prisma.scorecard.count({ where: { eventId: t.eventId } })).toBe(0);
  });

  it("A8. until the index is saved the board shows Golf's words and nobody's points, and then the points", async () => {
    const { t, ids } = await played();
    const read = async () => {
      const state = (await loadEventState(t.eventId))!;
      return { says: boardWaitsFor(state), ranked: state.strokeStandings.filter((s) => s.ranked && ids.includes(s.player.id)).length };
    };
    const says = `Round 1's points can't be worked out yet: ${t.courseName} has no stroke index on its card. The scores entered are kept.`;
    expect(await read()).toEqual({ says, ranked: 0 });
    const week = await weekViewFor(t.eventId, t.stageId);
    expect([week?.waits, week?.results]).toEqual([says, []]);
    expect(await saveCard(t, "rescore")).toMatchObject({ ok: true });
    expect(await read()).toEqual({ says: null, ranked: 3 });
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

  it("B1. four whole cards before the course has one: each is refused, the scorer is told why, and nothing is stored", async () => {
    const { t, matchId, cards } = await drawn("cards");
    const answers: Answer[] = [];
    for (const c of cards) answers.push(await press(() => saveTeamScorecard(c.teamId, c.playerId, matchId, c.strokes)));
    expect(answers).toEqual(cards.map(() => ({ ok: false, error: noScoresYet(t) })));
    expect(await prisma.teamScorecard.count({ where: { eventId: t.eventId } })).toBe(0);
    expect(await holesOf(matchId)).toEqual([]);
  });

  it("B4. gross match play between two players needs no card: their first card is taken there", async () => {
    const t = await tournament("none", MATCHES);
    const [ann, ben] = [await golfer(t.eventId, "Ann", 1), await golfer(t.eventId, "Ben", 2)];
    const flight = await prisma.group.create({ data: { eventId: t.eventId, name: "A", position: 0 } });
    const { id } = await prisma.match.create({
      data: { eventId: t.eventId, stageId: t.stageId, groupId: flight.id, round: 1, playerAId: ann, playerBId: ben, holes: "[]" },
    });
    expect(await press(() => saveMatchScorecard(id, "A", ANN))).toMatchObject({ ok: true });
    expect(await prisma.matchScorecard.count({ where: { matchId: id } })).toBe(1);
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

/**
 * ONCE PUBLISHED, A FORMAT IS TAKEN ONLY IF THE ROUND CAN BE SCORED IN IT AFTERWARDS (golf ruling, 24 Dec 2026, fifteenth sheet, item 4),
 * and the question is asked where the change is written. Rows for what the review of this change found untested.
 */
describe("a round already short of its card, and the scoring press", () => {
  const NET_MEDAL: Round = { ...MEDAL, scoringBasis: "net", handicapAllowance: 100 };
  const stays = (t: Made, format: string) => `Round 1 stays ${format}: ${t.courseName} ${NO_CARD}.`;

  /** GREEN today: refused, as built. */
  it.each(EACH_DOOR)("L1. sideways, Stableford to Modified Stableford, by %s: refused, for an organizer and for an assistant", async (door) => {
    const t = await tournament("pars", STABLEFORD);
    expect(await press(() => DOORS[door](t.stageId, "Modified Stableford"))).toEqual({
      ok: false,
      error: `${stays(t, "Stableford")} Add the card in the course library on Event details, then change the format again.`,
    });
    await prisma.account.updateMany({ where: { eventId: t.eventId }, data: { role: "assistant" } });
    asAnAssistant();
    expect(await press(() => DOORS[door](t.stageId, "Modified Stableford"))).toEqual({
      ok: false,
      error: `${stays(t, "Stableford")} Ask an Organizer to add its card in Event details → Courses, then change the format again.`,
    });
    expect((await settings(t.stageId)).format).toBe("Stableford");
  });

  /** GREEN today. */
  it.each(EACH_DOOR)("CONTROL L1. the same change by %s where the course has its whole card: taken", async (door) => {
    const t = await tournament("whole", STABLEFORD);
    expect(await press(() => DOORS[door](t.stageId, "Modified Stableford"))).toMatchObject({ ok: true });
  });

  /**
   * The Golf Product Lead's addendum of 24 Dec 2026 (A1), rewritten from the row that asked. A Stableford is stored net, and a new format
   * keeps that, so the press lands on NET Stroke Play, which this card cannot score either: refused, in item 4's words, and the card is the
   * way through. She is never switched to gross silently: that is another competition. By 22 Jan the round's own Save carries Net or Gross
   * with the format, and Gross is then taken.
   */
  it.each(EACH_DOOR)("L2. a Stableford on pars alone made Stroke Play, by %s: refused, never made gross silently, and gross alone cannot be chosen", async (door) => {
    const t = await tournament("pars", STABLEFORD);
    const before = await settings(t.stageId);
    expect(await press(() => DOORS[door](t.stageId, "Stroke Play"))).toEqual({
      ok: false,
      error: `${stays(t, "Stableford")} Add the card in the course library on Event details, then change the format again.`,
    });
    // Points are always net, so this press is taken and changes nothing.
    await press(() => setStageScoringBasis(t.stageId, "gross"));
    expect(await settings(t.stageId)).toEqual(before);
  });

  /** GREEN today. */
  it("L3. a gross medal scored both ways has a net side too: refused, and an assistant is told who has the card", async () => {
    const t = await tournament("pars", MEDAL);
    expect(await press(() => setStageScoringBasis(t.stageId, "both"))).toEqual({
      ok: false,
      error: `${stays(t, "gross")} Add the card in the course library on Event details, then change the scoring again.`,
    });
    await prisma.account.updateMany({ where: { eventId: t.eventId }, data: { role: "assistant" } });
    asAnAssistant();
    expect(await press(() => setStageScoringBasis(t.stageId, "net"))).toEqual({
      ok: false,
      error: `${stays(t, "gross")} Ask an Organizer to add its card in Event details → Courses, then change the scoring again.`,
    });
    expect((await settings(t.stageId)).scoringBasis).toBe("gross");
  });

  /** GREEN today. */
  it("CONTROL L3. net where the course is whole, net in a draft, and net made gross on pars alone: taken", async () => {
    const whole = await tournament("whole", MEDAL);
    expect(await press(() => setStageScoringBasis(whole.stageId, "net"))).toMatchObject({ ok: true });
    const draft = await tournament("pars", MEDAL, "draft");
    expect(await press(() => setStageScoringBasis(draft.stageId, "net"))).toMatchObject({ ok: true });
    const back = await tournament("pars", NET_MEDAL);
    expect(await press(() => setStageScoringBasis(back.stageId, "gross"))).toMatchObject({ ok: true });
    expect((await settings(back.stageId)).scoringBasis).toBe("gross");
  });

  /** The two presses that ask outside the event's lock (the review, M4). `pressedWhileHeld` holds the event as another desk would. */
  const HELD: { what: string; act: (stageId: string) => Promise<{ ok: boolean; error?: string }>; was: string; again: string }[] = [
    { what: "the format's own press", act: (id) => setStageFormat(id, "Stableford"), was: "Stroke Play", again: "format" },
    { what: "Net or Gross", act: (id) => setStageScoringBasis(id, "net"), was: "gross", again: "scoring" },
  ];

  /** RED today, both: the card was asked for before the other desk had finished, so the change goes through on a card that is gone. */
  it.each(HELD)("L4. $what, while another desk moves the round to a course with no index: it waits, asks again, and is refused", async ({ act, was, again }) => {
    const t = await tournament("whole", MEDAL);
    const name = `${TAG} moved to ${made} ${RUN}`;
    const { id: courseId } = await prisma.course.create({ data: { organizationId: org, name, city: "", ...CARDS.pars } });
    await prisma.eventCourse.create({ data: { eventId: t.eventId, courseId } });
    const before = await settings(t.stageId);
    const moveIt = { where: { id: t.stageId }, data: { courseId } };
    const { answer, waited } = await pressedWhileHeld(prisma, t.eventId, (tx) => tx.stage.update(moveIt), () => press(() => act(t.stageId)));
    expect(waited, "the press never waited for the other desk").toBe(true);
    expect(answer).toEqual({ ok: false, error: `Round 1 stays ${was}: ${name} ${NO_CARD}. Add the card in the course library on Event details, then change the ${again} again.` });
    expect(await settings(t.stageId)).toEqual(before);
  });

  /** GREEN today. */
  it.each(HELD)("CONTROL L4. $what, while another desk changes only the round's day: taken", async ({ act }) => {
    const t = await tournament("whole", MEDAL);
    const newDay = { where: { id: t.stageId }, data: { playedOn: "2031-05-04" } };
    const { answer } = await pressedWhileHeld(prisma, t.eventId, (tx) => tx.stage.update(newDay), () => press(() => act(t.stageId)));
    expect(answer).toMatchObject({ ok: true });
  });
});

/**
 * ANOTHER DESK CHANGES THE ROUND ITSELF, BETWEEN THIS PRESS READING IT AND ITS TURN TO WRITE (Principal Engineer's review of 24 Dec 2026,
 * question 4, K1). Each press works out what to write from the round as it read it, so what it wrote was of a round that is gone: a medal
 * just made Stableford was stored gross, and an allowance another desk had just set was put back with no word.
 *
 * WHAT IS RIGHT: the round has moved, so the press writes nothing and says to reload. Only the round's own terms are in it (its format, Net
 * or Gross, the allowance and its split): a day changed meanwhile stops nothing (CONTROL L4), and a new course is asked for its card (L4).
 * The words are asked for only as "reload", so that the ones the app already has may be used.
 */
describe("the round is changed by another desk while a press on it waits its turn", () => {
  type Terms = { format?: string; scoringBasis?: string; handicapAllowance?: number; allowanceWeights?: number[] };
  const NET_95: Round = { ...MEDAL, scoringBasis: "net", handicapAllowance: 95 };
  const MOVED: { what: string; starts: Round; theirs: Terms; act: (stageId: string) => Promise<{ ok: boolean; error?: string }>; alone: Terms }[] = [
    {
      what: "a net medal is being made gross, and it becomes Stableford",
      starts: NET_95,
      theirs: { format: "Stableford", scoringBasis: "net" },
      act: (id) => setStageScoringBasis(id, "gross"),
      alone: { format: "Stroke Play", scoringBasis: "gross" },
    },
    {
      what: "a gross medal is being made net, and it becomes scored both ways",
      starts: MEDAL,
      theirs: { scoringBasis: "both" },
      act: (id) => setStageScoringBasis(id, "net"),
      alone: { format: "Stroke Play", scoringBasis: "net" },
    },
    {
      // As it was read this press changes nothing, so a round read again only where something changes is not read again here.
      what: "net is pressed on a Stableford, and it becomes a gross medal",
      starts: STABLEFORD,
      theirs: { format: "Stroke Play", scoringBasis: "gross" },
      act: (id) => setStageScoringBasis(id, "net"),
      alone: { format: "Stableford", scoringBasis: "net" },
    },
    {
      what: "a net medal is being made Stableford, and its allowance goes from 95% to 80%",
      starts: NET_95,
      theirs: { handicapAllowance: 80 },
      act: (id) => setStageFormat(id, "Stableford"),
      alone: { format: "Stableford", scoringBasis: "net", handicapAllowance: 95 },
    },
    {
      what: "a gross medal is being made skins, and it becomes net",
      starts: MEDAL,
      theirs: { scoringBasis: "net" },
      act: (id) => setStageFormat(id, "Skins"),
      alone: { format: "Skins", scoringBasis: "gross" },
    },
    {
      what: "a gross medal is being made skins, and it becomes Stableford",
      starts: MEDAL,
      theirs: { format: "Stableford", scoringBasis: "net" },
      act: (id) => setStageFormat(id, "Skins"),
      alone: { format: "Skins", scoringBasis: "gross" },
    },
    {
      what: "foursomes is pressed again, and the pair's split is set to 60 and 40",
      starts: { ...MEDAL, format: "Foursomes" },
      theirs: { allowanceWeights: [60, 40] },
      act: (id) => setStageFormat(id, "Foursomes"),
      alone: { format: "Foursomes", allowanceWeights: [] },
    },
    {
      // A session of a team cup is written by its own door, which clears a lineup the new format cannot play (`changeCupFormat`).
      what: "a cup's four-balls are being made foursomes, and the allowance goes from 85% to 80%",
      starts: { type: "Team Session", format: "Four-Ball", scoringBasis: "net", handicapAllowance: 85 },
      theirs: { handicapAllowance: 80 },
      act: (id) => setStageFormat(id, "Foursomes"),
      alone: { format: "Foursomes", scoringBasis: "net" },
    },
    {
      what: "Save: a net medal is being made Stableford, and its allowance goes from 95% to 80%",
      starts: NET_95,
      theirs: { handicapAllowance: 80 },
      act: (id) => saveRound(id, { format: "Stableford" }),
      alone: { format: "Stableford", scoringBasis: "net", handicapAllowance: 95 },
    },
    {
      what: "Save: a gross medal is being made skins, and it becomes net",
      starts: MEDAL,
      theirs: { scoringBasis: "net" },
      act: (id) => saveRound(id, { format: "Skins" }),
      alone: { format: "Skins", scoringBasis: "gross" },
    },
    {
      what: "Save: a gross medal is being made skins, and it becomes Stableford",
      starts: MEDAL,
      theirs: { format: "Stableford", scoringBasis: "net" },
      act: (id) => saveRound(id, { format: "Skins" }),
      alone: { format: "Skins", scoringBasis: "gross" },
    },
  ];
  /** The press, made while another desk holds the tournament and saves `terms` on the round. */
  const whileTheySave = (t: Made, terms: Terms, act: (stageId: string) => Promise<{ ok: boolean; error?: string }>) =>
    pressedWhileHeld(prisma, t.eventId, (tx) => tx.stage.update({ where: { id: t.stageId }, data: terms }), () => press(() => act(t.stageId)));
  const lines = (t: Made) => prisma.auditLog.count({ where: { eventId: t.eventId } });

  /** RED before 24 Dec 2026, every one: each press wrote what it had worked out before its turn, over what the other desk had saved. */
  it.each(MOVED)("M. $what: the press stores nothing and says to reload, and pressed again it is judged on the round as it is", async ({ starts, theirs, act }) => {
    const t = await tournament("whole", starts);
    const [was, said] = [await settings(t.stageId), await lines(t)];
    const { answer, waited } = await whileTheySave(t, theirs, act);
    expect(waited, "STAGING: the press never waited for the other desk").toBe(true);
    expect(await settings(t.stageId), "the round is not as the other desk left it").toEqual({ ...was, ...theirs });
    expect(answer.ok, "TAKEN, off a round that is gone").toBe(false);
    expect(answer.error).toMatch(/reload/i);
    expect(await lines(t), "nothing changed, so nothing is written in Recent changes").toBe(said);
    expect(await press(() => act(t.stageId)), "pressed again").toMatchObject({ ok: true });
  });

  /** GREEN today, and to stay so: a cure that refuses whenever it had to wait turns these red. */
  it.each(MOVED)("CONTROL M. the same press ($what), but the other desk saves the round as it was: taken", async ({ starts, act, alone }) => {
    const t = await tournament("whole", starts);
    const { answer, waited } = await whileTheySave(t, await settings(t.stageId), act);
    expect(waited, "STAGING: the press never waited for the other desk").toBe(true);
    expect(answer).toMatchObject({ ok: true });
    expect(await settings(t.stageId)).toMatchObject(alone);
  });

  /** A round's course is changed by Save on the round, and by its own press beside the round's name. */
  const COURSE_DOORS: Record<string, (stageId: string, courseId: string) => Promise<{ ok: boolean; error?: string }>> = {
    "Save on the round": (stageId, courseId) => saveRound(stageId, { course: { courseId } }),
    "the course's own press": (stageId, courseId) => setStageCourse(stageId, courseId),
  };
  /**
   * The course sent was asked for the card a GROSS medal needs. Made net meanwhile, the round was left at pars and no index, published.
   * RED by the course's own press until 24 Dec 2026: only Save looked at the round again.
   */
  it.each(Object.keys(COURSE_DOORS))("M. %s moves a gross medal to a course with pars alone, and it becomes net: it stays where it is, and pressed again the course is refused", async (door) => {
    const t = await tournament("whole", MEDAL);
    const name = `${TAG} pars alone ${made} ${RUN}`;
    const { id: courseId } = await prisma.course.create({ data: { organizationId: org, name, city: "", ...CARDS.pars } });
    const move = (id: string) => COURSE_DOORS[door](id, courseId);
    const at = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { courseId: true } })).courseId;
    const { answer, waited } = await whileTheySave(t, { scoringBasis: "net" }, move);
    expect(waited, "STAGING: the press never waited for the other desk").toBe(true);
    expect(await at(), "a published net medal stands at a course with no stroke index").toBeNull();
    expect(answer.ok).toBe(false);
    expect(answer.error).toMatch(/reload/i);
    const again = await press(() => move(t.stageId));
    expect(again.ok, "pressed again").toBe(false);
    expect(again.error).toContain(name);
    expect(await at()).toBeNull();
    // CONTROL: gross still, it may go there.
    const gross = await tournament("whole", MEDAL);
    expect(await press(() => move(gross.stageId))).toMatchObject({ ok: true });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: gross.stageId }, select: { courseId: true } })).courseId).toBe(courseId);
  });

  /** Tees are asked for no card and worked out on none of the round's terms, so a press on the tees alone does not send anybody back to the start. */
  it("CONTROL M. only the tees are changed, by the course's own press, and the allowance goes from 95% to 80%: the tees are taken and the 80 kept", async () => {
    const t = await tournament("whole", NET_95);
    const { id: teeId } = await prisma.tee.create({ data: { courseId: t.courseId, name: `${TAG} Blue`, position: 0, courseRating: 70.1, slopeRating: 125, par: 73 } });
    const { answer, waited } = await whileTheySave(t, { handicapAllowance: 80 }, (id) => setStageCourse(id, null, undefined, false, teeId));
    expect(waited, "STAGING: the press never waited for the other desk").toBe(true);
    expect(answer).toMatchObject({ ok: true });
    expect(await prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { teeId: true, handicapAllowance: true } })).toEqual({ teeId, handicapAllowance: 80 });
  });

  /** A day is worked out on none of the round's terms, so a Save of the day alone does not send her back to the start. */
  it("CONTROL M. Save changes only the day, and the round becomes Stableford: the day is taken and the Stableford kept", async () => {
    const t = await tournament("whole", MEDAL);
    const { answer, waited } = await whileTheySave(t, { format: "Stableford", scoringBasis: "net" }, (id) => saveRound(id, { playedOn: "2031-05-04" }));
    expect(waited, "STAGING: the press never waited for the other desk").toBe(true);
    expect(answer).toMatchObject({ ok: true });
    expect(await prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { format: true, playedOn: true } })).toEqual({ format: "Stableford", playedOn: "2031-05-04" });
  });
});

/**
 * THE WORDS ARE NOT ENOUGH: NOBODY MAY BE RANKED BENEATH THEM. A cure that shows the words and leaves the rows as they were passes every
 * row that asks for the words, so these ask what is worked off the table: a cut, a prize, a pairs' total, a nine-hole round.
 */
describe("while the words are shown, nothing is worked off the table under them", () => {
  const OVER = PARS.map((p) => p + 1);
  const says = (t: Made, what: "points" | "net scores", over = false) => boardWords("Round 1", t.courseName, what, over);
  const completeNow = (t: Made) => prisma.event.update({ where: { id: t.eventId }, data: { status: "completed", completedAt: new Date() } });
  const secondRound = (t: Made, round: Round, over: { cutEnabled?: boolean; cutCount?: number } = {}) =>
    prisma.stage.create({
      data: { eventId: t.eventId, position: 1, holes: 18, playedOn: "2031-05-04", nine: "full", lineupPublished: true, ...round, ...over },
      select: { id: true },
    });

  /** Three players and their approved cards, every hole one over, the round closed. */
  async function field(holds: Holds, round: Round = STABLEFORD) {
    const t = await tournament(holds, round);
    const strokes = J(OVER.slice(0, round.holes ?? 18));
    const three = [
      { name: "Ann", handicap: 0 },
      { name: "Ben", handicap: 9 },
      { name: "Cal", handicap: 18 },
    ];
    for (const [i, p] of three.entries()) {
      const playerId = await golfer(t.eventId, p.name, i + 1, p.handicap);
      await prisma.scorecard.create({ data: { eventId: t.eventId, stageId: t.stageId, playerId, strokes, status: "approved" } });
    }
    await prisma.stage.update({ where: { id: t.stageId }, data: { closedAt: new Date() } });
    return t;
  }

  /** GREEN today. */
  it("W1. a cut out of it is refused in the same words, and with a whole card the same cut can be made", async () => {
    const t = await field("pars");
    await secondRound(t, STABLEFORD, { cutEnabled: true, cutCount: 2 });
    expect(await strokeCutJudged(t.eventId, t.stageId)).toMatchObject({ refusal: says(t, "points") });
    const whole = await field("whole");
    await secondRound(whole, STABLEFORD, { cutEnabled: true, cutCount: 2 });
    const judged = await strokeCutJudged(whole.eventId, whole.stageId);
    expect(judged.refusal, "CONTROL").toBeNull();
    expect(judged.made, "CONTROL").not.toBeNull();
  });

  /** RED, on the sentence. The places are green today, and are asked first. */
  it("W2. play is over and it is not completed: the prizes list everybody with no place, and say why", async () => {
    const t = await field("pars");
    const list = prizeFieldFor((await loadEventState(t.eventId))!, await prizeAwardWhenNow(t.eventId));
    expect(list.awardRefusal, "FIXTURE: play is over").toBeNull();
    expect(list.players.map((p) => p.place)).toEqual([null, null, null]);
    expect(JSON.stringify(list)).toContain(
      `Nobody has a place: ${t.courseName} has no stroke index on its card. Choose a winner only if the committee has worked the result out by hand.`,
    );
  });

  /** RED once completed. Live is green today, and is asked first. */
  it("W3. a round of nine holes: the words and no rows, live and completed", async () => {
    const t = await field("pars", { ...STABLEFORD, holes: 9, nine: "front" });
    const read = async () => {
      const state = (await loadEventState(t.eventId))!;
      return { says: boardWaitsFor(state), rows: standingRows(state).length };
    };
    expect(await read()).toEqual({ says: says(t, "points"), rows: 0 });
    await completeNow(t);
    expect(await read()).toEqual({ says: says(t, "points", true), rows: 0 });
  });

  /** GREEN today. */
  it("CONTROL W3. the same nine holes with the index in: three rows, and no words", async () => {
    const t = await field("whole", { ...STABLEFORD, holes: 9, nine: "front" });
    const state = (await loadEventState(t.eventId))!;
    expect([boardWaitsFor(state), standingRows(state).length]).toEqual([null, 3]);
  });

  /** Two rounds of a net four-ball, the same two pairs in each, every ball in and both rounds closed. */
  async function pairs(holds: Holds) {
    const NET_FOUR_BALL: Round = { type: "Stroke Play Round", format: "Four-Ball", scoringBasis: "net", handicapAllowance: 100 };
    const t = await tournament(holds, NET_FOUR_BALL);
    const second = await secondRound(t, NET_FOUR_BALL);
    const sides = [
      { name: "blues", who: [await golfer(t.eventId, "Ann", 1), await golfer(t.eventId, "Amy", 2)], strokes: PARS },
      { name: "whites", who: [await golfer(t.eventId, "Ben", 3), await golfer(t.eventId, "Bob", 4)], strokes: OVER },
    ];
    for (const stageId of [t.stageId, second.id]) {
      for (const [seed, side] of sides.entries()) {
        const members = { create: side.who.map((playerId, position) => ({ playerId, position })) };
        const { id: teamId } = await prisma.team.create({ data: { eventId: t.eventId, stageId, name: `${TAG} ${side.name}`, seed, members }, select: { id: true } });
        for (const playerId of side.who) await prisma.teamScorecard.create({ data: { eventId: t.eventId, stageId, teamId, playerId, strokes: J(side.strokes) } });
      }
      await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    }
    return t;
  }
  const totals = async (t: Made) => {
    const read = await eventPairTotals((await loadEventState(t.eventId))!);
    return { none: read?.none, places: read?.rows.map((r) => r.place), first: read?.firstPlace ?? null };
  };

  /** RED once completed. Live is green today, and is asked first. */
  it("W4. the pairs' total over two rounds: the words and no place for a pair, live and completed", async () => {
    const t = await pairs("pars");
    expect(await totals(t)).toEqual({ none: says(t, "net scores"), places: [null, null], first: null });
    await completeNow(t);
    expect(await totals(t)).toEqual({ none: says(t, "net scores", true), places: [null, null], first: null });
  });

  /** GREEN today. */
  it("CONTROL W4. with the index in, the pairs are first and second", async () => {
    const read = await totals(await pairs("whole"));
    expect(read.none).toBeNull();
    expect(read.places).toEqual([1, 2]);
  });
});
