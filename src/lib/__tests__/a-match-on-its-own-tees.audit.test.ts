import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

let session: { email: string; name: string; eventId: string; role: string; viewRole: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { createMatch } = await import("@/app/actions/match-setup");
const { nameMatchVenue } = await import("@/app/actions/courses");
const { matchCardFor } = await import("@/lib/services/match-card");
const { recomputeTeamMatch, deriveMatchFromItsCards } = await import("@/lib/services/match-from-cards");
const { loadEventState } = await import("@/lib/services/tournament");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");
const { teamsByMatch } = await import("@/lib/services/teams");
const { printKit } = await import("@/lib/services/print-kit");
const { matchStrokesPerHole } = await import("@/lib/domain/team");
const { holesPlayed } = await import("@/lib/domain/handicap");
const { readSource } = await import("./source");

/**
 * A MATCH PLAYED FROM ITS OWN TEES GIVES THE SAME STROKES ON EVERY CARD
 * (Fable's finding A on #1644, 8 Dec 2026).
 *
 * A pair in a league with no fixed venue, or an away tie, says at scoring time
 * where they played and off which set (`nameMatchVenue`, the venue prompt a
 * player in the match may press). That is a fact about ONE match, not about
 * the round the other matches are in. The stored result honoured it
 * (`recomputeTeamMatch` hands `roundCourseHandicaps` the match), but the tap
 * card and Score entry's side card priced the sides through `teamsForStage`,
 * which knew only the round's tees. On a tap-kept match nothing recomputes:
 * the players decide each hole from the dots, so wrong dots became a wrong
 * result.
 *
 * THE FIGURES ARE WORKED ON PAPER, by the Rules of Handicapping (6.1, 6.2a,
 * Appendix C), not by the code's route:
 *
 *   Course Handicap   = Index x Slope / 113 + (Course Rating - Par), unrounded
 *   foursomes side    = 50% of the two partners' COMBINED unrounded course
 *                       handicaps, rounded once; the higher side receives the
 *                       difference, on the hardest holes first
 *
 * The round is played off the Whites (72.3 / 136, par 72); this one match off
 * the Blues (70.1 / 120, par 72 — the card's par, which the Blues share).
 *
 *            index   off the Whites   off the Blues
 *   Alder     7.6       9.4469           6.1708
 *   Birch    12.4      15.2239          11.2681
 *   Cedar    18.5      22.5655          17.7460
 *   Damson   23.3      28.3425          22.8434
 *
 *   Alder & Birch    12.3354 -> 12       8.7195 -> 9
 *   Cedar & Damson   25.4540 -> 25      20.2947 -> 20
 *   difference           13                  11
 *
 * So off the match's own Blues, Cedar & Damson receive 11 (S.I. 1-11); off
 * the round's Whites they would receive 13. Rounding first off the Blues gives
 * (6 + 11) / 2 = 8.5 -> 9 and (18 + 23) / 2 = 20.5 -> 21, a difference of 12:
 * the cell tells all three apart. Each figure is ALSO re-derived below in whole
 * numbers (1,130,000ths of a stroke), sharing no floating point with the code.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-match-on-its-own-tees.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-match-own-tees";
const EMAIL = `${TAG}-host@example.invalid`;

const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4];
const SI = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 14, 18, 2, 12, 16, 4, 10, 6];

const WHITE = { crH: 7230, slope: 136, parH: 7200 };
const BLUE = { crH: 7010, slope: 120, parH: 7200 };

const ALDER = { name: `${TAG} Alder`, typed: "7.6", tenths: 76 };
const BIRCH = { name: `${TAG} Birch`, typed: "12.4", tenths: 124 };
const CEDAR = { name: `${TAG} Cedar`, typed: "18.5", tenths: 185 };
const DAMSON = { name: `${TAG} Damson`, typed: "23.3", tenths: 233 };
type Golfer = typeof ALDER;
type Rating = typeof WHITE;

/** Course Handicap x 11,300, exactly: index in tenths, ratings in hundredths. */
const times11300 = (g: Golfer, t: Rating) => g.tenths * t.slope * 10 + (t.crH - t.parH) * 113;
/** n / d to the nearest whole number, a half upwards, for d > 0. */
const halfUp = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d));
const foursomesSide = (a: Golfer, b: Golfer, t: Rating) => halfUp((times11300(a, t) + times11300(b, t)) * 50, 1_130_000);

/** Strokes dealt one per hole, hardest (lowest index) first. */
function dealt(strokes: number, indexes: number[]): number[] {
  const out = indexes.map(() => 0);
  const hardestFirst = indexes.map((s, h) => ({ s, h })).sort((x, y) => x.s - y.s).map((x) => x.h);
  for (let k = 0; k < strokes; k += 1) out[hardestFirst[k % indexes.length]] += 1;
  return out;
}

const ON_PAPER = { white: [12, 25], blue: [9, 20] } as const;

let orgId = "";
let courseId = "";
let blueId = "";

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { OR: [{ name: { startsWith: TAG } }, { organizationId: { in: ids } }] } });
  await prisma.course.deleteMany({ where: { OR: [{ name: { startsWith: TAG } }, { organizationId: { in: ids } }] } });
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
  courseId = (
    await prisma.course.create({
      data: {
        organizationId: orgId,
        name: `${TAG} course`,
        city: "",
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(PARS.map((p) => p * 100)),
        strokeIndex: JSON.stringify(SI),
      },
      select: { id: true },
    })
  ).id;
  // The Whites first by position: the set a round with no tees named is played from.
  await prisma.tee.create({ data: { courseId, name: `${TAG} White`, gender: "any", courseRating: 72.3, slopeRating: 136, par: 72, position: 0 } });
  blueId = (
    await prisma.tee.create({
      data: { courseId, name: `${TAG} Blue`, gender: "any", courseRating: 70.1, slopeRating: 120, par: 72, position: 1 },
      select: { id: true },
    })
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

/** A net foursomes, Alder & Birch v Cedar & Damson, set up as `/match/new` does; then the pair names the Blues. */
const foursomesOnTheBlues = (label: string, ownTees: boolean, cardIn = false) => onTheBlues("Foursomes", [ALDER, BIRCH, CEDAR, DAMSON], label, ownTees, cardIn);

/**
 * BEFORE AND AFTER THE ROUND'S FIRST CARD (13 Dec 2026). The first card freezes everybody at the round's Whites, and every
 * screen then counted this match's strokes from that figure: 13 for 11. Each cell below is asked both ways, and the
 * strokes are the same. Once the card is in, everybody's index is changed as well: the round keeps the one it froze.
 */
const FIRST_CARD = [false, true] as const;
const when = (cardIn: boolean) => (cardIn ? ", the round's first card in and every index changed since" : "");

/** A net match in `format` set up as `/match/new` does; then, with `ownTees`, its players name the Blues. */
async function onTheBlues(format: string, who: Golfer[], label: string, ownTees: boolean, cardIn = false) {
  const res = await createMatch({
    players: who.map((g) => ({ name: g.name, handicap: g.typed })),
    format,
    holes: 18,
    useHandicaps: true,
    courseId,
    name: `${TAG} ${label}${cardIn ? " frozen" : ""}`,
  });
  expect(res, `${label}: the round is set up`).toMatchObject({ ok: true });
  const eventId = res.eventId!;
  session = { ...session!, eventId };
  const stage = await prisma.stage.findFirstOrThrow({ where: { eventId } });
  let match = await prisma.match.findFirstOrThrow({ where: { eventId } });
  if (ownTees) {
    // The venue prompt, pressed: this course, off the Blues.
    expect(await nameMatchVenue(match.id, { courseId, teeId: blueId })).toMatchObject({ ok: true });
    match = await prisma.match.findFirstOrThrow({ where: { id: match.id } });
    expect(match.teeId, "the match now names its own set").toBe(blueId);
  }
  if (cardIn) {
    // The freeze every card door runs, before any result is worked.
    expect(await freezeRoundHandicaps(eventId, stage.id), "everybody is frozen").toBe(who.length);
    const rows = await prisma.roundHandicap.findMany({ where: { stageId: stage.id }, select: { frozen: true, frozenIndex: true } });
    expect(rows.map((x) => x.frozenIndex).sort((x, y) => x! - y!), "and the index kept beside the figure").toEqual(who.map((g) => g.tenths / 10).sort((x, y) => x - y));
    await prisma.player.updateMany({ where: { eventId }, data: { handicap: 36 } });
  }
  const teams = await prisma.team.findMany({ where: { eventId }, include: { members: { include: { player: { select: { name: true } } } } } });
  // A singles match has no sides: these are read only by the side cells.
  const sideOf = (g: Golfer) => teams.find((t) => t.members.some((m) => m.player.name === g.name))!;
  const players = await prisma.player.findMany({ where: { eventId }, select: { id: true, name: true } });
  const idOf = (g: Golfer) => players.find((p) => p.name === g.name)!.id;
  return { eventId, stage, match, ab: sideOf(ALDER), cd: sideOf(CEDAR), idOf };
}
type Round = Awaited<ReturnType<typeof onTheBlues>>;

/** One side's names, as the slip is read by. */
const paired = (...who: Golfer[]) => who.map((g) => g.name).sort().join(" & ");

/** The tap card's shots (`matchCardFor`), by player name. */
async function tapCard(r: Round) {
  const card = await matchCardFor({ match: r.match });
  return new Map((card.match.sideShots ?? []).map((s) => [s.name, s.perHole]));
}

/**
 * Score entry's side card, as `/entry` composes it: each match's sides from
 * `teamsByMatch` over the round's matches, the higher side receiving the
 * difference (`matchStrokesPerHole`) over the round's card. The sweep below
 * holds the page to this route.
 */
async function scoreEntry(r: Round) {
  const state = (await loadEventState(r.eventId))!;
  const stageMatches = state.matches.filter((m) => m.stageId === r.stage.id && m.teamAId && m.teamBId);
  const sidesOf = await teamsByMatch(r.eventId, r.stage.id, r.stage.format, r.stage.handicapAllowance, holesPlayed(r.stage.holes), r.stage.allowanceWeights, stageMatches);
  const ab = sidesOf(r.match.id).get(r.ab.id)!.playingHandicap;
  const cd = sidesOf(r.match.id).get(r.cd.id)!.playingHandicap;
  const low = Math.min(ab, cd);
  return { playing: [ab, cd], ab: matchStrokesPerHole(ab, low, SI), cd: matchStrokesPerHole(cd, low, SI) };
}

/**
 * The strokes the STORED RESULT gave Cedar & Damson, read back from the result.
 *
 * Both sides hand in cards. Alder & Birch score par everywhere; Cedar & Damson
 * one over par on S.I. 1-11 and par elsewhere. Off the Blues (11 strokes) every
 * hole is halved; off the Whites (13) Cedar & Damson also win S.I. 12 and 13.
 * Each hole the higher side did not lose by its one extra stroke is a hole it
 * received a stroke on, so the stored holes say how many it was given.
 */
async function storedStrokes(r: Round): Promise<number[]> {
  const ab = PARS;
  const cd = PARS.map((p, h) => (SI[h] <= 11 ? p + 1 : p));
  await prisma.teamScorecard.createMany({
    data: [
      { eventId: r.eventId, stageId: r.stage.id, teamId: r.ab.id, matchId: r.match.id, playerId: "", strokes: JSON.stringify(ab) },
      { eventId: r.eventId, stageId: r.stage.id, teamId: r.cd.id, matchId: r.match.id, playerId: "", strokes: JSON.stringify(cd) },
    ],
  });
  await recomputeTeamMatch(r.eventId, r.match, r.stage.format, 18, { name: `${TAG} host`, playerId: "", by: "staff", drew: "" });
  const stored = await prisma.match.findUniqueOrThrow({ where: { id: r.match.id }, select: { holes: true, teamAId: true } });
  const holes = JSON.parse(stored.holes) as Array<"A" | "B" | "H" | null>;
  const cdSlot = stored.teamAId === r.cd.id ? "A" : "B";
  const abSlot = cdSlot === "A" ? "B" : "A";
  expect(holes.every((x) => x !== null), "every hole has a stored result").toBe(true);
  expect(holes.includes(abSlot), "Alder & Birch never win a hole: they give, never receive").toBe(false);
  // Cedar & Damson are one over on S.I. 1-11: a half there is one stroke received. Level elsewhere: a win is one stroke received.
  return holes.map((x, h) => (SI[h] <= 11 ? (x === "H" ? 1 : 0) : x === cdSlot ? 1 : 0));
}

describe("the paper and the whole-number route agree", () => {
  it("off the Whites 12 v 25, off the Blues 9 v 20", () => {
    expect([foursomesSide(ALDER, BIRCH, WHITE), foursomesSide(CEDAR, DAMSON, WHITE)]).toEqual([...ON_PAPER.white]);
    expect([foursomesSide(ALDER, BIRCH, BLUE), foursomesSide(CEDAR, DAMSON, BLUE)]).toEqual([...ON_PAPER.blue]);
  });
  it("CONTROL: rounding first off the Blues gives 9 v 21, a difference of 12 the cells below would refuse", () => {
    const whole = (g: Golfer) => halfUp(times11300(g, BLUE), 11_300);
    expect([whole(ALDER), whole(BIRCH), whole(CEDAR), whole(DAMSON)]).toEqual([6, 11, 18, 23]);
    expect([halfUp(6 + 11, 2), halfUp(18 + 23, 2)]).toEqual([9, 21]);
  });
});

describe("a foursomes match played from its own tees: the tap card and the stored result give the same strokes", () => {
  for (const cardIn of FIRST_CARD) it(`off the match's Blues, Cedar & Damson receive 11 (S.I. 1-11) on the tap card AND in the stored result${when(cardIn)}`, async () => {
    const r = await foursomesOnTheBlues("own tees", true, cardIn);
    const want = dealt(ON_PAPER.blue[1] - ON_PAPER.blue[0], SI);
    // The stored result first: it honoured the match's tees before this fix, so the cell names the reader that did not.
    expect(await storedStrokes(r), "the stored result").toEqual(want);
    const tap = await tapCard(r);
    for (const g of [ALDER, BIRCH]) expect(tap.get(g.name), `${g.typed} on the tap card`).toEqual(dealt(0, SI));
    for (const g of [CEDAR, DAMSON]) expect(tap.get(g.name), `${g.typed} on the tap card`).toEqual(want);
    const entry = await scoreEntry(r);
    expect(entry.playing, "Score entry: each side plays off (the Blues)").toEqual([...ON_PAPER.blue]);
    expect(entry.ab, "Score entry: Alder & Birch").toEqual(dealt(0, SI));
    expect(entry.cd, "Score entry: Cedar & Damson").toEqual(want);
    const onPaper = await slip(r);
    expect([onPaper.get(paired(ALDER, BIRCH)), onPaper.get(paired(CEDAR, DAMSON))], "the printed slip").toEqual(["receives none", "receives 11"]);
  });

  for (const cardIn of FIRST_CARD) it(`CONTROL: the same match with no tees of its own is played off the round's Whites — 13, on all three${when(cardIn)}`, async () => {
    const r = await foursomesOnTheBlues("round tees", false, cardIn);
    const want = dealt(ON_PAPER.white[1] - ON_PAPER.white[0], SI);
    const tap = await tapCard(r);
    for (const g of [CEDAR, DAMSON]) expect(tap.get(g.name), `${g.typed} on the tap card`).toEqual(want);
    expect(await storedStrokes(r), "the stored result").toEqual(want);
    const entry = await scoreEntry(r);
    expect(entry.playing, "Score entry: each side plays off (the Whites)").toEqual([...ON_PAPER.white]);
    expect(entry.cd, "Score entry: Cedar & Damson").toEqual(want);
  });
});

// ─── Each ball its own: a four-ball and a singles match on the Blues ────────
/** A ball's playing handicap by the whole-number route, at `pct` of its unrounded course handicap, rounded once. */
const ownBall = (g: Golfer, t: Rating, pct: number) => halfUp(times11300(g, t) * pct, 1_130_000);
const FOUR = [ALDER, BIRCH, CEDAR, DAMSON];
/**
 * Four-ball match play, 90% of each (Appendix C), everybody off the lowest of the four:
 *
 *            Blues x 90%            Whites x 90%
 *   Alder    6.1708 -> 5.5537 -> 6   9.4469 -> 8.5022 -> 9
 *   Birch   11.2681 -> 10.1413 -> 10 15.2239 -> 13.7015 -> 14
 *   Cedar   17.7460 -> 15.9714 -> 16 22.5655 -> 20.3090 -> 20
 *   Damson  22.8434 -> 20.5591 -> 21 28.3425 -> 25.5083 -> 26
 *   receive  0, 4, 10, 15            0, 5, 11, 17
 *
 * Rounding first off the Blues: 6, 11, 18, 23 x 90% = 5.4, 9.9, 16.2, 20.7 -> 5, 10, 16, 21: 0, 5, 11, 16.
 */
const FOUR_BALL_ON_PAPER = { blue: [6, 10, 16, 21], white: [9, 14, 20, 26] } as const;
/** Singles, 100%: Alder v Cedar. Blues 6.1708 -> 6 v 17.7460 -> 18, Cedar receives 12; Whites 9 v 23, 14. */
const SINGLES_ON_PAPER = { blue: [6, 18], white: [9, 23] } as const;

type Slot = "A" | "B" | "H";
/**
 * Each hole's winner, worked by hand: every ball's gross less the strokes it
 * receives there, a side's best ball against the other's, lowest wins.
 */
function holesByHand(sideA: Array<{ gross: number[]; strokes: number[] }>, sideB: Array<{ gross: number[]; strokes: number[] }>): Slot[] {
  return PARS.map((_, h) => {
    const best = (side: typeof sideA) => Math.min(...side.map((b) => b.gross[h] - b.strokes[h]));
    const [a, b] = [best(sideA), best(sideB)];
    return a < b ? "A" : b < a ? "B" : "H";
  });
}

/**
 * Four-ball cards built so the Blues' strokes halve every hole: Alder par,
 * Birch and Damson one over exactly where the Blues give them a stroke, Cedar
 * one over everywhere (never the side's best). Off the Whites Birch also nets
 * a birdie on S.I. 5 and Damson on S.I. 16 and 17, so the two pricings give
 * different results.
 */
function fourBallGross() {
  const [, b, , d] = FOUR_BALL_ON_PAPER.blue.map((p) => dealt(p - FOUR_BALL_ON_PAPER.blue[0], SI));
  return new Map<Golfer, number[]>([
    [ALDER, [...PARS]],
    [BIRCH, PARS.map((p, h) => p + b[h])],
    [CEDAR, PARS.map((p) => p + 1)],
    [DAMSON, PARS.map((p, h) => p + d[h])],
  ]);
}
function fourBallByHand(on: readonly number[], gross: Map<Golfer, number[]>): { ab: Slot[] } {
  const low = Math.min(...on);
  const ball = (g: Golfer) => ({ gross: gross.get(g)!, strokes: dealt(on[FOUR.indexOf(g)] - low, SI) });
  return { ab: holesByHand([ball(ALDER), ball(BIRCH)], [ball(CEDAR), ball(DAMSON)]) };
}

/** The four-ball's stored result, from four filed cards: each hole as Alder & Birch's side sees it ("A" = theirs). */
async function storedFourBall(r: Round, gross: Map<Golfer, number[]>): Promise<Slot[]> {
  await prisma.teamScorecard.createMany({
    data: FOUR.map((g) => ({
      eventId: r.eventId,
      stageId: r.stage.id,
      teamId: (g === ALDER || g === BIRCH ? r.ab : r.cd).id,
      matchId: r.match.id,
      playerId: r.idOf(g),
      strokes: JSON.stringify(gross.get(g)),
    })),
  });
  await recomputeTeamMatch(r.eventId, r.match, r.stage.format, 18, { name: `${TAG} host`, playerId: "", by: "staff", drew: "" });
  const stored = await prisma.match.findUniqueOrThrow({ where: { id: r.match.id }, select: { holes: true, teamAId: true } });
  const holes = JSON.parse(stored.holes) as Array<Slot | null>;
  expect(holes.every((x) => x !== null), "every hole has a stored result").toBe(true);
  const flip = stored.teamAId !== r.ab.id;
  return holes.map((x) => (x === "H" ? "H" : (x === "A") !== flip ? "A" : "B"));
}

/** THE PRINTED RESULT SLIP: each side's strokes as it says them, by the side's players. */
async function slip(r: Round): Promise<Map<string, string>> {
  const kit = await printKit(r.eventId, { stageId: r.stage.id, origin: "https://zz.example.invalid" });
  const pages = kit.docs.find((d) => d.kind === "slips")!.pages;
  expect(pages.map((p) => p.key), "one slip, for this match").toEqual([`slips:${r.match.id}`]);
  const page = pages[0];
  if (page.doc !== "slips") throw new Error("not a slip");
  return new Map(page.slip.sides.map((s) => [[...s.players].sort().join(" & "), s.strokes]));
}

/** Score entry's four-ball card, as `/entry` composes it: each ball's `playing` from `teamsByMatch`, off the lowest of the four. */
async function scoreEntryFourBall(r: Round) {
  const state = (await loadEventState(r.eventId))!;
  const stageMatches = state.matches.filter((m) => m.stageId === r.stage.id && m.teamAId && m.teamBId);
  const sidesOf = await teamsByMatch(r.eventId, r.stage.id, r.stage.format, r.stage.handicapAllowance, holesPlayed(r.stage.holes), r.stage.allowanceWeights, stageMatches);
  const balls = [r.ab, r.cd].flatMap((t) => sidesOf(r.match.id).get(t.id)!.members);
  const low = Math.min(...balls.map((m) => Math.round(m.playing ?? 0)));
  const playing = new Map(balls.map((m) => [m.name, m.playing ?? 0]));
  return { playing, shots: new Map(balls.map((m) => [m.name, matchStrokesPerHole(m.playing ?? 0, low, SI)])) };
}

describe("the paper and the whole-number route agree, each ball its own", () => {
  it("four-ball at 90%: Blues 6, 10, 16, 21; Whites 9, 14, 20, 26. Singles at 100%: Blues 6 v 18, Whites 9 v 23", () => {
    expect(FOUR.map((g) => ownBall(g, BLUE, 90))).toEqual([...FOUR_BALL_ON_PAPER.blue]);
    expect(FOUR.map((g) => ownBall(g, WHITE, 90))).toEqual([...FOUR_BALL_ON_PAPER.white]);
    expect([ownBall(ALDER, BLUE, 100), ownBall(CEDAR, BLUE, 100)]).toEqual([...SINGLES_ON_PAPER.blue]);
    expect([ownBall(ALDER, WHITE, 100), ownBall(CEDAR, WHITE, 100)]).toEqual([...SINGLES_ON_PAPER.white]);
  });
  it("CONTROL: rounding first off the Blues gives the four-ball 5, 10, 16, 21 — a different low and every receiver a stroke more", () => {
    const whole = (g: Golfer) => halfUp(times11300(g, BLUE), 11_300);
    expect(FOUR.map((g) => halfUp(whole(g) * 90, 100))).toEqual([5, 10, 16, 21]);
    // And the cards above tell the two pricings apart: halved throughout off the Blues, three holes decided off the Whites.
    const gross = fourBallGross();
    expect(fourBallByHand(FOUR_BALL_ON_PAPER.blue, gross).ab.every((x) => x === "H")).toBe(true);
    expect(fourBallByHand(FOUR_BALL_ON_PAPER.white, gross).ab.filter((x) => x !== "H")).toHaveLength(3);
  });
});

describe("a four-ball match played from its own tees: tap card, Score entry and stored result give the same strokes", () => {
  for (const ownTees of [true, false]) for (const cardIn of FIRST_CARD) {
    const on = ownTees ? FOUR_BALL_ON_PAPER.blue : FOUR_BALL_ON_PAPER.white;
    const title = ownTees
      ? "off the match's Blues: 0, 4, 10, 15 on every card, and every hole halved in the stored result"
      : "CONTROL: no tees of its own, off the round's Whites: 0, 5, 11, 17 on every card";
    it(title + when(cardIn), async () => {
      const r = await onTheBlues("Four-Ball", FOUR, ownTees ? "fourball own tees" : "fourball round tees", ownTees, cardIn);
      const gross = fourBallGross();
      expect(await storedFourBall(r, gross), "the stored result").toEqual(fourBallByHand(on, gross).ab);
      const want = (g: Golfer) => dealt(on[FOUR.indexOf(g)] - on[0], SI);
      const tap = await tapCard(r);
      const entry = await scoreEntryFourBall(r);
      for (const g of FOUR) {
        expect(tap.get(g.name), `${g.typed} on the tap card`).toEqual(want(g));
        expect(entry.playing.get(g.name), `${g.typed} plays off (Score entry)`).toBe(on[FOUR.indexOf(g)]);
        expect(entry.shots.get(g.name), `${g.typed} on Score entry`).toEqual(want(g));
      }
      const onPaper = await slip(r);
      for (const [x, y] of [[ALDER, BIRCH], [CEDAR, DAMSON]]) {
        for (const g of [x, y]) expect(onPaper.get(paired(x, y))!.split(" · "), "the printed slip").toContain(`${g.name} receives ${on[FOUR.indexOf(g)] - on[0]}`);
      }
    });
  }
});

describe("a singles match played from its own tees: the tap card and the stored result give the same strokes", () => {
  for (const ownTees of [true, false]) for (const cardIn of FIRST_CARD) {
    const [a, c] = ownTees ? SINGLES_ON_PAPER.blue : SINGLES_ON_PAPER.white;
    const title = ownTees
      ? "off the match's Blues, Alder 6 v Cedar 18: Cedar receives 12 (S.I. 1-12), and every hole is halved in the stored result"
      : "CONTROL: no tees of its own, off the round's Whites, 9 v 23: Cedar receives 14";
    it(title + when(cardIn), async () => {
      const r = await onTheBlues("Match Play", [ALDER, CEDAR], ownTees ? "singles own tees" : "singles round tees", ownTees, cardIn);
      const state = (await loadEventState(r.eventId))!;
      expect(state.matchHandicapFor(r.idOf(ALDER), r.match.id), "Alder plays off").toBe(a);
      expect(state.matchHandicapFor(r.idOf(CEDAR), r.match.id), "Cedar plays off").toBe(c);
      const card = await matchCardFor({ match: r.match });
      const aIsAlder = r.match.playerAId === r.idOf(ALDER);
      const [alder, cedar] = aIsAlder ? [card.matchShots!.a, card.matchShots!.b] : [card.matchShots!.b, card.matchShots!.a];
      expect(alder, "Alder on the tap card").toEqual(dealt(0, SI));
      expect(cedar, "Cedar on the tap card").toEqual(dealt(c - a, SI));
      const onPaper = await slip(r);
      expect([onPaper.get(paired(ALDER)), onPaper.get(paired(CEDAR))], "the printed slip").toEqual(["receives 0", `receives ${c - a}`]);
      // Alder par; Cedar one over exactly where the Blues give a stroke: halved throughout off the Blues.
      const grossAlder = [...PARS];
      const grossCedar = PARS.map((p, h) => p + dealt(SINGLES_ON_PAPER.blue[1] - SINGLES_ON_PAPER.blue[0], SI)[h]);
      await prisma.matchScorecard.createMany({
        data: [
          { eventId: r.eventId, matchId: r.match.id, slot: "A", strokes: JSON.stringify(aIsAlder ? grossAlder : grossCedar) },
          { eventId: r.eventId, matchId: r.match.id, slot: "B", strokes: JSON.stringify(aIsAlder ? grossCedar : grossAlder) },
        ],
      });
      await deriveMatchFromItsCards(r.eventId, r.match, { name: `${TAG} host`, playerId: "", by: "staff", drew: "" });
      const stored = JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: r.match.id }, select: { holes: true } })).holes) as Slot[];
      const byHand = holesByHand([{ gross: grossAlder, strokes: dealt(0, SI) }], [{ gross: grossCedar, strokes: dealt(c - a, SI) }]);
      expect(stored.map((x) => (x === "H" ? "H" : (x === "A") === aIsAlder ? "A" : "B")), "the stored result").toEqual(byHand);
      if (!ownTees) expect(byHand.filter((x) => x === "B"), "off the Whites Cedar also wins S.I. 13 and 14").toHaveLength(2);
    });
  }
});

describe("every reader is given the match", () => {
  it("the printed kit prices and deals a match through `matchesOnPaper`, on the card it is played on, and works none out itself", () => {
    const paper = readSource("src", "lib", "services", "print-matches.ts");
    expect(paper).toMatch(/teamsByMatch\([^;]*stage\.allowanceWeights, matches\)/);
    expect(paper).toMatch(/matchPlayCard\(venue, m, stage, state\.event\)/);
    const kit = readSource("src", "lib", "services", "print-kit.ts");
    expect(kit).toMatch(/await matchesOnPaper\(state, stage, roundCourse\)/);
    expect(kit).not.toMatch(/matchStrokesCount\(|playsOffInMatch\(/);
  });
  it("Score entry prices its side cards per match through `teamsByMatch`, over the round's matches", () => {
    const page = readSource("src", "app", "(app)", "entry", "page.tsx");
    expect(page).toMatch(/teamsByMatch\([^)]*stageMatches\)/);
    // The rows and the match's low are read per match, never from the round-wide map.
    expect(page).toMatch(/const t = sidesOf\(matchId\)\.get\(teamId\)/);
    expect(page).toMatch(/const a = sidesOf\(matchId\)\.get\(m\.teamAId\)/);
  });
  it("the tap card hands `teamsForStage` the match's own tee and course, and whether it reads the strokes its round froze", () => {
    const card = readSource("src", "lib", "services", "match-card.ts");
    // The one call, and the place it is given: every fact must be the match's own, in whatever order they are written.
    const places = [...card.matchAll(/teamsForStage\([^;{}]*\{([^{}]*)\}\)/g)].map((m) => m[1].split(",").map((fact) => fact.trim()));
    expect(places).toHaveLength(1);
    for (const fact of ["teeId: match.teeId", "courseId: match.courseId", "courseKept: match.courseKept"]) expect(places[0]).toContain(fact);
  });
  it("a cup's card lines price each side per match (`teamsByMatch`), keyed by the match", () => {
    const cup = readSource("src", "lib", "services", "cup.ts");
    expect(cup).toMatch(/teamsByMatch\(/);
    expect(cup).toMatch(/sidePlaying\.get\(`\$\{m\.id\}:\$\{side\.id\}`\)/);
  });
});
