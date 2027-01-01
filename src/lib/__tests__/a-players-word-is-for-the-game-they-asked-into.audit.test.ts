import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PLAYER IS NAMED INTO A GAME ON THEIR OWN WORD FOR THAT GAME (Test Engineer, 28 Dec 2026; written before the build).
 *
 * Under a name the players gave their games ("zz friends", no group on the tee sheet), a player names somebody else into a game
 * only where that person has put their own name down ON THAT GAME, or already has a stake paid under the name. A name put down
 * on one game is a word about that game, and "I am out" is a word about nothing.
 *
 * Under the name: game A, $10 a head. Ann and Bea have paid into it, Cat has put her name down on it and has not paid, and (side
 * games only) Dot has said she is out of it. Game B is another game under the same name.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-players-word-is-for-the-game-they-asked-into.audit.test.ts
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
import { saveSideGame, setSideGameEntrants } from "@/app/actions/side-games";
import { saveSkinsPot, setSkinsEntrants } from "@/app/actions/skins";
import { notAskedYet } from "@/lib/domain/game-press";
import { moneyClub, WHO, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-own-word";
const club = moneyClub(prisma, TAG);
const FRIENDS = "zz friends";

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

type Store = "side" | "skins";
interface Round {
  e: MoneyEvent;
  stageId: string;
  /** Game A's row. */
  a: string;
  /** Game B's row, where the fixture made one with Ann's stake in it. */
  b: string;
}

/**
 * Game A under the name, and Ann signed in. Side games: A is the birdie game and B the low gross. Skins: A is the gross game and
 * B the net one. `withB`: B stands already, with Ann's stake in it.
 */
async function games(store: Store, withB = false): Promise<Round> {
  const e = await club.event();
  await prisma.player.updateMany({ where: { eventId: e.eventId }, data: { handicap: 10 } });
  const stageId = await e.stage();
  for (const w of WHO) await prisma.account.create({ data: { eventId: e.eventId, email: e.email(w), name: `${TAG} ${w}`, role: "player" } });
  const inA = [
    { playerId: e.id.Ann, confirmed: true },
    { playerId: e.id.Bea, confirmed: true },
    { playerId: e.id.Cat, confirmed: false },
  ];
  const inB = [{ playerId: e.id.Ann, confirmed: true }];
  let a = "";
  let b = "";
  if (store === "side") {
    a = await e.game(stageId, "birdies", { entryMode: "opt-in", groupKey: FRIENDS, entrants: { create: [...inA, { playerId: e.id.Dot, confirmed: false, excluded: true }] } });
    if (withB) b = await e.game(stageId, "low-gross", { entryMode: "opt-in", groupKey: FRIENDS, entrants: { create: inB } });
  } else {
    const pot = (net: boolean, rows: typeof inA) =>
      prisma.skinsPot.create({ data: { eventId: e.eventId, stageId, net, scope: "full", groupKey: FRIENDS, buyInCents: 1000, entrants: { create: rows } }, select: { id: true } });
    a = (await pot(false, inA)).id;
    if (withB) b = (await pot(true, inB)).id;
  }
  await signIn(e.eventId, e.email("Ann"));
  return { e, stageId, a, b };
}

/** Ann starts game B under the name, with these people in it. */
const startB = (store: Store, r: Round, playerIds: string[]): Promise<{ ok: boolean; error?: string }> =>
  store === "side"
    ? saveSideGame(r.stageId, "low-gross", 500, FRIENDS, undefined, { start: { playerIds } })
    : saveSkinsPot(r.stageId, { buyInCents: 500, net: true, scope: "full", groupKey: FRIENDS, start: { playerIds } });

/** Ann ticks these people as in, on game A or game B. */
const tick = (store: Store, r: Round, game: "a" | "b", playerIds: string[]): Promise<{ ok: boolean; error?: string }> =>
  store === "side" ? setSideGameEntrants(r[game], playerIds) : setSkinsEntrants(r.stageId, game === "b", "full", playerIds, FRIENDS);

/** Every row on a game, by player: "paid", "asked" or "out". */
async function rowsOn(store: Store, gameId: string): Promise<Record<string, string>> {
  if (!gameId) return {};
  const rows =
    store === "side"
      ? await prisma.sideGameEntry.findMany({ where: { sideGameId: gameId }, select: { playerId: true, confirmed: true, excluded: true } })
      : (await prisma.skinsEntry.findMany({ where: { potId: gameId }, select: { playerId: true, confirmed: true } })).map((row) => ({ ...row, excluded: false }));
  return Object.fromEntries(rows.map((row) => [row.playerId, row.excluded ? "out" : row.confirmed ? "paid" : "asked"]));
}

/** Game B's row id, where a start made it. */
async function gameB(store: Store, r: Round): Promise<string> {
  const where = { stageId: r.stageId, groupKey: FRIENDS };
  const row =
    store === "side"
      ? await prisma.sideGame.findFirst({ where: { ...where, kind: "low-gross" }, select: { id: true } })
      : await prisma.skinsPot.findFirst({ where: { ...where, net: true }, select: { id: true } });
  return row?.id ?? "";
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

describe.each(["side", "skins"] as const)("Cat put her name down on game A only (%s games)", (store) => {
  it("Ann starts game B with Cat in it: refused in the players' own sentence, and no game B is made", async () => {
    const r = await games(store);
    expect(await startB(store, r, [r.e.id.Ann, r.e.id.Cat])).toEqual({ ok: false, error: notAskedYet(1) });
    expect(await gameB(store, r), "nothing was started").toBe("");
  });

  it("Ann ticks Cat into game B, which stands: refused in the same sentence, and Cat has no row on B", async () => {
    const r = await games(store, true);
    expect(await tick(store, r, "b", [r.e.id.Ann, r.e.id.Cat])).toEqual({ ok: false, error: notAskedYet(1) });
    expect(await rowsOn(store, r.b)).toEqual({ [r.e.id.Ann]: "paid" });
  });

  it("CONTROL: Ann ticks Cat into game A, the one she asked into: taken, and Cat's stake is on record", async () => {
    const r = await games(store, true);
    expect(await tick(store, r, "a", [r.e.id.Ann, r.e.id.Bea, r.e.id.Cat])).toMatchObject({ ok: true });
    expect(await rowsOn(store, r.a)).toMatchObject({ [r.e.id.Ann]: "paid", [r.e.id.Bea]: "paid", [r.e.id.Cat]: "paid" });
    expect(await rowsOn(store, r.b), "and game B is as it was").toEqual({ [r.e.id.Ann]: "paid" });
  });

  it("CONTROL: Ann starts game B with Bea, whose stake under the name is paid: started with the two of them", async () => {
    const r = await games(store);
    expect(await startB(store, r, [r.e.id.Ann, r.e.id.Bea])).toMatchObject({ ok: true });
    expect(await rowsOn(store, await gameB(store, r))).toEqual({ [r.e.id.Ann]: "paid", [r.e.id.Bea]: "paid" });
  });
});

describe("Dot said she is out of game A (side games)", () => {
  it("Ann starts game B with Dot in it: refused in the players' own sentence, and no game B is made", async () => {
    const r = await games("side");
    expect(await rowsOn("side", r.a), "fixture: Dot's row on A says she is out").toMatchObject({ [r.e.id.Dot]: "out" });
    expect(await startB("side", r, [r.e.id.Ann, r.e.id.Dot])).toEqual({ ok: false, error: notAskedYet(1) });
    expect(await gameB("side", r), "nothing was started").toBe("");
  });

  it("Ann ticks Dot into game B, which stands: refused, and Dot has no row on B", async () => {
    const r = await games("side", true);
    expect(await tick("side", r, "b", [r.e.id.Ann, r.e.id.Dot])).toEqual({ ok: false, error: notAskedYet(1) });
    expect(await rowsOn("side", r.b)).toEqual({ [r.e.id.Ann]: "paid" });
  });

  // Added with the build: the two rows above are refused for being about ANOTHER game, so neither could tell whether "I am out"
  // is read as a word. On game A itself it is the only thing that can refuse her.
  it("Ann ticks Dot into game A itself, the one Dot said she is out of: refused, and Dot's row still says she is out", async () => {
    const r = await games("side");
    expect(await tick("side", r, "a", [r.e.id.Ann, r.e.id.Bea, r.e.id.Dot])).toEqual({ ok: false, error: notAskedYet(1) });
    expect(await rowsOn("side", r.a)).toMatchObject({ [r.e.id.Ann]: "paid", [r.e.id.Bea]: "paid", [r.e.id.Dot]: "out" });
  });
});
