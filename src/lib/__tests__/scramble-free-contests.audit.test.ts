import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A FREE CLOSEST TO THE PIN ON A SCRAMBLE, WON BY A PLAYER; A STAKED ONE REFUSED, AND READ AS NOTHING AT THE SINK (P42).
 *
 * Driven through the real action as the organizer presses it, and through the
 * real money readers against real rows:
 *
 *   addContest, free, on the Texas Scramble round      → allowed, stored at 0
 *   addContest, 5.00 a head, on the same round        → refused in words, nothing written
 *   addContest, 5.00 a head, on the medal round       → allowed (the control)
 *   the winner is a SIDE's id                          → nobody is recorded; the board names nobody
 *   the winner is a player                             → recorded; the board names that player
 *   a 5.00 contest that reached the scramble round
 *     anyway (seeded, as a format changed after it)    → the ledger pays and charges nobody,
 *                                                        the player's list shows it free, and
 *                                                        it is no exposure on the round
 *   the same round turned back into stroke play        → the same rows settle 5.00 each way
 *                                                        (the control: the sink, not the rows)
 *
 * TourneyHQ records money; it never moves it.
 *
 *   npx vitest run --config vitest.audit.config.ts scramble-free-contests
 */

const jar = vi.hoisted(() => new Map<string, string>());

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addContest, setContestWinners } from "@/app/actions/contests";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { contestBoard } from "@/lib/services/contest-board";

const prisma = new PrismaClient();
const TAG = "zz-audit-p42";
const mail = (who: string) => `${TAG}-${who}@example.invalid`;

let eventId = "";
let scrambleId = "";
let medalId = "";
let sideId = "";
const player: Record<"ash" | "birch" | "cedar" | "damson", string> = { ash: "", birch: "", cedar: "", damson: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} society day`,
      organizationId: org.id,
      status: "live",
      launchedAt: new Date(),
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-share-${process.pid}`,
      registrationToken: `${TAG}-reg-${process.pid}`,
    },
    select: { id: true },
  });
  eventId = ev.id;
  scrambleId = (
    await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Texas Scramble", holes: 18 }, select: { id: true } })
  ).id;
  medalId = (
    await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18 }, select: { id: true } })
  ).id;
  const names = { ash: "Ash Quillon", birch: "Birch Quillon", cedar: "Cedar Quillon", damson: "Damson Quillon" } as const;
  let seed = 1;
  for (const key of Object.keys(names) as Array<keyof typeof names>) {
    player[key] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${names[key]}`, email: mail(key), seed: seed++, status: "confirmed", handicap: 10 },
        select: { id: true },
      })
    ).id;
  }
  // The side the four play in: a Team, never a Player.
  sideId = (await prisma.team.create({ data: { eventId, stageId: scrambleId, name: `${TAG} Eagles`, seed: 1 }, select: { id: true } })).id;

  const user = await prisma.user.create({
    data: { email: mail("admin"), name: `${TAG} Admin`, password: "x:unusable", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  await prisma.account.create({ data: { eventId, name: `${TAG} Admin`, email: mail("admin"), role: "admin" } });
  await createSession(user.id);
  await setActiveEvent(eventId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const contestsNamed = (name: string) => prisma.contest.findMany({ where: { eventId, name } });

describe("P42: a contest on a shared-ball round is free, won by a player, and never settles a stake", () => {
  let freeKp = "";

  it("ALLOW: the organizer adds a FREE closest to the pin on the scramble round", async () => {
    const r = await addContest({ kind: "closest-pin", name: `${TAG} KP`, buyInCents: 0, stageId: scrambleId, hole: 7 });
    expect(r).toMatchObject({ ok: true });
    const [row] = await contestsNamed(`${TAG} KP`);
    expect(row).toMatchObject({ stageId: scrambleId, kind: "closest-pin", hole: 7, buyInCents: 0 });
    freeKp = row.id;
  });

  it("ALLOW: a free long drive too", async () => {
    expect(await addContest({ kind: "long-drive", name: `${TAG} drive`, buyInCents: 0, stageId: scrambleId, hole: 12 })).toMatchObject({ ok: true });
    expect(await contestsNamed(`${TAG} drive`)).toHaveLength(1);
  });

  it("REFUSE: a STAKED one on the scramble round is refused in words, and nothing is written", async () => {
    const r = await addContest({ kind: "closest-pin", name: `${TAG} KP paid`, buyInCents: 500, stageId: scrambleId, hole: 3 });
    expect(r.ok).toBe(false);
    expect(r.error).toContain("Texas Scramble is played with one ball per side");
    expect(r.error).toContain("can only be free");
    expect(await contestsNamed(`${TAG} KP paid`), "a refused stake was stored").toHaveLength(0);
  });

  it("CONTROL: the same stake on the medal round, where everyone plays their own ball, is taken", async () => {
    expect(await addContest({ kind: "closest-pin", name: `${TAG} KP medal`, buyInCents: 500, stageId: medalId, hole: 3 })).toMatchObject({ ok: true });
    const [row] = await contestsNamed(`${TAG} KP medal`);
    expect(row.buyInCents).toBe(500);
  });

  it("the winner is never the side: a side's id names nobody", async () => {
    expect(await setContestWinners(freeKp, [sideId])).toMatchObject({ ok: true });
    const won = await prisma.contestEntry.findMany({ where: { contestId: freeKp, won: true } });
    expect(won, "a side was recorded as the winner of a closest to the pin").toEqual([]);
    const board = await contestBoard(eventId, scrambleId);
    const line = board.lines.find((l) => l.id === freeKp);
    expect(line?.winners).toEqual([]);
  });

  it("the winner is the PLAYER who hit the shot, and the board names that player", async () => {
    expect(await setContestWinners(freeKp, [player.birch])).toMatchObject({ ok: true });
    const won = await prisma.contestEntry.findMany({ where: { contestId: freeKp, won: true }, select: { playerId: true } });
    expect(won.map((w) => w.playerId)).toEqual([player.birch]);
    const board = await contestBoard(eventId, scrambleId);
    const line = board.lines.find((l) => l.id === freeKp);
    // The mark holds a digit, so `contestTitle` leaves the hole off the organizer's own name.
    expect(line?.title).toBe(`${TAG} KP`);
    expect(line?.winners).toEqual([`${TAG} Birch Quillon`]);
    expect(line?.winners.join(" ")).not.toContain("Eagles");
  });

  it("a free contest moves no money: nobody is up or down for winning it", async () => {
    const view = await moneyFor(eventId, mail("birch"));
    expect(view.gamesCents).toBe(0);
    const kp = view.contests.find((c) => c.id === freeKp);
    expect(kp).toMatchObject({ buyInCents: 0, potCents: 0, decided: true });
  });

  describe("THE SINK: a stake that reached the scramble round anyway", () => {
    let staked = "";
    let open = "";

    beforeAll(async () => {
      // Not through the action, which refuses it: this is the row a round
      // whose format was changed after the stake was set leaves behind.
      staked = (
        await prisma.contest.create({
          data: {
            eventId,
            stageId: scrambleId,
            kind: "long-drive",
            name: `${TAG} legacy drive`,
            buyInCents: 500,
            createdBy: "zz",
            entrants: { create: [{ playerId: player.ash, won: true }, { playerId: player.cedar }] },
          },
          select: { id: true },
        })
      ).id;
      // And one still being played for, so the round has exposure to show.
      open = (
        await prisma.contest.create({
          data: {
            eventId,
            stageId: scrambleId,
            kind: "closest-pin",
            name: `${TAG} legacy KP`,
            hole: 16,
            buyInCents: 500,
            createdBy: "zz",
            entrants: { create: [{ playerId: player.damson }, { playerId: player.cedar }] },
          },
          select: { id: true },
        })
      ).id;
    });

    afterAll(async () => {
      await prisma.stage.update({ where: { id: scrambleId }, data: { format: "Texas Scramble" } });
    });

    it("the ledger pays the winner nothing and charges the loser nothing", async () => {
      expect((await moneyFor(eventId, mail("ash"))).gamesCents, "the sink settled a stake on a shared-ball round (winner)").toBe(0);
      expect((await moneyFor(eventId, mail("cedar"))).gamesCents, "the sink settled a stake on a shared-ball round (loser)").toBe(0);
    });

    it("the player's list shows it free, the same as the ledger", async () => {
      const view = await moneyFor(eventId, mail("cedar"));
      expect(view.contests.find((c) => c.id === staked)).toMatchObject({ buyInCents: 0, potCents: 0, yourCents: 0 });
      expect(view.contests.find((c) => c.id === open)).toMatchObject({ buyInCents: 0, potCents: 0 });
    });

    it("an undecided one is no exposure on the round", async () => {
      const round = await roundMoneyFor(eventId, mail("damson"));
      expect(round.stake).toEqual({ games: 0, cents: 0 });
    });

    it("CONTROL: the same rows on a round where everyone plays their own ball settle 5.00 each way, and are exposure", async () => {
      await prisma.stage.update({ where: { id: scrambleId }, data: { format: "Stroke Play" } });
      expect((await moneyFor(eventId, mail("ash"))).gamesCents).toBe(500);
      expect((await moneyFor(eventId, mail("cedar"))).gamesCents).toBe(-500);
      const view = await moneyFor(eventId, mail("cedar"));
      expect(view.contests.find((c) => c.id === staked)).toMatchObject({ buyInCents: 500, potCents: 1000 });
      const round = await roundMoneyFor(eventId, mail("damson"));
      expect(round.stake).toEqual({ games: 1, cents: 500 });
    });
  });
});
