import { describe, it, expect } from "vitest";
import { seriesStandings, DEFAULT_POINTS_TABLE, type EventFinish, type SeriesConfig } from "../domain/series";

/**
 * THE ORDER OF MERIT, WORKED BY HAND (row 5, "matrix gap M").
 *
 * `matrix-series-standings.test.ts` already holds a three-round cell with ties and checks totals by invariants. This file adds
 * what that one lacks: whole figures added on paper for the DEFAULT table and a TYPED one across 3, 6 and 12 events with
 * best-of 0, 3 and 5; the countback worked for three players; the zero-point finish that must never feed it; a player beyond
 * the table; and every entry order of the level players. Nothing here calls a helper the code uses: each expected number is a
 * literal added by hand from the table, and the one shared-place rule is the Terms' (level players take the average of the
 * places they fill, and the next player is placed after them: 1, 2, 2, 4).
 *
 * Players are invented (`zz-` names); no expectation reads a name.
 */

const TYPED = [10, 6, 3, 1];
const cfg = (pointsTable: number[], bestOf = 0, minEvents = 0): SeriesConfig => ({ pointsTable, bestOf, minEvents });
const ev = (id: string, order: Array<[string, number]>): EventFinish => ({
  eventId: id,
  eventName: `zz-event-${id}`,
  finishers: order.map(([memberId, rank]) => ({ memberId, name: `zz-${memberId}`, rank, standIn: false })),
});
const permutations = <T,>(xs: T[]): T[][] =>
  xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
const table = (rows: ReturnType<typeof seriesStandings>) => rows.map((r) => [r.memberId, r.total, r.position]);

describe("the order of merit: totals added on paper", () => {
  // One golfer, finishing 1st, 2nd, 3rd, 4th and round again. Default table starts 100, 80, 65, 55; typed is 10, 6, 3, 1.
  const season = (n: number) => Array.from({ length: n }, (_, k) => ev(`e${k + 1}`, [["a", (k % 4) + 1]]));
  // [events, bestOf] -> [default total, typed total]
  const cases: Array<[number, number, number, number]> = [
    // 3 events: 1st, 2nd, 3rd = 100+80+65 = 245 ; 10+6+3 = 19. Best 0, 3 and 5 all count all three.
    [3, 0, 245, 19],
    [3, 3, 245, 19],
    [3, 5, 245, 19],
    // 6 events: 100,80,65,55,100,80 = 480 ; 10,6,3,1,10,6 = 36.
    // best 3: 100+100+80 = 280 ; 10+10+6 = 26.  best 5: drop the 55 -> 425 ; drop the 1 -> 35.
    [6, 0, 480, 36],
    [6, 3, 280, 26],
    [6, 5, 425, 35],
    // 12 events: three of each of 100,80,65,55 = 900 ; three of each of 10,6,3,1 = 60.
    // best 3: 300 ; 30.  best 5: 100x3 + 80x2 = 460 ; 10x3 + 6x2 = 42.
    [12, 0, 900, 60],
    [12, 3, 300, 30],
    [12, 5, 460, 42],
  ];
  for (const [n, bestOf, wantDefault, wantTyped] of cases) {
    it(`${n} events, best of ${bestOf}: default table ${wantDefault}, typed table ${wantTyped}`, () => {
      const d = seriesStandings(season(n), cfg(DEFAULT_POINTS_TABLE, bestOf));
      const t = seriesStandings(season(n), cfg(TYPED, bestOf));
      expect(d[0].total).toBe(wantDefault);
      expect(t[0].total).toBe(wantTyped);
      // The dropped results are listed, and exactly (played - N) of them when N is smaller than played.
      const dropped = d[0].entries.filter((e) => !e.counted).length;
      expect(dropped).toBe(bestOf > 0 && bestOf < n ? n - bestOf : 0);
      expect(d[0].played).toBe(n);
    });
  }

  it("CONTROL: one event, no ties, gives the table's own figures in order, positions 1 to 4", () => {
    const rows = seriesStandings([ev("e1", [["w", 1], ["x", 2], ["y", 3], ["z", 4]])], cfg(DEFAULT_POINTS_TABLE));
    expect(table(rows)).toEqual([["w", 100, 1], ["x", 80, 2], ["y", 65, 3], ["z", 55, 4]]);
  });
});

describe("the order of merit: a shared place, by hand", () => {
  it("two level on 2nd each take (80 + 65) / 2 = 72.5 and the next player is 4th, paid 55", () => {
    const rows = seriesStandings([ev("e1", [["w", 1], ["x", 2], ["y", 2], ["z", 4]])], cfg(DEFAULT_POINTS_TABLE));
    expect(table(rows)).toEqual([["w", 100, 1], ["x", 72.5, 2], ["y", 72.5, 2], ["z", 55, 4]]);
  });

  it("three level on 2nd share (80 + 65 + 55) / 3 = 200/3 each; the next is 5th, paid 50", () => {
    const rows = seriesStandings([ev("e1", [["w", 1], ["x", 2], ["y", 2], ["z", 2], ["v", 5]])], cfg(DEFAULT_POINTS_TABLE));
    for (const id of ["x", "y", "z"]) expect(rows.find((r) => r.memberId === id)!.total).toBeCloseTo(200 / 3, 9);
    expect(rows.find((r) => r.memberId === "v")!.total).toBe(50);
    expect(rows.map((r) => r.position)).toEqual([1, 2, 2, 2, 5]);
  });
});

describe("the order of merit: the countback, worked for three players", () => {
  // Table [10, 6, 4, 2]. Three events.
  //   e1: p 1st (10), q 2nd (6), r 3rd (4)      e2: p 4th (2), q 2nd (6), r 3rd (4)      e3: r 3rd alone (4)
  //   p = 10 + 2 = 12 ; q = 6 + 6 = 12 ; r = 4 + 4 + 4 = 12. All level on 12.
  // The countback: most wins first (p has one) -> p ahead of both.  Then most seconds (q has two, r none) -> q ahead of r.
  const events = (): EventFinish[] => [
    ev("e1", [["p", 1], ["q", 2], ["r", 3]]),
    ev("e2", [["q", 2], ["r", 3], ["p", 4]]),
    ev("e3", [["r", 3]]),
  ];
  it("level on 12: p (a win) 1st, q (two seconds) 2nd, r 3rd, none sharing", () => {
    const rows = seriesStandings(events(), cfg([10, 6, 4, 2]));
    expect(table(rows)).toEqual([["p", 12, 1], ["q", 12, 2], ["r", 12, 3]]);
  });

  it("every order of the three players in every event, and of the events, gives the same table", () => {
    const base = events();
    for (const evOrder of permutations(base)) {
      for (const flip of [false, true]) {
        const shuffled = evOrder.map((e) => ({ ...e, finishers: flip ? [...e.finishers].reverse() : e.finishers }));
        expect(table(seriesStandings(shuffled, cfg([10, 6, 4, 2])))).toEqual([["p", 12, 1], ["q", 12, 2], ["r", 12, 3]]);
      }
    }
  });

  it("no expectation depends on a name: the same season under reversed names gives the same places", () => {
    const rename = (e: EventFinish): EventFinish => ({
      ...e,
      finishers: e.finishers.map((f) => ({ ...f, name: { p: "zz-zulu", q: "zz-mike", r: "zz-alpha" }[f.memberId]! })),
    });
    const rows = seriesStandings(events().map(rename), cfg([10, 6, 4, 2]));
    expect(rows.map((r) => [r.memberId, r.position])).toEqual([["p", 1], ["q", 2], ["r", 3]]);
  });
});

describe("the order of merit: results that score nothing", () => {
  it("a zero-point finish never feeds the countback: a 25th place beside a win leaves the player level with a lone win", () => {
    // Typed table has four places; 25th scores 0. x: 1st and 25th = 10 ; y: 1st only = 10. Level on points and on every
    // scoring finish, so they SHARE 1st; had the 25th fed the countback x would have been split from y.
    const rows = seriesStandings(
      [ev("e1", [["x", 1], ["y", 25]]), ev("e2", [["y", 1], ["x", 25]])],
      cfg(TYPED),
    );
    // x: 10 + 0, y: 0 + 10 (both finishes [1]) -> level.
    expect(table(rows).map(([, t, p]) => [t, p])).toEqual([[10, 1], [10, 1]]);
    expect(rows.every((r) => r.finishes.length === 1 && r.finishes[0] === 1)).toBe(true);
  });

  it("a dropped result never feeds the countback either: best 1 of 2 keeps the win and forgets the 4th", () => {
    const rows = seriesStandings([ev("e1", [["x", 1]]), ev("e2", [["x", 4]])], cfg(TYPED, 1));
    expect(rows[0].total).toBe(10);
    expect(rows[0].finishes).toEqual([1]);
  });

  it("a player with fewer results than N counts every one of them", () => {
    const rows = seriesStandings([ev("e1", [["x", 2]]), ev("e2", [["x", 3]])], cfg(TYPED, 5));
    expect(rows[0].total).toBe(9); // 6 + 3
    expect(rows[0].entries.every((e) => e.counted)).toBe(true);
  });

  it("a player beyond the table's last place scores 0 and is still listed, after those who scored", () => {
    const rows = seriesStandings([ev("e1", [["a", 1], ["b", 2], ["c", 3], ["d", 4], ["e", 5]])], cfg(TYPED));
    expect(table(rows)).toEqual([["a", 10, 1], ["b", 6, 2], ["c", 3, 3], ["d", 1, 4], ["e", 0, 5]]);
  });
});

describe("the order of merit: level on the total and on every finish", () => {
  it("two such players SHARE the place whatever their names or entry order, and the next is placed after both", () => {
    // e1: w 1st, then a and b level 2nd (72.5 each on the default table), c 4th (55). Total a = b = 72.5, finishes [2].
    const base = [["w", 1], ["a", 2], ["b", 2], ["c", 4]] as Array<[string, number]>;
    for (const order of permutations(base)) {
      for (const names of [["zz-aa", "zz-zz"], ["zz-zz", "zz-aa"]]) {
        const e: EventFinish = {
          eventId: "e1",
          eventName: "zz-event-e1",
          finishers: order.map(([memberId, rank]) => ({
            memberId,
            name: memberId === "a" ? names[0] : memberId === "b" ? names[1] : `zz-${memberId}`,
            rank,
            standIn: false,
          })),
        };
        const rows = seriesStandings([e], cfg(DEFAULT_POINTS_TABLE));
        expect(rows.map((r) => r.position)).toEqual([1, 2, 2, 4]);
        expect(rows.map((r) => r.total)).toEqual([100, 72.5, 72.5, 55]);
      }
    }
  });
});
