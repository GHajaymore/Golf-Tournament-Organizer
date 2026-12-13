import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A CONTEST OR POT WINNER WHO IS THEN DISQUALIFIED (G3; Golf Product Lead, 13 Dec 2026). Real presses on real rows.
 *
 * He has no result in the competition (Rule 1.3c), and nearest the pin is the Committee's own term (Committee Procedures,
 * 5A), so the app takes his name off what was measured and names nobody. Four players at $10, so a pot of $40, worked by
 * hand:
 *
 *   Ann named, the round closed      Ann + $30, the others - $10 each
 *   Ann disqualified                 nobody is paid or charged, and the settle-up waits
 *   Bea named                        Bea + $30 (40 less her own 10); Ann, Cat and Dot - $10: Ann's stake stayed in
 *   Cat disqualified instead         the tape has not moved: Ann keeps it, and Cat's stake stays in
 *
 *   npx vitest run --config vitest.audit.config.ts a-disqualified-winner-is-confirmed-again
 */
const who = vi.hoisted(() => ({ session: null as Record<string, string> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

import { disqualifyPlayer, reinstatePlayer } from "@/app/actions/disqualify";
import { setContestWinners } from "@/app/actions/contests";
import { contestsToConfirmAgain, measuredHeldBy, prizesToConfirmAgain } from "@/lib/services/confirm-again";
import { eventNextForMany } from "@/lib/services/event-next";
import { moneyFor } from "@/lib/services/expenses";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-dq-winner";
const club = moneyClub(prisma, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const PIN = "Nearest the pin";
const was = (w: Who, cause: string) => `Was ${TAG} ${w} until a player was ${cause}. Confirm the winner again.`;

/** A round all four have played, closed, with Ann the recorded winner of the everyone-in pot and of the prize line beside it. */
async function annWon() {
  const e: MoneyEvent = await club.event();
  who.session = { eventId: e.eventId, email: e.email("Host"), name: `${TAG} host`, role: "admin", viewRole: "admin", userId: "zz", accountId: "" };
  const stageId = await e.stage();
  for (const w of WHO) await e.card(stageId, e.id[w], LEVEL, { status: "approved" });
  const pot = (
    await prisma.contest.create({
      data: { eventId: e.eventId, stageId, name: PIN, kind: "closest-pin", buyInCents: 1000, entryMode: "opt-out", entrants: { create: [{ playerId: e.id.Ann, won: true }] } },
    })
  ).id;
  const prize = (await prisma.prize.create({ data: { eventId: e.eventId, position: 1, category: PIN, amount: 50, winnerId: e.id.Ann } })).id;
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });

  const money = () => moneyFor(e.eventId, "");
  const nets = async () => {
    const { standing } = await money();
    return Object.fromEntries(WHO.map((w) => [w, standing.find((s) => s.playerId === e.id[w])?.netCents ?? 0]));
  };
  const winners = async () => (await prisma.contestEntry.findMany({ where: { contestId: pot, won: true } })).map((r) => r.playerId);
  const prizeNote = async () => (await prizesToConfirmAgain(e.eventId, await prisma.prize.findMany({ where: { eventId: e.eventId } }))).get(prize);
  const job = async () => (await eventNextForMany([e.eventId], "2026-12-13")).get(e.eventId)!.job;
  return { e, pot, prize, money, nets, winners, prizeNote, job, note: async () => (await contestsToConfirmAgain(e.eventId)).get(pot) };
}
const SQUARE = { Ann: 0, Bea: 0, Cat: 0, Dot: 0 };
const ANN = { Ann: 3000, Bea: -1000, Cat: -1000, Dot: -1000 };
const BEA = { Ann: -1000, Bea: 3000, Cat: -1000, Dot: -1000 };

describe("G3: a disqualified player's contest, pot and measured prize", () => {
  it("his own disqualification empties both, the pot waits whole, and the Committee's next name is paid by all four", async () => {
    const f = await annWon();
    expect(await f.nets(), "CONTROL: before it").toEqual(ANN);
    expect((await measuredHeldBy(f.e.eventId)).get(f.e.id.Ann)).toEqual([{ what: PIN, pot: false }, { what: PIN, pot: true }]);

    expect(await disqualifyPlayer(f.e.id.Ann, "zz signed for a lower score")).toMatchObject({ ok: true });
    expect(await f.winners()).toEqual([]);
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: f.prize } })).winnerId).toBeNull();
    expect([await f.note(), await f.prizeNote()]).toEqual([was("Ann", "disqualified"), was("Ann", "disqualified")]);
    expect(await f.nets(), "nobody owes it").toEqual(SQUARE);
    const view = await f.money();
    expect(view.contests[0]).toMatchObject({ state: "confirm-again", potCents: 4000, entrants: 4 });
    expect(view.waitingContests).toEqual([PIN]);
    expect(await f.job()).toMatchObject({ key: "confirm-winner", action: "Confirm the winner again" });

    expect(await setContestWinners(f.pot, [f.e.id.Bea])).toEqual({ ok: true });
    expect(await f.nets()).toEqual(BEA);
    expect(await f.note()).toBeUndefined();
  });

  it("another player's disqualification moves no tape, and his stake stays in", async () => {
    const f = await annWon();
    expect(await disqualifyPlayer(f.e.id.Cat, "zz wrong ball")).toMatchObject({ ok: true });
    expect(await f.winners()).toEqual([f.e.id.Ann]);
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: f.prize } })).winnerId).toBe(f.e.id.Ann);
    expect(await f.note()).toBeUndefined();
    expect(await f.nets()).toEqual(ANN);
  });

  it("reinstated, he is not put back: what Bea was given meanwhile is asked again", async () => {
    const f = await annWon();
    await disqualifyPlayer(f.e.id.Ann, "zz signed for a lower score");
    await setContestWinners(f.pot, [f.e.id.Bea]);
    expect(await reinstatePlayer(f.e.id.Ann)).toEqual({ ok: true });
    expect(await f.winners(), "neither Ann nor Bea").toEqual([]);
    expect(await f.note()).toBe(was("Bea", "reinstated"));
    // The prize line was never given to anybody else: it stays as it stood, and Ann is not put back on it.
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: f.prize } })).winnerId).toBeNull();
    expect(await f.prizeNote()).toBe(was("Ann", "disqualified"));
    expect(await f.nets()).toEqual(SQUARE);
  });

  it("the Committee may name him again, on the record, and may say nobody won it", async () => {
    const f = await annWon();
    await disqualifyPlayer(f.e.id.Ann, "zz signed for a lower score");
    expect(await setContestWinners(f.pot, [f.e.id.Ann])).toEqual({ ok: true });
    expect(await f.nets()).toEqual(ANN);
    const said = async () => (await prisma.auditLog.findFirstOrThrow({ where: { eventId: f.e.eventId, action: "contest.winners" }, orderBy: { createdAt: "desc" } })).detail;
    expect(await said()).toBe(`${PIN}: 1 winner(s). Confirmed after the disqualification: ${TAG} Ann`);

    const g = await annWon();
    await disqualifyPlayer(g.e.id.Ann, "zz signed for a lower score");
    await setContestWinners(g.pot, []);
    const view = await g.money();
    expect(view.contests[0].state, "said, so every stake goes back").toBe("nobody-won");
    expect(view.waitingContests).toEqual([]);
    expect(await g.nets()).toEqual(SQUARE);
  });
});

describe("G3: his skins are worked again from the cards without his", () => {
  it("Ann's two go to the sole next best, his stake stays in, one line says so, and they come back with him", async () => {
    const e = await club.event();
    who.session = { eventId: e.eventId, email: e.email("Host"), name: `${TAG} host`, role: "admin", viewRole: "admin", userId: "zz", accountId: "" };
    const stageId = await e.stage();
    const from = (first: number, second: number) => [first, second, ...LEVEL.slice(2)];
    // The 1st: Ann 2, then Bea alone on 3. The 2nd: Ann 2, then Cat alone on 3. Every other hole is halved in 4.
    for (const [w, c] of [["Ann", from(2, 2)], ["Bea", from(3, 4)], ["Cat", from(4, 3)], ["Dot", from(4, 4)]] as const) await e.card(stageId, e.id[w], c, { status: "approved" });
    await prisma.skinsPot.create({ data: { eventId: e.eventId, stageId, buyInCents: 1000, net: false, scope: "full", entrants: { create: WHO.map((w) => ({ playerId: e.id[w] })) } } });
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const nets = async () => {
      const { standing } = await moneyFor(e.eventId, "");
      return Object.fromEntries(WHO.map((w) => [w, standing.find((s) => s.playerId === e.id[w])?.netCents ?? 0]));
    };
    // A skins pot is entered by paying in, so the four $10 are cash in it already: whoever wins is owed from it, and nobody else owes.
    const ALL_ANNS = { Ann: 4000, Bea: 0, Cat: 0, Dot: 0 };
    expect(await nets(), "two skins, both Ann's: the $40").toEqual(ALL_ANNS);
    await disqualifyPlayer(e.id.Ann, "zz signed for a lower score");
    // One skin each to Bea and Cat: half of a pot that is still $40, so Ann's $10 has stayed in it and is not handed back.
    expect(await nets()).toEqual({ Ann: 0, Bea: 2000, Cat: 2000, Dot: 0 });
    const lines = await prisma.auditLog.findMany({ where: { eventId: e.eventId, action: "skins.worked-again" } });
    expect(lines.map((l) => l.detail)).toEqual([`Skins worked again without ${TAG} Ann's card. His stake stays in.`]);
    await reinstatePlayer(e.id.Ann);
    expect(await nets()).toEqual(ALL_ANNS);
  });
});
