import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { roundHandicapsFor } from "../services/round-handicap";
import { teamsForStage, teamStandings } from "../services/teams";
import { loadEventState } from "../services/tournament";
import { sidePotOutcomes } from "../services/expenses";

/**
 * A BEST BALL SIDE OF THREE, ON REAL ROWS: THE BOARD, THE PLAYER'S CARD AND THE SIDE-GAME MONEY TAKE ONE
 * FIGURE (PE re-read of #1515 / #1596, S-c and M1.4, 9 Dec 2026).
 *
 * Three readers, three routes through the code:
 *   - the BOARD: `teamsForStage` (the Teams screen, the board's figures) and `teamStandings` (its net), which
 *     price a ball through `roundHandicapRows`;
 *   - the player's CARD: `loadEventState(...).strokeHandicapFor`, which `/play`, `/me/card` and the result read
 *     (rows from `eventRoundHandicapRows`);
 *   - the MONEY: a low-net side game settled by `gameNets` (`sidePotOutcomes`), which nets each card off
 *     `state.strokeHandicapFor`.
 * Until 9 Dec the second and third priced every Best Ball ball at 85 whatever the side.
 *
 * Two rounds, each with a side of three (t1-t3) and a side of four (f1-f4) drawn in it:
 *   - best 1: the three play 85 (club convention, ruling golf-rulings-s7-c2-9dec), the four 75 (Appendix C);
 *   - all 3 (best 3 for the four): the three play 100 (every ball counts, club convention), the four 100.
 *
 * WORKED BY HAND. The field is unrated (no tees), so a player's exact Course Handicap is his index. The
 * allowance is taken of that exact figure and rounded once, a half up (Rules of Handicapping 6.2a), in whole
 * numbers: tenths x pct, then floor((2n + 1000) / 2000).
 *
 *     Index    x75            x85             x100       (85% of the ROUNDED 9 would be 7.65 -> 8)
 *      8.6     6.45  ->  6    7.31   ->  7    8.6  ->  9
 *     15.2    11.4   -> 11   12.92   -> 13   15.2  -> 15
 *     24.9    18.675 -> 19   21.165  -> 21   24.9  -> 25
 *      4.3     3.225 ->  3    3.655  ->  4    4.3  ->  4
 *     11.8     8.85  ->  9   10.03   -> 10   11.8  -> 12
 *     19.4    14.55  -> 15   16.49   -> 16   19.4  -> 19
 *     27.3    20.475 -> 20   23.205  -> 23   27.3  -> 27
 *
 * THE THREE'S CARDS (par 4 on every hole, stroke index = hole number), the same in both rounds:
 *     t1  4 on holes 1-16, 5 on 17-18      gross 74
 *     t2  4 on holes 1-11, 5 on 12-18      gross 79
 *     t3  4 on holes 1-2,  5 on 3-18       gross 88
 * Every hole is played, so the strokes a player receives over the round are his playing handicap, and his net
 * is gross less it.
 *
 *   best 1 at 85:  67, 66, 67  -> t2 alone takes the low-net pot.
 *                  (at 75 it would be 68, 68, 69, t1 and t2 split; at 85 of the rounded figure 66, 66, 67, split)
 *   all 3 at 100:  65, 64, 63  -> t3 alone takes it.  (at 85, as before J20, t2 would)
 *
 * A pot of three at $10 is $30: the winner is up $20 (2000), each other entrant down $10 (-1000).
 *
 * THE BOARD'S NET for the three at best 1, 85 (t1 strokes on 1-7, t2 on 1-13, t3 two on 1-3 and one on 4-18),
 * the best net ball on each hole:
 *     1-2: 2 (t3 4-2)  3: 3  4-7: 3  8-11: 3 (t2)  12-18: 4      = 2+2+3+12+12+28 = 59
 *   at 75 (6 / 11 / 19) the 2nd is 3 and the board says 60.
 * At all 3 every ball counts, so the side's net is the three nets summed: 65 + 64 + 63 = 192 (at 85: 200).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/best-ball-side-of-three-money.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-BESTBALL-THREE";

const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

/** Indexes in tenths, so the arithmetic below stays in whole numbers. */
const TENTHS: Record<string, number> = { t1: 86, t2: 152, t3: 249, f1: 43, f2: 118, f3: 194, f4: 273 };
const THREE = ["t1", "t2", "t3"];
const FOUR = ["f1", "f2", "f3", "f4"];
const byHand = (who: string, pct: number) => Math.floor((2 * TENTHS[who] * pct + 1000) / 2000);

/** A card of 4s with 5s from `fivesFrom` (1-based hole) to the 18th. */
const card = (fivesFrom: number) => Array.from({ length: 18 }, (_, i) => (i + 1 >= fivesFrom ? 5 : 4));
const CARDS: Record<string, number[]> = { t1: card(17), t2: card(12), t3: card(3), f1: card(1), f2: card(1), f3: card(1), f4: card(1) };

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
  for (const who of [...THREE, ...FOUR]) {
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

  for (const [key, position, countBest] of [
    ["best1", 0, 1],
    ["all3", 1, 3],
  ] as const) {
    const s = await prisma.stage.create({
      data: { eventId, position, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest, handicapAllowance: 0 },
    });
    stage[key] = s.id;
    for (const [sideKey, members] of [
      ["three", THREE],
      ["four", FOUR],
    ] as const) {
      const t = await prisma.team.create({ data: { eventId, stageId: s.id, name: `${TAG} ${key} ${sideKey}`, seed: sideKey === "three" ? 1 : 2 } });
      await prisma.teamMember.createMany({ data: members.map((who, i) => ({ teamId: t.id, playerId: player[who], position: i })) });
      side[`${key}.${sideKey}`] = t.id;
      await prisma.teamScorecard.createMany({
        data: members.map((who) => ({ eventId, stageId: s.id, teamId: t.id, playerId: player[who], strokes: JSON.stringify(CARDS[who]) })),
      });
    }
    // A $10 low-net pot among the three, on this round.
    const game = await prisma.sideGame.create({ data: { eventId, stageId: s.id, kind: "low-net", buyInCents: 1000, entryMode: "opt-in" } });
    await prisma.sideGameEntry.createMany({ data: THREE.map((who) => ({ sideGameId: game.id, playerId: player[who], confirmed: true })) });
    pot[key] = game.id;
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** The board's figures for one side (the Teams screen and the board read `teamsForStage`). */
async function onTheBoard(stageKey: string, sideKey: string) {
  const teams = await teamsForStage(eventId, stage[stageKey], "Best Ball", 0, 18, [], null);
  return teams.find((t) => t.id === side[`${stageKey}.${sideKey}`])!.members.map((m) => m.playing);
}

/** The player's own card: what `loadEventState` prices him at. */
async function onTheCard(stageKey: string, who: string[]) {
  const state = await loadEventState(eventId);
  expect(state, "the event loads").toBeTruthy();
  return who.map((w) => state!.strokeHandicapFor(player[w], stage[stageKey]));
}

/** The low-net pot's settlement, by player key. */
async function theMoney(stageKey: string) {
  // A side's stroke-play card is returned at the close (Golf Product Lead, 24 Dec 2026), so the pot is read with the round
  // closed; it is opened again after, because every other screen here asks about a round still open.
  const id = stage[stageKey];
  await prisma.stage.update({ where: { id }, data: { closedAt: new Date() } });
  try {
    const outcome = (await sidePotOutcomes(eventId, id)).get(pot[stageKey]);
    expect(outcome, "the pot settled (the round is final)").toBeTruthy();
    const byId = new Map(outcome!.nets.map((n) => [n.playerId, n.netCents]));
    return Object.fromEntries(THREE.map((w) => [w, byId.get(player[w]) ?? 0]));
  } finally {
    await prisma.stage.update({ where: { id }, data: { closedAt: null } });
  }
}

describe("the figures, by hand", () => {
  it("CONTROL: one absolute row for each figure the two rounds use", () => {
    expect(THREE.map((w) => byHand(w, 85))).toEqual([7, 13, 21]);
    expect(THREE.map((w) => byHand(w, 100))).toEqual([9, 15, 25]);
    expect(THREE.map((w) => byHand(w, 75))).toEqual([6, 11, 19]);
    expect(FOUR.map((w) => byHand(w, 75))).toEqual([3, 9, 15, 20]);
    expect(FOUR.map((w) => byHand(w, 100))).toEqual([4, 12, 19, 27]);
    // The low-net winners follow from the cards: gross 74 / 79 / 88 less the figure.
    const gross = THREE.map((w) => CARDS[w].reduce((a, b) => a + b, 0));
    expect(gross).toEqual([74, 79, 88]);
    expect(gross.map((g, i) => g - [7, 13, 21][i])).toEqual([67, 66, 67]);
    expect(gross.map((g, i) => g - [9, 15, 25][i])).toEqual([65, 64, 63]);
  });

  it("CONTROL: the fixture is in the database (two rounds, four sides, fourteen cards, two pots)", async () => {
    expect(await prisma.stage.count({ where: { eventId } })).toBe(2);
    expect(await prisma.team.count({ where: { eventId } })).toBe(4);
    expect(await prisma.teamScorecard.count({ where: { eventId } })).toBe(14);
    expect(await prisma.sideGame.count({ where: { eventId } })).toBe(2);
  });
});

describe("best 1: the side of three plays 85%, the four beside it 75%", () => {
  it("the board: the three 7, 13, 21; the four 3, 9, 15, 20", async () => {
    expect(await onTheBoard("best1", "three")).toEqual([7, 13, 21]);
    expect(await onTheBoard("best1", "four")).toEqual([3, 9, 15, 20]);
  });

  it("the round's handicap list says 85 for the three and 75 for the four", async () => {
    const list = await roundHandicapsFor(eventId, stage.best1);
    const of = (w: string) => list.find((r) => r.playerId === player[w])!;
    expect(THREE.map((w) => [of(w).allowance, of(w).playing])).toEqual([
      [85, 7],
      [85, 13],
      [85, 21],
    ]);
    expect(of("f4").allowance).toBe(75);
  });

  it("the player's card: the three 7, 13, 21 and the four 3, 9, 15, 20, the board's own figures", async () => {
    expect(await onTheCard("best1", THREE)).toEqual([7, 13, 21]);
    expect(await onTheCard("best1", FOUR)).toEqual([3, 9, 15, 20]);
  });

  it("the board's net for the three is 59 (at 75% it would be 60)", async () => {
    const rows = await teamStandings(eventId, stage.best1, "Best Ball", PARS, SI, "net", 0, [], 1);
    expect(rows.find((r) => r.teamId === side["best1.three"])!.net).toBe(59);
  });

  it("the money: the low-net pot goes to t2 alone (nets 67, 66, 67): +2000 to t2, -1000 to t1 and t3", async () => {
    expect(await theMoney("best1")).toEqual({ t1: -1000, t2: 2000, t3: -1000 });
  });
});

describe("all 3: the side of three plays 100% (every ball counts)", () => {
  it("the board: the three 9, 15, 25; the four (best 3 of 4) 4, 12, 19, 27", async () => {
    expect(await onTheBoard("all3", "three")).toEqual([9, 15, 25]);
    expect(await onTheBoard("all3", "four")).toEqual([4, 12, 19, 27]);
  });

  it("the player's card: 9, 15, 25, the board's own figures", async () => {
    expect(await onTheCard("all3", THREE)).toEqual([9, 15, 25]);
  });

  it("the board's net for the three is the three nets summed: 192 (at 85% it would be 200)", async () => {
    const rows = await teamStandings(eventId, stage.all3, "Best Ball", PARS, SI, "net", 0, [], 3);
    expect(rows.find((r) => r.teamId === side["all3.three"])!.net).toBe(192);
  });

  it("the money: the low-net pot goes to t3 alone (nets 65, 64, 63): +2000 to t3", async () => {
    expect(await theMoney("all3")).toEqual({ t1: -1000, t2: -1000, t3: 2000 });
  });
});
