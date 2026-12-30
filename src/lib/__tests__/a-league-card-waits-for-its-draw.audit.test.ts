import { describe, expect, it, vi } from "vitest";
import {
  aLeague, all, anOlderCard, cardsHeld, clears, drawnWeek, draws, empty, holesFor, type League, matchOf, type Pair, PICKED_UP_ON_1, prisma, saves, savesBoth, savesByRoundCode,
  savesTogether, table, theDesk, thePlayer, WEEK,
} from "./league-card-fixture";
import { DRAWN_SINCE, NO_MATCH_IN_IT, NOT_DRAWN_SAVE, OTHER_SCORES_SAVE } from "./league-card-words";

/**
 * A LEAGUE PAIR'S CARD BELONGS TO ITS MATCH, AND THERE IS ONE OF IT (29 Dec 2026), on real rows, through the real actions. Written before
 * the cure, from the design page's "Rows first". A side's card is a card of the match it is played in (Rule 3.2: a match is played against
 * a known opponent), so none is taken before the week is drawn, and none on a match while an older card of either pair in it stands.
 *
 * THE ARITHMETIC, by hand and used by every row. Nine holes, gross, handicaps 0, a point a match, a four-ball counts the better ball, and
 * both partners hold the same card, so the pair's score is that card.
 *
 *   zz-Ardlui 4 4 4 4 4 4 4 4 4   zz-Balfron 5 5 5 5 5 5 5 5 5   4 beats 5: Ardlui wins holes 1 to 5 and is 5 up with 4 to play,
 *                                                                over (Rule 3.2a(3)). Ardlui 1, Balfron 0.
 *   zz-Ardlui 5s, zz-Balfron 4s                                  the same the other way round: Ardlui 0, Balfron 1.
 *
 * Each row says RED (wrong when written, run) or CONTROL (right then, and still to be right).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-league-card-waits-for-its-draw.audit.test.ts
 */
const ARDLUI_WINS = { "zz-Ardlui": 1, "zz-Balfron": 0 };
const BALFRON_WINS = { "zz-Ardlui": 0, "zz-Balfron": 1 };
const NOBODY_YET = { "zz-Ardlui": 0, "zz-Balfron": 0 };
const SAVED = { ok: true, says: "" };
const refused = (says: string) => ({ ok: false, says });

const twoPairs = (l: League): [Pair, Pair] => [l.pair("zz-Ardlui 1"), l.pair("zz-Balfron 1")];
/** Both pairs' cards on their match, each save taken. */
async function typed(l: League, on: string, ardlui: number, balfron: number) {
  const [a, b] = twoPairs(l);
  expect([...(await savesBoth(l, a, all(ardlui, l.holes), { on })), ...(await savesBoth(l, b, all(balfron, l.holes), { on }))].filter((s) => !s.ok), "a card typed on its match was refused").toEqual([]);
}
/** As a page of today sends it (what it read of the card), and as one that says nothing of what it read. */
const PAGES = [
  { page: "a page that says what it read", read: empty() },
  { page: "a page that says nothing of it", read: undefined },
];

describe("a week not drawn takes no card", () => {
  it.each(PAGES)("RED 1 the desk, from $page: refused in the signed words, and nothing is stored", async ({ read }) => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const answers = [...(await savesBoth(l, a, all(4), { on: "", read })), ...(await savesBoth(l, b, all(5), { on: "", read }))];
    expect(answers).toEqual(new Array(4).fill(refused(NOT_DRAWN_SAVE.staff(WEEK))));
    expect(await cardsHeld(l)).toEqual([]);
  });

  it.each(PAGES)("RED 2 a player, his own card, from $page: refused, and told to keep it on paper", async ({ read }) => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    thePlayer(l, a.players[0]);
    expect(await saves(a, 0, all(4), { on: "", read })).toEqual(refused(NOT_DRAWN_SAVE.player(WEEK)));
    expect(await cardsHeld(l)).toEqual([]);
  });

  it("RED 3 several cards in one press: each is refused, and nothing is stored", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const answers = await savesTogether([a, b].flatMap((p) => ([0, 1] as const).map((j) => ({ p, j, card: all(p === a ? 4 : 5), on: "" }))));
    expect(answers).toEqual(new Array(4).fill(refused(NOT_DRAWN_SAVE.staff(WEEK))));
    expect(await cardsHeld(l)).toEqual([]);
  });

  it("RED a pick-up alone is a score too: refused", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    expect(await saves(a, 0, empty(), { on: "", picks: PICKED_UP_ON_1 })).toEqual(refused(NOT_DRAWN_SAVE.staff(WEEK)));
    expect(await cardsHeld(l)).toEqual([]);
  });

  it("RED a side that plays one ball: its one card is refused the same way", async () => {
    const l = await aLeague({ format: "Foursomes" });
    const [a] = twoPairs(l);
    expect(await savesBoth(l, a, all(4), { on: "" })).toEqual([refused(NOT_DRAWN_SAVE.staff(WEEK))]);
    expect(await cardsHeld(l)).toEqual([]);
  });

  // Page 71's fault. By hand: only the cards on the match count, Ardlui 5s and Balfron 4s: Balfron 1, Ardlui 0.
  it("RED 5 typed before the draw, drawn, and typed the other way round on the match: the table pays who won the match", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    await savesBoth(l, a, all(4), { on: "" });
    await savesBoth(l, b, all(5), { on: "" });
    const match = await drawnWeek(l, a);
    await typed(l, match, 5, 4);
    expect((await holesFor(l, b)).slice(0, 5), "CONTROL: the match itself says Balfron").toBe("+++++");
    expect(await table(l)).toEqual(BALFRON_WINS);
    expect(await cardsHeld(l), "one card a ball").toHaveLength(4);
  });
});

describe("a week that is drawn: a save that names no match", () => {
  it.each(["the desk", "a player"])("RED 4 %s, from a page opened before the draw: refused, and the match and the table stand", async (who) => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    await typed(l, await drawnWeek(l, a), 5, 4);
    const before = await cardsHeld(l);
    if (who === "a player") thePlayer(l, a.players[0]);
    expect(await saves(a, 0, all(3), { on: "", read: empty() })).toEqual(refused(DRAWN_SINCE(WEEK)));
    expect(await cardsHeld(l)).toEqual(before);
    expect(await table(l)).toEqual(BALFRON_WINS);
  });

  // Which pair is the match's side B is the draw's to say, so it is asked of the match. The table is as in the row above: Balfron 1, Ardlui 0.
  it.each(["the desk", "a player"])("RED 4 %s, for the pair drawn as side B, from a page opened before the draw: told the same, and the match and the table stand", async (who) => {
    const l = await aLeague();
    const pairs = twoPairs(l);
    const match = await drawnWeek(l, pairs[0]);
    await typed(l, match, 5, 4);
    const before = await cardsHeld(l);
    const { teamBId } = await prisma.match.findUniqueOrThrow({ where: { id: match }, select: { teamBId: true } });
    const sideB = pairs.find((p) => p.id === teamBId)!;
    if (who === "a player") thePlayer(l, sideB.players[0]);
    expect(await saves(sideB, 0, all(3), { on: "", read: empty() })).toEqual(refused(DRAWN_SINCE(WEEK)));
    expect(await cardsHeld(l)).toEqual(before);
    expect(await table(l)).toEqual(BALFRON_WINS);
  });

  // One pair a club is asked for; Ardlui named a second one after. Balfron is not short, so the second pair is in no match and wins none.
  it("RED a pair in no match: refused, and nobody is said to win", async () => {
    const l = await aLeague({ pairs: { "zz-Ardlui": 2, "zz-Balfron": 1 }, perClub: 1 });
    const extra = l.pair("zz-Ardlui 2");
    await drawnWeek(l, l.pair("zz-Ardlui 1"));
    expect(await saves(extra, 0, all(4), { on: "" })).toEqual(refused(NO_MATCH_IN_IT.staff("zz-Ardlui 2", WEEK)));
    thePlayer(l, extra.players[0]);
    expect(await saves(extra, 0, all(4), { on: "" })).toEqual(refused(NO_MATCH_IN_IT.player("zz-Ardlui 2", WEEK)));
    expect(await cardsHeld(l)).toEqual([]);
  });

  /**
   * Two pairs a club, and Balfron named one. By hand: Ardlui 1 beats Balfron 1 with 4s against 5s, a point; Ardlui 2 has nobody to play and
   * wins its match once the meeting has a score, a point. Ardlui 2, Balfron 0. Before any score, nothing has been won: 0 and 0.
   */
  it("RED a pair with nobody to play: refused, and it wins without a card", async () => {
    const l = await aLeague({ pairs: { "zz-Ardlui": 2, "zz-Balfron": 1 }, perClub: 2 });
    const alone = l.pair("zz-Ardlui 2");
    const match = await drawnWeek(l, l.pair("zz-Ardlui 1"));
    expect(await saves(alone, 0, all(4), { on: "" })).toEqual(refused(NO_MATCH_IN_IT.staff("zz-Ardlui 2", WEEK)));
    expect(await table(l), "nothing has been played").toEqual(NOBODY_YET);
    await typed(l, match, 4, 5);
    expect(await saves(alone, 0, all(4), { on: "" })).toEqual(refused(NO_MATCH_IN_IT.staff("zz-Ardlui 2", WEEK)));
    expect(await table(l)).toEqual({ "zz-Ardlui": 2, "zz-Balfron": 0 });
    expect(await cardsHeld(l), "only the match's four cards").toHaveLength(4);
  });
});

describe("a week drawn again, and a pair withdrawn", () => {
  // By hand: the first match's cards were emptied, so the week has no score and may be drawn again. Then 4s against 5s: Ardlui 1, Balfron 0.
  it("RED 6 typed, emptied, drawn again, typed on the new match: the table pays who won it, and the emptied cards are gone", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const first = await drawnWeek(l, a);
    await savesBoth(l, a, all(4), { on: first });
    await savesBoth(l, a, empty(), { on: first });
    expect(await draws(l, true), "CONTROL: a week with no score is drawn again").toMatchObject({ ok: true });
    const second = await matchOf(l, a);
    expect(second, "CONTROL: it is a new match").not.toBe(first);
    await typed(l, second, 4, 5);
    expect((await holesFor(l, a)).slice(0, 5), "CONTROL: the match itself says Ardlui").toBe("+++++");
    expect(await table(l)).toEqual(ARDLUI_WINS);
    expect((await cardsHeld(l)).filter((c) => !c.includes("its match"))).toEqual([]);
  });

  /**
   * The other pair's first stroke lands after the withdrawal has looked at the cards and before it holds the tournament. Asked again there,
   * the withdrawal is undone, and the pair, the match and the card stand.
   */
  it("CONTROL a stroke of the other pair lands while this one is being withdrawn: refused, and all stands", async () => {
    const { withdrawPair } = await import("@/app/actions/league");
    const { prisma: appPrisma } = await import("@/lib/db");
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    const real = appPrisma.$transaction.bind(appPrisma) as unknown as (...args: unknown[]) => unknown;
    let landed: Awaited<ReturnType<typeof saves>> | null = null;
    let fired = false;
    // The withdrawal has read the cards and opens its transaction: in that gap the other pair's save runs to its end.
    const gap = vi.spyOn(appPrisma, "$transaction").mockImplementation((async (...args: unknown[]) => {
      if (!fired) {
        fired = true;
        landed = await saves(b, 0, [4, ...empty(8)], { on: match });
      }
      return real(...args);
    }) as never);
    try {
      expect(await withdrawPair(a.id)).toMatchObject({ ok: false, error: "zz-Ardlui 1 has just been given a score. Clear it before taking the pair down." });
    } finally {
      gap.mockRestore();
    }
    expect(landed, "STAGING: the other pair's save landed in the gap").toEqual(SAVED);
    expect(await prisma.team.count({ where: { id: a.id } }), "the pair was taken down").toBe(1);
    expect(await matchOf(l, a), "its match was taken down").toBe(match);
    expect(await cardsHeld(l)).toEqual(["zz-Balfron 1 player 1, its match: 4 – – – – – – – –"]);
  });

  it("CONTROL the other pair's pick-up taken off again: this one may be withdrawn", async () => {
    const { withdrawPair } = await import("@/app/actions/league");
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await saves(b, 0, empty(), { on: match, picks: PICKED_UP_ON_1 });
    await saves(b, 0, empty(), { on: match, picks: new Array<boolean>(9).fill(false) });
    expect(await withdrawPair(a.id)).toMatchObject({ ok: true });
  });
});

/**
 * CARDS A CLUB ALREADY HOLDS: typed before the week was drawn, on the app as it was. They are never moved to the match and never deleted.
 * A save beside one is refused with every such card read out, for Clear keeps no copy (`OTHER_SCORES_SAVE`).
 */
describe("a match, and an older card of the pair that is not on it", () => {
  /** The week drawn, and both pairs' older cards beside it: Ardlui 4s, Balfron 5s. */
  async function withOlderCards() {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    for (const j of [0, 1] as const) {
      await anOlderCard(l, a, j, all(4));
      await anOlderCard(l, b, j, all(5));
    }
    return { l, a, b, match };
  }
  const ARDLUI_4S = "zz-Ardlui 1 player 1, 4 4 4 4 4 4 4 4 4; zz-Ardlui 1 player 2, 4 4 4 4 4 4 4 4 4";
  const BALFRON_5S = "zz-Balfron 1 player 1, 5 5 5 5 5 5 5 5 5; zz-Balfron 1 player 2, 5 5 5 5 5 5 5 5 5";
  /** Both pairs' cards read out. Which pair is the match's side A is the draw's to say, so it is asked of the match. */
  async function sideAFirst(match: string, a: Pair): Promise<string> {
    const { teamAId } = await prisma.match.findUniqueOrThrow({ where: { id: match }, select: { teamAId: true } });
    return (teamAId === a.id ? [ARDLUI_4S, BALFRON_5S] : [BALFRON_5S, ARDLUI_4S]).join("; ");
  }

  // By hand: cleared, then Ardlui 5s and Balfron 4s on the match: Balfron 1, Ardlui 0.
  it("RED 10 the save is refused with every older card read out; cleared and typed on the match, the table is right", async () => {
    const { l, a, b, match } = await withOlderCards();
    const older = await cardsHeld(l);
    const answers = [...(await savesBoth(l, a, all(5), { on: match })), ...(await savesBoth(l, b, all(4), { on: match }))];
    expect(await cardsHeld(l), "an older card was moved, changed or deleted, or a new one stored").toEqual(older);
    expect(answers).toEqual(new Array(4).fill(refused(OTHER_SCORES_SAVE.staff(WEEK, await sideAFirst(match, a)))));

    expect(await clears(l, a, b)).toMatchObject({ ok: true });
    expect(await cardsHeld(l)).toEqual([]);
    await typed(l, match, 5, 4);
    expect(await table(l)).toEqual(BALFRON_WINS);
    expect(await cardsHeld(l)).toHaveLength(4);
  });

  /**
   * As a club may hold it already: the match typed, 4s against 5s, and older cards beside it, both pairs'. The list is the older cards alone, so
   * the desk is told to write the match's down too, for Clear takes both. By hand, typed again 5s and 4s: Balfron 1, Ardlui 0.
   */
  it("RED 10 the match has cards of its own as well: refused, and told to write those down too; every player named ticked, Clear takes both", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await typed(l, match, 4, 5);
    for (const j of [0, 1] as const) {
      await anOlderCard(l, a, j, all(4));
      await anOlderCard(l, b, j, all(5));
    }
    const held = await cardsHeld(l);
    expect(held, "STAGING: four on the match and four that are not").toHaveLength(8);
    const answer = await saves(a, 0, all(3), { on: match, read: all(4) });
    expect(await cardsHeld(l)).toEqual(held);
    expect(await clears(l, a, b)).toMatchObject({ ok: true });
    expect(await cardsHeld(l), "a card was left by Clear").toEqual([]);
    await typed(l, match, 5, 4);
    expect(await table(l)).toEqual(BALFRON_WINS);
    expect(answer).toEqual(refused(OTHER_SCORES_SAVE.staff(WEEK, await sideAFirst(match, a))));
  });

  it("RED 10 holes not played are shown as a dash, in their place", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await anOlderCard(l, a, 0, [4, 5, null, 4, null, null, null, null, null]);
    expect(await saves(a, 0, all(5), { on: match })).toEqual(refused(OTHER_SCORES_SAVE.staff(WEEK, "zz-Ardlui 1 player 1, 4 5 – 4")));
  });

  it("RED 10 an older card that holds a pick-up alone: refused", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await anOlderCard(l, a, 0, empty(), { picks: PICKED_UP_ON_1 });
    const answer = await saves(a, 0, all(5), { on: match });
    expect(await cardsHeld(l)).toEqual(["zz-Ardlui 1 player 1, no match: P – – – – – – – –"]);
    expect(answer).toEqual(refused(OTHER_SCORES_SAVE.staff(WEEK, "zz-Ardlui 1 player 1, picked up")));
  });

  // The page: none is taken on a match while an older card of either pair in it stands. The pair's, so his partner's older card stops him too.
  it("RED 10 his partner's older card, and none of his own: refused", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await anOlderCard(l, a, 0, all(4));
    const answer = await saves(a, 1, all(5), { on: match });
    expect(await cardsHeld(l)).toEqual(["zz-Ardlui 1 player 1, no match: 4 4 4 4 4 4 4 4 4"]);
    expect(answer).toEqual(refused(OTHER_SCORES_SAVE.staff(WEEK, "zz-Ardlui 1 player 1, 4 4 4 4 4 4 4 4 4")));
  });

  it.each([
    { door: "signed in", press: (match: string, a: Pair) => saves(a, 0, all(5), { on: match }) },
    { door: "by the round code", press: (match: string) => savesByRoundCode(match, all(5)) },
  ])("RED 10 a player's phone, $door: refused, every older card read out, and he is told to show the organizer", async ({ press }) => {
    const { l, a, match } = await withOlderCards();
    const older = await cardsHeld(l);
    thePlayer(l, a.players[0]);
    const answer = await press(match, a);
    expect(await cardsHeld(l)).toEqual(older);
    // He is not told to clear: a player has no Score entry to clear on.
    expect(answer).toEqual(refused(OTHER_SCORES_SAVE.player(WEEK, await sideAFirst(match, a))));
  });

  /**
   * EITHER PAIR'S. Only Ardlui has older cards, 4s, and Balfron saves 5s on the match. By hand: the match holds no card of Ardlui's, so no
   * hole of it is won; a table that set the older 4s against Balfron's 5s would pay Ardlui 1 for a match with no result. Refused, nobody
   * has a point: 0 and 0. Cleared, then Ardlui 4s and Balfron 5s on the match: Ardlui 5 up with 4 to play, 1 and 0.
   */
  it.each([
    { door: "the desk", press: (l: League, b: Pair, on: string) => savesBoth(l, b, all(5), { on }) },
    {
      door: "a player signed in",
      press: async (l: League, b: Pair, on: string) => {
        thePlayer(l, b.players[0]);
        return [await saves(b, 0, all(5), { on })];
      },
    },
    {
      door: "a player by the round code",
      press: async (l: League, b: Pair, on: string) => {
        thePlayer(l, b.players[0]);
        return [await savesByRoundCode(on, all(5))];
      },
    },
  ])("RED 10b only the other pair has older cards, $door: refused, its two cards read out; cleared and typed, the table is right", async ({ door, press }) => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    for (const j of [0, 1] as const) await anOlderCard(l, a, j, all(4));
    const older = await cardsHeld(l);
    const answers = await press(l, b, match);
    expect(await holesFor(l, a)).toBe(".........");
    expect(await table(l)).toEqual(NOBODY_YET);
    expect(await cardsHeld(l), "only the two older cards").toEqual(older);

    expect(await clears(l, a)).toMatchObject({ ok: true });
    await typed(l, match, 4, 5);
    expect(await table(l)).toEqual(ARDLUI_WINS);
    const told = OTHER_SCORES_SAVE[door === "the desk" ? "staff" : "player"](WEEK, ARDLUI_4S);
    expect(answers).toEqual(answers.map(() => refused(told)));
  });

  // By hand: nothing is on the match, so it has no result and nobody a point, whoever of the four presses.
  it("RED 10c one partner has an older card: his partner and both of the other pair are refused", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await anOlderCard(l, a, 0, all(4));
    const answers = [await saves(a, 1, all(4), { on: match }), ...(await savesBoth(l, b, all(5), { on: match }))];
    expect(await table(l)).toEqual(NOBODY_YET);
    expect(await cardsHeld(l)).toEqual(["zz-Ardlui 1 player 1, no match: 4 4 4 4 4 4 4 4 4"]);
    expect(answers).toEqual(new Array(3).fill(refused(OTHER_SCORES_SAVE.staff(WEEK, "zz-Ardlui 1 player 1, 4 4 4 4 4 4 4 4 4"))));
  });

  /** Clear keeps no copy, so every older card is read out: from hole 1 to its last mark, "–" where there is no score. */
  it("RED 10d both partners have older cards, one with a pick-up: each is listed under his name, in order, to its last mark", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const match = await drawnWeek(l, a);
    // The second partner's first, so the order is the pair's and not the order they were stored in.
    await anOlderCard(l, a, 1, [5, null, 4, ...empty(6)], { picks: [false, true, ...new Array<boolean>(7).fill(false)] });
    await anOlderCard(l, a, 0, [4, 5, null, 4, ...empty(5)]);
    expect(await saves(a, 0, all(5), { on: match })).toEqual(
      refused(OTHER_SCORES_SAVE.staff(WEEK, "zz-Ardlui 1 player 1, 4 5 – 4; zz-Ardlui 1 player 2, 5 picked up 4")),
    );
  });

  it("RED 10d a side that plays one ball: its older card is listed under the pair's name", async () => {
    const l = await aLeague({ format: "Foursomes" });
    const [a] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await anOlderCard(l, a, 0, [4, 5, null, 4, ...empty(5)]);
    expect(await savesBoth(l, a, all(5), { on: match })).toEqual([refused(OTHER_SCORES_SAVE.staff(WEEK, "zz-Ardlui 1, 4 5 – 4"))]);
  });

  it.each(["zz-Ardlui 1", "zz-Balfron 1"])("RED 10e both pairs have older cards and %s saves: all four cards are listed, side A's first", async (who) => {
    const { l, match } = await withOlderCards();
    const older = await cardsHeld(l);
    const [answer] = await savesBoth(l, l.pair(who), all(3), { on: match });
    expect(await cardsHeld(l)).toEqual(older);
    expect(answer).toEqual(refused(OTHER_SCORES_SAVE.staff(WEEK, await sideAFirst(match, l.pair("zz-Ardlui 1")))));
  });

  /**
   * An emptied card holds no score, so it stops nothing and goes at the next save on the match, whichever pair makes it. By hand: Ardlui 4s
   * and Balfron 5s on the match: Ardlui wins holes 1 to 5, 5 up with 4 to play. Ardlui 1, Balfron 0; the match's four cards are all there are.
   */
  it("RED 10f the other pair's emptied cards: the save is taken, they are gone, and the table pays who won the match", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    for (const j of [0, 1] as const) {
      await anOlderCard(l, a, j, empty());
      await anOlderCard(l, a, j, all(4), { on: match });
    }
    expect(await savesBoth(l, b, all(5), { on: match })).toEqual([SAVED, SAVED]);
    expect((await holesFor(l, a)).slice(0, 5)).toBe("+++++");
    expect(await table(l)).toEqual(ARDLUI_WINS);
    expect(await cardsHeld(l)).toEqual([
      ...[1, 2].map((n) => `zz-Ardlui 1 player ${n}, its match: 4 4 4 4 4 4 4 4 4`),
      ...[1, 2].map((n) => `zz-Balfron 1 player ${n}, its match: 5 5 5 5 5 5 5 5 5`),
    ]);
  });

  /** No press writes on an older card, so the rule itself is asked, over a database where a score lands on the card just after it was read. */
  it("CONTROL an older card read as emptied, and given a score before it is taken away: it is kept", async () => {
    const { leagueCardRefusal } = await import("@/lib/services/league-side-card");
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await anOlderCard(l, a, 0, empty());
    const cards = {
      findMany: async (asked: object) => {
        const read = await prisma.teamScorecard.findMany(asked);
        await prisma.teamScorecard.updateMany({ where: { stageId: l.weekId }, data: { strokes: JSON.stringify(all(4)) } });
        return read;
      },
      deleteMany: (asked: object) => prisma.teamScorecard.deleteMany(asked),
    };
    const db = new Proxy(prisma, { get: (real, key) => (key === "teamScorecard" ? cards : Reflect.get(real, key)) });
    const input = { eventId: l.eventId, round: { id: l.weekId }, teamId: a.id, byPlayer: false, over: { match: { id: match, teamAId: a.id, teamBId: b.id } } };
    expect(await leagueCardRefusal(db, input as unknown as Parameters<typeof leagueCardRefusal>[1])).toBeNull();
    expect(await cardsHeld(l)).toEqual(["zz-Ardlui 1 player 1, no match: 4 4 4 4 4 4 4 4 4"]);
  });

  // Two matches in the meeting. By hand: match 1, Ardlui 4s beat Balfron 5s, a point; match 2 has no card of Balfron's, so no result: 1 and 0.
  it("CONTROL an older card of a pair in another match stops nothing here, and is left as it was", async () => {
    const l = await aLeague({ pairs: { "zz-Ardlui": 2, "zz-Balfron": 2 }, perClub: 2 });
    const [a] = twoPairs(l);
    const match = await drawnWeek(l, a);
    expect(await matchOf(l, l.pair("zz-Ardlui 2")), "STAGING: two matches").not.toBe(match);
    for (const j of [0, 1] as const) await anOlderCard(l, l.pair("zz-Ardlui 2"), j, all(4));
    await typed(l, match, 4, 5);
    expect(await table(l)).toEqual(ARDLUI_WINS);
    expect((await cardsHeld(l)).filter((c) => !c.includes("its match"))).toEqual([1, 2].map((n) => `zz-Ardlui 2 player ${n}, no match: 4 4 4 4 4 4 4 4 4`));
  });

  /** A card of a match that was drawn again since, its scores still on it. */
  it("RED 12 Clear scores with the pair ticked takes its card of a match that is gone, and nobody else's; the other pair's stops the match until it is cleared too", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    for (const j of [0, 1] as const) await anOlderCard(l, a, j, all(4), { on: "zz-gone" });
    await anOlderCard(l, b, 0, all(5), { on: "zz-gone" });
    expect(await clears(l, a)).toMatchObject({ ok: true });
    expect(await cardsHeld(l)).toEqual(["zz-Balfron 1 player 1, a match that is gone: 5 5 5 5 5 5 5 5 5"]);
    const [stopped] = await savesBoth(l, a, all(5), { on: match });
    expect(await clears(l, b)).toMatchObject({ ok: true });
    expect(await savesBoth(l, a, all(5), { on: match })).toEqual([SAVED, SAVED]);
    expect(await cardsHeld(l)).toEqual([1, 2].map((n) => `zz-Ardlui 1 player ${n}, its match: 5 5 5 5 5 5 5 5 5`));
    expect(stopped).toEqual(refused(OTHER_SCORES_SAVE.staff(WEEK, "zz-Balfron 1 player 1, 5 5 5 5 5 5 5 5 5")));
  });

  it("CONTROL Clear scores with one pair ticked leaves the older card of a pair that is not", async () => {
    const { l, a } = await withOlderCards();
    expect(await clears(l, a)).toMatchObject({ ok: true });
    expect(await cardsHeld(l)).toEqual([1, 2].map((n) => `zz-Balfron 1 player ${n}, no match: 5 5 5 5 5 5 5 5 5`));
  });
});

describe("CONTROLS: what is taken today is still taken", () => {
  it("an ordinary league day: drawn, typed by the desk, then a hole put right by the player", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await typed(l, match, 4, 5);
    expect(await table(l)).toEqual(ARDLUI_WINS);
    // Hole 9 is after the match was over at 5 up with 4 to play: his 6 there moves nothing.
    thePlayer(l, a.players[0]);
    const put = [...all(4).slice(0, 8), 6];
    expect(await saves(a, 0, put, { on: match, read: all(4) })).toEqual(SAVED);
    expect(await savesByRoundCode(match, all(4)), "and by the round code").toEqual(SAVED);
    expect(await table(l)).toEqual(ARDLUI_WINS);
    expect(await cardsHeld(l)).toHaveLength(4);
  });

  /**
   * NASSAU, 18 holes: a point each for the front nine, the back nine and the eighteen. Ardlui 4s throughout. Balfron 5s on 1 to 9, 3s on 10
   * to 17, 5 on 18. By hand: front, Ardlui 9 holes to 0, 1 point. Back, Balfron 8 holes to 1, 1 point. Eighteen: Ardlui 9 + 1 = 10 holes,
   * Balfron 8, Ardlui 2 up, 1 point. Ardlui 2, Balfron 1.
   */
  it("a Nassau week", async () => {
    const l = await aLeague({ system: "nassau", holes: 18 });
    const [a, b] = twoPairs(l);
    const match = await drawnWeek(l, a);
    await savesBoth(l, a, all(4, 18), { on: match });
    expect(await savesBoth(l, b, [...all(5), ...all(3, 8), 5], { on: match })).toEqual([SAVED, SAVED]);
    expect(await table(l)).toEqual({ "zz-Ardlui": 2, "zz-Balfron": 1 });
  });

  it("a week of foursomes, one card a side", async () => {
    const l = await aLeague({ format: "Foursomes" });
    const [a] = twoPairs(l);
    await typed(l, await drawnWeek(l, a), 5, 4);
    expect(await table(l)).toEqual(BALFRON_WINS);
    expect(await cardsHeld(l)).toHaveLength(2);
  });

  it.each([
    { what: "a side of no club, in a league", spec: { ofClubs: false } },
    { what: "league scoring off, the pairs still named by their clubs", spec: { system: "" } },
    { what: "a medal of pairs outside a league", spec: { system: "", ofClubs: false, type: "Stroke Play Round" } },
    { what: "a team cup's session, whose pairs have a club too", spec: { type: "Team Session" } },
  ] as const)("$what: a card with no match is saved", async ({ spec }) => {
    const l = await aLeague(spec);
    const [a] = twoPairs(l);
    expect(await savesBoth(l, a, all(4), { on: "", read: empty() })).toEqual([SAVED, SAVED]);
    expect(await cardsHeld(l)).toEqual([1, 2].map((n) => `zz-Ardlui 1 player ${n}, no match: 4 4 4 4 4 4 4 4 4`));
  });

  /** The two pairs in a match no league drew: a cup's, or one of sides of no club. */
  async function matchedByHand(l: League): Promise<string> {
    const [a, b] = twoPairs(l);
    const group = await prisma.group.create({ data: { eventId: l.eventId, stageId: l.weekId, name: "zz fixtures", position: 9, isCarrier: true } });
    return (await prisma.match.create({ data: { eventId: l.eventId, stageId: l.weekId, groupId: group.id, round: 1, playerAId: "", playerBId: "", teamAId: a.id, teamBId: b.id, holes: JSON.stringify(empty()) } })).id;
  }

  it("a cup pair's card on its match, beside one saved on the round: saved", async () => {
    const l = await aLeague({ type: "Team Session" });
    const [a] = twoPairs(l);
    const match = await matchedByHand(l);
    await anOlderCard(l, a, 0, all(4));
    theDesk(l.eventId);
    expect(await savesBoth(l, a, all(5), { on: match })).toEqual([SAVED, SAVED]);
  });

  // By hand: the match's own cards are Ardlui 5s and Balfron 4s, so Balfron wins the first five holes. The older card is no league pair's: it stays.
  it("sides of no club on a match, beside an older card of one of them: both sides' cards are saved, and the older one is left as it was", async () => {
    const l = await aLeague({ ofClubs: false });
    const [a, b] = twoPairs(l);
    const match = await matchedByHand(l);
    await anOlderCard(l, a, 0, all(4));
    await typed(l, match, 5, 4);
    expect((await holesFor(l, b)).slice(0, 5)).toBe("+++++");
    expect(await cardsHeld(l)).toEqual([
      ...[1, 2].map((n) => `zz-Ardlui 1 player ${n}, its match: 5 5 5 5 5 5 5 5 5`),
      "zz-Ardlui 1 player 1, no match: 4 4 4 4 4 4 4 4 4",
      ...[1, 2].map((n) => `zz-Balfron 1 player ${n}, its match: 4 4 4 4 4 4 4 4 4`),
    ].sort());
  });
});

describe("two presses at once", () => {
  const LATER = [0, 5, 15, 40];
  const after = (ms: number) => new Promise((go) => setTimeout(go, ms));

  it("CONTROL four cards of one match saved together: all are in, and the table is right", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    const on = await drawnWeek(l, a);
    const answers = await Promise.all([a, b].flatMap((p) => ([0, 1] as const).map((j) => saves(p, j, all(p === a ? 5 : 4), { on, read: empty() }))));
    expect(answers).toEqual(new Array(4).fill(SAVED));
    expect(await cardsHeld(l)).toHaveLength(4);
    expect(await table(l)).toEqual(BALFRON_WINS);
  });

  // Whichever is first, the card names no match: before the draw the week is not drawn, after it the page is from before it.
  it.each(LATER)("RED a card that names no match, sent %i ms after the draw is pressed: refused, and none is stored", async (ms) => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const [drew, save] = await Promise.all([draws(l), after(ms).then(() => saves(a, 0, all(4), { on: "", read: empty() }))]);
    expect(drew).toMatchObject({ ok: true });
    expect(save.ok).toBe(false);
    expect([NOT_DRAWN_SAVE.staff(WEEK), DRAWN_SINCE(WEEK)]).toContain(save.says);
    expect(await cardsHeld(l)).toEqual([]);
  });

  // One of the two wins: the card is in and the week stands, or the week is drawn again and the card is refused.
  it.each(LATER)("CONTROL a card on its match, sent %i ms after the week is drawn again: never a score on a match that is gone", async (ms) => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const on = await drawnWeek(l, a);
    const [again, save] = await Promise.all([draws(l, true), after(ms).then(() => saves(a, 0, all(4), { on, read: empty() }))]);
    expect([again.ok, save.ok].filter(Boolean), `drawn again ${again.ok}, saved ${save.ok}`).toHaveLength(1);
    expect(await cardsHeld(l)).toEqual(save.ok ? ["zz-Ardlui 1 player 1, its match: 4 4 4 4 4 4 4 4 4"] : []);
  });
});
