import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { completeAnyway, OLD_PAGE, oldPageSays } from "./complete-anyway";
import { boardWords, GROSS_MEDAL, J, NET_MEDAL, noIndexClub, PARS, POINTS_INDEX, STABLEFORD, type Day, type Holds, type RoundData, type Session } from "./no-index-fixture";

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
const { saveScorecard, setEventStatus, setPrizeWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { BOARDS_NEED_AN_INDEX_ON } = await import("@/lib/domain/rule-dates");
const { moneyFor } = await import("@/lib/services/expenses");
const { liveBoard } = await import("@/lib/services/live-board");
const { prizeAwardWhenNow, prizeFieldFor } = await import("@/lib/services/prize-field");
const { roundsMissingCards } = await import("@/lib/services/round-card-lines");
const { championFor } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { firstPlacesOf } = await import("@/lib/services/side-finish");
const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { boardWaitsFor, loadEventState, standingRows } = await import("@/lib/services/tournament");
const { tournamentStatusNow } = await import("@/lib/services/tournament-status");
const { weekViewFor } = await import("@/lib/services/week-view");

const prisma = new PrismaClient();
const TAG = "zz-complete-waits";
const club = noIndexClub(prisma, TAG);

/** What the box was showing: the questions as the page reads them. */
type Shown = NonNullable<Awaited<ReturnType<typeof tournamentStatusNow>>>["status"]["asks"];
const shownIn = async (day: Day): Promise<Shown> => (await tournamentStatusNow(day.eventId))!.status.asks;
/**
 * COMPLETE ANYWAY, PRESSED IN A BOX THAT SHOWED `shown`: THE ONE PLACE THAT SAYS HOW THE YES CARRIES WHAT WAS ASKED (K5). The yes IS the
 * question's own words. A bare count is not enough: in two of the three rows as many things are asked after as before.
 */
const yesTo = (day: Day, shown: Shown) => setEventStatus(day.eventId, "completed", false, shown.complete ?? "");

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

/**
 * TWO PAIRS IN ONE FOUR-BALL ROUND, each partner's own ball, at 100%. BY HAND: everybody is one over par on every hole, but Ann, who
 * has par on the 1st. Ann (0) and Ben (9): net par on the nine holes of index 1 to 9, the 1st among them, and one over on the rest: 27
 * points, nine over. Cal and Dot (18 each): net par on every hole: 36 points, level. So Cal and Dot win. With nobody given a stroke the
 * same cards make Ann and Ben the winners, by their one par: that is the wrong champion these rows are here to refuse.
 */
async function pairs(holds: Holds, scoringBasis: "net" | "stableford") {
  const { day, session: secretary } = await club.day(holds, [{ type: "Stroke Play Round", format: "Four-Ball", scoringBasis, handicapAllowance: 100 }]);
  session.current = secretary;
  const [stageId] = day.rounds;
  const side = async (seed: number, players: [name: string, handicap: number, strokes: number[]][]) => {
    const team = await prisma.team.create({ data: { eventId: day.eventId, name: `${TAG} ${players.map(([name]) => name).join(" and ")}`, seed }, select: { id: true } });
    for (const [position, [name, handicap, strokes]] of players.entries()) {
      const playerId = await club.golfer(day.eventId, name, handicap);
      await prisma.teamMember.create({ data: { teamId: team.id, playerId, position } });
      await prisma.teamScorecard.create({ data: { eventId: day.eventId, stageId, teamId: team.id, playerId, strokes: J(strokes) } });
    }
  };
  const bogeys = overPar(1);
  await side(1, [["Ann", 0, bogeys.map((s, h) => (h === 0 ? s - 1 : s))], ["Ben", 0, bogeys]]);
  await side(2, [["Cal", 18, bogeys], ["Dot", 18, bogeys]]);
  await club.close(stageId);
  return day;
}
const complete = (day: Day, yes = false) =>
  yes ? completeAnyway((words) => setEventStatus(day.eventId, "completed", false, words)) : setEventStatus(day.eventId, "completed");
const stored = (day: Day) => prisma.event.findUniqueOrThrow({ where: { id: day.eventId }, select: { status: true, completedAt: true } });
const stateOf = async (day: Day) => (await loadEventState(day.eventId))!;
/** Where a pairs event names its winners: the season, the club's honours board, and the first places a play-off is asked about. */
async function pairsPlacedIn(day: Day) {
  const { organizationId } = await prisma.event.findUniqueOrThrow({ where: { id: day.eventId }, select: { organizationId: true } });
  const { suggestion } = (await championFor(organizationId!, day.eventId))!;
  const season = (await finishOrderFor(day.eventId))?.finishers ?? [];
  return {
    winners: season.filter((f) => f.rank === 1).map((f) => f.name.replace(`${TAG} `, "")).sort(),
    season: season.length,
    champion: suggestion.ok ? suggestion.name : suggestion.reason,
    playOffs: (await firstPlacesOf(await stateOf(day))).length,
  };
}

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

  it("C1. a yes that is not the question's own words is not a yes, for the door is public: it is asked again", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    for (const crafted of ["false", 1, "true"] as unknown as string[]) {
      expect(await setEventStatus(day.eventId, "completed", false, crafted), JSON.stringify(crafted)).toMatchObject({ ok: false, error: question(day) });
    }
    expect((await stored(day)).status).toBe("live");
  });

  /**
   * RED until 24 Dec 2026: it was asked the question again, and answered `true` again, so every press of its yes brought the same box back.
   */
  it("C1. `true` is the yes of a page opened before the yes was the question's own words: it is told to reload, and nothing is completed", async () => {
    const { day } = await played("pars", [STABLEFORD]);
    expect(await setEventStatus(day.eventId, "completed", false, oldPageSays)).toEqual({ ok: false, error: OLD_PAGE });
    expect(await stored(day)).toEqual({ status: "live", completedAt: null });
  });

  it("CONTROL C1. nothing to ask: the same old page completes it, as it always did", async () => {
    const { day } = await played("whole", [STABLEFORD]);
    expect(await asked(day), "FIXTURE: something is asked about").toBeNull();
    expect(await setEventStatus(day.eventId, "completed", false, oldPageSays)).toMatchObject({ ok: true });
    expect((await stored(day)).status).toBe("completed");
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

/**
 * A YES IS TO THE QUESTION IT WAS SHOWN (the review of 24 Dec 2026, K5; the ruling's addendum, A3: stakes never go back unsaid). The box was
 * open while another desk went on working, and Complete anyway is then pressed on something else. The new question is asked, nothing is
 * written, and the yes to THAT one completes.
 */
describe("a yes to one question does not answer another that has come up since", () => {
  const WASHED_OUT = "Round 2 has no scores. Completing will close it as not played, and results will be decided on the rounds played.";
  const NO_WINNER = "Completing now leaves the game with no winner, and everyone takes back what they put in.";
  const noIndexOnTheGame = (day: Day) => `Net skins on Round 1 can't be worked out: ${day.courseName} has no stroke index on its card.`;
  /** Round 2's cards come in, from the desk that was still waiting for them. */
  const roundTwoIsPlayed = async ({ day, who }: Played) => {
    await club.card(day.eventId, day.rounds[1], who.ann, overPar(1));
    await club.card(day.eventId, day.rounds[1], who.ben, overPar(3));
    await club.card(day.eventId, day.rounds[1], who.cal, overPar(1));
  };

  const SINCE: { what: string; stage: () => Promise<Played>; first: (day: Day) => string; change: (p: Played) => Promise<unknown>; second: (day: Day) => string }[] = [
    {
      // One thing asked, and one thing asked: a count cannot tell them apart.
      what: "Round 2 had no scores; they come in, and Round 2 cannot be worked out",
      stage: async () => played("pars", [{ ...STABLEFORD, courseId: (await club.course("whole", POINTS_INDEX)).id }, STABLEFORD], { scored: [0] }),
      first: () => WASHED_OUT,
      change: roundTwoIsPlayed,
      second: (day) => `${noIndex("Round 2", day, "points")} ${NOBODY} ${FIRST}`,
    },
    {
      // Two and two, and both kinds were shown: it is Round 2 that nobody was told of.
      what: "Round 1 waited and Round 2 had no scores; now both wait",
      stage: async () => played("pars", [STABLEFORD, STABLEFORD], { scored: [0] }),
      first: (day) => `${WASHED_OUT} ${question(day)}`,
      change: roundTwoIsPlayed,
      second: (day) => `${noIndex("Round 1", day, "points")} ${noIndex("Round 2", day, "points")} ${NOBODY} ${FIRST}`,
    },
    {
      what: "Round 2 had no scores; now there are net skins on Round 1 as well, 10.00 each",
      stage: async () => played("pars", [GROSS_MEDAL, GROSS_MEDAL], { scored: [0] }),
      first: () => WASHED_OUT,
      change: ({ day, who }) => club.skins(day.eventId, day.rounds[0], true, "back", 1000, [who.ann, who.ben]),
      second: (day) => `${WASHED_OUT} ${noIndexOnTheGame(day)} ${NO_WINNER} ${FIRST}`,
    },
  ];

  /** RED until K5 is built, all three: a yes is a plain true, so today each one completes and nobody was told. */
  it.each(SINCE)("Q. $what: the new question is asked, nothing is written, and the yes to that one completes", async ({ stage, first, change, second }) => {
    const p = await stage();
    const shown = await shownIn(p.day);
    expect(shown.complete, "FIXTURE: what the box showed").toBe(first(p.day));
    await change(p);
    expect(await yesTo(p.day, shown), "COMPLETED on a yes to something else").toMatchObject({ ok: false, needsUnplayedConfirm: true, error: second(p.day) });
    expect(await stored(p.day)).toEqual({ status: "live", completedAt: null });
    expect(await yesTo(p.day, await shownIn(p.day)), "the yes to the new question").toMatchObject({ ok: true });
    expect((await stored(p.day)).status).toBe("completed");
  });

  /** RED: the same press, asked of the money. Completed, the game is over with no winner and every stake has gone back. */
  it("Q. the net skins that came since are not ended by it: the pot still waits, and its stakes are still in it", async () => {
    const p = await SINCE[2].stage();
    const shown = await shownIn(p.day);
    await SINCE[2].change(p);
    await yesTo(p.day, shown);
    const pot = await skinsPotFor(p.day.eventId, p.day.rounds[0], true, "back", "");
    expect(pot?.notWorkedOut).toMatchObject({ why: "no-index", over: false });
    expect(pot?.result?.provisional).toBe(true);
  });

  /** GREEN today, and to stay so. A corrected score asks nothing new: the question is the same one. */
  it.each(SINCE)("CONTROL Q. ($what): with nothing new asked, a score corrected meanwhile, the yes completes", async ({ stage, first }) => {
    const p = await stage();
    const shown = await shownIn(p.day);
    const cards = { eventId: p.day.eventId, stageId: p.day.rounds[0], playerId: p.who.ben };
    await prisma.scorecard.updateMany({ where: cards, data: { strokes: J(overPar(2)) } });
    expect((await shownIn(p.day)).complete, "FIXTURE: the same question").toBe(first(p.day));
    expect(await yesTo(p.day, shown)).toMatchObject({ ok: true });
    expect((await stored(p.day)).status).toBe("completed");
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

  /**
   * RED until cured (24 Dec 2026, found by reading the finished cure): the pairs' own places are read by the season and the honours
   * board straight from their cards, and neither asked whether the round waits. A pair given strokes has no place without an index
   * already; a pair who BOTH play off scratch needs none, so they alone held one, and took the season points and the club's board from
   * the pair the strokes make the winners. So Ann and Ben are both off scratch: with one stroke between them the row proves nothing.
   */
  it.each(["net", "stableford"] as const)("C2. a four-ball by pairs, %s: no season points, no champion offered, no play-off asked about", async (basis) => {
    const day = await pairs("pars", basis);
    expect(boardWaitsFor(await stateOf(day)), "FIXTURE: its board waits").not.toBeNull();
    expect(await complete(day, true)).toMatchObject({ ok: true });
    expect(await pairsPlacedIn(day)).toEqual({ winners: [], season: 0, champion: "no-results", playOffs: 0 });
  });

  /** GREEN today, and to stay so: with the index in, the pair the strokes make the winners, and both of them. */
  it.each(["net", "stableford"] as const)("CONTROL C2. the same pairs, %s, on a card with its index: Cal and Dot, in the season and on the board", async (basis) => {
    const day = await pairs("whole", basis);
    expect(await complete(day)).toMatchObject({ ok: true });
    expect(await pairsPlacedIn(day)).toMatchObject({ winners: ["Cal", "Dot"], season: 4, champion: expect.stringMatching(/Cal.*Dot/), playOffs: 0 });
  });

  /** GREEN today, and to stay so: completed before the day, it keeps the winners it published. */
  it("CONTROL C2. completed before the day, the pair it published keeps the season and the board", async () => {
    const day = await pairs("pars", "net");
    await club.completedOn(day.eventId, new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 1_000));
    expect(await pairsPlacedIn(day)).toMatchObject({ winners: ["Ann", "Ben"], season: 2, champion: expect.stringMatching(/Ann.*Ben/) });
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
  /** GREEN today, and the rows a cure is most likely to turn red. The first is after 12 Dec 2026, the day of the older corrected rules. */
  it.each([
    ["a week before the day", "keep-history", new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 7 * 86_400_000)],
    ["a second before it", "rescore", new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 1_000)],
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
    await club.completedOn(day.eventId, new Date(BOARDS_NEED_AN_INDEX_ON));
    expect(boardWaitsFor(await stateOf(day))).toBe(boardWords("Round 1", day.courseName, "points", true));
    expect(await table(day)).toEqual([]);
  });
});

/**
 * POINTS ARE ALWAYS PLAYED OFF HANDICAP (`basisFor`; Rule 21.1b with Rules of Handicapping, Appendix E), whatever the round's row says. A row
 * from before that was settled may say "gross", which is also what a round is given when nothing is said, and three readers took it at its
 * word (the review of 24 Dec 2026, K2): the board, the card a tournament keeps, and what a round needs of its course.
 */
describe("a Stableford whose row says gross gives strokes all the same", () => {
  const STORED_GROSS: RoundData = { ...STABLEFORD, scoringBasis: "gross" };
  /** One golfer, no scores yet, and the secretary at the desk. */
  async function toPlay(holds: Holds, round: RoundData) {
    const { day, session: secretary } = await club.day(holds, [round]);
    session.current = secretary;
    return { day, ann: await club.golfer(day.eventId, "Ann", 0) };
  }
  const missing = async (day: Day) => (await roundsMissingCards(day.eventId)).map((r) => r.course);
  const cardsIn = (day: Day) => prisma.scorecard.count({ where: { eventId: day.eventId } });

  /** RED until K2 is built: today it reads 18, 17 and 18, and the last shares first place. */
  it("G1. the board: the words, nobody placed anywhere, no prize opened, and Complete asks", async () => {
    const { day } = await played("pars", [STORED_GROSS]);
    const says = boardWords("Round 1", day.courseName, "points", false);
    expect(await table(day)).toEqual([]);
    expect(boardWaitsFor(await stateOf(day))).toBe(says);
    expect((await weekViewFor(day.eventId, day.rounds[0]))?.waits).toBe(says);
    expect(await placedAnywhere(day)).toEqual(NOBODY_ANYWHERE);
    expect(prizeFieldFor(await stateOf(day), await prizeAwardWhenNow(day.eventId)).waits.nobody).toBe(
      `Nobody has a place: ${day.courseName} has no stroke index on its card. Choose a winner only if the committee has worked the result out by hand.`,
    );
    expect(await asked(day)).toBe(question(day));
  });

  /** RED: today Keep is offered and taken, and cuts the round off from the only card that can score it. */
  it("G2. the index is saved: Keep is not offered, and is refused if it is sent; Re-score gives 36, 25 and 18", async () => {
    const { day } = await played("pars", [STORED_GROSS]);
    expect(await saveCard(day)).toMatchObject({ ok: false, needsConfirm: true, cannotKeep: { away: [], noCard: [], noIndex: [day.eventName] } });
    const kept = await saveCard(day, "keep-history");
    expect(kept.ok).toBe(false);
    expect(kept.error).toContain(`${day.eventName} was scored on a card with no stroke index, so it has no old card to keep.`);
    expect(await saveCard(day, "rescore")).toMatchObject({ ok: true });
    expect(await table(day)).toEqual(RIGHT);
  });

  /** RED: today it is said to have its card, so it is published and takes scores. */
  it("G3. what it needs of its course: it is named as short of its card, and its first card is refused", async () => {
    const { day, ann } = await toPlay("pars", STORED_GROSS);
    expect(await missing(day)).toEqual([day.courseName]);
    expect(JSON.stringify(await saveScorecard(day.rounds[0], ann, overPar(1)))).toContain(
      `Round 1 can't take scores yet: ${day.courseName} has no course card with par and stroke index.`,
    );
    expect(await cardsIn(day)).toBe(0);
  });

  /** GREEN today, and to stay so: the ruling's one day holds for this row as for any other. */
  it("CONTROL G. completed before the day: the table it published, and no words", async () => {
    const { day } = await played("pars", [STORED_GROSS]);
    await club.completedOn(day.eventId, new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 86_400_000));
    expect(boardWaitsFor(await stateOf(day))).toBeNull();
    expect(inNameOrder(await table(day))).toEqual(PUBLISHED);
  });

  /** GREEN today. */
  it("CONTROL G. the same row where the course has its whole card: 36, 25 and 18, nothing asked, nothing missing, everybody placed", async () => {
    const { day } = await played("whole", [STORED_GROSS]);
    expect(boardWaitsFor(await stateOf(day))).toBeNull();
    expect(await table(day)).toEqual(RIGHT);
    expect(await missing(day)).toEqual([]);
    expect(await complete(day)).toMatchObject({ ok: true });
    expect(await placedAnywhere(day)).toEqual({ board: 3, ranked: 3, sheet: 3, share: 3, prizes: 3, season: 3 });
  });

  /** GREEN today: a gross medal really is gross, and needs par alone. */
  it("CONTROL G. a gross medal on pars alone: placed, nothing asked, Keep offered, and its first card taken", async () => {
    const { day, who } = await played("pars", [GROSS_MEDAL]);
    expect(boardWaitsFor(await stateOf(day))).toBeNull();
    expect((await stateOf(day)).strokeStandings.find((s) => s.player.id === who.ann)).toMatchObject({ rank: 1, ranked: true, gross: 90 });
    expect(await asked(day)).toBeNull();
    expect(await saveCard(day)).toMatchObject({ needsConfirm: true, cannotKeep: { away: [], noCard: [] } });
    expect(await saveCard(day, "keep-history")).toMatchObject({ ok: true });
    const fresh = await toPlay("pars", GROSS_MEDAL);
    expect(await missing(fresh.day)).toEqual([]);
    expect(await saveScorecard(fresh.day.rounds[0], fresh.ann, overPar(1))).toMatchObject({ ok: true });
    expect(await cardsIn(fresh.day)).toBe(1);
  });

  /**
   * GREEN today, and the row a cure is most likely to turn red. A medal whose row says nothing is read as net by every board (`weekBasis`),
   * while `basisFor`, which is for what is WRITTEN, makes "gross" of nothing: asked of such a row it would call it gross.
   */
  it("CONTROL G. a medal whose row says nothing is still net: it waits for the index, and is short of its card", async () => {
    const { day } = await played("pars", [{ ...NET_MEDAL, scoringBasis: "" }]);
    expect(boardWaitsFor(await stateOf(day))).toBe(boardWords("Round 1", day.courseName, "net scores", false));
    expect(await missing(day)).toEqual([day.courseName]);
    expect((await saveCard(day, "keep-history")).ok).toBe(false);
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
    await club.completedOn(day.eventId, new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 86_400_000));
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
