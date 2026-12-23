import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A DISQUALIFIED PLAYER'S BIRDIE WINS NOTHING FROM THE BIRDIE POT, AND THE STAKE STAYS IN IT (23 Dec 2026), on real rows.
 *
 * A player disqualified from the competition has no result in it (Rules 1.3c and 3.3b(3)), and a pot settled off the cards
 * is settled off that same card. The skins hold this twice (`aLeaversCardCounts`); every other pot holds it by one line
 * of `readStrokes` (round-cards.ts), and no test asked it of a pot that is not the skins: that line was taken out, on
 * purpose, and the skins rows stayed green.
 *
 * Four players at $10 in an everyone-in pot, the round closed, so the pot is final. Each figure below is worked from who
 * hands $10 to whom, not from shares of a pot: a player with no birdie counted loses his $10, and the birdies that do
 * count divide those tens equally.
 *
 *                                      Ann     Bea     Cat     Dot
 *   Cat alone has a birdie            - 10    - 10    + 30    - 10     three tens to the one birdie
 *   ... and Cat is disqualified          0       0       0       0     no birdie counts, so nobody has won: four stakes in, four back
 *   Cat and Ann have one each         + 10    - 10    + 10    - 10     two tens, two birdies
 *   ... and Cat is disqualified       + 30    - 10    - 10    - 10     one birdie counts and three tens come to it, Cat's own among them
 *
 * The last line is what says the stake stayed: with Cat's $10 handed back, Ann would be $20 up and Cat level.
 *
 *   npx vitest run --config vitest.audit.config.ts a-disqualified-birdie-wins-no-pot
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session }));

import { PrismaClient } from "@prisma/client";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { moneyFor, roundMoneyFor, sidePotOutcomes } from "@/lib/services/expenses";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-dq-birdie");
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

/** Level fours, with a 3 on the 1st for each of the players named, on a round the organizer has closed. */
async function birdiesBy(...made: Who[]) {
  const e: MoneyEvent = await club.event();
  const stageId = await e.stage();
  for (const w of WHO) await e.card(stageId, e.id[w], made.includes(w) ? [3, ...LEVEL.slice(1)] : LEVEL, { status: "approved" });
  const gameId = await e.game(stageId, "birdies");
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  who.session = { eventId: e.eventId, email: e.email("Host"), name: "zz host", role: "admin", viewRole: "admin", userId: "zz", accountId: "" };

  return {
    /** The settle-up, in cents. */
    nets: async () => {
      const { standing } = await moneyFor(e.eventId, "");
      return Object.fromEntries(WHO.map((w) => [w, standing.find((s) => s.playerId === e.id[w])?.netCents ?? 0]));
    },
    /** What the player's own Money screen says of the day. */
    ownMoney: async (w: Who) => {
      const { rounds, yourTotalCents } = await roundMoneyFor(e.eventId, e.email(w));
      return { final: rounds.map((r) => r.final), yourTotalCents };
    },
    /** The pot as the organizer pays it out. A pot that is not final yet is not there at all. */
    pot: async () => {
      const paid = (await sidePotOutcomes(e.eventId, stageId)).get(gameId);
      return paid && { entrants: paid.entrants, potCents: paid.potCents, catIsIn: paid.entrantIds.includes(e.id.Cat) };
    },
    disqualifyCat: async () => expect(await disqualifyPlayer(e.id.Cat, "zz signed for a lower score")).toMatchObject({ ok: true }),
  };
}

const FOUR_STAKES = { entrants: 4, potCents: 4000, catIsIn: true };

describe("a birdie pot and a player who is then disqualified", () => {
  it("the only birdie of the day is his: it is not counted and wins nothing, and his stake is still one of the four", async () => {
    const day = await birdiesBy("Cat");
    await day.disqualifyCat();
    expect(await day.pot(), "the pot is not final, or his stake has left it").toEqual(FOUR_STAKES);
    expect(await day.nets(), "a disqualified player's birdie took the pot").toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: 0 });
    expect(await day.ownMoney("Cat")).toEqual({ final: [true], yourTotalCents: 0 });
  });

  it("somebody else has a birdie too: hers is the one that counts, and she is paid his stake with the rest", async () => {
    const day = await birdiesBy("Cat", "Ann");
    await day.disqualifyCat();
    expect(await day.pot(), "the pot is not final, or his stake has left it").toEqual(FOUR_STAKES);
    expect(await day.nets(), "a disqualified player's birdie shared the pot").toEqual({ Ann: 3000, Bea: -1000, Cat: -1000, Dot: -1000 });
    expect(await day.ownMoney("Cat")).toEqual({ final: [true], yourTotalCents: -1000 });
  });

  it("CONTROL: the same two days with nobody disqualified, and his birdie is counted", async () => {
    const alone = await birdiesBy("Cat");
    expect(await alone.pot()).toEqual(FOUR_STAKES);
    expect(await alone.nets()).toEqual({ Ann: -1000, Bea: -1000, Cat: 3000, Dot: -1000 });
    expect(await alone.ownMoney("Cat")).toEqual({ final: [true], yourTotalCents: 3000 });
    const both = await birdiesBy("Cat", "Ann");
    expect(await both.pot()).toEqual(FOUR_STAKES);
    expect(await both.nets()).toEqual({ Ann: 1000, Bea: -1000, Cat: 1000, Dot: -1000 });
  });
});
