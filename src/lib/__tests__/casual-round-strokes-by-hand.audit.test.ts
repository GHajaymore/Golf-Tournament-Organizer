import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

let session: { email: string; name: string; eventId: string; role: string; viewRole: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, renewSession: async () => false, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { createMatch } = await import("@/app/actions/match-setup");
const { setStageCourse } = await import("@/app/actions/courses");
const { QUICK_ROUND_FORMATS, planMatch, matchNeedsCard } = await import("@/lib/domain/quick-match");
const { loadEventState } = await import("@/lib/services/tournament");
const { matchCardFor } = await import("@/lib/services/match-card");
const { teamsForStage } = await import("@/lib/services/teams");
const { roundCard } = await import("@/lib/services/course-resolution");
const { matchStrokesPerHole } = await import("@/lib/domain/team");
const { holeStrokesReceived } = await import("@/lib/domain/stroke");
const { resolveMatchEntry } = await import("@/lib/domain/match-entry");
const { needsCourseData, hasCourseData } = await import("@/lib/courses");
const { playersOnScratchByDefault, scratchNote } = await import("@/components/NewMatchForm");
const { readSource } = await import("./source");

/**
 * THE CASUAL ROUND GIVES THE STROKES THE RULES GIVE, worked by hand
 * (Golf Product Lead, row 2 of 8 Dec 2026).
 *
 * A net Sunday four-ball is the free tier's whole promise, and twelve audit
 * files on the casual round covered privacy, money and expiry without one cell
 * that worked the STROKES. This file sets rounds up the way `/match/new` does
 * (`createMatch`, the form's own payload) and reads the strokes back through
 * the readers the casual screen draws its dots from:
 *
 *   singles match   `matchCardFor` (the match card: `matchHandicapFor` and
 *                   `matchStrokesGiven` over the match's own card)
 *   four-ball       `matchCardFor`'s side shots, AND Score entry's team card
 *                   (`teamsForStage` per player, off the lowest of the four,
 *                   `matchStrokesPerHole`)
 *   foursomes       Score entry's side card: `teamsForStage`'s side figure,
 *                   off the lower side
 *   medal and       Score entry's stroke card: `strokeHandicapFor`, then
 *   Stableford      `holeStrokesReceived` over the round's card (`roundCard`)
 *
 * THE EXPECTATIONS ARE WORKED ON PAPER, NOT BY THE CODE'S ROUTE. The Rules of
 * Handicapping, 6.1b, 6.2 and Appendix C:
 *
 *   Course Handicap  = Index x Slope / 113 + (Course Rating - Par), unrounded
 *   Playing Handicap = Course Handicap x allowance, rounded ONCE, .5 upwards
 *                      (+ the par difference for tees of a higher par, 6.2b,
 *                      in stroke play and match play; never in Stableford)
 *   singles match    100%, the higher receives the full difference
 *   four-ball match  90% of each, everybody off the lowest of the four
 *   foursomes match  50% of the side's COMBINED unrounded course handicaps,
 *                    the higher side receives the difference
 *   medal, Stableford 95%
 *   nine holes       half the index, to a tenth, .05 to the larger (6.1b);
 *                    the app holds no nine-hole ratings, so a nine is CR / 2
 *                    and par / 2 (its documented approximation; both nines
 *                    here are par 36, so par / 2 is the nine's own par)
 *   strokes          dealt one at a time, hardest hole first, a second lap
 *                    when there are more than holes; a plus figure is handed
 *                    BACK one at a time from the easiest hole first
 *
 * The playing handicaps below were worked with a pencil (figures to four
 * places beside them) and are ALSO re-derived in whole numbers — every figure
 * is an exact count of 1,130,000ths of a stroke — so that the expectation
 * shares neither formula nor floating point with the code. The dealing of
 * strokes is a loop over holes sorted by index, not a division and remainder.
 *
 * Indexes have a decimal place (7.6, 12.4, 18.5, 23.3, +2.4) and the rated
 * tees (72.3 / 136, par 72) were chosen so that ROUNDING FIRST gives a
 * different answer somewhere at every allowance: 18.5 at 95% (21, not 22),
 * 7.6 and 23.3 at 90%, the second foursomes side (25, not 26), the plus
 * player at 95% and 90%. With no ratings the index is the course handicap
 * (the app's documented fallback), and 7.6 and 12.4 at 95% show it there.
 *
 * Measured 8 Dec 2026: every cell of every format agreed with the Rules except
 * ONE reader — the tap card's shots on a foursomes match (see that block),
 * found here as an `it.fails` and fixed the same day.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/casual-round-strokes-by-hand.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-casual-strokes";
const EMAIL = `${TAG}-host@example.invalid`;

// ─── The card, as a club prints it ──────────────────────────────────────────
// Odd indexes out, even home, the usual way. Both nines are par 36.
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6];
// The ladies' set: one par-3 played as a par 4 from the forward tee, so par 73.
const RED_PARS = PARS.map((p, i) => (i === 2 ? 4 : p));

/** The rated whites (CR 72.3, slope 136, par 72) and the ladies' reds (73.9, 127, par 73). */
const WHITE = { crH: 7230, slope: 136, parH: 7200 };
const RED = { crH: 7390, slope: 127, parH: 7300 };
/** A nine off the whites, as the app takes it: CR / 2, the 18-hole slope, par / 2. */
const WHITE_NINE = { crH: 3615, slope: 136, parH: 3600 };

// ─── Who plays ──────────────────────────────────────────────────────────────
// Invented names, and the index as it is typed on the form.
const ALDER = { name: `${TAG} Alder`, typed: "7.6", tenths: 76, nineTenths: 38 };
const BIRCH = { name: `${TAG} Birch`, typed: "12.4", tenths: 124, nineTenths: 62 };
const CEDAR = { name: `${TAG} Cedar`, typed: "18.5", tenths: 185, nineTenths: 93 };
const DAMSON = { name: `${TAG} Damson`, typed: "23.3", tenths: 233, nineTenths: 117 };
/** A plus handicap, typed as the card shows it. */
const ELM = { name: `${TAG} Elm`, typed: "+2.4", tenths: -24, nineTenths: -12 };
type Golfer = typeof ALDER;
/** Rule 6.1b, by hand: 7.6 -> 3.8, 12.4 -> 6.2, 18.5 -> 9.25 -> 9.3, 23.3 -> 11.65 -> 11.7, +2.4 -> +1.2. */
const NINE_INDEX_ON_PAPER: Record<string, number> = { "7.6": 3.8, "12.4": 6.2, "18.5": 9.3, "23.3": 11.7, "+2.4": -1.2 };

// ─── The figures, worked with a pencil ──────────────────────────────────────
// Order: Alder 7.6, Birch 12.4, Cedar 18.5, Damson 23.3, Elm +2.4.
// Course Handicaps off the whites, 18 holes: 9.4469, 15.2239, 22.5655, 28.3425, -2.5885.
// Off the whites, a nine (indexes 3.8 ... -1.2, CR 36.15): 4.7235, 7.6119, 11.3429, 14.2314, -1.2942.
// Unrated: the index itself.
const PAPER = {
  rated18: { 100: [9, 15, 23, 28, -3], 95: [9, 14, 21, 27, -2], 90: [9, 14, 20, 26, -2], foursomes: [12, 25] },
  rated9: { 100: [5, 8, 11, 14, -1], 95: [4, 7, 11, 14, -1], 90: [4, 7, 10, 13, -1], foursomes: [6, 13] },
  unrated18: { 100: [8, 12, 19, 23, -2], 95: [7, 12, 18, 22, -2], 90: [7, 11, 17, 21, -2], foursomes: [10, 21] },
  unrated9: { 100: [4, 6, 9, 12, -1], 95: [4, 6, 9, 11, -1], 90: [3, 6, 8, 11, -1], foursomes: [5, 11] },
} as const;
const FIELD: Golfer[] = [ALDER, BIRCH, CEDAR, DAMSON, ELM];

// ─── The same figures in whole numbers (a second route, no floating point) ──
type Rating = { crH: number; slope: number; parH: number } | null;
/** Course Handicap x 11,300, exactly. Index in tenths, ratings in hundredths. */
function courseHandicapTimes11300(indexTenths: number, tee: Rating): number {
  if (!tee) return indexTenths * 1130;
  return indexTenths * tee.slope * 10 + (tee.crH - tee.parH) * 113;
}
/** n / d to the nearest whole number, a half upwards (so -2.5 is -2), for d > 0. */
function nearestHalfUp(n: number, d: number): number {
  const q = Math.floor((2 * n + d) / (2 * d));
  return q === 0 ? 0 : q;
}
function playingOnRoute(g: Golfer, tee: Rating, nine: boolean, pct: number): number {
  return nearestHalfUp(courseHandicapTimes11300(nine ? g.nineTenths : g.tenths, tee) * pct, 1_130_000);
}
function foursomesSideOnRoute(a: Golfer, b: Golfer, tee: Rating, nine: boolean): number {
  const sum = courseHandicapTimes11300(nine ? a.nineTenths : a.tenths, tee) + courseHandicapTimes11300(nine ? b.nineTenths : b.tenths, tee);
  return nearestHalfUp(sum * 50, 1_130_000);
}

/**
 * Strokes dealt like cards: one per hole, hardest (lowest index) first, round
 * again when there are more strokes than holes. A negative figure hands
 * strokes BACK, one per hole, easiest (highest index) first.
 */
function dealt(strokes: number, indexes: number[]): number[] {
  const out = indexes.map(() => 0);
  const hardestFirst = indexes.map((s, h) => ({ s, h })).sort((x, y) => x.s - y.s).map((x) => x.h);
  for (let k = 0; k < Math.abs(strokes); k += 1) {
    if (strokes > 0) out[hardestFirst[k % indexes.length]] += 1;
    else out[hardestFirst[indexes.length - 1 - (k % indexes.length)]] -= 1;
  }
  return out;
}

type Shape = { holes: 18 | 9; nine?: "front" | "back"; label: string };
const SHAPES: Shape[] = [
  { holes: 18, label: "eighteen" },
  { holes: 9, nine: "front", label: "the front nine" },
  { holes: 9, nine: "back", label: "the back nine" },
];
type Venue = "rated" | "unrated";
/** The club's 18-hole indexes of the holes played, in playing order. */
const indexesFor = (shape: Shape) => (shape.holes === 18 ? SI : shape.nine === "back" ? SI.slice(9) : SI.slice(0, 9));
const paperFor = (venue: Venue, shape: Shape) => PAPER[`${venue}${shape.holes === 18 ? "18" : "9"}` as keyof typeof PAPER];
const at = (g: Golfer, row: readonly number[]) => row[FIELD.indexOf(g)];

// ─── Fixture ────────────────────────────────────────────────────────────────
let orgId = "";
const courseIds: Record<Venue, string> = { rated: "", unrated: "" };
let ladyMemberId = "";
let made = 0;

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { OR: [{ name: { startsWith: TAG } }, { organizationId: { in: ids } }] } });
  await prisma.course.deleteMany({ where: { OR: [{ name: { startsWith: TAG } }, { organizationId: { in: ids } }] } });
  await prisma.member.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organizationMember.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.subscription.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} host` }, select: { id: true } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} personal`, kind: "personal" }, select: { id: true } })).id;
  await prisma.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role: "owner" } });
  const card = {
    organizationId: orgId,
    city: "",
    pars: JSON.stringify(PARS),
    yards: JSON.stringify(PARS.map((p) => p * 100)),
    strokeIndex: JSON.stringify(SI),
  };
  courseIds.rated = (await prisma.course.create({ data: { ...card, name: `${TAG} rated` }, select: { id: true } })).id;
  await prisma.tee.create({
    data: { courseId: courseIds.rated, name: `${TAG} White`, gender: "any", courseRating: 72.3, slopeRating: 136, par: 72, position: 0 },
  });
  await prisma.tee.create({
    data: {
      courseId: courseIds.rated, name: `${TAG} Red`, gender: "women", courseRating: 73.9, slopeRating: 127, par: 73,
      pars: JSON.stringify(RED_PARS), position: 1,
    },
  });
  courseIds.unrated = (await prisma.course.create({ data: { ...card, name: `${TAG} unrated` }, select: { id: true } })).id;
  // A member of the host's own club who plays the ladies' set: the route a woman reaches other tees on a casual round.
  ladyMemberId = (
    await prisma.member.create({ data: { organizationId: orgId, name: `${TAG} Fern`, gender: "F", handicap: 18.5 }, select: { id: true } })
  ).id;
  session = { email: EMAIL, name: `${TAG} host`, eventId: "", role: "admin", viewRole: "admin" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

// ─── Setting a round up as the form does, and reading it back ───────────────
type Who = { name: string; typed: string; memberId?: string };
async function setUp(args: { format: string; who: Who[]; shape: Shape; courseId: string | null; useHandicaps: boolean; label: string }) {
  const name = `${TAG} ${args.label} #${(made += 1)}`;
  const res = await createMatch({
    // The form's own payload: a level round sends 0 for everybody (`NewMatchForm`).
    players: args.who.map((p) => ({ name: p.name, handicap: args.useHandicaps ? p.typed : 0, memberId: p.memberId })),
    format: args.format,
    holes: args.shape.holes,
    nine: args.shape.nine,
    useHandicaps: args.useHandicaps,
    courseId: args.courseId,
    name,
  });
  expect(res, `${args.label}: the round is set up`).toMatchObject({ ok: true });
  const eventId = res.eventId!;
  const stage = await prisma.stage.findFirstOrThrow({ where: { eventId } });
  const players = await prisma.player.findMany({ where: { eventId }, select: { id: true, name: true, handicap: true, gender: true } });
  const idOf = new Map(players.map((p) => [p.name, p.id]));
  const nameOf = new Map(players.map((p) => [p.id, p.name]));
  const match = await prisma.match.findFirst({ where: { eventId } });
  const state = (await loadEventState(eventId))!;
  return { eventId, stage, players, idOf, nameOf, match, state };
}
type Round = Awaited<ReturnType<typeof setUp>>;

/** The singles match card: each player's shots per hole, by name. */
async function singlesShots(r: Round): Promise<Map<string, number[]> | null> {
  const card = await matchCardFor({ match: r.match! });
  if (!card.matchShots) return null;
  return new Map([
    [r.nameOf.get(r.match!.playerAId)!, card.matchShots.a],
    [r.nameOf.get(r.match!.playerBId)!, card.matchShots.b],
  ]);
}

/** A side match's card (`matchCardFor`): each player's shots per hole, by name. */
async function sideCardShots(r: Round): Promise<{ shots: Map<string, number[]> | null; strokeIndex: number[] }> {
  const card = await matchCardFor({ match: r.match! });
  return { shots: card.match.sideShots ? new Map(card.match.sideShots.map((s) => [s.name, s.perHole])) : null, strokeIndex: card.strokeIndex };
}

/**
 * Score entry's team card, as `/entry` composes it: what each ball (or each
 * side, for a shared ball) plays off from `teamsForStage`, off the lowest in
 * the match, allocated by `matchStrokesPerHole` over the round's card.
 */
async function entryTeamShots(r: Round, strokeIndex: number[]) {
  const teams = await teamsForStage(r.eventId, r.stage.id, r.stage.format, r.stage.handicapAllowance, r.stage.holes, r.stage.allowanceWeights, null);
  const sharedBall = r.stage.format === "Foursomes";
  const figures = sharedBall ? teams.map((t) => t.playingHandicap) : teams.flatMap((t) => t.members.map((m) => m.playing ?? 0));
  const low = Math.min(...figures.map((n) => Math.round(n)));
  const perPlayer = new Map<string, { playing: number; shots: number[] }>();
  const perSide = new Map<string, { playing: number; shots: number[] }>();
  for (const t of teams) {
    perSide.set(t.name, { playing: t.playingHandicap, shots: matchStrokesPerHole(t.playingHandicap, low, strokeIndex) });
    for (const m of t.members) {
      perPlayer.set(m.name, { playing: m.playing ?? 0, shots: matchStrokesPerHole(m.playing ?? 0, low, strokeIndex) });
    }
  }
  return { perPlayer, perSide };
}

/** Score entry's stroke card: `strokeHandicapFor`, dealt by `holeStrokesReceived` over the round's card. */
async function strokeCardShots(r: Round) {
  const venue = r.stage.courseId ? await prisma.course.findUnique({ where: { id: r.stage.courseId } }) : null;
  const card = roundCard(r.stage, r.state.event, venue);
  const n = r.stage.holes === 9 ? 9 : 18;
  const out = new Map<string, { playing: number; shots: number[] }>();
  for (const p of r.state.confirmed) {
    const playing = r.state.strokeHandicapFor(p.id, r.stage.id);
    out.set(p.name, { playing, shots: Array.from({ length: n }, (_, h) => holeStrokesReceived(playing, card.strokeIndex[h] ?? 18, n)) });
  }
  return out;
}

// ─── The worked figures agree with themselves ───────────────────────────────
describe("the pencil and the whole-number route give the same playing handicaps", () => {
  it("the nine-hole indexes are Rule 6.1b's", () => {
    for (const g of FIELD) expect(g.nineTenths / 10, g.typed).toBe(NINE_INDEX_ON_PAPER[g.typed]);
  });
  for (const venue of ["rated", "unrated"] as const) {
    for (const holes of [18, 9] as const) {
      it(`${venue}, ${holes} holes`, () => {
        const tee = venue === "rated" ? (holes === 18 ? WHITE : WHITE_NINE) : null;
        const paper = PAPER[`${venue}${holes}` as keyof typeof PAPER];
        for (const pct of [100, 95, 90] as const) {
          expect(FIELD.map((g) => playingOnRoute(g, tee, holes === 9, pct)), `${pct}%`).toEqual([...paper[pct]]);
        }
        expect([foursomesSideOnRoute(ALDER, BIRCH, tee, holes === 9), foursomesSideOnRoute(CEDAR, DAMSON, tee, holes === 9)]).toEqual([...paper.foursomes]);
      });
    }
  }
  it("the ladies' set by hand: 18.5 off 73.9 / 127, par 73 is 21.6920; 22 at 100%, 21 at 95%", () => {
    expect(playingOnRoute(CEDAR, RED, false, 100)).toBe(22);
    expect(playingOnRoute(CEDAR, RED, false, 95)).toBe(21);
  });
  it("CONTROL: rounding first WOULD give different figures here, so the cells can tell the two apart", () => {
    // 18.5 off the whites: 22.5655 -> 23, x 0.95 = 21.85 -> 22, where the Rule gives 21.
    expect(Math.round(Math.round(22.5655) * 0.95)).toBe(22);
    expect(at(CEDAR, PAPER.rated18[95])).toBe(21);
    // The second foursomes side: 23 + 28 = 51, half is 25.5 -> 26, where the Rule gives 25.
    expect(PAPER.rated18.foursomes[1]).toBe(25);
  });
});

// ─── Every casual format, net, over 18 and each nine, rated and unrated ─────
const MATCH_PLAY = "Match Play";
const STROKE_PLAY = "Stroke Play";
const STABLEFORD = "Modified Stableford";
const FOUR_BALL = "Four-Ball";
const FOURSOMES = "Foursomes";

describe("the casual round's formats are the ones this file works", () => {
  it("every format on the setup screen has cells here", () => {
    expect(QUICK_ROUND_FORMATS.map((f) => f.name).sort()).toEqual([FOUR_BALL, FOURSOMES, MATCH_PLAY, STABLEFORD, STROKE_PLAY].sort());
  });
});

for (const venue of ["rated", "unrated"] as const) {
  for (const shape of SHAPES) {
    const indexes = indexesFor(shape);
    const paper = paperFor(venue, shape);
    const where = `${venue === "rated" ? "a rated course" : "a card with no ratings"}, ${shape.label}`;

    describe(`net, ${where}`, () => {
      it(`${MATCH_PLAY}: the higher handicap receives the full difference (100%), on the hardest holes of the holes played`, async () => {
        const r = await setUp({ format: MATCH_PLAY, who: [ALDER, BIRCH], shape, courseId: courseIds[venue], useHandicaps: true, label: `match ${venue} ${shape.label}` });
        const a = at(ALDER, paper[100]);
        const b = at(BIRCH, paper[100]);
        expect(r.state.matchHandicapFor(r.idOf.get(ALDER.name)!, r.match!.id), "Alder plays off").toBe(a);
        expect(r.state.matchHandicapFor(r.idOf.get(BIRCH.name)!, r.match!.id), "Birch plays off").toBe(b);
        const shots = await singlesShots(r);
        expect(shots, "a net match on a card draws its shots").not.toBeNull();
        expect(shots!.get(ALDER.name), "the low player receives nothing").toEqual(dealt(0, indexes));
        expect(shots!.get(BIRCH.name)).toEqual(dealt(b - a, indexes));
      });

      for (const format of [STROKE_PLAY, STABLEFORD]) {
        it(`${format}: 95% of each course handicap, rounded once; the plus player hands strokes back from the easiest hole`, async () => {
          const r = await setUp({ format, who: FIELD, shape, courseId: courseIds[venue], useHandicaps: true, label: `${format} ${venue} ${shape.label}` });
          const card = await strokeCardShots(r);
          for (const g of FIELD) {
            const want = at(g, paper[95]);
            expect(card.get(g.name)!.playing, `${g.typed} plays off`).toBe(want);
            expect(card.get(g.name)!.shots, `${g.typed}'s strokes`).toEqual(dealt(want, indexes));
          }
          // A plus handicap gives a stroke on a hole, never two (|figure| is below the holes played).
          expect(Math.min(...card.get(ELM.name)!.shots)).toBe(-1);
          expect(card.get(ELM.name)!.shots.reduce((s, n) => s + n, 0)).toBe(at(ELM, paper[95]));
        });
      }

      it(`${FOUR_BALL}: 90% of each, then everybody off the lowest of the four`, async () => {
        const r = await setUp({ format: FOUR_BALL, who: [ALDER, BIRCH, CEDAR, DAMSON], shape, courseId: courseIds[venue], useHandicaps: true, label: `fourball ${venue} ${shape.label}` });
        const four = [ALDER, BIRCH, CEDAR, DAMSON];
        const low = Math.min(...four.map((g) => at(g, paper[90])));
        const side = await sideCardShots(r);
        const entry = await entryTeamShots(r, side.strokeIndex);
        expect(side.shots, "a net four-ball's card names each player's shots").not.toBeNull();
        for (const g of four) {
          const want = dealt(at(g, paper[90]) - low, indexes);
          expect(entry.perPlayer.get(g.name)!.playing, `${g.typed} plays off (Score entry)`).toBe(at(g, paper[90]));
          expect(entry.perPlayer.get(g.name)!.shots, `${g.typed} on Score entry's card`).toEqual(want);
          expect(side.shots!.get(g.name), `${g.typed} on the match card`).toEqual(want);
        }
      });

      it(`${FOURSOMES}: 50% of the side's combined course handicaps, the higher side receives the difference`, async () => {
        const r = await setUp({ format: FOURSOMES, who: [ALDER, BIRCH, CEDAR, DAMSON], shape, courseId: courseIds[venue], useHandicaps: true, label: `foursomes ${venue} ${shape.label}` });
        const [ab, cd] = paper.foursomes;
        const card = await matchCardFor({ match: r.match! });
        const entry = await entryTeamShots(r, card.strokeIndex);
        const sides = [...entry.perSide.values()];
        expect(sides.map((s) => s.playing), "each side plays off").toEqual([ab, cd]);
        expect(sides.map((s) => s.shots)).toEqual([dealt(0, indexes), dealt(cd - ab, indexes)]);
        // And the tap card: every partner's row carries their SIDE's strokes, never a share of their own.
        const tap = new Map((card.match.sideShots ?? []).map((s) => [s.name, s.perHole]));
        for (const g of [ALDER, BIRCH]) expect(tap.get(g.name), `${g.typed} on the tap card`).toEqual(dealt(0, indexes));
        for (const g of [CEDAR, DAMSON]) expect(tap.get(g.name), `${g.typed} on the tap card`).toEqual(dealt(cd - ab, indexes));
      });
    });
  }
}

// ─── A plus handicap in a match ─────────────────────────────────────────────
describe("a plus handicap in a match plays off the low and gives the others the whole difference", () => {
  const indexes = SI;
  it(`${MATCH_PLAY}: +2.4 (plays off plus 3) v 23.3 (28) — 31 strokes, two on the 13 hardest holes, one on the rest`, async () => {
    const r = await setUp({ format: MATCH_PLAY, who: [ELM, DAMSON], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "match plus" });
    const shots = (await singlesShots(r))!;
    expect(shots.get(ELM.name), "the plus player receives nothing and gives nothing").toEqual(dealt(0, indexes));
    expect(shots.get(DAMSON.name)).toEqual(dealt(28 - -3, indexes));
    expect(shots.get(DAMSON.name)!.filter((n) => n === 2)).toHaveLength(13);
  });

  it(`${FOUR_BALL}: +2.4 (plus 2 at 90%) is the low; the others receive 90% figure + 2`, async () => {
    const four = [ELM, CEDAR, BIRCH, DAMSON];
    const r = await setUp({ format: FOUR_BALL, who: four, shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "fourball plus" });
    const side = await sideCardShots(r);
    const entry = await entryTeamShots(r, side.strokeIndex);
    for (const g of four) {
      const want = dealt(at(g, PAPER.rated18[90]) - -2, indexes);
      expect(entry.perPlayer.get(g.name)!.shots, `${g.typed} on Score entry's card`).toEqual(want);
      expect(side.shots!.get(g.name), `${g.typed} on the match card`).toEqual(want);
    }
  });
});

// ─── FOUND, then fixed: the match card priced a foursomes side as four balls ─
describe("the match card's shots for a foursomes match are the SIDE's", () => {
  /**
   * FOUND by this file (8 Dec 2026) and fixed in `services/match-card.ts`
   * through `sideMatchShots` (`domain/side-match-shots.ts`).
   *
   * Score entry's side card and the stored result price a foursomes side as the
   * Rules do: 50% of the two partners' combined course handicaps, the higher
   * side receiving the difference — 12 v 25 off the whites, so Cedar & Damson
   * receive 13, on S.I. 1-13, and Alder & Birch none (the cells above pass).
   *
   * `matchCardFor`'s `sideShots`, which the TAP card (`MatchKeeper`) prints as
   * "Shots here: …" under every hole, priced each partner ALONE through
   * `matchHandicapFor` (50% of their own figure: 5, 8, 11, 14) and takes the
   * strokes off the lowest single player, as a four-ball does. Measured here:
   * Birch 3 (S.I. 1-3), Cedar 6, Damson 9 — so the card names Birch, a partner
   * on the side that receives nothing, and gives the receiving side's holes
   * S.I. 10-13 to nobody. A foursomes is one ball: no partner receives a shot of
   * their own. Reached wherever a foursomes match is kept by tapping (a cup's
   * sessions are, by default; `matchKeptBy`). A casual foursomes is kept on
   * cards by default, where the side card is right.
   *
   * The ruling beside it: every player's row on the card carries their SIDE's
   * strokes, or the card names the side, never a partner's own share.
   */
  it("off the whites over eighteen: Cedar and Damson's side receives 13, Alder and Birch's none", async () => {
    const r = await setUp({ format: FOURSOMES, who: [ALDER, BIRCH, CEDAR, DAMSON], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "foursomes tap card" });
    const side = await sideCardShots(r);
    expect(side.shots, "the card names shots on a net foursomes").not.toBeNull();
    for (const g of [ALDER, BIRCH]) expect(side.shots!.get(g.name), g.typed).toEqual(dealt(0, SI));
    for (const g of [CEDAR, DAMSON]) expect(side.shots!.get(g.name), g.typed).toEqual(dealt(25 - 12, SI));
  });

  it("CONTROL for the finding: the old per-partner answer is a different card, so the cell above can tell them apart", () => {
    // 50% of 9.4469, 15.2239, 22.5655, 28.3425 = 4.72 -> 5, 7.61 -> 8, 11.28 -> 11, 14.17 -> 14; off the low 5: 0, 3, 6, 9.
    const perPartner = [ALDER, BIRCH, CEDAR, DAMSON].map((g) => playingOnRoute(g, WHITE, false, 50));
    expect(perPartner).toEqual([5, 8, 11, 14]);
    const old = perPartner.map((n) => dealt(n - 5, SI));
    const side = [0, 0, 13, 13].map((n) => dealt(n, SI));
    // Alder, the low player, receives nothing either way; Birch, Cedar and Damson are each wrong on the old card.
    expect(old[0]).toEqual(side[0]);
    for (const i of [1, 2, 3]) expect(old[i], [ALDER, BIRCH, CEDAR, DAMSON][i].typed).not.toEqual(side[i]);
  });

  it("greensomes on the same card path: 60% of the lower and 40% of the higher, combined, rounded once (12 v 25)", async () => {
    // Alder & Birch: 0.6 x 9.4469 + 0.4 x 15.2239 = 11.7577 -> 12. Cedar & Damson: 0.6 x 22.5655 + 0.4 x 28.3425 = 24.8763 -> 25.
    const greensomes = (a: Golfer, b: Golfer) => nearestHalfUp(courseHandicapTimes11300(a.tenths, WHITE) * 60 + courseHandicapTimes11300(b.tenths, WHITE) * 40, 1_130_000);
    expect([greensomes(ALDER, BIRCH), greensomes(CEDAR, DAMSON)]).toEqual([12, 25]);
    const r = await setUp({ format: FOURSOMES, who: [ALDER, BIRCH, CEDAR, DAMSON], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "greensomes tap card" });
    // Greensomes is not a casual format; the same fixture's round, re-set as greensomes, walks the same card path.
    await prisma.stage.update({ where: { id: r.stage.id }, data: { format: "Greensomes" } });
    const side = await sideCardShots(r);
    expect(side.shots, "the card names shots on a net greensomes").not.toBeNull();
    for (const g of [ALDER, BIRCH]) expect(side.shots!.get(g.name), g.typed).toEqual(dealt(0, SI));
    for (const g of [CEDAR, DAMSON]) expect(side.shots!.get(g.name), g.typed).toEqual(dealt(25 - 12, SI));
  });
});

// ─── Tees of a higher par (Rule 6.2b) ───────────────────────────────────────
describe("a member on the ladies' set (par 73) beside the whites (par 72)", () => {
  const FERN = { name: `${TAG} Fern`, typed: "18.5" };
  const fern = () => ({ ...FERN, memberId: ladyMemberId });

  it(`${STROKE_PLAY}: she plays off 95% of 21.6920 = 21, plus the stroke for the par (22); Birch 14`, async () => {
    const r = await setUp({ format: STROKE_PLAY, who: [BIRCH, fern()], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "medal ladies" });
    expect(r.players.find((p) => p.name === FERN.name)?.gender, "the member's roster row came with her").toBe("F");
    const card = await strokeCardShots(r);
    expect(card.get(FERN.name)!.playing).toBe(22);
    expect(card.get(FERN.name)!.shots).toEqual(dealt(22, SI));
    expect(card.get(BIRCH.name)!.playing).toBe(14);
  });

  it(`${STABLEFORD}: no stroke for the par where the score is counted against par — 21; Birch 14`, async () => {
    const r = await setUp({ format: STABLEFORD, who: [BIRCH, fern()], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "stableford ladies" });
    const card = await strokeCardShots(r);
    expect(card.get(FERN.name)!.playing).toBe(21);
    expect(card.get(BIRCH.name)!.playing).toBe(14);
  });

  it(`${MATCH_PLAY}: 22 + 1 = 23 against Birch's 15 — she receives 8`, async () => {
    const r = await setUp({ format: MATCH_PLAY, who: [BIRCH, fern()], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "match ladies" });
    const shots = (await singlesShots(r))!;
    expect(shots.get(FERN.name)).toEqual(dealt(8, SI));
    expect(shots.get(BIRCH.name)).toEqual(dealt(0, SI));
  });
});

// ─── No course: a net round is told, never quietly gross ────────────────────
describe("a net round with no course is told it needs one, never scored gross", () => {
  it("the setup screen says so where strokes are chosen", () => {
    const src = readSource("src", "components", "NewMatchForm.tsx");
    expect(src).toMatch(/Strokes are given by stroke index, so a course with its card filled in is needed before\s+this can be scored\./);
  });

  for (const format of [MATCH_PLAY, STROKE_PLAY, STABLEFORD, FOUR_BALL, FOURSOMES]) {
    it(`${format}: the plan needs a card, and Score entry asks for a course instead of a card`, async () => {
      const who = format === MATCH_PLAY ? [ALDER, BIRCH] : [ALDER, BIRCH, CEDAR, DAMSON];
      const planned = planMatch({ players: who.map((g) => ({ name: g.name, handicap: g.typed })), format, holes: 18, useHandicaps: true });
      expect(planned.ok && matchNeedsCard(planned.plan)).toBe(true);
      const r = await setUp({ format, who, shape: SHAPES[0], courseId: null, useHandicaps: true, label: `${format} no course` });
      expect(r.stage.scoringBasis, "it stays a net round").toBe("net");
      // `/entry`'s own two questions: does the scoring need a course, and is one known.
      expect(needsCourseData([{ format: r.stage.format, scoringBasis: r.stage.scoringBasis }])).toBe(true);
      expect(hasCourseData(r.state.event)).toBe(false);
      expect(await prisma.eventCourse.count({ where: { eventId: r.eventId } })).toBe(0);
    });
  }

  it(`${MATCH_PLAY}: the card draws no shots rather than gross ones, and a stroke card is refused with a reason`, async () => {
    const r = await setUp({ format: MATCH_PLAY, who: [ALDER, BIRCH], shape: SHAPES[0], courseId: null, useHandicaps: true, label: "match no course told" });
    expect(await singlesShots(r)).toBeNull();
    const resolved = resolveMatchEntry(
      { mode: "gross-cards", strokesA: new Array(18).fill(4), strokesB: new Array(18).fill(4) },
      { basis: r.stage.scoringBasis, handicapA: 8, handicapB: 15, strokeIndex: [], holes: 18, tiebreak: [] },
    );
    expect(resolved.net).toBe(true);
    expect(resolved.problem).toMatch(/no stroke index/);
  });
});

// ─── The round's course is changed after it was set up ───────────────────────
describe("a casual round moved to another course takes its match with it (F2, 13 Dec 2026)", () => {
  // Set up at the rated course and moved to the unrated one. From the pencil table: 9 and 15 become 8 and 12, so Birch's six
  // strokes become four; the foursomes sides 12 and 25 become 10 and 21, so thirteen become eleven.
  const NINE = SHAPES[1];
  async function moved(r: Round, nine?: string): Promise<Round> {
    session!.eventId = r.eventId;
    expect(await setStageCourse(r.stage.id, courseIds.unrated, nine)).toEqual({ ok: true });
    return {
      ...r,
      stage: await prisma.stage.findUniqueOrThrow({ where: { id: r.stage.id } }),
      match: await prisma.match.findFirstOrThrow({ where: { eventId: r.eventId } }),
      state: (await loadEventState(r.eventId))!,
    };
  }
  it(`${MATCH_PLAY}: the strokes are the new course's, and the match names no course of its own`, async () => {
    const r = await setUp({ format: MATCH_PLAY, who: [ALDER, BIRCH], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "moved singles" });
    expect((await singlesShots(r))!.get(BIRCH.name)).toEqual(dealt(6, SI));
    const after = await moved(r);
    expect((await singlesShots(after))!.get(BIRCH.name)).toEqual(dealt(4, SI));
    expect(after.match!.courseId).toBeNull();
    // The event goes too: the rated course left on its venues is whose tees a course with none would be priced off.
    const event = await prisma.event.findUniqueOrThrow({ where: { id: r.eventId }, select: { courseId: true, courses: { select: { courseId: true } } } });
    expect(event).toEqual({ courseId: courseIds.unrated, courses: [{ courseId: courseIds.unrated }] });
  });
  it("a match made before this fix, with the course copied onto it, moves as well", async () => {
    const r = await setUp({ format: FOURSOMES, who: [ALDER, BIRCH, CEDAR, DAMSON], shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "moved foursomes" });
    await prisma.match.update({ where: { id: r.match!.id }, data: { courseId: courseIds.rated } });
    const after = await moved(r);
    const { shots } = await sideCardShots(after);
    expect(shots!.get(CEDAR.name)).toEqual(dealt(11, SI));
    expect(shots!.get(ALDER.name)).toEqual(dealt(0, SI));
  });
  it("the nine goes with it, and a set of tees somebody named for the match does not", async () => {
    const r = await setUp({ format: MATCH_PLAY, who: [ALDER, BIRCH], shape: NINE, courseId: courseIds.rated, useHandicaps: true, label: "moved nine" });
    const after = await moved(r, "back");
    expect([after.stage.nine, after.match!.nine, after.match!.courseId]).toEqual(["back", "back", null]);
    const named = await setUp({ format: MATCH_PLAY, who: [ALDER, BIRCH], shape: NINE, courseId: courseIds.rated, useHandicaps: true, label: "named tees" });
    const tee = await prisma.tee.findFirstOrThrow({ where: { courseId: courseIds.rated, gender: "any" } });
    await prisma.match.update({ where: { id: named.match!.id }, data: { courseId: courseIds.rated, teeId: tee.id } });
    const kept = await moved(named, "back");
    expect([kept.match!.courseId, kept.match!.teeId, kept.match!.nine]).toEqual([courseIds.rated, tee.id, "front"]);
  });
});

// ─── A blank handicap in a net four-ball ────────────────────────────────────
describe("a blank handicap in a net four-ball plays off 0, and the screen names them", () => {
  const GUEST = { name: `${TAG} Guest`, typed: "" };
  it("the guest is the low (index 0 off the whites: 0.3 x 90% = 0); the others receive their full 90% figure", async () => {
    const four = [ALDER, GUEST, CEDAR, DAMSON];
    const r = await setUp({ format: FOUR_BALL, who: four, shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: true, label: "fourball blank" });
    expect(r.players.find((p) => p.name === GUEST.name)?.handicap).toBe(0);
    const side = await sideCardShots(r);
    const entry = await entryTeamShots(r, side.strokeIndex);
    expect(entry.perPlayer.get(GUEST.name)!.playing).toBe(0);
    expect(entry.perPlayer.get(GUEST.name)!.shots).toEqual(dealt(0, SI));
    for (const g of [ALDER, CEDAR, DAMSON]) {
      expect(entry.perPlayer.get(g.name)!.shots, g.typed).toEqual(dealt(at(g, PAPER.rated18[90]), SI));
      expect(side.shots!.get(g.name), g.typed).toEqual(dealt(at(g, PAPER.rated18[90]), SI));
    }
  });

  it("the form says, by name, who is being played off scratch", () => {
    const named = playersOnScratchByDefault([
      { name: ALDER.name, hcp: ALDER.typed },
      { name: GUEST.name, hcp: "" },
    ]);
    expect(named).toEqual([GUEST.name]);
    expect(scratchNote(named)).toBe(`${GUEST.name} has no handicap here, so plays off scratch (0). Add it if they have one.`);
  });
});

// ─── CONTROL: a level round gives nobody anything ───────────────────────────
describe("CONTROL: a round played level gives every player 0 strokes on every hole", () => {
  for (const format of [MATCH_PLAY, STROKE_PLAY, STABLEFORD, FOUR_BALL, FOURSOMES]) {
    it(format, async () => {
      const who = format === MATCH_PLAY ? [ALDER, BIRCH] : [ALDER, BIRCH, CEDAR, DAMSON];
      const r = await setUp({ format, who, shape: SHAPES[0], courseId: courseIds.rated, useHandicaps: false, label: `${format} level` });
      const zero = new Array(18).fill(0);
      if (format === MATCH_PLAY) {
        const shots = await singlesShots(r);
        // A gross match draws no dots at all, which is nobody receiving any.
        for (const g of who) expect(shots?.get(g.name) ?? zero, g.typed).toEqual(zero);
      } else if (format === FOUR_BALL || format === FOURSOMES) {
        const side = await sideCardShots(r);
        const entry = await entryTeamShots(r, side.strokeIndex);
        for (const g of who) expect(side.shots?.get(g.name) ?? zero, g.typed).toEqual(zero);
        // A side figure is drawn only where the side plays ONE ball (`TeamEntryClient`); a four-ball's dots are per player.
        if (format === FOURSOMES) for (const s of entry.perSide.values()) expect(s.shots).toEqual(zero);
        else for (const g of who) expect(entry.perPlayer.get(g.name)!.shots, g.typed).toEqual(zero);
      } else {
        const card = await strokeCardShots(r);
        for (const g of who) expect(card.get(g.name)!.shots, g.typed).toEqual(zero);
      }
    });
  }
});
