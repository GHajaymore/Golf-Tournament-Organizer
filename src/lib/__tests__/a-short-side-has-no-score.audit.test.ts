import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

// The board is `unstable_cache`d in production. Identity here, so each read is the rows as they stand.
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { loadEventState } from "@/lib/services/tournament";
import { roundOutcomesFor } from "@/lib/services/tournament-result";
import { teamStandings } from "@/lib/services/teams";
import { liveBoard } from "@/lib/services/live-board";
import { eventReport, reportStandings } from "@/lib/services/event-report";
import { rowsForBoardKind } from "@/lib/domain/results-card";
import { BOARD_RULES_FROM } from "@/lib/domain/rule-dates";

/**
 * A SIDE WITH A HOLE IT HAS NO SCORE ON, AT EVERY READER (12 Dec 2026, N-TEAMSHORT and N-SHORTCARD).
 *
 * Found: a closed gross scramble put a side with seventeen holes 1st on the board while the round line named the side
 * that holed out everywhere, and a Stableford side with a blank was 1st on the board and left off the line.
 *
 * ONE PAIR OF SIDES, at every format. Eighteen par 4s, stroke index 1 to 18, everybody scratch, so net is gross and a
 * four is two points. In a two-ball format both partners hold the same card; the best two of two count both balls.
 *
 *   P   threes at holes 1 to 4, fours at 5 to 17, NOTHING at the 18th.
 *         strokes 12 + 52 = 64 over seventeen holes (par 68): four under.    best two: 128
 *         points  4 x 3 + 13 x 2 = 38, and the 18th is 0.                    best two: 76
 *   Q   eighteen fours: 72, level par, 36 points.                            best two: 144 and 72
 *
 * THE RULES, strokes: in a scramble and foursomes the side's one ball must be holed out at every hole (Rules 3.3c,
 * 22.2); in four-ball one partner must hole out (Rule 23.2b); where the committee counts two balls, two must. P did
 * not at the 18th, so once the round is CLOSED P has no score, no place and no total, and Q won with 72 (144). While
 * the round is OPEN the hole may still be entered: P leads provisionally and nobody has won.
 * STABLEFORD: a hole without a score is no points and the card stands (Rule 21.1b): closed, P won with 38 (76).
 *
 * TWO ROUNDS, both closed, four-ball: T never went out in Round 1 and has the best card of Round 2.
 *   strokes     Q 72 + 74 = 146, the only total.   P 64 over seventeen + 72, added up 136, is no total.
 *               T no card + 68 is no total either: the winner completes ALL the rounds (Rule 3.3a).
 *   Stableford  P 38 + 36 = 74 beats Q 36 + 34 = 70.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-short-side-has-no-score.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-no-score-side";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

type Hole = number | null;
const fours = (changed: Record<number, Hole> = {}): Hole[] =>
  Array.from({ length: 18 }, (_, i) => (i + 1 in changed ? changed[i + 1] : 4));
const P = fours({ 1: 3, 2: 3, 3: 3, 4: 3, 18: null });
const Q = fours();
const add = (xs: Hole[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

type Basis = "gross" | "net" | "stableford";
type Round = { format: string; countBest: number; basis: Basis; closed: boolean; cards: Record<string, Hole[] | null> };

let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let made = 0;
/** One event: the same sides in every round, two players a side. `null` is a side with no card in that round. */
async function build(rounds: Round[], status: "live" | "completed" = "live", completedAt: Date | null = status === "completed" ? BOARD_RULES_FROM : null) {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${made}`, status, completedAt, shape: "single", format: "stroke", dates: "", course: "Home",
      city: "", address: "", regDeadline: "", shareToken: `${TAG}-${made}-${process.pid}-${Date.now()}`,
      leaderboardVisibility: "public", customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(SI),
    },
  });
  const playersOf: Record<string, string[]> = {};
  for (const [s, name] of Object.keys(rounds[0].cards).entries()) {
    playersOf[name] = [];
    for (const i of [0, 1]) {
      const p = await prisma.player.create({
        data: {
          eventId: event.id, name: `${TAG} ${name}${i} ${made}`, email: `${TAG}.${made}.${name}${i}@example.invalid`.toLowerCase(),
          seed: s * 2 + i + 1, status: "confirmed", handicap: 0,
        },
      });
      playersOf[name].push(p.id);
    }
  }
  const stageIds: string[] = [];
  for (const [r, round] of rounds.entries()) {
    const stage = await prisma.stage.create({
      data: {
        eventId: event.id, position: r, description: `Round ${r + 1}`, type: "Stroke Play Round", format: round.format,
        scoringBasis: round.basis, handicapAllowance: 100, countBest: round.countBest, holes: 18,
        closedAt: round.closed ? new Date() : null,
      },
    });
    stageIds.push(stage.id);
    const shared = round.format === "Scramble" || round.format === "Foursomes";
    for (const [s, [name, strokes]] of Object.entries(round.cards).entries()) {
      const team = await prisma.team.create({ data: { eventId: event.id, stageId: stage.id, name: `${TAG} ${name}`, seed: s + 1 } });
      for (const [i, playerId] of playersOf[name].entries()) {
        await prisma.teamMember.create({ data: { teamId: team.id, playerId, position: i } });
      }
      if (!strokes) continue;
      for (const playerId of shared ? [""] : playersOf[name]) {
        await prisma.teamScorecard.create({
          data: { eventId: event.id, stageId: stage.id, teamId: team.id, playerId, strokes: JSON.stringify(strokes) },
        });
      }
    }
  }
  return { eventId: event.id, stageIds };
}

/** "P", off the stored name or the report's "name (its players)". */
const bare = (n: string) => n.replace(`${TAG} `, "").replace(/ \(.*$/, "");

/** Every reader of one round, in one object. */
async function readers(eventId: string, stageId: string, round: Round) {
  const rows = await teamStandings(eventId, stageId, round.format, PARS, SI, round.basis, 100, null, round.countBest);
  const state = (await loadEventState(eventId))!;
  const line = (await roundOutcomesFor(state))[0].outcome;
  const board = (await liveBoard(eventId))!;
  const report = (await eventReport(eventId))!;
  return {
    board: rows.map((r) => [bare(r.name), r.place, r.ranked !== false]),
    noScore: rows.filter((r) => r.noScore).map((r) => bare(r.name)),
    line: line.kind === "team" ? line.winners.map((w) => [bare(w.name), w.score]) : line.kind === "pending" ? line.note : line.kind,
    shareCard: rowsForBoardKind(board as never, false).rows!.filter((r) => r.ranked).map((r) => [bare(r.name), r.rank]),
    reportFirst: report.first?.names.map(bare) ?? null,
    reportRows: Object.fromEntries(report.rows.map((r) => [bare(r.name), [r.place, ...r.cells, r.note]])),
    progress: [state.boardProgress.certified, state.boardProgress.total],
  };
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
}, 60_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("a side with nothing at the 18th, at every reader", () => {
  it("the paper: P 64 over seventeen holes, Q 72", () => {
    expect(add(P)).toBe(64);
    expect(P.filter((h) => h !== null)).toHaveLength(17);
    expect(add(Q)).toBe(72);
  });

  for (const [format, countBest, balls] of [["Scramble", 0, 1], ["Foursomes", 0, 1], ["Four-Ball", 0, 1], ["Best Ball", 2, 2]] as const) {
    for (const basis of ["gross", "net"] as const) {
      it(`${format}${countBest ? " best two" : ""}, ${basis}, CLOSED: Q won with ${72 * balls}, and P has no score, place or total`, async () => {
        const round: Round = { format, countBest, basis, closed: true, cards: { P, Q } };
        const { eventId, stageIds } = await build([round]);
        const q = String(72 * balls);
        expect(await readers(eventId, stageIds[0], round)).toEqual({
          board: [["Q", 1, true], ["P", null, false]],
          noScore: ["P"],
          line: [["Q", `${q} ${basis}`]],
          shareCard: [["Q", 1]],
          reportFirst: ["Q"],
          reportRows: { Q: ["1", q, q, ""], P: ["", "", "", "Not placed"] },
          progress: [1, 2],
        });
      });
    }

    it(`${format}${countBest ? " best two" : ""}, gross, OPEN: P leads for now and nobody has won`, async () => {
      const round: Round = { format, countBest, basis: "gross", closed: false, cards: { P, Q } };
      const { eventId, stageIds } = await build([round]);
      const r = await readers(eventId, stageIds[0], round);
      expect(r.board).toEqual([["P", 1, true], ["Q", 2, true]]);
      expect(r.noScore).toEqual([]);
      expect(r.line).toBe("1 side still on the course");
      expect(r.progress).toEqual([1, 2]);
    });

    it(`${format}${countBest ? " best two" : ""}, Stableford, CLOSED: the blank is no points and P won with ${38 * balls}`, async () => {
      const round: Round = { format, countBest, basis: "stableford", closed: true, cards: { P, Q } };
      const { eventId, stageIds } = await build([round]);
      const r = await readers(eventId, stageIds[0], round);
      expect(r.board).toEqual([["P", 1, true], ["Q", 2, true]]);
      expect(r.noScore).toEqual([]);
      expect(r.line).toEqual([["P", `${38 * balls} pts`]]);
      expect(r.shareCard).toEqual([["P", 1], ["Q", 2]]);
      expect(r.reportFirst).toEqual(["P"]);
      expect([r.reportRows.P[0], r.reportRows.P[1], r.reportRows.Q[1]]).toEqual(["1", String(38 * balls), String(36 * balls)]);
    });
  }

  it("a completed tournament whose round nobody closed: the cards are returned, so Q won and P has no score", async () => {
    const round: Round = { format: "Scramble", countBest: 0, basis: "gross", closed: false, cards: { P, Q } };
    const { eventId, stageIds } = await build([round], "completed");
    const r = await readers(eventId, stageIds[0], round);
    expect(r.board).toEqual([["Q", 1, true], ["P", null, false]]);
    expect(r.line).toEqual([["Q", "72 gross"]]);
  });

  it("RULING 1, completed the day before the line: P keeps the 1st place it was published on", async () => {
    const round: Round = { format: "Scramble", countBest: 0, basis: "gross", closed: true, cards: { P, Q } };
    const { eventId, stageIds } = await build([round], "completed", new Date(BOARD_RULES_FROM.getTime() - 86_400_000));
    const r = await readers(eventId, stageIds[0], round);
    expect(r.board).toEqual([["P", 1, true], ["Q", 2, true]]);
    expect(r.noScore).toEqual([]);
  });

  it("RULING 3, best two, OPEN, one ball in at the 18th: the hole is named and adds nothing until both are in", async () => {
    // Fours, and one partner of P alone has holed the 18th. P: 2 x 64 = 128 over the seventeen; the old sum was 132 over eighteen.
    const round: Round = { format: "Best Ball", countBest: 2, basis: "gross", closed: false, cards: { P, Q } };
    const { eventId, stageIds } = await build([round]);
    const one = await prisma.teamScorecard.findFirstOrThrow({ where: { stageId: stageIds[0], team: { name: `${TAG} P` } }, orderBy: { playerId: "asc" } });
    await prisma.teamScorecard.update({ where: { id: one.id }, data: { strokes: JSON.stringify(fours({ 1: 3, 2: 3, 3: 3, 4: 3 })) } });
    const rows = await teamStandings(eventId, stageIds[0], "Best Ball", PARS, SI, "gross", 100, null, 2);
    const p = rows.find((r) => bare(r.name) === "P")!;
    expect([p.gross, p.toPar, p.played, p.notCounted, p.cardIn]).toEqual([128, -8, 18, [18], false]);
    expect(rows.find((r) => bare(r.name) === "Q")!.notCounted).toEqual([]);
  });

  it("CONTROL: with the 18th holed in four, P is 68 and won, closed", async () => {
    const round: Round = { format: "Scramble", countBest: 0, basis: "gross", closed: true, cards: { P: fours({ 1: 3, 2: 3, 3: 3, 4: 3 }), Q } };
    const { eventId, stageIds } = await build([round]);
    const r = await readers(eventId, stageIds[0], round);
    expect(r.board).toEqual([["P", 1, true], ["Q", 2, true]]);
    expect(r.line).toEqual([["P", "68 gross"]]);
    expect(r.progress).toEqual([2, 2]);
  });

  it("everybody picked up somewhere: no winner is named, and nobody is placed", async () => {
    const round: Round = { format: "Scramble", countBest: 0, basis: "gross", closed: true, cards: { P, Q: fours({ 7: null }) } };
    const { eventId, stageIds } = await build([round]);
    const r = await readers(eventId, stageIds[0], round);
    expect(r.board.map((b) => b[1])).toEqual([null, null]);
    expect(r.line === "pending" || r.line === undefined, `the line says ${JSON.stringify(r.line)}`).toBe(true);
    expect(r.reportFirst).toBeNull();
  });
});

describe("a pairs tournament of two closed rounds, one pair short and one absent in Round 1", () => {
  const R2P = fours();
  const R2Q = fours({ 1: 5, 2: 5 });
  const R2T = fours({ 1: 3, 2: 3, 3: 3, 4: 3 });
  const two = (basis: Basis): Round[] => [
    { format: "Four-Ball", countBest: 0, basis, closed: true, cards: { P, Q, T: null } },
    { format: "Four-Ball", countBest: 0, basis, closed: true, cards: { P: R2P, Q: R2Q, T: R2T } },
  ];

  it("strokes: Q's 146 is the only total; the 136 and the single 68 are not totals, on the board or the report", async () => {
    const { eventId } = await build(two("gross"));
    const board = (await liveBoard(eventId))!;
    const said = reportStandings(board);
    expect(said.totals!.rows.map((r) => [bare(r.name), r.rounds, r.ranked])).toEqual([
      ["Q", [72, 74], true],
      ["P", [null, 72], false],
      ["T", [null, 68], false],
    ]);
    expect(said.sides.map((s) => [bare(s.name), s.place])).toEqual([["Q", 1], ["P", null], ["T", null]]);
    const report = (await eventReport(eventId))!;
    expect(report.first?.names.map(bare)).toEqual(["Q"]);
    expect(Object.fromEntries(report.rows.map((r) => [bare(r.name), r.cells]))).toEqual({ Q: ["146", "146"], P: ["", ""], T: ["", ""] });
  });

  it("Stableford: the blank costs two points, not the round: P 74, Q 70", async () => {
    const { eventId } = await build(two("stableford"));
    const said = reportStandings((await liveBoard(eventId))!);
    const placed = said.sides.filter((s) => bare(s.name) !== "T");
    expect(placed.map((s) => [bare(s.name), s.place, s.points])).toEqual([["P", 1, 74], ["Q", 2, 70]]);
  });
});
