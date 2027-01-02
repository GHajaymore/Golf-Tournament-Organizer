import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A SIDE GAME IS RUN BY ITS OWN PEOPLE, AND CHARGES NOBODY ELSE (30 Dec 2026).
 *
 * One name can stand over more than one game: the one agreed before a redraw, and one for whoever is in the group now. Each is
 * run by its own people (`whoseGame`, the one check every door asks), and a game under a new name keeps the people it had under the old one.
 *
 * The round is singles, Ann against Bea and Cat against Dot. Ann and Cat win every hole, so a Nassau at $5 is three bets won:
 * +$15.00 to the winner and -$15.00 to the loser, in the matches the game is on and in no other. "Group 1" is Ann and Bea and
 * "Group 2" Cat and Dot; the redraw, where a row makes it, changes them over.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-side-game-is-run-by-its-own-people.audit.test.ts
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
import { clubToday } from "@/lib/domain/club-clock";
import { NOT_IN_THIS_GAME, notAskedYet } from "@/lib/domain/game-press";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import { moneyClub, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-own-people";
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

const BEFORE = (ids: Ids) => sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Dot"]]], "2026-12-01T08:00:00.000Z");
const AFTER = (ids: Ids) => sheetOf(ids, [["Group 1", ["Cat", "Dot"]], ["Group 2", ["Ann", "Bea"]]]);
/** A stake box with nothing standing behind it, and the start form's press. */
const NEW = { saw: { buyInCents: null, stakeNote: null } };
const start = (...playerIds: string[]) => ({ start: { playerIds } });
const NOBODY = { Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 0, Fay: 0, Gus: 0 };
const ANN_AND_BEA = { ...NOBODY, Ann: 1500, Bea: -1500 };
const CAT_AND_DOT = { ...NOBODY, Cat: 1500, Dot: -1500 };

const WON = JSON.stringify(new Array(18).fill("A"));
/**
 * The two matches drawn and not a hole of them played. A group's game is settled before its first score (Golf, 30 Dec 2026), so a row whose
 * press a PLAYER makes on a game that stands is pressed on this, and played out afterwards where its figures are read.
 */
const NOT_PLAYED = JSON.stringify(new Array(18).fill(null));
const playedOut = (stageId: string) => prisma.match.updateMany({ where: { stageId }, data: { holes: WON } });

/** The round, its two matches won out (or as `holes` says), and whatever `first` puts on it; then the desk's redraw where `redraw` says so. Signed out. */
async function theRound(redraw: boolean, first: (m: Awaited<ReturnType<typeof sevenOn>>) => Promise<unknown> = async () => {}, holes = WON) {
  const made = await sevenOn(BEFORE);
  const { e, ids, stageId } = made;
  await first(made);
  if (redraw) {
    await signIn(e.eventId, SECRETARY);
    expect(await saveTeeSheet(stageId, AFTER(ids), false, BEFORE(ids).savedAt), "fixture: the desk's redraw was refused").toMatchObject({ ok: true });
  }
  await prisma.stage.update({ where: { id: stageId }, data: { type: "Round Robin", format: "Match Play" } });
  for (const [a, b] of [["Ann", "Bea"], ["Cat", "Dot"]] as const) {
    await prisma.match.create({
      data: { eventId: e.eventId, stageId, groupId: e.groupId, round: 1, playerAId: ids[a], playerBId: ids[b], holes },
    });
  }
  jar.clear();
  return made;
}
const birdiesOf = ({ e, stageId }: { e: MoneyEvent; stageId: string }) => e.game(stageId, "birdies", { buyInCents: 100, groupKey: "Group 1", entryMode: "opt-in" });
const kindsOn = async (stageId: string) => (await prisma.sideGame.findMany({ where: { stageId }, select: { kind: true }, orderBy: { kind: "asc" } })).map((g) => g.kind);
const theGame = (stageId: string, kind: string) =>
  prisma.sideGame.findFirstOrThrow({ where: { stageId, kind }, select: { id: true, groupKey: true, buyInCents: true, entrants: { select: { playerId: true } } } });

describe("a new game under a group's name is the group's that is out under it now", () => {
  it("Ann's birdie game stays hers after the redraw; a Nassau under the same name is Cat's and Dot's, and Ann's press writes none", async () => {
    const { e, stageId } = await theRound(true, birdiesOf);
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "nassau", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: false });
    expect(await saveSideGame(stageId, "match", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: false });
    expect(await kindsOn(stageId)).toEqual(["birdies"]);
    expect(await figures(e)).toEqual(NOBODY);
  });

  it("the same where Ann has a stake in the birdie game", async () => {
    const { e, stageId } = await theRound(true, async (m) => {
      await prisma.sideGameEntry.create({ data: { sideGameId: await birdiesOf(m), playerId: m.ids.Ann, confirmed: true } });
    });
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "nassau", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: false });
    expect(await figures(e)).toEqual(NOBODY);
  });

  it("the same of a pot: Ann's press for a low gross game under the name writes none", async () => {
    const { e, stageId } = await theRound(true, birdiesOf);
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "low-gross", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: false });
    expect(await kindsOn(stageId)).toEqual(["birdies"]);
  });

  it("CONTROL: Ann sets a Nassau in her own group: taken, on her match and no other", async () => {
    const { e, stageId } = await theRound(false);
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "nassau", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: true });
    expect(await figures(e)).toEqual(ANN_AND_BEA);
  });

  it("CONTROL: after the redraw Ann still changes the birdie game she agreed, and the desk sets a Nassau for the group out now", async () => {
    const { e, stageId } = await theRound(true, birdiesOf, NOT_PLAYED);
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "birdies", 200, "Group 1", undefined, seenAt(100))).toMatchObject({ ok: true });
    expect((await theGame(stageId, "birdies")).buyInCents).toBe(200);
    await playedOut(stageId);
    await signIn(e.eventId, SECRETARY);
    expect(await saveSideGame(stageId, "nassau", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: true });
    expect(await figures(e)).toEqual(CAT_AND_DOT);
  });
});

describe("two games of one name: each is run by its own people", () => {
  it("a low gross game the desk made for the group out now: Ann at its stake box, its tick list and Remove changes nothing", async () => {
    const { e, ids, stageId } = await theRound(true, birdiesOf);
    await signIn(e.eventId, SECRETARY);
    expect(await saveSideGame(stageId, "low-gross", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: true });
    const { id } = await theGame(stageId, "low-gross");
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "low-gross", 900, "Group 1", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect(await setSideGameEntrants(id, [ids.Cat, ids.Dot])).toMatchObject({ ok: false });
    expect(await removeSideGame(id)).toMatchObject({ ok: false });
    expect(await theGame(stageId, "low-gross")).toMatchObject({ id, buyInCents: 500, entrants: [] });
  });

  it("a Nassau the desk made for the group out now: Ann's press leaves it at $5", async () => {
    const { e, stageId } = await theRound(true, birdiesOf);
    await signIn(e.eventId, SECRETARY);
    expect(await saveSideGame(stageId, "nassau", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: true });
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "nassau", 900, "Group 1", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect(await figures(e)).toEqual(CAT_AND_DOT);
  });
});

describe("a name of the players' own", () => {
  it("a game between sides is not started under it by a player: Gus's press writes none, from a stake box or the start form", async () => {
    const { e, ids, stageId } = await theRound(false);
    await signIn(e.eventId, e.email("Gus"));
    for (const kind of ["nassau", "match"]) {
      expect(await saveSideGame(stageId, kind, 500, "zz friends", undefined, NEW)).toMatchObject({ ok: false });
      expect(await saveSideGame(stageId, kind, 500, "zz friends", "", start(ids.Gus))).toMatchObject({ ok: false });
    }
    expect(await kindsOn(stageId)).toEqual([]);
    expect(await figures(e)).toEqual(NOBODY);
  });

  it("CONTROL: a birdie game is: Gus starts it with himself in, and changes its stake", async () => {
    const { e, ids, stageId } = await theRound(false);
    await signIn(e.eventId, e.email("Gus"));
    expect(await saveSideGame(stageId, "birdies", 500, "zz friends", "", start(ids.Gus))).toMatchObject({ ok: true });
    expect(await saveSideGame(stageId, "birdies", 600, "zz friends", undefined, seenAt(500))).toMatchObject({ ok: true });
    expect(await theGame(stageId, "birdies")).toMatchObject({ buyInCents: 600, entrants: [{ playerId: ids.Gus }] });
  });
});

describe("a group's game under a new name", () => {
  it("Ann renames her group's Nassau: the same two people, the same figures", async () => {
    const { e, stageId } = await theRound(false);
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSideGame(stageId, "nassau", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: true });
    expect(await figures(e)).toEqual(ANN_AND_BEA);
    expect(await renameBet(stageId, "Group 1", "zz pals")).toEqual({ ok: true });
    expect((await theGame(stageId, "nassau")).groupKey).toBe("zz pals");
    expect(await figures(e)).toEqual(ANN_AND_BEA);
  });

  it("the same of an everyone-in birdie game: Ann's and Bea's $5 before, and theirs alone after", async () => {
    const { e, ids, stageId } = await theRound(false, ({ e, stageId }) => e.game(stageId, "birdies", { buyInCents: 500, groupKey: "Group 1" }));
    const birdie = [3, ...new Array(17).fill(4)];
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Ann" ? birdie : new Array(18).fill(4));
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const theirs = { ...NOBODY, Ann: 500, Bea: -500 };
    expect(await figures(e)).toEqual(theirs);
    await signIn(e.eventId, e.email("Ann"));
    expect(await renameBet(stageId, "Group 1", "zz pals")).toEqual({ ok: true });
    expect(await figures(e)).toEqual(theirs);
  });
});

describe("an everyone-in game whose group has left the tournament", () => {
  /** Group 1's everyone-in birdies at $5; Ann and Cat each make a 3 on the 1st; `gone` have withdrawn; the round is closed. */
  const played = async (gone: readonly Seven[]) => {
    const { e, ids, stageId } = await theRound(false, ({ e, stageId }) => e.game(stageId, "birdies", { buyInCents: 500, groupKey: "Group 1" }));
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Cat" || w === "Ann" ? [3, ...new Array(17).fill(4)] : new Array(18).fill(4));
    await prisma.player.updateMany({ where: { id: { in: gone.map((w) => ids[w]) } }, data: { status: "withdrawn" } });
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    return figures(e);
  };

  it("Ann and Bea both gone: it holds nobody, and nobody in the field owes or is owed anything by it", async () => {
    expect(await played(["Ann", "Bea"])).toEqual(NOBODY);
  });

  it("CONTROL: both there: Ann's birdie wins Bea's $5, and Cat's is not in it", async () => {
    expect(await played([])).toEqual({ ...NOBODY, Ann: 500, Bea: -500 });
  });
});

// ── The skins under a group's name, and names that change ───────────────────

type Made = Awaited<ReturnType<typeof sevenOn>>;
const skinsOf = (m: Made, scope: string, who: readonly Seven[]) =>
  prisma.skinsPot.create({
    data: { eventId: m.e.eventId, stageId: m.stageId, net: false, scope, groupKey: "Group 1", buyInCents: 200, entrants: { create: who.map((w) => ({ playerId: m.ids[w], confirmed: true })) } },
  });
/** One skins game under any name: its buy-in and the names whose stake is in it. */
async function skinsNow(m: Made, scope: string) {
  const pot = await prisma.skinsPot.findFirstOrThrow({ where: { stageId: m.stageId, scope }, select: { buyInCents: true, entrants: { where: { confirmed: true }, select: { playerId: true } } } });
  return { buyInCents: pot.buyInCents, staked: SEVEN.filter((w) => pot.entrants.some((r) => r.playerId === m.ids[w])) };
}

/** The desk saves another sheet over the one that stands. */
async function redraw(m: Made, sheet: TeeSheet) {
  await signIn(m.e.eventId, SECRETARY);
  const { teeSheet } = await prisma.stage.findUniqueOrThrow({ where: { id: m.stageId }, select: { teeSheet: true } });
  expect(await saveTeeSheet(m.stageId, sheet, false, JSON.parse(teeSheet).savedAt), "fixture: the desk's sheet was refused").toMatchObject({ ok: true });
}

describe("a group's skins game after the redraw is the people's whose stakes are in it", () => {
  it("Ann ticks Cat in once Cat has put her own name down, and not before", async () => {
    const m = await theRound(true, (m) => skinsOf(m, "full", ["Ann"]), NOT_PLAYED);
    const { e, ids, stageId } = m;
    await signIn(e.eventId, e.email("Ann"));
    expect(await setSkinsEntrants(stageId, false, "full", [ids.Ann, ids.Cat], "Group 1")).toEqual({ ok: false, error: notAskedYet(1) });
    expect((await skinsNow(m, "full")).staked).toEqual(["Ann"]);
    await signIn(e.eventId, e.email("Cat"));
    expect(await requestSkinsEntry(stageId, false, "full", "Group 1", true)).toMatchObject({ ok: true });
    await signIn(e.eventId, e.email("Ann"));
    expect(await setSkinsEntrants(stageId, false, "full", [ids.Ann, ids.Cat], "Group 1")).toMatchObject({ ok: true });
    expect((await skinsNow(m, "full")).staked).toEqual(["Ann", "Cat"]);
  });

  it("Ann's All 18 and Cat's Front 9 stand under one name: neither changes the other's stake, ticks in it, or removes it", async () => {
    const m = await theRound(true, (m) => skinsOf(m, "full", ["Ann", "Bea"]), NOT_PLAYED);
    const { e, ids, stageId } = m;
    await signIn(e.eventId, e.email("Cat"));
    expect(await saveSkinsPot(stageId, { buyInCents: 300, net: false, scope: "front", groupKey: "Group 1", ...NEW })).toMatchObject({ ok: true });
    expect(await setSkinsEntrants(stageId, false, "front", [ids.Cat, ids.Dot], "Group 1")).toMatchObject({ ok: true });
    for (const [who, scope, cents] of [["Ann", "front", 300], ["Cat", "full", 200]] as const) {
      const before = await skinsNow(m, scope);
      await signIn(e.eventId, e.email(who));
      expect(await saveSkinsPot(stageId, { buyInCents: 900, net: false, scope, groupKey: "Group 1", ...seenAt(cents) })).toMatchObject({ ok: false });
      expect(await setSkinsEntrants(stageId, false, scope, [], "Group 1")).toMatchObject({ ok: false });
      expect(await confirmSkinsEntry(stageId, false, scope, "Group 1", ids[scope === "front" ? "Dot" : "Bea"], false)).toMatchObject({ ok: false });
      expect(await removeSkinsPot(stageId, false, scope, "Group 1")).toMatchObject({ ok: false });
      expect(await skinsNow(m, scope)).toEqual(before);
    }
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 200, staked: ["Ann", "Bea"] });
    expect(await skinsNow(m, "front")).toEqual({ buyInCents: 300, staked: ["Cat", "Dot"] });
  });

  it("on a nine-hole round the three names of the holes are one game, and Cat's press by another of them changes nothing of Ann's", async () => {
    const m = await theRound(true, (m) => skinsOf(m, "full", ["Ann", "Bea"]));
    await prisma.stage.update({ where: { id: m.stageId }, data: { holes: 9 } });
    await signIn(m.e.eventId, m.e.email("Cat"));
    expect(await saveSkinsPot(m.stageId, { buyInCents: 900, net: false, scope: "back", groupKey: "Group 1", ...seenAt(200) })).toMatchObject({ ok: false });
    expect(await removeSkinsPot(m.stageId, false, "front", "Group 1")).toMatchObject({ ok: false });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 200, staked: ["Ann", "Bea"] });
  });

  it("CONTROL: with no redraw Bea, in the group and not in the skins yet, changes the buy-in and ticks herself in", async () => {
    const m = await theRound(false, (m) => skinsOf(m, "full", ["Ann"]), NOT_PLAYED);
    await signIn(m.e.eventId, m.e.email("Bea"));
    expect(await saveSkinsPot(m.stageId, { buyInCents: 300, net: false, scope: "full", groupKey: "Group 1", ...seenAt(200) })).toMatchObject({ ok: true });
    expect(await setSkinsEntrants(m.stageId, false, "full", [m.ids.Ann, m.ids.Bea], "Group 1")).toMatchObject({ ok: true });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 300, staked: ["Ann", "Bea"] });
  });

  it("Bea paid in and has withdrawn: Ann leaves the buy-in as it was, not paid in or paid in; the desk changes it", async () => {
    const m = await theRound(false, (m) => skinsOf(m, "full", ["Bea"]), NOT_PLAYED);
    const { e, ids, stageId } = m;
    await prisma.player.update({ where: { id: ids.Bea }, data: { status: "withdrawn" } });
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify(sheetOf(ids, [["Group 1", ["Ann"]], ["Group 2", ["Cat", "Dot"]]])) } });
    const save = (buyInCents: number, seen: number) => saveSkinsPot(stageId, { buyInCents, net: false, scope: "full", groupKey: "Group 1", ...seenAt(seen) });
    await signIn(e.eventId, e.email("Ann"));
    expect(await save(300, 200)).toMatchObject({ ok: false });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 200, staked: ["Bea"] });
    await signIn(e.eventId, SECRETARY);
    expect(await save(300, 200)).toMatchObject({ ok: true });
    await prisma.skinsEntry.create({ data: { potId: (await prisma.skinsPot.findFirstOrThrow({ where: { stageId } })).id, playerId: ids.Ann, confirmed: true } });
    await signIn(e.eventId, e.email("Ann"));
    // Paid in or not (Golf, 30 Dec 2026): the price Bea agreed is not changed for her once she has left.
    expect(await save(400, 300)).toMatchObject({ ok: false, error: expect.stringContaining("has paid into this game and has left the tournament") });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 300, staked: ["Ann", "Bea"] });
    await signIn(e.eventId, SECRETARY);
    expect(await save(400, 300)).toMatchObject({ ok: true });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 400, staked: ["Ann", "Bea"] });
  });

  it("a stake in Cat's Front 9 is a word for Cat's Front 9: Ann ticks neither Cat nor Dot into her All 18 by it", async () => {
    const m = await theRound(true, (m) => skinsOf(m, "full", ["Ann", "Bea"]), NOT_PLAYED);
    await skinsOf(m, "front", ["Cat", "Dot"]);
    await signIn(m.e.eventId, m.e.email("Ann"));
    const everybody = [m.ids.Ann, m.ids.Bea, m.ids.Cat, m.ids.Dot];
    expect(await setSkinsEntrants(m.stageId, false, "full", everybody, "Group 1")).toEqual({ ok: false, error: notAskedYet(2) });
    expect((await skinsNow(m, "full")).staked).toEqual(["Ann", "Bea"]);
  });

  it("CONTROL: a stake in a game Ann has paid into too is a word for the next one: Ann brings Bea from All 18 into a Back 9", async () => {
    const m = await theRound(false, async (m) => {
      await prisma.skinsPot.updateMany({ where: { id: (await skinsOf(m, "full", ["Ann", "Bea"])).id }, data: { groupKey: "zz pals" } });
    }, NOT_PLAYED);
    const { e, ids, stageId } = m;
    await signIn(e.eventId, e.email("Ann"));
    expect(await saveSkinsPot(stageId, { buyInCents: 100, net: false, scope: "back", groupKey: "zz pals", start: { playerIds: [ids.Ann, ids.Bea] } })).toMatchObject({ ok: true });
    expect(await skinsNow(m, "back")).toEqual({ buyInCents: 100, staked: ["Ann", "Bea"] });
  });

  it("two redraws, and Cat and Dot agree a birdie game between them: the skins Ann and Bea paid into are still Ann's and Bea's", async () => {
    const m = await sevenOn(BEFORE);
    await skinsOf(m, "full", ["Ann", "Bea"]);
    const { e, ids, stageId } = m;
    await redraw(m, AFTER(ids));
    await signIn(e.eventId, e.email("Cat"));
    expect(await saveSideGame(stageId, "birdies", 100, "Group 1", undefined, NEW)).toMatchObject({ ok: true });
    await redraw(m, sheetOf(ids, [["Group 1", ["Eve", "Fay"]], ["Group 2", ["Ann", "Bea"]], ["Group 3", ["Cat", "Dot"]]]));
    await signIn(e.eventId, e.email("Cat"));
    expect(await saveSkinsPot(stageId, { buyInCents: 900, net: false, scope: "full", groupKey: "Group 1", ...seenAt(200) })).toMatchObject({ ok: false });
    expect(await removeSkinsPot(stageId, false, "full", "Group 1")).toMatchObject({ ok: false });
    // And with a second agreement under the name, Ann's and Bea's own, it is still one agreement that has to hold them all.
    await e.game(stageId, "low-gross", { buyInCents: 100, groupKey: "Group 1", entryMode: "opt-in", agreedWith: [ids.Ann, ids.Bea] });
    expect(await saveSkinsPot(stageId, { buyInCents: 900, net: false, scope: "full", groupKey: "Group 1", ...seenAt(200) })).toMatchObject({ ok: false });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 200, staked: ["Ann", "Bea"] });
    await signIn(e.eventId, e.email("Bea"));
    expect(await saveSkinsPot(stageId, { buyInCents: 300, net: false, scope: "full", groupKey: "Group 1", ...seenAt(200) })).toMatchObject({ ok: true });
  });
});

describe("a name is changed by somebody every game under it belongs to", () => {
  it("Ann's birdies and the desk's low gross for the group out now: Ann's press for a new name changes neither", async () => {
    const { e, stageId } = await theRound(true, birdiesOf);
    await signIn(e.eventId, SECRETARY);
    expect(await saveSideGame(stageId, "low-gross", 500, "Group 1", undefined, NEW)).toMatchObject({ ok: true });
    await signIn(e.eventId, e.email("Ann"));
    expect(await renameBet(stageId, "Group 1", "zz pals")).toMatchObject({ ok: false });
    expect([(await theGame(stageId, "birdies")).groupKey, (await theGame(stageId, "low-gross")).groupKey]).toEqual(["Group 1", "Group 1"]);
  });

  it("an everyone-in game the desk runs under a name of its own: Cat changes neither its stake nor its name", async () => {
    const { e, stageId } = await theRound(false, ({ e, stageId }) => e.game(stageId, "birdies", { buyInCents: 500, groupKey: "zz sweep" }));
    await signIn(e.eventId, e.email("Cat"));
    expect(await saveSideGame(stageId, "birdies", 900, "zz sweep", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect(await renameBet(stageId, "zz sweep", "Group 2")).toMatchObject({ ok: false });
    expect(await theGame(stageId, "birdies")).toMatchObject({ groupKey: "zz sweep", buyInCents: 500 });
  });
});

describe("a game started before the sheet gave its name to a group", () => {
  /** Gus starts "Group 2" with himself in; then the desk's sheet makes Group 2 Cat and Dot. */
  const early = async () => {
    const m = await sevenOn((ids) => sheetOf(ids, [["Group 1", ["Ann", "Bea"]]], "2026-12-01T08:00:00.000Z"));
    await signIn(m.e.eventId, m.e.email("Gus"));
    expect(await saveSideGame(m.stageId, "birdies", 500, "Group 2", "", start(m.ids.Gus))).toMatchObject({ ok: true });
    await signIn(m.e.eventId, SECRETARY);
    expect(await saveTeeSheet(m.stageId, BEFORE(m.ids), false, "2026-12-01T08:00:00.000Z")).toMatchObject({ ok: true });
    return { ...m, game: await theGame(m.stageId, "birdies") };
  };

  it("it is still Gus's: he ticks Cat in once she has put her own name down, and not before", async () => {
    const { e, ids, stageId, game } = await early();
    await signIn(e.eventId, e.email("Gus"));
    expect(await setSideGameEntrants(game.id, [ids.Gus, ids.Cat])).toEqual({ ok: false, error: notAskedYet(1) });
    expect((await theGame(stageId, "birdies")).entrants).toEqual([{ playerId: ids.Gus }]);
    await signIn(e.eventId, e.email("Cat"));
    expect(await requestSideGameEntry(game.id, true)).toMatchObject({ ok: true });
    await signIn(e.eventId, e.email("Gus"));
    expect(await confirmSideGameEntry(game.id, ids.Cat, true)).toMatchObject({ ok: true });
  });

  it("Dot, in Group 2 on the sheet and not in the game, changes nothing of it", async () => {
    const { e, stageId, game } = await early();
    await signIn(e.eventId, e.email("Dot"));
    expect(await saveSideGame(stageId, "birdies", 900, "Group 2", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect(await removeSideGame(game.id)).toMatchObject({ ok: false });
    expect(await renameBet(stageId, "Group 2", "zz pals")).toMatchObject({ ok: false });
    expect(await theGame(stageId, "birdies")).toEqual(game);
  });

  it("nor after the desk draws Group 2 once more: Cat, in it before and after, changes nothing, and Gus still does", async () => {
    const m = await early();
    await redraw(m, sheetOf(m.ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Fay"]]]));
    await signIn(m.e.eventId, m.e.email("Cat"));
    expect(await saveSideGame(m.stageId, "birdies", 900, "Group 2", undefined, seenAt(500))).toMatchObject({ ok: false });
    expect(await theGame(m.stageId, "birdies")).toEqual(m.game);
    await signIn(m.e.eventId, m.e.email("Gus"));
    expect(await saveSideGame(m.stageId, "birdies", 600, "Group 2", undefined, seenAt(500))).toMatchObject({ ok: true });
  });
});

/**
 * A NAME PUT DOWN, AND THEN ANOTHER GROUP (30 Dec 2026). Cat starts Group 1's $5 skins with nobody ticked in and Dot puts her own name
 * down; the desk's next sheet makes Group 1 Eve and Fay. Eve runs it as one of the group now, so she ticks in her own group and nobody
 * else. A stake never taken is nobody's money: every figure is nought when the round is settled.
 */
describe("somebody who runs a game as one of its group ticks in that group and nobody else", () => {
  const EVE_AND_FAY = (ids: Ids) => sheetOf(ids, [["Group 1", ["Eve", "Fay"]], ["Group 2", ["Ann", "Bea"]], ["Group 3", ["Cat", "Dot"]]]);
  const asks = async (m: Made, who: Seven) => {
    await signIn(m.e.eventId, m.e.email(who));
    expect(await requestSkinsEntry(m.stageId, false, "full", "Group 1", true), `fixture: ${who} asks`).toMatchObject({ ok: true });
  };
  const ticksIn = async (m: Made, email: string, who: Seven) => {
    await signIn(m.e.eventId, email);
    return confirmSkinsEntry(m.stageId, false, "full", "Group 1", m.ids[who], true);
  };
  /** Group 1 is Cat and Dot; Cat's game, Dot's name down on it, and Cat's own stake in where `catPaid`; then the redraw. */
  const asked = async (catPaid: boolean) => {
    const m = await sevenOn((ids) => ({ ...AFTER(ids), savedAt: "2026-12-01T08:00:00.000Z" }));
    await signIn(m.e.eventId, m.e.email("Cat"));
    expect(await saveSkinsPot(m.stageId, { buyInCents: 500, net: false, scope: "full", groupKey: "Group 1", ...NEW }), "fixture: Cat's start").toMatchObject({ ok: true });
    if (catPaid) expect(await setSkinsEntrants(m.stageId, false, "full", [m.ids.Cat], "Group 1"), "fixture: Cat's stake").toMatchObject({ ok: true });
    await asks(m, "Dot");
    await redraw(m, EVE_AND_FAY(m.ids));
    return m;
  };

  it("Eve does not tick Dot in: no stake is taken, and nobody owes anything", async () => {
    const m = await asked(false);
    const { e, ids, stageId } = m;
    expect(await ticksIn(m, e.email("Eve"), "Dot")).toEqual({ ok: false, error: NOT_IN_THIS_GAME });
    expect((await skinsNow(m, "full")).staked).toEqual([]);
    for (const w of SEVEN) await e.card(stageId, ids[w], [w === "Eve" ? 3 : 4, ...new Array(17).fill(4)]);
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await figures(e)).toEqual(NOBODY);
  });

  it("nor once her own stake is in; and with Dot's name still down she sets the buy-in, is ticked in, and ticks Fay in", async () => {
    const m = await asked(false);
    const { e, ids, stageId } = m;
    await signIn(e.eventId, e.email("Eve"));
    expect(await saveSkinsPot(stageId, { buyInCents: 700, net: false, scope: "full", groupKey: "Group 1", ...seenAt(500) })).toMatchObject({ ok: true });
    expect(await setSkinsEntrants(stageId, false, "full", [ids.Eve], "Group 1")).toMatchObject({ ok: true });
    expect(await ticksIn(m, e.email("Eve"), "Dot")).toEqual({ ok: false, error: NOT_IN_THIS_GAME });
    await asks(m, "Fay");
    expect(await ticksIn(m, e.email("Eve"), "Fay")).toMatchObject({ ok: true });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 700, staked: ["Eve", "Fay"] });
  });

  it("CONTROL: Cat, paid in before the redraw, still ticks Dot in", async () => {
    const m = await asked(true);
    expect(await ticksIn(m, m.e.email("Cat"), "Dot")).toMatchObject({ ok: true });
    expect(await skinsNow(m, "full")).toEqual({ buyInCents: 500, staked: ["Cat", "Dot"] });
  });

  it("CONTROL: the desk ticks Dot in", async () => {
    const m = await asked(false);
    expect(await ticksIn(m, SECRETARY, "Dot")).toMatchObject({ ok: true });
    expect((await skinsNow(m, "full")).staked).toEqual(["Dot"]);
  });

  it("the same of friends' birdies whose name the desk then gives a group: Eve, of that group, does not tick Dot in, and Dot has no stake", async () => {
    const m = await sevenOn((ids) => sheetOf(ids, [["Group 1", ["Ann", "Bea"]]], "2026-12-01T08:00:00.000Z"));
    const { e, ids, stageId } = m;
    await signIn(e.eventId, e.email("Cat"));
    expect(await saveSideGame(stageId, "birdies", 500, "Group 2", undefined, NEW), "fixture: Cat's start").toMatchObject({ ok: true });
    const { id } = await theGame(stageId, "birdies");
    await signIn(e.eventId, e.email("Dot"));
    expect(await requestSideGameEntry(id, true), "fixture: Dot asks").toMatchObject({ ok: true });
    await redraw(m, sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Eve", "Fay"]]]));
    await signIn(e.eventId, e.email("Eve"));
    expect(await confirmSideGameEntry(id, ids.Dot, true)).toEqual({ ok: false, error: NOT_IN_THIS_GAME });
    expect(await prisma.sideGameEntry.count({ where: { sideGameId: id, confirmed: true } })).toBe(0);
  });
});

/**
 * The ordinary use, whole: a player starts a game, the others say yes, it is given a better name, somebody else in it changes
 * the stake, and it settles. Birdies, $5 then $6 a head, Gus, Eve and Fay in it; Gus's 3 on the 1st is the only birdie. Three
 * stakes, $18, all his: Gus +$12.00, Eve and Fay -$6.00 each.
 */
describe("CONTROL: a game of the players' own, from the start to the settle-up", () => {
  const settle = async ({ e, ids, stageId }: Made) => {
    for (const w of SEVEN) await e.card(stageId, ids[w], w === "Gus" ? [3, ...new Array(17).fill(4)] : new Array(18).fill(4));
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  };

  it("birdies: started, asked into, ticked in, renamed, re-priced by Eve, and settled", async () => {
    const m = await theRound(false);
    const { e, ids, stageId } = m;
    const asked = async () => {
      const { id } = await theGame(stageId, "birdies");
      for (const w of ["Eve", "Fay"] as const) {
        await signIn(e.eventId, e.email(w));
        expect(await requestSideGameEntry(id, true)).toMatchObject({ ok: true });
      }
      return id;
    };
    await signIn(e.eventId, e.email("Gus"));
    expect(await saveSideGame(stageId, "birdies", 500, "zz fiends", "", start(ids.Gus))).toMatchObject({ ok: true });
    const id = await asked();
    await signIn(e.eventId, e.email("Gus"));
    expect(await setSideGameEntrants(id, [ids.Gus, ids.Eve, ids.Fay])).toMatchObject({ ok: true });
    expect(await renameBet(stageId, "zz fiends", "zz friends")).toEqual({ ok: true });
    await signIn(e.eventId, e.email("Eve"));
    expect(await saveSideGame(stageId, "birdies", 600, "zz friends", undefined, seenAt(500))).toMatchObject({ ok: true });
    await settle(m);
    expect(await figures(e)).toEqual({ ...NOBODY, Gus: 1200, Eve: -600, Fay: -600 });
  });

  it("skins: the same, on the 1st alone", async () => {
    const m = await theRound(false);
    const { e, ids, stageId } = m;
    await signIn(e.eventId, e.email("Gus"));
    expect(await saveSkinsPot(stageId, { buyInCents: 500, net: false, scope: "full", groupKey: "zz fiends", start: { playerIds: [ids.Gus] } })).toMatchObject({ ok: true });
    for (const w of ["Eve", "Fay"] as const) {
      await signIn(e.eventId, e.email(w));
      expect(await requestSkinsEntry(stageId, false, "full", "zz fiends", true)).toMatchObject({ ok: true });
    }
    await signIn(e.eventId, e.email("Gus"));
    expect(await setSkinsEntrants(stageId, false, "full", [ids.Gus, ids.Eve, ids.Fay], "zz fiends")).toMatchObject({ ok: true });
    expect(await renameBet(stageId, "zz fiends", "zz friends")).toEqual({ ok: true });
    await signIn(e.eventId, e.email("Eve"));
    expect(await saveSkinsPot(stageId, { buyInCents: 600, net: false, scope: "full", groupKey: "zz friends", ...seenAt(500) })).toMatchObject({ ok: true });
    await settle(m);
    expect(await figures(e)).toEqual({ ...NOBODY, Gus: 1200, Eve: -600, Fay: -600 });
  });
});
