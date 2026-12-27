import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * A CUT WAS MADE, AND THE ROUND THE KNOCKOUT IS DRAWN FROM HAS NO STROKE INDEX (the Golf Product Lead, 24 Dec 2026, ruling 3 of four;
 * rows 3a to 3i), on real rows.
 *
 * Nobody is ranked off such a card, so nobody can be drawn, and the Bracket used to say "Nobody who made the cut can still be drawn".
 * That sends her to undo the cut, which is not what is wrong. It says the round's own sentence instead, once, and what puts it right.
 *
 * HOW A TOURNAMENT COMES TO BE HERE. No cut is made off a card with no index, and no net round is begun on one, so the cut is made here
 * on a whole card, by the press that closes Round 1, and the index is taken off the row afterwards (`takeTheIndexOff`). That is a
 * tournament whose cut was made before the app asked for an index.
 *
 * THE FIELD. Nine golfers off nought, so net and gross are one figure and every place is worked in the head. In Round 1 the first plays to
 * par, the second one over, and so on to eight over, so a cut to eight leaves out the ninth. In Round 2 whoever plays returns the same again.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-bracket-says-the-card-after-a-cut.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
  useSearchParams: () => null,
}));
vi.mock("@/lib/services/push", async (original) => ({ ...(await original<typeof import("@/lib/services/push")>()), sendPushTo: async () => {} }));

import { openCorrection, setQualifyMode, setRoundClosed } from "@/app/actions/tournament";
import { BracketView } from "@/components/boards/BracketView";
import { planFlights, serializeFlightPlan } from "@/lib/domain/bracket-flights";
import { flightEntrants } from "../services/bracket-flights-props";
import { bracketViewFor } from "../services/bracket-view";
import { loadEventStateUncached } from "../services/tournament";
import { wordsOnThePage } from "./drawn-words";
import { BY_HAND } from "./knockout-draw-club";
import { boardWords, GROSS_MEDAL, J, NET_MEDAL, noIndexClub, PARS, POINTS_INDEX, STABLEFORD, type Day, type RoundData } from "./no-index-fixture";

const prisma = new PrismaClient();
const TAG = "zz-bracket-card";
const club = noIndexClub(prisma, TAG);

const over = (n: number): (number | null)[] => PARS.map((par, hole) => par + (hole < n ? 1 : 0));
const BRACKET: RoundData = { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: "2031-05-20" };
const ENDING = "Nobody can be drawn until the stroke index is added.";
/** The whole sentence, typed out: the board's own words for the round, and one more. */
const cardSentence = (t: Day, what: "points" | "net scores" = "net scores") => `${boardWords("Round 1", t.courseName, what, false)} ${ENDING}`;
const NOBODY = "Nobody who made the cut can still be drawn, so the draw has nobody in it and not 8.";
const onlyFive = (places: number) => `Only 5 players who made the cut can still be drawn, so the draw has 5 and not ${places}.`;

interface Told {
  t: Day;
  who: string[];
}
interface SetUp {
  /** How Rounds 1 and 2 are both scored. */
  scored: RoundData;
  /** How many of those who made the cut return a whole card in Round 2. All eight unless a case says. */
  returned?: number;
  /** The field in this many flights, three through from each, and not eight from everybody. */
  flights?: number;
}

const returnsCard = async (t: Day, round: number, playerId: string, strokes: (number | null)[]) => {
  const of = { stageId: t.rounds[round], playerId };
  const card = { strokes: J(strokes), status: "approved" };
  await prisma.scorecard.upsert({ where: { stageId_playerId: of }, create: { eventId: t.eventId, ...of, ...card }, update: card });
};
const takeTheIndexOff = (t: Day) => prisma.course.update({ where: { id: t.courseId }, data: { strokeIndex: J(new Array<number>(18).fill(0)), source: "imported" } });
const putTheIndexBack = (t: Day) => prisma.course.update({ where: { id: t.courseId }, data: { strokeIndex: J(POINTS_INDEX), source: "entered" } });

/** Round 1 played and closed by its press, which makes the cut to eight. The course still has its whole card. */
async function cutMade({ scored, flights = 1 }: SetUp): Promise<Told> {
  const past = (day: number): RoundData => ({ ...scored, playedOn: `2026-05-0${day}` });
  const { day: t, session: secretary } = await club.day(
    "whole",
    [past(3), { ...past(4), cutEnabled: true, cutMode: "count", cutCount: 8, cutScope: "overall" }, BRACKET],
    { event: { shape: "series", bracketMode: "single", qualifyMode: flights > 1 ? "perFlight" : "overall", qualifyOverall: 8, qualifyPerGroup: 3 } },
  );
  session = { ...secretary, userId: "zz", accountId: "" };
  const groups: string[] = [];
  for (let i = 0; i < flights; i += 1) groups.push((await prisma.group.create({ data: { eventId: t.eventId, name: "ABC"[i], position: i } })).id);
  const who: string[] = [];
  for (let i = 0; i < 9; i += 1) {
    const id = await club.golfer(t.eventId, `P${i + 1}`, 0);
    await prisma.player.update({ where: { id }, data: { groupId: groups[i % flights] } });
    await club.card(t.eventId, t.rounds[0], id, over(i));
    who.push(id);
  }
  const closed = await setRoundClosed(t.rounds[0], true, true);
  expect(closed.ok, `SET-UP: Round 1 closes and makes its cut: ${closed.error ?? ""}`).toBe(true);
  const through = await prisma.scorecard.findMany({ where: { stageId: t.rounds[1] }, select: { playerId: true } });
  expect(through.map((c) => c.playerId).sort(), "SET-UP: the cut is made, and the first eight go on").toEqual(who.slice(0, 8).sort());
  return { t, who };
}
/** And Round 2 with it, on the card with no index: everything is in, and the knockout is next. */
async function throughTwoRounds(o: SetUp): Promise<Told> {
  const made = await cutMade(o);
  await takeTheIndexOff(made.t);
  for (let i = 0; i < (o.returned ?? 8); i += 1) await returnsCard(made.t, 1, made.who[i], over(i));
  await club.close(made.t.rounds[1]);
  return made;
}

/** Eight cards in Round 1 on a whole card, and the knockout next: no cut is made anywhere. */
async function noCutMade(scored: RoundData = NET_MEDAL, event: Record<string, unknown> = {}): Promise<Told> {
  const { day: t, session: secretary } = await club.day("whole", [{ ...scored, playedOn: "2026-05-03" }, BRACKET], {
    event: { shape: "series", bracketMode: "single", qualifyMode: "overall", qualifyOverall: 8, ...event },
  });
  session = { ...secretary, userId: "zz", accountId: "" };
  const who: string[] = [];
  for (let i = 0; i < 8; i += 1) who.push(await club.golfer(t.eventId, `N${i + 1}`, 0));
  return { t, who };
}
const allReturn = async ({ t, who }: Told, round = 0) => {
  for (const [i, id] of who.slice(0, 8).entries()) await returnsCard(t, round, id, over(i));
};
/** The press that closes a round, which writes the draw down when it is the last before the knockout. */
const closes = async (t: Day, round: number) => {
  const answer = await setRoundClosed(t.rounds[round], true, true);
  expect(answer.ok, `SET-UP: the round closes: ${answer.error ?? ""}`).toBe(true);
};
/** Two flights of four written down, divided this way. */
const divided = ({ t, who }: Told, criterion: string) =>
  prisma.event.update({
    where: { id: t.eventId },
    data: { bracketDraw: JSON.stringify({ v: 2, criterion, flights: [{ name: "Championship", playerIds: who.slice(0, 4) }, { name: "First", playerIds: who.slice(4, 8) }] }) },
  });

const stateOf = async (t: Day) => (await loadEventStateUncached(t.eventId))!;
const viewOf = async (t: Day, isStaff = true) => bracketViewFor(await stateOf(t), { isStaff });
/** The lines on why the draw is short, as the Bracket is handed them. */
const linesOn = async (t: Day, isStaff = true) => (await viewOf(t, isStaff)).drawIsShort;
/** The Bracket as somebody reads it. */
const page = async (t: Day, isStaff = true) =>
  wordsOnThePage(renderToStaticMarkup(await BracketView({ view: await viewOf(t, isStaff), readOnly: !isStaff, isStaff, setupMoved: false })));
const drawn = async (t: Day) => (await stateOf(t)).qualifiers.length;
const times = (words: string, on: string) => on.split(words).length - 1;
/** The secretary asks for another number, as she does while a tournament is live: with a correction open. */
const asksFor = async (places: number) => {
  expect(await openCorrection("rounds", "The committee set the wrong number"), "SET-UP: the correction opens").toEqual({ ok: true });
  return setQualifyMode("overall", places);
};

beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("the Bracket after a cut, where the round it is drawn from has no stroke index", () => {
  /** RED until 24 Dec 2026, 3a to 3d and 3g: "Nobody who made the cut can still be drawn", or that line for every flight. */
  it("3a. a net medal: staff read the card's sentence, once, and not that nobody who made the cut can be drawn", async () => {
    const { t } = await throughTwoRounds({ scored: NET_MEDAL });
    expect(await drawn(t), "FIXTURE: somebody is ranked off a card with no index").toBe(0);
    expect(await linesOn(t)).toEqual([cardSentence(t)]);
    const read = await page(t);
    expect(times(cardSentence(t), read)).toBe(1);
    expect(read).not.toMatch(/who made the cut can still be drawn/i);
  });

  it("3a. before Round 2 has a card in it: the draw is made from Round 1, and it says the same", async () => {
    const { t } = await cutMade({ scored: NET_MEDAL });
    expect([await linesOn(t), await drawn(t)], "FIXTURE: with its index the round draws eight").toEqual([[], 8]);
    await takeTheIndexOff(t);
    expect(await linesOn(t)).toEqual([cardSentence(t)]);
  });

  it("3b. three flights: one sentence, and no line for each flight", async () => {
    const { t } = await throughTwoRounds({ scored: NET_MEDAL, flights: 3 });
    expect(await linesOn(t)).toEqual([cardSentence(t)]);
    expect(times(ENDING, await page(t))).toBe(1);
    // CONTROL: with its index back, the ninth was the third of Flight C, and that flight says its own line.
    await putTheIndexBack(t);
    expect(await linesOn(t)).toEqual([expect.stringMatching(/only 2 players who made the cut can still be drawn, so 2 go through from it and not 3\.$/)]);
  });

  it("3c. Stableford: the same, of its points", async () => {
    const { t } = await throughTwoRounds({ scored: STABLEFORD });
    expect(await linesOn(t)).toEqual([cardSentence(t, "points")]);
  });

  it("3d. the index is added: the sentence goes and the eight are drawn", async () => {
    const { t } = await throughTwoRounds({ scored: NET_MEDAL });
    await putTheIndexBack(t);
    expect(await linesOn(t)).toEqual([]);
    expect(await drawn(t)).toBe(8);
    expect(await page(t)).not.toContain(ENDING);
  });

  it("3d. five of the eight returned Round 2: the card is said while it has no index, and the five once it has", async () => {
    const { t } = await throughTwoRounds({ scored: NET_MEDAL, returned: 5 });
    expect(await linesOn(t)).toEqual([cardSentence(t)]);
    await putTheIndexBack(t);
    expect(await linesOn(t)).toEqual([onlyFive(8)]);
    expect(await drawn(t)).toBe(5);
  });

  it("3g. the press that changes the number is answered with the same sentence", async () => {
    const { t } = await throughTwoRounds({ scored: NET_MEDAL });
    expect(await asksFor(6)).toEqual({ ok: true, said: cardSentence(t) });
  });

  /** GREEN before and after: neither line was ever a player's to read. */
  it("3h. a player or a watcher reads neither sentence", async () => {
    const { t } = await throughTwoRounds({ scored: NET_MEDAL });
    expect(await linesOn(t), "FIXTURE: staff read it on this same draw").toEqual([cardSentence(t)]);
    expect(await linesOn(t, false)).toEqual([]);
    const read = await page(t, false);
    expect(read).not.toContain(ENDING);
    expect(read).not.toMatch(/who made the cut can still be drawn/i);
  });

  it("3i. completed before the rule's day: as it was published, with eight drawn and no sentence", async () => {
    const { t } = await throughTwoRounds({ scored: NET_MEDAL });
    expect(await linesOn(t), "FIXTURE: live, it is said").toEqual([cardSentence(t)]);
    await club.completedOn(t.eventId, new Date("2026-11-01T18:00:00Z"));
    expect(await linesOn(t)).toEqual([]);
    expect(await drawn(t)).toBe(8);
  });
});

/**
 * THE DRAW ALREADY MADE, AND NO CUT AT ALL (golf rulings, 24 Dec 2026, batch b, rows 5 and 6). She read eight names under "Nobody can be
 * drawn"; and with no cut before the knockout an empty draw said nothing of why.
 */
describe("a draw already made stays, and it is said cut or no cut", () => {
  const STAYS = "The draw already made stays as it is until the stroke index is added.";
  const staysSentence = (t: Day) => `${boardWords("Round 1", t.courseName, "net scores", false)} ${STAYS}`;

  it("the draw was published before the index went: its eight stay, and staff read that it stays, once", async () => {
    const told = await cutMade({ scored: NET_MEDAL });
    await allReturn(told, 1);
    await closes(told.t, 1);
    expect([await drawn(told.t), await linesOn(told.t)], "FIXTURE: eight are drawn, with nothing to say").toEqual([8, []]);
    await takeTheIndexOff(told.t);
    expect([await drawn(told.t), await linesOn(told.t)]).toEqual([8, [staysSentence(told.t)]]);
    const read = await page(told.t);
    expect(times(STAYS, read)).toBe(1);
    expect(read).not.toContain(ENDING);
    expect(await linesOn(told.t, false), "a player reads neither").toEqual([]);
    // The press that changes the number is answered with that sentence alone, after a cut as with none.
    expect(await asksFor(6)).toEqual({ ok: true, said: staysSentence(told.t) });
  });

  it("no cut, and nobody drawn yet: the same sentence as after a cut, and it goes with the index put back", async () => {
    const told = await noCutMade();
    await allReturn(told);
    expect([await drawn(told.t), await linesOn(told.t)], "FIXTURE: with its index the round draws eight").toEqual([8, []]);
    await takeTheIndexOff(told.t);
    expect([await drawn(told.t), await linesOn(told.t)]).toEqual([0, [cardSentence(told.t)]]);
    await putTheIndexBack(told.t);
    expect([await drawn(told.t), await linesOn(told.t)]).toEqual([8, []]);
    // And the press that changes the number is answered with it, as it is after a cut (sheet t, 7, P2).
    await takeTheIndexOff(told.t);
    expect(await asksFor(6)).toEqual({ ok: true, said: cardSentence(told.t) });
  });

  it("no cut, and the draw published: it stays", async () => {
    const told = await noCutMade();
    await allReturn(told);
    await closes(told.t, 0);
    await takeTheIndexOff(told.t);
    expect([await drawn(told.t), await linesOn(told.t)]).toEqual([8, [staysSentence(told.t)]]);
    // The press that changes the number: the card's sentence and no other (ruling of 25 Dec 2026, 5), and the same on the record.
    expect(await asksFor(6)).toEqual({ ok: true, said: staysSentence(told.t) });
    const record = await prisma.auditLog.findMany({ where: { eventId: told.t.eventId, action: "knockout.arrangement" }, select: { detail: true } });
    expect(record).toEqual([{ detail: `The knockout now takes the top 6 overall. It was the top 8. ${staysSentence(told.t)}` }]);
    expect(await drawn(told.t), "the draw that is out was moved by a number nobody can be drawn on").toBe(8);
  });

  it("divided into flights: the division holds its players, so it stays; not divided yet, nobody can be drawn", async () => {
    const told = await noCutMade(NET_MEDAL, { bracketMode: "flights" });
    await allReturn(told);
    await takeTheIndexOff(told.t);
    expect(await linesOn(told.t)).toEqual([cardSentence(told.t)]);
    await divided(told, "handicap");
    expect(await linesOn(told.t)).toEqual([staysSentence(told.t)]);
  });

  it("CONTROL no cut, on that same card: a gross medal needs no index, and two drawn where eight were asked for is nobody's news", async () => {
    const told = await noCutMade(GROSS_MEDAL);
    await returnsCard(told.t, 0, told.who[0], over(0));
    await returnsCard(told.t, 0, told.who[1], over(1));
    await takeTheIndexOff(told.t);
    expect([await drawn(told.t), await linesOn(told.t)]).toEqual([2, []]);
    // Nor at the press: the line of the number is for a cut alone.
    expect(await asksFor(6)).toEqual({ ok: true });
  });
});

/** Golf rulings, 24 Dec 2026, batch b, row 2, and sheet t, 2a: the sentence under the heading, off the tournament as it is stored. */
describe("what a field in flights is drawn on", () => {
  /** Entered from the highest handicap to the lowest but one, so the order of entry is not the order of the draw. */
  const ENTERED: [string, number][] = [["Dee", 21.5], ["Bea", 9.8], ["Cat", 14], ["Ann", 6.2]];
  const BEFORE_IT: { called: string; rounds: RoundData[] }[] = [
    { called: "a round scored by hand", rounds: [{ type: "Stroke Play Round", format: BY_HAND, scoringBasis: "gross", playedOn: "2026-05-03" }, BRACKET] },
    { called: "nothing", rounds: [BRACKET] },
  ];

  it.each(BEFORE_IT)("$called before the knockout: Ann plays Bea and Cat plays Dee, and it says by handicap, lowest first", async ({ rounds }) => {
    const { day: t, session: secretary } = await club.day("whole", rounds, {
      event: { shape: "series", bracketMode: "flights", qualifyMode: "overall", qualifyOverall: 4 },
    });
    session = { ...secretary, userId: "zz", accountId: "" };
    const called = new Map<string, string>();
    for (const [name, handicap] of ENTERED) called.set(await club.golfer(t.eventId, name, handicap), name);
    if (rounds.length > 1) await closes(t, 0);
    const divides = planFlights(flightEntrants(await stateOf(t)), "handicap", [2, 2]);
    if (!divides.ok) throw new Error(`SET-UP: the field is not divided: ${divides.error}`);
    expect(divides.plan.brackets.map((b) => b.playerIds.map((id) => called.get(id))), "FIXTURE: the flights are by handicap").toEqual([["Ann", "Bea"], ["Cat", "Dee"]]);
    await prisma.event.update({ where: { id: t.eventId }, data: { bracketDraw: serializeFlightPlan(divides.plan) } });
    expect((await viewOf(t)).madeOn).toBe("Each flight is its own knockout, by handicap, lowest first.");
    expect(await page(t)).toContain("Each flight is its own knockout, by handicap, lowest first.");
  });

  it("by handicap for now, until somebody has a card in the round before; at random, by lot before and after", async () => {
    const told = await noCutMade(NET_MEDAL, { bracketMode: "flights" });
    const saidOf = async (criterion: string) => {
      await divided(told, criterion);
      return (await viewOf(told.t)).madeOn;
    };
    expect([await saidOf("handicap"), await saidOf("random")]).toEqual([
      "Each flight is its own knockout, by handicap for now, lowest first.",
      "Each flight is its own knockout, drawn by lot.",
    ]);
    await allReturn(told);
    expect([await saidOf("handicap"), await saidOf("random")]).toEqual([
      "Each flight is its own knockout, seeded in order.",
      "Each flight is its own knockout, drawn by lot.",
    ]);
    expect(await page(told.t)).toContain("Each flight is its own knockout, drawn by lot.");
  });
});

/** GREEN before and after: the card is said only where the card is why. */
describe("CONTROLS: the ordinary lines stay where the card is not why", () => {
  it("3e. a gross medal on that same card needs no index: eight are drawn, and nothing is said", async () => {
    const { t } = await throughTwoRounds({ scored: GROSS_MEDAL });
    expect([await linesOn(t), await drawn(t)]).toEqual([[], 8]);
  });

  it("3e. the same with five returned: the five, on the Bracket and at the press", async () => {
    const { t } = await throughTwoRounds({ scored: GROSS_MEDAL, returned: 5 });
    expect(await linesOn(t)).toEqual([onlyFive(8)]);
    const answer = await asksFor(6);
    expect(answer).toMatchObject({ ok: true, said: expect.stringContaining(onlyFive(6)) });
    expect(answer.said).not.toContain(ENDING);
  });

  it("3f. a whole card, and nobody who made the cut finished Round 2: that nobody can be drawn, as before", async () => {
    // One of them went out and played five holes: a round closed with no hole played in it was rained off, and Round 1 would draw them.
    const { t, who } = await cutMade({ scored: NET_MEDAL });
    await returnsCard(t, 1, who[0], PARS.map((par, hole) => (hole < 5 ? par : null)));
    await club.close(t.rounds[1]);
    expect(await linesOn(t)).toEqual([NOBODY]);
  });

  /**
   * MATCHES RANK ON THE MATCHES WON, whatever the card lacks. A net round robin kept by cards has strokes in it, so the board's own sentence
   * for the round is there to be read; the draw does not wait on it, and four players who are drawn are not told that nobody can be.
   */
  it("a net round robin after the cut, on that card: its winners are drawn, and the line is the number's", async () => {
    const medal = (day: number): RoundData => ({ ...GROSS_MEDAL, playedOn: `2026-05-0${day}` });
    const { day: t, session: secretary } = await club.day(
      "whole",
      [
        medal(3),
        { ...medal(4), cutEnabled: true, cutMode: "count", cutCount: 4, cutScope: "overall" },
        { type: "Round Robin", format: "Match Play", scoringBasis: "net", handicapAllowance: 100, matchKeptBy: "cards", playedOn: "2026-05-05" },
        BRACKET,
      ],
      { event: { shape: "series", bracketMode: "single", qualifyMode: "overall", qualifyOverall: 6 } },
    );
    session = { ...secretary, userId: "zz", accountId: "" };
    const { id: groupId } = await prisma.group.create({ data: { eventId: t.eventId, name: "A", position: 0 } });
    const who: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const id = await club.golfer(t.eventId, `M${i + 1}`, 0);
      await prisma.player.update({ where: { id }, data: { groupId } });
      await club.card(t.eventId, t.rounds[0], id, over(i));
      who.push(id);
    }
    const closed = await setRoundClosed(t.rounds[0], true, true);
    expect(closed.ok, `SET-UP: Round 1 closes and makes its cut: ${closed.error ?? ""}`).toBe(true);
    const four = who.slice(0, 4);
    for (const [i, id] of four.entries()) await returnsCard(t, 1, id, over(i));
    await club.close(t.rounds[1]);
    await takeTheIndexOff(t);
    // Everybody meets, and the earlier of the two wins the first ten holes: 10 and 8.
    const won = J(PARS.map((_, hole) => (hole < 10 ? "A" : null)));
    for (const [i, a] of four.entries()) {
      for (const [j, b] of four.entries()) {
        if (i >= j) continue;
        const { id: matchId } = await prisma.match.create({
          data: { eventId: t.eventId, stageId: t.rounds[2], groupId, round: 1, playerAId: a, playerBId: b, holes: won, scoreStatus: "approved" },
        });
        for (const slot of ["A", "B"]) {
          const strokes = J(PARS.map((par, hole) => (hole < 10 ? par + (slot === "B" ? 1 : 0) : null)));
          await prisma.matchScorecard.create({ data: { eventId: t.eventId, matchId, slot, strokes } });
        }
      }
    }
    expect((await stateOf(t)).boardWaits, "FIXTURE: the round of matches does not hold the board's sentence, so nothing is proved").toContain("has no stroke index on its card");
    expect(await drawn(t)).toBe(4);
    expect(await linesOn(t)).toEqual(["Only 4 players who made the cut can still be drawn, so the draw has 4 and not 6."]);
  });
});
