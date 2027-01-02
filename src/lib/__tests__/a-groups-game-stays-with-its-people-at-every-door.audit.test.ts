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
import { renameBet } from "@/app/actions/bet-name";
import { saveTeeSheet } from "@/app/actions/tee-sheet";
import { confirmSideGameEntry, removeSideGame, requestSideGameEntry, saveSideGame, setSideGameEntrants } from "@/app/actions/side-games";
import { confirmSkinsEntry, removeSkinsPot, requestSkinsEntry, saveSkinsPot, setSkinsEntrants } from "@/app/actions/skins";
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
  it("goes by the two who agreed the birdies under the name, with Eve ticking: Fay, in Group 2 now, is taken, and Dot, in Group 3 now, is not", async () => {
    const { e, ids, stageId } = await redrawn();
    const potId = await emptyPot(e, stageId, "Group 3");
    await signIn(e.eventId, e.email("Eve"));
    expect(await ticked(stageId, [ids.Fay])).toMatchObject({ ok: true });
    expect((await thePot(potId)).staked).toEqual([ids.Fay]);
    expect(await ticked(stageId, [ids.Fay, ids.Dot])).toEqual(ONE_NOT_IN_IT);
    expect((await thePot(potId)).staked).toEqual([ids.Fay]);
  });

  // The desk puts a newcomer in (Golf, 28 Dec 2026): somebody the sheet has drawn into the group since is the desk's to tick in.
  it("with the secretary ticking: Fay, who agreed, is taken; Dot, drawn into Group 3 since, is taken; Gus, in neither, is not", async () => {
    const { e, ids, stageId } = await redrawn();
    const potId = await emptyPot(e, stageId, "Group 3");
    await signIn(e.eventId, SECRETARY);
    expect(await ticked(stageId, [ids.Fay])).toMatchObject({ ok: true });
    expect((await thePot(potId)).staked).toEqual([ids.Fay]);
    const said = await ticked(stageId, [ids.Fay, ids.Dot]);
    expect((await thePot(potId)).staked, "the desk puts somebody drawn into the group since into its skins game").toEqual([ids.Dot, ids.Fay].sort());
    expect(said).toMatchObject({ ok: true });
    expect(await ticked(stageId, [ids.Fay, ids.Dot, ids.Gus])).toEqual(ONE_NOT_IN_IT);
    expect((await thePot(potId)).staked).toEqual([ids.Dot, ids.Fay].sort());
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

// ── PART 4 ──────────────────────────────────────────────────────────────────

/**
 * A GAME STARTED UNDER A GROUP'S NAME IS BETWEEN THE PEOPLE WHO AGREED THE GAMES UNDER IT (Golf Product Lead, 28 Dec 2026: one
 * name is one set of people; hard cases written before the build, 2 Jan 2027).
 *
 * After Part 1's redraw Group 3's birdies are still Eve's and Fay's, and the sheet has Eve and Dot in Group 3. A second game
 * started under the name is between Eve and Fay too: Fay may start it and be named in it, and Dot, drawn in since, is not staked
 * in it by anybody's press but her own asking.
 *   Fay starts gross skins at $2 with Eve and herself: two stakes, $4. Eve's 3 on the 1st is the only birdie and the only skin
 *   won, every other hole is halved in fours. Birdies ($5, Eve and Fay): Eve +$5.00, Fay -$5.00. Skins: Eve +$2.00, Fay -$2.00.
 *   Together Eve +$7.00, Fay -$7.00, nobody else.
 */
describe("a second game started under Group 3's name after the redraw", () => {
  const lowNet = (stageId: string, who: string[]) => saveSideGame(stageId, "low-net", 500, "Group 3", "", { start: { playerIds: who } });
  const skins = (stageId: string, who: string[]) => saveSkinsPot(stageId, { buyInCents: 200, net: false, scope: "full", groupKey: "Group 3", start: { playerIds: who } });
  const theLowNet = async (stageId: string) => {
    const row = await prisma.sideGame.findFirst({
      where: { stageId, kind: "low-net", groupKey: "Group 3" },
      select: { buyInCents: true, entrants: { where: { confirmed: true }, select: { playerId: true } } },
    });
    return row && { buyInCents: row.buyInCents, staked: row.entrants.map((r) => r.playerId).sort() };
  };
  const theSkins = async (stageId: string) => {
    const row = await prisma.skinsPot.findFirst({
      where: { stageId, groupKey: "Group 3" },
      select: { buyInCents: true, entrants: { where: { confirmed: true }, select: { playerId: true } } },
    });
    return row && { buyInCents: row.buyInCents, staked: row.entrants.map((r) => r.playerId).sort() };
  };
  /** Every row a player has on any game of the round, paid or only asked. */
  const rowsOf = async (stageId: string, playerId: string) =>
    (await prisma.sideGameEntry.count({ where: { playerId, sideGame: { stageId } } })) + (await prisma.skinsEntry.count({ where: { playerId, pot: { stageId } } }));
  /** A refusal said in words, never a thrown error. */
  const inWords = (said: unknown) => expect(said).toMatchObject({ ok: false, error: expect.stringMatching(/[a-z]/i) });

  it("Eve starts a low net naming herself and Dot, drawn in since: not started, and Dot has no stake in anything", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, e.email("Eve"));
    const said = await lowNet(stageId, [ids.Eve, ids.Dot]);
    expect(await theLowNet(stageId), "a game started under a group's name is between the people who agreed the games under it").toBeNull();
    expect(await rowsOf(stageId, ids.Dot)).toBe(0);
    inWords(said);
  });

  it("Eve starts a low net naming herself and Fay, who agreed the birdies and tees off elsewhere now: started at $5 with the two of them in it", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, e.email("Eve"));
    const said = await lowNet(stageId, [ids.Eve, ids.Fay]);
    expect(await theLowNet(stageId), "somebody who agreed the games under the name is named in the next one, wherever she tees off").toEqual({
      buyInCents: 500, staked: [ids.Eve, ids.Fay].sort(),
    });
    expect(said).toMatchObject({ ok: true });
  });

  it("Fay, drawn out of the group, starts a low net naming Eve and herself: started at $5 with the two of them in it", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, e.email("Fay"));
    const said = await lowNet(stageId, [ids.Eve, ids.Fay]);
    expect(await theLowNet(stageId), "somebody who agreed the games under the name starts the next one, wherever she tees off").toEqual({
      buyInCents: 500, staked: [ids.Eve, ids.Fay].sort(),
    });
    expect(said).toMatchObject({ ok: true });
  });

  it("Fay, drawn out of the group, starts skins at $2 naming Eve and herself: started, and it settles Eve +$7.00, Fay -$7.00 with the birdies", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, e.email("Fay"));
    const said = await skins(stageId, [ids.Eve, ids.Fay]);
    expect(await theSkins(stageId), "somebody who agreed the games under the name starts the next one, wherever she tees off").toEqual({
      buyInCents: 200, staked: [ids.Eve, ids.Fay].sort(),
    });
    expect(said).toMatchObject({ ok: true });
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Eve" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 700, Fay: -700, Gus: 0 });
  });

  /**
   * THE GAME SO STARTED IS WRITTEN DOWN AS ITS PEOPLE'S (QA, 2 Jan 2027). A game with nobody written on it takes the sheet's
   * people the next time a sheet is saved over the group, and after the redraw those are Eve and Dot: Dot, whom the start would
   * not take, would be written down as having agreed it. So the desk draws Gus into Group 3 as well, and the low net is still
   * Eve's and Fay's, whoever of them started it and whoever was named in it.
   *   Eve's 3 on the 1st is the only birdie and the low net. Birdies ($5, Eve and Fay): Eve +$5.00, Fay -$5.00.
   *   Low net with Eve alone in it: her own $5 back, nothing moves. Together Eve +$5.00, Fay -$5.00.
   *   Low net with Eve and Fay in it ($10): Eve +$5.00, Fay -$5.00. Together Eve +$10.00, Fay -$10.00.
   */
  const DRAWN_AGAIN = (ids: Ids) => sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Fay"]], ["Group 3", ["Eve", "Dot", "Gus"]]]);
  const savedAtOf = async (stageId: string) => {
    const { teeSheet } = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true } });
    return (JSON.parse(teeSheet ?? "{}") as { savedAt?: string }).savedAt ?? "";
  };
  const theLowNetAsRead = async (stageId: string) => {
    const row = await prisma.sideGame.findFirstOrThrow({
      where: { stageId, kind: "low-net", groupKey: "Group 3" },
      select: { groupKey: true, entryMode: true, agreedWith: true, entrants: { select: { playerId: true } } },
    });
    return { groupKey: row.groupKey, entryMode: row.entryMode, agreedWith: row.agreedWith, entrantIds: row.entrants.map((r) => r.playerId) };
  };
  it("Fay has withdrawn, and Eve then starts a low net under the name: it is written down between the same two people as the birdies, so the name is still one agreement", async () => {
    const { e, ids, stageId } = await redrawn();
    await prisma.player.update({ where: { id: ids.Fay }, data: { status: "withdrawn" } });
    await signIn(e.eventId, e.email("Eve"));
    expect(await lowNet(stageId, [ids.Eve]), "the game was not started").toMatchObject({ ok: true });
    expect([...(await theLowNetAsRead(stageId)).agreedWith].sort(), "somebody leaving the field makes no second agreement under the name").toEqual([ids.Eve, ids.Fay].sort());
  });

  it("two agreements under the name, Eve's and Fay's and Dot's and Gus's: Eve starts a low net naming Dot, who has not asked: not started, and Dot has no stake in anything", async () => {
    const { e, ids, stageId } = await redrawn();
    await prisma.sideGame.create({ data: { eventId: e.eventId, stageId, kind: "low-gross", groupKey: "Group 3", buyInCents: 500, agreedWith: [ids.Dot, ids.Gus] } });
    await signIn(e.eventId, e.email("Eve"));
    const said = await lowNet(stageId, [ids.Eve, ids.Dot]);
    expect(await theLowNet(stageId), "a stake is written for somebody of another agreement only once she has asked").toBeNull();
    expect(await rowsOf(stageId, ids.Dot)).toBe(0);
    expect(said).toEqual({ ok: false, error: notAskedYet(1) });
  });

  it("the birdies were agreed by Eve, Fay and Gus, the low gross by Eve and Fay, and Gus has withdrawn: one agreement again, so Eve starts a low net with Fay in it", async () => {
    const { e, ids, stageId, gameId } = await redrawn();
    await prisma.sideGame.update({ where: { id: gameId }, data: { agreedWith: [ids.Eve, ids.Fay, ids.Gus] } });
    await prisma.sideGame.create({ data: { eventId: e.eventId, stageId, kind: "low-gross", groupKey: "Group 3", buyInCents: 500, agreedWith: [ids.Eve, ids.Fay] } });
    await signIn(e.eventId, e.email("Eve"));
    expect(await lowNet(stageId, [ids.Eve, ids.Fay]), "CONTROL: while Gus plays they are two agreements, and Fay is asked").toEqual({ ok: false, error: notAskedYet(1) });
    await prisma.player.update({ where: { id: ids.Gus }, data: { status: "withdrawn" } });
    expect(await lowNet(stageId, [ids.Eve, ids.Fay]), "somebody who left the field is no second agreement").toMatchObject({ ok: true });
    expect((await theLowNet(stageId))?.staked).toEqual([ids.Eve, ids.Fay].sort());
  });

  it("the same two agreements: Eve starts the low net alone and ticks Dot on its list: refused until Dot asks in, and taken then", async () => {
    const { e, ids, stageId } = await redrawn();
    await prisma.sideGame.create({ data: { eventId: e.eventId, stageId, kind: "low-gross", groupKey: "Group 3", buyInCents: 500, agreedWith: [ids.Dot, ids.Gus] } });
    await signIn(e.eventId, e.email("Eve"));
    expect(await lowNet(stageId, [ids.Eve]), "the game was not started").toMatchObject({ ok: true });
    const { id } = await prisma.sideGame.findFirstOrThrow({ where: { stageId, kind: "low-net" }, select: { id: true } });
    expect(await setSideGameEntrants(id, [ids.Eve, ids.Dot])).toEqual({ ok: false, error: notAskedYet(1) });
    expect(await rowsOf(stageId, ids.Dot), "Dot has a stake nobody asked her about").toBe(0);

    await signIn(e.eventId, e.email("Dot"));
    expect(await requestSideGameEntry(id, true), "Dot could not ask in").toMatchObject({ ok: true });
    await signIn(e.eventId, e.email("Eve"));
    expect(await setSideGameEntrants(id, [ids.Eve, ids.Dot])).toMatchObject({ ok: true });
    expect((await theLowNet(stageId))?.staked).toEqual([ids.Eve, ids.Dot].sort());
  });

  const SECOND_SHEET: ReadonlyArray<readonly [string, Seven, readonly Seven[], number]> = [
    ["Eve starts a low net with herself alone in it", "Eve", ["Eve"], 500],
    ["Fay, drawn out of the group, starts a low net naming Eve and herself", "Fay", ["Eve", "Fay"], 1000],
  ];
  it.each(SECOND_SHEET)("%s, and the desk then draws Gus into Group 3 as well: the game is still Eve's and Fay's, and Dot and Gus are not shown it", async (_title, starter, named, eveWins) => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, e.email(starter));
    expect(await lowNet(stageId, named.map((w) => ids[w])), "the game was not started").toMatchObject({ ok: true });
    await signIn(e.eventId, SECRETARY);
    expect(await saveTeeSheet(stageId, DRAWN_AGAIN(ids), false, await savedAtOf(stageId)), "fixture: the desk's second redraw was refused").toMatchObject({ ok: true });
    jar.clear();

    const game = await theLowNetAsRead(stageId);
    expect([...game.agreedWith].sort(), "a game started under a group's name is written down as agreed between the people the name's games were agreed between").toEqual([ids.Eve, ids.Fay].sort());
    const shown = {} as Record<"Dot" | "Gus" | "Eve" | "Fay", boolean>;
    for (const w of ["Dot", "Gus", "Eve", "Fay"] as const) shown[w] = await shownTo(e, w, stageId, game);
    expect(shown).toEqual({ Dot: false, Gus: false, Eve: true, Fay: true });
    await signIn(e.eventId, e.email("Dot"));
    expect(await saveSideGame(stageId, "low-net", 600, "Group 3", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect(await theLowNet(stageId)).toEqual({ buyInCents: 500, staked: named.map((w) => ids[w]).sort() });

    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Eve" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: eveWins, Fay: -eveWins, Gus: 0 });
  });

  /**
   * THE DESK STARTS ONE FOR THE AGREED PEOPLE AND THE SHEET'S GROUP (QA, 2 Jan 2027: the same rule as the desk's tick list).
   * Somebody drawn into the group since is the desk's to name, as she is the desk's to tick in; somebody in neither is nobody's.
   *   The desk names Eve, Fay and Dot in a low net at $5: three stakes, $15, all Eve's (71 to their 72s). Eve +$10.00, Fay and
   *   Dot -$5.00. With the birdies (Eve +$5.00, Fay -$5.00): Eve +$15.00, Fay -$10.00, Dot -$5.00.
   */
  it("CONTROL: the desk starts a low net under the name with Eve and Dot, drawn in since: started at $5 with the two of them in it; with Gus, in neither, it is not", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, SECRETARY);
    inWords(await lowNet(stageId, [ids.Eve, ids.Gus]));
    expect(await theLowNet(stageId)).toBeNull();
    const said = await lowNet(stageId, [ids.Eve, ids.Dot]);
    expect(await theLowNet(stageId), "the desk names somebody drawn into the group since in a game it starts under the name").toEqual({
      buyInCents: 500, staked: [ids.Dot, ids.Eve].sort(),
    });
    expect(said).toMatchObject({ ok: true });
  });

  it("the desk starts a low net under the name with Eve, Fay, who agreed the birdies, and Dot, drawn in since: started, and it settles Eve +$15.00, Fay -$10.00, Dot -$5.00 with the birdies", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, SECRETARY);
    const said = await lowNet(stageId, [ids.Eve, ids.Fay, ids.Dot]);
    expect(await theLowNet(stageId), "the desk names the people who agreed the games under the name and the sheet's group").toEqual({
      buyInCents: 500, staked: [ids.Dot, ids.Eve, ids.Fay].sort(),
    });
    expect(said).toMatchObject({ ok: true });
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Eve" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: -500, Eve: 1500, Fay: -1000, Gus: 0 });
  });

  /**
   * EVERYBODY WHO AGREED THE GAMES UNDER THE NAME HAS LEFT, AND THE DESK STARTS ONE FOR THE GROUP OUT UNDER IT NOW (QA 92.4 (1),
   * 2 Jan 2027). Eve and Fay agreed Group 3's birdies and have both withdrawn; the desk's sheet now has Cat, Dot and Gus out as
   * Group 3, and the desk starts a low net at $5 under the name with the three of them in it. The money is theirs: three stakes
   * the desk took, and nobody who has left is in it, owes for it or is owed by it.
   *
   * Worked by hand, not by the code's route. The card is par 72 with no tee ratings, so the course handicap is the index, and
   * at 100% the playing handicap is the index rounded once (Rules of Handicapping 6.1 and 6.2). Net stroke play is the gross for
   * the round less the playing handicap (Rule 3.3).
   *   Cat  off 11.6 plays off 12: twelve 5s and six 4s are 84, net 72.
   *   Dot  off  7.3 plays off  7: eight 5s and ten 4s are 80, net 73.
   *   Gus  off 18.4 plays off 18: sixteen 5s and two 4s are 88, net 70, the low net (Dot's 80 is the low GROSS, and wins nothing).
   *   Three stakes of $5 are $15, all Gus's: Gus +$10.00, Cat -$5.00, Dot -$5.00.
   * The birdies: nobody in the field agreed them, and nobody makes a 3, so with Eve and Fay gone they hold nobody and move nothing.
   * CONTROL, nobody has left: Eve and Fay go out as Group 2, Eve's 3 on the 1st is the only birdie, and their $5 birdies pay
   * Eve +$5.00, Fay -$5.00; the low net is the same three stakes and the same three figures.
   */
  const THE_NEW_THREE = (ids: Ids, left: boolean): TeeSheet => {
    const groups: (readonly [string, readonly Seven[]])[] = [["Group 1", ["Ann", "Bea"]], ["Group 3", ["Cat", "Dot", "Gus"]]];
    if (!left) groups.push(["Group 2", ["Eve", "Fay"]]);
    return sheetOf(ids, groups);
  };
  const fivesOn = (first: number) => LEVEL.map((s, i) => (i < first ? 5 : s));
  /** The desk's new Group 3 and its low net, what Gus's own Money says of it before a card is in, and then every card in and the round closed: what each of the seven has won or lost. */
  const theNewThreePlay = async (left: boolean) => {
    const { e, ids, stageId } = await redrawn();
    for (const [w, index] of [["Cat", 11.6], ["Dot", 7.3], ["Gus", 18.4]] as const) await prisma.player.update({ where: { id: ids[w] }, data: { handicap: index } });
    if (left) await prisma.player.updateMany({ where: { id: { in: [ids.Eve, ids.Fay] } }, data: { status: "withdrawn" } });
    await signIn(e.eventId, SECRETARY);
    expect(await saveTeeSheet(stageId, THE_NEW_THREE(ids, left), false, await savedAtOf(stageId)), "fixture: the desk's sheet with the new Group 3 was refused").toMatchObject({ ok: true });
    const said = await lowNet(stageId, [ids.Cat, ids.Dot, ids.Gus]);
    jar.clear();
    expect(await theLowNet(stageId), "the desk starts a game for the group out under the name now, whoever agreed the games before it").toEqual({
      buyInCents: 500, staked: [ids.Cat, ids.Dot, ids.Gus].sort(),
    });
    expect(said).toMatchObject({ ok: true });

    const line = (await moneyFor(e.eventId, e.email("Gus"))).sideGames.find((g) => g.kind === "low-net");
    expect(line && { pot: line.potCents, in: line.entrants, gusIsIn: line.youIn }, "Gus's own Money says the three stakes the desk took").toEqual({ pot: 1500, in: 3, gusIsIn: true });

    const cards: Partial<Record<Seven, (number | null)[]>> = { Ann: LEVEL, Bea: LEVEL, Cat: fivesOn(12), Dot: fivesOn(8), Gus: fivesOn(16) };
    // Somebody who left before the round hands in no card.
    if (!left) {
      cards.Eve = LEVEL.map((s, i) => (i === 0 ? 3 : s));
      cards.Fay = LEVEL;
    }
    for (const w of SEVEN) {
      const strokes = cards[w];
      if (strokes) await e.card(stageId, ids[w], strokes);
    }
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    return figures(e);
  };

  it("Eve and Fay, who agreed Group 3's birdies, have both withdrawn, and the desk starts a low net for Cat, Dot and Gus, out under the name now: three stakes on Gus's Money, and it settles Gus +$10.00, Cat -$5.00, Dot -$5.00, nobody else", async () => {
    expect(await theNewThreePlay(true)).toEqual({ Ann: 0, Bea: 0, Cat: -500, Dot: -500, Eve: 0, Fay: 0, Gus: 1000 });
  });

  it("CONTROL: nobody has left, and the desk starts the same low net for Cat, Dot and Gus: the same three figures, and the birdies are still Eve's and Fay's, Eve +$5.00, Fay -$5.00", async () => {
    expect(await theNewThreePlay(false)).toEqual({ Ann: 0, Bea: 0, Cat: -500, Dot: -500, Eve: 500, Fay: -500, Gus: 1000 });
  });

  it("CONTROL: Eve names Gus, who neither agreed the birdies nor is in the group: not started, and Gus has no stake in anything", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, e.email("Eve"));
    inWords(await skins(stageId, [ids.Eve, ids.Gus]));
    expect(await theSkins(stageId)).toBeNull();
    expect(await rowsOf(stageId, ids.Gus)).toBe(0);
  });

  it("CONTROL: Dot, drawn in since, starts skins under the name herself: not started", async () => {
    const { e, ids, stageId } = await redrawn();
    await signIn(e.eventId, e.email("Dot"));
    inWords(await skins(stageId, [ids.Dot, ids.Eve]));
    expect(await theSkins(stageId)).toBeNull();
    expect(await rowsOf(stageId, ids.Eve)).toBe(0);
  });

  it("CONTROL: with no redraw the people are the sheet's: Eve naming Dot of Group 2 is not started, and Eve naming Fay is, with the two of them in it", async () => {
    const { e, ids, stageId } = await sevenOn(AS_AGREED);
    await e.game(stageId, "birdies", { buyInCents: 500, groupKey: "Group 3" });
    await signIn(e.eventId, e.email("Eve"));
    inWords(await skins(stageId, [ids.Eve, ids.Dot]));
    expect(await theSkins(stageId)).toBeNull();
    expect(await skins(stageId, [ids.Eve, ids.Fay])).toMatchObject({ ok: true });
    expect(await theSkins(stageId)).toEqual({ buyInCents: 200, staked: [ids.Eve, ids.Fay].sort() });
  });
});

// ── PART 5 ──────────────────────────────────────────────────────────────────

/**
 * SOMEBODY DRAWN INTO A GROUP BEFORE PLAY IS PUT INTO ITS SKINS GAME BY THE DESK (Golf, 28 Dec 2026; hard cases written before
 * the build, 2 Jan 2027).
 *
 * Group 1 (Ann, Bea, Cat and Dot) agreed a game under the name and each paid $5 into its gross skins. Dot withdraws and Eve is
 * drawn into Group 1 in her place, before anybody has a score. The desk ticks Eve in: five stakes, Dot's still among them,
 * since withdrawing is not a refund. The desk then marks Dot not paid, which is the record of her $5 handed back: four stakes
 * of $5 are $20. Ann's 3 on the 1st is the only skin won, every other hole is halved in fours, and Dot hands in no card.
 *   Ann +$15.00; Bea, Cat and Eve -$5.00 each; Dot, Fay and Gus nothing.
 * The game agreed under the name is birdies played for nothing, so the only money on the round is the skins.
 */
describe("Eve, drawn into Group 1 in Dot's place before play, and the group's skins game", () => {
  const GROUP = "Group 1";
  const WITH_EVE = (ids: Ids) => sheetOf(ids, [[GROUP, ["Ann", "Bea", "Cat", "Eve"]], ["Group 2", ["Fay", "Gus"]]], "2026-12-01T08:00:00.000Z");
  const drawnIn = async () => {
    const made = await sevenOn(WITH_EVE);
    const { e, ids, stageId } = made;
    const four = [ids.Ann, ids.Bea, ids.Cat, ids.Dot];
    await e.game(stageId, "birdies", { buyInCents: 0, groupKey: GROUP, agreedWith: four });
    const { id: potId } = await prisma.skinsPot.create({
      data: {
        eventId: e.eventId, stageId, net: false, scope: "full", groupKey: GROUP, buyInCents: 500,
        entrants: { create: four.map((playerId) => ({ playerId, confirmed: true })) },
      },
      select: { id: true },
    });
    await prisma.player.update({ where: { id: ids.Dot }, data: { status: "withdrawn" } });
    return { ...made, potId, four };
  };
  const tick = (stageId: string, playerIds: string[]) => setSkinsEntrants(stageId, false, "full", playerIds, GROUP);

  it("the desk ticks Eve in: taken, five stakes; Dot's is then marked not paid, and four stakes of $5 settle Ann +$15.00", async () => {
    const { e, ids, stageId, potId, four } = await drawnIn();
    await signIn(e.eventId, SECRETARY);
    const said = await tick(stageId, [...four, ids.Eve]);
    expect((await thePot(potId)).staked, "the desk puts somebody drawn into the group before play into its skins game").toEqual([...four, ids.Eve].sort());
    expect(said).toMatchObject({ ok: true });
    expect(await confirmSkinsEntry(stageId, false, "full", GROUP, ids.Dot, false), "a stake handed back is always taken").toMatchObject({ ok: true });
    expect((await thePot(potId)).staked).toEqual([ids.Ann, ids.Bea, ids.Cat, ids.Eve].sort());
    for (const w of SEVEN) if (w !== "Dot") await e.card(stageId, ids[w], w === "Ann" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 1500, Bea: -500, Cat: -500, Dot: 0, Eve: -500, Fay: 0, Gus: 0 });
  });

  // The desk is free until the tournament is completed (Golf, 30 Dec 2026 and 1 Jan 2027; QA, 2 Jan 2027: one rule for the desk,
  // not two). Bea's 4 on the 1st is the group's first score, and the desk still ticks Eve in. The money is the row's above.
  it("the desk ticks Eve in once Bea has a score on the 1st: taken, five stakes; Dot's is then marked not paid, and four stakes of $5 settle Ann +$15.00", async () => {
    const { e, ids, stageId, potId, four } = await drawnIn();
    const beas = await e.card(stageId, ids.Bea, [4, ...new Array<number | null>(17).fill(null)]);
    await signIn(e.eventId, SECRETARY);
    const said = await tick(stageId, [...four, ids.Eve]);
    expect((await thePot(potId)).staked, "the desk puts somebody drawn into the group into its skins game after its first score too").toEqual([...four, ids.Eve].sort());
    expect(said).toMatchObject({ ok: true });
    expect(await confirmSkinsEntry(stageId, false, "full", GROUP, ids.Dot, false), "a stake handed back is the desk's to record").toMatchObject({ ok: true });
    expect((await thePot(potId)).staked).toEqual([ids.Ann, ids.Bea, ids.Cat, ids.Eve].sort());
    await prisma.scorecard.update({ where: { id: beas.id }, data: { strokes: JSON.stringify(LEVEL) } });
    for (const w of SEVEN) if (w !== "Dot" && w !== "Bea") await e.card(stageId, ids[w], w === "Ann" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 1500, Bea: -500, Cat: -500, Dot: 0, Eve: -500, Fay: 0, Gus: 0 });
  });

  /**
   * THE SAME AT THE TICK LIST OF A SIDE GAME (Golf, 8 Dec 2026, rule 2: somebody drawn in afterwards is out until ticked in; QA,
   * 2 Jan 2027). Group 1's low net at $5, agreed between Ann, Bea, Cat and Dot and paid by all four; Dot withdraws and Eve is
   * drawn in. The desk ticks Eve in and marks Dot not paid: four stakes, $20. Ann's 3 on the 1st is the low net (71 to 72s).
   *   Ann +$15.00; Bea, Cat and Eve -$5.00 each; Dot, Fay and Gus nothing.
   */
  const lowNetDrawnIn = async () => {
    const made = await sevenOn(WITH_EVE);
    const { e, ids, stageId } = made;
    const four = [ids.Ann, ids.Bea, ids.Cat, ids.Dot];
    const gameId = await e.game(stageId, "low-net", { buyInCents: 500, groupKey: GROUP, entryMode: "opt-in", agreedWith: four });
    await prisma.sideGameEntry.createMany({ data: four.map((playerId) => ({ sideGameId: gameId, playerId, confirmed: true })) });
    await prisma.player.update({ where: { id: ids.Dot }, data: { status: "withdrawn" } });
    const staked = async () =>
      (await prisma.sideGameEntry.findMany({ where: { sideGameId: gameId, confirmed: true, excluded: false }, select: { playerId: true } })).map((r) => r.playerId).sort();
    return { ...made, gameId, four, staked };
  };

  it("the group's low net, ticked in: the desk ticks Eve in: taken, five stakes; Dot's is then marked not paid, and four stakes of $5 settle Ann +$15.00", async () => {
    const { e, ids, stageId, gameId, four, staked } = await lowNetDrawnIn();
    await signIn(e.eventId, SECRETARY);
    const said = await setSideGameEntrants(gameId, [...four, ids.Eve]);
    expect(await staked(), "the desk puts somebody drawn into the group before play into its side game").toEqual([...four, ids.Eve].sort());
    expect(said).toMatchObject({ ok: true });
    expect(await confirmSideGameEntry(gameId, ids.Dot, false), "a stake handed back is always taken").toMatchObject({ ok: true });
    expect(await staked()).toEqual([ids.Ann, ids.Bea, ids.Cat, ids.Eve].sort());
    for (const w of SEVEN) if (w !== "Dot") await e.card(stageId, ids[w], w === "Ann" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 1500, Bea: -500, Cat: -500, Dot: 0, Eve: -500, Fay: 0, Gus: 0 });
  });

  it("CONTROL: the group's low net, ticked in: Ann ticks Eve in, and the desk ticks Gus of Group 2 in: neither is taken, and the four stakes stand", async () => {
    const { e, ids, gameId, four, staked } = await lowNetDrawnIn();
    await signIn(e.eventId, e.email("Ann"));
    expect(await setSideGameEntrants(gameId, [...four, ids.Eve])).toMatchObject({ ok: false, error: expect.stringMatching(/[a-z]/i) });
    expect(await staked()).toEqual([...four].sort());
    await signIn(e.eventId, SECRETARY);
    expect(await setSideGameEntrants(gameId, [...four, ids.Gus])).toMatchObject({ ok: false });
    expect(await staked()).toEqual([...four].sort());
  });

  it("CONTROL: Ann, one of the group, ticks Eve in: not taken, in words, and the four stakes stand", async () => {
    const { e, ids, stageId, potId, four } = await drawnIn();
    await signIn(e.eventId, e.email("Ann"));
    const said = await tick(stageId, [...four, ids.Eve]);
    expect(said).toMatchObject({ ok: false, error: expect.stringMatching(/[a-z]/i) });
    expect((await thePot(potId)).staked).toEqual([...four].sort());
  });

  it("CONTROL: the desk ticks Gus of Group 2 in: not taken, and the four stakes stand", async () => {
    const { e, ids, stageId, potId, four } = await drawnIn();
    await signIn(e.eventId, SECRETARY);
    expect(await tick(stageId, [...four, ids.Gus])).toMatchObject({ ok: false });
    expect((await thePot(potId)).staked).toEqual([...four].sort());
  });

  it("CONTROL: where Dot has not left and the sheet is the four who agreed, the desk's and Ann's Save of the same four changes nothing", async () => {
    const { e, ids, stageId } = await sevenOn((i) => sheetOf(i, [[GROUP, ["Ann", "Bea", "Cat", "Dot"]], ["Group 2", ["Eve", "Fay", "Gus"]]], "2026-12-01T08:00:00.000Z"));
    const four = [ids.Ann, ids.Bea, ids.Cat, ids.Dot];
    const { id: potId } = await prisma.skinsPot.create({
      data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey: GROUP, buyInCents: 500, entrants: { create: four.map((playerId) => ({ playerId, confirmed: true })) } },
      select: { id: true },
    });
    for (const who of [SECRETARY, e.email("Ann")]) {
      await signIn(e.eventId, who);
      expect(await tick(stageId, four)).toMatchObject({ ok: true });
      expect((await thePot(potId)).staked).toEqual([...four].sort());
    }
  });
});

// ── PART 6 ──────────────────────────────────────────────────────────────────

/**
 * A GROUP'S GAME KEEPS ITS NAME WHILE AN ASK FROM SOMEBODY NO LONGER IN THE GROUP IS ON IT (QA, 1 Jan 2027; hard cases written
 * before the build, 2 Jan 2027).
 *
 * A group's skins game is for the group playing it: its players mark paid only somebody of the group. The name is what says
 * which group that is. So while a name put down by somebody since drawn out of the group is still on the game, its players do
 * not give it a name of their own; the desk may. The way out is hers: she takes her own name off herself, wherever she tees off
 * now, and the game is then its players' to name. Nobody is told to ask somebody else for what is hers.
 *
 * "No longer in the group" is asked of the people that game's own doors go by: those it was agreed between, else the sheet's.
 * A side game written down with Eve among its people is hers still, so her name on it holds nothing up.
 *
 * Group 1 is Ann, Bea, Cat and Eve, with gross skins at $5 that Ann and Bea have paid into. Eve puts her name down. The desk then
 * draws Eve out to Group 2 and Dot in. Eve has paid nothing and is in nothing: two stakes, $10. Ann's 3 on the 1st is the only
 * skin won. Ann +$5.00, Bea -$5.00, nobody else.
 */
describe("Group 1's skins game, with a name put down by Eve before she was drawn out of the group", () => {
  const OWN_NAME = "zz Sunday four";
  const BEFORE = (ids: Ids) => sheetOf(ids, [["Group 1", ["Ann", "Bea", "Cat", "Eve"]], ["Group 2", ["Dot", "Fay", "Gus"]]], "2026-12-01T08:00:00.000Z");
  const AFTER = (ids: Ids) => sheetOf(ids, [["Group 1", ["Ann", "Bea", "Cat", "Dot"]], ["Group 2", ["Eve", "Fay", "Gus"]]]);
  /** The game with Ann's and Bea's stakes, a name put down by `asker` (or nobody), and then the desk's redraw. Nobody is signed in. */
  const drawnOut = async (asker: Seven | null) => {
    const made = await sevenOn(BEFORE);
    const { e, ids, stageId } = made;
    const { id: potId } = await prisma.skinsPot.create({
      data: {
        eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "Group 1", buyInCents: 500,
        entrants: { create: [ids.Ann, ids.Bea].map((playerId) => ({ playerId, confirmed: true })) },
      },
      select: { id: true },
    });
    if (asker) {
      await signIn(e.eventId, e.email(asker));
      expect(await requestSkinsEntry(stageId, false, "full", "Group 1", true), "fixture: a name is put down").toMatchObject({ ok: true });
    }
    await signIn(e.eventId, SECRETARY);
    expect(await saveTeeSheet(stageId, AFTER(ids), false, BEFORE(ids).savedAt), "fixture: the desk's redraw was refused").toMatchObject({ ok: true });
    jar.clear();
    return { ...made, potId };
  };
  const nameOf = async (potId: string) => (await prisma.skinsPot.findUniqueOrThrow({ where: { id: potId }, select: { groupKey: true } })).groupKey;

  it("Ann gives it a name of its own: not renamed, in words; Eve's name is still only put down, and the two stakes settle Ann +$5.00", async () => {
    const { e, ids, stageId, potId } = await drawnOut("Eve");
    await signIn(e.eventId, e.email("Ann"));
    const said = await renameBet(stageId, "Group 1", OWN_NAME);
    expect(await nameOf(potId), "a group's game keeps its name while an ask from somebody no longer in the group is on it").toBe("Group 1");
    expect(said).toMatchObject({ ok: false, error: expect.stringMatching(/[a-z]/i) });
    expect(await confirmSkinsEntry(stageId, false, "full", "Group 1", ids.Eve, true), "a group's players mark paid only somebody of the group").toMatchObject({ ok: false });
    expect(await thePot(potId)).toEqual({ buyInCents: 500, staked: [ids.Ann, ids.Bea].sort(), asked: [ids.Eve] });
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Ann" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 500, Bea: -500, Cat: 0, Dot: 0, Eve: 0, Fay: 0, Gus: 0 });
  });

  it("Eve, drawn out of the group, takes her own name off herself: taken; and Ann's rename is then taken, with the two stakes under the new name", async () => {
    const { e, ids, stageId, potId } = await drawnOut("Eve");
    await signIn(e.eventId, e.email("Eve"));
    const said = await requestSkinsEntry(stageId, false, "full", "Group 1", false);
    expect((await thePot(potId)).asked, "a name put down is its owner's to take off, wherever she tees off now").toEqual([]);
    expect(said).toMatchObject({ ok: true });
    await signIn(e.eventId, e.email("Ann"));
    expect(await renameBet(stageId, "Group 1", OWN_NAME)).toEqual({ ok: true });
    expect(await nameOf(potId)).toBe(OWN_NAME);
    expect(await thePot(potId)).toEqual({ buyInCents: 500, staked: [ids.Ann, ids.Bea].sort(), asked: [] });
  });

  /**
   * Group 1's low net at $5, ticked in, with Ann's and Bea's stakes and Eve's name put down. The redraw writes it down as agreed
   * between Ann, Bea, Cat and Eve, the group as it was. Eve is one of its people, so her name on it is no ask from outside: Ann's
   * rename is taken. Two stakes, $10; Ann's 3 on the 1st is the low net. Ann +$5.00, Bea -$5.00, nobody else.
   */
  it("CONTROL: a low net agreed with Eve among its people, her name put down on it: Ann's rename is taken, and the two stakes settle Ann +$5.00", async () => {
    const { e, ids, stageId } = await sevenOn(BEFORE);
    const gameId = await e.game(stageId, "low-net", { buyInCents: 500, groupKey: "Group 1", entryMode: "opt-in" });
    await prisma.sideGameEntry.createMany({ data: [ids.Ann, ids.Bea].map((playerId) => ({ sideGameId: gameId, playerId, confirmed: true })) });
    await signIn(e.eventId, e.email("Eve"));
    expect(await requestSideGameEntry(gameId, true), "fixture: Eve puts her name down").toMatchObject({ ok: true });
    await signIn(e.eventId, SECRETARY);
    expect(await saveTeeSheet(stageId, AFTER(ids), false, BEFORE(ids).savedAt), "fixture: the desk's redraw was refused").toMatchObject({ ok: true });
    const asRead = async () => {
      const row = await prisma.sideGame.findUniqueOrThrow({ where: { id: gameId }, select: { groupKey: true, agreedWith: true, entrants: { select: { playerId: true, confirmed: true } } } });
      return {
        name: row.groupKey,
        agreed: [...row.agreedWith].sort(),
        staked: row.entrants.filter((r) => r.confirmed).map((r) => r.playerId).sort(),
        asked: row.entrants.filter((r) => !r.confirmed).map((r) => r.playerId),
      };
    };
    const before = await asRead();
    expect(before, "fixture: the redraw kept the game with the four it was agreed between, and Eve's name is put down").toEqual({
      name: "Group 1", agreed: [ids.Ann, ids.Bea, ids.Cat, ids.Eve].sort(), staked: [ids.Ann, ids.Bea].sort(), asked: [ids.Eve],
    });

    await signIn(e.eventId, e.email("Ann"));
    const said = await renameBet(stageId, "Group 1", OWN_NAME);
    const after = await asRead();
    expect({ name: after.name, staked: after.staked, asked: after.asked }, "a name put down by one of the game's own people holds no rename up").toEqual({
      name: OWN_NAME, staked: before.staked, asked: [ids.Eve],
    });
    expect(said).toEqual({ ok: true });
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Ann" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 500, Bea: -500, Cat: 0, Dot: 0, Eve: 0, Fay: 0, Gus: 0 });
  });

  /**
   * Group 1 has a low net at $5 under its name as well as the skins, ticked in, with Ann's and Bea's stakes, and Eve puts her name
   * down on the SKINS. The redraw writes the low net down as agreed between Ann, Bea, Cat and Eve, the group as it was. The games
   * under a name are one group's games, and that group is now the four written down, wherever they tee off: Eve is one of them,
   * so her name on the skins is no ask from outside, and Ann's rename is taken. It moves both games and no figure. Skins: two
   * stakes, $10, and Ann's 3 on the 1st is the only skin, Ann +$5.00, Bea -$5.00. Low net: two stakes, $10, Ann, one stroke under everybody else, is the
   * low net, Ann +$5.00, Bea -$5.00. Together Ann +$10.00, Bea -$10.00, nobody else.
   */
  it("a low net agreed under the name with Eve among its people, and her name put down on the skins: Ann's rename is taken, both games go under the new name, and the stakes settle Ann +$10.00", async () => {
    const made = await sevenOn(BEFORE);
    const { e, ids, stageId } = made;
    const { id: potId } = await prisma.skinsPot.create({
      data: {
        eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "Group 1", buyInCents: 500,
        entrants: { create: [ids.Ann, ids.Bea].map((playerId) => ({ playerId, confirmed: true })) },
      },
      select: { id: true },
    });
    const gameId = await e.game(stageId, "low-net", { buyInCents: 500, groupKey: "Group 1", entryMode: "opt-in" });
    await prisma.sideGameEntry.createMany({ data: [ids.Ann, ids.Bea].map((playerId) => ({ sideGameId: gameId, playerId, confirmed: true })) });
    await signIn(e.eventId, e.email("Eve"));
    expect(await requestSkinsEntry(stageId, false, "full", "Group 1", true), "fixture: Eve puts her name down on the skins").toMatchObject({ ok: true });
    await signIn(e.eventId, SECRETARY);
    expect(await saveTeeSheet(stageId, AFTER(ids), false, BEFORE(ids).savedAt), "fixture: the desk's redraw was refused").toMatchObject({ ok: true });
    const asRead = async () => {
      const game = await prisma.sideGame.findUniqueOrThrow({ where: { id: gameId }, select: { groupKey: true, agreedWith: true, entrants: { select: { playerId: true, confirmed: true } } } });
      const sheet = JSON.parse((await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true } })).teeSheet ?? "{}") as TeeSheet;
      return {
        skins: await nameOf(potId),
        pot: await thePot(potId),
        lowNet: game.groupKey,
        agreed: [...game.agreedWith].sort(),
        lowNetStaked: game.entrants.filter((r) => r.confirmed).map((r) => r.playerId).sort(),
        lowNetAsked: game.entrants.filter((r) => !r.confirmed).map((r) => r.playerId),
        eveOnTheSheetIn: sheet.groups.filter((g) => g.playerIds.includes(ids.Eve)).map((g) => g.name),
      };
    };
    const staged = {
      skins: "Group 1",
      pot: { buyInCents: 500, staked: [ids.Ann, ids.Bea].sort(), asked: [ids.Eve] },
      lowNet: "Group 1",
      agreed: [ids.Ann, ids.Bea, ids.Cat, ids.Eve].sort(),
      lowNetStaked: [ids.Ann, ids.Bea].sort(),
      lowNetAsked: [],
      eveOnTheSheetIn: ["Group 2"],
    };
    expect(await asRead(), "CONTROL: Eve's name is put down on the skins only, she tees off in Group 2 now, and the low net is written down between the four").toEqual(staged);

    await signIn(e.eventId, e.email("Ann"));
    const said = await renameBet(stageId, "Group 1", OWN_NAME);
    expect(await asRead(), "a name put down on a group's skins by one of the people its games were agreed between holds no rename up").toEqual({
      ...staged, skins: OWN_NAME, lowNet: OWN_NAME,
    });
    expect(said).toEqual({ ok: true });
    expect(await prisma.skinsPot.count({ where: { stageId, groupKey: "Group 1" } }) + await prisma.sideGame.count({ where: { stageId, groupKey: "Group 1" } }), "nothing is left under the old name").toBe(0);
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Ann" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual({ Ann: 1000, Bea: -1000, Cat: 0, Dot: 0, Eve: 0, Fay: 0, Gus: 0 });
  });

  /**
   * A low net friends started under a name of their own, "zz Eagles", with Ann's and Bea's stakes and Eve's name put down; the desk
   * then draws a group called that, without Eve. Nothing was written down as agreed, so the game goes by the sheet: Eve is outside it.
   */
  const eagles = async () => {
    const made = await sevenOn(BEFORE);
    const { e, ids, stageId } = made;
    const gameId = await e.game(stageId, "low-net", { buyInCents: 500, groupKey: "zz Eagles", entryMode: "opt-in" });
    await prisma.sideGameEntry.createMany({ data: [ids.Ann, ids.Bea].map((playerId) => ({ sideGameId: gameId, playerId, confirmed: true })) });
    await signIn(e.eventId, e.email("Eve"));
    expect(await requestSideGameEntry(gameId, true), "fixture: Eve puts her name down").toMatchObject({ ok: true });
    await signIn(e.eventId, SECRETARY);
    const sheet = sheetOf(ids, [["zz Eagles", ["Ann", "Bea", "Cat", "Dot"]], ["Group 2", ["Eve", "Fay", "Gus"]]]);
    expect(await saveTeeSheet(stageId, sheet, false, BEFORE(ids).savedAt), "fixture: the desk's redraw was refused").toMatchObject({ ok: true });
    const asRead = async () => {
      const row = await prisma.sideGame.findUniqueOrThrow({ where: { id: gameId }, select: { groupKey: true, agreedWith: true, entrants: { select: { playerId: true, confirmed: true } } } });
      const who = (confirmed: boolean) => row.entrants.filter((r) => r.confirmed === confirmed).map((r) => r.playerId).sort();
      return { name: row.groupKey, agreed: row.agreedWith, staked: who(true), asked: who(false) };
    };
    const asked = { name: "zz Eagles", agreed: [], staked: [ids.Ann, ids.Bea].sort(), asked: [ids.Eve] };
    expect(await asRead(), "fixture: the game goes by the sheet, and Eve's name is put down").toEqual(asked);
    return { ...made, gameId, asRead, asked };
  };

  it("a low net that goes by the sheet, Eve's name put down from outside the group: Ann's rename is refused in words, and nothing is changed", async () => {
    const { e, stageId, asRead, asked } = await eagles();
    await signIn(e.eventId, e.email("Ann"));
    const said = await renameBet(stageId, "zz Eagles", OWN_NAME);
    expect(await asRead(), "a group's game keeps its name while an ask from outside the group is on it").toEqual(asked);
    expect(said).toMatchObject({ ok: false, error: expect.stringContaining("not in this group now") });
  });

  it("a low net that goes by the sheet: Eve, outside the group, takes her own name off herself: taken; and she does not put it down again", async () => {
    const { e, gameId, asRead, asked } = await eagles();
    await signIn(e.eventId, e.email("Eve"));
    const off = await requestSideGameEntry(gameId, false);
    expect(await asRead(), "a name put down is its owner's to take off, wherever she tees off now").toEqual({ ...asked, asked: [] });
    expect(off).toMatchObject({ ok: true });
    expect(await requestSideGameEntry(gameId, true)).toMatchObject({ ok: false });
    expect(await asRead()).toEqual({ ...asked, asked: [] });
  });

  it("CONTROL: under the group's name Ann marks Eve paid: not taken, and Eve's name is still only put down", async () => {
    const { e, ids, stageId, potId } = await drawnOut("Eve");
    await signIn(e.eventId, e.email("Ann"));
    expect(await confirmSkinsEntry(stageId, false, "full", "Group 1", ids.Eve, true)).toMatchObject({ ok: false, error: expect.stringMatching(/[a-z]/i) });
    expect(await thePot(potId)).toEqual({ buyInCents: 500, staked: [ids.Ann, ids.Bea].sort(), asked: [ids.Eve] });
  });

  it("CONTROL: nobody's name is put down: Ann's rename is taken, and the two stakes are under the new name", async () => {
    const { e, ids, stageId, potId } = await drawnOut(null);
    await signIn(e.eventId, e.email("Ann"));
    expect(await renameBet(stageId, "Group 1", OWN_NAME)).toEqual({ ok: true });
    expect(await nameOf(potId)).toBe(OWN_NAME);
    expect(await thePot(potId)).toEqual({ buyInCents: 500, staked: [ids.Ann, ids.Bea].sort(), asked: [] });
  });

  it("CONTROL: the name put down is Cat's, who is still in the group: Ann's rename is taken", async () => {
    const { e, ids, stageId, potId } = await drawnOut("Cat");
    await signIn(e.eventId, e.email("Ann"));
    expect(await renameBet(stageId, "Group 1", OWN_NAME)).toEqual({ ok: true });
    expect(await nameOf(potId)).toBe(OWN_NAME);
    expect(await thePot(potId)).toEqual({ buyInCents: 500, staked: [ids.Ann, ids.Bea].sort(), asked: [ids.Cat] });
  });

  it("CONTROL: the desk gives it a name of its own with Eve's name on it: taken", async () => {
    const { e, ids, stageId, potId } = await drawnOut("Eve");
    await signIn(e.eventId, SECRETARY);
    expect(await renameBet(stageId, "Group 1", OWN_NAME)).toEqual({ ok: true });
    expect(await nameOf(potId)).toBe(OWN_NAME);
    expect(await thePot(potId)).toEqual({ buyInCents: 500, staked: [ids.Ann, ids.Bea].sort(), asked: [ids.Eve] });
  });
});
