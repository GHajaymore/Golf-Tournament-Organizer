import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pairRoundStatus, pairTotals, pairTotalPlaces, type PairRoundRow, type PairRoundStatus, type PairTotal } from "@/lib/domain/pair-totals";
import { aggregateTeamCard } from "@/lib/domain/team";
import { courseHandicapExact, roundPlayingHandicap } from "@/lib/domain/handicap";
import { toParOnBasis } from "@/lib/domain/ranked-score";
import type { WeekBasis } from "@/lib/domain/week-basis";
import { PairTotalsTable } from "@/components/TeamLeaderboard";
import { readSource } from "./source";

/**
 * FA3 (8 Dec 2026): A PAIR WITH NO CARD FOR A CLOSED ROUND HOLDS NO TOTAL AND NO PLACE — the pairs twin of the
 * individual ruling (B152-c, `matrix.test.ts`: no card for a closed round, no total, no place). The pairs total added
 * nought for the round a pair never played, so a pair with no Round 1 card and one round of +3 was placed above a pair
 * that went +4 and +4: a 36-hole result won on 18 holes.
 *
 * WORKED BY HAND, by a route the code does not take, from decimal indexes. A two-round four-ball stroke play
 * (better ball), 18 holes, par 4 on every hole (par 72), stroke index = hole number. One tee: Course Rating 71.4,
 * Slope 128, par 72. The allowance is 85% (four-ball stroke play, and four-ball Stableford). Course handicap =
 * index x 128/113 + (71.4 - 72), and the allowance is taken of it and rounded ONCE:
 *
 *   zz-Alder  10.3 -> 11.0673 -> x0.85 = 9.4072  -> plays off 9   (a stroke on holes 1-9)
 *   zz-Cedar  16.8 -> 18.4301 -> x0.85 = 15.6656 -> plays off 16  (a stroke on holes 1-16)
 *   zz-Elm     4.6 ->  4.6106 -> x0.85 = 3.9190  -> plays off 4   (a stroke on holes 1-4)
 *
 * Each side's other partner returned nothing, so the side's ball is its scoring partner's. Stableford points on a hole
 * are 2 + par + strokes - gross; while no hole is worse than net bogey, a round's points are 36 + playing handicap -
 * gross to par, i.e. 36 - net to par. The cards:
 *
 *   zz-Alder R1: bogeys on 1-7, pars 8-18     gross 79 (+7)  net 70 (-2)  points 38
 *   zz-Alder R2: bogeys on 1-10, pars 11-18   gross 82 (+10) net 73 (+1)  points 35
 *   zz-Cedar R1 and R2: doubles on 1-2, bogeys on 3-18
 *                                              gross 92 (+20) net 76 (+4)  points 32
 *   zz-Elm  R1: NO CARD (round CLOSED)
 *   zz-Elm  R2: bogeys on 1-7, pars 8-18      gross 79 (+7)  net 75 (+3)  points 33
 *
 * A closed round charges every side a level 36 points whether or not it has a card (`teamStandings`).
 *
 * By hand, the totals:
 *   gross:      Alder +17 (161), Cedar +40 (184); Elm holds none. Summed with nought he would read +7 and WIN.
 *   net:        Alder  -1 (143), Cedar  +8 (152); Elm holds none. Summed with nought: +3, placed 2nd above Cedar.
 *   Stableford: Alder 73, Cedar 64; Elm holds none. Summed with nought: 33, still placed 3rd — a place he does not hold.
 */

const PAR = new Array(18).fill(4) as number[];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const TEE = { courseRating: 71.4, slopeRating: 128, par: 72 };
const ALLOWANCE = 85;
const INDEX = { alder: 10.3, cedar: 16.8, elm: 4.6 } as const;

/** A card by hole: `over[h]` strokes over par on hole h+1, null for a hole not played. */
const card = (over: (number | null)[]): (number | null)[] => over.map((o) => (o === null ? null : 4 + o));
const run = (n: number, v: number | null) => new Array(n).fill(v) as (number | null)[];
const CARDS = {
  alderR1: card([...run(7, 1), ...run(11, 0)]),
  alderR2: card([...run(10, 1), ...run(8, 0)]),
  cedar: card([...run(2, 2), ...run(16, 1)]),
  elmR1: card([1, ...run(17, 0)]),
  elmR2: card([...run(7, 1), ...run(11, 0)]),
  cedarR2Thru9: card([...run(9, 1), ...run(9, null)]),
};

/** The round figures worked by hand above (gross, net, points, holes played; to par on gross and net). */
interface Hand { gross: number; net: number; points: number; played: number; grossToPar: number; netToPar: number }
const HAND: Record<keyof typeof CARDS, Hand> = {
  alderR1: { gross: 79, net: 70, points: 38, played: 18, grossToPar: 7, netToPar: -2 },
  alderR2: { gross: 82, net: 73, points: 35, played: 18, grossToPar: 10, netToPar: 1 },
  cedar: { gross: 92, net: 76, points: 32, played: 18, grossToPar: 20, netToPar: 4 },
  elmR1: { gross: 73, net: 69, points: 39, played: 18, grossToPar: 1, netToPar: -3 },
  elmR2: { gross: 79, net: 75, points: 33, played: 18, grossToPar: 7, netToPar: 3 },
  // Holes 1-9, all bogeys, a stroke on each: gross 45 over par 36, net 36, 2 points a hole.
  cedarR2Thru9: { gross: 45, net: 36, points: 18, played: 9, grossToPar: 9, netToPar: 0 },
};
const NO_CARD: Hand = { gross: 0, net: 0, points: 0, played: 0, grossToPar: 0, netToPar: 0 };

const PAIRS = {
  alder: { name: "zz-Alder & zz-Birch", memberIds: ["zz-alder", "zz-birch"] },
  cedar: { name: "zz-Cedar & zz-Dogwood", memberIds: ["zz-cedar", "zz-dogwood"] },
  elm: { name: "zz-Elm & zz-Fir", memberIds: ["zz-elm", "zz-fir"] },
};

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
/** Each round eighteen holes, closed or open in order (the argument is REQUIRED since FA3b). */
const eighteen = (...closed: boolean[]): PairRoundStatus[] => closed.map((c) => ({ closed: c, holes: 18 }));
const names = (rows: PairTotal[]) => rows.map((r) => r.name);
const ALDER = PAIRS.alder.name;
const CEDAR = PAIRS.cedar.name;
const ELM = PAIRS.elm.name;

describe("FA3: the hand figures are the round's own card (a cross-check against the engine)", () => {
  it("the playing handicaps off the decimal indexes are 9, 16 and 4", () => {
    const playing = (i: number) => roundPlayingHandicap(courseHandicapExact(i, TEE), ALLOWANCE, 0);
    expect([playing(INDEX.alder), playing(INDEX.cedar), playing(INDEX.elm)]).toEqual([9, 16, 4]);
  });

  it("every card's gross, net, points and to par are the hand figures", () => {
    const owner: Record<keyof typeof CARDS, number> = {
      alderR1: INDEX.alder, alderR2: INDEX.alder, cedar: INDEX.cedar, elmR1: INDEX.elm, elmR2: INDEX.elm, cedarR2Thru9: INDEX.cedar,
    };
    for (const k of Object.keys(CARDS) as (keyof typeof CARDS)[]) {
      const members = [
        { playerId: "scorer", strokes: CARDS[k], courseHandicap: courseHandicapExact(owner[k], TEE), parStrokes: 0 },
        { playerId: "partner", strokes: run(18, null), courseHandicap: courseHandicapExact(20.1, TEE), parStrokes: 0 },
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

describe("FA3: a pair with no card for a CLOSED round holds no total and no place", () => {
  /** Round 1 closed, Elm has no card for it; Round 2 played by all three (closed, or still open). */
  const missed = (basis: WeekBasis, r2Closed: boolean) =>
    pairTotals(
      [
        [row("alder", HAND.alderR1, basis, true), row("cedar", HAND.cedar, basis, true), row("elm", NO_CARD, basis, true)],
        [row("alder", HAND.alderR2, basis, r2Closed), row("cedar", HAND.cedar, basis, r2Closed), row("elm", HAND.elmR2, basis, r2Closed)],
      ],
      basis,
      eighteen(true, r2Closed),
    );

  for (const basis of BASES) {
    for (const r2Closed of [true, false]) {
      it(`${basis}, Round 2 ${r2Closed ? "closed" : "open"}: Alder 1st, Cedar 2nd, Elm last with no place`, () => {
        const rows = missed(basis, r2Closed);
        expect(names(rows)).toEqual([ALDER, CEDAR, ELM]);
        expect(rows.map((r) => r.ranked)).toEqual([true, true, false]);
        expect(pairTotalPlaces(rows, basis)).toEqual([1, 2, null]);
        // Round 1 holds no figure for Elm; Round 2 holds his own.
        const elm = rows[2];
        expect(elm.rounds[0]).toBeNull();
        expect(elm.rounds[1]).toBe(basis === "stableford" ? 33 : basis === "gross" ? 79 : 75);
      });
    }
  }

  it("the totals of the two pairs who played both rounds are the hand totals", () => {
    const g = missed("gross", true);
    expect([g[0].toPar, g[0].gross, g[1].toPar, g[1].gross]).toEqual([17, 161, 40, 184]);
    const n = missed("net", true);
    expect([n[0].toPar, n[0].net, n[1].toPar, n[1].net]).toEqual([-1, 143, 8, 152]);
    const s = missed("stableford", true);
    expect([s[0].points, s[1].points]).toEqual([73, 64]);
  });

  it("the board's totals table prints a dash for Elm's place, total and to par", () => {
    for (const basis of BASES) {
      const rows = missed(basis, true);
      const html = renderToStaticMarkup(createElement(PairTotalsTable, { totals: { basis, labels: ["R1", "R2"], rows } }));
      const trs = [...html.matchAll(/<tr>(.*?)<\/tr>/gs)].map((m) => m[1]).filter((t) => t.includes("<td"));
      const cells = (tr: string) => [...tr.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&"));
      const elm = cells(trs[2]);
      expect(elm[1], basis).toContain("zz-Elm");
      // # · side · R1 · R2 · total (· to par on strokes)
      const r2 = basis === "stableford" ? "33" : basis === "gross" ? "79" : "75";
      expect(elm, basis).toEqual(["—", elm[1], "—", r2, "—", ...(basis === "stableford" ? [] : ["—"])]);
      expect(cells(trs[0])[0], basis).toBe("1");
      expect(cells(trs[1])[0], basis).toBe("2");
    }
  });
});

describe("FA3 CONTROLS: a round still open waits, and a full set of cards is today's answer", () => {
  it("CONTROL (c): a pair not yet out in an OPEN round keeps its total and its place", () => {
    // Round 1 closed, every pair has a card. Round 2 open: Alder round in 18, Cedar thru 9, Elm not yet out.
    // By hand: gross Elm +1, Alder +17, Cedar +29; net Elm -3, Alder -1, Cedar +4;
    // Stableford against a level round: Elm 39 - 36 = +3, Alder 73 - 72 = +1, Cedar 50 - 54 = -4.
    for (const basis of BASES) {
      const rows = pairTotals(
        [
          [row("alder", HAND.alderR1, basis, true), row("cedar", HAND.cedar, basis, true), row("elm", HAND.elmR1, basis, true)],
          [row("alder", HAND.alderR2, basis, false), row("cedar", HAND.cedarR2Thru9, basis, false), row("elm", NO_CARD, basis, false)],
        ],
        basis,
        eighteen(true, false),
      );
      expect(names(rows), basis).toEqual([ELM, ALDER, CEDAR]);
      expect(rows.map((r) => r.ranked), basis).toEqual([true, true, true]);
      expect(pairTotalPlaces(rows, basis), basis).toEqual([1, 2, 3]);
      expect(rows[0].rounds, basis).toEqual([basis === "stableford" ? 39 : basis === "gross" ? 73 : 69, null]);
    }
  });

  it("CONTROL (d): with every card in, the closed flags change nothing", () => {
    // By hand: gross Elm +8, Alder +17, Cedar +40; net Alder -1, Elm 0, Cedar +8; Stableford Alder 73, Elm 72, Cedar 64.
    const expected: Record<WeekBasis, string[]> = {
      gross: [ELM, ALDER, CEDAR],
      net: [ALDER, ELM, CEDAR],
      stableford: [ALDER, ELM, CEDAR],
    };
    for (const basis of BASES) {
      const rounds = [
        [row("alder", HAND.alderR1, basis, true), row("cedar", HAND.cedar, basis, true), row("elm", HAND.elmR1, basis, true)],
        [row("alder", HAND.alderR2, basis, true), row("cedar", HAND.cedar, basis, true), row("elm", HAND.elmR2, basis, true)],
      ];
      const closed = pairTotals(rounds, basis, eighteen(true, true));
      expect(names(closed), basis).toEqual(expected[basis]);
      expect(pairTotalPlaces(closed, basis), basis).toEqual([1, 2, 3]);
      expect(pairTotals(rounds, basis, eighteen(false, false)), basis).toEqual(closed);
    }
  });

  it("a closed flag for every round is required to match the rounds", () => {
    expect(() => pairTotals([[], []], "net", eighteen(true))).toThrow(/2 rounds but 1 closed/);
  });
});

describe("FA3: the event's totals pass the closed rounds (one rule, one place)", () => {
  it("eventPairTotals hands pairTotals each round's closedAt (through `pairRoundStatus`, FA3b)", () => {
    expect(readSource("src/lib/services/pair-totals.ts")).toMatch(
      /pairTotals\(\s*perRound,\s*basis,\s*rounds\.map\(pairRoundStatus\),?\s*\)/,
    );
    expect(pairRoundStatus({ closedAt: new Date(0), holes: 18 }).closed).toBe(true);
    expect(pairRoundStatus({ closedAt: null, holes: 18 }).closed).toBe(false);
  });

  it("the totals table and the final report place on the one numbering, which reads `ranked`", () => {
    expect(readSource("src/lib/domain/pair-totals.ts")).toMatch(/export function pairTotalPlaces[\s\S]*r\.played > 0 && r\.ranked/);
    expect(readSource("src/lib/services/event-report.ts")).toMatch(/pairTotalPlaces\(totals\.rows, teamBasis\)/);
    expect(readSource("src/components/TeamLeaderboard.tsx")).toMatch(/pairTotalPlaces\(rows, basis\)/);
  });
});
