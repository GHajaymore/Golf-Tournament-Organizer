import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * WHO IS IN AN EVERYONE-IN GAME IS SETTLED ONCE IT HAS STARTED (golf ruling, 30 Dec 2026).
 *
 * In a game everybody is in (`entryMode: "opt-out"`) a player takes themselves out, or puts themselves back in, until the first
 * score of that game's round is saved, whoever's score it is; for a contest across the whole tournament, the first score of the
 * tournament. A contest also shuts when its winner is named, its round is closed or the tournament is completed, if that is
 * first. After that only an organizer or an assistant changes who is in. A refused press writes nothing and the amount stands.
 *
 * WORKED BY HAND. Eight players at $5. Ann makes two birdies, Bea one, Cat one, and nobody else any: four birdies in all.
 *
 *   birdie pot, 8 in    $40, $10.00 a birdie   Ann 20.00 - 5 = +15.00   Bea and Cat 10.00 - 5 = +5.00   the other five -5.00
 *   birdie pot, 7 in    $35,  $8.75 a birdie   Ann 17.50 - 5 = +12.50   Bea and Cat 8.75 - 5 = +3.75    the other four -5.00
 *   nearest the pin, Ann's:  8 in, $40         Ann 40 - 5 = +35.00      the other seven -5.00
 *                            7 in, $35         Ann 35 - 5 = +30.00      the other six -5.00
 *
 * Whoever is out has 0. Each row reads what the press said, the game's own rows, the lines on the record and everybody's money.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-everyone-in-game-is-settled-once-it-has-started.audit.test.ts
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

import { createSession, getSession, setActiveEvent } from "@/lib/auth";
import { confirmContestEntry, requestContestEntry, setContestEntrants, setContestWinners } from "@/app/actions/contests";
import { setPotExcluded } from "@/app/actions/money-setup";
import { confirmSideGameEntry, requestSideGameEntry, setSideGameEntrants } from "@/app/actions/side-games";
import { requestSkinsEntry } from "@/app/actions/skins";
import { recordTieResult, saveScorecard, setEventStatus, setRoundClosed } from "@/app/actions/tournament";
import { moneyFor } from "@/lib/services/expenses";
import { startedForPlayers } from "@/lib/services/game-access";
import { loadEventState } from "@/lib/services/tournament";
import { completeAnyway } from "./complete-anyway";
import { holesOf, LEVEL, moneyClub, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-started-game";
const club = moneyClub(prisma, TAG);
const DESK = `${TAG}.secretary@example.invalid`;

/** The two sentences a player is told, as the ruling and the app of today write them. */
const STARTED = { ok: false, error: "This game has started, so only the organizer can change who is in it. Ask them." };
const PAID = { ok: false, error: "The organizer has your money for this one — ask them to take you out." };
const TAKEN = { ok: true };

const TWELVE = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay", "Gus", "Hal", "Ida", "Jem", "Kit", "Lou"] as const;
type Name = (typeof TWELVE)[number];
type Money = Partial<Record<Name, number>>;

/** Level par, with a three on each of these holes. */
const birdiesAt = (...holes: number[]) => LEVEL.map((par, i) => (holes.includes(i + 1) ? 3 : par));
const CARDS: Partial<Record<Name, (number | null)[]>> = { Ann: birdiesAt(1, 2), Bea: birdiesAt(3), Cat: birdiesAt(4) };
const cardOf = (w: Name) => CARDS[w] ?? LEVEL;
const ONE_HOLE = [5, ...new Array(17).fill(null)] as (number | null)[];
const NO_HOLE = new Array(18).fill(null) as (number | null)[];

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

interface Answer {
  ok: boolean;
  error?: string;
}
/** What a door needs of the day: its event, its people, and the desk to sign in at. */
interface AtTheClub {
  e: MoneyEvent;
  id: Record<Name, string>;
  asDesk: () => Promise<void>;
}
/** A door a player presses at, with the game behind it and what the desk does to that game. */
interface Door {
  name: string;
  /** What a press that is taken writes on the record. */
  line: string;
  /** What the winners have, with eight in it and with seven. */
  eight: Money;
  seven: Money;
  open: (d: AtTheClub, stageId: string, entryMode?: string) => Promise<string>;
  press: (game: string, join: boolean) => Promise<Answer>;
  tickIn: (game: string, playerIds: string[]) => Promise<Answer>;
  paid: (game: string, playerId: string, paid: boolean) => Promise<Answer>;
  exclude: (game: string, playerId: string, out: boolean) => Promise<Answer>;
  nameAnn: (d: AtTheClub, game: string) => Promise<void>;
  rows: (game: string) => Promise<{ playerId: string; confirmed: boolean; excluded: boolean; won?: boolean }[]>;
}
const inWords = (r: { confirmed: boolean; excluded: boolean; won?: boolean }) =>
  `${r.excluded ? "out" : r.confirmed ? "in" : "not paid"}${r.won ? ", won" : ""}`;

const BIRDIES: Door = {
  name: "a birdie pot",
  line: "sidegame.request",
  eight: { Ann: 1500, Bea: 500, Cat: 500 },
  seven: { Ann: 1250, Bea: 375, Cat: 375 },
  open: (d, stageId, entryMode = "opt-out") => d.e.game(stageId, "birdies", { buyInCents: 500, entryMode }),
  press: requestSideGameEntry,
  tickIn: setSideGameEntrants,
  paid: confirmSideGameEntry,
  exclude: (game, playerId, out) => setPotExcluded("sideGame", game, playerId, out),
  // The cards say who won it.
  nameAnn: async () => {},
  rows: (sideGameId) => prisma.sideGameEntry.findMany({ where: { sideGameId } }),
};
const PIN: Door = {
  name: "a closest to the pin",
  line: "contest.request",
  eight: { Ann: 3500 },
  seven: { Ann: 3000 },
  open: async (d, stageId, entryMode = "opt-out") => {
    const data = { eventId: d.e.eventId, stageId, kind: "closest-pin", name: `${TAG} pin`, hole: 7, buyInCents: 500, entryMode };
    return (await prisma.contest.create({ data, select: { id: true } })).id;
  },
  press: requestContestEntry,
  tickIn: setContestEntrants,
  paid: confirmContestEntry,
  exclude: (game, playerId, out) => setPotExcluded("contest", game, playerId, out),
  nameAnn: async (d, game) => {
    await d.asDesk();
    expect(await setContestWinners(game, [d.id.Ann]), "fixture: the desk names Ann").toEqual({ ok: true });
  },
  rows: (contestId) => prisma.contestEntry.findMany({ where: { contestId } }),
};
const DOORS = [BIRDIES, PIN];
const BOTH = DOORS.map((door) => [door.name, door] as const);

type Day = Awaited<ReturnType<typeof day>>;
/** A tournament under way with so many players and one round, the desk's account and everybody's own. Nobody has a score. */
async function day(players = 8, round: Partial<Prisma.StageUncheckedCreateInput> = {}) {
  const e = await club.event();
  const who = TWELVE.slice(0, players);
  const id = { ...e.id } as Record<Name, string>;
  for (const [i, w] of who.entries()) id[w] ??= await e.player(w, { seed: i + 1 });
  const account = (email: string, role: string) => ({ eventId: e.eventId, email, name: `${TAG} ${role}`, role });
  await prisma.account.createMany({ data: [account(DESK, "admin"), ...who.map((w) => account(e.email(w), "player"))] });
  const stageId = await e.stage(round);
  const nameOf = (playerId: string) => who.find((w) => id[w] === playerId) ?? "somebody else";
  const asDesk = () => signIn(e.eventId, DESK);
  return {
    e, who, id, stageId, asDesk,
    /** This player's own press, from their own phone. */
    press: async (door: Door, game: string, w: Name, join: boolean) => {
      await signIn(e.eventId, e.email(w));
      return door.press(game, join);
    },
    rows: async (door: Door, game: string) => (await door.rows(game)).map((r) => `${nameOf(r.playerId)}: ${inWords(r)}`).sort(),
    record: (door: Door) => prisma.auditLog.count({ where: { eventId: e.eventId, action: door.line } }),
    /** What each of them has won or lost at the games, in cents, off the ledger their own Money screen reads. */
    money: async () => {
      const out: Money = {};
      for (const w of who) out[w] = (await moneyFor(e.eventId, e.email(w))).gamesCents;
      return out;
    },
    /** Everybody's figure: the ones given, and a stake lost for each of the others. */
    worked: (figures: Money): Money => Object.fromEntries(who.map((w) => [w, figures[w] ?? -500])),
    card: (stage: string, w: Name, strokes: readonly (number | null)[]) => {
      const card = { strokes: JSON.stringify(strokes), status: strokes.includes(null) ? "entered" : "approved" };
      return prisma.scorecard.upsert({
        where: { stageId_playerId: { stageId: stage, playerId: id[w] } },
        update: card,
        create: { eventId: e.eventId, stageId: stage, playerId: id[w], ...card },
      });
    },
    close: (stage: string) => prisma.stage.update({ where: { id: stage }, data: { closedAt: new Date() } }),
  };
}

/** Every card in and approved, and the round closed. */
async function strokesIn(d: Day, stageId = d.stageId) {
  for (const w of d.who) await d.card(stageId, w, cardOf(w));
  await d.close(stageId);
}

const PAIRS = [["Ann", "Bea"], ["Cat", "Dot"], ["Eve", "Fay"], ["Gus", "Hal"]] as const;
/** The round's four singles, and nothing played in any of them. */
const singles = (d: Day) =>
  Promise.all(
    PAIRS.map(([a, b]) =>
      prisma.match.create({
        data: { eventId: d.e.eventId, stageId: d.stageId, groupId: d.e.groupId, round: 1, playerAId: d.id[a], playerBId: d.id[b], holes: holesOf(".".repeat(18)) },
        select: { id: true },
      }),
    ),
  );
const matchCard = (d: Day, matchId: string, slot: "A" | "B", strokes: readonly (number | null)[]) =>
  prisma.matchScorecard.upsert({
    where: { matchId_slot: { matchId, slot } },
    update: { strokes: JSON.stringify(strokes) },
    create: { eventId: d.e.eventId, matchId, slot, strokes: JSON.stringify(strokes) },
  });
/** Every match on the round halved, both players' cards handed in with it, and the round closed. */
async function matchesIn(d: Day) {
  const matches = await prisma.match.findMany({ where: { stageId: d.stageId } });
  await prisma.match.updateMany({ where: { stageId: d.stageId }, data: { holes: holesOf("H".repeat(18)) } });
  for (const m of matches) {
    for (const [slot, playerId] of [["A", m.playerAId], ["B", m.playerBId]] as const) {
      const w = d.who.find((n) => d.id[n] === playerId);
      if (w) await matchCard(d, m.id, slot, cardOf(w));
    }
  }
  await d.close(d.stageId);
}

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

describe("the ruling's own figures", () => {
  it("a birdie pot of eight: a player who presses out after the last card stays in, and the pot pays on eight", async () => {
    const d = await day();
    const pot = await BIRDIES.open(d, d.stageId);
    for (const w of d.who) await d.card(d.stageId, w, cardOf(w));
    const said = await d.press(BIRDIES, pot, "Dot", false);
    // $40 over four birdies, $10 each: Ann 20 - 5, Bea and Cat 10 - 5, and the other five a stake down.
    expect({ said, rows: await d.rows(BIRDIES, pot), record: await d.record(BIRDIES), money: await d.money() }).toEqual({
      said: STARTED, rows: [], record: 0, money: d.worked({ Ann: 1500, Bea: 500, Cat: 500 }),
    });
  });

  it("a closest to the pin of twelve, Eve out before play: pressing in after a score leaves it at eleven", async () => {
    const d = await day(12);
    const pin = await PIN.open(d, d.stageId);
    expect(await d.press(PIN, pin, "Eve", false), "no score is saved yet").toEqual(TAKEN);
    await d.card(d.stageId, "Hal", ONE_HOLE);
    const said = await d.press(PIN, pin, "Eve", true);
    await strokesIn(d);
    await PIN.nameAnn(d, pin);
    // Eleven at $5 is $55: Ann 55 - 5 = +50, ten a stake down, Eve not in it.
    expect({ said, rows: await d.rows(PIN, pin), record: await d.record(PIN), money: await d.money() }).toEqual({
      said: STARTED, rows: ["Ann: in, won", "Eve: out"], record: 1, money: d.worked({ Ann: 5000, Eve: 0 }),
    });
  });

  /**
   * Dot is ticked in at the desk, and the tick is then taken back as not paid: the row stays, unconfirmed and not out. She is one
   * of the eight, and the app counts no stake for her until it is ticked, so the pot is the seven stakes of the others. Pressing
   * in when already in writes nothing, whichever of the two answers it gets.
   */
  it.each(BOTH)("%s: a player marked not paid presses out and then in after scores, and is still marked not paid", async (_name, door) => {
    const d = await day();
    const game = await door.open(d, d.stageId);
    await d.asDesk();
    expect(await door.tickIn(game, [d.id.Dot])).toMatchObject({ ok: true });
    expect(await door.paid(game, d.id.Dot, false)).toEqual({ ok: true });
    expect(await d.rows(door, game), "fixture: the desk's own mark").toEqual(["Dot: not paid"]);
    await strokesIn(d);
    const out = await d.press(door, game, "Dot", false);
    const between = await d.rows(door, game);
    const back = await d.press(door, game, "Dot", true);
    const after = await d.rows(door, game);
    const record = await d.record(door);
    await door.nameAnn(d, game);
    expect({ out, between, after, record, money: await d.money() }).toEqual({
      out: STARTED, between: ["Dot: not paid"], after: ["Dot: not paid"], record: 0, money: d.worked({ ...door.seven, Dot: 0 }),
    });
    expect([TAKEN, STARTED], "already in, or the game has started").toContainEqual(back);
  });
});

/** What starts the game, and how its round is then played out. `on` is the round it hangs off; "" is the whole tournament. */
interface Shut {
  title: string;
  door: Door;
  round?: Partial<Prisma.StageUncheckedCreateInput>;
  whole?: true;
  /** Drawn before anybody presses. */
  draw?: (d: Day) => Promise<unknown>;
  starts: (d: Day, game: string) => Promise<unknown>;
  /** The scores that were still to come. Left out: every card in and approved, and the round closed. */
  playedOut?: (d: Day) => Promise<unknown>;
  named?: true;
}
const oneScore = (d: Day) => d.card(d.stageId, "Hal", ONE_HOLE);
const MATCH_PLAY = { type: "Round Robin", format: "Match Play" };
const firstMatch = async (d: Day) => (await prisma.match.findFirstOrThrow({ where: { stageId: d.stageId, playerAId: d.id.Gus } })).id;
const byTheHole = async (d: Day) => prisma.match.update({ where: { id: await firstMatch(d) }, data: { holes: holesOf(`A${".".repeat(17)}`) } });
/** Hal gives Gus the match before either has hit a ball. */
const conceded = async (d: Day) => prisma.match.update({ where: { id: await firstMatch(d) }, data: { forfeitedBy: d.id.Hal } });
const oneSideOfAMatch = async (d: Day) => matchCard(d, await firstMatch(d), "A", ONE_HOLE);
const foursOf = (d: Day, size: number) =>
  d.e.sides(d.stageId, Array.from({ length: 8 / size }, (_, i) => d.who.slice(i * size, (i + 1) * size).map((w) => d.id[w])));
const lastSide = async (d: Day) => (await prisma.team.findFirstOrThrow({ where: { stageId: d.stageId }, orderBy: { seed: "desc" } })).id;
const completed = (d: Day) => prisma.event.update({ where: { id: d.e.eventId }, data: { status: "completed", completedAt: new Date() } });

const SHUT: Shut[] = [
  { title: "a birdie pot, one hole of somebody else's card in", door: BIRDIES, starts: oneScore },
  { title: "a birdie pot on match play, one hole won and no strokes stored", door: BIRDIES, round: MATCH_PLAY, draw: singles, starts: byTheHole, playedOut: matchesIn },
  { title: "a birdie pot on match play, one player's stroke in and no hole decided", door: BIRDIES, round: MATCH_PLAY, draw: singles, starts: oneSideOfAMatch, playedOut: matchesIn },
  { title: "a birdie pot on match play, one match conceded before play", door: BIRDIES, round: MATCH_PLAY, draw: singles, starts: conceded, playedOut: matchesIn },
  {
    title: "a birdie pot on a four-ball, one hole of one ball in",
    door: BIRDIES,
    round: { format: "Four-Ball", scoreInput: "gross" },
    draw: (d) => foursOf(d, 2),
    starts: async (d) => d.e.ball(d.stageId, await lastSide(d), d.id.Hal, ONE_HOLE),
    playedOut: async (d) => {
      await prisma.teamScorecard.deleteMany({ where: { stageId: d.stageId } });
      const sides = await prisma.team.findMany({ where: { stageId: d.stageId }, include: { members: true } });
      for (const s of sides) for (const m of s.members) await d.e.ball(d.stageId, s.id, m.playerId, cardOf(d.who.find((w) => d.id[w] === m.playerId)!));
      await d.close(d.stageId);
    },
  },
  { title: "a closest to the pin, one hole of somebody else's card in", door: PIN, starts: oneScore },
  {
    title: "a closest to the pin on a scramble, one hole of one side's card in",
    door: PIN,
    round: { type: "Round Robin", format: "Scramble" },
    draw: async (d) => {
      const [a, b] = await foursOf(d, 4);
      await d.e.sideMatch(d.stageId, a, b, ".".repeat(18));
    },
    starts: async (d) => d.e.ball(d.stageId, await lastSide(d), "", ONE_HOLE),
    playedOut: matchesIn,
  },
  { title: "a closest to the pin on match play, one hole won and no strokes stored", door: PIN, round: MATCH_PLAY, draw: singles, starts: byTheHole, playedOut: matchesIn },
  { title: "a closest to the pin with its winner named and no card in", door: PIN, starts: (d, game) => PIN.nameAnn(d, game), named: true },
  {
    title: "a closest to the pin whose round is closed and no card in",
    door: PIN,
    starts: async (d) => {
      await d.asDesk();
      expect(await setRoundClosed(d.stageId, true, true), "fixture: the desk closes the round").toMatchObject({ ok: true });
    },
  },
  {
    title: "a contest across the tournament, one hole of Round 1 in",
    door: PIN,
    whole: true,
    draw: (d) => d.e.stage(),
    starts: oneScore,
    playedOut: completed,
  },
  {
    title: "a contest across the tournament, one hole of one side's card in at a stroke-play scramble",
    door: PIN,
    whole: true,
    round: { format: "Scramble" },
    draw: (d) => foursOf(d, 4),
    starts: async (d) => d.e.ball(d.stageId, await lastSide(d), "", ONE_HOLE),
    playedOut: completed,
  },
  {
    // The app completes nothing with no result in it. A match conceded before a ball is struck is one, and it starts the game too.
    title: "a contest across the tournament, a match conceded before play and then completed, no card in",
    door: PIN,
    whole: true,
    round: MATCH_PLAY,
    draw: singles,
    starts: async (d) => {
      await conceded(d);
      await d.asDesk();
      expect(await completeAnyway((yes) => setEventStatus(d.e.eventId, "completed", true, yes)), "fixture: the desk completes it").toMatchObject({ ok: true });
    },
    playedOut: async () => {},
  },
];

describe("once it has started: Dot, who is in, presses out, and Eve, who went out before, presses in", () => {
  it.each(SHUT.map((row) => [row.title, row] as const))("%s: neither moves, and seven stakes are in it", async (_title, row) => {
    const d = await day(8, row.round);
    const { door } = row;
    await row.draw?.(d);
    const game = await door.open(d, row.whole ? "" : d.stageId);
    expect(await d.press(door, game, "Eve", false), "nothing has started yet").toEqual(TAKEN);
    await row.starts(d, game);
    const out = await d.press(door, game, "Dot", false);
    const back = await d.press(door, game, "Eve", true);
    const rows = await d.rows(door, game);
    const record = await d.record(door);
    await (row.playedOut ?? strokesIn)(d);
    if (!row.named) await door.nameAnn(d, game);
    expect({ out, back, rows, record, money: await d.money() }).toEqual({
      out: STARTED,
      back: STARTED,
      rows: row.named ? ["Ann: in, won", "Eve: out"] : ["Eve: out"],
      record: 1,
      money: d.worked({ ...door.seven, Eve: 0 }),
    });
  });
});

describe("CONTROL: what stays as it is", () => {
  it.each(BOTH)("CONTROL: %s, no score saved: out leaves seven in it", async (_name, door) => {
    const d = await day();
    const game = await door.open(d, d.stageId);
    expect(await d.press(door, game, "Dot", false)).toEqual(TAKEN);
    expect(await d.rows(door, game)).toEqual(["Dot: out"]);
    await strokesIn(d);
    await door.nameAnn(d, game);
    expect(await d.money()).toEqual(d.worked({ ...door.seven, Dot: 0 }));
  });

  it.each(BOTH)("CONTROL: %s, no score saved: out and in again is eight in it", async (_name, door) => {
    const d = await day();
    const game = await door.open(d, d.stageId);
    for (const join of [false, true, false, true]) expect(await d.press(door, game, "Dot", join)).toEqual(TAKEN);
    expect(await d.rows(door, game)).toEqual([]);
    await strokesIn(d);
    await door.nameAnn(d, game);
    expect(await d.money()).toEqual(d.worked(door.eight));
  });

  it.each(
    DOORS.flatMap((door) => [
      { door, name: door.name, what: "an empty card", round: {}, before: (d: Day) => d.card(d.stageId, "Hal", NO_HOLE) },
      {
        door, name: door.name, what: "a drawn match with an empty card and no hole played", round: MATCH_PLAY,
        before: async (d: Day) => {
          await singles(d);
          await matchCard(d, await firstMatch(d), "A", NO_HOLE);
        },
      },
      {
        door, name: door.name, what: "an empty ball on a four-ball", round: { format: "Four-Ball", scoreInput: "gross" },
        before: async (d: Day) => {
          await foursOf(d, 2);
          await d.e.ball(d.stageId, await lastSide(d), d.id.Hal, NO_HOLE);
        },
      },
      {
        door, name: door.name, what: "a score saved and then cleared at the desk", round: {},
        before: async (d: Day) => {
          await d.asDesk();
          expect(await saveScorecard(d.stageId, d.id.Hal, ONE_HOLE), "fixture: the score").toMatchObject({ ok: true });
          expect(await saveScorecard(d.stageId, d.id.Hal, NO_HOLE), "fixture: the clear").toMatchObject({ ok: true });
        },
      },
      {
        door, name: `${door.name} on Round 4`, what: "a score in Round 3", round: { position: 3 },
        before: async (d: Day) => {
          const [, , third] = [await d.e.stage({ position: 0 }), await d.e.stage({ position: 1 }), await d.e.stage({ position: 2 })];
          await d.card(third, "Hal", ONE_HOLE);
        },
      },
    ]).map((row) => [row.name, row.what, row] as const),
  )("CONTROL: %s, %s: a player still goes out and comes back", async (_name, _what, { door, round, before }) => {
    const d = await day(8, round);
    const game = await door.open(d, d.stageId);
    await before(d);
    expect(await d.press(door, game, "Dot", false)).toEqual(TAKEN);
    expect(await d.rows(door, game)).toEqual(["Dot: out"]);
    expect(await d.press(door, game, "Dot", true)).toEqual(TAKEN);
    expect(await d.rows(door, game)).toEqual([]);
    expect(await d.press(door, game, "Eve", false)).toEqual(TAKEN);
    await (round === MATCH_PLAY ? matchesIn(d) : strokesIn(d));
    await door.nameAnn(d, game);
    expect(await d.money()).toEqual(d.worked({ ...door.seven, Eve: 0 }));
  });

  it.each(BOTH)("CONTROL: %s: the desk takes a player out after the result and puts them back", async (_name, door) => {
    const d = await day();
    const game = await door.open(d, d.stageId);
    await strokesIn(d);
    await door.nameAnn(d, game);
    await d.asDesk();
    expect(await door.exclude(game, d.id.Dot, true)).toEqual({ ok: true });
    expect(await d.money()).toEqual(d.worked({ ...door.seven, Dot: 0 }));
    expect(await door.exclude(game, d.id.Dot, false)).toEqual({ ok: true });
    expect(await d.money()).toEqual(d.worked(door.eight));
  });

  /** Dot plays, and her own address is on the event's staff as well: what she changes for herself, the desk could change for her. */
  it.each(DOORS.flatMap((door) => [["an organizer", door.name, "admin", door] as const, ["an assistant", door.name, "assistant", door] as const]))(
    "CONTROL: %s who also plays goes out of %s and comes back in for themselves after a score",
    async (_who, _name, role, door) => {
      const d = await day();
      await prisma.account.updateMany({ where: { eventId: d.e.eventId, email: d.e.email("Dot") }, data: { role } });
      const game = await door.open(d, d.stageId);
      await oneScore(d);
      expect(await d.press(door, game, "Dot", false)).toEqual(TAKEN);
      expect((await getSession())?.role, "fixture: she is on the staff").toBe(role);
      expect(await d.rows(door, game)).toEqual(["Dot: out"]);
      await strokesIn(d);
      await door.nameAnn(d, game);
      expect(await d.money()).toEqual(d.worked({ ...door.seven, Dot: 0 }));
      expect(await d.press(door, game, "Dot", true)).toEqual(TAKEN);
      expect(await d.rows(door, game)).toEqual(door === PIN ? ["Ann: in, won"] : []);
      expect(await d.money()).toEqual(d.worked(door.eight));
    },
  );

  it.each(BOTH)("CONTROL: %s: already in and pressing in, or already out and pressing out, is ok and changes no row", async (_name, door) => {
    const d = await day();
    const game = await door.open(d, d.stageId);
    expect(await d.press(door, game, "Eve", false)).toEqual(TAKEN);
    await strokesIn(d);
    expect(await d.press(door, game, "Dot", true), "already in").toEqual(TAKEN);
    expect(await d.record(door), "a press that changed nothing left a line").toBe(1);
    expect(await d.press(door, game, "Eve", false), "already out").toEqual(TAKEN);
    expect(await d.rows(door, game)).toEqual(["Eve: out"]);
    await door.nameAnn(d, game);
    expect(await d.money()).toEqual(d.worked({ ...door.seven, Eve: 0 }));
  });

  it.each(BOTH)("CONTROL: %s: a player whose stake is ticked as paid is told so, before a score and after one", async (_name, door) => {
    const d = await day();
    const game = await door.open(d, d.stageId);
    await d.asDesk();
    expect(await door.tickIn(game, [d.id.Dot])).toMatchObject({ ok: true });
    expect(await d.press(door, game, "Dot", false)).toEqual(PAID);
    await strokesIn(d);
    expect(await d.press(door, game, "Dot", false)).toEqual(PAID);
    expect(await d.rows(door, game)).toEqual(["Dot: in"]);
    await door.nameAnn(d, game);
    expect(await d.money()).toEqual(d.worked(door.eight));
  });

  /**
   * Ann, Bea and Cat paid in: $15. Over four birdies, $3.75 each: Ann 7.50 - 5 = +2.50, Bea and Cat 3.75 - 5 = -1.25. Skins on the
   * same cards are the same four, each won alone (holes 1 to 4). The pin is Ann's: 15 - 5 = +10, Bea and Cat a stake down.
   */
  const OPT_IN = { Ann: 250, Bea: -125, Cat: -125, Dot: 0, Eve: 0, Fay: 0, Gus: 0, Hal: 0 };
  it.each([
    [BIRDIES.name, BIRDIES, OPT_IN],
    [PIN.name, PIN, { ...OPT_IN, Ann: 1000, Bea: -500, Cat: -500 }],
  ] as const)("CONTROL: %s players opt into: after a score a player still asks, and takes the ask back", async (_name, door, figures) => {
    const d = await day();
    const game = await door.open(d, d.stageId, "opt-in");
    await d.asDesk();
    expect(await door.tickIn(game, [d.id.Ann, d.id.Bea, d.id.Cat])).toMatchObject({ ok: true });
    await strokesIn(d);
    expect(await d.press(door, game, "Dot", true)).toEqual(TAKEN);
    expect(await d.rows(door, game)).toEqual(["Ann: in", "Bea: in", "Cat: in", "Dot: not paid"]);
    expect(await d.press(door, game, "Dot", false)).toEqual(TAKEN);
    expect(await d.rows(door, game)).toEqual(["Ann: in", "Bea: in", "Cat: in"]);
    await door.nameAnn(d, game);
    expect(await d.money()).toEqual(figures);
  });

  it("CONTROL: skins: after a score a player still asks, and takes the ask back", async () => {
    const d = await day();
    const { id: potId } = await prisma.skinsPot.create({
      data: {
        eventId: d.e.eventId, stageId: d.stageId, net: false, scope: "full", groupKey: "", buyInCents: 500,
        entrants: { create: (["Ann", "Bea", "Cat"] as const).map((w) => ({ playerId: d.id[w], confirmed: true })) },
      },
      select: { id: true },
    });
    const asks = () => prisma.skinsEntry.findMany({ where: { potId, confirmed: false }, select: { playerId: true } });
    await strokesIn(d);
    await signIn(d.e.eventId, d.e.email("Dot"));
    expect(await requestSkinsEntry(d.stageId, false, "full", "", true)).toMatchObject({ ok: true });
    expect(await asks()).toEqual([{ playerId: d.id.Dot }]);
    expect(await requestSkinsEntry(d.stageId, false, "full", "", false)).toMatchObject({ ok: true });
    expect(await asks()).toEqual([]);
    expect(await d.money()).toEqual(OPT_IN);
  });
});

/**
 * WHICH SCORE STARTS WHICH GAME (Golf and QA, 30 Dec 2026 and 1 Jan 2027; hard cases written before the build, 2 Jan 2027).
 *
 *   1. A knockout round is scored by its ties: a tie decided is that round's first score, so an everyone-in contest on the round
 *      is settled from it, as it is from a card on a stroke round.
 *   2. A group's own everyone-in game starts with the first score of one of ITS people. Another group's score, hours earlier,
 *      starts nothing of theirs: the 2 pm group still goes out of, or comes back into, its own game on its own first tee.
 *
 * WORKED BY HAND for 2. Group 2 is Eve, Fay, Gus and Hal, with a birdie game of their own at $5, everybody in. Fay's 3 on the 1st
 * is the only birdie in the group; Group 1 is in no game.
 *   Eve out before the group's first score:   three in, $15, all Fay's.  Fay +$10.00, Gus and Hal -$5.00, Eve nothing.
 *   Nobody out:                               four in, $20, all Fay's.   Fay +$15.00, Eve, Gus and Hal -$5.00.
 */
describe("the score that starts an everyone-in game is one of the game's own round and its own people", () => {
  const FOUR = ["Ann", "Bea", "Cat", "Dot"] as const;

  /**
   * A straight knockout of four with a closest to the pin on its round, everybody in; the desk's account and each player's.
   * `qualifying`: a stroke round is played first, and all four of its cards are in and approved before the knockout is drawn.
   */
  const knockout = async (on: "the round" | "the tournament", qualifying = false, medalAfter = false) => {
    const org = await prisma.organization.findFirstOrThrow({ where: { name: `${TAG} club` }, select: { id: true } });
    const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { id: eventId } = await prisma.event.create({
      data: {
        organizationId: org.id, name: `${TAG} knockout ${stamp}`, dates: "", course: "", city: "", address: "", regDeadline: "",
        capacity: 0, status: "live", shareToken: `${TAG}-ko-${stamp}`.slice(0, 60), bracketMode: "single",
      },
      select: { id: true },
    });
    const strokeRound = qualifying
      ? (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" }, select: { id: true } })).id
      : null;
    const { id: stageId } = await prisma.stage.create({
      data: { eventId, position: strokeRound ? 1 : 0, type: "Bracket Stage", format: "Match Play", holes: 18 },
      select: { id: true },
    });
    const email = (w: string) => `${TAG}.ko.${stamp}.${w}@example.invalid`.toLowerCase();
    const id = {} as Record<(typeof FOUR)[number], string>;
    for (const [i, w] of FOUR.entries()) {
      id[w] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${w}`, email: email(w), handicap: 0, seed: i + 1, status: "confirmed" }, select: { id: true } })).id;
    }
    if (strokeRound) {
      await prisma.scorecard.createMany({
        data: FOUR.map((w) => ({ eventId, stageId: strokeRound, playerId: id[w], strokes: JSON.stringify(LEVEL), status: "approved" })),
      });
    }
    const account = (address: string, role: string) => ({ eventId, email: address, name: `${TAG} ${role}`, role });
    await prisma.account.createMany({ data: [account(DESK, "admin"), ...FOUR.map((w) => account(email(w), "player"))] });
    const { id: pin } = await prisma.contest.create({
      data: { eventId, stageId: on === "the round" ? stageId : "", kind: "closest-pin", name: `${TAG} pin`, hole: 7, buyInCents: 500, entryMode: "opt-out" },
      select: { id: true },
    });
    // `medalAfter`: a stroke round follows the knockout, nobody has a card on it, and it has a closest to the pin of its own.
    const medal = medalAfter
      ? (await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" }, select: { id: true } })).id
      : "";
    const medalPin = medalAfter
      ? (await prisma.contest.create({
          data: { eventId, stageId: medal, kind: "closest-pin", name: `${TAG} medal pin`, hole: 7, buyInCents: 500, entryMode: "opt-out" },
          select: { id: true },
        })).id
      : "";
    const nameOf = (playerId: string) => FOUR.find((w) => id[w] === playerId) ?? "somebody else";
    return {
      eventId, pin, id, stageId, medal, medalPin,
      press: async (w: (typeof FOUR)[number], join: boolean, contestId = pin) => {
        await signIn(eventId, email(w));
        return requestContestEntry(contestId, join);
      },
      /** The desk records the first tie of the draw as played, through the door Score entry uses. */
      firstTieDecided: async () => {
        await signIn(eventId, DESK);
        const state = await loadEventState(eventId);
        const [first] = state!.brackets.winners.rounds[0].matches;
        const pair = [first.a.playerId!, first.b.playerId!];
        expect(await recordTieResult({ key: first.key, players: pair, winnerId: pair[0], how: "played", margin: "3&2", showed: "" }), "fixture: the desk records the tie").toMatchObject({ ok: true });
      },
      rows: async (contestId = pin) => (await prisma.contestEntry.findMany({ where: { contestId } })).map((r) => `${nameOf(r.playerId)}: ${inWords(r)}`).sort(),
      record: () => prisma.auditLog.count({ where: { eventId, action: "contest.request" } }),
    };
  };

  it("a closest to the pin on a knockout round, the first tie decided: Dot, who is in, does not go out, and Bea, who went out before, does not come back", async () => {
    const k = await knockout("the round");
    expect(await k.press("Bea", false), "nothing has started yet").toEqual(TAKEN);
    await k.firstTieDecided();
    const out = await k.press("Dot", false);
    const back = await k.press("Bea", true);
    expect({ rows: await k.rows(), record: await k.record() }, "a tie decided is the knockout round's first score, and who is in its game is settled from it").toEqual({
      rows: ["Bea: out"], record: 1,
    });
    expect({ out, back }).toEqual({ out: STARTED, back: STARTED });
  });

  // The committee may record the only player of a flight as its winner without a match (24 Dec 2026). Nobody has played.
  it("a closest to the pin on a knockout round, the only player of a flight recorded as its winner and no tie played: Dot still goes out and comes back", async () => {
    const k = await knockout("the round");
    await prisma.bracketWinner.create({ data: { eventId: k.eventId, key: "consolation-0-0", winnerId: k.id.Ann, players: `${k.id.Ann}|` } });
    const out = await k.press("Dot", false);
    expect(await k.rows(), "a winner recorded without a match is nobody's first score").toEqual(["Dot: out"]);
    expect(out).toEqual(TAKEN);
    expect(await k.press("Dot", true)).toEqual(TAKEN);
    expect(await k.rows()).toEqual([]);
  });

  it("CONTROL: a closest to the pin on a knockout round, no tie decided: a player still goes out and comes back", async () => {
    const k = await knockout("the round");
    expect(await k.press("Dot", false)).toEqual(TAKEN);
    expect(await k.rows()).toEqual(["Dot: out"]);
    expect(await k.press("Dot", true)).toEqual(TAKEN);
    expect(await k.rows()).toEqual([]);
  });

  // The knockout round's own first score is a tie decided. The cards of the stroke round played before it are that round's
  // scores, not this one's: a contest on a knockout round that has not begun is still open to its players (QA, 2 Jan 2027).
  it("CONTROL: a closest to the pin on a knockout round, every card of the qualifying round in and no tie decided: a player still goes out and comes back", async () => {
    const k = await knockout("the round", true);
    const out = await k.press("Dot", false);
    expect(await k.rows(), "a qualifying round's cards start nothing on the knockout round that follows it").toEqual(["Dot: out"]);
    expect(out).toEqual(TAKEN);
    const back = await k.press("Dot", true);
    expect({ back, rows: await k.rows(), record: await k.record() }).toEqual({ back: TAKEN, rows: [], record: 2 });
  });

  /**
   * A game is begun by the first score of ITS OWN round. A tie decided is a score of the knockout round. A stroke round of the
   * same tournament that nobody has a card on has no score yet, so its closest to the pin is still open to its players: a player
   * goes out of it and comes back. The knockout round's own contest, in the same tournament, has begun.
   */
  const medalAndKnockout = async () => {
    const k = await knockout("the round", false, true);
    await k.firstTieDecided();
    const staged = {
      tiesDecided: await prisma.bracketWinner.count({ where: { eventId: k.eventId, winnerId: { not: "" } } }),
      cardsOnTheStrokeRound: await prisma.scorecard.count({ where: { stageId: k.medal } }),
      rounds: (await prisma.stage.findMany({ where: { eventId: k.eventId }, orderBy: { position: "asc" }, select: { type: true, closedAt: true } })).map((s) => `${s.type}${s.closedAt ? ", closed" : ""}`),
      contests: (await prisma.contest.findMany({ where: { eventId: k.eventId }, select: { stageId: true, entryMode: true } })).map((c) => `${c.stageId === k.medal ? "stroke" : c.stageId === k.stageId ? "knockout" : "neither"}: ${c.entryMode}`).sort(),
    };
    expect(staged, "STAGING: one tie of the knockout is decided, the stroke round has no card, and each round has its own contest").toEqual({
      tiesDecided: 1, cardsOnTheStrokeRound: 0, rounds: ["Bracket Stage", "Stroke Play Round"], contests: ["knockout: opt-out", "stroke: opt-out"],
    });
    return k;
  };

  it("a closest to the pin on a stroke round nobody has a card on, the first tie of the same tournament's knockout decided: Dot still goes out of it and comes back", async () => {
    const k = await medalAndKnockout();
    const out = await k.press("Dot", false, k.medalPin);
    expect(await k.rows(k.medalPin), "a tie decided is the knockout round's score: it begins nothing on a stroke round of the same tournament").toEqual(["Dot: out"]);
    expect(out).toEqual(TAKEN);
    const back = await k.press("Dot", true, k.medalPin);
    expect({ back, rows: await k.rows(k.medalPin), record: await k.record() }).toEqual({ back: TAKEN, rows: [], record: 2 });
  });

  it("CONTROL: the same tournament, the closest to the pin on its knockout round: Dot does not go out of that one, and nothing is written", async () => {
    const k = await medalAndKnockout();
    const out = await k.press("Dot", false);
    expect({ knockout: await k.rows(), stroke: await k.rows(k.medalPin), record: await k.record() }, "the tie decided has begun the knockout round's own contest").toEqual({
      knockout: [], stroke: [], record: 0,
    });
    expect(out).toEqual(STARTED);
  });

  it("CONTROL: a closest to the pin across a knockout tournament, the first tie decided: neither press moves anybody", async () => {
    const k = await knockout("the tournament");
    expect(await k.press("Bea", false), "nothing has started yet").toEqual(TAKEN);
    await k.firstTieDecided();
    expect({ out: await k.press("Dot", false), back: await k.press("Bea", true) }).toEqual({ out: STARTED, back: STARTED });
    expect({ rows: await k.rows(), record: await k.record() }).toEqual({ rows: ["Bea: out"], record: 1 });
  });

  /** Eight on a sheet of two fours, and Group 2's own birdie game at $5 with everybody of the group in. */
  const twoGroups = async () => {
    const d = await day();
    const groups = [["Ann", "Bea", "Cat", "Dot"], ["Eve", "Fay", "Gus", "Hal"]] as const;
    const teeSheet = JSON.stringify({
      savedAt: "", startType: "tee", byHand: [],
      groups: groups.map((who, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: i === 0 ? "8:00 AM" : "2:00 PM", playerIds: who.map((w) => d.id[w]) })),
    });
    await prisma.stage.update({ where: { id: d.stageId }, data: { teeSheet } });
    const game = await d.e.game(d.stageId, "birdies", { buyInCents: 500, entryMode: "opt-out", groupKey: "Group 2" });
    /** Every card in, level but for Fay's 3 on the 1st, and the round closed. */
    const playedOut = async () => {
      for (const w of d.who) await d.card(d.stageId, w, w === "Fay" ? birdiesAt(1) : LEVEL);
      await d.close(d.stageId);
    };
    return { d, game, playedOut };
  };
  const NOBODY = { Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 0, Fay: 0, Gus: 0, Hal: 0 };

  it("Group 2's own birdie game, one hole of Ann's card in from Group 1: Eve goes out of it, and three stakes settle Fay +$10.00", async () => {
    const { d, game, playedOut } = await twoGroups();
    await d.card(d.stageId, "Ann", ONE_HOLE);
    const out = await d.press(BIRDIES, game, "Eve", false);
    expect(await d.rows(BIRDIES, game), "a group's own game starts with the first score of one of its own people").toEqual(["Eve: out"]);
    expect(out).toEqual(TAKEN);
    await playedOut();
    expect(await d.money()).toEqual({ ...NOBODY, Fay: 1000, Gus: -500, Hal: -500 });
  });

  it("Group 2's own birdie game, one hole of Ann's card in from Group 1: Eve, who went out before, comes back, and four stakes settle Fay +$15.00", async () => {
    const { d, game, playedOut } = await twoGroups();
    expect(await d.press(BIRDIES, game, "Eve", false), "nothing has started yet").toEqual(TAKEN);
    await d.card(d.stageId, "Ann", ONE_HOLE);
    const back = await d.press(BIRDIES, game, "Eve", true);
    expect(await d.rows(BIRDIES, game), "a group's own game starts with the first score of one of its own people").toEqual([]);
    expect(back).toEqual(TAKEN);
    await playedOut();
    expect(await d.money()).toEqual({ ...NOBODY, Eve: -500, Fay: 1500, Gus: -500, Hal: -500 });
  });

  it("CONTROL: Group 2's own birdie game, one hole of Hal's card in: Eve does not go out, and four stakes settle Fay +$15.00", async () => {
    const { d, game, playedOut } = await twoGroups();
    await d.card(d.stageId, "Hal", ONE_HOLE);
    const out = await d.press(BIRDIES, game, "Eve", false);
    expect({ out, rows: await d.rows(BIRDIES, game) }).toEqual({ out: STARTED, rows: [] });
    await playedOut();
    expect(await d.money()).toEqual({ ...NOBODY, Eve: -500, Fay: 1500, Gus: -500, Hal: -500 });
  });

  it("Group 2's own birdie game, one hole of Hal's card in and Hal then withdrawn: Eve does not go out, and nobody's stake has moved", async () => {
    const { d, game } = await twoGroups();
    await d.card(d.stageId, "Hal", ONE_HOLE);
    await prisma.player.update({ where: { id: d.id.Hal }, data: { status: "withdrawn" } });
    const out = await d.press(BIRDIES, game, "Eve", false);
    expect({ out, rows: await d.rows(BIRDIES, game) }, "a game one of its people has begun has begun, whoever has left since").toEqual({ out: STARTED, rows: [] });
  });

  /** Group 2's own birdie game, and the desk then draws Dot in for Hal and ticks her in: her $5 is in it beside the four's. */
  const dotTickedIn = async () => {
    const { d, game } = await twoGroups();
    const four = (["Eve", "Fay", "Gus", "Hal"] as const).map((w) => d.id[w]);
    await prisma.sideGame.update({ where: { id: game }, data: { agreedWith: four } });
    const groups = [["Ann", "Bea", "Cat", "Hal"], ["Eve", "Fay", "Gus", "Dot"]] as const;
    const teeSheet = JSON.stringify({
      savedAt: "", startType: "tee", byHand: [],
      groups: groups.map((who, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: i === 0 ? "8:00 AM" : "2:00 PM", playerIds: who.map((w) => d.id[w]) })),
    });
    await prisma.stage.update({ where: { id: d.stageId }, data: { teeSheet } });
    await d.asDesk();
    expect(await setSideGameEntrants(game, [d.id.Dot]), "fixture: the desk ticks Dot in").toMatchObject({ ok: true });
    return { d, game, begun: () => startedForPlayers(d.e.eventId, d.stageId, "Group 2", { kind: "birdies" }) };
  };

  it("Group 2's own birdie game with Dot ticked in by the desk, one hole of Dot's card in: Eve does not go out, and her screen says it has begun", async () => {
    const { d, game, begun } = await dotTickedIn();
    await d.card(d.stageId, "Dot", ONE_HOLE);
    const out = await d.press(BIRDIES, game, "Eve", false);
    expect({ out, rows: await d.rows(BIRDIES, game), begun: await begun() }, "a game is begun by the first score of anybody with a stake in it").toEqual({ out: STARTED, rows: ["Dot: in"], begun: true });
  });

  it("Group 2's own birdie game with Dot ticked in by the desk, one hole of Fay's card in: Eve does not go out, and her screen says it has begun", async () => {
    const { d, game, begun } = await dotTickedIn();
    await d.card(d.stageId, "Fay", ONE_HOLE);
    const out = await d.press(BIRDIES, game, "Eve", false);
    expect({ out, rows: await d.rows(BIRDIES, game), begun: await begun() }, "the door and the screen give one answer").toEqual({ out: STARTED, rows: ["Dot: in"], begun: true });
  });

  it("CONTROL: Group 2's own birdie game with Dot ticked in by the desk, one hole of Ann's card in from Group 1: Eve goes out, and her screen says it has not begun", async () => {
    const { d, game, begun } = await dotTickedIn();
    await d.card(d.stageId, "Ann", ONE_HOLE);
    const before = await begun();
    const out = await d.press(BIRDIES, game, "Eve", false);
    expect({ out, rows: await d.rows(BIRDIES, game), before }).toEqual({ out: TAKEN, rows: ["Dot: in", "Eve: out"], before: false });
  });

  it("CONTROL: Group 2's own birdie game, no score anywhere: Eve goes out, and three stakes settle Fay +$10.00", async () => {
    const { d, game, playedOut } = await twoGroups();
    expect(await d.press(BIRDIES, game, "Eve", false)).toEqual(TAKEN);
    expect(await d.rows(BIRDIES, game)).toEqual(["Eve: out"]);
    await playedOut();
    expect(await d.money()).toEqual({ ...NOBODY, Fay: 1000, Gus: -500, Hal: -500 });
  });
});
