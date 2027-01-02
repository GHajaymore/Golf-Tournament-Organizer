import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { ball, cupOnCards, deskDoors, EVERYBODY, holesAre, type Ball, type Who } from "./cup-on-cards";

/**
 * A PLAYER LEAVES A CUP MATCH KEPT ON CARDS: WHAT THE MATCH IS AFTERWARDS (#1603 step 2; golf's rulings of 2 Jan 2027, Q1 and Q3).
 * Written before the build, from the Rules. The cup is `cup-on-cards.ts`: Ann and Bea (Aces) v Cal and Dee (Blues), par 4
 * throughout, stroke index in hole order, no tees. Bea is the one who leaves, by withdrawal and by disqualification.
 *
 * THE RULE BEHIND EVERY ROW. A blank on the card of a player in the field is a score still to come. Once she has left, she is
 * not playing the hole: her partner may represent the side alone (Rule 23.4), the holes she returned stand, and a hole the
 * side returns no score on is lost (Rule 3.2b). A match already won is won (Rule 3.2a(3)) and a leaving changes nothing in it.
 * The two presses, her leaving and the last card, must give one match whichever comes first.
 *
 * ROW 1, A PAIR COUNTING TWO (the committee's count: both balls of a side are added; golf ruling FA1d of 8 Dec 2026: the
 * partners left must return the count between them, or the side has no score). Gross, scratch.
 *   Ann 3 on the 1st, 4 elsewhere.  Bea 4 everywhere, nothing on the 12th.  Cal and Dee 4 everywhere.
 *   hole 1          Aces 3 + 4 = 7 v Blues 4 + 4 = 8     Aces win
 *   holes 2 to 11   8 v 8                                halved
 *   hole 12         Ann 4, Bea nothing. Bea in the field: still to come. Bea gone: one score where two are asked, so the
 *                   Aces have no score and the Blues, who have theirs, win it
 *   holes 13 to 18  8 v 8                                halved
 *   Bea gone: one hole each, sixteen halved. ALL SQUARE after eighteen, half a point each.
 *
 * ROW 2, OVER ON THE CARDS (golf's own example, Q1). Gross, scratch, one ball counting.
 *   Ann 3 on the first three, 4 on the 4th to the 16th.  Bea 5, Cal 4 and Dee 5 on the first sixteen.  Nobody played 17 or 18.
 *   holes 1 to 3 the Aces' (3 v 4), 4 to 16 halved (4 v 4): 3 up with 2 to play. ACES WIN 3 AND 2. Bea then leaves: the same.
 *
 * ROW 2b, THE SAME WITH AN EARLIER HOLE OPEN (golf's hard case).
 *   Ann 3 on the first four, PICKED UP on the 5th, 4 on the 6th to the 16th.  Bea 5 on those, nothing on the 5th.  Cal 4, Dee 5.
 *   holes 1 to 4 the Aces', the 5th waits for Bea, 6 to 16 halved. Bea gone: nobody plays the 5th for the Aces, so it is the
 *   Blues'. Four holes to one: 3 up after sixteen with 2 to play. ACES WIN 3 AND 2.
 *
 * ROW 7, NET, AND THE ONE WHO LEAVES IS THE LOW HANDICAP. Four-ball match play: 90% of each course handicap (Rules of
 * Handicapping, Appendix C), rounded once, and every player takes the difference from the lowest in the match. The strokes are
 * settled when the match starts (Rule 3.2c): a partner leaving does not price the three who play on again.
 *   index   90%     plays off   from the low (Bea, 4)   strokes on holes (index = hole number)
 *   Bea  4.6    4.14    4       0                       none
 *   Ann 13.4   12.06   12       8                       1 to 8
 *   Cal  9.5    8.55    9       5                       1 to 5
 *   Dee 18.2   16.38   16      12                       1 to 12
 *   Ann 5 everywhere, PICKED UP on the 12th.  Bea 6 everywhere, nothing on the 12th.  Cal 5 everywhere.  Dee 7 everywhere.
 *   nets: Ann 4 on 1 to 8 and 5 after; Bea 6; Cal 4 on 1 to 5 and 5 after; Dee 6 on 1 to 12 and 7 after.
 *   holes 1 to 5    Ann 4 v Cal 4    halved
 *   holes 6 to 8    Ann 4 v Cal 5    Aces win
 *   holes 9 to 11   Ann 5 v Cal 5    halved
 *   hole 12         Ann out, Bea nothing: waits for Bea; with Bea gone it is the Blues'
 *   holes 13 to 18  Ann 5 v Cal 5    halved
 *   Bea gone: three holes to one, 2 up after seventeen with 1 to play. ACES WIN 2 AND 1, and holes 1 to 11 and 13 to 18 are
 *   exactly as they were. Priced again off Cal (9) as the low, Ann would take 3 strokes and Cal none: holes 1 to 3 would go to
 *   the Aces and 6 to 8 would be halved. So the row tells the two apart on six played holes.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-player-leaves-a-match-on-cards.audit.test.ts
 */
const TAG = "zz-cup-leaves-on-cards";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { removeSignup, saveTeamScorecard } = await import("@/app/actions/tournament");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { cupBoard } = await import("@/lib/services/cup");

const prisma = new PrismaClient();
const club = cupOnCards(prisma, { addCupMatch, publishCupLineup, saveTeamScorecard, cupBoard }, session, TAG);
const doors = deskDoors({ removeSignup, disqualifyPlayer });
const BEFORE_DEE: Who[] = ["Ann", "Bea", "Cal"];

const TWO_COUNT: Record<Who, Ball> = { Ann: ball(4, { 1: 3 }), Bea: ball(4, { 12: null }), Cal: ball(4), Dee: ball(4) };
const TWO_COUNT_BEA_IN = holesAre("H", { 1: "A", 12: null });
const TWO_COUNT_BEA_GONE = holesAre("H", { 1: "A", 12: "B" });
const HALVED = { aces: 0.5, blues: 0.5, result: "A/S", status: "final", concededBy: null };

const NOT_PLAYED = { 17: null, 18: null };
const OVER: Record<Who, Ball> = { Ann: ball(4, { 1: 3, 2: 3, 3: 3, ...NOT_PLAYED }), Bea: ball(5, NOT_PLAYED), Cal: ball(4, NOT_PLAYED), Dee: ball(5, NOT_PLAYED) };
const THREE_AND_TWO = holesAre("H", { 1: "A", 2: "A", 3: "A", ...NOT_PLAYED });

const FIFTH_OPEN: Record<Who, Ball> = {
  Ann: ball(4, { 1: 3, 2: 3, 3: 3, 4: 3, 5: "P", ...NOT_PLAYED }),
  Bea: ball(5, { 5: null, ...NOT_PLAYED }),
  Cal: ball(4, NOT_PLAYED),
  Dee: ball(5, NOT_PLAYED),
};
const FOUR_UP_FIFTH_OPEN = holesAre("H", { 1: "A", 2: "A", 3: "A", 4: "A", 5: null, ...NOT_PLAYED });
const FOUR_TO_ONE = holesAre("H", { 1: "A", 2: "A", 3: "A", 4: "A", 5: "B", ...NOT_PLAYED });

const NET = { basis: "net", allowance: 90, indexes: { Ann: 13.4, Bea: 4.6, Cal: 9.5, Dee: 18.2 } } as const;
const NET_CARDS: Record<Who, Ball> = { Ann: ball(5, { 12: "P" }), Bea: ball(6, { 12: null }), Cal: ball(5), Dee: ball(7) };
const NET_BEA_IN = holesAre("H", { 6: "A", 7: "A", 8: "A", 12: null });
const NET_BEA_GONE = holesAre("H", { 6: "A", 7: "A", 8: "A", 12: "B" });

const ACES_WIN = (result: string) => ({ aces: 1, blues: 0, result, status: "final", concededBy: null });

beforeAll(() => club.openClub(), 120_000);
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("row 1: a pair counting two, and the two presses in either order", () => {
  it.each(doors)("every card, then Bea is $gone: all square, half a point each", async ({ leave }) => {
    const c = await club.makeCup({ countBest: 2 });
    for (const who of EVERYBODY) await club.cardIn(c, who, TWO_COUNT[who]);
    expect((await club.asItStands(c)).holes, "STAGING: with Bea in the field the Aces are 1 up and the 12th waits for her").toEqual(TWO_COUNT_BEA_IN);

    await leave(c.p.Bea);

    const after = await club.asItStands(c);
    expect(after.holes, "Ann alone returns one score where two are asked: the 12th is the Blues'").toEqual(TWO_COUNT_BEA_GONE);
    expect(after.point).toEqual(HALVED);
    expect(after.cup).toEqual({ aces: 0.5, blues: 0.5 });
  }, 120_000);

  it.each(doors)("CONTROL: Bea is $gone, then the last card: the same match", async ({ leave }) => {
    const c = await club.makeCup({ countBest: 2 });
    for (const who of BEFORE_DEE) await club.cardIn(c, who, TWO_COUNT[who]);
    await leave(c.p.Bea);
    await club.cardIn(c, "Dee", TWO_COUNT.Dee);

    const after = await club.asItStands(c);
    expect(after.holes).toEqual(TWO_COUNT_BEA_GONE);
    expect(after.point).toEqual(HALVED);
  }, 120_000);
});

describe("row 2: a match over on the cards", () => {
  it.each(doors)("CONTROL: won 3 and 2, then Bea is $gone: the same to the figure, and the desk is told of no concession", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, OVER[who]);
    const before = await club.asItStands(c);
    expect(before.holes, "STAGING: three holes up after sixteen").toEqual(THREE_AND_TWO);
    expect(before.point, "STAGING: won 3 and 2").toEqual(ACES_WIN("3&2"));
    const cards = await club.cardsStored(c);

    const said = await leave(c.p.Bea);

    const after = await club.asItStands(c);
    expect(after.holes).toEqual(before.holes);
    expect(after.point).toEqual(before.point);
    expect(after.cup).toEqual({ aces: 1, blues: 0 });
    expect(await club.cardsStored(c), "a card was changed by the leaving").toEqual(cards);
    expect(said, "a match that is decided cannot be conceded (Rule 3.2b(1))").not.toMatch(/Concede/);
  }, 120_000);

  it.each(doors)("four up with the 5th waiting for Bea, then Bea is $gone: the 5th is lost and the Aces win 3 and 2", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, FIFTH_OPEN[who]);
    expect((await club.asItStands(c)).holes, "STAGING: the 5th is open while Bea is in the field").toEqual(FOUR_UP_FIFTH_OPEN);

    await leave(c.p.Bea);

    const after = await club.asItStands(c);
    expect(after.holes, "nobody plays the 5th for the Aces").toEqual(FOUR_TO_ONE);
    expect(after.point).toEqual(ACES_WIN("3&2"));
    expect(after.cup).toEqual({ aces: 1, blues: 0 });
  }, 120_000);
});

describe("row 7: net, and the low handicap of the match is the one who leaves", () => {
  it.each(doors)("every card, then Bea is $gone: only the 12th moves, and the Aces win 2 and 1", async ({ leave }) => {
    const c = await club.makeCup(NET);
    for (const who of EVERYBODY) await club.cardIn(c, who, NET_CARDS[who]);
    expect((await club.asItStands(c)).holes, "STAGING: off Bea's 4, Ann takes eight strokes and Cal five: the Aces win the 6th, 7th and 8th").toEqual(NET_BEA_IN);

    await leave(c.p.Bea);

    const after = await club.asItStands(c);
    expect(after.holes, "the strokes were settled at the start (Rule 3.2c): no played hole moves, and her blank is lost").toEqual(NET_BEA_GONE);
    expect(after.point).toEqual(ACES_WIN("2&1"));
  }, 120_000);

  it.each(doors)("CONTROL: Bea is $gone, then the last card: the three who play on are not priced again", async ({ leave }) => {
    const c = await club.makeCup(NET);
    for (const who of BEFORE_DEE) await club.cardIn(c, who, NET_CARDS[who]);
    await leave(c.p.Bea);
    await club.cardIn(c, "Dee", NET_CARDS.Dee);

    const after = await club.asItStands(c);
    expect(after.holes).toEqual(NET_BEA_GONE);
    expect(after.point).toEqual(ACES_WIN("2&1"));
  }, 120_000);
});
