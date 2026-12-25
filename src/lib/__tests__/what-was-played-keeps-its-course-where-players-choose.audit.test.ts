import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { STAMPED } from "@/lib/domain/drawn-as-seen";
import { asShown } from "./as-shown";
import { endCorrectionOn, openCorrectionOn } from "./correction-fixture";

/**
 * WHERE PLAYERS CHOOSE THEIR COURSE, NAMING A SECOND ONE LEAVES WHAT WAS PLAYED AT THE FIRST WHERE IT IS (19 Dec 2026), on real rows.
 *
 * The tournament names no course and has one venue, so everything is read at it. One match is then said to have been played
 * somewhere else: two venues, and every match and medal already played read neither. No par, no stroke index, and the bare index for
 * its strokes. A player could do it to another pair. Every door is pressed here, and what was played is read as the board reads it.
 *
 * BY HAND, Rules of Handicapping 6.1a: index x Slope / 113 + (Course Rating - par), rounded once.
 *   first links   White 70.1 / 125, par 71    20.6: 22.788 - 0.9 = 21.888, 22.   10.2: 11.283 - 0.9 = 10.383, 10.   Ann gets 12
 *   second links  White 72.9 / 131, par 72    20.6: 23.881 + 0.9 = 24.781, 25.   10.2: 11.825 + 0.9 = 12.725, 13.   Ann gets 12
 *   no course                                 20.6: 21.                          10.2: 10.                          Ann gets 11
 *   the index gone up to 24.0 afterwards, at the first   26.549 - 0.9 = 25.649, 26: what the match must NOT be worked from
 *   first links   Blue 74.9 / 137, par 71     20.6: 24.975 + 3.9 = 28.875, 29.   10.2: 12.366 + 3.9 = 16.266, 16.   Ann gets 13
 * The round froze 22 and 10 when the first card came in. Tees chosen, or a rating corrected, after that do not reach it.
 * A match scored with no card froze nothing. Once a second course is named its round freezes 21 and 10, at no course: the match must
 * be worked from the index at the first links all the same, 22 and 10.
 * The cards: Ann 5 at every hole, Ben 4 at the first eleven and 5 after. At the first links, stroke index 1 to 18 in order, her
 * twelve fall on holes 1 to 12: eleven halved, the 12th hers, the rest halved, 1 up. At the second the index runs the other way,
 * so they fall on 18 back to 7: Ben has the first six, 7 to 11 are halved, and Ann has the last seven.
 *
 * The rows are this file's own, under `zz-playedthere`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/what-was-played-keeps-its-course-where-players-choose.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { nameMatchVenue, saveClubCourse, setEventCourses, setEventDefaultTee, setMatchCourse, setStageCourse } = await import("@/app/actions/courses");
const { clearMatch, saveEvent, saveMatchScorecard, saveScorecard } = await import("@/app/actions/tournament");
const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { playedOnCourse } = await import("../services/course-played");
const { freezeRoundHandicaps } = await import("../services/round-handicap");
const { teamsByMatch } = await import("../services/teams");
const { loadEventState } = await import("../services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-playedthere";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const PAR_72 = new Array<number>(18).fill(4);
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const TURNED = [...ONE_TO_18].reverse();
const YARDS = JSON.stringify(new Array(18).fill(380));
const FIVES = new Array<number>(18).fill(5);
const BENS = [...new Array<number>(11).fill(4), ...new Array<number>(7).fill(5)];
const AT_THE_FIRST = [...new Array(11).fill("H"), "A", ...new Array(6).fill("H")];
const AT_THE_SECOND = [...new Array(6).fill("B"), ...new Array(5).fill("H"), ...new Array(7).fill("A")];
const NOTHING_ON_IT = JSON.stringify(new Array(18).fill(null));

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);
const f = {} as { org: string; first: string; second: string; blue: string };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/** A course whose first set nobody has rated and whose second is rated. */
async function course(name: string, pars: number[], index: number[], rating: number, slope: number): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name} ${RUN}`, city: "", pars: JSON.stringify(pars), yards: YARDS, strokeIndex: JSON.stringify(index) },
  });
  await prisma.tee.create({ data: { courseId: id, name: `${TAG} Gold`, position: 0, courseRating: 0, slopeRating: 0, par: total(pars) } });
  await prisma.tee.create({ data: { courseId: id, name: `${TAG} White`, position: 1, courseRating: rating, slopeRating: slope, par: total(pars) } });
  return id;
}

/** Round 1 a medal, Round 2 singles: Ann v Ben, Cal v Dee, Eve v Fay. Players choose the course, and there is one so far. */
async function tournament(over: Record<string, unknown> = {}) {
  made += 1;
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} outing ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, courseMode: "open",
      shareToken: randomBytes(10).toString("hex"), ...over,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event, courseId: f.first } });
  const round = async (position: number, type: string, format: string) =>
    (await prisma.stage.create({
      data: { eventId: event, position, type, format, holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: `2031-05-0${position + 3}`, nine: "full" },
    })).id;
  const medal = await round(0, "Stroke Play Round", "Stroke Play");
  const singles = await round(1, "Round Robin", "Match Play");
  const names = ["ann", "ben", "cal", "dee", "eve", "fay"] as const;
  const players = {} as Record<(typeof names)[number], string>;
  for (const [i, who] of names.entries()) {
    const p = await prisma.player.create({
      data: {
        eventId: event, name: `${TAG} ${who}`, email: `${TAG}-${who}-${made}-${RUN}@example.invalid`, seed: i + 1, status: "confirmed",
        handicap: i % 2 === 0 ? 20.6 : 10.2,
      },
    });
    players[who] = p.id;
  }
  const { id: groupId } = await prisma.group.create({ data: { eventId: event, name: `${TAG} flight`, position: 0 } });
  const pair = async (n: number, a: string, b: string) =>
    (await prisma.match.create({ data: { eventId: event, stageId: singles, groupId, round: n, playerAId: a, playerBId: b, holes: "[]" } })).id;
  const matches = {
    annBen: await pair(1, players.ann, players.ben),
    calDee: await pair(2, players.cal, players.dee),
    eveFay: await pair(3, players.eve, players.fay),
  };
  await prisma.account.create({ data: { eventId: event, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  const asStaff = () => { session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event, role: "admin", viewRole: "admin" }; };
  const asPlayer = (who: (typeof names)[number]) => {
    session.current = { email: `${TAG}-${who}-${made}-${RUN}@example.invalid`, name: `${TAG} ${who}`, eventId: event, role: "player", viewRole: "player" };
  };
  asStaff();
  return { event, medal, singles, players, matches, asStaff, asPlayer };
}
type Made = Awaited<ReturnType<typeof tournament>>;

/** One side's card from a screen opened now: it names the match it shows, as a screen does. */
const cardOn = async (matchId: string, side: "A" | "B", strokes: number[]) => saveMatchScorecard(matchId, side, strokes, undefined, undefined, [(await asShown(matchId)).card]);
const matchCards = async (matchId: string) => {
  expect(await cardOn(matchId, "A", FIVES), "fixture: the cards are taken").toMatchObject({ ok: true });
  expect(await cardOn(matchId, "B", BENS), "fixture: the cards are taken").toMatchObject({ ok: true });
};
/** Clear, from a screen that shows the match and its two cards: it takes off only what it names. */
const clears = async (matchId: string) => clearMatch(matchId, undefined, [(await asShown(matchId)).card], "", { A: [FIVES], B: [BENS] });
const medalCard = async (t: Made) => expect(await saveScorecard(t.medal, t.players.ann, FIVES), "fixture: the card is taken").toMatchObject({ ok: true });

/** What the board reads the medal off (or another round of cards): the par of its card, and Ann's strokes. */
async function medalNow(t: Made, round = t.medal) {
  const state = (await loadEventState(t.event))!;
  return { par: total(state.strokeCourseFor(round).pars), strokes: state.strokeHandicapFor(t.players.ann, round) };
}
/** What both players of a match play off there, side A's first. */
async function bothOf(t: Made, id: string) {
  const state = (await loadEventState(t.event))!;
  const m = await prisma.match.findUniqueOrThrow({ where: { id } });
  return [state.matchHandicapFor(m.playerAId, id), state.matchHandicapFor(m.playerBId, id)];
}
/** What it reads one match off: side A's strokes, where they fall, and what is stored. */
async function matchNow(t: Made, id: string) {
  const state = (await loadEventState(t.event))!;
  const m = await prisma.match.findUniqueOrThrow({ where: { id } });
  const { holes, scoreStatus, confirmedBy } = m;
  return { strokes: state.matchHandicapFor(m.playerAId, id), index: state.countbackCardFor({ id }), holes: JSON.parse(holes) as unknown[], scoreStatus, confirmedBy };
}
const roundAt = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id } })).courseId;
const matchAt = async (id: string) => (await prisma.match.findUniqueOrThrow({ where: { id } })).courseId;
const venues = async (t: Made) => (await prisma.eventCourse.findMany({ where: { eventId: t.event } })).map((v) => v.courseId).sort();
/** One more round of the tournament. */
const anotherRound = async (t: Made, type: string, format: string) =>
  (await prisma.stage.create({
    data: { eventId: t.event, position: 2, type, format, holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: "2031-05-05", nine: "full" },
  })).id;
/** One more match, in that round. */
const anotherMatch = async (t: Made, stageId: string, a: string, b: string, holes: (string | null)[] = []) => {
  const { groupId } = await prisma.match.findUniqueOrThrow({ where: { id: t.matches.annBen } });
  return (await prisma.match.create({ data: { eventId: t.event, stageId, groupId, round: 1, playerAId: a, playerBId: b, holes: JSON.stringify(holes) } })).id;
};
const both = () => [f.first, f.second].sort();
/** A match scored hole by hole, with no card: side A has won the first. Stamped, as every door's write is: some of these had a side changed first (A075). */
const tapped = (id: string) => prisma.match.update({ where: { id }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]), ...STAMPED } });
/** What the round froze for one player, or null. */
const frozenFor = async (stageId: string, playerId: string) => (await prisma.roundHandicap.findFirst({ where: { stageId, playerId } }))?.frozen ?? null;
/** The course a match names, and whether it reads the round's frozen strokes there. */
const keptAt = async (id: string) => {
  const { courseId, courseKept } = await prisma.match.findUniqueOrThrow({ where: { id } });
  return { courseId, courseKept };
};
/** Somebody put in the field after the round froze: index 20.6, as Ann's. */
const lateEntry = async (t: Made) =>
  (await prisma.player.create({
    data: { eventId: t.event, name: `${TAG} gil`, email: `${TAG}-gil-${made}-${RUN}@example.invalid`, seed: 7, status: "confirmed", handicap: 20.6 },
  })).id;

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  f.first = await course("first links", PAR_71, ONE_TO_18, 70.1, 125);
  f.second = await course("second links", PAR_72, TURNED, 72.9, 131);
  // A third set at the first links, after the White the tournament is played off when nobody chooses.
  f.blue = (await prisma.tee.create({ data: { courseId: f.first, name: `${TAG} Blue`, position: 2, courseRating: 74.9, slopeRating: 137, par: 71 } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Each way a second course comes to a tournament where players choose. None of them is a press on the medal or on Ann's match. */
const DOORS: [string, (t: Made) => Promise<{ ok: boolean; error?: string }>][] = [
  ["staff put a match at it", (t) => setMatchCourse(t.matches.calDee, f.second)],
  ["a player says he played there", async (t) => {
    t.asPlayer("cal");
    const said = await nameMatchVenue(t.matches.calDee, { courseId: f.second });
    t.asStaff();
    return said;
  }],
  ["it is ticked on Event details", () => setEventCourses([f.first, f.second])],
];

describe("a second course is named, and what was played at the first stays there", () => {
  it.each(DOORS)("a medal with a card in (%s)", async (_door, press) => {
    const t = await tournament();
    await medalCard(t);
    expect(await medalNow(t), "fixture: played at the only course").toEqual({ par: 71, strokes: 22 });
    expect(await press(t)).toMatchObject({ ok: true });
    expect(await venues(t), "the press did what it was for").toEqual(both());
    expect(await medalNow(t)).toEqual({ par: 71, strokes: 22 });
    expect(await roundAt(t.medal)).toBe(f.first);
  });

  it.each(DOORS)("another pair's match, its result signed off (%s)", async (_door, press) => {
    const t = await tournament();
    await matchCards(t.matches.annBen);
    await prisma.match.update({ where: { id: t.matches.annBen }, data: { scoreStatus: "confirmed", confirmedBy: "zz committee" } });
    const before = { strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST, scoreStatus: "confirmed", confirmedBy: "zz committee" };
    expect(await matchNow(t, t.matches.annBen), "fixture: played at the only course, Ann 1 up").toEqual(before);
    expect(await press(t)).toMatchObject({ ok: true });
    expect(await venues(t), "the press did what it was for").toEqual(both());
    expect(await matchNow(t, t.matches.annBen)).toEqual(before);
    expect(await matchAt(t.matches.annBen)).toBe(f.first);
    // Never on the round: the pair still to play would stop being asked where they played.
    expect([await roundAt(t.singles), await matchAt(t.matches.eveFay)]).toEqual([null, null]);
  });

  it("the round that takes the second course moves, and the medal played stays", async () => {
    const t = await tournament();
    await medalCard(t);
    const later = await anotherRound(t, "Stroke Play Round", "Stroke Play");
    expect(await setStageCourse(later, f.second)).toMatchObject({ ok: true });
    expect([await roundAt(t.medal), await roundAt(later)]).toEqual([f.first, f.second]);
    expect(await medalNow(t)).toEqual({ par: 71, strokes: 22 });
  });

  it("the match that was named is played at the course named", async () => {
    const t = await tournament();
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await matchNow(t, t.matches.calDee)).toMatchObject({ strokes: 25, index: TURNED });
  });

  it("a match whose index has gone up since keeps the strokes of the index it was played off", async () => {
    const t = await tournament();
    await matchCards(t.matches.annBen);
    await prisma.player.update({ where: { id: t.players.ann }, data: { handicap: 24 } });
    expect(await matchNow(t, t.matches.annBen), "fixture: the round kept her 22").toMatchObject({ strokes: 22 });
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await matchNow(t, t.matches.annBen)).toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
  });

  it("a tournament with a card of its own keeps that card and its tees", async () => {
    const t = await tournament({ course: "zz typed links", customPars: JSON.stringify(PAR_71), customYards: YARDS, customStrokeIndex: JSON.stringify(ONE_TO_18) });
    await medalCard(t);
    expect(await medalNow(t), "fixture").toEqual({ par: 71, strokes: 22 });
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await medalNow(t)).toEqual({ par: 71, strokes: 22 });
    expect(await roundAt(t.medal), "the course would stand in front of that card").toBeNull();
  });
});

describe("a match that kept its course keeps the strokes its round froze", () => {
  /** Ann v Ben is played off White, the tournament's tees are then set to Blue, and another pair names the second course. */
  const teesChangedSince = async () => {
    const t = await tournament();
    await matchCards(t.matches.annBen);
    expect(await bothOf(t, t.matches.annBen), "fixture: played off White").toEqual([22, 10]);
    expect(await setEventDefaultTee(f.blue)).toEqual({ ok: true });
    expect(await bothOf(t, t.matches.annBen), "fixture: the round holds what it froze").toEqual([22, 10]);
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    return t;
  };

  it("the tees were changed after it was played: still 22 and 10, and a card saved again gives the same result", async () => {
    const t = await teesChangedSince();
    expect(await bothOf(t, t.matches.annBen)).toEqual([22, 10]);
    expect(await cardOn(t.matches.annBen, "B", BENS)).toMatchObject({ ok: true });
    expect(await matchNow(t, t.matches.annBen)).toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
  });

  it("the rating was corrected after it was played: still 22 and 10", async () => {
    const t = await tournament();
    await matchCards(t.matches.annBen);
    const white = await prisma.tee.findFirstOrThrow({ where: { courseId: f.first, name: `${TAG} White` } });
    try {
      await prisma.tee.update({ where: { id: white.id }, data: { courseRating: 74.9, slopeRating: 137 } });
      expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
      expect(await bothOf(t, t.matches.annBen)).toEqual([22, 10]);
    } finally {
      await prisma.tee.update({ where: { id: white.id }, data: { courseRating: white.courseRating, slopeRating: white.slopeRating } });
    }
  });

  it("somebody says the course it already has: nothing moves. Somebody says it was off Blue: worked at Blue, 29 and 16", async () => {
    const t = await teesChangedSince();
    expect(await setMatchCourse(t.matches.annBen, f.first)).toMatchObject({ ok: true });
    expect(await bothOf(t, t.matches.annBen)).toEqual([22, 10]);
    expect(await nameMatchVenue(t.matches.annBen, { courseId: f.first, teeId: f.blue })).toMatchObject({ ok: true });
    expect(await bothOf(t, t.matches.annBen)).toEqual([29, 16]);
  });

  it("another course's card is corrected and 'Keep those results' answered: the match takes no tees of its own, still 22 and 10", async () => {
    const t = await tournament();
    const { annBen, calDee, eveFay } = t.matches;
    // The other course is this test's own: its card is written over, and the rest of the file reads the second links.
    const away = await course("third links", PAR_72, TURNED, 72.9, 131);
    const { name: awayName } = await prisma.course.findUniqueOrThrow({ where: { id: away } });
    await matchCards(annBen);
    expect(await setEventDefaultTee(f.blue)).toEqual({ ok: true });
    // Eve v Fay is given the first links by name, so it is worked at today's Blue: the match the press is there to write on.
    expect(await setMatchCourse(eveFay, f.first)).toMatchObject({ ok: true });
    expect(await setMatchCourse(calDee, away)).toMatchObject({ ok: true });
    expect([await keptAt(annBen), await keptAt(eveFay)], "fixture: one kept, one named").toEqual([{ courseId: f.first, courseKept: true }, { courseId: f.first, courseKept: false }]);
    // The tournament is put at the other course on Event details, so its card scores the tournament and may be kept for it.
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
    await openCorrectionOn(prisma, t.event, "details");
    expect(await saveEvent({ name, format: "stroke", course: awayName, courseId: away, city: "", address: "", playerCountMode: "registration", courseMode: "fixed" })).toMatchObject({ ok: true });
    await endCorrectionOn(prisma, t.event);
    expect([await bothOf(t, annBen), await bothOf(t, eveFay)], "fixture: before the card is corrected").toEqual([[22, 10], [29, 16]]);
    // The medal is then returned there, off its card: the one result Keep has to keep. Ann v Ben is read off the first links' card.
    await medalCard(t);

    const corrected = [5, 3, ...PAR_72.slice(2)];
    const saved = await saveClubCourse({ id: away, name: awayName, city: "", pars: corrected, yards: new Array<number>(18).fill(380), strokeIndex: TURNED, played: "keep-history" });
    expect(saved, saved.error).toMatchObject({ ok: true });

    // The press did what it is for: the other course's White kept on the tournament, and the Blue somebody chose on Eve v Fay.
    const awayWhite = await prisma.tee.findFirstOrThrow({ where: { courseId: away, name: `${TAG} White` } });
    expect(await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).toMatchObject({ courseId: null, defaultTeeId: awayWhite.id, defaultTeeKept: true });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: eveFay } })).teeId, "the match given its course by name").toBe(f.blue);
    expect(await bothOf(t, annBen), "the match that kept its course").toEqual([22, 10]);
    expect(await prisma.match.findUniqueOrThrow({ where: { id: annBen } })).toMatchObject({ courseId: f.first, courseKept: true, teeId: null });
    expect(await matchNow(t, annBen)).toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
  });

  it("the round is cleared and the match played again: worked at its course from the index of that day, 26 and 10", async () => {
    const t = await tournament();
    await matchCards(t.matches.annBen);
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    // The tournament is live, so a round is cleared under a correction of the rounds and not before: refused, nothing moves.
    expect(await clearRoundScores(t.singles)).toMatchObject({ ok: false });
    expect(await keptAt(t.matches.annBen), "fixture: kept, with its strokes").toEqual({ courseId: f.first, courseKept: true });
    expect(await frozenFor(t.singles, t.players.ann), "fixture: frozen off White").toBe(22);
    await openCorrectionOn(prisma, t.event, "rounds");
    expect(await clearRoundScores(t.singles)).toMatchObject({ ok: true });
    await endCorrectionOn(prisma, t.event);
    expect(await frozenFor(t.singles, t.players.ann), "the round let its figures go").toBeNull();
    expect(await keptAt(t.matches.annBen), "and the match no longer reads them").toEqual({ courseId: f.first, courseKept: false });
    await prisma.player.update({ where: { id: t.players.ann }, data: { handicap: 24 } });
    await matchCards(t.matches.annBen);
    expect(await bothOf(t, t.matches.annBen)).toEqual([26, 10]);
  });
});

describe("a match scored with no card has no frozen strokes to keep, so it is worked at the course it was played on", () => {
  it("nobody frozen: 22 and 10 before the round freezes, after it, on a card typed later and on a card saved again", async () => {
    const t = await tournament();
    const { annBen, calDee } = t.matches;
    await tapped(annBen);
    expect(await bothOf(t, annBen), "fixture: played off White").toEqual([22, 10]);
    expect(await setMatchCourse(calDee, f.second)).toMatchObject({ ok: true });
    expect(await keptAt(annBen)).toEqual({ courseId: f.first, courseKept: false });
    expect(await bothOf(t, annBen), "before the round freezes").toEqual([22, 10]);
    await matchCards(calDee);
    expect([await frozenFor(t.singles, t.players.ann), await frozenFor(t.singles, t.players.ben)], "fixture: frozen at no course").toEqual([21, 10]);
    expect(await bothOf(t, annBen), "after the round froze").toEqual([22, 10]);
    await matchCards(annBen);
    expect(await bothOf(t, annBen), "a card typed later").toEqual([22, 10]);
    expect(await matchNow(t, annBen)).toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
    expect(await cardOn(annBen, "B", BENS)).toMatchObject({ ok: true });
    expect(await matchNow(t, annBen), "a card saved again").toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
  });

  it("a card entered and taken out again leaves rows with no figure in them: the tapped match is not marked, 22 and 10 after the round freezes", async () => {
    const t = await tournament();
    const { annBen, calDee, eveFay } = t.matches;
    await matchCards(eveFay);
    expect(await clears(eveFay)).toMatchObject({ ok: true });
    const rows = await prisma.roundHandicap.findMany({ where: { stageId: t.singles, playerId: { in: [t.players.ann, t.players.ben] } }, select: { frozen: true } });
    expect(rows, "fixture: their rows are there, and empty").toEqual([{ frozen: null }, { frozen: null }]);
    await tapped(annBen);
    expect(await setMatchCourse(calDee, f.second)).toMatchObject({ ok: true });
    expect(await keptAt(annBen)).toEqual({ courseId: f.first, courseKept: false });
    expect(await bothOf(t, annBen), "before the round freezes").toEqual([22, 10]);
    await matchCards(calDee);
    expect(await frozenFor(t.singles, t.players.ann), "fixture: frozen at no course").toBe(21);
    expect(await bothOf(t, annBen), "after").toEqual([22, 10]);
  });

  it("two rounds, the first on cards and the second tapped: frozen in the first says nothing for the second, 22 and 10 in both", async () => {
    const t = await tournament();
    const { annBen } = t.matches;
    await matchCards(annBen);
    const later = await anotherRound(t, "Round Robin", "Match Play");
    const again = await anotherMatch(t, later, t.players.ann, t.players.ben);
    const next = await anotherMatch(t, later, t.players.cal, t.players.dee);
    await tapped(again);
    expect([await bothOf(t, annBen), await bothOf(t, again)], "fixture: both played off White").toEqual([[22, 10], [22, 10]]);
    expect([await frozenFor(t.singles, t.players.ann), await frozenFor(later, t.players.ann)], "fixture: frozen in the first alone").toEqual([22, null]);
    expect(await setMatchCourse(next, f.second)).toMatchObject({ ok: true });
    expect([await keptAt(annBen), await keptAt(again)]).toEqual([{ courseId: f.first, courseKept: true }, { courseId: f.first, courseKept: false }]);
    // The freeze every card door runs.
    await freezeRoundHandicaps(t.event, later);
    expect(await frozenFor(later, t.players.ann), "fixture: frozen at no course").toBe(21);
    expect([await bothOf(t, annBen), await bothOf(t, again)]).toEqual([[22, 10], [22, 10]]);
  });

  it("another pair's card had frozen the round there: the tapped match keeps 22 and 10 when Blue is chosen afterwards", async () => {
    const t = await tournament();
    const { annBen, calDee, eveFay } = t.matches;
    await matchCards(eveFay);
    await tapped(annBen);
    expect([await frozenFor(t.singles, t.players.ann), await frozenFor(t.singles, t.players.ben)], "fixture: frozen off White").toEqual([22, 10]);
    expect(await setEventDefaultTee(f.blue)).toEqual({ ok: true });
    expect(await setMatchCourse(calDee, f.second)).toMatchObject({ ok: true });
    expect(await keptAt(annBen)).toEqual({ courseId: f.first, courseKept: true });
    expect(await bothOf(t, annBen)).toEqual([22, 10]);
  });

  it.each(["A", "B"] as const)("one player frozen and the one on side %s not: each has his strokes at the first, before he is frozen and after", async (slot) => {
    const t = await tournament();
    const { annBen, calDee, eveFay } = t.matches;
    await matchCards(eveFay);
    const gil = await lateEntry(t);
    // Gil for Ann, or Gil for Ben: 20.6 either way, beside one the round has frozen.
    await prisma.match.update({ where: { id: annBen }, data: slot === "A" ? { playerAId: gil } : { playerBId: gil } });
    await tapped(annBen);
    const want = slot === "A" ? [22, 10] : [22, 22];
    expect(await setMatchCourse(calDee, f.second)).toMatchObject({ ok: true });
    expect(await keptAt(annBen)).toEqual({ courseId: f.first, courseKept: false });
    expect(await frozenFor(t.singles, gil), "fixture: not frozen yet").toBeNull();
    expect(await bothOf(t, annBen), "before he is frozen").toEqual(want);
    await matchCards(calDee);
    expect(await frozenFor(t.singles, gil), "fixture: frozen at no course").toBe(21);
    expect(await bothOf(t, annBen), "after").toEqual(want);
  });

  it("the last card comes out and the match is played again: worked at its course, not read from what the round froze since", async () => {
    const t = await tournament();
    const { annBen, calDee } = t.matches;
    await matchCards(annBen);
    expect(await setMatchCourse(calDee, f.second)).toMatchObject({ ok: true });
    expect(await keptAt(annBen), "fixture: kept, with its strokes").toEqual({ courseId: f.first, courseKept: true });
    expect(await clears(annBen)).toMatchObject({ ok: true });
    expect(await frozenFor(t.singles, t.players.ann), "fixture: the round let its figures go").toBeNull();
    await matchCards(annBen);
    expect(await frozenFor(t.singles, t.players.ann), "fixture: frozen at no course").toBe(21);
    expect(await matchNow(t, annBen)).toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
    expect(await bothOf(t, annBen)).toEqual([22, 10]);
  });
});

describe("the same between sides of two, where all four are asked", () => {
  /** A four-ball round: Ann and Ben against Eve and somebody, who is Fay unless told otherwise. */
  const sides = async (t: Made, last = t.players.fay) => {
    const round = await anotherRound(t, "Round Robin", "Four-Ball");
    const side = async (name: string, players: string[]) =>
      (await prisma.team.create({
        data: { eventId: t.event, stageId: round, name: `${TAG} ${name}`, members: { create: players.map((playerId, position) => ({ playerId, position })) } },
      })).id;
    const [a, b] = [await side("pair one", [t.players.ann, t.players.ben]), await side("pair two", [t.players.eve, last])];
    const { groupId } = await prisma.match.findUniqueOrThrow({ where: { id: t.matches.annBen } });
    const meeting = async (n: number) =>
      (await prisma.match.create({ data: { eventId: t.event, stageId: round, groupId, round: n, playerAId: "", playerBId: "", teamAId: a, teamBId: b, holes: "[]" } })).id;
    /** What each of the four plays off in one match, as Score entry, a cup's board and the printed card read it. */
    const fourOf = async (id: string) => {
      const matches = await prisma.match.findMany({ where: { stageId: round } });
      const of = (await teamsByMatch(t.event, round, "Four-Ball", 100, 18, [], matches))(id);
      return [a, b].flatMap((team) => of.get(team)!.members.map((m) => m.playing));
    };
    return { round, a, meeting, fourOf };
  };

  it("nobody frozen: 22, 10, 22 and 10 before the round freezes and after it", async () => {
    const t = await tournament();
    const { round, meeting, fourOf } = await sides(t);
    const match = await meeting(1);
    await tapped(match);
    expect(await fourOf(match), "fixture: played off White").toEqual([22, 10, 22, 10]);
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await keptAt(match)).toEqual({ courseId: f.first, courseKept: false });
    expect(await fourOf(match), "before").toEqual([22, 10, 22, 10]);
    // The freeze every card door runs.
    await freezeRoundHandicaps(t.event, round);
    expect(await frozenFor(round, t.players.ann), "fixture: frozen at no course").toBe(21);
    expect(await fourOf(match), "after").toEqual([22, 10, 22, 10]);
  });

  it("three frozen and the fourth not: 22 for him as well, after the round has frozen him", async () => {
    const t = await tournament();
    const gil = await lateEntry(t);
    await prisma.player.update({ where: { id: gil }, data: { status: "waitlisted" } });
    const { round, meeting, fourOf } = await sides(t, gil);
    const match = await meeting(1);
    await freezeRoundHandicaps(t.event, round);
    await prisma.player.update({ where: { id: gil }, data: { status: "confirmed" } });
    expect([await frozenFor(round, t.players.ann), await frozenFor(round, gil)], "fixture: frozen but for him").toEqual([22, null]);
    await tapped(match);
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await keptAt(match)).toEqual({ courseId: f.first, courseKept: false });
    await freezeRoundHandicaps(t.event, round);
    expect(await frozenFor(round, gil), "fixture: frozen at no course").toBe(21);
    expect(await fourOf(match)).toEqual([22, 10, 22, 22]);
  });

  it("all four frozen: the match kept there holds 22 and 10, and one given that course by name is worked at today's Blue", async () => {
    const t = await tournament();
    const { round, a, meeting, fourOf } = await sides(t);
    const [played, later] = [await meeting(1), await meeting(2)];
    await prisma.teamScorecard.create({ data: { eventId: t.event, stageId: round, teamId: a, playerId: t.players.ann, matchId: played, strokes: JSON.stringify(FIVES) } });
    await freezeRoundHandicaps(t.event, round);
    await prisma.event.update({ where: { id: t.event }, data: { defaultTeeId: f.blue } });
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await setMatchCourse(later, f.first)).toMatchObject({ ok: true });
    expect([await keptAt(played), await keptAt(later)]).toEqual([{ courseId: f.first, courseKept: true }, { courseId: f.first, courseKept: false }]);
    expect(await fourOf(played), "kept").toEqual([22, 10, 22, 10]);
    expect(await fourOf(later), "given by name").toEqual([29, 16, 29, 16]);
  });
});

describe("how the round is played is asked, and not its type alone", () => {
  it("a round robin set to Stroke Play is returned on cards: the round keeps the course", async () => {
    const t = await tournament();
    const old = await anotherRound(t, "Round Robin", "Stroke Play");
    expect(await saveScorecard(old, t.players.ann, FIVES), "fixture: the card is taken").toMatchObject({ ok: true });
    expect(await medalNow(t, old), "fixture: played at the only course").toEqual({ par: 71, strokes: 22 });
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await medalNow(t, old)).toEqual({ par: 71, strokes: 22 });
    expect(await roundAt(old)).toBe(f.first);
  });

  it("a stroke play round with Nassau is played as matches: the pair that played keeps it, the pair that has not is asked", async () => {
    const t = await tournament();
    const old = await anotherRound(t, "Stroke Play Round", "Nassau");
    const played = await anotherMatch(t, old, t.players.ann, t.players.ben, ["A", ...new Array(17).fill(null)]);
    const toPlay = await anotherMatch(t, old, t.players.eve, t.players.fay);
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect([await matchAt(played), await matchAt(toPlay), await roundAt(old)]).toEqual([f.first, null, null]);
  });

  it("a medal returned on a side's card: the round keeps the course", async () => {
    const t = await tournament();
    const scramble = await anotherRound(t, "Stroke Play Round", "Scramble");
    const { id: side } = await prisma.team.create({ data: { eventId: t.event, stageId: scramble, name: `${TAG} pair` } });
    await prisma.teamScorecard.create({ data: { eventId: t.event, stageId: scramble, teamId: side, strokes: JSON.stringify(FIVES) } });
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await roundAt(scramble)).toBe(f.first);
  });
});

describe("rounds the committee has finished, and a tournament that already lost its course", () => {
  it("an earlier week marked finished keeps its card and its strokes when a later week names a second course", async () => {
    const t = await tournament();
    await medalCard(t);
    await matchCards(t.matches.annBen);
    await prisma.stage.updateMany({ where: { id: { in: [t.medal, t.singles] } }, data: { closedAt: new Date() } });
    const week = await anotherRound(t, "Round Robin", "Match Play");
    const next = await anotherMatch(t, week, t.players.cal, t.players.dee);
    expect(await setMatchCourse(next, f.second)).toMatchObject({ ok: true });
    expect(await medalNow(t)).toEqual({ par: 71, strokes: 22 });
    expect(await matchNow(t, t.matches.annBen)).toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
  });

  it("already lost: the second course unticked brings every card back, and ticked again it leaves them where they are", async () => {
    const t = await tournament();
    await medalCard(t);
    await matchCards(t.matches.annBen);
    // As it was before 19 Dec 2026: a second course linked, and nothing kept.
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
    expect((await matchNow(t, t.matches.annBen)).index, "fixture: the match has lost its card").not.toEqual(ONE_TO_18);
    const back = async (when: string) => {
      expect(await medalNow(t), when).toEqual({ par: 71, strokes: 22 });
      expect(await matchNow(t, t.matches.annBen), when).toMatchObject({ strokes: 22, index: ONE_TO_18, holes: AT_THE_FIRST });
    };
    expect(await setEventCourses([f.first])).toMatchObject({ ok: true });
    await back("unticked");
    expect(await setEventCourses([f.first, f.second])).toMatchObject({ ok: true });
    await back("ticked again");
    expect(await venues(t)).toEqual(both());
  });
});

describe("what counts as played", () => {
  const PLAYED: [string, (t: Made) => Promise<unknown>][] = [
    ["a hole tapped and no card", (t) => prisma.match.update({ where: { id: t.matches.annBen }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]) } })],
    ["one side's card and no hole decided", (t) =>
      prisma.matchScorecard.create({ data: { eventId: t.event, matchId: t.matches.annBen, slot: "A", strokes: JSON.stringify([5, ...new Array(17).fill(null)]) } })],
  ];
  it.each(PLAYED)("%s: the match keeps the course", async (_what, play) => {
    const t = await tournament();
    await play(t);
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect([await matchAt(t.matches.annBen), await matchAt(t.matches.eveFay)]).toEqual([f.first, null]);
  });

  it("a side's card, filed under its match: the match keeps the course", async () => {
    const t = await tournament();
    const side = async (name: string) => (await prisma.team.create({ data: { eventId: t.event, stageId: t.singles, name: `${TAG} ${name}` } })).id;
    const [a, b] = [await side("pair one"), await side("pair two")];
    await prisma.match.update({ where: { id: t.matches.annBen }, data: { teamAId: a, teamBId: b, playerAId: "", playerBId: "" } });
    await prisma.teamScorecard.create({ data: { eventId: t.event, stageId: t.singles, teamId: a, matchId: t.matches.annBen, strokes: JSON.stringify(FIVES) } });
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect([await matchAt(t.matches.annBen), await roundAt(t.singles)]).toEqual([f.first, null]);
    // And whoever corrects that course's card is told this tournament was played on it.
    const on = (await playedOnCourse(f.first, f.org)).find((e) => e.id === t.event);
    expect(on).toMatchObject({ routes: ["match"], cards: 1 });
  });

  /*
   * A round at one course whose only result was played at another, by name. Correcting the round's course is no question about this
   * tournament: nothing in it was read off that card. Courses of this test's own, since a card is written over.
   *   home links   White 70.1 / 125, par 71 (the 2nd a par 3, in hole order), index 1 to 18 in order   (the round's)
   *   away links   White 72.9 / 131, par 72, index 18 to 1                                          (Ann v Ben's)
   * At the away links, Rule 6.1a: 20.6 x 131 / 113 = 23.881, + 0.9 = 24.781, 25; 10.2 x 131 / 113 = 11.825, + 0.9 = 12.725, 13. Ann gets
   * 12 (at the home links 22 and 10, also 12, so the holes say only which card's index was read), on index 1 to 12, which runs the 18th
   * back to the 7th: Ben has the first six (4 to her 5), 7 to 11 are halved (her net 4 to his 4), and she has the last seven (net 4 to
   * his 5). Ann 1 up.
   */
  it("a round at one course, its only match played at another: that course's card is corrected and nobody is asked about it; CONTROL: once a match is played on the round's card, it is", async () => {
    const t = await tournament();
    const HOME_PARS = [4, 3, ...new Array<number>(16).fill(4)];
    const home = await course("home links", HOME_PARS, ONE_TO_18, 70.1, 125);
    const away = await course("away links", PAR_72, TURNED, 72.9, 131);
    const { name: homeName } = await prisma.course.findUniqueOrThrow({ where: { id: home } });
    expect(await setStageCourse(t.singles, home), "fixture: the round is put at the home links").toMatchObject({ ok: true });
    expect(await setMatchCourse(t.matches.annBen, away), "fixture: Ann v Ben is put at the away links").toMatchObject({ ok: true });
    await matchCards(t.matches.annBen);
    expect(await matchNow(t, t.matches.annBen), "fixture: worked at the away links").toMatchObject({ index: TURNED, holes: AT_THE_SECOND });
    expect(await roundAt(t.singles), "fixture: the round is still at the home links").toBe(home);

    const swapped = [2, 1, ...ONE_TO_18.slice(2)];
    const corrected = await saveClubCourse({ id: home, name: homeName, city: "", pars: HOME_PARS, yards: new Array<number>(18).fill(380), strokeIndex: swapped });
    expect(corrected, corrected.error).toMatchObject({ ok: true });
    expect(JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: home } })).strokeIndex)).toEqual(swapped);
    expect(await matchNow(t, t.matches.annBen)).toMatchObject({ index: TURNED, holes: AT_THE_SECOND });

    // CONTROL: Cal v Dee names no course, so it is played on the round's card, and correcting that card asks about the tournament.
    await matchCards(t.matches.calDee);
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
    const asked = await saveClubCourse({ id: home, name: homeName, city: "", pars: HOME_PARS, yards: new Array<number>(18).fill(380), strokeIndex: ONE_TO_18 });
    expect(asked).toMatchObject({ ok: false, needsConfirm: true, events: [name] });
  });

  it("CONTROL: an empty card, a match conceded before a ball was struck, and one nobody has played are still asked", async () => {
    const t = await tournament();
    await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.medal, playerId: t.players.ann, strokes: NOTHING_ON_IT } });
    await prisma.match.update({ where: { id: t.matches.annBen }, data: { forfeitedBy: t.players.ben } });
    expect(await setMatchCourse(t.matches.calDee, f.second)).toMatchObject({ ok: true });
    expect(await venues(t)).toEqual(both());
    expect([await roundAt(t.medal), await matchAt(t.matches.annBen), await matchAt(t.matches.eveFay)]).toEqual([null, null, null]);
  });
});

describe("a player puts right where his OWN match was played, the cards already in", () => {
  it("the result is worked again from those cards at the course he names", async () => {
    const t = await tournament();
    await matchCards(t.matches.calDee);
    expect(await matchNow(t, t.matches.calDee), "fixture: worked at the only course").toMatchObject({ strokes: 22, holes: AT_THE_FIRST });
    t.asPlayer("cal");
    expect(await nameMatchVenue(t.matches.calDee, { courseId: f.second })).toMatchObject({ ok: true });
    expect(await matchNow(t, t.matches.calDee)).toMatchObject({ strokes: 25, index: TURNED, holes: AT_THE_SECOND });
    expect(await matchAt(t.matches.calDee)).toBe(f.second);
  });
});

describe("a match that has a result and no course: the course is written down, and nothing else moves", () => {
  /** Ann v Ben was worked at the only course, 22 and 10, Ann 1 up. A second course was then linked with nothing kept, as before 19 Dec 2026. */
  const lostItsCourse = async () => {
    const t = await tournament();
    await matchCards(t.matches.annBen);
    await prisma.match.update({ where: { id: t.matches.annBen }, data: { scoreStatus: "confirmed", confirmedBy: "zz committee" } });
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
    expect(await matchAt(t.matches.annBen), "fixture: no course to its name").toBeNull();
    // Her index has gone up since, so a match worked again today would show it.
    await prisma.player.update({ where: { id: t.players.ann }, data: { handicap: 24 } });
    return t;
  };

  it.each([
    ["on Score entry's question", (t: Made) => nameMatchVenue(t.matches.annBen, { courseId: f.second })],
    ["on Played at", (t: Made) => setMatchCourse(t.matches.annBen, f.second)],
  ])("named %s: 22 and 10 stay, Ann is still 1 up, and it is still approved", async (_where, press) => {
    const t = await lostItsCourse();
    expect(await press(t)).toEqual({ ok: true });
    expect(await matchAt(t.matches.annBen)).toBe(f.second);
    expect(await bothOf(t, t.matches.annBen)).toEqual([22, 10]);
    expect(await matchNow(t, t.matches.annBen)).toMatchObject({ index: TURNED, holes: AT_THE_FIRST, scoreStatus: "confirmed", confirmedBy: "zz committee" });
  });

  it("holes tapped before anybody's strokes were kept: the holes stay, and it is not said to have kept strokes", async () => {
    const t = await tournament();
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
    const tapped = ["A", "H", ...new Array(16).fill(null)];
    await prisma.match.update({ where: { id: t.matches.annBen }, data: { holes: JSON.stringify(tapped) } });
    expect(await nameMatchVenue(t.matches.annBen, { courseId: f.second })).toEqual({ ok: true });
    expect((await matchNow(t, t.matches.annBen)).holes).toEqual(tapped);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: t.matches.annBen } })).courseKept).toBe(false);
  });

  it("CONTROL: a match nobody has scored is priced at the course named, 25 and 13", async () => {
    const t = await tournament();
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
    expect(await nameMatchVenue(t.matches.annBen, { courseId: f.second })).toMatchObject({ ok: true });
    expect(await bothOf(t, t.matches.annBen)).toEqual([25, 13]);
  });
});
