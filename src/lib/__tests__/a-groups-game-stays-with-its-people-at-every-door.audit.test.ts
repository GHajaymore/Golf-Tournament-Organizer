import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A GROUP'S GAME IS SHOWN TO, AND RUN BY, THE PEOPLE WHO AGREED IT (Test Engineer, 28 Dec 2026; written before the build).
 *
 * The Golf Pro's ruling of 8 Dec 2026: a side game is an agreement between people, not a property of a tee time, so a redraw
 * moves tee times and never the game. The money already keeps it (`a-redraw-keeps-a-group-game-with-its-people.audit.test.ts`).
 * These rows ask the same of who is SHOWN the game and who may press its stake box, its tick list and Remove.
 *
 * PART 1, one game. Group 3 (Eve and Fay) agreed an everyone-in birdie game at $5. The desk then draws Dot into Group 3 and
 * Fay out of it. The game is still Eve's and Fay's. Eve's 3 on the 1st is the only birdie: two stakes, $10, all Eve's.
 *   Eve +$5.00, Fay -$5.00, nobody else, before and after the redraw.
 *
 * PART 2, one name and two games (the Golf Product Lead, 28 Dec 2026). Under "Group 1": birdies at $5
 * agreed between Ann, Bea, Cat and Dot; low gross at $10 agreed between Cat, Dot, Eve and Fay; and a gross skins game at $2
 * with Cat's and Dot's stakes in it. The sheet now puts Gus and Ann in Group 1; Gus agreed neither game. The skins game is
 * shown to, and run by, everybody who agreed either game; nobody is IN it but the two who staked.
 *   Cards, par 4 throughout: Ann 3 on the 1st, Eve 3 on the 2nd, Cat 5 on the 3rd, every other hole a 4.
 *   Birdies (Ann, Bea, Cat, Dot; $20): one birdie among the four, Ann's. Ann +$15.00; Bea, Cat, Dot -$5.00 each.
 *   Low gross (Cat 73, Dot 72, Eve 71, Fay 72; $40): Eve. Eve +$30.00; Cat, Dot, Fay -$10.00 each.
 *   Skins (Cat, Dot; $4): the 1st and 2nd are halved in fours and carry, Dot's 4 beats Cat's 5 on the 3rd, and nothing else is
 *     won, so every skin won is Dot's. Dot +$2.00, Cat -$2.00.
 *   Together: Ann +15.00, Bea -5.00, Cat -17.00, Dot -13.00, Eve +30.00, Fay -10.00, Gus 0.00 (they add to nothing).
 *
 * PART 3, a group's skins game: whose names its tick list takes, and which entry a shared address stands for. After Part 1's
 * redraw the list goes by Eve and Fay, who agreed the birdies under the name. Where nobody agreed a game under it, by the sheet.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-groups-game-stays-with-its-people-at-every-door.audit.test.ts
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
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { saveTeeSheet } from "@/app/actions/tee-sheet";
import { removeSideGame, saveSideGame, setSideGameEntrants } from "@/app/actions/side-games";
import { removeSkinsPot, requestSkinsEntry, saveSkinsPot, setSkinsEntrants } from "@/app/actions/skins";
import { moneyFor } from "@/lib/services/expenses";
import { gamesShownTo } from "@/lib/services/money-shown";
import { clubToday } from "@/lib/domain/club-clock";
import { notAskedYet } from "@/lib/domain/game-press";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import { LEVEL, moneyClub, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-game-people";
const club = moneyClub(prisma, TAG);
const SECRETARY = `${TAG}.secretary@example.invalid`;

const SEVEN = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay", "Gus"] as const;
type Seven = (typeof SEVEN)[number];
type Ids = Record<Seven, string>;
const seenAt = (buyInCents: number, stakeNote = "") => ({ saw: { buyInCents, stakeNote } });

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

const aWeekAhead = () => {
  const [y, m, d] = clubToday("UTC").split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 7, 12)).toISOString().slice(0, 10);
};
const TIMES = ["8:00 AM", "8:10 AM", "8:20 AM", "8:30 AM"];
const sheetOf = (ids: Ids, groups: ReadonlyArray<readonly [string, readonly Seven[]]>, savedAt = ""): TeeSheet => ({
  savedAt,
  startType: "tee",
  groups: groups.map(([name, who], i) => ({ name, startHole: 1, time: TIMES[i], playerIds: who.map((w) => ids[w]) })),
  byHand: [],
});

/** An event of seven with a round a week ahead on `sheet`, the secretary's and every player's account, and nobody signed in. */
async function sevenOn(sheet: (ids: Ids) => TeeSheet) {
  const e = await club.event();
  const ids: Ids = {
    ...e.id,
    Eve: await e.player("Eve", { seed: 5 }),
    Fay: await e.player("Fay", { seed: 6 }),
    Gus: await e.player("Gus", { seed: 7 }),
  };
  const stageId = await e.stage({ playedOn: aWeekAhead(), teeSheet: JSON.stringify(sheet(ids)) });
  await prisma.account.create({ data: { eventId: e.eventId, email: SECRETARY, name: `${TAG} secretary`, role: "admin" } });
  for (const w of SEVEN) await prisma.account.create({ data: { eventId: e.eventId, email: e.email(w), name: `${TAG} ${w}`, role: "player" } });
  jar.clear();
  return { e, ids, stageId };
}

/** Whether a game, as its row is read, is among the games a screen may name to this player. */
async function shownTo(e: MoneyEvent, w: Seven, stageId: string, game: { groupKey: string; entryMode: string; entrantIds: string[]; agreedWith: string[] }): Promise<boolean> {
  const stage = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true } });
  const field = await prisma.player.findMany({ where: { eventId: e.eventId, status: "confirmed" }, select: { id: true } });
  const viewer = { email: e.email(w), name: `${TAG} ${w}`, role: "player" as const, viewRole: "player" as const };
  const { shows } = await gamesShownTo(viewer, e.eventId, stage.teeSheet ?? "", field.map((p) => p.id));
  return shows(game);
}

async function figures(e: MoneyEvent) {
  const out = {} as Record<Seven, number>;
  for (const w of SEVEN) out[w] = (await moneyFor(e.eventId, e.email(w))).gamesCents;
  return out;
}

beforeAll(async () => {
  await club.open();
  await prisma.organization.updateMany({ where: { name: { startsWith: TAG } }, data: { timeZone: "UTC" } });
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

// ── PART 1 ──────────────────────────────────────────────────────────────────

const AS_AGREED = (ids: Ids) =>
  sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Dot", "Gus"]], ["Group 3", ["Eve", "Fay"]]], "2026-12-01T08:00:00.000Z");
const REDRAWN = (ids: Ids) => sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Fay", "Gus"]], ["Group 3", ["Eve", "Dot"]]]);

async function theGame(gameId: string) {
  const row = await prisma.sideGame.findUnique({
    where: { id: gameId },
    select: { groupKey: true, entryMode: true, buyInCents: true, agreedWith: true, entrants: { select: { playerId: true, confirmed: true } } },
  });
  if (!row) throw new Error("the game is gone");
  return { groupKey: row.groupKey, entryMode: row.entryMode, buyInCents: row.buyInCents, agreedWith: row.agreedWith, entrantIds: row.entrants.map((r) => r.playerId) };
}
const stillThere = async (gameId: string) => (await prisma.sideGame.count({ where: { id: gameId } })) === 1;

/** Group 3's birdie game at $5, agreed by Eve and Fay; then the desk draws Dot in and Fay out. Nobody is signed in after. */
async function redrawn() {
  const made = await sevenOn(AS_AGREED);
  const { e, ids, stageId } = made;
  const gameId = await e.game(stageId, "birdies", { buyInCents: 500, groupKey: "Group 3" });
  await signIn(e.eventId, SECRETARY);
  expect(await saveTeeSheet(stageId, REDRAWN(ids), false, AS_AGREED(ids).savedAt), "fixture: the desk's redraw was refused").toMatchObject({ ok: true });
  jar.clear();
  const game = await theGame(gameId);
  expect([...game.agreedWith].sort(), "fixture: the redraw kept the game with Eve and Fay").toEqual([ids.Eve, ids.Fay].sort());
  return { ...made, gameId };
}

describe("Group 3's game after Dot is drawn into the group and Fay out of it", () => {
  it("Dot, drawn in afterwards, is not shown it", async () => {
    const { e, stageId, gameId } = await redrawn();
    expect(await shownTo(e, "Dot", stageId, await theGame(gameId))).toBe(false);
  });

  it("Dot at its stake box: refused, and it is still $5", async () => {
    const { e, stageId, gameId } = await redrawn();
    await signIn(e.eventId, e.email("Dot"));
    expect(await saveSideGame(stageId, "birdies", 600, "Group 3", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect((await theGame(gameId)).buyInCents).toBe(500);
  });

  it("Dot at its tick list, ticking Eve as paid: refused, and nobody has a row on it", async () => {
    const { e, ids, gameId } = await redrawn();
    await signIn(e.eventId, e.email("Dot"));
    expect(await setSideGameEntrants(gameId, [ids.Eve])).toMatchObject({ ok: false });
    expect((await theGame(gameId)).entrantIds).toEqual([]);
  });

  it("Dot at Remove: refused, and the game stands", async () => {
    const { e, gameId } = await redrawn();
    await signIn(e.eventId, e.email("Dot"));
    expect(await removeSideGame(gameId)).toMatchObject({ ok: false });
    expect(await stillThere(gameId)).toBe(true);
  });

  it("Fay, who agreed it and now tees off elsewhere, is shown it", async () => {
    const { e, stageId, gameId } = await redrawn();
    expect(await shownTo(e, "Fay", stageId, await theGame(gameId))).toBe(true);
  });

  it("Fay at its stake box: taken, and it is $6", async () => {
    const { e, stageId, gameId } = await redrawn();
    await signIn(e.eventId, e.email("Fay"));
    expect(await saveSideGame(stageId, "birdies", 600, "Group 3", undefined, seenAt(500))).toMatchObject({ ok: true });
    expect((await theGame(gameId)).buyInCents).toBe(600);
  });

  it("CONTROL: Eve, in the group before and after, is shown it and her stake-box press is taken", async () => {
    const { e, stageId, gameId } = await redrawn();
    expect(await shownTo(e, "Eve", stageId, await theGame(gameId))).toBe(true);
    await signIn(e.eventId, e.email("Eve"));
    expect(await saveSideGame(stageId, "birdies", 600, "Group 3", undefined, seenAt(500))).toMatchObject({ ok: true });
    expect((await theGame(gameId)).buyInCents).toBe(600);
  });

  it("CONTROL: Gus, never in Group 3, is not shown it and is refused at its stake box", async () => {
    const { e, stageId, gameId } = await redrawn();
    expect(await shownTo(e, "Gus", stageId, await theGame(gameId))).toBe(false);
    await signIn(e.eventId, e.email("Gus"));
    expect(await saveSideGame(stageId, "birdies", 600, "Group 3", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect((await theGame(gameId)).buyInCents).toBe(500);
  });

  it("CONTROL: the settle-up is the same as before the redraw: Eve +$5.00, Fay -$5.00, nobody else", async () => {
    const { e, ids, stageId } = await redrawn();
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Eve" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 500, Fay: -500, Gus: 0 });
  });
});

// ── PART 2 ──────────────────────────────────────────────────────────────────

const NAME = "Group 1";
const NOW = (ids: Ids) => sheetOf(ids, [[NAME, ["Gus", "Ann"]], ["Group 2", ["Bea", "Cat", "Dot"]], ["Group 3", ["Eve", "Fay"]]], "2026-12-01T08:00:00.000Z");

/** The two games and the skins game under one name, as rows; the sheet as it is now. Nobody is signed in. */
async function oneNameTwoGames() {
  const made = await sevenOn(NOW);
  const { e, ids, stageId } = made;
  const agreedA = [ids.Ann, ids.Bea, ids.Cat, ids.Dot];
  const agreedB = [ids.Cat, ids.Dot, ids.Eve, ids.Fay];
  await e.game(stageId, "birdies", { buyInCents: 500, groupKey: NAME, agreedWith: agreedA });
  await e.game(stageId, "low-gross", { buyInCents: 1000, groupKey: NAME, agreedWith: agreedB });
  const { id: potId } = await prisma.skinsPot.create({
    data: {
      eventId: e.eventId, stageId, net: false, scope: "full", groupKey: NAME, buyInCents: 200,
      entrants: { create: [ids.Cat, ids.Dot].map((playerId) => ({ playerId, confirmed: true })) },
    },
    select: { id: true },
  });
  return { ...made, potId, everybody: [...new Set([...agreedA, ...agreedB])] };
}
async function thePot(potId: string) {
  const row = await prisma.skinsPot.findUnique({ where: { id: potId }, select: { buyInCents: true, entrants: { select: { playerId: true, confirmed: true } } } });
  if (!row) throw new Error("the skins game is gone");
  return { buyInCents: row.buyInCents, staked: row.entrants.filter((r) => r.confirmed).map((r) => r.playerId).sort(), asked: row.entrants.filter((r) => !r.confirmed).map((r) => r.playerId) };
}
/** The skins game as a screen is handed it: its rows, and the people who agreed any game under its name on its round. */
const potAsRead = async (potId: string, everybody: string[]) => {
  const pot = await thePot(potId);
  return { groupKey: NAME, entryMode: "opt-in", entrantIds: [...pot.staked, ...pot.asked], agreedWith: everybody };
};
const priced = (stageId: string, cents: number, groupKey = NAME) => saveSkinsPot(stageId, { buyInCents: cents, net: false, scope: "full", groupKey, ...seenAt(200) });

describe("one name, two games agreed between different people, and a skins game under it", () => {
  it("Eve, who agreed the low gross only and has no stake in the skins: is shown the skins game, and her press at its stake box is taken", async () => {
    const { e, stageId, potId, everybody } = await oneNameTwoGames();
    expect(await shownTo(e, "Eve", stageId, await potAsRead(potId, everybody))).toBe(true);
    await signIn(e.eventId, e.email("Eve"));
    expect(await priced(stageId, 300)).toMatchObject({ ok: true });
    expect((await thePot(potId)).buyInCents).toBe(300);
  });

  it("Gus, in the sheet's group now and in neither game: is not shown the skins game", async () => {
    const { e, stageId, potId, everybody } = await oneNameTwoGames();
    expect(await shownTo(e, "Gus", stageId, await potAsRead(potId, everybody))).toBe(false);
  });

  it("Gus at the skins game's stake box: refused, and it is still $2", async () => {
    const { e, stageId, potId } = await oneNameTwoGames();
    await signIn(e.eventId, e.email("Gus"));
    expect(await priced(stageId, 300)).toMatchObject({ ok: false });
    expect((await thePot(potId)).buyInCents).toBe(200);
  });

  it("Gus at its tick list: refused, and the stakes in it are Cat's and Dot's", async () => {
    const { e, ids, stageId, potId } = await oneNameTwoGames();
    await signIn(e.eventId, e.email("Gus"));
    expect(await setSkinsEntrants(stageId, false, "full", [ids.Cat, ids.Dot, ids.Gus], NAME)).toMatchObject({ ok: false });
    expect((await thePot(potId)).staked).toEqual([ids.Cat, ids.Dot].sort());
  });

  it("Gus at Remove: refused, and the skins game stands with its stakes", async () => {
    const { e, ids, stageId, potId } = await oneNameTwoGames();
    await signIn(e.eventId, e.email("Gus"));
    expect(await removeSkinsPot(stageId, false, "full", NAME)).toMatchObject({ ok: false });
    expect((await thePot(potId)).staked).toEqual([ids.Cat, ids.Dot].sort());
  });

  it("Gus puts his own name down on the skins game: refused, no row of his on it, and he is still not shown it", async () => {
    const { e, ids, stageId, potId, everybody } = await oneNameTwoGames();
    await signIn(e.eventId, e.email("Gus"));
    expect(await requestSkinsEntry(stageId, false, "full", NAME, true)).toMatchObject({ ok: false });
    const pot = await thePot(potId);
    expect([...pot.staked, ...pot.asked]).not.toContain(ids.Gus);
    expect(await shownTo(e, "Gus", stageId, await potAsRead(potId, everybody))).toBe(false);
  });

  it("Eve ticks Ann in: refused in the players' own sentence while Ann has no row on it, and taken once Ann has put her own name down", async () => {
    const { e, ids, stageId, potId } = await oneNameTwoGames();
    await signIn(e.eventId, e.email("Eve"));
    expect(await setSkinsEntrants(stageId, false, "full", [ids.Cat, ids.Dot, ids.Ann], NAME)).toEqual({ ok: false, error: notAskedYet(1) });
    expect((await thePot(potId)).staked).toEqual([ids.Cat, ids.Dot].sort());

    await signIn(e.eventId, e.email("Ann"));
    expect(await requestSkinsEntry(stageId, false, "full", NAME, true)).toMatchObject({ ok: true });
    expect((await thePot(potId)).asked, "fixture: Ann's own name is down, unpaid").toEqual([ids.Ann]);

    await signIn(e.eventId, e.email("Eve"));
    expect(await setSkinsEntrants(stageId, false, "full", [ids.Cat, ids.Dot, ids.Ann], NAME)).toMatchObject({ ok: true });
    expect((await thePot(potId)).staked).toEqual([ids.Ann, ids.Cat, ids.Dot].sort());
  });

  it("CONTROL: Fay agreed the low gross and has withdrawn: not shown the skins game, refused at its stake box, and Cat ticking her in writes no stake of hers", async () => {
    const { e, ids, stageId, potId, everybody } = await oneNameTwoGames();
    await prisma.player.update({ where: { id: ids.Fay }, data: { status: "withdrawn" } });
    expect(await shownTo(e, "Fay", stageId, await potAsRead(potId, everybody))).toBe(false);
    await signIn(e.eventId, e.email("Fay"));
    expect(await priced(stageId, 300)).toMatchObject({ ok: false });
    expect((await thePot(potId)).buyInCents).toBe(200);
    await signIn(e.eventId, e.email("Cat"));
    await setSkinsEntrants(stageId, false, "full", [ids.Cat, ids.Dot, ids.Fay], NAME);
    expect((await thePot(potId)).staked).toEqual([ids.Cat, ids.Dot].sort());
  });

  it("CONTROL: Cat, with her stake in it, is shown it and her press at its stake box is taken", async () => {
    const { e, stageId, potId, everybody } = await oneNameTwoGames();
    expect(await shownTo(e, "Cat", stageId, await potAsRead(potId, everybody))).toBe(true);
    await signIn(e.eventId, e.email("Cat"));
    expect(await priced(stageId, 300)).toMatchObject({ ok: true });
    expect((await thePot(potId)).buyInCents).toBe(300);
  });

  it("CONTROL: the settle-up counts who agreed each game and who staked in the skins, and nobody for standing on the sheet", async () => {
    const { e, ids, stageId } = await oneNameTwoGames();
    const cards: Partial<Record<Seven, readonly [hole: number, strokes: number]>> = { Ann: [1, 3], Eve: [2, 3], Cat: [3, 5] };
    for (const w of SEVEN) {
      const odd = cards[w];
      await e.card(stageId, ids[w], odd ? LEVEL.map((s, i) => (i === odd[0] - 1 ? odd[1] : s)) : LEVEL);
    }
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 1500, Bea: -500, Cat: -1700, Dot: -1300, Eve: 3000, Fay: -1000, Gus: 0 });
  });
});

// ── PART 3 ──────────────────────────────────────────────────────────────────

/** A gross skins game at $2 under this name, with nobody in it yet. */
const emptyPot = async (e: MoneyEvent, stageId: string, groupKey: string) =>
  (await prisma.skinsPot.create({ data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey, buyInCents: 200 }, select: { id: true } })).id;
const ticked = (stageId: string, playerIds: string[]) => setSkinsEntrants(stageId, false, "full", playerIds, "Group 3");
const ONE_NOT_IN_IT = { ok: false, error: "1 of those players aren't in Group 3. A group's pot is for the group playing it." };

describe("the tick list of Group 3's skins game", () => {
  it.each(["Eve", "the secretary"] as const)("goes by the two who agreed the birdies under the name, with %s ticking: Fay, in Group 2 now, is taken, and Dot, in Group 3 now, is not", async (who) => {
    const { e, ids, stageId } = await redrawn();
    const potId = await emptyPot(e, stageId, "Group 3");
    await signIn(e.eventId, who === "Eve" ? e.email("Eve") : SECRETARY);
    expect(await ticked(stageId, [ids.Fay])).toMatchObject({ ok: true });
    expect((await thePot(potId)).staked).toEqual([ids.Fay]);
    expect(await ticked(stageId, [ids.Fay, ids.Dot])).toEqual(ONE_NOT_IN_IT);
    expect((await thePot(potId)).staked).toEqual([ids.Fay]);
  });

  it("CONTROL: with no game agreed under the name it goes by the sheet: Dot, in Group 3, is taken, and Fay, in Group 2, is not", async () => {
    const { e, ids, stageId } = await sevenOn(REDRAWN);
    const potId = await emptyPot(e, stageId, "Group 3");
    await signIn(e.eventId, e.email("Eve"));
    expect(await ticked(stageId, [ids.Dot])).toMatchObject({ ok: true });
    expect((await thePot(potId)).staked).toEqual([ids.Dot]);
    expect(await ticked(stageId, [ids.Dot, ids.Fay])).toEqual(ONE_NOT_IN_IT);
    expect((await thePot(potId)).staked).toEqual([ids.Dot]);
  });
});

describe("a parent and a child in the field on one address", () => {
  // The two ids are given, not left to chance, and made in both orders: the entry is the one of the lower id, not the one made first.
  it.each([["first", ["1", "2"]], ["last", ["2", "1"]]] as const)("the entry of the lower id, made %s, is the one at a group's stake box, as when they put a name down", async (_, made) => {
    const { e, ids, stageId } = await sevenOn(AS_AGREED);
    const family = `${TAG}.family@example.invalid`;
    const entry = (n: string) => `${e.eventId}-${n}`;
    for (const n of made) await e.player(`Family ${n}`, { id: entry(n), email: family, seed: 7 + Number(n) });
    await prisma.account.create({ data: { eventId: e.eventId, email: family, name: `${TAG} family`, role: "player" } });
    const sheet = AS_AGREED(ids);
    for (const [i, n] of ["1", "2"].entries()) sheet.groups[i].playerIds.push(entry(n));
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify(sheet) } });
    const [pot1, pot2] = [await emptyPot(e, stageId, "Group 1"), await emptyPot(e, stageId, "Group 2")];

    await signIn(e.eventId, family);
    expect(await priced(stageId, 300, "Group 1")).toMatchObject({ ok: true });
    expect(await priced(stageId, 300, "Group 2")).toMatchObject({ ok: false });
    expect([(await thePot(pot1)).buyInCents, (await thePot(pot2)).buyInCents]).toEqual([300, 200]);
    expect(await requestSkinsEntry(stageId, false, "full", "Group 1", true)).toMatchObject({ ok: true });
    expect((await thePot(pot1)).asked).toEqual([entry("1")]);
  });
});
