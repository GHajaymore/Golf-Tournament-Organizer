import { describe, expect, it } from "vitest";
import { leagueWeekMeetings } from "@/lib/domain/league-draw";
import { aLeague, all, anOlderCard, cardsHeld, clears, drawnWeek, draws, empty, type League, matchOf, type Pair, PICKED_UP_ON_1, prisma, saves, savesBoth, table, WEEK } from "./league-card-fixture";

/**
 * A LEAGUE WEEK IS NOT DRAWN OVER SCORES ALREADY IN IT (Golf, 30 Dec 2026). A pick-up alone is a score; an emptied card is not. The draw is
 * refused with every card in its way read out, and it clears or moves none of them. A pick-up on a match that still stands is play begun:
 * that meeting stays, as with a stroke, and the others are drawn (rows 7a, 7b). With no other left to draw, the press is for that meeting
 * and is refused (rows 7, 9c). On real rows, through the real actions. The other rows: `a-league-card-waits-for-its-draw.audit.test.ts`,
 * where the arithmetic is written out (4s beat 5s on nine holes 5 and 4, a point).
 *
 * Why: the draw makes a new match, and a card already in the week stays behind under no match, or under the one the draw
 * took away. The table would then have two cards of one side to choose from. An emptied card holds nothing and stops no draw.
 *
 * The sentence is signed by the UX Writer (30 Dec 2026): every card in the way is read out, for Clear keeps no copy. It is typed here and
 * not in `league-card-words.ts`: no other file reads it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-league-draw-over-an-older-card.audit.test.ts
 */
const twoPairs = (l: League): [Pair, Pair] => [l.pair("zz-Ardlui 1"), l.pair("zz-Balfron 1")];
const matches = async (l: League) => (await prisma.match.findMany({ where: { stageId: l.weekId }, select: { id: true }, orderBy: { id: "asc" } })).map((m) => m.id);
/** A league of this many clubs, a pair each, and its week's meetings in order: the match, and the pair on side A. */
const ofClubs = (n: number) => aLeague({ pairs: Object.fromEntries(["zz-Ardlui", "zz-Balfron", "zz-Crieff", "zz-Doune", "zz-Errol", "zz-Fintry"].slice(0, n).map((c) => [c, 1])) });
async function meetings(l: League): Promise<{ on: string; pair: Pair }[]> {
  const rows = await prisma.match.findMany({ where: { stageId: l.weekId }, select: { id: true, teamAId: true }, orderBy: { round: "asc" } });
  return rows.map((m) => ({ on: m.id, pair: Object.keys(l.clubs).map((c) => l.pair(`${c} 1`)).find((p) => p.id === m.teamAId)! }));
}
/** `list`: every card in the way, "zz-Ann, 4 5 – 4; zz-Bo, 5 picked up 4", pair by pair and partners in their order. */
const NOTHING_DRAWN = (list: string) =>
  `Nothing was drawn, because of scores already in ${WEEK}: ${list}. Write them down. Then an organizer opens Clear scores on Score entry, ticks each player named here, and clears them. After that, draw again, then enter the right scores.`;
const refusedOver = (list: string) => ({ ok: false, error: NOTHING_DRAWN(list) });

describe("a draw over a card that is already in the week", () => {
  it("RED 7 a hole picked up on the match, the week's only one, no score anywhere, and the week drawn again: refused, and the match and the pick-up stand", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const on = await drawnWeek(l, a);
    expect(await saves(a, 0, empty(), { on, picks: PICKED_UP_ON_1 })).toMatchObject({ ok: true });
    const answer = await draws(l, true);
    expect(await matches(l)).toEqual([on]);
    expect(await cardsHeld(l)).toEqual(["zz-Ardlui 1 player 1, its match: P – – – – – – – –"]);
    expect(answer).toEqual(refusedOver("zz-Ardlui 1 player 1, picked up"));
  });

  const PICK_UP = { card: empty(), picks: PICKED_UP_ON_1, held: "P – – – – – – – –" };
  it.each([
    ["7a four clubs, a pick-up alone in one meeting", 4, [PICK_UP]],
    ["7b six clubs, strokes in one meeting and a pick-up alone in another", 6, [{ card: all(4), picks: undefined, held: "4 4 4 4 4 4 4 4 4" }, PICK_UP]],
  ] as const)("RED %s, and the week drawn again: those matches stay with their cards, and the one with nothing is drawn", async (_, clubs, begun) => {
    const l = await ofClubs(clubs);
    expect(await draws(l)).toMatchObject({ ok: true, matches: clubs / 2 });
    const before = await meetings(l);
    for (const [i, { card, picks }] of begun.entries()) expect(await saves(before[i].pair, 0, card, { on: before[i].on, picks })).toMatchObject({ ok: true });
    const answer = await draws(l, true);
    const now = await meetings(l);
    expect(now.map((m, i) => m.on === before[i]?.on), "true: the match that was there; false: a new one").toEqual([...begun.map(() => true), false]);
    expect(now.map((m) => m.pair.name)).toEqual(before.map((m) => m.pair.name));
    expect(await cardsHeld(l)).toEqual(begun.map(({ held }, i) => `${before[i].pair.name} player 1, its match: ${held}`).sort());
    expect(answer).toMatchObject({ ok: true, matches: 1, kept: begun.length });
  });

  it.each([{ under: "no match", on: "" }, { under: "a match that is gone", on: "zz-gone" }])("CONTROL 7c four clubs, drawn, and an older card under $under holds a pick-up alone: drawn again, the week is refused", async ({ under, on }) => {
    const l = await ofClubs(4);
    await drawnWeek(l, l.pair("zz-Ardlui 1"));
    await anOlderCard(l, l.pair("zz-Ardlui 1"), 0, empty(), { on, picks: PICKED_UP_ON_1 });
    const before = await matches(l);
    const answer = await draws(l, true);
    expect(await matches(l)).toEqual(before);
    expect(await cardsHeld(l)).toEqual([`zz-Ardlui 1 player 1, ${under}: P – – – – – – – –`]);
    expect(answer).toEqual(refusedOver("zz-Ardlui 1 player 1, picked up"));
  });

  it.each([
    { what: "scores", card: all(4), picks: undefined, held: "4 4 4 4 4 4 4 4 4", readOut: "4 4 4 4 4 4 4 4 4" },
    { what: "a pick-up alone", card: empty(), picks: PICKED_UP_ON_1, held: "P – – – – – – – –", readOut: "picked up" },
  ])("RED 9 a week not drawn that holds an older card with $what: the draw is refused, nothing is drawn, and the card is kept", async ({ card, picks, held, readOut }) => {
    const l = await aLeague();
    const [, b] = twoPairs(l);
    await anOlderCard(l, b, 0, card, { picks });
    const answer = await draws(l);
    expect(await matches(l)).toEqual([]);
    expect(await cardsHeld(l)).toEqual([`zz-Balfron 1 player 1, no match: ${held}`]);
    expect(answer).toEqual(refusedOver(`zz-Balfron 1 player 1, ${readOut}`));
  });

  // One press shows all there is to write down and to tick. Which pair is read out first is the draw's to say; a pair's own two stay together.
  it("RED 9b two pairs' four older cards: one refusal lists all four; written down, ticked and cleared, the week is drawn", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    // The second partner's first, so the order is the pair's and not the order they were stored in.
    for (const j of [1, 0] as const) {
      await anOlderCard(l, b, j, all(5));
      await anOlderCard(l, a, j, all(4));
    }
    const older = await cardsHeld(l);
    const answer = await draws(l);
    expect(await matches(l)).toEqual([]);
    expect(await cardsHeld(l)).toEqual(older);
    expect(await clears(l, a, b)).toMatchObject({ ok: true });
    expect(await cardsHeld(l)).toEqual([]);
    expect(await draws(l)).toMatchObject({ ok: true, matches: 1 });
    const ardlui = "zz-Ardlui 1 player 1, 4 4 4 4 4 4 4 4 4; zz-Ardlui 1 player 2, 4 4 4 4 4 4 4 4 4";
    const balfron = "zz-Balfron 1 player 1, 5 5 5 5 5 5 5 5 5; zz-Balfron 1 player 2, 5 5 5 5 5 5 5 5 5";
    expect([refusedOver(`${ardlui}; ${balfron}`), refusedOver(`${balfron}; ${ardlui}`)]).toContainEqual(answer);
  });

  /**
   * Four clubs, two meetings. zz-Ardlui's has a score, so a redraw leaves it as it is; in the other a pair has only picked up on a hole, and
   * no third is left to draw, so the press is for it. The desk is asked to write down and tick the second alone: named beside it, the first meeting's scores would be cleared for nothing.
   */
  it("RED 9c the week drawn again with another meeting scored: that meeting's scores are not listed, and they stay", async () => {
    const l = await aLeague({ pairs: { "zz-Ardlui": 1, "zz-Balfron": 1, "zz-Crieff": 1, "zz-Doune": 1 } });
    const a = l.pair("zz-Ardlui 1");
    const on = await drawnWeek(l, a);
    const scored = "zz-Ardlui 1 player 1, its match: 4 4 4 4 4 4 4 4 4";
    expect(await saves(a, 0, all(4), { on })).toMatchObject({ ok: true });
    const { teamAId: other, id: theirs } = await prisma.match.findFirstOrThrow({ where: { stageId: l.weekId, id: { not: on } }, select: { id: true, teamAId: true } });
    const c = ["zz-Balfron 1", "zz-Crieff 1", "zz-Doune 1"].map(l.pair).find((p) => p.id === other)!;
    expect(await saves(c, 0, empty(), { on: theirs, picks: PICKED_UP_ON_1 })).toMatchObject({ ok: true });
    const before = await matches(l);
    const answer = await draws(l, true);
    expect(await matches(l)).toEqual(before);
    expect(await cardsHeld(l)).toEqual([scored, `${c.name} player 1, its match: P – – – – – – – –`]);
    expect(await clears(l, c)).toMatchObject({ ok: true });
    expect(await draws(l, true)).toMatchObject({ ok: true, matches: 1, kept: 1 });
    expect(await matchOf(l, a), "the meeting with a score was drawn again").toBe(on);
    expect(await cardsHeld(l)).toEqual([scored]);
    expect(answer).toEqual(refusedOver(`${c.name} player 1, picked up`));
  });

  // Two pairs named, one asked for: the second is drawn against nobody. Left there, its card is a score, and the meeting would count as begun.
  it("RED a pair left over, of a club that is drawn, has an older card: the draw is refused", async () => {
    const l = await aLeague({ pairs: { "zz-Ardlui": 2, "zz-Balfron": 1 }, perClub: 1 });
    await anOlderCard(l, l.pair("zz-Ardlui 2"), 0, all(4));
    const answer = await draws(l);
    expect(await matches(l)).toEqual([]);
    expect(answer).toEqual(refusedOver("zz-Ardlui 2 player 1, 4 4 4 4 4 4 4 4 4"));
  });

  // The way out the sentence names. By hand: Ardlui 5s, Balfron 4s on the match: Balfron 1, Ardlui 0.
  it("CONTROL 9 the older card cleared on Score entry: the week is drawn, and the table is right", async () => {
    const l = await aLeague();
    const [a, b] = twoPairs(l);
    await anOlderCard(l, b, 0, all(5));
    expect(await clears(l, b)).toMatchObject({ ok: true });
    const on = await drawnWeek(l, a);
    await savesBoth(l, a, all(5), { on });
    await savesBoth(l, b, all(4), { on });
    expect(await table(l)).toEqual({ "zz-Ardlui": 0, "zz-Balfron": 1 });
  });

  it("CONTROL 7 the pick-up taken off on the card: the week is drawn again", async () => {
    const l = await aLeague();
    const [a] = twoPairs(l);
    const on = await drawnWeek(l, a);
    await saves(a, 0, empty(), { on, picks: PICKED_UP_ON_1 });
    await saves(a, 0, empty(), { on, picks: new Array<boolean>(9).fill(false) });
    expect(await draws(l, true)).toMatchObject({ ok: true });
    expect(await matchOf(l, a)).not.toBe(on);
  });

  it("CONTROL an emptied card in a week not drawn holds nothing: the week is drawn", async () => {
    const l = await aLeague();
    await anOlderCard(l, twoPairs(l)[0], 0, empty());
    expect(await draws(l)).toMatchObject({ ok: true });
  });

  it("CONTROL league scoring off: the week is drawn over an older card, as before", async () => {
    const l = await aLeague({ system: "" });
    await anOlderCard(l, twoPairs(l)[0], 0, all(4));
    expect(await draws(l)).toMatchObject({ ok: true, matches: 1 });
  });

  it("CONTROL three clubs, and the one that rests this week has an older card: the other two are drawn", async () => {
    const l = await aLeague({ pairs: { "zz-Ardlui": 1, "zz-Balfron": 1, "zz-Crieff": 1 } });
    const { bye } = leagueWeekMeetings(Object.values(l.clubs), 2);
    const [rests] = Object.keys(l.clubs).filter((name) => l.clubs[name] === bye);
    expect(rests, "STAGING: one club of the three rests").toBeTruthy();
    const pair = l.pair(`${rests} 1`);
    await anOlderCard(l, pair, 0, all(4));
    expect(await draws(l)).toMatchObject({ ok: true, matches: 1 });
    expect(await cardsHeld(l)).toEqual([`${pair.name} player 1, no match: 4 4 4 4 4 4 4 4 4`]);
  });

  // Four clubs, two meetings. The one with a score is left as it is by a redraw, so its cards are no reason to refuse the other.
  it("CONTROL one meeting is under way and the other has no score: drawn again, that one alone is", async () => {
    const l = await aLeague({ pairs: { "zz-Ardlui": 1, "zz-Balfron": 1, "zz-Crieff": 1, "zz-Doune": 1 } });
    const a = l.pair("zz-Ardlui 1");
    const on = await drawnWeek(l, a);
    await saves(a, 0, all(4), { on });
    const before = await matches(l);
    expect(await draws(l, true)).toMatchObject({ ok: true, matches: 1, kept: 1 });
    const now = await matches(l);
    expect(now).toHaveLength(2);
    expect(now.filter((id) => before.includes(id)), "the meeting under way was drawn again, or the other was not").toEqual([on]);
    expect(await cardsHeld(l)).toEqual(["zz-Ardlui 1 player 1, its match: 4 4 4 4 4 4 4 4 4"]);
  });
});
