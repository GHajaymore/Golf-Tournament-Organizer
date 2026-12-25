import "dotenv/config";
import { isValidElement } from "react";
import { describe, it, expect, afterAll, afterEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { clubToday, endOfClubDay } from "@/lib/domain/club-clock";

/**
 * TWO ROUNDS ON ONE DAY, ON REAL ROWS (F-SAMEDAY-36, 13 Dec 2026).
 *
 * Both rounds of a 36-hole day open, nothing scored, and My card, Today, the console and Score entry all opened on Round
 * 2, so Round 1's scores went on Round 2's card. `domain/__tests__/current-round.test.ts` works the rule; this holds the
 * answers the screens read to it: `boardStage` (the sidebar, dashboard, boards), `activeStage` (Score entry),
 * `meFor` (My card, Today), `cupSessionsFor` (Score entry in a cup) and the casual-round warning. One case for each way a
 * round is kept: cards, matches tapped hole by hole, sides, a knockout.
 *
 * ONE PLAYER NEVER TURNS UP, or one card is missing, and nobody closes Round 1 (the review of #1785): the desk, the board and
 * the standings go with the field once more than half of it is out on Round 2, each player goes with his own card, match or
 * tee time, and either round is one press away.
 *
 * The club's day is asked of the club's own zone, as the app asks it, so no case depends on the machine's.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

// The public board is cached by Next, which is not running here: read fresh, as a page drawn after a save is.
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: (...a: unknown[]) => unknown) => f }));

/**
 * THE SCREENS THEMSELVES, for the round each acts on: Money, Rules and Score entry are asked for their page as Next asks them,
 * over the same rows. Who is looking is said here, and a redirect is the address it goes to. Nothing else of theirs is mocked.
 */
const viewer = vi.hoisted(() => ({ now: {} as object }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/page-helpers", async (original) => ({
  ...(await original<object>()),
  requirePlayerViewer: async () => viewer.now,
  requirePlayingViewer: async () => viewer.now,
  requireScreen: async () => viewer.now,
}));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(),
  keepingPreview: async (path: string) => path,
}));

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TWOROUNDS";
const ZONE = "Pacific/Auckland";
const PARS = new Array(18).fill(4);
const mail = (i: number) => `${TAG}.p${i}@example.invalid`.toLowerCase();

const { loadEventState } = await import("@/lib/services/tournament");
const { meFor, ownRoundToday } = await import("@/lib/services/me");
const { carryUnitsCompatible } = await import("@/lib/format-chain");
const { cupSessionsFor } = await import("@/lib/services/cup");
const { tournamentClashFor } = await import("@/lib/services/tournament-clash");
const { liveBoard } = await import("@/lib/services/live-board");

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
afterEach(cleanup);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** One in the afternoon at the club, today: the end of its day, less eleven hours. */
const ONE_O_CLOCK = new Date(endOfClubDay(ZONE).getTime() - 11 * 60 * 60 * 1000);

type Round = { playedOn?: string; type?: string; format?: string; cutEnabled?: boolean; teeSheetPublished?: boolean; lineupPublished?: boolean; scoringBasis?: string };

/** A live event with these rounds, all today at the club, and four players in one flight. */
async function day(rounds: Round[], event: Record<string, unknown> = {}) {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE } });
  const e = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, status: "live", launchedAt: new Date(), shape: "single", format: "stroke", scoreEntryBy: "players",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...event,
    },
  });
  const flight = await prisma.group.create({ data: { eventId: e.id, name: "Flight A", position: 0 } });
  const ids: string[] = [];
  for (const [position, r] of rounds.entries()) {
    const s = await prisma.stage.create({
      data: { eventId: e.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", playedOn: clubToday(ZONE), ...r },
    });
    ids.push(s.id);
  }
  const players: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    players.push((await prisma.player.create({ data: { eventId: e.id, name: `${TAG} P${i}`, email: mail(i), seed: i + 1, status: "confirmed", groupId: flight.id } })).id);
  }
  const card = (round: number, player: number, status = "certified", holes = 18) =>
    prisma.scorecard.create({
      data: { eventId: e.id, stageId: ids[round - 1], playerId: players[player], strokes: JSON.stringify(PARS.map((p, i) => (i < holes ? p : null))), status },
    });
  const match = (round: number, a: number, b: number, holes: (string | null)[] = []) =>
    prisma.match.create({
      data: { eventId: e.id, stageId: ids[round - 1], groupId: flight.id, round: 1, playerAId: players[a], playerBId: players[b], holes: JSON.stringify([...holes, ...new Array(18 - holes.length).fill(null)]) },
    });
  const won = (...matches: string[]) => prisma.match.updateMany({ where: { id: { in: matches } }, data: { holes: JSON.stringify(new Array(18).fill("A")) } });
  const close = (round: number) => prisma.stage.update({ where: { id: ids[round - 1] }, data: { closedAt: new Date() } });
  /** What each reader says the round is: 1 for the first. */
  const says = async () => {
    const state = (await loadEventState(e.id))!;
    const number = (id: string | undefined) => (id ? ids.indexOf(id) + 1 : 0);
    return { state, board: number(state.boardStage?.id), entry: number(state.activeStage?.id) };
  };
  const mine = async (player: number, now?: Date) => ids.indexOf((await meFor((await loadEventState(e.id))!, mail(player), undefined, now)).round!.stageId) + 1;
  /** My card, opened from nothing (0) or with a round in the address: the round shown, and the rounds named over it. */
  const myCard = async (player: number, asked: number, now = ONE_O_CLOCK) => {
    const me = await meFor((await loadEventState(e.id))!, mail(player), { asked: asked ? ids[asked - 1] : undefined }, now);
    const number = (c: { stageId: string } | null) => (c ? ids.indexOf(c.stageId) + 1 : 0);
    const { onward, unsigned, back } = me.otherCards;
    return { shown: number(me.round), onward: number(onward), ready: onward?.ready ?? false, unsigned: number(unsigned), back: number(back) };
  };
  /** A round's sheet is out, with everybody off at this time. */
  const sheet = (round: number, time: string, published = true) =>
    prisma.stage.update({
      where: { id: ids[round - 1] },
      data: { teeSheetPublished: published, teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time, playerIds: players }] }) },
    });
  return { eventId: e.id, ids, players, card, match, won, close, says, mine, myCard, sheet };
}

const on = (n: number) => ({ board: n, entry: n });
const READY: Round = { teeSheetPublished: true };

describe("two medals", () => {
  it("nothing scored: Round 1, on every reader", async () => {
    const d = await day([READY, READY]);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0)).toBe(1);
    expect((await tournamentClashFor(mail(0)))?.roundLabel).toBe("Round 1");
  });

  it("the first round never dated on its own, its day the event's: Round 1", async () => {
    const d = await day([{ ...READY, playedOn: "" }, READY], { startOn: clubToday(ZONE), endOn: clubToday(ZONE) });
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0)).toBe(1);
    await d.close(1);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("half the field in: the club is on Round 1, and a player whose card is in may go on", async () => {
    const d = await day([READY, READY]);
    await d.card(1, 0);
    await d.card(1, 1);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0), "a signed card, and Round 2 ready").toBe(2);
    expect(await d.mine(2), "no card yet").toBe(1);
  });

  it("a stray score on Round 2 moves nobody", async () => {
    const d = await day([READY, READY]);
    await d.card(2, 3, "entered", 1);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(3)).toBe(1);
  });

  it("every card written and one not signed: still Round 1; signed: Round 2", async () => {
    const d = await day([READY, READY]);
    for (const p of [0, 1, 2]) await d.card(1, p);
    const last = await d.card(1, 3, "entered");
    expect(await d.says()).toMatchObject(on(1));
    await prisma.scorecard.update({ where: { id: last.id }, data: { status: "certified" } });
    expect(await d.says()).toMatchObject(on(2));
  });

  it("closed with a card missing: Round 2, on every reader", async () => {
    const d = await day([READY, {}]);
    await d.card(1, 0);
    await d.close(1);
    expect(await d.says()).toMatchObject(on(2));
    expect(await d.mine(0)).toBe(2);
    expect(await d.mine(3)).toBe(2);
    expect((await tournamentClashFor(mail(0)))?.roundLabel).toBe("Round 2");
  });

  it("the tournament completed with a card never returned: the last round", async () => {
    const d = await day([{}, {}]);
    await d.card(1, 0);
    await d.card(2, 0);
    await prisma.event.update({ where: { id: d.eventId }, data: { status: "completed", completedAt: new Date() } });
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a cut between them: Round 1 until it is made, though every card is in", async () => {
    const d = await day([{}, { cutEnabled: true }]);
    for (const p of [0, 1, 2, 3]) await d.card(1, p, "approved");
    expect(await d.says()).toMatchObject(on(1));
    await d.close(1);
    await prisma.stage.update({ where: { id: d.ids[1] }, data: { cutMadeAt: new Date() } });
    await d.card(2, 0, "entered", 0);
    expect(await d.says()).toMatchObject(on(2));
  });
});

describe("one player never turns up for Round 1, and nobody closes it", () => {
  /** Players 0, 1 and 2 have signed Round 1; player 3 never came. `out` of them have a hole of Round 2 in. */
  const noShow = async (out: number, round: Round = {}) => {
    const d = await day([{}, round]);
    for (const p of [0, 1, 2]) await d.card(1, p);
    for (let p = 0; p < out; p += 1) await d.card(2, p, "entered", 1);
    return d;
  };

  it("exactly half the field out on Round 2: the desk is on Round 1; one more: on Round 2, on every reader", async () => {
    const d = await noShow(2);
    expect(await d.says()).toMatchObject(on(1));
    expect((await liveBoard(d.eventId))?.roundLabel).toContain("Round 1");
    await d.card(2, 2, "entered", 1);
    const now = await d.says();
    expect(now).toMatchObject(on(2));
    expect((await liveBoard(d.eventId))?.roundLabel, "the public board").toContain("Round 2");
    expect(now.state.roundOfTheDay?.id).toBe(d.ids[1]);
    expect(now.state.boardProgress).toMatchObject({ started: 3, total: 4 });
    expect((await tournamentClashFor(mail(0)))?.roundLabel).toBe("Round 2");
  });

  it("a card with holes missing holds nobody either", async () => {
    const d = await noShow(3);
    await d.card(1, 3, "entered", 16);
    expect(await d.says()).toMatchObject(on(2));
    expect(await d.mine(0)).toBe(2);
    expect(await d.mine(3), "his own card is still in play").toBe(1);
  });

  it("his Round 1 card comes in after Round 2 began: it is Round 1's, and nobody is moved back", async () => {
    const d = await noShow(3);
    await d.card(1, 3);
    const { state, ...where } = await d.says();
    expect(where).toEqual(on(2));
    // Both his rounds are on the board, the late one too.
    const row = state.strokeStandings.find((r) => r.player.id === d.players[3])!;
    expect(row.thru).toBe(18);
    expect(await d.mine(0)).toBe(2);
    expect(await d.mine(3)).toBe(2);
  });

  it("Round 2 with no published sheet: each goes on when his own card is in, whoever else is out", async () => {
    const d = await day([READY, {}]);
    await d.card(1, 0);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0)).toBe(2);
    expect(await d.mine(1)).toBe(1);
    expect(await d.myCard(0, 0)).toEqual({ shown: 2, onward: 0, ready: false, unsigned: 0, back: 0 });
  });

  it("who never came for Round 1 is on Round 2 when his own time on its published sheet has come", async () => {
    const d = await noShow(0);
    await d.sheet(2, "1:30 PM");
    expect(await d.mine(3, ONE_O_CLOCK), "his time is to come").toBe(1);
    await d.sheet(2, "12:50 PM");
    expect(await d.mine(3, ONE_O_CLOCK)).toBe(2);
    expect(await d.says(), "and the desk waits for the field").toMatchObject(on(1));
    await d.sheet(2, "12:50 PM", false);
    expect(await d.mine(3, ONE_O_CLOCK), "a draft sheet says nothing").toBe(1);
    // Round 1 is named over his Round 2 card, and opens.
    await d.sheet(2, "12:50 PM");
    expect(await d.myCard(3, 0)).toEqual({ shown: 2, onward: 0, ready: false, unsigned: 0, back: 1 });
    expect(await d.myCard(3, 1)).toEqual({ shown: 1, onward: 2, ready: true, unsigned: 0, back: 0 });
  });

  it("with no sheet at all, he is on Round 2 once the field is", async () => {
    const d = await noShow(3);
    expect(await d.mine(3)).toBe(2);
  });

  it("seventeen holes in: he stays on Round 1 whatever the time, and Round 2 is one press away, and back", async () => {
    const d = await noShow(0);
    await d.card(1, 3, "entered", 17);
    await d.sheet(2, "12:50 PM");
    expect(await d.myCard(3, 0)).toEqual({ shown: 1, onward: 2, ready: false, unsigned: 0, back: 0 });
    expect(await d.myCard(3, 2)).toEqual({ shown: 2, onward: 0, ready: false, unsigned: 1, back: 0 });
    // Once he has begun it, it is the one that opens: his next score is not for Round 1's card.
    await d.card(2, 3, "entered", 2);
    expect(await d.myCard(3, 0)).toMatchObject({ shown: 2, unsigned: 1 });
    expect(await d.myCard(3, 1)).toMatchObject({ shown: 1, onward: 2 });
  });

  it("a medal in the morning and a Stableford after: each has its own table, and the Stableford's cards are on its own", async () => {
    const d = await noShow(3, { format: "Stableford", scoringBasis: "stableford" });
    const { state } = await d.says();
    expect(carryUnitsCompatible(state.stages[0], state.stages[1]), "CONTROL: the two are never added together").toBe(false);
    // The overall is the medal's, whatever round the board has moved to (ruling 1, 13 Dec 2026): it was emptied by the next round.
    expect(state.strokeRounds.map((s) => s.id)).toEqual([d.ids[0]]);
    const own = state.tableOfRound(d.ids[1])!;
    expect(own.strokeRounds.map((s) => s.id)).toEqual([d.ids[1]]);
    for (const p of [0, 1, 2]) expect(own.strokeStandings.find((r) => r.player.id === d.players[p])!.thru).toBe(1);
    expect(await liveBoard(d.eventId), "the public board opens on the round in play").toMatchObject({ shownStageId: d.ids[1] });
  });

  it("a cut made on paper: the desk and the players go on once most of the field is out on Round 2", async () => {
    const d = await day([{}, { cutEnabled: true }]);
    for (const p of [0, 1, 2, 3]) await d.card(1, p);
    expect(await d.mine(0), "nobody knows yet who plays Round 2").toBe(1);
    expect((await d.myCard(0, 2)).shown).toBe(1);
    for (const p of [0, 1, 2]) await d.card(2, p, "entered", 1);
    expect(await d.says()).toMatchObject(on(2));
    expect(await d.mine(0)).toBe(2);
  });

  it("CONTROL: the day after, the other round is not offered, and a card not begun is not opened", async () => {
    const d = await noShow(3);
    await prisma.stage.updateMany({ where: { eventId: d.eventId }, data: { playedOn: clubToday(ZONE, new Date(Date.now() - 24 * 60 * 60 * 1000)) } });
    expect(await d.says()).toMatchObject(on(2));
    expect(await d.myCard(3, 0)).toEqual({ shown: 2, onward: 0, ready: false, unsigned: 0, back: 0 });
    expect((await d.myCard(3, 1)).shown).toBe(2);
  });
});

type Part = { key: string | null; props: Record<string, unknown> };
/** Every element a page answers with, and what each was handed. Its parts are not drawn. */
function partsOf(node: unknown, out: Part[] = []): Part[] {
  if (Array.isArray(node)) for (const n of node) partsOf(n, out);
  else if (isValidElement(node)) {
    const part = node as unknown as Part;
    out.push(part);
    for (const value of Object.values(part.props)) partsOf(value, out);
  }
  return out;
}
/** The words directly in a part, its own parts' too. */
function wordsOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(wordsOf).join("");
  return isValidElement(node) ? wordsOf((node as unknown as Part).props.children) : "";
}
const look = (eventId: string, player: number | "desk") => {
  const role = player === "desk" ? "admin" : "player";
  viewer.now = { eventId, email: player === "desk" ? "zz-desk@example.invalid" : mail(player), name: "Zz", role, viewRole: role, guest: null };
};

describe("the screens beside My card are on the round each person is on (the second review of #1785)", () => {
  it("a side game started on Money, and the Rules, are for the round in his hand: the afternoon's for who is done with the morning", async () => {
    const d = await day([{}, { format: "Stableford", scoringBasis: "stableford" }]);
    // The field's own pot, so a club that keeps no money here has the screen.
    await prisma.sideGame.create({ data: { eventId: d.eventId, stageId: d.ids[0], kind: "birdies", buyInCents: 500, groupKey: "", createdBy: "zz" } });
    await d.card(1, 0);
    await d.card(1, 3, "entered", 16);
    expect(await d.says(), "CONTROL: the board is on Round 1").toMatchObject(on(1));
    const { default: MoneyPage } = await import("@/app/(player)/me/money/page");
    const { default: RulesPage } = await import("@/app/(player)/me/rules/page");
    const opens = async (player: number) => {
      look(d.eventId, player);
      const money = partsOf(await MoneyPage());
      const start = money.find((p) => "taken" in p.props && "field" in p.props);
      const rules = partsOf(await RulesPage()).find((p) => p.key === "Format");
      return {
        sideGame: d.ids.indexOf(String(start?.props.stageId)) + 1,
        says: money.map(wordsOf).find((w) => /^For Round \d$/.test(w)),
        rules: /Stableford/.test(wordsOf(rules?.props.children)) ? 2 : /Stroke Play/.test(wordsOf(rules?.props.children)) ? 1 : 0,
      };
    };
    expect(await opens(0), "his Round 1 is in").toEqual({ sideGame: 2, says: "For Round 2", rules: 2 });
    expect(await opens(3), "he is on the 16th of Round 1").toEqual({ sideGame: 1, says: "For Round 1", rules: 1 });
  });

  /** Two rounds of foursomes, the same two sides in each. */
  const foursomes = async () => {
    const d = await day([{ format: "Foursomes" }, { format: "Foursomes" }]);
    const sides: string[][] = [];
    for (const stageId of d.ids) {
      const made: string[] = [];
      for (const [name, who] of [["ZZ One", [0, 1]], ["ZZ Two", [2, 3]]] as const) {
        made.push((await prisma.team.create({ data: { eventId: d.eventId, name, stageId, members: { create: who.map((p) => ({ playerId: d.players[p] })) } } })).id);
      }
      sides.push(made);
    }
    const filed = (round: number, side: number, holes: number) =>
      prisma.teamScorecard.create({ data: { eventId: d.eventId, stageId: d.ids[round - 1], teamId: sides[round - 1][side], playerId: "", strokes: JSON.stringify(PARS.map((p, i) => (i < holes ? p : null))) } });
    const { default: EntryPage } = await import("@/app/(app)/entry/page");
    /** Score entry at this address: where it sends them, or the sides' cards it draws and what they are headed. */
    const entry = async (who: number | "desk", address: { round?: string; m?: string } = {}) => {
      look(d.eventId, who);
      const page = await EntryPage({ searchParams: Promise.resolve(address) }).catch((e: Error) => {
        if (e.message.startsWith("redirect ")) return e.message.slice("redirect ".length);
        throw e;
      });
      if (typeof page === "string") return page;
      const cards = partsOf(page).find((p) => "teams" in p.props && "stageId" in p.props && "note" in p.props);
      return { round: d.ids.indexOf(String(cards?.props.stageId)) + 1, headed: cards?.props.round };
    };
    const at = (round: number) => `/entry?round=${d.ids[round - 1]}`;
    return { ...d, filed, entry, at };
  };

  it("the desk's Score entry keeps the round it was opened on while the field moves to the next, and opened again is on the next", async () => {
    const d = await foursomes();
    expect(await d.entry("desk")).toBe(d.at(1));
    expect(await d.entry("desk", { m: "a b" }), "and the match asked for").toBe(`${d.at(1)}&m=a%20b`);
    expect(await d.entry("desk", { round: d.ids[0] })).toEqual({ round: 1, headed: "Round 1 · Foursomes" });
    // Lunch: one side's paper card is in, and both sides are out on Round 2.
    await d.filed(1, 0, 18);
    await d.filed(2, 0, 1);
    await d.filed(2, 1, 1);
    expect(await d.says()).toMatchObject(on(2));
    expect(await d.entry("desk", { round: d.ids[0] }), "drawn again by her save").toEqual({ round: 1, headed: "Round 1 · Foursomes" });
    expect(await d.entry("desk")).toBe(d.at(2));
  });

  it("a player's Score entry opens on his own round, whatever the desk's is", async () => {
    const d = await foursomes();
    await d.filed(1, 0, 18);
    expect(await d.entry("desk")).toBe(d.at(1));
    expect(await d.entry(0), "his side's card is in").toBe(d.at(2));
    expect(await d.entry(2), "his side's is not").toBe(d.at(1));
  });

  it("CONTROL: one round today, and Score entry names no round and goes nowhere", async () => {
    const d = await day([{ format: "Foursomes" }]);
    await prisma.team.create({ data: { eventId: d.eventId, name: "ZZ One", stageId: d.ids[0], members: { create: [0, 1].map((p) => ({ playerId: d.players[p] })) } } });
    const { default: EntryPage } = await import("@/app/(app)/entry/page");
    look(d.eventId, "desk");
    const cards = partsOf(await EntryPage({ searchParams: Promise.resolve({}) })).find((p) => "teams" in p.props && "note" in p.props);
    expect(cards?.props.round).toBe("Foursomes");
  });

  it("four-ball in the morning: each partner goes on with his own card, not with his partner's", async () => {
    const d = await day([{ format: "Four-Ball" }, {}]);
    const side = async (name: string, ...who: number[]) =>
      (await prisma.team.create({ data: { eventId: d.eventId, name, stageId: d.ids[0], members: { create: who.map((p) => ({ playerId: d.players[p] })) } } })).id;
    const one = await side("ZZ One", 0, 1);
    await side("ZZ Two", 2, 3);
    const ball = (player: number, holes: number) =>
      prisma.teamScorecard.create({ data: { eventId: d.eventId, stageId: d.ids[0], teamId: one, playerId: d.players[player], strokes: JSON.stringify(PARS.map((p, i) => (i < holes ? p : null))) } });
    await ball(0, 18);
    const his = await ball(1, 17);
    expect(await d.mine(0), "his eighteen are in").toBe(2);
    expect(await d.mine(1), "his partner's are, and he has the last to write down").toBe(1);
    expect(await d.myCard(1, 2), "Round 2 is one press away, and Round 1 is offered back").toMatchObject({ shown: 2, back: 1 });
    // Out of the last hole: a pick-up is an answer.
    await prisma.teamScorecard.update({ where: { id: his.id }, data: { pickedUp: JSON.stringify(PARS.map((_, i) => i === 17)) } });
    expect(await d.mine(1)).toBe(2);
    // Nothing of his own in, and the field is out on Round 2: there with them, and his morning card still to go in.
    await prisma.teamScorecard.delete({ where: { id: his.id } });
    expect(await d.mine(1), "nothing typed, and nobody is out on Round 2").toBe(1);
    for (const p of [0, 2, 3]) await d.card(2, p, "entered", 1);
    expect(await d.says()).toMatchObject(on(2));
    expect(await d.myCard(1, 0)).toMatchObject({ shown: 2, back: 1 });
  });

  it("a cup player who has begun his afternoon session has Score entry open there, not on a morning match never finished", async () => {
    const session: Round = { type: "Team Session", format: "Match Play", lineupPublished: true };
    const d = await day([session, session], { format: "match" });
    await d.match(1, 0, 1, new Array(16).fill("A").map((_, i) => (i % 2 ? "B" : "A")));
    const afternoon = await d.match(2, 0, 2);
    const opens = async () => {
      const { state } = await d.says();
      return d.ids.indexOf((await cupSessionsFor({ ...state, roundOfTheDay: ownRoundToday(state, d.players[0]) }, mail(0), false)).defaultStage!.id) + 1;
    };
    expect(await opens(), "his morning match is in play").toBe(1);
    await prisma.match.update({ where: { id: afternoon.id }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]) } });
    expect(await opens()).toBe(2);
  });
});

describe("rounds of matches", () => {
  const RR: Round = { type: "Round Robin", format: "Match Play" };

  it("two round robins: his own match over, he is on his next, and the desk waits for the match still out", async () => {
    const d = await day([RR, RR], { format: "match" });
    await d.won((await d.match(1, 0, 1)).id);
    await d.match(1, 2, 3, ["A"]);
    await d.match(2, 0, 2);
    await d.match(2, 1, 3);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0)).toBe(2);
    expect(await d.mine(2), "his match is in play").toBe(1);
    expect(await d.myCard(2, 2)).toMatchObject({ shown: 2, back: 1 });
  });

  it("a match of the morning never finished, and the afternoon under way: the afternoon's points are in the table", async () => {
    const d = await day([RR, RR], { format: "match" });
    await d.won((await d.match(1, 0, 1)).id);
    await d.match(1, 2, 3, ["A"]);
    const first = await d.match(2, 0, 2);
    const second = await d.match(2, 1, 3);
    await d.won(first.id);
    expect(await d.says(), "one of two matches begun is not most of the field").toMatchObject(on(1));
    await prisma.match.update({ where: { id: second.id }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]) } });
    const { state, ...where } = await d.says();
    expect(where).toEqual(on(2));
    expect(state.domainMatches.map((m) => m.id).sort()).toEqual([first.id, second.id].sort());
    expect(state.overall.find((r) => r.player.id === d.players[0])!.stats.wins).toBe(1);
  });

  it("sides in the morning: his side's card in, he is on the afternoon's medal, whoever else is out", async () => {
    const d = await day([{ type: "Stroke Play Round", format: "Foursomes" }, {}]);
    const side = async (name: string, ...who: number[]) =>
      prisma.team.create({ data: { eventId: d.eventId, name, stageId: d.ids[0], members: { create: who.map((p) => ({ playerId: d.players[p] })) } } });
    const [one, two] = [await side("ZZ One", 0, 1), await side("ZZ Two", 2, 3)];
    const filed = (teamId: string, holes: number) =>
      prisma.teamScorecard.create({ data: { eventId: d.eventId, stageId: d.ids[0], teamId, playerId: "", strokes: JSON.stringify(PARS.map((p, i) => (i < holes ? p : null))) } });
    await filed(one.id, 18);
    await filed(two.id, 5);
    expect(await d.says()).toMatchObject(on(1));
    expect(await d.mine(0)).toBe(2);
    expect(await d.mine(1)).toBe(2);
    expect(await d.mine(2)).toBe(1);
    expect((await d.myCard(2, 2)).shown, "and he may open it").toBe(2);
  });

  it("a cup's afternoon session, tapped, with a match of the morning's never finished: the desk goes on with the field", async () => {
    const session = (format: string): Round => ({ type: "Team Session", format, lineupPublished: true });
    // Four-balls after: a pair's round, which its progress counts in side cards, and a tapped session keeps none.
    const d = await day([session("Match Play"), session("Four-Ball")], { format: "match" });
    await d.match(1, 0, 1, ["A"]);
    const [one, two] = [await d.match(2, 0, 2), await d.match(2, 1, 3)];
    const opens = async () => d.ids.indexOf((await cupSessionsFor((await d.says()).state, "", true)).defaultStage!.id) + 1;
    expect(await opens()).toBe(1);
    await prisma.match.updateMany({ where: { id: { in: [one.id, two.id] } }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]) } });
    expect(await d.says()).toMatchObject(on(2));
    expect(await opens()).toBe(2);
  });

  it("a medal, then a cup session: a player whose medal card is in has Score entry open on his session", async () => {
    const d = await day([{}, { type: "Team Session", format: "Match Play", lineupPublished: true }]);
    await d.match(2, 0, 1);
    await d.card(1, 0);
    const { state } = await d.says();
    const own = (p: number) => ownRoundToday(state, d.players[p]);
    expect(d.ids.indexOf(own(0)!.id) + 1).toBe(2);
    expect(d.ids.indexOf(own(1)!.id) + 1, "his medal card is not in").toBe(1);
    expect((await cupSessionsFor({ ...state, roundOfTheDay: own(0) }, mail(0), false)).defaultStage?.id).toBe(d.ids[1]);
  });

  it("two round robins: a hole in every match of Round 1 is not Round 1 finished, and the table is Round 1's", async () => {
    const d = await day([RR, RR], { format: "match" });
    const one = [await d.match(1, 0, 1, ["A"]), await d.match(1, 2, 3, ["A"])].map((m) => m.id);
    await d.match(2, 0, 2);
    await d.match(2, 1, 3);
    const early = await d.says();
    expect(early).toMatchObject(on(1));
    expect(early.state.rrMatches.map((m) => m.id).sort(), "the table is not of Round 1's matches").toEqual([...one].sort());
    expect(early.state.domainMatches.map((m) => m.id).sort()).toEqual([...one].sort());
    await d.won(...one);
    expect(await d.says()).toMatchObject(on(2));
  });

  describe("round robins nobody dated, each drawn up front (F-RR-NEXT)", () => {
    const UNDATED: Round = { ...RR, playedOn: "" };
    const BEGUN = JSON.stringify(["A", ...new Array(17).fill(null)]);
    const series = async () => {
      const d = await day([UNDATED, UNDATED], { format: "match" });
      const one = [await d.match(1, 0, 1, ["A"]), await d.match(1, 2, 3, ["A"])].map((m) => m.id);
      const two = [await d.match(2, 0, 2), await d.match(2, 1, 3)].map((m) => m.id);
      const begin = (id: string) => prisma.match.update({ where: { id }, data: { holes: BEGUN } });
      return { ...d, one, two, begin };
    };

    it("a hole in every match of Round 1: still Round 1, its table and its Score entry; over, Round 2", async () => {
      const d = await series();
      const early = await d.says();
      expect(early).toMatchObject(on(1));
      expect(early.state.rrMatches.map((m) => m.id).sort(), "the table is not of Round 1's matches").toEqual([...d.one].sort());
      await d.won(d.one[0]);
      expect(await d.says(), "one match is still out").toMatchObject(on(1));
      await d.won(d.one[1]);
      expect(await d.says()).toMatchObject(on(2));
    });

    /** The round every screen names, and whose matches its table is made of: the board on one round over another's table was the fault. */
    const allOn = async (d: Awaited<ReturnType<typeof series>>, round: number, when: string) => {
      const now = await d.says();
      expect(now, when).toMatchObject(on(round));
      expect(now.state.domainMatches.map((m) => m.id).sort(), `${when}: the table's matches`).toEqual([...(round === 1 ? d.one : d.two)].sort());
    };

    it("a match of Round 1 never finished: every screen stays while half are out on Round 2, and goes on with one more", async () => {
      const d = await series();
      await d.won(d.one[0]);
      await d.begin(d.two[0]);
      await allOn(d, 1, "half of Round 2 is out");
      await d.begin(d.two[1]);
      await allOn(d, 2, "more than half of it is");
    });

    it("Round 1 closed with a match unfinished: Round 2", async () => {
      const d = await series();
      await d.close(1);
      await allOn(d, 2, "Round 1 is closed");
    });
  });

  it("a medal in the morning, its round robin already drawn for the afternoon: Round 1", async () => {
    const d = await day([{}, RR]);
    await d.match(2, 0, 1);
    expect(await d.says()).toMatchObject(on(1));
    for (const p of [0, 1, 2, 3]) await d.card(1, p);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a round robin, then a medal: the medal once every match is over", async () => {
    const d = await day([RR, {}], { format: "match" });
    const m = await d.match(1, 0, 1);
    expect(await d.says()).toMatchObject(on(1));
    await d.won(m.id);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a round robin that feeds a knockout: the knockout once every match is over", async () => {
    const d = await day([RR, { type: "Bracket Stage", format: "Match Play" }], { format: "match" });
    const m = await d.match(1, 0, 1);
    expect(await d.says()).toMatchObject(on(1));
    await d.won(m.id);
    expect(await d.says()).toMatchObject(on(2));
  });

  it("a cup's two sessions: the second once the first's matches are over, tapped and with no card kept", async () => {
    const d = await day(
      [{ type: "Team Session", format: "Four-Ball", lineupPublished: true }, { type: "Team Session", format: "Match Play", lineupPublished: true }],
      { format: "match" },
    );
    const opens = async () => {
      const { state } = await d.says();
      return d.ids.indexOf((await cupSessionsFor(state, "", true)).defaultStage!.id) + 1;
    };
    const m = await d.match(1, 0, 1);
    await d.match(2, 2, 3);
    expect(await d.says()).toMatchObject(on(1));
    expect(await opens()).toBe(1);
    await d.won(m.id);
    expect(await d.says()).toMatchObject(on(2));
    expect(await opens()).toBe(2);
  });

  it("a medal before a cup session: Score entry opens on the medal, and still lists the session", async () => {
    const d = await day([{}, { type: "Team Session", format: "Match Play", lineupPublished: true }]);
    await d.match(2, 0, 1);
    const { state } = await d.says();
    for (const staff of [true, false]) {
      const cup = await cupSessionsFor(state, mail(0), staff);
      expect(cup.defaultStage, staff ? "staff" : "a player").toBeNull();
      expect(cup.sessions.map((s) => s.id)).toEqual([d.ids[1]]);
    }
    expect(await d.says()).toMatchObject(on(1));
  });
});
