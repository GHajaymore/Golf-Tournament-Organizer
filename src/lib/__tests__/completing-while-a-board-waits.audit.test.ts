import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { boardWords, GROSS_MEDAL, NET_MEDAL, noIndexClub, PARS, POINTS_INDEX, STABLEFORD, type Day, type Holds, type RoundData, type Session } from "./no-index-fixture";

/**
 * A TOURNAMENT IS COMPLETED WHILE ITS BOARD CANNOT BE WORKED OUT, on real rows (Test Engineer, 24 Dec 2026). Tests only, written
 * before the cure from the golf ruling of 24 Dec 2026 (fifteenth sheet, item 1) and the Rules, by somebody who is not building it.
 *
 * THE RULING. A Stableford or net round on a card with pars and no stroke index has no result: the index says on which hole each
 * handicap stroke falls (Rules of Handicapping, Appendix E). So Complete is ASKED about, never refused; on a yes the words stay in
 * place of the table, and nobody has a place, a prize place or season points. One completed before the day keeps what it published.
 *
 * BY HAND (Rule 21.1b: net bogey 1 point, net par 2, two over or more 0). Everybody is one over par on every hole, but Ben, who takes
 * three over on the 14th, the hardest hole. At 100%:
 *   Ann, 0       no stroke                    18 x 1                    = 18
 *   Ben, 9       a stroke on indexes 1 to 9   8 x 2 + 9 x 1 + 0 (14th)  = 25
 *   Cal, 18      a stroke on every hole       18 x 2                    = 36
 * With nobody given a stroke the same cards read 18, 17 and 18: the winner shares first with the last. That table is what a
 * tournament completed before the day published, and it is asserted here only as that.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/completing-while-a-board-waits.audit.test.ts
 */
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveClubCourse } = await import("@/app/actions/courses");
const { setEventStatus, setPrizeWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { RULES_CORRECTED_ON } = await import("@/lib/domain/rule-dates");
const { moneyFor } = await import("@/lib/services/expenses");
const { liveBoard } = await import("@/lib/services/live-board");
const { prizeAwardWhenNow, prizeFieldFor } = await import("@/lib/services/prize-field");
const { finishOrderFor } = await import("@/lib/services/series");
const { boardWaitsFor, loadEventState, standingRows } = await import("@/lib/services/tournament");
const { tournamentStatusNow } = await import("@/lib/services/tournament-status");
const { weekViewFor } = await import("@/lib/services/week-view");

const prisma = new PrismaClient();
const TAG = "zz-complete-waits";
const club = noIndexClub(prisma, TAG);

const overPar = (at14: number) => PARS.map((p, h) => (h === 13 ? p + at14 : p + 1));
const RIGHT = [
  { name: "Cal", points: 36, position: 1 },
  { name: "Ben", points: 25, position: 2 },
  { name: "Ann", points: 18, position: 3 },
];
/** What a tournament completed before the day had published, in name order: nobody given a stroke. */
const PUBLISHED = [
  { name: "Ann", points: 18, position: 1 },
  { name: "Ben", points: 17, position: 3 },
  { name: "Cal", points: 18, position: 1 },
];

interface Played {
  day: Day;
  who: { ann: string; ben: string; cal: string };
}
/** The three players and their cards in each round of `scored`, all approved; every round scored is closed unless `open`. */
async function played(holds: Holds, rounds: RoundData[], opts: { scored?: number[]; open?: boolean; status?: string } = {}): Promise<Played> {
  const { day, session: secretary } = await club.day(holds, rounds);
  session.current = secretary;
  const who = {
    ann: await club.golfer(day.eventId, "Ann", 0),
    ben: await club.golfer(day.eventId, "Ben", 9),
    cal: await club.golfer(day.eventId, "Cal", 18),
  };
  for (const at of opts.scored ?? rounds.map((_, i) => i)) {
    await club.card(day.eventId, day.rounds[at], who.ann, overPar(1), opts.status);
    await club.card(day.eventId, day.rounds[at], who.ben, overPar(3));
    await club.card(day.eventId, day.rounds[at], who.cal, overPar(1));
    if (!opts.open) await club.close(day.rounds[at]);
  }
  return { day, who };
}

/** Ann, 0, in 72 and Bea, 3, in 74 on a gross medal at the course with no index, closed. */
async function grossMedal() {
  const { day, session: secretary } = await club.day("pars", [GROSS_MEDAL]);
  session.current = secretary;
  const ann = await club.golfer(day.eventId, "Ann", 0);
  const bea = await club.golfer(day.eventId, "Bea", 3);
  await club.card(day.eventId, day.rounds[0], ann, PARS);
  await club.card(day.eventId, day.rounds[0], bea, PARS.map((p, h) => (h === 9 || h === 17 ? p + 1 : p)));
  await club.close(day.rounds[0]);
  return { day, ann, bea };
}

const complete = (day: Day, yes = false) => setEventStatus(day.eventId, "completed", false, yes);
const stored = (day: Day) => prisma.event.findUniqueOrThrow({ where: { id: day.eventId }, select: { status: true, completedAt: true } });
const stateOf = async (day: Day) => (await loadEventState(day.eventId))!;
/** The question the page's own box shows, before anything is pressed. */
const asked = async (day: Day) => (await tournamentStatusNow(day.eventId))!.status.asks.complete;
const table = async (day: Day, round = 0) =>
  ((await weekViewFor(day.eventId, day.rounds[round]))?.results ?? []).map(({ name, points, position }) => ({ name: name.replace(`${TAG} `, ""), points, position }));
const inNameOrder = <T extends { name: string }>(rows: T[]) => [...rows].sort((a, b) => a.name.localeCompare(b.name));
const saveCard = (day: Day, played?: "rescore" | "keep-history") =>
  saveClubCourse({ id: day.courseId, name: day.courseName, city: "", pars: PARS, yards: [], strokeIndex: POINTS_INDEX, ...(played ? { played } : {}) });

const noIndex = (round: string, day: Day, what: "points" | "net scores") => `${round}'s ${what} can't be worked out: ${day.courseName} has no stroke index on its card.`;
const NOBODY = "Completing now gives nobody a place. The scores entered are kept.";
const FIRST = "To have a result, add the stroke index in the course library on Event details first.";
const question = (day: Day, what: "points" | "net scores" = "points") => `${noIndex("Round 1", day, what)} ${NOBODY} ${FIRST}`;

/** Everything that would name a winner, read as each screen reads it. */
async function placedAnywhere(day: Day) {
  const state = await stateOf(day);
  const field = prizeFieldFor(state, await prizeAwardWhenNow(day.eventId));
  const share = await liveBoard(day.eventId);
  return {
    board: standingRows(state).length,
    ranked: state.strokeStandings.filter((s) => s.ranked).length,
    sheet: (await table(day)).length,
    share: share?.rows.length,
    prizes: field.players.filter((p) => p.place !== null).length,
    season: (await finishOrderFor(day.eventId))?.finishers.length,
  };
}
const NOBODY_ANYWHERE = { board: 0, ranked: 0, sheet: 0, share: 0, prizes: 0, season: 0 };

beforeAll(club.open, 60_000);
beforeEach(() => {
  session.current = null;
});
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("Complete is asked while a board waits", () => {
  /** RED until cured, all of them: today the press completes it and says nothing. */
  it("C1. everything is closed and Round 1 waits: the press is answered with the question, and nothing is written", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    expect(await complete(day)).toMatchObject({ ok: false, error: question(day) });
    expect(await stored(day)).toEqual({ status: "live", completedAt: null });
  });

  it("C1. the box on the page already shows it, so nobody presses blind", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    expect(await asked(day)).toBe(question(day));
  });

  it("C1. a truthy yes that is not true is not a yes: the door is public", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    for (const crafted of ["false", 1] as unknown as boolean[]) expect(await complete(day, crafted)).toMatchObject({ ok: false, error: question(day) });
    expect((await stored(day)).status).toBe("live");
  });

  it("C1. a net medal: the same, of its net scores", async () => {
    const { day } = await played("pars", [NET_MEDAL]);
    expect(await complete(day)).toMatchObject({ ok: false, error: question(day, "net scores") });
  });

  it("C1. two rounds wait: a sentence for each, and the rest once", async () => {
    const { day } = await played("pars", [STABLEFORD, STABLEFORD]);
    const says = `${noIndex("Round 1", day, "points")} ${noIndex("Round 2", day, "points")} ${NOBODY} ${FIRST}`;
    expect(await complete(day)).toMatchObject({ ok: false, error: says });
  });

  it("C1. with money in net skins on it: where the stakes go is said, before the way out", async () => {
    const { day, who } = await played("pars", [STABLEFORD]);
    await club.skins(day.eventId, day.rounds[0], true, "full", 1000, Object.values(who));
    const says = `${noIndex("Round 1", day, "points")} ${NOBODY} Stakes in net skins go back to whoever put them in. ${FIRST}`;
    expect(await complete(day)).toMatchObject({ ok: false, error: says });
  });

  it("C3. Round 1 waits and Round 2 was washed out: one box, Round 2's sentence first, and one yes answers both", async () => {
    const { day } = await played("pars", [STABLEFORD, STABLEFORD], { scored: [0] });
    const washedOut = "Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.";
    expect(await complete(day)).toMatchObject({ ok: false, error: `${washedOut} ${question(day)}` });
    expect(await complete(day, true)).toMatchObject({ ok: true });
    expect((await stored(day)).status).toBe("completed");
  });

  /** GREEN today, and to stay so. */
  it.each([
    ["disputed", "disputed"],
    ["certified", "still waiting to be signed off"],
  ])("C10. with a card %s as well: refused for that, yes or no, and the index is not brought into it", async (status, says) => {
    const { day } = await played("pars", [STABLEFORD], { open: true, status });
    for (const yes of [false, true]) {
      const answer = await complete(day, yes);
      expect(answer.ok).toBe(false);
      expect(answer.error).toContain(says);
      expect(answer.error).not.toContain("stroke index");
    }
    expect((await stored(day)).status).toBe("live");
  });

  it("C8 CONTROL. a gross medal there with no net skins pot: completed with no question, in gross order", async () => {
    const { day, who } = await played("pars", [GROSS_MEDAL]);
    expect(await asked(day)).toBeNull();
    expect(await complete(day)).toMatchObject({ ok: true });
    const placed = (await stateOf(day)).strokeStandings.map((s) => ({ id: s.player.id, rank: s.rank, ranked: s.ranked, gross: s.gross }));
    // 72 and eighteen for Ann and Cal; two more for Ben, three over at the 14th and not one.
    expect(placed.find((s) => s.id === who.ann)).toMatchObject({ rank: 1, ranked: true, gross: 90 });
    expect(placed.find((s) => s.id === who.ben)).toMatchObject({ rank: 3, ranked: true, gross: 92 });
  });

  /**
   * Row of the builder's, from the ruling's addendum (A3). Ann 72 and Bea 74, one over on the 10th and the 18th: the back nine's pot of the
   * money cases, 10.00 each. The board needs no index, so the game alone is asked about.
   */
  it.each([
    ["the club's", ""],
    ["a group's", "Group 1"],
  ])("C11. a gross medal with net skins on it, %s: asked; on a yes the gross places stand and every stake goes back", async (_whose, groupKey) => {
    const { day, ann, bea } = await grossMedal();
    await club.skins(day.eventId, day.rounds[0], true, "back", 1000, [ann, bea], groupKey);
    const says = `Net skins on Round 1 can't be worked out: ${day.courseName} has no stroke index on its card. Completing now leaves the game with no winner, and everyone takes back what they put in. ${FIRST}`;
    expect(await asked(day)).toBe(says);
    expect(await complete(day)).toMatchObject({ ok: false, error: says });
    expect(await stored(day)).toEqual({ status: "live", completedAt: null });

    expect(await complete(day, true)).toMatchObject({ ok: true });
    const placed = (await stateOf(day)).strokeStandings.map((s) => [s.player.id, { rank: s.rank, ranked: s.ranked }]);
    expect(Object.fromEntries(placed)).toEqual({ [ann]: { rank: 1, ranked: true }, [bea]: { rank: 2, ranked: true } });
    const emails = await prisma.player.findMany({ where: { eventId: day.eventId }, select: { email: true } });
    const games = await Promise.all(emails.map(async (p) => (await moneyFor(day.eventId, p.email, { isStaff: true })).gamesCents + 0));
    expect(games).toEqual([0, 0]);
  });

  it("C11 CONTROL. net skins nobody is in, or with nothing to play for, and a gross pot: no question", async () => {
    const { day, ann, bea } = await grossMedal();
    await club.skins(day.eventId, day.rounds[0], true, "full", 1000, []);
    await club.skins(day.eventId, day.rounds[0], true, "back", 0, [ann, bea]);
    await club.skins(day.eventId, day.rounds[0], false, "full", 1000, [ann, bea]);
    expect(await asked(day)).toBeNull();
  });

  it("C9 CONTROL. the index is saved before the press: no question, and the right table", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    expect(await saveCard(day, "rescore")).toMatchObject({ ok: true });
    expect(await asked(day)).toBeNull();
    expect(await complete(day)).toMatchObject({ ok: true });
    expect(await table(day)).toEqual(RIGHT);
  });

  it("CONTROL. the course had its whole card all along: no question, everybody placed on every screen", async () => {
    const { day } = await played("whole", [STABLEFORD]);
    expect(await complete(day)).toMatchObject({ ok: true });
    expect(await table(day)).toEqual(RIGHT);
    expect(await placedAnywhere(day)).toEqual({ board: 3, ranked: 3, sheet: 3, share: 3, prizes: 3, season: 3 });
  });
});

describe("after the yes, the words stay and nobody has a place", () => {
  /** RED until cured: today the wrong table is published the moment it is completed. */
  it.each([
    ["points", STABLEFORD],
    ["net scores", NET_MEDAL],
  ] as const)("C2. completed anyway, %s: the words without yet, on the board, the sheet and the share link", async (what, round) => {
    const { day } = await played("pars", [round]);
    expect(await complete(day, true)).toMatchObject({ ok: true });
    expect((await stored(day)).status).toBe("completed");
    const says = boardWords("Round 1", day.courseName, what, true);
    expect(boardWaitsFor(await stateOf(day))).toBe(says);
    expect((await weekViewFor(day.eventId, day.rounds[0]))?.waits).toBe(says);
    expect((await liveBoard(day.eventId))?.waits).toBe(says);
  });

  /** RED. Asked apart from the words, so a cure that shows the words over rows still ranked is caught. */
  it("C2. nobody has a place on the board, the sheet, the share link, the prizes or in the season", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    expect(await complete(day, true)).toMatchObject({ ok: true });
    expect(await placedAnywhere(day)).toEqual(NOBODY_ANYWHERE);
  });

  /** RED: the sentence under the list. Naming a winner by hand is green today and has to stay. */
  it("C2. the prizes list the whole field with no places, say why, and staff may still name a winner", async () => {
    const { day, who } = await played("pars", [STABLEFORD]);
    await complete(day, true);
    const prize = await prisma.prize.create({ data: { eventId: day.eventId, category: `${TAG} Winner` }, select: { id: true } });
    expect(await setPrizeWinner(prize.id, who.cal)).toMatchObject({ ok: true });
    const field = prizeFieldFor(await stateOf(day), await prizeAwardWhenNow(day.eventId));
    expect(field.players.map((p) => p.id).sort()).toEqual(Object.values(who).sort());
    expect(field.players.map((p) => p.place)).toEqual([null, null, null]);
    expect(JSON.stringify(field)).toContain(
      `Nobody has a place: ${day.courseName} has no stroke index on its card. Choose a winner only if the committee has worked the result out by hand.`,
    );
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).winnerId, "a prize given is not taken back").toBe(who.cal);
  });

  /** RED on Keep: today every completed tournament may keep a card it was never scored on. */
  it("C4. the index is saved afterwards: asked first, Keep is refused, and nothing has moved", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    await complete(day, true);
    expect(await saveCard(day)).toMatchObject({ ok: false, needsConfirm: true, events: [day.eventName] });
    const kept = await saveCard(day, "keep-history");
    expect(kept.ok).toBe(false);
    expect(kept.error).toContain(`${day.eventName} was scored on a card with no stroke index, so it has no old card to keep.`);
    expect(await table(day)).toEqual([]);
  });

  /**
   * RED: under Re-score a completed tournament is kept on the card it was scored on (`staysAsItIs`, `howItIsKept`), so today the course
   * gets its index and this tournament keeps the noughts. It has to follow the new card, and to need no Reopen.
   */
  it("C4. and Re-score works the result, with the tournament still completed", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    await complete(day, true);
    expect(await saveCard(day, "rescore")).toMatchObject({ ok: true });
    expect((await stored(day)).status).toBe("completed");
    expect(await table(day)).toEqual(RIGHT);
    expect(await placedAnywhere(day)).toEqual({ board: 3, ranked: 3, sheet: 3, share: 3, prizes: 3, season: 3 });
  });
});

describe("two rounds, and only Round 2 is at the course with no index", () => {
  async function twoCourses() {
    const whole = await club.course("whole", POINTS_INDEX);
    return played("pars", [{ ...STABLEFORD, courseId: whole.id }, STABLEFORD]);
  }

  /** GREEN today. */
  it("C7. live: the total waits and names Round 2, and Round 1's own table is drawn", async () => {
    const { day } = await twoCourses();
    expect(boardWaitsFor(await stateOf(day))).toBe(boardWords("Round 2", day.courseName, "points", false));
    expect((await weekViewFor(day.eventId, day.rounds[0]))?.waits).toBeNull();
    expect(await table(day, 0)).toEqual(RIGHT);
  });

  /** RED: today the total is drawn, off a Round 2 with no strokes in it. */
  it("C7. completed: the total still waits for Round 2, places nobody, and Round 1 keeps its table", async () => {
    const { day } = await twoCourses();
    expect(await complete(day)).toMatchObject({ ok: false, error: `${noIndex("Round 2", day, "points")} ${NOBODY} ${FIRST}` });
    expect(await complete(day, true)).toMatchObject({ ok: true });
    expect(boardWaitsFor(await stateOf(day))).toBe(boardWords("Round 2", day.courseName, "points", true));
    expect((await finishOrderFor(day.eventId))?.finishers).toEqual([]);
    expect(await table(day, 0)).toEqual(RIGHT);
  });
});

describe("what was completed before the day keeps what it published", () => {
  /** GREEN today, and the rows a cure is most likely to turn red. */
  it.each([
    ["a week before the day", "keep-history", new Date(Date.parse(RULES_CORRECTED_ON) - 7 * 86_400_000)],
    ["a second before it", "rescore", new Date(Date.parse(RULES_CORRECTED_ON) - 1_000)],
    ["with no day kept", "keep-history", null],
  ] as const)("C5. completed %s: the table it published, no words, its season points, and %s moves nothing when the index comes", async (_when, answer, completedAt) => {
    const { day } = await played("pars", [STABLEFORD]);
    await club.completedOn(day.eventId, completedAt);
    expect(boardWaitsFor(await stateOf(day))).toBeNull();
    expect(inNameOrder(await table(day))).toEqual(PUBLISHED);
    expect((await finishOrderFor(day.eventId))?.finishers.length).toBe(3);
    expect(await saveCard(day, answer)).toMatchObject({ ok: true });
    expect(inNameOrder(await table(day)), "published, so not one figure moves").toEqual(PUBLISHED);
  });

  /** RED: the day itself is under the rule, as every other corrected rule reads it. */
  it("C5. completed on the day: the rule holds", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    await club.completedOn(day.eventId, new Date(RULES_CORRECTED_ON));
    expect(boardWaitsFor(await stateOf(day))).toBe(boardWords("Round 1", day.courseName, "points", true));
    expect(await table(day)).toEqual([]);
  });
});

describe("archived is not finished, and a closed round is not a completed tournament", () => {
  /** RED while it is archived: today the club's lapse publishes the wrong table. */
  it("C6. live, the club lapses, and it pays again: the same words in the archive and after it, and nobody placed", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    const says = boardWords("Round 1", day.courseName, "points", false);
    const read = async () => ({ says: boardWaitsFor(await stateOf(day)), table: await table(day) });
    await prisma.event.update({ where: { id: day.eventId }, data: { archivedAt: new Date() } });
    expect(await read(), "in the archive").toEqual({ says, table: [] });
    await prisma.event.update({ where: { id: day.eventId }, data: { archivedAt: null } });
    expect(await read(), "out of it").toEqual({ says, table: [] });
  });

  /** GREEN today: the case the archive was let off for, and it stays. */
  it("C6 CONTROL. completed before the day and then archived: the table it published", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    await club.completedOn(day.eventId, new Date(Date.parse(RULES_CORRECTED_ON) - 86_400_000));
    await prisma.event.update({ where: { id: day.eventId }, data: { archivedAt: new Date() } });
    expect(inNameOrder(await table(day))).toEqual(PUBLISHED);
  });

  /** GREEN today. */
  it("closing the round is taken with no new question, the words stay as they were, and nobody is placed", async () => {
    const { day } = await played("pars", [STABLEFORD], { open: true });
    expect(await setRoundClosed(day.rounds[0], true)).toMatchObject({ ok: true });
    expect((await stored(day)).status).toBe("live");
    expect(boardWaitsFor(await stateOf(day))).toBe(boardWords("Round 1", day.courseName, "points", false));
    expect(await placedAnywhere(day)).toEqual(NOBODY_ANYWHERE);
  });
});
