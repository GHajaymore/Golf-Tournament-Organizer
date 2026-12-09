import { describe, it, expect } from "vitest";
import {
  aggregateStroke,
  chargedHoles,
  emptyAgg,
  holeReturned,
  isRanked,
  netOf,
  noReturnRound,
  returnedRound,
  type RoundCard,
  type StrokeAgg,
  type StrokeCard,
} from "../stroke-agg";

/**
 * Mutants of `domain/stroke-agg.ts` that the rest of the suite left standing (J49-c).
 *
 * The collaborators are stubs that RECORD what they were asked, so each argument the
 * function hands on is held to what the Rules say it must be: a hole's par, its stroke
 * index (Appendix E), the playing handicap of THIS player in THIS round, the length of
 * the card the allocation is worked over, and the round the points belong to. Every
 * total is added up by hand beside its case.
 */

type Call = unknown[];

function harness(
  cards: Record<string, RoundCard>,
  opts: {
    handicap?: (p: string, s: string) => number;
    received?: (h: number, si: number, alloc: number) => number;
    points?: (stroke: number, par: number, hs: number, stageId: string) => number;
  } = {},
) {
  const received: Call[] = [];
  const points: Call[] = [];
  const handicaps: Call[] = [];
  const allocs: Call[] = [];
  const courseCalls: string[] = [];
  const o = {
    courseFor: (stageId: string) => {
      courseCalls.push(stageId);
      return cards[stageId]!;
    },
    handicapFor: (p: string, s: string) => {
      handicaps.push([p, s]);
      return opts.handicap ? opts.handicap(p, s) : 0;
    },
    holeStrokesReceived: (h: number, si: number, alloc: number) => {
      received.push([h, si, alloc]);
      return opts.received ? opts.received(h, si, alloc) : 0;
    },
    stablefordPointsForHole: (s: number, par: number, hs: number, stageId: string) => {
      points.push([s, par, hs, stageId]);
      return opts.points ? opts.points(s, par, hs, stageId) : 0;
    },
    allocationHoles: (n: number) => {
      allocs.push([n]);
      return n === 9 ? 9 : 18;
    },
  };
  return { o, received, points, handicaps, allocs, courseCalls };
}

const card = (playerId: string, stageId: string, strokes: (number | null)[], finished?: boolean): StrokeCard => ({
  playerId,
  stageId,
  strokes,
  ...(finished === undefined ? {} : { finished }),
});

/** Four holes: pars 4, 3, 5, 4 and stroke indexes 7, 11, 1, 15. */
const FOUR: RoundCard = { pars: [4, 3, 5, 4], holeDifficulty: [7, 11, 1, 15] };

describe("a hole holds a score only if it is a positive number", () => {
  it.each([
    [1, true],
    [4, true],
    [12, true],
    [0.5, true],
    [0, false],
    [-1, false],
    [null, false],
    [undefined, false],
    ["4", false],
    [Number.NaN, false],
    [true, false],
  ])("%j is a score: %s", (given, expected) => {
    expect(holeReturned(given)).toBe(expected);
  });
});

describe("one card is added up hole by hole", () => {
  it("totals gross, holes played, par thru, strokes received, points and each hole's net and points", () => {
    // Holes 1, 2 and 4 played (the third was never returned): 5, 3, 6 = 14 gross over par 4 + 3 + 4 = 11.
    // The stub gives one stroke on stroke index <= 7 and none elsewhere: holes 1 (SI 7) and 4 (SI 15 -> none).
    const h = harness(
      { r1: FOUR },
      {
        handicap: () => 7,
        received: (hcp, si) => (si <= hcp ? 1 : 0),
        points: (s, par, hs) => Math.max(0, par + hs + 2 - s),
      },
    );
    const a = aggregateStroke([card("p1", "r1", [5, 3, null, 6])], h.o).get("p1")!;
    // Hole 1: SI 7 <= 7 -> 1 stroke, points 4+1+2-5 = 2, net 4.
    // Hole 2: SI 11 -> 0 strokes, points 3+0+2-3 = 2, net 3.
    // Hole 4: SI 15 -> 0 strokes, points max(0, 4+0+2-6) = 0, net 6.
    expect(a.gross).toBe(14);
    expect(a.thru).toBe(3);
    expect(a.parThru).toBe(11);
    expect(a.strokesReceived).toBe(1);
    expect(a.points).toBe(4);
    expect(a.holesOwed).toBe(4);
    expect(a.stoppedShort).toBe(false);
    expect(a.holesPlayedByStage.get("r1")).toBe(3);
    expect(a.holesByStage.get("r1")).toEqual({
      gross: [5, 3, null, 6],
      net: [4, 3, null, 6],
      points: [2, 2, null, 0],
    });
  });

  it("hands each collaborator the right arguments: this player, this round, this hole's index, the card's length", () => {
    const h = harness({ r1: FOUR }, { handicap: () => 9 });
    aggregateStroke([card("p1", "r1", [4, 3, 5, 4])], h.o);
    expect(h.courseCalls).toEqual(["r1"]);
    expect(h.allocs).toEqual([[4]]);
    expect(h.handicaps).toEqual([["p1", "r1"]]);
    expect(h.received).toEqual([
      [9, 7, 18],
      [9, 11, 18],
      [9, 1, 18],
      [9, 15, 18],
    ]);
    expect(h.points).toEqual([
      [4, 4, 0, "r1"],
      [3, 3, 0, "r1"],
      [5, 5, 0, "r1"],
      [4, 4, 0, "r1"],
    ]);
  });

  it("works the allocation over the round's own length: a nine is nine", () => {
    const nine: RoundCard = { pars: new Array(9).fill(4), holeDifficulty: [1, 3, 5, 7, 9, 11, 13, 15, 17] };
    const h = harness({ r9: nine });
    aggregateStroke([card("p1", "r9", new Array(9).fill(4))], h.o);
    expect(h.allocs).toEqual([[9]]);
    expect(h.received[0]![2]).toBe(9);
  });

  it("reads a hole the course has no stroke index for as the easiest (18), and no par as nought", () => {
    const short: RoundCard = { pars: [4], holeDifficulty: [3] };
    const h = harness({ r1: short });
    const a = aggregateStroke([card("p1", "r1", [4, 5])], h.o).get("p1")!;
    expect(h.received[1]).toEqual([0, 18, 18]);
    expect(h.points[1]).toEqual([5, 0, 0, "r1"]);
    expect(a.parThru).toBe(4);
    expect(a.gross).toBe(9);
    // The round owes what ITS card holds, not what the stored array held.
    expect(a.holesOwed).toBe(1);
  });

  it("counts only holes with a score: a zero, a negative and a null are not played", () => {
    const h = harness({ r1: FOUR });
    const a = aggregateStroke([card("p1", "r1", [4, 0, -2, null])], h.o).get("p1")!;
    expect(a.thru).toBe(1);
    expect(a.gross).toBe(4);
    expect(a.parThru).toBe(4);
    expect(a.holesPlayedByStage.get("r1")).toBe(1);
    expect(a.holesByStage.get("r1")!.gross).toEqual([4, null, null, null]);
    expect(h.received).toHaveLength(1);
  });

  it("a card with no holes returned still owes its round and still names the round", () => {
    const a = aggregateStroke([card("p1", "r1", [null, null, null, null])], harness({ r1: FOUR }).o).get("p1")!;
    expect(a.thru).toBe(0);
    expect(a.holesOwed).toBe(4);
    expect(a.holesPlayedByStage.has("r1")).toBe(true);
    expect(a.holesPlayedByStage.get("r1")).toBe(0);
    expect(a.holesByStage.get("r1")).toEqual({
      gross: [null, null, null, null],
      net: [null, null, null, null],
      points: [null, null, null, null],
    });
  });

  it("sizes the per-hole card to what the card holds", () => {
    const a = aggregateStroke([card("p1", "r1", [4, 3])], harness({ r1: FOUR }).o).get("p1")!;
    expect(a.holesByStage.get("r1")!.gross).toEqual([4, 3]);
    expect(a.holesByStage.get("r1")!.net).toHaveLength(2);
    expect(a.holesByStage.get("r1")!.points).toHaveLength(2);
  });

  it("no cards is no one", () => {
    expect(aggregateStroke([], harness({}).o).size).toBe(0);
  });
});

describe("cards across rounds and players", () => {
  it("adds every round of one player into one total, each against its own card", () => {
    const AWAY: RoundCard = { pars: [3, 3], holeDifficulty: [2, 1] };
    const h = harness({ r1: FOUR, r2: AWAY }, { received: (_h, si) => (si === 1 ? 1 : 0) });
    const out = aggregateStroke([card("p1", "r1", [4, 3, 5, 4]), card("p1", "r2", [3, 4])], h.o);
    const a = out.get("p1")!;
    expect(a.gross).toBe(16 + 7);
    expect(a.thru).toBe(6);
    expect(a.parThru).toBe(16 + 6);
    expect(a.holesOwed).toBe(4 + 2);
    // SI 1 on r1 hole 3 and SI 1 on r2 hole 2: one stroke each.
    expect(a.strokesReceived).toBe(2);
    expect(a.holesPlayedByStage.get("r1")).toBe(4);
    expect(a.holesPlayedByStage.get("r2")).toBe(2);
    expect(a.holesByStage.get("r2")!.net).toEqual([3, 3]);
  });

  it("keeps players apart", () => {
    const out = aggregateStroke(
      [card("p1", "r1", [4, 3, 5, 4]), card("p2", "r1", [5, 5, 5, 5])],
      harness({ r1: FOUR }).o,
    );
    expect(out.get("p1")!.gross).toBe(16);
    expect(out.get("p2")!.gross).toBe(20);
    expect(out.get("p1")!.holesByStage.get("r1")!.gross).toEqual([4, 3, 5, 4]);
    expect(out.get("p2")!.holesByStage.get("r1")!.gross).toEqual([5, 5, 5, 5]);
  });

  it("asks the handicap of each card's own player and round", () => {
    const h = harness(
      { r1: FOUR, r2: FOUR },
      { handicap: (p, s) => (p === "p1" ? 1 : 2) * (s === "r1" ? 10 : 100) },
    );
    aggregateStroke([card("p1", "r1", [4]), card("p2", "r2", [4])], h.o);
    expect(h.handicaps).toEqual([
      ["p1", "r1"],
      ["p2", "r2"],
    ]);
    expect(h.received[0]![0]).toBe(10);
    expect(h.received[1]![0]).toBe(200);
  });

  it("a second card for one player and one round empties that round's countback card, and every later one", () => {
    const out = aggregateStroke(
      [
        card("p1", "r1", [4, 3, 5, 4]),
        card("p1", "r1", [5, 4, 6, 5]),
        card("p1", "r1", [3, 3, 3, 3]),
        card("p1", "r2", [4, 3, 5, 4]),
        card("p2", "r1", [4, 4, 4, 4]),
      ],
      harness({ r1: FOUR, r2: FOUR }).o,
    );
    const a = out.get("p1")!;
    expect(a.holesByStage.get("r1")).toEqual({ gross: [], net: [], points: [] });
    // A different round of the same player is a first card.
    expect(a.holesByStage.get("r2")!.gross).toEqual([4, 3, 5, 4]);
    // The totals still add up all three cards, and the round's holes played too.
    expect(a.gross).toBe(16 + 20 + 12 + 16);
    expect(a.holesPlayedByStage.get("r1")).toBe(12);
    expect(a.holesOwed).toBe(16);
    // Another player's first card for that round is untouched.
    expect(out.get("p2")!.holesByStage.get("r1")!.gross).toEqual([4, 4, 4, 4]);
  });

  it("tells (player, round) pairs apart even where the ids run together", () => {
    // "p1" + "s" and "p" + "1s" read the same with nothing between them: one card each, not two for one.
    const out = aggregateStroke(
      [card("p1", "s", [4, 3, 5, 4]), card("p1", "1s", [4, 3, 5, 4]), card("p", "1s", [4, 3, 5, 4])],
      harness({ s: FOUR, "1s": FOUR }).o,
    );
    expect(out.get("p1")!.holesByStage.get("s")!.gross).toEqual([4, 3, 5, 4]);
    expect(out.get("p1")!.holesByStage.get("1s")!.gross).toEqual([4, 3, 5, 4]);
    expect(out.get("p")!.holesByStage.get("1s")!.gross).toEqual([4, 3, 5, 4]);
  });
});

describe("a card stopped short (Rule 3.2b: a conceded hole has no score)", () => {
  it("is stopped short only when FINISHED with holes that were never played", () => {
    const run = (strokes: (number | null)[], finished?: boolean) =>
      aggregateStroke([card("p1", "r1", strokes, finished)], harness({ r1: FOUR }).o).get("p1")!.stoppedShort;
    expect(run([4, 3, 5, null], true)).toBe(true);
    expect(run([4, 3, null, null], true)).toBe(true);
    expect(run([4, 3, 5, 4], true)).toBe(false);
    expect(run([4, 3, 5, null], false)).toBe(false);
    expect(run([4, 3, 5, null], undefined)).toBe(false);
    expect(run([4, 3, 5, 4], undefined)).toBe(false);
  });

  it("is judged against the holes the round owes, not the length of the stored array", () => {
    // Two holes on a four-hole card, finished: short.
    const a = aggregateStroke([card("p1", "r1", [4, 3], true)], harness({ r1: FOUR }).o).get("p1")!;
    expect(a.stoppedShort).toBe(true);
    // Five scores on a four-hole card: nothing short.
    const b = aggregateStroke([card("p1", "r1", [4, 3, 5, 4, 4], true)], harness({ r1: FOUR }).o).get("p1")!;
    expect(b.stoppedShort).toBe(false);
  });

  it("stays true once any card of the player's was stopped short", () => {
    const a = aggregateStroke(
      [card("p1", "r1", [4, 3, null, null], true), card("p1", "r2", [4, 3, 5, 4], true)],
      harness({ r1: FOUR, r2: FOUR }).o,
    ).get("p1")!;
    expect(a.stoppedShort).toBe(true);
  });
});

describe("a starting total", () => {
  it("is empty, and every one is its own", () => {
    const a = emptyAgg();
    expect(a).toEqual({
      gross: 0,
      thru: 0,
      parThru: 0,
      holesOwed: 0,
      holesPlayedByStage: new Map(),
      stoppedShort: false,
      strokesReceived: 0,
      points: 0,
      holesByStage: new Map(),
    });
    const b = emptyAgg();
    a.holesPlayedByStage.set("r1", 3);
    a.holesByStage.set("r1", { gross: [], net: [], points: [] });
    expect(b.holesPlayedByStage.size).toBe(0);
    expect(b.holesByStage.size).toBe(0);
  });
});

describe("net and who is ranked", () => {
  const agg = (over: Partial<StrokeAgg>): StrokeAgg => ({ ...emptyAgg(), ...over });

  it("net is gross less the strokes received, rounded once at the end", () => {
    expect(netOf(agg({ gross: 80, strokesReceived: 10 }))).toBe(70);
    expect(netOf(agg({ gross: 80, strokesReceived: 2.4 }))).toBe(78);
    expect(netOf(agg({ gross: 80, strokesReceived: 2.5 }))).toBe(77);
    expect(netOf(agg({ gross: 80, strokesReceived: 2.6 }))).toBe(77);
    expect(netOf(agg({ gross: 70, strokesReceived: 0 }))).toBe(70);
    // A plus handicap gives strokes back: -2 received is two ADDED.
    expect(netOf(agg({ gross: 70, strokesReceived: -2 }))).toBe(72);
  });

  it("takes a position only with a hole played and a card not stopped short", () => {
    expect(isRanked(agg({ thru: 0 }))).toBe(false);
    expect(isRanked(agg({ thru: 1 }))).toBe(true);
    expect(isRanked(agg({ thru: 12 }))).toBe(true);
    expect(isRanked(agg({ thru: 14, stoppedShort: true }))).toBe(false);
    expect(isRanked(agg({ thru: 0, stoppedShort: true }))).toBe(false);
  });
});

describe("the holes a points board measures a player over", () => {
  const rounds = [
    { id: "r1", holes: 18 },
    { id: "r2", holes: 9 },
    { id: "r3", holes: 18 },
  ];
  const played = (entries: [string, number][]) => ({ holesPlayedByStage: new Map(entries) });

  it("counts a settled round in full and the round in flight only as far as it has been played", () => {
    // r1 and r3 settled: 18 + 18; r2 in flight, 4 holes played: 4.
    expect(chargedHoles(played([["r2", 4]]), rounds, "r2")).toBe(40);
    // Nobody's turn in flight: 18 + 9 + 18.
    expect(chargedHoles(played([["r2", 4]]), rounds, null)).toBe(45);
    // The round in flight is the first: 12 + 9 + 18.
    expect(chargedHoles(played([["r1", 12]]), rounds, "r1")).toBe(39);
  });

  it("a player who has not started the round in flight is charged nothing for it", () => {
    expect(chargedHoles(played([]), rounds, "r3")).toBe(27);
    expect(chargedHoles(played([["r3", 0]]), rounds, "r3")).toBe(27);
  });

  it("no rounds is no holes", () => {
    expect(chargedHoles(played([]), [], null)).toBe(0);
  });
});

describe("a closed round with no return", () => {
  const closed = [
    { id: "r1", holesOwed: 18 },
    { id: "r2", holesOwed: 18 },
  ];
  const played = (entries: [string, number][]) => ({ holesPlayedByStage: new Map(entries) });
  const stroke = { stableford: false, everyRoundCounts: false };
  const strokeAll = { stableford: false, everyRoundCounts: true };
  const points = { stableford: true, everyRoundCounts: false };
  const pointsAll = { stableford: true, everyRoundCounts: true };

  it("stroke play: every hole of every closed round, and the FIRST round that falls short is named", () => {
    expect(noReturnRound(played([["r1", 18], ["r2", 18]]), closed, stroke)).toBeNull();
    expect(noReturnRound(played([["r1", 18], ["r2", 17]]), closed, stroke)).toBe("r2");
    expect(noReturnRound(played([["r1", 17], ["r2", 17]]), closed, stroke)).toBe("r1");
    expect(noReturnRound(played([["r1", 18]]), closed, stroke)).toBe("r2");
    expect(noReturnRound(played([]), closed, stroke)).toBe("r1");
    // The setting changes nothing for stroke play.
    expect(noReturnRound(played([["r1", 18], ["r2", 17]]), closed, strokeAll)).toBe("r2");
  });

  it("stroke play over nine-hole rounds asks nine, not eighteen", () => {
    expect(noReturnRound(played([["n", 9]]), [{ id: "n", holesOwed: 9 }], stroke)).toBeNull();
    expect(noReturnRound(played([["n", 8]]), [{ id: "n", holesOwed: 9 }], stroke)).toBe("n");
  });

  it("no closed rounds is no missing round", () => {
    expect(noReturnRound(played([]), [], stroke)).toBeNull();
    expect(noReturnRound(played([]), [], pointsAll)).toBeNull();
  });

  it("Stableford where each round is its own: nothing is ever a missed round (Rule 21.1, a season)", () => {
    expect(noReturnRound(played([]), closed, points)).toBeNull();
    expect(noReturnRound(played([["r1", 3]]), closed, points)).toBeNull();
  });

  it("Stableford as ONE competition: a short card is a return, no card is not", () => {
    expect(noReturnRound(played([["r1", 1], ["r2", 1]]), closed, pointsAll)).toBeNull();
    expect(noReturnRound(played([["r1", 18], ["r2", 0]]), closed, pointsAll)).toBe("r2");
    expect(noReturnRound(played([["r2", 18]]), closed, pointsAll)).toBe("r1");
  });

  it("each round's own test", () => {
    expect(returnedRound(18, 18, { stableford: false })).toBe(true);
    expect(returnedRound(19, 18, { stableford: false })).toBe(true);
    expect(returnedRound(17, 18, { stableford: false })).toBe(false);
    expect(returnedRound(0, 18, { stableford: false })).toBe(false);
    expect(returnedRound(0, 0, { stableford: false })).toBe(true);
    expect(returnedRound(1, 18, { stableford: true })).toBe(true);
    expect(returnedRound(18, 18, { stableford: true })).toBe(true);
    expect(returnedRound(0, 18, { stableford: true })).toBe(false);
    expect(returnedRound(0, 0, { stableford: true })).toBe(false);
  });
});
