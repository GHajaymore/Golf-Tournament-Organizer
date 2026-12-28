import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A STAKE IS TAKEN ONLY FROM A PLAYER WHO IS IN THE FIELD (Test Engineer, 28 Dec 2026; written before the build).
 *
 * Somebody who leaves before play is out of the sweep, and money already handed over goes back to them. So "the cash is in"
 * is said only of a player still in the field, at each of the three doors that say it: a side game, a skins game, a contest.
 * Handing a stake back stays open for a player who has left: that is the record of money returned.
 *
 * Each game is $10 a head. Dot paid and then left; Cat and Bea put their names down, and Cat then left.
 *   Stakes on record before any press: one (Dot's). After a press for Cat: still one. After a press for Bea: two.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-stake-is-taken-from-somebody-in-the-field.audit.test.ts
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
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { confirmSideGameEntry } from "@/app/actions/side-games";
import { confirmSkinsEntry } from "@/app/actions/skins";
import { confirmContestEntry, setContestEntrants } from "@/app/actions/contests";
import { moneyClub, WHO, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-stake-field";
const club = moneyClub(prisma, TAG);
const SECRETARY = `${TAG}.secretary@example.invalid`;
const FRIENDS = "zz friends";
/** The Golf Product Lead's sentence of 28 Dec 2026, one for all three doors. */
const NOT_IN_THE_FIELD = "They are no longer in this tournament's field, so no stake is taken from them.";

async function dropUsers() {
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

async function signIn(eventId: string, email: string) {
  const { id } = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, name: `${TAG} person`, password: "x:unusable", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  jar.clear();
  await createSession(id);
  await setActiveEvent(eventId);
}

type Store = "side game" | "skins game" | "contest";
const STORES: readonly Store[] = ["side game", "skins game", "contest"];

interface Round {
  e: MoneyEvent;
  stageId: string;
  /** The row id of the side game or the contest; the skins game is found by its round. */
  gameId: string;
}

/** One game of the kind, $10 a head, in the field's name or under `key`: Dot has paid, Cat and Bea have put their names down. */
async function aGame(store: Store, key = ""): Promise<Round> {
  const e = await club.event();
  const stageId = await e.stage();
  await prisma.account.create({ data: { eventId: e.eventId, email: SECRETARY, name: `${TAG} secretary`, role: "admin" } });
  for (const w of WHO) await prisma.account.create({ data: { eventId: e.eventId, email: e.email(w), name: `${TAG} ${w}`, role: "player" } });
  const rows = [
    { playerId: e.id.Dot, confirmed: true },
    { playerId: e.id.Cat, confirmed: false },
    { playerId: e.id.Bea, confirmed: false },
    // Under a name of the players' own, Ann's stake is what lets her run the game.
    ...(key ? [{ playerId: e.id.Ann, confirmed: true }] : []),
  ];
  let gameId = "";
  if (store === "side game") {
    gameId = await e.game(stageId, "birdies", { entryMode: "opt-in", groupKey: key, entrants: { create: rows } });
  } else if (store === "skins game") {
    gameId = (
      await prisma.skinsPot.create({
        data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey: key, buyInCents: 1000, entrants: { create: rows } },
        select: { id: true },
      })
    ).id;
  } else {
    gameId = (
      await prisma.contest.create({
        data: { eventId: e.eventId, name: `${TAG} nearest the pin`, kind: "closest-pin", buyInCents: 1000, entryMode: "opt-in", entrants: { create: rows } },
        select: { id: true },
      })
    ).id;
  }
  // Cat and Dot leave the field after their rows were written.
  await prisma.player.updateMany({ where: { id: { in: [e.id.Cat, e.id.Dot] } }, data: { status: "withdrawn" } });
  return { e, stageId, gameId };
}

/** "The cash is in" (or handed back) for one player, at the kind's own door. */
async function press(store: Store, r: Round, playerId: string, paid: boolean, key = ""): Promise<{ ok: boolean; error?: string }> {
  if (store === "side game") return confirmSideGameEntry(r.gameId, playerId, paid);
  if (store === "skins game") return confirmSkinsEntry(r.stageId, false, "full", key, playerId, paid);
  return confirmContestEntry(r.gameId, playerId, paid);
}

/** Who is on record as having paid, by player id. */
async function paid(store: Store, r: Round): Promise<string[]> {
  const where = { confirmed: true };
  const rows =
    store === "side game"
      ? await prisma.sideGameEntry.findMany({ where: { ...where, sideGameId: r.gameId }, select: { playerId: true } })
      : store === "skins game"
        ? await prisma.skinsEntry.findMany({ where: { ...where, potId: r.gameId }, select: { playerId: true } })
        : await prisma.contestEntry.findMany({ where: { ...where, contestId: r.gameId }, select: { playerId: true } });
  return rows.map((row) => row.playerId).sort();
}

beforeAll(async () => {
  await club.open();
  await dropUsers();
}, 60_000);

afterAll(async () => {
  try {
    await club.scrub();
    await dropUsers();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe.each(STORES)("the cash is in, said by the desk on a %s", (store) => {
  it("for Cat, who put her name down and then left the field: refused in words, her name still unpaid, one stake on record as before", async () => {
    const r = await aGame(store);
    await signIn(r.e.eventId, SECRETARY);
    expect(await paid(store, r), "fixture: Dot's is the one stake on record").toEqual([r.e.id.Dot]);
    expect(await press(store, r, r.e.id.Cat, true)).toEqual({ ok: false, error: NOT_IN_THE_FIELD });
    expect(await paid(store, r)).toEqual([r.e.id.Dot]);
  });

  it("CONTROL: for Bea, who put her name down and is in the field: taken, two stakes on record", async () => {
    const r = await aGame(store);
    await signIn(r.e.eventId, SECRETARY);
    expect(await press(store, r, r.e.id.Bea, true)).toMatchObject({ ok: true });
    expect(await paid(store, r)).toEqual([r.e.id.Bea, r.e.id.Dot].sort());
  });

  it("CONTROL: Dot paid and then left: handing her stake back is taken, and no stake is left on record", async () => {
    const r = await aGame(store);
    await signIn(r.e.eventId, SECRETARY);
    expect(await press(store, r, r.e.id.Dot, false)).toMatchObject({ ok: true });
    expect(await paid(store, r)).toEqual([]);
  });
});

describe.each(["side game", "skins game"] as const)("the cash is in, said by a player in a %s of the players' own", (store) => {
  it("Ann, who has paid into it, for Cat who left the field: refused in the same words, Cat's name still unpaid", async () => {
    const r = await aGame(store, FRIENDS);
    await signIn(r.e.eventId, r.e.email("Ann"));
    expect(await press(store, r, r.e.id.Cat, true, FRIENDS)).toEqual({ ok: false, error: NOT_IN_THE_FIELD });
    expect(await paid(store, r)).toEqual([r.e.id.Ann, r.e.id.Dot].sort());
  });

  it("CONTROL: Ann for Bea, who is in the field: taken", async () => {
    const r = await aGame(store, FRIENDS);
    await signIn(r.e.eventId, r.e.email("Ann"));
    expect(await press(store, r, r.e.id.Bea, true, FRIENDS)).toMatchObject({ ok: true });
    expect(await paid(store, r)).toEqual([r.e.id.Ann, r.e.id.Bea, r.e.id.Dot].sort());
  });
});

describe("who is in, saved by the desk on a contest", () => {
  it("Cat, withdrawn, ticked in beside Bea: answered in the same words, and nothing of the press is written", async () => {
    const r = await aGame("contest");
    await signIn(r.e.eventId, SECRETARY);
    expect(await setContestEntrants(r.gameId, [r.e.id.Dot, r.e.id.Bea, r.e.id.Cat])).toEqual({ ok: false, error: NOT_IN_THE_FIELD });
    expect(await paid("contest", r), "Bea's tick was written by a press that was refused").toEqual([r.e.id.Dot]);
  });

  it("CONTROL: Dot paid and then left, and Bea is ticked in: taken, Dot's stake stays and Bea's is in", async () => {
    const r = await aGame("contest");
    await signIn(r.e.eventId, SECRETARY);
    expect(await setContestEntrants(r.gameId, [r.e.id.Dot, r.e.id.Bea])).toMatchObject({ ok: true });
    expect(await paid("contest", r)).toEqual([r.e.id.Bea, r.e.id.Dot].sort());
  });

  it("CONTROL: the same two, from a desk whose list was drawn before Dot's stake was in: taken, both stakes on record", async () => {
    const r = await aGame("contest");
    await signIn(r.e.eventId, SECRETARY);
    expect(await setContestEntrants(r.gameId, [r.e.id.Dot, r.e.id.Bea], { saw: { playerIds: [] } })).toMatchObject({ ok: true });
    expect(await paid("contest", r)).toEqual([r.e.id.Bea, r.e.id.Dot].sort());
  });
});
