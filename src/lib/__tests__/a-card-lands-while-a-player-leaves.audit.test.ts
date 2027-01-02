import "dotenv/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { ball, cupOnCards, deskDoors, EVERYBODY, holesAre, type Ball, type Who } from "./cup-on-cards";

/**
 * A CARD SAVED WHILE THE DESK TAKES A PLAYER OUT (#1603 step 2; the Principal Engineer's row 10, 2 Jan 2027).
 * Written before the build. A CONTROL: green today, and it must stay green when the leaving press works the match again.
 *
 * The cure reads the match before the player's status is written and works it again afterwards. Another phone's card can land
 * between the two. That card is the later word on the match: it is kept whole, the match it made is not written over with one
 * worked from the card before it, and the next card saved gives the match the Rules give. Nothing is lost.
 *
 * The cup is `cup-on-cards.ts`; gross, scratch, one ball counting.
 *   Ann 3 on the 1st and 2nd, 4 elsewhere, PICKED UP on the 12th.  Bea 5 everywhere, nothing on the 12th.  Cal 4.  Dee 5.
 *   On the cards, Bea in the field: the Aces 2 up, the 12th waiting for her.
 *
 * THE OTHER PHONE: Ann's card again, her 13th corrected from 4 to 3. It lands as the desk's press asks for the tournament's
 * lock: nothing is locked yet, so it waits for nobody (`lands-in-between.ts`), and Bea is still in the field as it is read.
 *   the 13th   Ann 3 v Cal 4   Aces win, whoever is in the field
 *   the 12th   the other phone read Bea in the field (open); with her gone it is the Blues'. Either may be stored until the
 *              next card: never the Aces', and never halved.
 *
 * THEN THE NEXT CARD: Dee's 18th corrected from 5 to 6, which moves no hole (Cal's 4 is the Blues' ball). By hand, Bea gone:
 *   holes 1, 2 and 13 the Aces', the 12th the Blues', fourteen halved. After the 17th the Aces are 2 up with 1 to play:
 *   ACES WIN 2 AND 1.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-card-lands-while-a-player-leaves.audit.test.ts
 */
const TAG = "zz-cup-card-lands";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** The other phone's save, landing once, as the next press asks for the tournament's lock. */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely, takesTheEventLock } = await import("./lands-in-between");
  const client = new Client();
  type Raw = (...args: unknown[]) => Promise<unknown>;
  const inside = (tx: object) =>
    new Proxy(tx, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (key === "$queryRaw") {
          return async (...args: unknown[]) => {
            const run = lands.run;
            if (run && takesTheEventLock("$queryRaw", args)) {
              lands.run = null;
              await landsFreely(run);
              lands.ran += 1;
            }
            return (value as Raw).call(target, ...args);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const open = client.$transaction.bind(client) as unknown as (work: unknown, how?: unknown) => Promise<unknown>;
  const opened = (work: unknown, how?: unknown) =>
    open(typeof work === "function" ? (tx: object) => (work as (t: object) => Promise<unknown>)(inside(tx)) : work, how);
  return {
    prisma: new Proxy(client, {
      get(target, key) {
        if (key === "$transaction") return opened;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  };
});

const { addCupMatch, publishCupLineup } = await import("@/app/actions/cup");
const { removeSignup, saveTeamScorecard } = await import("@/app/actions/tournament");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { cupBoard } = await import("@/lib/services/cup");

/** Fixtures and reads: a plain client. */
const watch = new PrismaClient();
const club = cupOnCards(watch, { addCupMatch, publishCupLineup, saveTeamScorecard, cupBoard }, session, TAG);
const doors = deskDoors({ removeSignup, disqualifyPlayer });

const CARDS: Record<Who, Ball> = { Ann: ball(4, { 1: 3, 2: 3, 12: "P" }), Bea: ball(5, { 12: null }), Cal: ball(4), Dee: ball(5) };
const ANN_AGAIN = ball(4, { 1: 3, 2: 3, 12: "P", 13: 3 });
const DEE_AGAIN = ball(5, { 18: 6 });
const TWELFTH = 11;
const TWO_UP_TWELFTH_OPEN = holesAre("H", { 1: "A", 2: "A", 12: null });
const BEA_GONE = holesAre("H", { 1: "A", 2: "A", 12: "B", 13: "A" });

beforeAll(() => club.openClub(), 120_000);
afterEach(() => {
  lands.run = null;
  lands.ran = 0;
});
afterAll(async () => {
  try {
    await club.cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("row 10: Ann's corrected card lands while the desk takes Bea out", () => {
  it.each(doors)("CONTROL: Bea is $gone: the card is kept, its 13th stands, and the next card gives the Aces 2 and 1", async ({ leave }) => {
    const c = await club.makeCup();
    for (const who of EVERYBODY) await club.cardIn(c, who, CARDS[who]);
    expect((await club.asItStands(c)).holes, "STAGING: the Aces 2 up, the 12th waiting for Bea").toEqual(TWO_UP_TWELFTH_OPEN);

    lands.run = () => club.cardIn(c, "Ann", ANN_AGAIN);
    await leave(c.p.Bea);
    expect(lands.ran, "STAGING: the other phone's card never landed inside the desk's press").toBe(1);

    const anns = await watch.teamScorecard.findFirstOrThrow({ where: { eventId: c.eventId, stageId: c.stageId, playerId: c.p.Ann }, select: { strokes: true } });
    expect(JSON.parse(anns.strokes), "Ann's card is the one the other phone saved").toEqual(ANN_AGAIN.strokes);
    const between = (await club.asItStands(c)).holes;
    expect([null, "B"], "the 12th is open or the Blues', never the Aces' and never halved").toContainEqual(between[TWELFTH]);
    // Every other hole is the later card's: the 13th the Aces', and nothing put back to the match before it.
    expect(between.map((h, i) => (i === TWELFTH ? "B" : h)), "the later card's match was written over").toEqual(BEA_GONE);

    await club.cardIn(c, "Dee", DEE_AGAIN);
    const after = await club.asItStands(c);
    expect(after.holes, "the next card works the match with Bea gone").toEqual(BEA_GONE);
    expect(after.point).toEqual({ aces: 1, blues: 0, result: "2&1", status: "final", concededBy: null });
    expect(after.cup).toEqual({ aces: 1, blues: 0 });
  }, 120_000);
});
