import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  pairRoundStatus,
  pairTotals,
  pairTotalPlaces,
  type PairRoundRow,
  type PairRoundStatus,
  type PairTotal,
} from "@/lib/domain/pair-totals";
import { aggregateTeamCard } from "@/lib/domain/team";
import { courseHandicapExact, roundPlayingHandicap } from "@/lib/domain/handicap";
import { toParOnBasis } from "@/lib/domain/ranked-score";
import type { WeekBasis } from "@/lib/domain/week-basis";
import { PairTotalsTable } from "@/components/TeamLeaderboard";
import { readSource } from "./source";

/**
 * FA3b (8 Dec 2026): A STROKE-PLAY PAIR WITH A SHORT CARD IN A CLOSED ROUND HOLDS NO TOTAL AND NO PLACE.
 *
 * FA3 (#1602) unranked a pair with NO card for a closed round. A pair whose card stops short of the round, a hole on
 * which the SIDE has no score at all, was still ranked on the holes it had, so "level thru 12" of a closed round led
 * sides of eighteen, while the individual board unranks a player in that state (Rule 3.3a: the score is the total of
 * every hole; Rule 3.3c: hole out at each; Rule 23.2b for a four-ball side). Stableford is not touched: a hole with no
 * score is a hole of no points and the card counts (Rule 21.1). An OPEN round waits: thru 12 is a card still in play.
 *
 * WORKED BY HAND, by a route the code does not take, from decimal indexes. A two-round four-ball stroke play (better
 * ball, one score counts), 18 holes, par 4 on every hole (par 72), stroke index = hole number. One tee: Course Rating
 * 71.4, Slope 128, par 72. Allowance 85% (four-ball stroke play and four-ball Stableford). Course handicap = index x
 * 128/113 + (71.4 - 72); the allowance is taken of it and rounded ONCE:
 *
 *   zz-Ash     12.4 -> 1587.2/113 = 14.04602 - 0.6 = 13.44602 -> x0.85 = 11.42912 -> 11 (a stroke on holes 1-11)
 *   zz-Cherry   7.9 -> 1011.2/113 =  8.94867 - 0.6 =  8.34867 -> x0.85 =  7.09637 ->  7 (a stroke on holes 1-7)
 *   zz-Hazel   19.6 -> 2508.8/113 = 22.20177 - 0.6 = 21.60177 -> x0.85 = 18.36150 -> 18 (a stroke on every hole)
 *   zz-Larch   24.3 -> 3110.4/113 = 27.52566 - 0.6 = 26.92566 -> x0.85 = 22.88681 -> 23 (two on 1-5, one on 6-18)
 *
 * Partners zz-Beech (with Ash) and zz-Damson (with Cherry) return nothing. Stableford points on a hole are
 * 2 + par + strokes - gross. The side's cards, hole by hole:
 *
 *   Ash    R1: bogeys 1-9, pars 10-18   gross 81 (+9)   net 70 (-2)   points 18 + 6 + 14 = 38
 *   Ash    R2: pars 1-17, bogey 18      gross 73 (+1)   net 62 (-10)  points 33 + 12 + 1 = 46
 *   Cherry R1: bogeys 1-4, pars 5-18    gross 76 (+4)   net 69 (-3)   points 8 + 9 + 22 = 39
 *   Cherry R2: bogeys 1-10, pars 11-18  gross 82 (+10)  net 75 (+3)   points 14 + 3 + 16 = 33
 *   Hazel  R1 SHORT: Hazel pars 1-12, NOBODY scores 13-18
 *                                       gross 48 (level for 12 holes)  net 36 (-12)  points 3 x 12 = 36  thru 12
 *   Hazel  R1 WHOLE: Hazel pars 1-12, Larch bogeys 13-18 (a stroke each: net par, 2 points)
 *                                       gross 78 (+6)   net 60 (-12)  points 36 + 12 = 48
 *   Hazel  R2: bogeys 1-3, pars 4-18    gross 75 (+3)   net 57 (-15)  points 6 + 45 = 51
 *   Hazel  R2 thru 12 (round open): bogeys 1-5, pars 6-12
 *                                       gross 53 (+5 on par 48)  net 41 (-7)  points 10 + 21 = 31
 *
 * By hand, Round 1 CLOSED with Hazel's SHORT card, Round 2 whole:
 *   gross:      Ash +10 (154), Cherry +14 (158); Hazel holds none. Summed as before he read +3 and WON.
 *   net:        Ash -12 (132), Cherry   0 (144); Hazel holds none. Summed as before: -27, first by fifteen.
 *   Stableford: Hazel 87, Ash 84, Cherry 72, each against a level 72: the short card keeps its points and its place.
 */

const PAR = new Array(18).fill(4) as number[];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const TEE = { courseRating: 71.4, slopeRating: 128, par: 72 };
const ALLOWANCE = 85;
const INDEX = { ash: 12.4, cherry: 7.9, hazel: 19.6, larch: 24.3, silent: 15.0 } as const;

/** A card by hole: `over[h]` strokes over par on hole h+1, null for a hole with no score. */
const card = (over: (number | null)[]): (number | null)[] => over.map((o) => (o === null ? null : 4 + o));
const run = (n: number, v: number | null) => new Array(n).fill(v) as (number | null)[];
const BLANK = run(18, null);

/** Each side's two partners' cards (the second partner, where not Larch, returns nothing). */
const SIDE_CARDS = {
  ashR1: { a: [INDEX.ash, card([...run(9, 1), ...run(9, 0)])], b: [INDEX.silent, BLANK] },
  ashR2: { a: [INDEX.ash, card([...run(17, 0), 1])], b: [INDEX.silent, BLANK] },
  cherryR1: { a: [INDEX.cherry, card([...run(4, 1), ...run(14, 0)])], b: [INDEX.silent, BLANK] },
  cherryR2: { a: [INDEX.cherry, card([...run(10, 1), ...run(8, 0)])], b: [INDEX.silent, BLANK] },
  hazelR1Short: { a: [INDEX.hazel, card([...run(12, 0), ...run(6, null)])], b: [INDEX.larch, BLANK] },
  hazelR1Whole: { a: [INDEX.hazel, card([...run(12, 0), ...run(6, null)])], b: [INDEX.larch, card([...run(12, null), ...run(6, 1)])] },
  hazelR2: { a: [INDEX.hazel, card([...run(3, 1), ...run(15, 0)])], b: [INDEX.larch, BLANK] },
  hazelR2Thru12: { a: [INDEX.hazel, card([...run(5, 1), ...run(7, 0), ...run(6, null)])], b: [INDEX.larch, BLANK] },
} as const satisfies Record<string, { a: readonly [number, (number | null)[]]; b: readonly [number, (number | null)[]] }>;
type CardKey = keyof typeof SIDE_CARDS;

interface Hand { gross: number; net: number; points: number; played: number; grossToPar: number; netToPar: number }
const HAND: Record<CardKey, Hand> = {
  ashR1: { gross: 81, net: 70, points: 38, played: 18, grossToPar: 9, netToPar: -2 },
  ashR2: { gross: 73, net: 62, points: 46, played: 18, grossToPar: 1, netToPar: -10 },
  cherryR1: { gross: 76, net: 69, points: 39, played: 18, grossToPar: 4, netToPar: -3 },
  cherryR2: { gross: 82, net: 75, points: 33, played: 18, grossToPar: 10, netToPar: 3 },
  hazelR1Short: { gross: 48, net: 36, points: 36, played: 12, grossToPar: 0, netToPar: -12 },
  hazelR1Whole: { gross: 78, net: 60, points: 48, played: 18, grossToPar: 6, netToPar: -12 },
  hazelR2: { gross: 75, net: 57, points: 51, played: 18, grossToPar: 3, netToPar: -15 },
  hazelR2Thru12: { gross: 53, net: 41, points: 31, played: 12, grossToPar: 5, netToPar: -7 },
};

const PAIRS = {
  ash: { name: "zz-Ash & zz-Beech", memberIds: ["zz-ash", "zz-beech"] },
  cherry: { name: "zz-Cherry & zz-Damson", memberIds: ["zz-cherry", "zz-damson"] },
  hazel: { name: "zz-Hazel & zz-Larch", memberIds: ["zz-hazel", "zz-larch"] },
};
const ASH = PAIRS.ash.name;
const CHERRY = PAIRS.cherry.name;
const HAZEL = PAIRS.hazel.name;

/** A round's row as the round's board would carry it, from the hand figures. */
const row = (pair: keyof typeof PAIRS, h: Hand, basis: WeekBasis, roundClosed: boolean): PairRoundRow => ({
  teamId: `${pair}-${roundClosed ? "c" : "o"}-${h.played}`,
  name: PAIRS[pair].name,
  members: PAIRS[pair].memberIds,
  memberIds: PAIRS[pair].memberIds,
  playingHandicap: 0,
  gross: h.gross,
  net: h.net,
  points: h.points,
  played: h.played,
  toPar: basis === "gross" ? h.grossToPar : h.netToPar,
  // Two points a hole, one counted ball: a closed round charges all 18 holes, an open one the holes played.
  levelPoints: basis === "stableford" ? 2 * (roundClosed ? 18 : h.played) : 0,
});

const BASES: WeekBasis[] = ["gross", "net", "stableford"];
const STROKES: WeekBasis[] = ["gross", "net"];
const names = (rows: PairTotal[]) => rows.map((r) => r.name);
const status = (holes: number, ...closed: boolean[]): PairRoundStatus[] => closed.map((c) => ({ closed: c, holes }));

/** Round 1 with Hazel's SHORT card; Round 2 whole. Closed or open as given. */
const shortInR1 = (basis: WeekBasis, r1Closed: boolean, r2Closed: boolean) =>
  pairTotals(
    [
      [row("ash", HAND.ashR1, basis, r1Closed), row("cherry", HAND.cherryR1, basis, r1Closed), row("hazel", HAND.hazelR1Short, basis, r1Closed)],
      [row("ash", HAND.ashR2, basis, r2Closed), row("cherry", HAND.cherryR2, basis, r2Closed), row("hazel", HAND.hazelR2, basis, r2Closed)],
    ],
    basis,
    status(18, r1Closed, r2Closed),
  );

describe("FA3b: the hand figures are the side's own card (a cross-check against the engine)", () => {
  it("the playing handicaps off the decimal indexes are 11, 7, 18 and 23", () => {
    const playing = (i: number) => roundPlayingHandicap(courseHandicapExact(i, TEE), ALLOWANCE, 0);
    expect([playing(INDEX.ash), playing(INDEX.cherry), playing(INDEX.hazel), playing(INDEX.larch)]).toEqual([11, 7, 18, 23]);
  });

  it("every side card's gross, net, points, holes and to par are the hand figures", () => {
    for (const k of Object.keys(SIDE_CARDS) as CardKey[]) {
      const { a, b } = SIDE_CARDS[k];
      const members = [
        { playerId: "first", strokes: [...a[1]], courseHandicap: courseHandicapExact(a[0], TEE), parStrokes: 0 },
        { playerId: "second", strokes: [...b[1]], courseHandicap: courseHandicapExact(b[0], TEE), parStrokes: 0 },
      ];
      const net = aggregateTeamCard(members, PAR, SI, ALLOWANCE, 1, "net");
      const gross = aggregateTeamCard(members, PAR, SI, ALLOWANCE, 1, "gross");
      const netToPar = toParOnBasis({ toPar: net.toPar, gross: net.grossTotal, net: net.netTotal, parKnown: net.parKnown }, true);
      expect([net.grossTotal, net.netTotal, net.pointsTotal, net.played, gross.toPar, netToPar], k).toEqual([
        HAND[k].gross, HAND[k].net, HAND[k].points, HAND[k].played, HAND[k].grossToPar, HAND[k].netToPar,
      ]);
    }
  });
});

describe("FA3b (b): a SHORT stroke card in a CLOSED round holds no total and no place", () => {
  for (const basis of STROKES) {
    for (const r2Closed of [true, false]) {
      it(`${basis}, Round 1 closed, Round 2 ${r2Closed ? "closed" : "open"}: Ash 1st, Cherry 2nd, Hazel last with no place`, () => {
        const rows = shortInR1(basis, true, r2Closed);
        expect(names(rows)).toEqual([ASH, CHERRY, HAZEL]);
        expect(rows.map((r) => r.ranked)).toEqual([true, true, false]);
        expect(pairTotalPlaces(rows, basis)).toEqual([1, 2, null]);
      });
    }
  }

  it("the totals of the two pairs who returned both rounds are the hand totals", () => {
    const g = shortInR1("gross", true, true);
    expect([g[0].toPar, g[0].gross, g[1].toPar, g[1].gross]).toEqual([10, 154, 14, 158]);
    const n = shortInR1("net", true, true);
    expect([n[0].toPar, n[0].net, n[1].toPar, n[1].net]).toEqual([-12, 132, 0, 144]);
  });

  it("the board's totals table prints a dash for Hazel's place, total and to par", () => {
    for (const basis of STROKES) {
      const rows = shortInR1(basis, true, true);
      const html = renderToStaticMarkup(createElement(PairTotalsTable, { totals: { basis, labels: ["R1", "R2"], rows } }));
      const trs = [...html.matchAll(/<tr>(.*?)<\/tr>/gs)].map((m) => m[1]).filter((t) => t.includes("<td"));
      const cells = (tr: string) => [...tr.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&"));
      const hazel = cells(trs[2]);
      expect(hazel[1], basis).toContain("zz-Hazel");
      // # · side · R1 · R2 · total · to par
      expect([hazel[0], hazel[4], hazel[5]], basis).toEqual(["—", "—", "—"]);
      expect([cells(trs[0])[0], cells(trs[1])[0]], basis).toEqual(["1", "2"]);
      expect(cells(trs[0])[5], basis).toBe(basis === "gross" ? "+10" : "-12");
    }
  });

  it("a hole short is short: eleven holes of a closed NINE-hole round's card are judged on nine", () => {
    // Nine-hole rounds (par 36), the first nine of the cards above, Hazel's side scoring holes 1-8 only:
    //   Ash bogeys 1-9: +9 a round, +18; Cherry bogeys 1-4: +4 a round, +8; Hazel pars 1-8: level for 8, no total.
    const nine = (pair: keyof typeof PAIRS, toPar: number, played: number): PairRoundRow =>
      ({ ...row(pair, { ...HAND.ashR1, played, grossToPar: toPar }, "gross", true), gross: 4 * played + toPar });
    const round = [nine("ash", 9, 9), nine("cherry", 4, 9), nine("hazel", 0, 8)];
    const stored = { closedAt: new Date("2026-12-05T18:00:00Z"), holes: 9 };
    expect(pairRoundStatus(stored)).toEqual({ closed: true, holes: 9 });
    const rows = pairTotals([round, round], "gross", [pairRoundStatus(stored), pairRoundStatus(stored)]);
    expect(names(rows)).toEqual([CHERRY, ASH, HAZEL]);
    expect(pairTotalPlaces(rows, "gross")).toEqual([1, 2, null]);
    // CONTROL: the round's length is read, not assumed: judged against eighteen, no nine-hole card is whole.
    expect(pairTotals([round, round], "gross", status(18, true, true)).map((r) => r.ranked)).toEqual([false, false, false]);
    expect(pairRoundStatus({ closedAt: null, holes: null })).toEqual({ closed: false, holes: 18 });
  });
});

describe("FA3b (a): a STABLEFORD pair keeps the points its short card holds (Rule 21.1)", () => {
  it("Hazel's twelve holes and six of no points rank him first on 87 against a level 72", () => {
    for (const r2Closed of [true, false]) {
      const rows = shortInR1("stableford", true, r2Closed);
      expect(names(rows)).toEqual([HAZEL, ASH, CHERRY]);
      expect(rows.map((r) => [r.points, r.levelPoints, r.ranked])).toEqual([[87, 72, true], [84, 72, true], [72, 72, true]]);
      expect(pairTotalPlaces(rows, "stableford")).toEqual([1, 2, 3]);
    }
  });

  it("CONTROL: no card at all is still no return on Stableford (FA3 stands)", () => {
    const none: Hand = { gross: 0, net: 0, points: 0, played: 0, grossToPar: 0, netToPar: 0 };
    const rows = pairTotals(
      [
        [row("ash", HAND.ashR1, "stableford", true), row("cherry", HAND.cherryR1, "stableford", true), row("hazel", none, "stableford", true)],
        [row("ash", HAND.ashR2, "stableford", true), row("cherry", HAND.cherryR2, "stableford", true), row("hazel", HAND.hazelR2, "stableford", true)],
      ],
      "stableford",
      status(18, true, true),
    );
    expect(rows.map((r) => [r.name, r.ranked])).toEqual([[ASH, true], [CHERRY, true], [HAZEL, false]]);
  });
});

describe("FA3b (c): the same short card while the round is OPEN waits, as today", () => {
  it("neither round closed: Hazel's thru-12 card keeps its total and leads on strokes", () => {
    // By hand: gross Hazel 0 + 3 = +3, Ash +10, Cherry +14; net Hazel -12 - 15 = -27, Ash -12, Cherry 0;
    // Stableford against level rounds: Hazel 87 - (24 + 36) = +27, Ash 84 - 72 = +12, Cherry 72 - 72 = 0.
    for (const basis of BASES) {
      const rows = shortInR1(basis, false, false);
      expect(names(rows), basis).toEqual([HAZEL, ASH, CHERRY]);
      expect(rows.map((r) => r.ranked), basis).toEqual([true, true, true]);
      expect(pairTotalPlaces(rows, basis), basis).toEqual([1, 2, 3]);
    }
    expect(shortInR1("gross", false, false)[0].toPar).toBe(3);
    expect(shortInR1("net", false, false)[0].toPar).toBe(-27);
  });

  it("Round 1 closed and whole, Round 2 open with Hazel thru 12: placed by par for the holes played", () => {
    // By hand: gross Ash +10, Hazel +6 + 5 = +11, Cherry +14; net Hazel -12 - 7 = -19, Ash -12, Cherry 0;
    // Stableford: Hazel 48 + 31 = 79 against 36 + 24 = 60 (+19), Ash 84 against 72 (+12), Cherry 72 against 72 (0).
    const expected: Record<WeekBasis, string[]> = { gross: [ASH, HAZEL, CHERRY], net: [HAZEL, ASH, CHERRY], stableford: [HAZEL, ASH, CHERRY] };
    for (const basis of BASES) {
      const rows = pairTotals(
        [
          [row("ash", HAND.ashR1, basis, true), row("cherry", HAND.cherryR1, basis, true), row("hazel", HAND.hazelR1Whole, basis, true)],
          [row("ash", HAND.ashR2, basis, false), row("cherry", HAND.cherryR2, basis, false), row("hazel", HAND.hazelR2Thru12, basis, false)],
        ],
        basis,
        status(18, true, false),
      );
      expect(names(rows), basis).toEqual(expected[basis]);
      expect(rows.map((r) => r.ranked), basis).toEqual([true, true, true]);
      expect(pairTotalPlaces(rows, basis), basis).toEqual([1, 2, 3]);
    }
  });
});

describe("FA3b (d) CONTROL: a whole card is today's total, to the stroke", () => {
  it("Larch's bogeys on 13-18 make the SIDE's card whole (Rule 23.2b), and the totals are the hand totals", () => {
    // By hand: gross Hazel +6 + 3 = +9 (153), Ash +10 (154), Cherry +14 (158);
    // net Hazel -12 - 15 = -27 (117), Ash -12 (132), Cherry 0 (144); Stableford Hazel 99, Ash 84, Cherry 72.
    const want: Record<WeekBasis, [number, number][]> = {
      gross: [[9, 153], [10, 154], [14, 158]],
      net: [[-27, 117], [-12, 132], [0, 144]],
      stableford: [[99, 99], [84, 84], [72, 72]],
    };
    for (const basis of BASES) {
      const rounds = [
        [row("ash", HAND.ashR1, basis, true), row("cherry", HAND.cherryR1, basis, true), row("hazel", HAND.hazelR1Whole, basis, true)],
        [row("ash", HAND.ashR2, basis, true), row("cherry", HAND.cherryR2, basis, true), row("hazel", HAND.hazelR2, basis, true)],
      ];
      const closed = pairTotals(rounds, basis, status(18, true, true));
      expect(names(closed), basis).toEqual([HAZEL, ASH, CHERRY]);
      expect(pairTotalPlaces(closed, basis), basis).toEqual([1, 2, 3]);
      const figure = (r: PairTotal): [number, number] =>
        basis === "stableford" ? [r.points, r.points] : [r.toPar, basis === "gross" ? r.gross : r.net];
      expect(closed.map(figure), basis).toEqual(want[basis]);
      expect(pairTotals(rounds, basis, status(18, false, false)), basis).toEqual(closed);
    }
  });
});

describe("FA3b (e): the round status is REQUIRED", () => {
  it("a caller without it does not compile (tsc reads this file) and is refused at run time", () => {
    expect(() =>
      // @ts-expect-error -- FA3b: pairTotals has no default for what each round owes; a caller must say it.
      pairTotals([[], []], "net"),
    ).toThrow();
  });

  it("the parameter carries no default, and the service passes the stored rounds through `pairRoundStatus`", () => {
    const domain = readSource("src/lib/domain/pair-totals.ts");
    expect(domain).toMatch(/status: readonly PairRoundStatus\[\],\s*\): PairTotal\[\]/);
    expect(domain).not.toMatch(/status: readonly PairRoundStatus\[\]\s*=/);
    expect(readSource("src/lib/services/pair-totals.ts")).toMatch(/pairTotals\(\s*perRound,\s*basis,\s*rounds\.map\(pairRoundStatus\),?\s*\)/);
  });
});
