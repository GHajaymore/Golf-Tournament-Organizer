import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A GROUP'S GAME IS SETTLED BEFORE ITS FIRST SCORE (Golf, 30 Dec 2026).
 *
 * From the first saved score, in that round, of anybody in a game the players run themselves, its players change neither what it is
 * played for, nor who is in it, nor whether it stands; the desk still does until the tournament is completed.
 *
 * Eight in the field. Group 1 is Ann, Bea, Cat and Dot, and the game is theirs at $5 a head. Everybody goes round in level fours off
 * scratch, except that Dot has a 3 on the 1st: the low net and the only skin are hers. Four stakes are $20, so Dot is +$15.00 and the
 * other three are -$5.00 each. At $20 a head she would be +$60.00 and they -$20.00. Each row reads the game's row, the people in it
 * and the money.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-groups-game-is-settled-before-its-first-score.audit.test.ts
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
import { startedForPlayers } from "@/lib/services/game-access";
import { clubToday } from "@/lib/domain/club-clock";
import { GAME_HAS_STARTED, STAKE_IS_SETTLED } from "@/lib/domain/pot-entry";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import { holesOf, LEVEL, moneyClub } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-game-settled";
const club = moneyClub(prisma, TAG);
const DESK = `${TAG}.desk@example.invalid`;

const EIGHT = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay", "Gus", "Hal"] as const;
type Eight = (typeof EIGHT)[number];
const FOUR = ["Ann", "Bea", "Cat", "Dot"] as const satisfies readonly Eight[];
const THREE = ["Ann", "Bea", "Cat"] as const satisfies readonly Eight[];

const TAKEN = { ok: true };
const SETTLED = { ok: false, error: STAKE_IS_SETTLED };
/** A stake box's refusal carries the stake the club holds, so the box is put back to it. */
const SETTLED_AT_5 = { ...SETTLED, changed: { buyInCents: 500, stakeNote: "" } };
const WHO_IS_SETTLED = { ok: false, error: GAME_HAS_STARTED };

const ONE_HOLE = [5, ...new Array(17).fill(null)] as (number | null)[];
const NO_HOLE = new Array(18).fill(null) as (number | null)[];
const NOBODY: Record<Eight, number> = { Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 0, Fay: 0, Gus: 0, Hal: 0 };
const AT_5 = { ...NOBODY, Ann: -500, Bea: -500, Cat: -500, Dot: 1500 };
const AT_20 = { ...NOBODY, Ann: -2000, Bea: -2000, Cat: -2000, Dot: 6000 };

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
const SAVED_AT = "2026-12-01T08:00:00.000Z";
const sheetOf = (id: Record<Eight, string>, groups: ReadonlyArray<readonly Eight[]>, savedAt = ""): TeeSheet => ({
  savedAt,
  startType: "tee",
  groups: groups.map((who, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i}0 AM`, playerIds: who.map((w) => id[w]) })),
  byHand: [],
});

type Day = Awaited<ReturnType<typeof day>>;
/** A tournament under way with eight players in two groups and one round, the desk's account and everybody's own. Nobody has a score. */
async function day(round: { type?: string; format?: string } = {}) {
  const e = await club.event();
  const id = { ...e.id } as Record<Eight, string>;
  for (const [i, w] of EIGHT.entries()) id[w] ??= await e.player(w, { seed: i + 1 });
  const account = (email: string, role: string) => ({ eventId: e.eventId, email, name: `${TAG} ${role}`, role });
  await prisma.account.createMany({ data: [account(DESK, "admin"), ...EIGHT.map((w) => account(e.email(w), "player"))] });
  const teeSheet = JSON.stringify(sheetOf(id, [FOUR, ["Eve", "Fay", "Gus", "Hal"]], SAVED_AT));
  const stageId = await e.stage({ playedOn: aWeekAhead(), teeSheet, ...round });
  return {
    e, id, stageId,
    as: (w: Eight) => signIn(e.eventId, e.email(w)),
    asDesk: () => signIn(e.eventId, DESK),
    /** A player's card as score entry files it, over whatever was there. */
    card: (w: Eight, strokes: readonly (number | null)[]) => {
      const card = { strokes: JSON.stringify(strokes), status: strokes.includes(null) ? "entered" : "approved" };
      return prisma.scorecard.upsert({
        where: { stageId_playerId: { stageId, playerId: id[w] } },
        update: card,
        create: { eventId: e.eventId, stageId, playerId: id[w], ...card },
      });
    },
    /** What each of them has won or lost at the games, in cents, off the ledger their own Money screen reads. */
    money: async () => {
      const out = {} as Record<Eight, number>;
      for (const w of EIGHT) out[w] = (await moneyFor(e.eventId, e.email(w))).gamesCents;
      return out;
    },
  };
}

/** Every card in and approved, level but for a 3 on each hole named, and the round closed. */
async function finish(d: Day, threes: Partial<Record<Eight, number>> = { Dot: 1 }) {
  for (const w of EIGHT) await d.card(w, LEVEL.map((par, i) => (i + 1 === threes[w] ? 3 : par)));
  await prisma.stage.update({ where: { id: d.stageId }, data: { closedAt: new Date() } });
}

const MATCH_PLAY = { type: "Round Robin", format: "Match Play" };
/** Group 1's two singles, Ann against Bea and Cat against Dot. */
async function singles(d: Day, annAndBea: string, catAndDot: string, conceded?: Eight) {
  for (const [a, b, holes, by] of [["Ann", "Bea", annAndBea, conceded], ["Cat", "Dot", catAndDot, undefined]] as const) {
    await prisma.match.create({
      data: {
        eventId: d.e.eventId, stageId: d.stageId, groupId: d.e.groupId, round: 1, playerAId: d.id[a], playerBId: d.id[b],
        holes: holesOf(holes), forfeitedBy: by ? d.id[by] : "",
      },
    });
  }
}

interface Answer {
  ok: boolean;
  error?: string;
}
interface Standing {
  groupKey: string;
  buyInCents: number;
  stakeNote: string;
  in: Eight[];
}
/** One kind of game, and the doors its players press. There is one game on the round, so it is found by the round. */
interface Game {
  title: string;
  /** The name it goes under. */
  name: string;
  /** At $5 a head, with these people's stakes in. */
  open: (d: Day, staked: readonly Eight[]) => Promise<unknown>;
  start: (d: Day, who: readonly Eight[]) => Promise<Answer>;
  /** Its stake box, which showed $5 and no note. */
  stake: (d: Day, buyInCents: number, note?: string, name?: string) => Promise<Answer>;
  remove: (d: Day) => Promise<Answer>;
  tickIn: (d: Day, who: readonly Eight[]) => Promise<Answer>;
  paid: (d: Day, who: Eight, paid: boolean) => Promise<Answer>;
  ask: (d: Day, join: boolean) => Promise<Answer>;
  now: (d: Day) => Promise<Standing | null>;
  begun: (d: Day) => Promise<boolean>;
}
const SAW_5 = { saw: { buyInCents: 500, stakeNote: "" } };
const names = (d: Day, ids: readonly string[]) => EIGHT.filter((w) => ids.includes(d.id[w]));
const idsOf = (d: Day, who: readonly Eight[]) => who.map((w) => d.id[w]);

const theSideGame = (d: Day) => prisma.sideGame.findFirstOrThrow({ where: { stageId: d.stageId }, select: { id: true } });
const lowNet = (title: string, name: string, everybodyIn = false): Game => ({
  title,
  name,
  open: async (d, staked) => {
    const id = await d.e.game(d.stageId, "low-net", { buyInCents: 500, groupKey: name, entryMode: everybodyIn ? "opt-out" : "opt-in" });
    if (!everybodyIn) await prisma.sideGameEntry.createMany({ data: idsOf(d, staked).map((playerId) => ({ sideGameId: id, playerId, confirmed: true })) });
  },
  start: (d, who) => saveSideGame(d.stageId, "low-net", 500, name, "", { start: { playerIds: idsOf(d, who) } }),
  stake: (d, buyInCents, note, under = name) => saveSideGame(d.stageId, "low-net", buyInCents, under, note, SAW_5),
  remove: async (d) => removeSideGame((await theSideGame(d)).id),
  tickIn: async (d, who) => setSideGameEntrants((await theSideGame(d)).id, idsOf(d, who)),
  paid: async (d, who, paid) => confirmSideGameEntry((await theSideGame(d)).id, d.id[who], paid),
  ask: async (d, join) => requestSideGameEntry((await theSideGame(d)).id, join),
  now: async (d) => {
    const g = await prisma.sideGame.findFirst({ where: { stageId: d.stageId }, include: { entrants: { where: { confirmed: true } } } });
    return g && { groupKey: g.groupKey, buyInCents: g.buyInCents, stakeNote: g.stakeNote, in: names(d, g.entrants.map((r) => r.playerId)) };
  },
  begun: (d) => startedForPlayers(d.e.eventId, d.stageId, name, { kind: "low-net" }),
});
const skins = (title: string, name: string): Game => ({
  title,
  name,
  open: (d, staked) =>
    prisma.skinsPot.create({
      data: {
        eventId: d.e.eventId, stageId: d.stageId, net: false, scope: "full", groupKey: name, buyInCents: 500,
        entrants: { create: idsOf(d, staked).map((playerId) => ({ playerId, confirmed: true })) },
      },
    }),
  start: (d, who) => saveSkinsPot(d.stageId, { buyInCents: 500, net: false, scope: "full", groupKey: name, start: { playerIds: idsOf(d, who) } }),
  stake: (d, buyInCents, stakeNote, under = name) => saveSkinsPot(d.stageId, { buyInCents, net: false, scope: "full", groupKey: under, stakeNote, ...SAW_5 }),
  remove: (d) => removeSkinsPot(d.stageId, false, "full", name),
  tickIn: (d, who) => setSkinsEntrants(d.stageId, false, "full", idsOf(d, who), name),
  paid: (d, who, paid) => confirmSkinsEntry(d.stageId, false, "full", name, d.id[who], paid),
  ask: (d, join) => requestSkinsEntry(d.stageId, false, "full", name, join),
  now: async (d) => {
    const g = await prisma.skinsPot.findFirst({ where: { stageId: d.stageId }, include: { entrants: { where: { confirmed: true } } } });
    return g && { groupKey: g.groupKey, buyInCents: g.buyInCents, stakeNote: g.stakeNote, in: names(d, g.entrants.map((r) => r.playerId)) };
  },
  begun: (d) => startedForPlayers(d.e.eventId, d.stageId, name, { net: false, scope: "full" }),
});

const TICKED = lowNet("a group's low net, ticked in", "Group 1");
const EVERYBODY = lowNet("a group's low net, everybody in", "Group 1", true);
const SKINS = skins("a group's skins", "Group 1");
const PALS = lowNet("a low net under a name of their own", "zz pals");
const PALS_SKINS = skins("skins under a name of their own", "zz pals");
const byTitle = (games: readonly Game[]) => games.map((g) => [g.title, g] as const);
const GAMES = byTitle([TICKED, EVERYBODY, SKINS, PALS, PALS_SKINS]);
const TICK_LISTS = byTitle([TICKED, SKINS]);
const NAMED = byTitle([PALS, PALS_SKINS]);

/** The game as it stood before anybody pressed. An everybody-in game has nobody's row in it. */
const asOpened = (game: Game, staked: readonly Eight[] = FOUR): Standing => ({
  groupKey: game.name, buyInCents: 500, stakeNote: "", in: game === EVERYBODY ? [] : [...staked],
});

beforeAll(async () => {
  await club.open();
  await prisma.organization.updateMany({ where: { name: { startsWith: TAG } }, data: { timeZone: "UTC" } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
});

afterAll(async () => {
  try {
    await club.scrub();
    await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("the stake stands once one of the game's people has a score", () => {
  it.each(GAMES)("%s: the round closed, Dot types $20, and it is still $5", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await finish(d);
    await d.as("Dot");
    const said = await game.stake(d, 2000);
    expect({ said, now: await game.now(d), money: await d.money() }).toEqual({ said: SETTLED_AT_5, now: asOpened(game), money: AT_5 });
  });

  it.each(GAMES)("%s: the round open, one hole of Ann's in, Dot types $20, and it is still $5", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    expect(await game.begun(d), "nobody has a score").toBe(false);
    await d.card("Ann", ONE_HOLE);
    expect(await game.begun(d), "and the screen that draws it is told the same").toBe(true);
    await d.as("Dot");
    const said = await game.stake(d, 2000);
    await finish(d);
    expect({ said, now: await game.now(d), money: await d.money() }).toEqual({ said: SETTLED_AT_5, now: asOpened(game), money: AT_5 });
  });

  const PRESSES = [
    ["lowered to $1", 100, undefined],
    ["emptied", 0, undefined],
    ["a note in its place", 0, "zz a pint"],
  ] as const;
  it.each(TICK_LISTS.flatMap(([title, game]) => PRESSES.map(([what, cents, note]) => [title, what, game, cents, note] as const)))(
    "%s: %s by Ann, and it is still $5",
    async (_title, _what, game, cents, note) => {
      const d = await day();
      await game.open(d, FOUR);
      await finish(d);
      await d.as("Ann");
      const said = await game.stake(d, cents, note);
      expect({ said, now: await game.now(d), money: await d.money() }).toEqual({ said: SETTLED_AT_5, now: asOpened(game), money: AT_5 });
    },
  );

  /** Three bets at $5, all Ann's over Bea; Cat and Dot halve theirs, so the same Nassau moves nothing between them. */
  it("a group's Nassau: Ann, who has won all three bets, types $20, and she is still +$15.00 and Bea -$15.00", async () => {
    const d = await day(MATCH_PLAY);
    await d.e.game(d.stageId, "nassau", { buyInCents: 500, groupKey: "Group 1" });
    await singles(d, "A".repeat(18), "H".repeat(18));
    await d.as("Ann");
    const said = await saveSideGame(d.stageId, "nassau", 2000, "Group 1", undefined, SAW_5);
    expect({ said, money: await d.money() }).toEqual({ said: SETTLED_AT_5, money: { ...NOBODY, Ann: 1500, Bea: -1500 } });
  });

  it.each(GAMES)("%s: Dot gives it another name, which is taken, and then types $20: it is still $5", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await finish(d);
    await d.as("Dot");
    expect(await renameBet(d.stageId, game.name, "zz others")).toEqual(TAKEN);
    const said = await game.stake(d, 2000, undefined, "zz others");
    expect({ said, now: await game.now(d), money: await d.money() }).toEqual({
      said: SETTLED_AT_5, now: { ...asOpened(game), groupKey: "zz others" }, money: AT_5,
    });
  });
});

describe("the game stands once one of its people has a score", () => {
  it.each(GAMES)("%s: Remove leaves the game and the people in it", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await d.card("Cat", ONE_HOLE);
    await d.as("Ann");
    const said = await game.remove(d);
    await finish(d);
    expect({ said, now: await game.now(d), money: await d.money() }).toEqual({ said: SETTLED, now: asOpened(game), money: AT_5 });
  });
});

describe("who is in it stands once one of its people has a score", () => {
  it.each(TICK_LISTS)("%s: Dot takes Ann out, by the list and by not paid, and Ann is still in it", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await finish(d);
    await d.as("Dot");
    const said = [await game.tickIn(d, ["Bea", "Cat", "Dot"]), await game.paid(d, "Ann", false)];
    expect({ said, now: await game.now(d), money: await d.money() }).toEqual({
      said: [WHO_IS_SETTLED, WHO_IS_SETTLED], now: asOpened(game), money: AT_5,
    });
  });

  /** Ann, Bea and Cat are in it and Dot is not. Ann has a 3 on the 2nd: three stakes, $15, all hers, so +$10.00 and -$5.00 twice. */
  it.each(TICK_LISTS)("%s: Dot, of the group and not in it, brings herself in, by the list and by paid, and is still not in it", async (_title, game) => {
    const d = await day();
    await game.open(d, THREE);
    await d.as("Dot");
    expect(await game.ask(d, true), "fixture: Dot puts her name down").toEqual(TAKEN);
    await finish(d, { Dot: 1, Ann: 2 });
    const said = [await game.tickIn(d, FOUR), await game.paid(d, "Dot", true)];
    expect({ said, now: await game.now(d), money: await d.money() }).toEqual({
      said: [WHO_IS_SETTLED, WHO_IS_SETTLED], now: asOpened(game, THREE), money: { ...NOBODY, Ann: 1000, Bea: -500, Cat: -500 },
    });
  });

  it.each(NAMED)("%s: nobody in it has a score, and Hal, who asks to be let in, has: Dot does not bring him in", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await d.card("Hal", ONE_HOLE);
    await d.as("Hal");
    expect(await game.ask(d, true), "fixture: Hal puts his name down").toEqual(TAKEN);
    await d.as("Dot");
    const said = [await game.tickIn(d, [...FOUR, "Hal"]), await game.paid(d, "Hal", true)];
    await finish(d);
    expect({ said, now: await game.now(d), money: await d.money() }).toEqual({
      said: [WHO_IS_SETTLED, WHO_IS_SETTLED], now: asOpened(game), money: AT_5,
    });
  });

  it.each(TICK_LISTS)("%s: a new one, started with Ann's name in it once Ann has a score, is not written", async (_title, game) => {
    const d = await day();
    await d.card("Ann", ONE_HOLE);
    await d.as("Dot");
    expect(await game.start(d, FOUR)).toEqual(WHO_IS_SETTLED);
    expect(await game.now(d)).toBeNull();
  });
});

describe("CONTROL: what is not a score of the game's own people leaves it with its players", () => {
  it.each(GAMES)("%s: before any score Dot types $20, and it settles at $20", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await d.as("Dot");
    expect(await game.stake(d, 2000)).toMatchObject(TAKEN);
    await finish(d);
    expect({ now: await game.now(d), money: await d.money() }).toEqual({ now: { ...asOpened(game), buyInCents: 2000 }, money: AT_20 });
  });

  const NOT_YET: [string, (d: Day) => Promise<unknown>][] = [
    ["the other group has a score", (d) => d.card("Eve", ONE_HOLE)],
    ["Ann's card is there with nothing on it", (d) => d.card("Ann", NO_HOLE)],
    ["Ann's one score was cleared again", async (d) => {
      await d.card("Ann", ONE_HOLE);
      await d.card("Ann", NO_HOLE);
    }],
  ];
  it.each(NOT_YET.flatMap(([when, first]) => GAMES.map(([title, game]) => [when, title, game, first] as const)))(
    "%s, %s: Dot's press is taken",
    async (_when, _title, game, first) => {
      const d = await day();
      await game.open(d, FOUR);
      await first(d);
      await d.as("Dot");
      expect(await game.stake(d, 2000)).toMatchObject(TAKEN);
      expect(await game.now(d)).toEqual({ ...asOpened(game), buyInCents: 2000 });
    },
  );

  it("Bea gives Ann their match before a ball is struck: Dot still changes the group's birdies", async () => {
    const d = await day(MATCH_PLAY);
    await d.e.game(d.stageId, "birdies", { buyInCents: 500, groupKey: "Group 1" });
    await singles(d, ".".repeat(18), ".".repeat(18), "Bea");
    await d.as("Dot");
    expect(await saveSideGame(d.stageId, "birdies", 2000, "Group 1", undefined, SAW_5)).toMatchObject(TAKEN);
    expect((await prisma.sideGame.findFirstOrThrow({ where: { stageId: d.stageId } })).buyInCents).toBe(2000);
  });

  it.each(TICK_LISTS)("%s: the desk draws Group 1 again, and a score of the group out under the name now does not settle Dot's", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await d.asDesk();
    const again = sheetOf(d.id, [["Eve", "Fay", "Gus", "Hal"], FOUR]);
    expect(await saveTeeSheet(d.stageId, again, false, SAVED_AT), "fixture: the desk's redraw").toMatchObject(TAKEN);
    await d.card("Eve", ONE_HOLE);
    await d.as("Dot");
    expect(await game.stake(d, 2000)).toMatchObject(TAKEN);
    expect(await game.now(d)).toEqual({ ...asOpened(game), buyInCents: 2000 });
  });

  it.each(NAMED)("%s: in the middle of her round Dot starts one with nobody but herself in it", async (_title, game) => {
    const d = await day();
    await d.card("Dot", ONE_HOLE);
    await d.as("Dot");
    expect(await game.start(d, ["Dot"])).toMatchObject(TAKEN);
    expect(await game.now(d)).toEqual(asOpened(game, ["Dot"]));
  });

  it.each(NAMED)("%s: in the middle of the round Hal asks to be let in, and takes his name back", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await d.card("Ann", ONE_HOLE);
    await d.as("Hal");
    expect([await game.ask(d, true), await game.ask(d, false)]).toEqual([TAKEN, TAKEN]);
    expect(await game.now(d)).toEqual(asOpened(game));
  });
});

describe("CONTROL: the desk", () => {
  it.each(TICK_LISTS)("%s: once the round is closed the desk changes the stake and who is in it, and takes it off", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await finish(d);
    await d.asDesk();
    expect(await game.stake(d, 2000)).toMatchObject(TAKEN);
    expect(await d.money()).toEqual(AT_20);
    expect(await game.paid(d, "Ann", false)).toEqual(TAKEN);
    expect((await game.now(d))?.in).toEqual(["Bea", "Cat", "Dot"]);
    expect(await game.paid(d, "Ann", true)).toEqual(TAKEN);
    expect((await game.now(d))?.in).toEqual([...FOUR]);
    expect(await game.tickIn(d, [])).toEqual(TAKEN);
    expect((await game.now(d))?.in).toEqual([]);
    expect(await game.remove(d)).toEqual(TAKEN);
    expect(await game.now(d)).toBeNull();
  });

  it.each(TICK_LISTS)("%s: once the tournament is completed a player's stake box says so, in the words it always had, and nothing is written", async (_title, game) => {
    const d = await day();
    await game.open(d, FOUR);
    await finish(d);
    await prisma.event.update({ where: { id: d.e.eventId }, data: { status: "completed", completedAt: new Date() } });
    await d.as("Dot");
    const said = await game.stake(d, 2000);
    expect(said).toMatchObject({ ok: false, lock: expect.anything() });
    expect(said.error).not.toBe(STAKE_IS_SETTLED);
    expect(await game.now(d)).toEqual(asOpened(game));
  });
});
