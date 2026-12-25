import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { roundMoneyFor } from "@/lib/services/expenses";
import { holesOf, LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

/**
 * The player's round-by-round money, on real rows OF ITS OWN.
 *
 * Until 25 Dec 2026 each test here took the first tournament it found and returned when there was none. CI's database has
 * none, so all four passed there without checking anything. They now build an invented outing and say what it is worth.
 *
 * THE OUTING: four players, all paid in to a gross skins pot on each of three rounds. Everybody makes 4 on every hole except
 * for the 3s named here, so a skin is won only where one player alone has a 3, and a tied hole carries to the next.
 *
 *   Round 1, $10    Ann a 3 on the 1st, Bea a 3 on the 5th. Every card signed.
 *                   The 1st is Ann's: 1 skin. The 2nd, 3rd and 4th are tied, so the 5th is worth 4, and Bea's.
 *                   Five skins won, so each is worth $2 from every player's $10.
 *   Round 2, $5     Cat a 3 on the 1st, Ann a 3 on the 2nd. Every card signed.
 *                   One skin each, so each is worth $2.50 from every player's $5.
 *   Round 3, $20    Ann a 3 on the 1st. DOT IS STILL OUT, with nine holes in; the other three have signed.
 *                   As it stands Ann holds the only skin, worth $20 from every player. Nothing is decided.
 *
 * WORKED FROM WHO HANDS WHAT TO WHOM (a winner takes the skin's worth from each of the other three), not from shares of a
 * pot, which is how the app does it:
 *
 *   Round 1   Ann takes three $2 for her skin and pays Bea four: down $2. Bea takes twelve $2 and pays Ann one: up $22.
 *             Cat and Dot each pay for all five: down $10.
 *   Round 2   Ann and Cat each take three $2.50 and pay the other one: up $5. Bea and Dot pay for both: down $5.
 *   Together  Ann up $3, Bea up $17, Cat down $5, Dot down $15. Up and down both come to $20.
 *   Round 3   once closed with Dot's back nine blank, Ann takes three $20: up $60, and each of the others down $20.
 *
 *   npx vitest run --config vitest.audit.config.ts round-money.audit
 */
const ROUND_1: Record<Who, number> = { Ann: -200, Bea: 2200, Cat: -1000, Dot: -1000 };
const ROUND_2: Record<Who, number> = { Ann: 500, Bea: -500, Cat: 500, Dot: -500 };
const OUTING: Record<Who, number> = { Ann: 300, Bea: 1700, Cat: -500, Dot: -1500 };

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-round-by-round");

const withThreesOn = (...holes: number[]) => LEVEL.map((s, i) => (holes.includes(i + 1) ? 3 : s));
const NINE_IN = LEVEL.map((s, i) => (i < 9 ? s : null));
const SIGNED = { status: "certified", certifiedBy: "zz marker", certifiedAt: new Date() };

interface Outing {
  e: MoneyEvent;
  first: string;
  second: string;
  /** Dot is still on the course. */
  third: string;
}

async function outing(): Promise<Outing> {
  const e = await club.event();
  const skinsRound = async (buyInCents: number, threes: Partial<Record<Who, number>>, stillOut?: Who) => {
    const stageId = await e.stage();
    await prisma.skinsPot.create({
      data: {
        eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "", buyInCents,
        entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) },
      },
    });
    for (const w of WHO) {
      const three = threes[w];
      if (w === stillOut) await e.card(stageId, e.id[w], NINE_IN, { status: "entered" });
      else await e.card(stageId, e.id[w], three ? withThreesOn(three) : LEVEL, SIGNED);
    }
    return stageId;
  };
  return {
    e,
    first: await skinsRound(1000, { Ann: 1, Bea: 5 }),
    second: await skinsRound(500, { Cat: 1, Ann: 2 }),
    third: await skinsRound(2000, { Ann: 1 }, "Dot"),
  };
}

/** One round's line, as the player with this address is given it. */
async function line(o: Outing, w: Who, stageId: string) {
  const view = await roundMoneyFor(o.e.eventId, o.e.email(w));
  const row = view.rounds.find((r) => r.stageId === stageId);
  if (!row) throw new Error(`${w}'s money has no line for that round`);
  return row;
}

let day: Outing;
beforeAll(async () => {
  await club.open();
  day = await outing();
}, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("what a player is told about the money", () => {
  it("adds the rounds up into the outing total", async () => {
    for (const w of WHO) {
      const view = await roundMoneyFor(day.e.eventId, day.e.email(w));
      const paid = Object.fromEntries(view.rounds.map((r) => [r.stageId, r.yourCents]));
      expect(paid, `${w}'s three rounds`).toEqual({ [day.first]: ROUND_1[w], [day.second]: ROUND_2[w], [day.third]: 0 });
      expect(view.yourTotalCents, `${w}'s outing total`).toBe(OUTING[w]);
      // The two figures on the one screen, whatever they are, agree.
      expect(view.yourTotalCents).toBe(view.rounds.reduce((sum, r) => sum + r.yourCents, 0));
      // And everybody is shown the same outing.
      const standing = Object.fromEntries(view.outingStanding.map((s) => [s.playerId, s.netCents]));
      expect(standing, `the outing as ${w} is shown it`).toEqual(Object.fromEntries(WHO.map((x) => [day.e.id[x], OUTING[x]])));
    }
  });

  it("computes nothing for a round that is still out", async () => {
    /**
     * Not hidden after the fact: not worked out at all, so there is no half-answer to leak. Ann has a skin worth $60.00 to
     * her as the cards stand, and Dot has nine holes left to halve it or win the lot. `settledSoFarCents` is asked as well
     * as the amount: it is the one figure an unfinished round may show, and a pot is never part of it. That the $60.00 is
     * really there to leak is shown below, where the committee closes this same round.
     */
    for (const w of WHO) {
      expect(await line(day, w, day.third), `${w} was given a figure with Dot still out`).toMatchObject({
        final: false,
        holesReturned: 9,
        holeCount: 18,
        settledSoFarCents: 0,
        yourCents: 0,
        standing: [],
      });
      // What he does see: the one pot still being played for, at its price. The two decided ones are not in it.
      const { stake } = await roundMoneyFor(day.e.eventId, day.e.email(w));
      expect(stake, `${w}'s stake still to play for`).toEqual({ games: 1, cents: 2000 });
    }
  });

  it("only reports a round as final for a reason it can name", async () => {
    /**
     * The reasons, each beside the same round one step short of it:
     *
     *   every hole of every card is in     Round 1; Round 3 has nine of the eighteen
     *   every match is over                one over at 5&4 and one still dormie, then both
     *   the committee closed the round     Round 3, closed and then opened again
     *   the tournament is completed        Round 3
     *
     * A match is over when a side leads by more holes than remain (Rule 3.2a): 5 up with four to play is, 1 up with one to
     * play is not. `round-finality.audit.test.ts` owns the match rule in full.
     */
    const o = await outing();
    const { e } = o;
    expect(await line(o, "Ann", o.first), "every card is in").toMatchObject({ final: true, holesReturned: 18, matchesTotal: 0 });
    expect(await line(o, "Ann", o.third), "Dot has nine holes left").toMatchObject({ final: false, holesReturned: 9, matchesTotal: 0 });

    const matches = await e.singles([
      ["Ann", "Bea", "AAAAAHHHHHHHHH...."],
      ["Cat", "Dot", "AHHHHHHHHHHHHHHHH."],
    ]);
    expect(await line(o, "Ann", matches.stageId), "one match is on the 18th tee").toMatchObject({ final: false, matchesOver: 1, matchesTotal: 2 });
    await prisma.match.update({ where: { id: matches.matchIds[1] }, data: { holes: holesOf("AHHHHHHHHHHHHHHHHH") } });
    expect(await line(o, "Ann", matches.stageId), "both matches are over").toMatchObject({ final: true, matchesOver: 2, matchesTotal: 2 });

    const close = (closedAt: Date | null) => prisma.stage.update({ where: { id: o.third }, data: { closedAt } });
    await close(new Date());
    expect(await line(o, "Ann", o.third), "the committee closed it, so Ann's skin is paid").toMatchObject({ final: true, holesReturned: 9, yourCents: 6000 });
    expect(await line(o, "Dot", o.third)).toMatchObject({ final: true, yourCents: -2000 });
    await close(null);
    expect(await line(o, "Ann", o.third), "opened again, with Dot still out").toMatchObject({ final: false, yourCents: 0 });

    await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed" } });
    expect(await line(o, "Ann", o.third), "the tournament is completed").toMatchObject({ final: true, holesReturned: 9, yourCents: 6000 });
  });

  it("gives a stranger nothing rather than an empty-looking sheet", async () => {
    // Dot has no address on file, as a guest often has none, and he is $15.00 down.
    const { e } = await outing();
    await prisma.player.update({ where: { id: e.id.Dot }, data: { email: "" } });
    const elsewhere = await club.event();

    const strangers: Array<[string, string]> = [
      ["an address nobody here has", "nobody@example.invalid"],
      ["a player in another of the club's tournaments", elsewhere.email("Ann")],
      ["no address at all, which is not Dot's", ""],
    ];
    for (const [who, address] of strangers) {
      const view = await roundMoneyFor(e.eventId, address);
      // An empty id is what sends him off the Money screen; a sheet of zeroes would read as his own.
      expect(view.playerId, `${who} was taken for a player here`).toBe("");
      expect(view.yourTotalCents, who).toBe(0);
      expect(view.stake, who).toEqual({ games: 0, cents: 0 });
      expect(view.rounds.map((r) => r.yourCents), who).toEqual([0, 0, 0]);
    }

    // CONTROL: there was money here to be given away, Dot's with the rest, and a player is still found by his own address.
    const ann = await roundMoneyFor(e.eventId, e.email("Ann"));
    expect(ann).toMatchObject({ playerId: e.id.Ann, yourTotalCents: OUTING.Ann });
    expect(ann.outingStanding.find((s) => s.playerId === e.id.Dot)?.netCents).toBe(OUTING.Dot);
  });
});
