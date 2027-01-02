import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { ball, cupOnCards, deskDoors, EVERYBODY, holesAre, type Ball, type Who } from "./cup-on-cards";

/**
 * A PLAYER PUT BACK: HER MATCH IS WHAT IT WAS BEFORE SHE LEFT (#1603 step 2; golf's ruling of 2 Jan 2027, Q2).
 * Written before the build, from the Rules. The cup is `cup-on-cards.ts`; gross, scratch, one ball counting.
 *
 * A reinstatement is the Committee correcting its own ruling or a wrong press (Rule 20.2d). Her blanks are scores still to
 * come again, so a hole her side lost only because she was gone is open again: nobody played it against her. Once the round
 * is closed the result is final (Rule 3.2a(5), as the Committee states it) and it stays as recorded.
 *
 * THE CARDS (golf's own example)
 *   Ann 4 everywhere, PICKED UP on the 12th.  Bea 5 everywhere, nothing on the 12th.  Cal 4 everywhere.  Dee 5 everywhere.
 *
 * BY HAND (Rule 23.2: the lower ball of a side is its score; Rule 3.2a: the lower score wins the hole)
 *   holes 1 to 11, 13 to 18   Ann 4 v Cal 4   halved
 *   hole 12                   Ann out of the hole, Bea nothing, Cal 4
 *   Bea in the field    the 12th waits for her: ALL SQUARE, one hole open, no point to anybody.
 *   Bea gone            nobody plays the 12th for the Aces (Rules 23.4, 3.2b): BLUES WIN 1 UP, the point 0 to 1.
 *   Bea put back        the 12th waits for her again: all square, one hole open, no point to anybody.
 *   Bea's 3 on the 12th 3 v 4: ACES WIN 1 UP, the point 1 to 0.
 *
 * Both ways out and both ways back: Withdraw and Put back on Entries, Disqualify and Reinstate at the desk.
 *
 * ROW 4b, THE NEXT ROUND HAS BEGUN (golf's Q2 c: "Had Cal and Dee already teed off in the next round, the 1 up to Cal and Dee
 * would stay"). The round is NOT closed. The cup's next session is the singles, Ann v Cal: Cal 3 v Ann 4 on the 1st, so the
 * winner's next match has a hole in. The four-ball's result has been built on: Bea put back moves no stored hole of it.
 *
 * ROW 5, OVER BEFORE SHE LEFT (golf's Q1 example, and Q2: "a match that was over on the cards before he left gives the same
 * answer when worked with him back").
 *   Ann 3 on the first three, 4 on the 4th to the 16th.  Bea 5, Cal 4 and Dee 5 on the first sixteen.  Nobody played 17 or 18.
 *   holes 1 to 3 the Aces' (3 v 4), 4 to 16 halved (4 v 4): 3 up with 2 to play. ACES WIN 3 AND 2.
 *   Bea leaves: the same (Rule 3.2a(3)). Bea put back: the same, to the figure.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-player-put-back-in-a-match-on-cards.audit.test.ts
 */
const TAG = "zz-cup-put-back-on-cards";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { reinstateWithdrawn, removeSignup, saveMatchScorecard, saveTeamScorecard, setRoundClosed } = await import("@/app/actions/tournament");
const { disqualifyPlayer, reinstatePlayer } = await import("@/app/actions/disqualify");
const { cupBoard } = await import("@/lib/services/cup");

const prisma = new PrismaClient();
const club = cupOnCards(prisma, { addCupMatch, publishCupLineup, saveTeamScorecard, cupBoard }, session, TAG);
const [withdraw, disqualify] = deskDoors({ removeSignup, disqualifyPlayer });

/** Each way out of the field with its own way back. */
const doors: { gone: string; back: string; leave: (playerId: string) => Promise<string>; putBack: (playerId: string) => Promise<unknown> }[] = [
  { gone: "withdrawn", back: "put back", leave: withdraw.leave, putBack: (playerId) => reinstateWithdrawn(playerId) },
  { gone: "disqualified", back: "reinstated", leave: disqualify.leave, putBack: (playerId) => reinstatePlayer(playerId) },
];

const CARDS: Record<Who, Ball> = { Ann: ball(4, { 12: "P" }), Bea: ball(5, { 12: null }), Cal: ball(4), Dee: ball(5) };
const BEFORE_DEE: Who[] = ["Ann", "Bea", "Cal"];
const TWELFTH_OPEN = holesAre("H", { 12: null });
const TWELFTH_LOST = holesAre("H", { 12: "B" });
const TWELFTH_WON = holesAre("H", { 12: "A" });
const BLUES_ONE_UP = { aces: 0, blues: 1, result: "1 UP", status: "final", concededBy: null };
const ACES_ONE_UP = { aces: 1, blues: 0, result: "1 UP", status: "final", concededBy: null };
const NOBODYS = { aces: 0, blues: 0, status: "in-play", concededBy: null };

const NOT_PLAYED = { 17: null, 18: null };
const OVER: Record<Who, Ball> = { Ann: ball(4, { 1: 3, 2: 3, 3: 3, ...NOT_PLAYED }), Bea: ball(5, NOT_PLAYED), Cal: ball(4, NOT_PLAYED), Dee: ball(5, NOT_PLAYED) };
const THREE_AND_TWO = holesAre("H", { 1: "A", 2: "A", 3: "A", ...NOT_PLAYED });
const ACES_THREE_AND_TWO = { aces: 1, blues: 0, result: "3&2", status: "final", concededBy: null };
/** The 1st hole of a singles card, and nothing after. */
const firstOnly = (figure: number): (number | null)[] => ball(figure).strokes.map((n, i) => (i === 0 ? n : null));

const statusOf = async (playerId: string) => (await prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: { status: true } })).status;

beforeAll(() => club.openClub(), 120_000);
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("row 3: she leaves and is put back, and then returns her 12th", () => {
  it.each(doors)("Bea is $gone, then $back: the Blues' 1 up is open again, all square, and her 3 wins it 1 up", async ({ leave, putBack }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    const before = await club.asItStands(c);
    expect(before.holes, "STAGING: all square with the 12th waiting for Bea").toEqual(TWELFTH_OPEN);
    expect(before.point, "STAGING: no point to anybody yet").toMatchObject(NOBODYS);

    await leave(c.p.Bea);
    const gone = await club.asItStands(c);
    expect(gone.holes, "with Bea gone nobody plays the 12th for the Aces").toEqual(TWELFTH_LOST);
    expect(gone.point).toEqual(BLUES_ONE_UP);
    expect(gone.cup).toEqual({ aces: 0, blues: 1 });

    expect(await putBack(c.p.Bea), "STAGING: the way back").toMatchObject({ ok: true });
    expect(await statusOf(c.p.Bea), "STAGING: she is in the field again").toBe("confirmed");
    const back = await club.asItStands(c);
    expect(back.holes, "the stored holes are exactly those before she left").toEqual(before.holes);
    expect(back.point, "the match is open again").toMatchObject(NOBODYS);
    expect(back.cup).toEqual({ aces: 0, blues: 0 });

    await club.cardIn(c, "Bea", ball(5, { 12: 3 }));
    const played = await club.asItStands(c);
    expect(played.holes).toEqual(TWELFTH_WON);
    expect(played.point).toEqual(ACES_ONE_UP);
    expect(played.cup).toEqual({ aces: 1, blues: 0 });
  }, 120_000);
});

describe("row 4: put back after the round was closed", () => {
  it.each(doors)("CONTROL: Bea is $gone before the last card, the round is closed, then she is $back: no stored hole moves", async ({ leave, putBack }) => {
    const c = await club.makeCup();
    for (const who of BEFORE_DEE) await club.cardIn(c, who, CARDS[who]);
    await leave(c.p.Bea);
    await club.cardIn(c, "Dee", CARDS.Dee);
    const closedAt = await club.asItStands(c);
    expect(closedAt.holes, "STAGING: the last card worked the match with Bea gone").toEqual(TWELFTH_LOST);
    expect(closedAt.point, "STAGING: the Blues won it 1 up").toEqual(BLUES_ONE_UP);
    expect(await setRoundClosed(c.stageId, true, true), "STAGING: the round is closed").toMatchObject({ ok: true });
    const cards = await club.cardsStored(c);

    expect(await putBack(c.p.Bea), "STAGING: the way back").toMatchObject({ ok: true });
    expect(await statusOf(c.p.Bea), "STAGING: she is in the field again").toBe("confirmed");

    const after = await club.asItStands(c);
    expect(after.holes, "a closed round's result is final (Rule 3.2a(5))").toEqual(TWELFTH_LOST);
    expect(after.point).toEqual(BLUES_ONE_UP);
    expect(after.cup).toEqual({ aces: 0, blues: 1 });
    expect(await club.cardsStored(c)).toEqual(cards);
  }, 120_000);
});

describe("row 4b: put back after the next round has begun", () => {
  it.each(doors)("Bea is $gone before the last card, the Blues win 1 up, Cal wins the 1st of his singles, then she is $back: no stored hole moves", async ({ leave, putBack }) => {
    const c = await club.makeCup();
    for (const who of BEFORE_DEE) await club.cardIn(c, who, CARDS[who]);
    await leave(c.p.Bea);
    await club.cardIn(c, "Dee", CARDS.Dee);
    const built = await club.asItStands(c);
    expect(built.m.id, "STAGING: the four-ball is the first match of the first session").toBe(c.match.id);
    expect(built.holes, "STAGING: the last card worked the match with Bea gone").toEqual(TWELFTH_LOST);
    expect(built.point, "STAGING: the Blues won it 1 up").toEqual(BLUES_ONE_UP);

    const singles = await prisma.stage.create({
      data: { eventId: c.eventId, position: 1, type: "Team Session", format: "Match Play", description: "singles", holes: 18, scoringBasis: "gross", scoreInput: "gross-cards" },
    });
    expect(await addCupMatch(singles.id, [c.p.Ann], [c.p.Cal]), "STAGING: Team cup adds the singles").toMatchObject({ ok: true });
    expect(await publishCupLineup(singles.id), "STAGING: Team cup announces it").toMatchObject({ ok: true });
    const next = await prisma.match.findFirstOrThrow({ where: { eventId: c.eventId, stageId: singles.id }, select: { id: true, playerAId: true } });
    const cals: "A" | "B" = next.playerAId === c.p.Cal ? "A" : "B";
    expect(await saveMatchScorecard(next.id, cals, firstOnly(3)), "STAGING: Cal's 3 on the 1st").toMatchObject({ ok: true });
    expect(await saveMatchScorecard(next.id, cals === "A" ? "B" : "A", firstOnly(4)), "STAGING: Ann's 4 on the 1st").toMatchObject({ ok: true });
    const nextHoles = (await prisma.match.findUniqueOrThrow({ where: { id: next.id }, select: { holes: true } })).holes;
    expect((JSON.parse(nextHoles) as (string | null)[])[0], "STAGING: the winner's next match has a hole in").toBe(cals);
    const cards = await club.cardsStored(c);

    expect(await putBack(c.p.Bea), "STAGING: the way back").toMatchObject({ ok: true });
    expect(await statusOf(c.p.Bea), "STAGING: she is in the field again").toBe("confirmed");

    const after = await club.asItStands(c);
    expect(after.holes, "the next round has begun: the result stays as recorded (Rule 3.2a(5))").toEqual(TWELFTH_LOST);
    expect(after.point).toEqual(BLUES_ONE_UP);
    expect(after.cup, "the singles is one hole old and gives nobody a point").toEqual({ aces: 0, blues: 1 });
    expect(await club.cardsStored(c)).toEqual(cards);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: next.id }, select: { holes: true } })).holes, "the singles is as it was").toBe(nextHoles);
  }, 120_000);
});

describe("row 5: a match over before she left", () => {
  it.each(doors)("CONTROL: won 3 and 2, then Bea is $gone, then $back: 3 and 2 to the figure, and no card moves", async ({ leave, putBack }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, OVER[who]);
    const before = await club.asItStands(c);
    expect(before.holes, "STAGING: three holes up after sixteen").toEqual(THREE_AND_TWO);
    expect(before.point, "STAGING: won 3 and 2").toEqual(ACES_THREE_AND_TWO);
    const cards = await club.cardsStored(c);

    await leave(c.p.Bea);
    expect((await club.asItStands(c)).holes, "STAGING: her leaving changed nothing (row 2 of the leaving file)").toEqual(THREE_AND_TWO);

    expect(await putBack(c.p.Bea), "STAGING: the way back").toMatchObject({ ok: true });
    expect(await statusOf(c.p.Bea), "STAGING: she is in the field again").toBe("confirmed");

    const back = await club.asItStands(c);
    expect(back.holes, "worked with her back, the match is the one it was").toEqual(before.holes);
    expect(back.point).toEqual(ACES_THREE_AND_TWO);
    expect(back.cup).toEqual({ aces: 1, blues: 0 });
    expect(await club.cardsStored(c), "a card was changed by the way back").toEqual(cards);
  }, 120_000);
});
