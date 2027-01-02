import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { ball, cupOnCards, deskDoors, EVERYBODY, HOLES, holesAre, type Ball, type Who, type Won } from "./cup-on-cards";
import { leagueAt, matchesOf, nominateAll } from "./held-for-later-fixture";

/**
 * A HOLE THE OTHER SIDE GAVE UP STAYS WON WHEN THE LAST PARTNER IN IT LEAVES (golf's ruling of 2 Jan 2027; QA 103.4).
 * Written before the build, from golf's own table, through the doors the screens call. The cup is `cup-on-cards.ts`: Ann and
 * Bea (Aces) v Cal and Dee (Blues), four-ball, one ball counting, gross, scratch, par 4. Bea is the one who leaves.
 *
 * THE RULE. A side whose every ball is out of a hole has conceded it, and a concession is final (Rules 3.2a(2), 3.2b(2)). The
 * partner still in the hole need not hole out to win it (Rule 6.5), so her blank there is not an absence. A LEAVING CHANGES
 * ONLY HOLES STILL OPEN: a hole already won or halved is not changed by it, at the press or at any later card save. A hole
 * her side lost only because she had gone opens again when she is put back (Rule 20.2d).
 *
 * THE CARDS (golf's table)
 *   hole 1 to 11, 13 to 18   Ann 4   Bea 5         Cal 4   Dee 5     Ann 4 v Cal 4: halved
 *   hole 12                  Ann PICKED UP   Bea NOTHING TYPED   Cal PICKED UP   Dee PICKED UP
 *   Everybody in the field: both Blues are out of the 12th and Bea is still in it, so it is the Aces'.
 *   Seventeen halves and the 12th: ACES 1 UP, the point 1 to 0.
 *
 * BY HAND, CASE BY CASE
 *   A  every card in, THEN Bea leaves          the 12th stays the Aces'       Aces 1 UP        1 to 0
 *   B  Bea leaves FIRST, her card 1 to 11 only, then holes 12 to 18 come in: nobody of either side has a score on the 12th
 *      and the cards cannot say who went out first: halved. Eighteen halves: ALL SQUARE, half each.       THE CONTROL
 *   C  Bea is put back, after A or after B     the Aces' (after B her blank is a ball in the hole again, against a side
 *                                              wholly out)                    Aces 1 UP        1 to 0
 *   D  a card saved again later                as it stood before the save
 *
 * AND THE ENGINEER'S ROWS, the answers worked here by hand:
 *   not over as she leaves   the same cards with nobody's 18th in: the Aces 1 up after seventeen, the match in play. She
 *                            leaves: the 12th was won and stays won. Ann 4 v Cal 4 on the 18th: ACES 1 UP.
 *   two to count             Ann 4 everywhere; Bea 4, nothing on the 12th; Cal and Dee 4, both PICKED UP on the 12th. 8 v 8
 *                            on seventeen holes; on the 12th the Blues are wholly out while the Aces can still return two:
 *                            the Aces'. ACES 1 UP. She leaves: the same. Dee's 1st is then corrected from 4 to 5: 8 v 9, the
 *                            1st is the Aces' too. Two up after seventeen with one to play: ACES 2 AND 1.
 *   both partners leave      Bea, then Ann: every hole was played before either left. ACES 1 UP after each.
 *   a score corrected        after she has left, Cal's pick-up on the 12th is corrected to a 3. The Blues did not give the
 *                            hole up: Cal 3 against a side with nobody holing out (Ann out of it, Bea gone). The 12th is
 *                            the Blues' (Rules 23.4, 3.2b): BLUES 1 UP, the point 0 to 1.
 *   a league week            the same cards, two clubs, one week: Aces played 1, won 1, holes 1 to 0; Blues played 1, won 0,
 *                            holes 0 to 1; nothing unsettled. The stored match and the table say the same 12th.
 *
 * A save "with nothing changed" is made twice: the same card again, and Dee's 5 on the 1st corrected to 6, which changes no
 * hole (Cal's 4 is the Blues' score there).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-conceded-hole-stays-won-when-the-last-partner-leaves.audit.test.ts
 */
const TAG = "zz-cup-conceded-hole";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { reinstateWithdrawn, removeSignup, saveTeamScorecard } = await import("@/app/actions/tournament");
const { disqualifyPlayer, reinstatePlayer } = await import("@/app/actions/disqualify");
const { drawLeagueWeek, nominatePair } = await import("@/app/actions/league");
const { cupBoard } = await import("@/lib/services/cup");
const { leagueTable } = await import("@/lib/services/league");

const prisma = new PrismaClient();
const club = cupOnCards(prisma, { addCupMatch, publishCupLineup, saveTeamScorecard, cupBoard }, session, TAG);
const [withdraw, disqualify] = deskDoors({ removeSignup, disqualifyPlayer });

/** Each way out of the field with its own way back. */
const doors: { gone: string; back: string; leave: (playerId: string) => Promise<string>; putBack: (playerId: string) => Promise<unknown> }[] = [
  { gone: "withdrawn", back: "put back", leave: withdraw.leave, putBack: (playerId) => reinstateWithdrawn(playerId) },
  { gone: "disqualified", back: "reinstated", leave: disqualify.leave, putBack: (playerId) => reinstatePlayer(playerId) },
];

/** Nothing typed from the hole after `last` to the end. */
const blankAfter = (last: number): Record<number, null> => {
  const over: Record<number, null> = {};
  for (let n = last + 1; n <= HOLES; n += 1) over[n] = null;
  return over;
};

const CARDS: Record<Who, Ball> = { Ann: ball(4, { 12: "P" }), Bea: ball(5, { 12: null }), Cal: ball(4, { 12: "P" }), Dee: ball(5, { 12: "P" }) };
/** The same with nobody's 18th in. */
const SEVENTEEN: Record<Who, Ball> = {
  Ann: ball(4, { 12: "P", 18: null }),
  Bea: ball(5, { 12: null, 18: null }),
  Cal: ball(4, { 12: "P", 18: null }),
  Dee: ball(5, { 12: "P", 18: null }),
};
/** The first eleven holes only. */
const ELEVEN: Record<Who, Ball> = { Ann: ball(4, blankAfter(11)), Bea: ball(5, blankAfter(11)), Cal: ball(4, blankAfter(11)), Dee: ball(5, blankAfter(11)) };
/** Dee's 5 on the 1st corrected to 6: Cal's 4 is still the Blues' score there, so no hole moves. */
const DEE_CORRECTED = ball(5, { 1: 6, 12: "P" });
const TWO_COUNT: Record<Who, Ball> = { Ann: ball(4), Bea: ball(4, { 12: null }), Cal: ball(4, { 12: "P" }), Dee: ball(4, { 12: "P" }) };

const TWELFTH_ACES = holesAre("H", { 12: "A" });
const TWELFTH_BLUES = holesAre("H", { 12: "B" });
const ALL_HALVED = holesAre("H");
const ACES_ONE_UP = { aces: 1, blues: 0, result: "1 UP", status: "final", concededBy: null };
const BLUES_ONE_UP = { aces: 0, blues: 1, result: "1 UP", status: "final", concededBy: null };
const HALVED = { aces: 0.5, blues: 0.5, result: "A/S", status: "final", concededBy: null };

const statusOf = async (playerId: string) => (await prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: { status: true } })).status;

beforeAll(() => club.openClub(), 120_000);
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("case A: every card is in, then she leaves", () => {
  it.each(doors)("Bea is $gone, then $back, then a card is saved again: the 12th is the Aces' throughout, 1 up, the point 1 to 0", async ({ leave, putBack }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    const before = await club.asItStands(c);
    expect(before.holes, "with everybody in the field the Blues have conceded the 12th").toEqual(TWELFTH_ACES);
    expect(before.point).toEqual(ACES_ONE_UP);
    const cards = await club.cardsStored(c);

    await leave(c.p.Bea);
    const gone = await club.asItStands(c);
    expect(gone.holes, "case A: a leaving changes only holes still open").toEqual(TWELFTH_ACES);
    expect(gone.point).toEqual(ACES_ONE_UP);
    expect(gone.cup).toEqual({ aces: 1, blues: 0 });
    expect(await club.cardsStored(c), "a card was changed by the leaving").toEqual(cards);

    expect(await putBack(c.p.Bea), "STAGING: the way back").toMatchObject({ ok: true });
    expect(await statusOf(c.p.Bea), "STAGING: she is in the field again").toBe("confirmed");
    const back = await club.asItStands(c);
    expect(back.holes, "case C after A: the stored holes are exactly those before she left").toEqual(before.holes);
    expect(back.point).toEqual(ACES_ONE_UP);
    expect(back.cup).toEqual({ aces: 1, blues: 0 });

    await club.cardIn(c, "Cal", CARDS.Cal);
    await club.cardIn(c, "Dee", DEE_CORRECTED);
    const saved = await club.asItStands(c);
    expect(saved.holes, "case D after C: as it stood before the save").toEqual(TWELFTH_ACES);
    expect(saved.point).toEqual(ACES_ONE_UP);
  }, 120_000);

  it.each(doors)("Bea is $gone, then a card of the match is saved again with nothing changed: the 12th is still the Aces'", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    expect((await club.asItStands(c)).holes, "STAGING: the 12th is stored as the Aces'").toEqual(TWELFTH_ACES);
    await leave(c.p.Bea);

    await club.cardIn(c, "Cal", CARDS.Cal);
    const same = await club.asItStands(c);
    expect(same.holes, "case D after A, the same card again").toEqual(TWELFTH_ACES);
    expect(same.point).toEqual(ACES_ONE_UP);

    await club.cardIn(c, "Dee", DEE_CORRECTED);
    const corrected = await club.asItStands(c);
    expect(corrected.holes, "case D after A, a correction that moves no hole").toEqual(TWELFTH_ACES);
    expect(corrected.point).toEqual(ACES_ONE_UP);
    expect(corrected.cup).toEqual({ aces: 1, blues: 0 });
  }, 120_000);

  it.each(doors)("the match not over as Bea is $gone (nobody's 18th is in): the 12th stays the Aces' at the press, and the 18th makes it 1 up", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, SEVENTEEN[who]);
    const before = await club.asItStands(c);
    expect(before.holes, "STAGING: the Aces 1 up after seventeen").toEqual(holesAre("H", { 12: "A", 18: null }));
    expect(before.point, "STAGING: the match is in play").toMatchObject({ status: "in-play", concededBy: null });

    await leave(c.p.Bea);
    const gone = await club.asItStands(c);
    expect(gone.holes, "the 12th was won before she left").toEqual(before.holes);
    expect(gone.point).toMatchObject({ status: "in-play", concededBy: null });

    for (const who of ["Ann", "Cal", "Dee"] as Who[]) await club.cardIn(c, who, CARDS[who]);
    const played = await club.asItStands(c);
    expect(played.holes, "Ann 4 v Cal 4 on the 18th, and the 12th still the Aces'").toEqual(TWELFTH_ACES);
    expect(played.point).toEqual(ACES_ONE_UP);
    expect(played.cup).toEqual({ aces: 1, blues: 0 });
  }, 120_000);
});

describe("case B, the control: she leaves before the hole is decided", () => {
  it.each(doors)("CONTROL: Bea is $gone with eleven holes in, then Ann picks up and the Blues pick up: never the Aces', a half, all square", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, ELEVEN[who]);
    expect((await club.asItStands(c)).holes, "STAGING: eleven halves, and nothing after").toEqual(holesAre("H", blankAfter(11)));
    await leave(c.p.Bea);

    await club.cardIn(c, "Ann", CARDS.Ann);
    expect((await club.asItStands(c)).holes[11], "Ann out of it and Bea gone: nobody plays the 12th for the Aces").not.toBe("A");
    await club.cardIn(c, "Cal", CARDS.Cal);
    expect((await club.asItStands(c)).holes[11]).not.toBe("A");
    await club.cardIn(c, "Dee", CARDS.Dee);

    const after = await club.asItStands(c);
    expect(after.holes, "case B: nobody of either side has a score on the 12th").toEqual(ALL_HALVED);
    expect(after.point).toEqual(HALVED);
    expect(after.cup).toEqual({ aces: 0.5, blues: 0.5 });

    await club.cardIn(c, "Cal", CARDS.Cal);
    await club.cardIn(c, "Dee", DEE_CORRECTED);
    const saved = await club.asItStands(c);
    expect(saved.holes, "case D after B: the half stays a half").toEqual(ALL_HALVED);
    expect(saved.point).toEqual(HALVED);
  }, 120_000);

  it.each(doors)("Bea is $gone before the 12th, the cards come in, then she is $back: the 12th is the Aces', 1 up, and a later save keeps it", async ({ leave, putBack }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, ELEVEN[who]);
    await leave(c.p.Bea);
    for (const who of ["Ann", "Cal", "Dee"] as Who[]) await club.cardIn(c, who, CARDS[who]);
    expect((await club.asItStands(c)).point, "STAGING: case B, all square").toEqual(HALVED);

    expect(await putBack(c.p.Bea), "STAGING: the way back").toMatchObject({ ok: true });
    expect(await statusOf(c.p.Bea), "STAGING: she is in the field again").toBe("confirmed");
    const back = await club.asItStands(c);
    expect(back.holes, "case C after B: her blank is a ball still in the hole, against a side wholly out").toEqual(TWELFTH_ACES);
    expect(back.point).toEqual(ACES_ONE_UP);
    expect(back.cup).toEqual({ aces: 1, blues: 0 });

    await club.cardIn(c, "Dee", DEE_CORRECTED);
    const saved = await club.asItStands(c);
    expect(saved.holes, "case D after C: as it stood before the save").toEqual(TWELFTH_ACES);
    expect(saved.point).toEqual(ACES_ONE_UP);
  }, 120_000);
});

describe("the same hole, the other ways it is reached", () => {
  it.each(doors)("two to count: the Blues wholly out on the 12th, Bea's hole blank, then Bea is $gone: still the Aces', and a corrected 1st makes it 2 and 1", async ({ leave }) => {
    const c = await club.makeCup({ countBest: 2 });
    for (const who of EVERYBODY) await club.cardIn(c, who, TWO_COUNT[who]);
    const before = await club.asItStands(c);
    expect(before.holes, "8 v 8 on seventeen holes, and the 12th conceded by the Blues").toEqual(TWELFTH_ACES);
    expect(before.point).toEqual(ACES_ONE_UP);

    await leave(c.p.Bea);
    const gone = await club.asItStands(c);
    expect(gone.holes).toEqual(TWELFTH_ACES);
    expect(gone.point).toEqual(ACES_ONE_UP);

    // Dee's 4 on the 1st becomes 5: Aces 4 + 4 = 8 v Blues 4 + 5 = 9. Two up after seventeen with one to play.
    await club.cardIn(c, "Dee", ball(4, { 1: 5, 12: "P" }));
    const saved = await club.asItStands(c);
    expect(saved.holes, "the 1st moves with the correction, the 12th stays won").toEqual(holesAre("H", { 1: "A", 12: "A" }));
    expect(saved.point).toEqual({ aces: 1, blues: 0, result: "2&1", status: "final", concededBy: null });
  }, 120_000);

  it.each(doors)("both partners are $gone, Bea and then Ann: the 12th stays the Aces' after each, and after the next card", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    expect((await club.asItStands(c)).holes, "STAGING: the 12th is stored as the Aces'").toEqual(TWELFTH_ACES);

    await leave(c.p.Bea);
    expect((await club.asItStands(c)).holes, "after Bea").toEqual(TWELFTH_ACES);
    await leave(c.p.Ann);
    const both = await club.asItStands(c);
    expect(both.holes, "after Ann").toEqual(TWELFTH_ACES);
    expect(both.point).toEqual(ACES_ONE_UP);

    await club.cardIn(c, "Dee", DEE_CORRECTED);
    const saved = await club.asItStands(c);
    expect(saved.holes, "every hole was played before either left").toEqual(TWELFTH_ACES);
    expect(saved.point).toEqual(ACES_ONE_UP);
    expect(saved.cup).toEqual({ aces: 1, blues: 0 });
  }, 120_000);

  it.each(doors)("CONTROL: Bea is $gone, then Cal's pick-up on the 12th is corrected to a 3: the hole moves to the Blues, 1 up", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    expect((await club.asItStands(c)).holes, "STAGING: the 12th is stored as the Aces'").toEqual(TWELFTH_ACES);
    await leave(c.p.Bea);

    await club.cardIn(c, "Cal", ball(4, { 12: 3 }));

    const after = await club.asItStands(c);
    expect(after.holes, "the Blues did not give the hole up: Cal's 3 against nobody holing out for the Aces").toEqual(TWELFTH_BLUES);
    expect(after.point).toEqual(BLUES_ONE_UP);
    expect(after.cup).toEqual({ aces: 0, blues: 1 });
  }, 120_000);
});

describe("a league week", () => {
  it("every card, then Bea is disqualified, then a card is saved again: the table and the stored match both say the Aces won the 12th, 1 up", async () => {
    const l = await leagueAt(prisma, TAG, "league", ["Aces", "Blues"], 1);
    session.eventId = l.eventId;
    await nominateAll({ nominatePair, drawLeagueWeek, saveTeamScorecard }, l, 0);
    expect(await drawLeagueWeek(l.weeks[0]), "STAGING: the week is drawn").toMatchObject({ ok: true });
    const [m] = await matchesOf(prisma, l, 0);
    const aces = m.sides.find((s) => s.club === 0)!;
    const blues = m.sides.find((s) => s.club === 1)!;
    const [ann, bea] = aces.players;
    const [cal, dee] = blues.players;
    for (const [teamId, playerId, who] of [[aces.teamId, ann, "Ann"], [aces.teamId, bea, "Bea"], [blues.teamId, cal, "Cal"], [blues.teamId, dee, "Dee"]] as [string, string, Who][]) {
      expect(await saveTeamScorecard(teamId, playerId, m.id, CARDS[who].strokes, CARDS[who].pickedUp), `STAGING: ${who}'s card`).toMatchObject({ ok: true });
    }
    // The match is stored with its first side as A; the Aces may be either.
    const theAces: Won = m.sides[0].club === 0 ? "A" : "B";
    const wonByTheAces = holesAre("H", { 12: theAces });
    const storedHoles = async () => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: m.id }, select: { holes: true } })).holes) as Won[];
    const theTable = async () => {
      const table = await leagueTable(l.eventId, "match");
      const line = (clubId: string) => {
        const r = table.rows.find((row) => row.clubId === clubId)!;
        return { played: r.played, won: r.won, holesWon: r.holesWon, holesLost: r.holesLost };
      };
      return { aces: line(l.clubs[0]), blues: line(l.clubs[1]), unsettled: table.unsettled };
    };
    const BY_HAND = { aces: { played: 1, won: 1, holesWon: 1, holesLost: 0 }, blues: { played: 1, won: 0, holesWon: 0, holesLost: 1 }, unsettled: 0 };
    expect(await storedHoles(), "with everybody in the field the 12th is the Aces'").toEqual(wonByTheAces);
    expect(await theTable(), "STAGING: the table before anybody leaves").toEqual(BY_HAND);

    expect(await disqualifyPlayer(bea, "zz did not come back after the turn"), "STAGING: the disqualification").toMatchObject({ ok: true });
    expect(await theTable(), "the table after the press").toEqual(BY_HAND);
    expect(await storedHoles(), "the stored match after the press").toEqual(wonByTheAces);

    expect(await saveTeamScorecard(blues.teamId, dee, m.id, DEE_CORRECTED.strokes, DEE_CORRECTED.pickedUp), "STAGING: Dee's card again").toMatchObject({ ok: true });
    expect(await theTable(), "the table after the next card").toEqual(BY_HAND);
    expect(await storedHoles(), "the stored match after the next card").toEqual(wonByTheAces);
  }, 120_000);
});
