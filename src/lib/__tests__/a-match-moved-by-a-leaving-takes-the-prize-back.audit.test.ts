import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { ball, cupOnCards, deskDoors, EVERYBODY, holesAre, type Ball, type Cup, type Who } from "./cup-on-cards";

/**
 * A MATCH MOVED BY A LEAVING TAKES BACK THE PRIZE GIVEN ON IT, AND A MATCH THAT DID NOT MOVE TAKES NOTHING BACK
 * (#1603 step 2; the Principal Engineer's row 12, 2 Jan 2027; golf's ruling of 27 Dec 2026, no. 4: "did anything the prize
 * stood on change", never "did the winner change"). Written before the build.
 *
 * The press is the desk's Withdraw, which takes no prize back by itself. (A disqualification confirms every scored prize
 * again whatever the match does, so it cannot tell the two rows apart.) The prizes are written as rows, as
 * `corrected-strokes-take-the-prize-back.audit.test.ts` writes them: a prize for the pairs, which the cards decide, given to
 * Ann; and Nearest the pin, measured with a tape on the day, given to Cal, which no card moves.
 *
 * The cup is `cup-on-cards.ts`; gross, scratch, one ball counting.
 *
 * THE MATCH THAT MOVES (the desk's row): Ann 3 on the 1st and 2nd, 4 elsewhere, PICKED UP on the 12th; Bea 5, nothing on the
 * 12th; Cal 4; Dee 5. Bea in the field: the Aces 2 up, the 12th open. Bea gone: the 12th is the Blues' (Rules 23.4, 3.2b),
 * two holes to one, ACES 1 UP. A stored hole changed, so the pairs' prize goes back to be confirmed. Nearest the pin stays.
 *
 * THE MATCH THAT DOES NOT (golf's Q1): Ann 3 on the first three, 4 to the 16th; Bea 5, Cal 4, Dee 5 to the 16th; nobody played
 * 17 or 18. Three up with two to play: ACES WIN 3 AND 2 before Bea leaves and after. Nothing the prize stood on changed.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-match-moved-by-a-leaving-takes-the-prize-back.audit.test.ts
 */
const TAG = "zz-cup-leaving-prize";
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
const [withdraw] = deskDoors({ removeSignup, disqualifyPlayer });

const PAIRS = "Best pair of the morning";
const MEASURED = "Nearest the pin";
const NOT_PLAYED = { 17: null, 18: null };
const MOVES: Record<Who, Ball> = { Ann: ball(4, { 1: 3, 2: 3, 12: "P" }), Bea: ball(5, { 12: null }), Cal: ball(4), Dee: ball(5) };
const OVER: Record<Who, Ball> = { Ann: ball(4, { 1: 3, 2: 3, 3: 3, ...NOT_PLAYED }), Bea: ball(5, NOT_PLAYED), Cal: ball(4, NOT_PLAYED), Dee: ball(5, NOT_PLAYED) };

/** Every card in, then the two prizes given. */
async function playedAndAwarded(c: Cup, cards: Record<Who, Ball>) {
  for (const who of EVERYBODY) await club.cardIn(c, who, cards[who]);
  await prisma.prize.create({ data: { eventId: c.eventId, position: 0, category: PAIRS, winnerId: c.p.Ann } });
  await prisma.prize.create({ data: { eventId: c.eventId, position: 1, category: MEASURED, winnerId: c.p.Cal } });
}

/** Who holds each prize now. */
async function held(c: Cup) {
  const rows = await prisma.prize.findMany({ where: { eventId: c.eventId }, orderBy: { position: "asc" }, select: { category: true, winnerId: true } });
  return Object.fromEntries(rows.map((r) => [r.category, r.winnerId]));
}

beforeAll(() => club.openClub(), 120_000);
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("row 12: the prizes given on the round, when Bea is withdrawn", () => {
  it("the match moves to 1 up: the pairs' prize goes back to be confirmed, and Nearest the pin stays Cal's", async () => {
    const c = await club.makeCup();
    await playedAndAwarded(c, MOVES);
    expect((await club.asItStands(c)).holes, "STAGING: the Aces 2 up, the 12th waiting for Bea").toEqual(holesAre("H", { 1: "A", 2: "A", 12: null }));

    await withdraw.leave(c.p.Bea);

    expect((await club.asItStands(c)).holes, "the match was not worked again").toEqual(holesAre("H", { 1: "A", 2: "A", 12: "B" }));
    expect(await held(c)).toEqual({ [PAIRS]: null, [MEASURED]: c.p.Cal });
  }, 120_000);

  it("CONTROL: the match was won 3 and 2 and does not move: both prizes stay", async () => {
    const c = await club.makeCup();
    await playedAndAwarded(c, OVER);
    const before = await club.asItStands(c);
    expect(before.point, "STAGING: won 3 and 2").toEqual({ aces: 1, blues: 0, result: "3&2", status: "final", concededBy: null });

    await withdraw.leave(c.p.Bea);

    expect((await club.asItStands(c)).holes).toEqual(before.holes);
    expect(await held(c)).toEqual({ [PAIRS]: c.p.Ann, [MEASURED]: c.p.Cal });
  }, 120_000);
});
