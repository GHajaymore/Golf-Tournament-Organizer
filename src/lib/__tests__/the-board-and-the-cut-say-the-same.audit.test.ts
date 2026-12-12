import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { correctionColumns } from "./correction-fixture";

/**
 * THE BOARD, THE RESULT LINE, THE PLACES, THE TIES AND THE CUT, ON REAL ROWS (Golf Pro rulings 1, 5, 6 and 7, 12 Dec 2026).
 *
 * The rules are held by their domain tests; this holds the wiring from the rows to what is read. Every card is par 4 on
 * all eighteen, every handicap 0, and every figure below is added up by hand from the holes named.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-board-and-the-cut-say-the-same.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-board-and-cut";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { generateNextRound, setRoundClosed, setStageCut } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");
const { resultLinesFor } = await import("@/lib/services/tournament-result");
const { prizeFieldFor } = await import("@/lib/services/prize-field");
const { nassauBoard } = await import("@/lib/services/points-standings");
const { strokeCutField, strokeCutOutcomeOf } = await import("@/lib/services/stroke-cut");
const { BOARD_RULES_FROM } = await import("@/lib/domain/rule-dates");

const DAY_BEFORE = new Date(BOARD_RULES_FROM.getTime() - 86_400_000);
type Hole = number | null;
/** Level fours with the holes named (1 to 18) changed. */
const card = (changed: Record<number, Hole> = {}): Hole[] => Array.from({ length: 18 }, (_, i) => (i + 1 in changed ? changed[i + 1] : 4));
const sum = (c: Hole[]) => c.reduce<number>((a, s) => a + (s ?? 0), 0);

let orgId = "";
async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
}, 60_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

type Round = { type?: string; format?: string; scoringBasis?: string; closed?: boolean; cut?: number };
async function tournament(rounds: Round[], who: string[], format: "stroke" | "match" = "stroke") {
  const name = `${TAG} ${randomBytes(3).toString("hex")}`;
  const { id: eventId } = await prisma.event.create({
    data: {
      name, organizationId: orgId, status: "live", launchedAt: new Date(), format, scoreApproval: "players", standingsOver: "competition",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(card()), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...correctionColumns(name, "rounds"),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  const stages: string[] = [];
  for (const [position, r] of rounds.entries()) {
    const { id } = await prisma.stage.create({
      data: {
        eventId, position, type: r.type ?? "Stroke Play Round", format: r.format ?? "Stroke Play", holes: 18, scoringBasis: r.scoringBasis ?? "gross",
        closedAt: r.closed ? new Date() : null,
        ...(r.cut ? { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: r.cut } : {}),
      },
      select: { id: true },
    });
    stages.push(id);
  }
  const groupId = (await prisma.group.create({ data: { eventId, name: "Flight A", position: 0 }, select: { id: true } })).id;
  const id: Record<string, string> = {};
  for (const [i, w] of who.entries()) {
    id[w] = (await prisma.player.create({ data: { eventId, name: w, email: `${TAG}.${w}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0, groupId }, select: { id: true } })).id;
  }
  const put = (stage: number, w: string, strokes: Hole[], more: { status?: string; marks?: (boolean | null)[] } = {}) =>
    prisma.scorecard.create({
      data: { eventId, stageId: stages[stage], playerId: id[w], strokes: JSON.stringify(strokes), status: more.status ?? "approved", ...(more.marks ? { pickUpMarks: JSON.stringify(more.marks) } : {}) },
    });
  const match = (stage: number, a: string, b: string, holes: (string | null)[], forfeitedBy = "") =>
    prisma.match.create({ data: { eventId, stageId: stages[stage], groupId, round: 1, playerAId: id[a], playerBId: id[b], holes: JSON.stringify(holes), forfeitedBy } });
  const complete = (completedAt: Date) => prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt } });
  const state = async () => (await loadEventState(eventId))!;
  const nameOf = (pid: string) => who.find((w) => id[w] === pid) ?? "?";
  return { eventId, groupId, stages, id, put, match, complete, state, nameOf };
}

describe("ruling 6: best gross in a Stableford event", () => {
  const marks = (last: boolean) => [...new Array(17).fill(null), last];
  /**
   * Ann: fives at 1 to 4, seventy-six, 32 points. Cat: a six HOLED at the 18th, 74, 34 points. Bea: threes at 1 to 3 and
   * picked up at the 18th, 37 points; the six recorded for the pick-up makes 71 of figures she did not play.
   */
  async function day(said = true) {
    const t = await tournament([{ format: "Stableford", scoringBasis: "net", closed: true }], ["Ann", "Bea", "Cat"]);
    const cards = { Ann: card({ 1: 5, 2: 5, 3: 5, 4: 5 }), Bea: card({ 1: 3, 2: 3, 3: 3, 18: 6 }), Cat: card({ 18: 6 }) };
    expect([sum(cards.Ann), sum(cards.Bea), sum(cards.Cat)]).toEqual([76, 71, 74]);
    await t.put(0, "Ann", cards.Ann);
    await t.put(0, "Bea", cards.Bea, said ? { marks: marks(true) } : {});
    await t.put(0, "Cat", cards.Cat, said ? { marks: marks(false) } : {});
    return t;
  }
  const gross = async (t: Awaited<ReturnType<typeof day>>) =>
    Object.fromEntries(prizeFieldFor(await t.state(), { step: "completed" }).byScore.gross!.map((p) => [p.name, p.place]));

  it("the card with a pick-up is left out of best gross and keeps its points and its place", async () => {
    const t = await day();
    expect(await gross(t)).toEqual({ Cat: 1, Ann: 2, Bea: null });
    const points = Object.fromEntries((await t.state()).strokeStandings.map((s) => [s.player.name, [s.rank, s.points]]));
    expect(points).toEqual({ Bea: [1, 37], Cat: [2, 34], Ann: [3, 32] });
    await t.complete(BOARD_RULES_FROM);
    expect(await gross(t), "and completed since the line").toEqual({ Cat: 1, Ann: 2, Bea: null });
  });

  it("nothing said of any hole (cards from before the mark): a 6 at the 18th is a score, and nobody loses a gross", async () => {
    // The same cards. Off 0 a 6 on a par 4 is net double bogey, a pick-up's figure, and both Bea and Cat have one there.
    const t = await day(false);
    expect(await gross(t)).toEqual({ Bea: 1, Cat: 2, Ann: 3 });
    const rows = Object.fromEntries((await t.state()).strokeStandings.map((s) => [s.player.name, [s.gross, s.noStrokeTotal === true, s.points]]));
    expect(rows).toEqual({ Bea: [71, false, 37], Cat: [74, false, 34], Ann: [76, false, 32] });
  });

  it("ruling 1: completed the day before the line, it was won on the figures as typed, and is still", async () => {
    const t = await day();
    await t.complete(DAY_BEFORE);
    expect(await gross(t)).toEqual({ Bea: 1, Cat: 2, Ann: 3 });
  });
});

describe("ruling 5: the last round was rained off", () => {
  /** Both 72. Ann's birdie is at the 10th, so her last nine is 35; Bea's bogey is there, 37. */
  async function weekend(secondClosed: boolean) {
    const t = await tournament([{ closed: true }, { closed: secondClosed }], ["Ann", "Bea", "Cat"]);
    await t.put(0, "Ann", card({ 1: 5, 10: 3 }));
    await t.put(0, "Bea", card({ 1: 3, 10: 5 }));
    await t.put(0, "Cat", card({ 1: 5 }));
    return t;
  }
  const places = async (t: Awaited<ReturnType<typeof weekend>>) => Object.fromEntries((await t.state()).strokeStandings.map((s) => [s.player.name, s.rank]));

  it("counted back on the round that was played, and the round line names the same player", async () => {
    const t = await weekend(true);
    await t.complete(BOARD_RULES_FROM);
    expect(await places(t)).toEqual({ Ann: 1, Bea: 2, Cat: 3 });
    const [line] = await resultLinesFor(await t.state());
    expect([line.result.includes("Ann"), line.result.includes("Bea")]).toEqual([true, false]);
  });

  it("CONTROL: while the second round is still to play the two are level", async () => {
    expect(await places(await weekend(false))).toEqual({ Ann: 1, Bea: 1, Cat: 3 });
  });

  it("ruling 1: completed the day before the line, the place stays shared as it was published", async () => {
    const t = await weekend(false);
    await t.complete(DAY_BEFORE);
    expect(await places(t)).toEqual({ Ann: 1, Bea: 1, Cat: 3 });
  });
});

describe("a round's result line reads a concession (Rule 3.2b(1))", () => {
  const RR = { type: "Round Robin", format: "Match Play" };
  const line = async (t: Awaited<ReturnType<typeof tournament>>) => (await resultLinesFor(await t.state()))[0];

  it("conceded on the 14th by the player who was two up: the other won, and it is settled", async () => {
    const t = await tournament([RR], ["Ann", "Bea"], "match");
    await t.match(0, "Ann", "Bea", ["A", "A", ...new Array(11).fill("H"), ...new Array(5).fill(null)], t.id.Ann);
    expect(await line(t)).toMatchObject({ result: "Bea beat Ann, who conceded", settled: true });
  });

  it("every hole in and the winner of them conceded after: never the player who gave it up", async () => {
    const t = await tournament([RR], ["Ann", "Bea"], "match");
    await t.match(0, "Ann", "Bea", ["A", ...new Array(17).fill("H")], t.id.Ann);
    expect((await line(t)).result).toBe("Bea beat Ann, who conceded");
  });

  it("in a round of matches, the conceded match is a win for the other player", async () => {
    const t = await tournament([RR], ["Ann", "Bea", "Cat"], "match");
    await t.match(0, "Ann", "Bea", new Array(18).fill(null), t.id.Ann);
    await t.match(0, "Bea", "Cat", ["A", ...new Array(17).fill("H")]);
    expect((await line(t)).result, "Bea won both; Ann none").toBe("Bea · 2 wins");
  });
});

describe("ruling 7: the cut", () => {
  const RR = { type: "Round Robin", format: "Match Play" };
  const FOUR = ["p1", "p2", "p3", "p4"];
  const wins = (by: "A" | "B") => [by, ...new Array(17).fill("H")];
  /** Every lower number beats every higher one: p1 and p2 are the table's top two. */
  async function table(t: Awaited<ReturnType<typeof tournament>>, last: (string | null)[] = wins("A")) {
    for (const [a, b] of [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]) await t.match(0, FOUR[a], FOUR[b], a === 2 ? last : wins("A"));
  }
  const field = async (t: Awaited<ReturnType<typeof tournament>>, stage: number) => {
    const ids = await strokeCutField(t.eventId, t.stages[stage]);
    return ids && [...ids].map(t.nameOf).sort();
  };

  it("the medal's cards are not given out with a match still to play; closing the round lets them go", async () => {
    const t = await tournament([RR, { cut: 2 }], FOUR, "match");
    await table(t, ["A", ...new Array(17).fill(null)]);
    expect(await generateNextRound(t.stages[1])).toEqual({
      ok: false,
      error: "Round 1 has 1 match still to play, and the cut is made on a finished round. Enter its result, or mark Round 1 finished on Score entry, then give out Round 2's cards.",
    });
    expect([await prisma.scorecard.count({ where: { eventId: t.eventId } }), await field(t, 1)]).toEqual([0, null]);
    await prisma.stage.update({ where: { id: t.stages[0] }, data: { closedAt: new Date() } });
    expect(await generateNextRound(t.stages[1])).toEqual({ ok: true });
    expect(await field(t, 1)).toEqual(["p1", "p2"]);
  });

  it("round robin, medal, then a cut: it is made on the medal's cards, not on the matches won two rounds before", async () => {
    const t = await tournament([RR, {}, { cut: 2 }], FOUR, "match");
    await table(t);
    // The medal goes the other way: p4 69, p3 70, p2 72, p1 74.
    await t.put(1, "p1", card({ 1: 5, 2: 5 }));
    await t.put(1, "p2", card());
    await t.put(1, "p3", card({ 1: 3, 2: 3 }));
    await t.put(1, "p4", card({ 1: 3, 2: 3, 3: 3 }));
    const early = await generateNextRound(t.stages[2]);
    expect(early).toEqual({
      ok: false,
      error: "The cut into Round 3 is made on Round 2's cards. Mark Round 2 finished on Score entry, and the players who made it get their Round 3 cards.",
    });
    expect(await field(t, 2)).toBeNull();
    expect(await setRoundClosed(t.stages[1], true)).toEqual({ ok: true });
    expect(await field(t, 2)).toEqual(["p3", "p4"]);
    // Pressed again on the finished medal: the same cut, not the table's.
    expect(await generateNextRound(t.stages[2])).toEqual({ ok: true });
    expect(await field(t, 2)).toEqual(["p3", "p4"]);
  });

  it("players into sides is refused where it is set up, and nothing is saved", async () => {
    const t = await tournament([RR, { format: "Four-Ball" }], FOUR, "match");
    expect(await setStageCut(t.stages[1], true, "count", 2, 50)).toEqual({
      ok: false,
      error:
        "Round 2 is played by sides and Round 1 by single players. A cut sends on the players or sides of the round before, so it cannot be made here. Change the format of one of them, or leave Round 2 without a cut.",
    });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.stages[1] } })).cutEnabled).toBe(false);
    // CONTROL: the same press into a round of single players is saved.
    await prisma.stage.update({ where: { id: t.stages[1] }, data: { format: "Stroke Play" } });
    expect(await setStageCut(t.stages[1], true, "count", 2, 50)).toMatchObject({ ok: true });
  });

  it("the preview ranks whole cards only: who is twelve threes in is not through, as the press will have it", async () => {
    const t = await tournament([{}, { cut: 2 }], ["Ann", "Bea", "Cat"]);
    await t.put(0, "Ann", card());
    await t.put(0, "Bea", card({ 1: 5, 2: 5 }));
    await t.put(0, "Cat", Array.from({ length: 18 }, (_, i) => (i < 12 ? 3 : null)));
    const made = (await strokeCutOutcomeOf(t.eventId, t.stages[0]))!;
    expect([...made.outcome.through].map(t.nameOf).sort()).toEqual(["Ann", "Bea"]);
  });
});

describe("the report's Nassau between sides", () => {
  it("names the sides, which hold no player's name on the match", async () => {
    const t = await tournament([{ type: "Round Robin", format: "Nassau" }], ["Ann", "Bea", "Cat", "Dot"], "match");
    const side = async (name: string, members: string[]) =>
      (
        await prisma.team.create({
          data: { eventId: t.eventId, stageId: t.stages[0], name, members: { create: members.map((w, position) => ({ playerId: t.id[w], position })) } },
          select: { id: true },
        })
      ).id;
    const [teamAId, teamBId] = [await side("Ann & Bea", ["Ann", "Bea"]), await side("Cat & Dot", ["Cat", "Dot"])];
    await prisma.match.create({
      data: { eventId: t.eventId, stageId: t.stages[0], groupId: t.groupId, round: 1, playerAId: "", playerBId: "", teamAId, teamBId, holes: JSON.stringify(new Array(18).fill("A")) },
    });
    expect((await nassauBoard(t.eventId, t.stages[0])).map((r) => [r.aName, r.bName])).toEqual([["Ann & Bea", "Cat & Dot"]]);
    expect((await resultLinesFor(await t.state()))[0].result, "and so does the round's line").toBe("Ann & Bea beat Cat & Dot 10&8");
  });
});
