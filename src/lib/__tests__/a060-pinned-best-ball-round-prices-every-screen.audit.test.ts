import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { readVerbatim } from "./source";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { teamsForStage } from "../services/teams";
import { loadEventState } from "../services/tournament";
import { sidePotOutcomes } from "../services/expenses";

/**
 * A ROUND A060 PINNED IS PRICED AT THAT FIGURE ON EVERY SCREEN (PE re-read of #1515 / #1596, 9 Dec 2026).
 *
 * `a-played-best-ball-round-keeps-its-figure.audit.test.ts` proves WHICH rounds A060's data step picks. This
 * proves what the app then DOES with one: a Best Ball round played before the per-side figure, with scores in
 * it, no frozen row and no committee figure of its own, is given 85 (90 in a match) as its committee figure by
 * the migration, and from then on the board, the player's card and the side-game money all price it there,
 * for every side, whatever its shape. Without the step the same round would be re-priced at deploy to the
 * shape's new figure (75 for a four at best 1, 100 for a three counting every ball): asserted first, so the
 * step is seen to be what holds the figure.
 *
 * The migration's own UPDATE is read out of the file and run over this file's zz- event only (its WHERE plus
 * `AND s."eventId" = $1`), so no other row of the database it runs on is touched. Run twice, the second run
 * changes no row and moves no figure.
 *
 * WORKED BY HAND. Unrated field (no tees), so the exact Course Handicap is the index; the allowance is taken of
 * that exact figure and rounded once, a half up (Rules of Handicapping 6.2a), in whole numbers: tenths x pct,
 * then floor((2n + 1000) / 2000).
 *
 *   The four (stroke round, best 1):  Index   x75            x85
 *                                      4.3     3.225 ->  3    3.655  ->  4
 *                                     11.8     8.85  ->  9   10.03   -> 10
 *                                     19.4    14.55  -> 15   16.49   -> 16
 *                                     27.3    20.475 -> 20   23.205  -> 23
 *
 *   The three (a match, all 3):       Index   x100           x90        (90% of the ROUNDED 9 is 8.1 -> 8)
 *                                      8.6     8.6   ->  9    7.74  ->  8
 *                                     15.2    15.2   -> 15   13.68  -> 14
 *                                     24.9    24.9   -> 25   22.41  -> 22
 *
 * THE MONEY: a $10 low-net pot on each round. Par 4 everywhere, every hole played, so a net is gross less the
 * playing handicap.
 *   The four: gross 71, 81, 87, 89.  At 85 the nets are 67, 71, 71, 66: f4 alone takes the $40 pot (+3000,
 *             the others -1000). At 75 they are 68, 72, 72, 69: f1 would.
 *   The three: gross 74, 79, 88.  At 90 the nets are 66, 65, 66: t2 takes the $30 pot (+2000, the others
 *             -1000). At 100 they are 65, 64, 63: t3 would.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a060-pinned-best-ball-round-prices-every-screen.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-A060-PINNED-SCREENS";
const SQL = readVerbatim("prisma/migrations/A060_round_handicap_frozen_allowance/migration.sql");

/** A060's data step, exactly as the file has it, narrowed to one event. */
function theStepFor(): string {
  const update = SQL.slice(SQL.indexOf('UPDATE "Stage" s'));
  const statement = update.slice(0, update.lastIndexOf(";"));
  return `${statement} AND s."eventId" = $1`;
}

const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const TENTHS: Record<string, number> = { f1: 43, f2: 118, f3: 194, f4: 273, t1: 86, t2: 152, t3: 249, u1: 100, u2: 100, u3: 100 };
const FOUR = ["f1", "f2", "f3", "f4"];
const THREE = ["t1", "t2", "t3"];
const byHand = (who: string, pct: number) => Math.floor((2 * TENTHS[who] * pct + 1000) / 2000);

/** Eighteen holes of 4 with `fives` 5s and `threes` 3s laid on from the 18th back and the 1st on. */
const card = (fives: number, threes = 0) => Array.from({ length: 18 }, (_, i) => (i < threes ? 3 : i >= 18 - fives ? 5 : 4));
const CARDS: Record<string, number[]> = {
  f1: card(0, 1), // 71
  f2: card(9), // 81
  f3: card(15), // 87
  f4: card(17), // 89
  t1: card(2), // 74
  t2: card(7), // 79
  t3: card(16), // 88
  u1: card(0),
  u2: card(0),
  u3: card(0),
};

let eventId = "";
const stage: Record<string, string> = {};
const side: Record<string, string> = {};
const player: Record<string, string> = {};
const pot: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open`,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      moneyMode: "split",
    },
  });
  eventId = event.id;

  let seed = 0;
  for (const who of Object.keys(TENTHS)) {
    seed += 1;
    const p = await prisma.player.create({
      data: {
        eventId,
        name: `${TAG} ${who}`,
        email: `${TAG}.${who}@example.invalid`.toLowerCase(),
        seed,
        status: "confirmed",
        handicap: TENTHS[who] / 10,
      },
    });
    player[who] = p.id;
  }

  const drawSide = async (stageKey: string, key: string, members: string[], s: number) => {
    const t = await prisma.team.create({ data: { eventId, stageId: stage[stageKey], name: `${TAG} ${key}`, seed: s } });
    await prisma.teamMember.createMany({ data: members.map((who, i) => ({ teamId: t.id, playerId: player[who], position: i })) });
    await prisma.teamScorecard.createMany({
      data: members.map((who) => ({ eventId, stageId: stage[stageKey], teamId: t.id, playerId: player[who], strokes: JSON.stringify(CARDS[who]) })),
    });
    side[key] = t.id;
    return t.id;
  };
  const lowNetPot = async (stageKey: string, members: string[]) => {
    const game = await prisma.sideGame.create({ data: { eventId, stageId: stage[stageKey], kind: "low-net", buyInCents: 1000, entryMode: "opt-in" } });
    await prisma.sideGameEntry.createMany({ data: members.map((who) => ({ sideGameId: game.id, playerId: player[who], confirmed: true })) });
    pot[stageKey] = game.id;
  };

  // Played at stroke play before the per-side figure: a side of four at best 1, every card in, no frozen row,
  // the committee never set a figure (handicapAllowance 0).
  stage.stroke = (
    await prisma.stage.create({
      data: { eventId, position: 0, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest: 1, handicapAllowance: 0 },
    })
  ).id;
  await drawSide("stroke", "four", FOUR, 1);
  await lowNetPot("stroke", FOUR);

  // Played as a match before the per-side figure: two sides of three, every ball counting, the match decided
  // hole by hole and every card in, no frozen row, no committee figure.
  stage.match = (
    await prisma.stage.create({
      data: { eventId, position: 1, type: "Round Robin", format: "Best Ball", scoringBasis: "net", holes: 18, countBest: 3, handicapAllowance: 0 },
    })
  ).id;
  const a = await drawSide("match", "three", THREE, 1);
  const b = await drawSide("match", "other", ["u1", "u2", "u3"], 2);
  const flight = await prisma.group.create({ data: { eventId, name: `${TAG} draw`, position: 0 } });
  await prisma.match.create({
    data: {
      eventId,
      stageId: stage.match,
      groupId: flight.id,
      round: 1,
      playerAId: "",
      playerBId: "",
      teamAId: a,
      teamBId: b,
      holes: JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < 4 ? "A" : "H"))),
    },
  });
  await lowNetPot("match", THREE);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function allowanceOf(stageKey: string) {
  return (await prisma.stage.findUniqueOrThrow({ where: { id: stage[stageKey] }, select: { handicapAllowance: true } })).handicapAllowance;
}

/** Every screen's figure for one side: the board (as the Teams screen calls it) and the player's own card. */
async function onEveryScreen(stageKey: string, sideKey: string, who: string[]) {
  const s = await prisma.stage.findUniqueOrThrow({ where: { id: stage[stageKey] } });
  // The arguments the Teams screen passes (`(app)/teams/page.tsx`): the round's own figure and weights.
  const teams = await teamsForStage(eventId, s.id, s.format, s.handicapAllowance, 18, s.allowanceWeights, null);
  const board = teams.find((t) => t.id === side[sideKey])!.members.map((m) => m.playing);
  const state = await loadEventState(eventId);
  expect(state, "the event loads").toBeTruthy();
  const card = who.map((w) => state!.strokeHandicapFor(player[w], s.id));
  return { board, card };
}

/** The low-net pot's settlement on one round, by player key. */
async function theMoney(stageKey: string, who: string[]) {
  // A side's stroke-play card is returned at the close (Golf Product Lead, 24 Dec 2026), so the pot is read with the round
  // closed; it is opened again after, because every other screen here asks about a round still open.
  const id = stage[stageKey];
  await prisma.stage.update({ where: { id }, data: { closedAt: new Date() } });
  try {
    const outcome = (await sidePotOutcomes(eventId, id)).get(pot[stageKey]);
    expect(outcome, "the pot settled (the round is final)").toBeTruthy();
    const byId = new Map(outcome!.nets.map((n) => [n.playerId, n.netCents]));
    return Object.fromEntries(who.map((w) => [w, byId.get(player[w]) ?? 0]));
  } finally {
    await prisma.stage.update({ where: { id }, data: { closedAt: null } });
  }
}

describe("the figures, by hand", () => {
  it("CONTROL: one absolute row for each figure, and the nets the cards give", () => {
    expect(FOUR.map((w) => byHand(w, 85))).toEqual([4, 10, 16, 23]);
    expect(FOUR.map((w) => byHand(w, 75))).toEqual([3, 9, 15, 20]);
    expect(THREE.map((w) => byHand(w, 90))).toEqual([8, 14, 22]);
    expect(THREE.map((w) => byHand(w, 100))).toEqual([9, 15, 25]);
    const gross = (w: string) => CARDS[w].reduce((x, y) => x + y, 0);
    expect(FOUR.map(gross)).toEqual([71, 81, 87, 89]);
    expect(THREE.map(gross)).toEqual([74, 79, 88]);
    expect(FOUR.map((w) => gross(w) - byHand(w, 85))).toEqual([67, 71, 71, 66]);
    expect(THREE.map((w) => gross(w) - byHand(w, 90))).toEqual([66, 65, 66]);
  });

  it("CONTROL: the fixture is in the database, unpinned: two Best Ball rounds at 0, no frozen row", async () => {
    expect(await prisma.stage.count({ where: { eventId, format: "Best Ball", handicapAllowance: 0 } })).toBe(2);
    expect(await prisma.roundHandicap.count({ where: { eventId } })).toBe(0);
    expect(await prisma.teamScorecard.count({ where: { eventId } })).toBe(10);
  });
});

describe("before A060's step: the new code would re-price both played rounds", () => {
  it("the four at best 1 would play 75 (3, 9, 15, 20) on the board and the card, and the pot go to f1", async () => {
    const { board, card } = await onEveryScreen("stroke", "four", FOUR);
    expect(board).toEqual([3, 9, 15, 20]);
    expect(card).toEqual([3, 9, 15, 20]);
    expect(await theMoney("stroke", FOUR)).toEqual({ f1: 3000, f2: -1000, f3: -1000, f4: -1000 });
  });

  it("the three counting every ball in a match would play 100 (9, 15, 25), and the pot go to t3", async () => {
    const { board, card } = await onEveryScreen("match", "three", THREE);
    expect(board).toEqual([9, 15, 25]);
    expect(card).toEqual([9, 15, 25]);
    expect(await theMoney("match", THREE)).toEqual({ t1: -1000, t2: -1000, t3: 2000 });
  });
});

describe("A060's step run on the event: each round keeps the figure it was played at", () => {
  it("the step writes 85 on the stroke round and 90 on the match, and nothing else", async () => {
    const changed = await prisma.$executeRawUnsafe(theStepFor(), eventId);
    expect(changed).toBe(2);
    expect(await allowanceOf("stroke")).toBe(85);
    expect(await allowanceOf("match")).toBe(90);
  });

  it("the stroke round: the board and the card both read 85 (4, 10, 16, 23), and the pot goes to f4", async () => {
    const { board, card } = await onEveryScreen("stroke", "four", FOUR);
    expect(board).toEqual([4, 10, 16, 23]);
    expect(card).toEqual(board);
    expect(await theMoney("stroke", FOUR)).toEqual({ f1: -1000, f2: -1000, f3: -1000, f4: 3000 });
  });

  it("the match: the board and the card both read 90 (8, 14, 22), and the pot goes to t2", async () => {
    const { board, card } = await onEveryScreen("match", "three", THREE);
    expect(board).toEqual([8, 14, 22]);
    expect(card).toEqual(board);
    expect(await theMoney("match", THREE)).toEqual({ t1: -1000, t2: 2000, t3: -1000 });
  });

  it("run a second time it changes no row, and no figure or amount moves", async () => {
    const changed = await prisma.$executeRawUnsafe(theStepFor(), eventId);
    expect(changed).toBe(0);
    expect([await allowanceOf("stroke"), await allowanceOf("match")]).toEqual([85, 90]);
    const stroke = await onEveryScreen("stroke", "four", FOUR);
    const match = await onEveryScreen("match", "three", THREE);
    expect([stroke.board, stroke.card, match.board, match.card]).toEqual([
      [4, 10, 16, 23],
      [4, 10, 16, 23],
      [8, 14, 22],
      [8, 14, 22],
    ]);
    expect(await theMoney("stroke", FOUR)).toEqual({ f1: -1000, f2: -1000, f3: -1000, f4: 3000 });
    expect(await theMoney("match", THREE)).toEqual({ t1: -1000, t2: 2000, t3: -1000 });
  });
});
