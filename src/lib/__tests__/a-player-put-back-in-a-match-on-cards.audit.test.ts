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
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-player-put-back-in-a-match-on-cards.audit.test.ts
 */
const TAG = "zz-cup-put-back-on-cards";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { reinstateWithdrawn, removeSignup, saveTeamScorecard, setRoundClosed } = await import("@/app/actions/tournament");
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
