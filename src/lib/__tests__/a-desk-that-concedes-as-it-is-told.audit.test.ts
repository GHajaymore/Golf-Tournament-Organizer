import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { ball, cupOnCards, deskDoors, holesAre, type Ball, type Cup, type Who } from "./cup-on-cards";

/**
 * A DESK THAT DOES AS IT IS TOLD GIVES THE POINT TO THE SIDE THAT WON ON THE CARDS (#1603; golf's ruling of 2 Jan 2027, Q3).
 *
 * A cup four-ball kept on stroke cards, one ball counting, gross, every player scratch: no stroke is given anywhere, so
 * nothing below rests on an allowance. Ann and Bea (Aces) play Cal and Dee (Blues). Every press is the one the screen
 * makes: Team cup adds and announces the match, Score entry saves each card, Entries withdraws (or the desk
 * disqualifies), and Team cup records a concession.
 *
 * THE CARDS
 *   Ann   3 on the 1st and 2nd, 4 on every other hole, and PICKED UP on the 12th.
 *   Bea   5 on every hole but the 12th, where she returned nothing.
 *   Cal   4 on every hole.
 *   Dee   5 on every hole.
 *
 * THE MATCH, BY HAND (Rule 23.2: the side's score for a hole is the lower of its two; Rule 3.2a: the lower score wins it)
 *   holes 1, 2       Aces 3 (Ann) v Blues 4 (Cal)   Aces win      Aces 2 up after two
 *   holes 3 to 11    Aces 4 (Ann) v Blues 4 (Cal)   halved        Aces 2 up after eleven
 *   hole 12          Ann is out of the hole; Bea has no score; Blues 4 (Cal)
 *   holes 13 to 18   Aces 4 (Ann) v Blues 4 (Cal)   halved
 *
 *   While Bea is in the field her blank on the 12th is a score still to come: seventeen holes decided, Aces 2 up, the 12th
 *   open. That is what the cards store, and rightly.
 *
 *   Once Bea has left the field nobody plays the 12th for the Aces (Rule 23.4: Ann may represent the side alone, and she
 *   picked up), so the side loses it (Rule 3.2b). Aces won two holes, Blues one, fifteen halved: 2 - 1 = ACES 1 UP after
 *   eighteen. The match is over on the cards, and a match that is decided cannot be conceded (Rule 3.2b(1)). The point is
 *   the Aces': 1 to 0.
 *
 * THE FAULT THIS WALKS: the leaving press does not work the match again, so it stays "2 up, the 12th open", the desk is
 * told "Concede it on Team cup", and a desk that presses what it is told records the ACES conceding: 0 to 1, to the side
 * that lost on the cards.
 *
 * THE CONTROLS: the same cards with Bea gone BEFORE the last card is saved. That save works the match with her gone, so
 * it ends Aces 1 up by the cards alone, and Team cup's concession is refused on it.
 *
 * The cup itself is `cup-on-cards.ts`, shared with the other rows of the same change.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-desk-that-concedes-as-it-is-told.audit.test.ts
 */
const TAG = "zz-cup-concede-as-told";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { forfeitMatch, removeSignup, saveTeamScorecard } = await import("@/app/actions/tournament");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { cupBoard } = await import("@/lib/services/cup");

const prisma = new PrismaClient();
const club = cupOnCards(prisma, { addCupMatch, publishCupLineup, saveTeamScorecard, cupBoard }, session, TAG);
const doors = deskDoors({ removeSignup, disqualifyPlayer });

const CARDS: Record<Who, Ball> = {
  Ann: ball(4, { 1: 3, 2: 3, 12: "P" }),
  Bea: ball(5, { 12: null }),
  Cal: ball(4),
  Dee: ball(5),
};
/** The Aces' first two, fifteen halves, and the 12th as given. */
const TWO_UP_TWELFTH_OPEN = holesAre("H", { 1: "A", 2: "A", 12: null });
const ONE_UP_AFTER_EIGHTEEN = holesAre("H", { 1: "A", 2: "A", 12: "B" });

/**
 * What a desk does with the words it was given. "Concede it on Team cup." with no condition: it goes to Team cup and, where
 * the press is there (an announced session, the match neither final nor conceded), records the side of the player who left
 * as conceding. A sentence that makes it conditional on the partner stopping too is not that, and is not pressed: Ann has
 * not stopped. Answers what was done, for the failure to print.
 */
async function deskDoesAsTold(c: Cup, said: string): Promise<string> {
  if (!/Concede it on Team cup\./.test(said)) return "was not told to concede anything";
  const { m, announced } = await club.asItStands(c);
  if (!announced || m.conceded || m.state.status === "final") return "was told to concede it, and Team cup has no press on that match";
  const res = await forfeitMatch(m.id, m.aSideId, m.sides);
  return res.ok ? "recorded Ann & Bea as conceding, as it was told" : `was told to concede it, and the press was refused: ${res.error}`;
}

beforeAll(() => club.openClub(), 120_000);
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("every card is in, then Bea leaves the field, and the desk does what it is told", () => {
  it.each(doors)("Bea is $gone: Ann and Bea hold the point, 1 up", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of ["Ann", "Bea", "Cal", "Dee"] as Who[]) await club.cardIn(c, who, CARDS[who]);
    const before = await club.asItStands(c);
    expect(before.holes, "STAGING: on the cards, with Bea in the field, the Aces are 2 up and the 12th is open").toEqual(TWO_UP_TWELFTH_OPEN);

    const said = await leave(c.p.Bea);
    const did = await deskDoesAsTold(c, said);

    const after = await club.asItStands(c);
    const how = `The desk was told "${said}" and ${did}.`;
    // The absolute row: two holes to one, so 1 UP, one point to nought, and nobody conceded.
    expect(after.point, how).toEqual({ aces: 1, blues: 0, result: "1 UP", status: "final", concededBy: null });
    expect(after.cup, how).toEqual({ aces: 1, blues: 0 });
    expect(after.holes, "nobody plays the 12th for the Aces, so it is the Blues' (Rules 23.4, 3.2b)").toEqual(ONE_UP_AFTER_EIGHTEEN);
  }, 120_000);
});

describe("CONTROL: Bea leaves before the last card is saved", () => {
  it.each(doors)("Bea is $gone, then Dee's card comes in: 1 up to Ann and Bea on the cards, and it cannot be conceded", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of ["Ann", "Bea", "Cal"] as Who[]) await club.cardIn(c, who, CARDS[who]);
    await leave(c.p.Bea);
    await club.cardIn(c, "Dee", CARDS.Dee);

    const worked = await club.asItStands(c);
    expect(worked.holes).toEqual(ONE_UP_AFTER_EIGHTEEN);
    expect(worked.point).toEqual({ aces: 1, blues: 0, result: "1 UP", status: "final", concededBy: null });
    expect(worked.cup).toEqual({ aces: 1, blues: 0 });

    // Decided on its card, so there is nothing left to concede (Rule 3.2b(1)): the action refuses what the screen no longer offers.
    const pressed = await forfeitMatch(worked.m.id, worked.m.aSideId, worked.m.sides);
    expect(pressed.ok, "a concession was taken on a match already won on its card").toBe(false);
    expect(pressed.error).toMatch(/already won on its card/);
    expect((await club.asItStands(c)).point).toEqual(worked.point);
  }, 120_000);
});
