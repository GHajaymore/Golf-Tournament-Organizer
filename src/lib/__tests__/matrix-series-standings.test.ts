import { describe, it, expect } from "vitest";
import { seriesStandings, DEFAULT_POINTS_TABLE, type EventFinish, type SeriesConfig, type SeriesStanding } from "../domain/series";

/**
 * THE SEASON TABLE ACROSS A SEASON (matrix gap cell: seriesStandings).
 *
 * `matrix-league-points.test.ts` proves the order of merit on two rounds. This cell runs THREE rounds with ties in two of them,
 * and asserts what a season must satisfy whatever the code does inside:
 *   - a round pays out exactly what the places it fills are worth (the first n places of the club's table, ties or not);
 *   - a season's pay-out is the sum of its rounds' pay-outs (nothing invented, nothing lost) when every result counts;
 *   - best-N drops exactly (played - N) results per member, the dropped ones kept and marked;
 *   - the number of rows is the number of DIFFERENT members who finished (a stand-in who only stood in has none), the number
 *     of entries the number of results given, the number ranked the number who met the minimum;
 *   - level on points AND on every finish shares a position and the next member takes the place they are due (1, 2, 2, 4).
 * Every figure is worked by hand below from the table [100, 80, 65, 55, 50, 45]: tied players share the average of the places
 * they fill. Skins-pot cells wait for the money PR and are not here.
 */

const TABLE = [100, 80, 65, 55, 50, 45];
const cfg = (o: Partial<SeriesConfig> = {}): SeriesConfig => ({ pointsTable: TABLE, bestOf: 0, minEvents: 0, ...o });
const ev = (id: string, order: Array<[string, number]>, standIns: string[] = []): EventFinish => ({
  eventId: id,
  eventName: `zz-round-${id}`,
  finishers: order.map(([memberId, rank]) => ({ memberId, name: memberId, rank, standIn: standIns.includes(memberId) })),
});
const row = (rows: SeriesStanding[], id: string) => rows.find((r) => r.memberId === id)!;
const shape = (rows: SeriesStanding[]) => rows.map((r) => [r.memberId, r.total, r.position]);

// Round 1: ann 1st, bea 2nd, cal 3rd, dee 4th                         -> 100, 80, 65, 55          (300 = places 1-4)
// Round 2: bea 1st, ann 2nd, dee and cal tied 3rd, eli 5th
//          tied 3rd fill places 3 and 4: (65 + 55) / 2 = 60 each     -> 100, 80, 60, 60, 50      (350 = places 1-5)
// Round 3: cal 1st, dee and ann tied 2nd, bea 4th
//          tied 2nd fill places 2 and 3: (80 + 65) / 2 = 72.5 each   -> 100, 72.5, 72.5, 55      (300 = places 1-4)
const R1 = ev("1", [["ann", 1], ["bea", 2], ["cal", 3], ["dee", 4]]);
const R2 = ev("2", [["bea", 1], ["ann", 2], ["dee", 3], ["cal", 3], ["eli", 5]]);
const R3 = ev("3", [["cal", 1], ["dee", 2], ["ann", 2], ["bea", 4]]);
const SEASON = [R1, R2, R3];
// Season, every result counted:
//   ann 100 + 80 + 72.5 = 252.5     bea 80 + 100 + 55 = 235     cal 65 + 60 + 100 = 225
//   dee 55 + 60 + 72.5 = 187.5      eli 50 (one round)          total 950 = 300 + 350 + 300

describe("seriesStandings across three rounds with ties in two of them", () => {
  it("each round pays exactly the places it fills, and the season pays the sum of its rounds", () => {
    expect(seriesStandings([R1], cfg()).reduce((n, r) => n + r.total, 0)).toBe(300);
    expect(seriesStandings([R2], cfg()).reduce((n, r) => n + r.total, 0)).toBe(350);
    expect(seriesStandings([R3], cfg()).reduce((n, r) => n + r.total, 0)).toBe(300);
    expect(seriesStandings(SEASON, cfg()).reduce((n, r) => n + r.total, 0)).toBe(950);
  });

  it("the table: ann 252.5, bea 235, cal 225, dee 187.5, eli 50, positions 1 to 5", () => {
    expect(shape(seriesStandings(SEASON, cfg()))).toEqual([
      ["ann", 252.5, 1],
      ["bea", 235, 2],
      ["cal", 225, 3],
      ["dee", 187.5, 4],
      ["eli", 50, 5],
    ]);
  });

  it("counts what there should be: five members, thirteen results, each member's rounds as played", () => {
    const s = seriesStandings(SEASON, cfg());
    // distinct members across the three rounds: ann bea cal dee eli = 5; results given = 4 + 5 + 4 = 13
    expect(s).toHaveLength(5);
    expect(s.reduce((n, r) => n + r.entries.length, 0)).toBe(13);
    expect(s.map((r) => [r.memberId, r.played, r.entries.length])).toEqual([
      ["ann", 3, 3], ["bea", 3, 3], ["cal", 3, 3], ["dee", 3, 3], ["eli", 1, 1],
    ]);
    // each round shows up once for each member who finished in it
    for (const e of SEASON) expect(s.filter((r) => r.entries.some((x) => x.eventId === e.eventId))).toHaveLength(e.finishers.length);
  });

  it("each result carries the points of its round: dee's tie in round 2 is 60, in round 3 is 72.5", () => {
    const dee = row(seriesStandings(SEASON, cfg()), "dee");
    expect(dee.entries.map((e) => [e.eventId, e.rank, e.points])).toEqual([["1", 4, 55], ["2", 3, 60], ["3", 2, 72.5]]);
  });

  it("finishes are best first, the countback record: ann [1, 2, 2], cal [1, 3, 3]", () => {
    const s = seriesStandings(SEASON, cfg());
    expect(row(s, "ann").finishes).toEqual([1, 2, 2]);
    expect(row(s, "cal").finishes).toEqual([1, 3, 3]);
    expect(row(s, "eli").finishes).toEqual([5]);
  });

  it("does not depend on the order the rounds are listed in", () => {
    const fwd = seriesStandings(SEASON, cfg());
    const back = seriesStandings([R3, R2, R1], cfg());
    expect(shape(back)).toEqual(shape(fwd));
  });

  it("does not change the rounds it is given", () => {
    const before = JSON.stringify(SEASON);
    seriesStandings(SEASON, cfg({ bestOf: 2, minEvents: 2 }));
    expect(JSON.stringify(SEASON)).toBe(before);
  });
});

describe("seriesStandings: best N of M, the minimum, and ties on the table", () => {
  // Best 2 of 3: ann keeps 100 and 80 (drops 72.5) = 180; bea keeps 100 and 80 (drops 55) = 180;
  // cal keeps 100 and 65 (drops 60) = 165; dee keeps 72.5 and 60 (drops 55) = 132.5; eli 50.
  // ann and bea are level on 180 and the countback reads only the COUNTING finishes (golf ruling 7 Dec 2026): ann's 72.5 and
  // bea's 55 are dropped and decide nothing, so both read [1,2] - level, and they SHARE 1st (cal is then 3rd).
  it("best 2 of 3 keeps each member's two best and the level pair share the place on their counting finishes", () => {
    const s = seriesStandings(SEASON, cfg({ bestOf: 2 }));
    expect(shape(s)).toEqual([
      ["ann", 180, 1],
      ["bea", 180, 1],
      ["cal", 165, 3],
      ["dee", 132.5, 4],
      ["eli", 50, 5],
    ]);
  });

  it("drops exactly played minus N results per member, keeps them listed, and a bigger N drops none", () => {
    const s = seriesStandings(SEASON, cfg({ bestOf: 2 }));
    for (const r of s) {
      expect(r.entries.filter((e) => !e.counted)).toHaveLength(Math.max(0, r.played - 2));
      expect(r.entries).toHaveLength(r.played);
    }
    expect(row(s, "ann").entries.find((e) => !e.counted)!.points).toBe(72.5);
    expect(row(s, "bea").entries.find((e) => !e.counted)!.points).toBe(55);
    const all = seriesStandings(SEASON, cfg({ bestOf: 5 }));
    expect(all.flatMap((r) => r.entries).every((e) => e.counted)).toBe(true);
    expect(shape(all)).toEqual(shape(seriesStandings(SEASON, cfg())));
  });

  it("a minimum of 3 ranks four members and leaves eli shown last with no position", () => {
    const s = seriesStandings(SEASON, cfg({ minEvents: 3 }));
    expect(s).toHaveLength(5);
    expect(s.filter((r) => r.position !== null)).toHaveLength(4);
    expect(s.map((r) => r.position)).toEqual([1, 2, 3, 4, null]);
    expect(s[4].memberId).toBe("eli");
    expect(s[4].total).toBe(50);
  });

  it("members level on points and on every finish share a position, and the next takes the place due (1, 2, 2, 4)", () => {
    // One round: ann 1st (100), bea and cal tied 2nd (80 + 65) / 2 = 72.5 each with finishes [2] each, dee 4th (55).
    const s = seriesStandings([ev("t", [["ann", 1], ["bea", 2], ["cal", 2], ["dee", 4]])], cfg());
    expect(shape(s)).toEqual([["ann", 100, 1], ["bea", 72.5, 2], ["cal", 72.5, 2], ["dee", 55, 4]]);
  });

  it("level on points, the win decides, not the alphabet: zoe (a win and a 4th) is ahead of amy (a 2nd and a 3rd)", () => {
    // Table [10, 5, 5, 0]. Round 1: zoe 1st = 10, amy 2nd = 5. Round 2: w1 and w2 take 1st and 2nd, amy 3rd = 5, zoe 4th = 0.
    // zoe 10 [1,4]; amy 10 [2,3]. Level on 10; zoe has the win (place 1: one against none) so zoe ranks first. A by-name
    // tie-break would put amy first.
    const r1 = ev("1", [["zoe", 1], ["amy", 2]]);
    const r2 = ev("2", [["w1", 1], ["w2", 2], ["amy", 3], ["zoe", 4]]);
    const s = seriesStandings([r1, r2], cfg({ pointsTable: [10, 5, 5, 0] }));
    expect(row(s, "zoe").total).toBe(10);
    expect(row(s, "amy").total).toBe(10);
    expect(s.findIndex((r) => r.memberId === "zoe")).toBeLessThan(s.findIndex((r) => r.memberId === "amy"));
    expect(row(s, "zoe").position).toBeLessThan(row(s, "amy").position!);
  });

  it("level on points with different finishes do not share: more wins ranks ahead", () => {
    // Round A: fay 1st (100), gus 2nd (80), hal 3rd (65). Round B: hal 1st (100), gus 2nd (80), fay 3rd (65).
    // fay 165 [1,3] and hal 165 [1,3] share 1st; gus 160 [2,2] is 3rd.
    const a = ev("a", [["fay", 1], ["gus", 2], ["hal", 3]]);
    const b = ev("b", [["hal", 1], ["gus", 2], ["fay", 3]]);
    expect(shape(seriesStandings([a, b], cfg()))).toEqual([["fay", 165, 1], ["hal", 165, 1], ["gus", 160, 3]]);
    // Totals decide first, finishes second. Best 1 of 2: ivy (2nd twice) keeps 80; kim keeps 100; lou keeps 100.
    const c = ev("c", [["ivy", 2], ["kim", 3], ["lou", 1]]);
    const d = ev("d", [["kim", 1], ["ivy", 2], ["lou", 3]]);
    const s = seriesStandings([c, d], cfg({ bestOf: 1 }));
    // Best 1 keeps one result each: kim [1] and lou [1] (a win) are level on 100 and on finishes, so share 1st; ivy [2] is 3rd (two ahead of her).
    expect(shape(s)).toEqual([["kim", 100, 1], ["lou", 100, 1], ["ivy", 80, 3]]);
  });
});

describe("seriesStandings: a guest who stood in, and those who did not return", () => {
  it("a stand-in tied with a member takes nothing from them: the member takes the whole place (B46)", () => {
    // cal 1st, gus (stand-in) and ann tied 2nd, bea 4th. Among members: cal 1st = 100, ann 2nd = 80 (whole), bea 3rd = 65.
    const s = seriesStandings([ev("s", [["cal", 1], ["gus", 2], ["ann", 2], ["bea", 4]], ["gus"])], cfg());
    expect(shape(s)).toEqual([["cal", 100, 1], ["ann", 80, 2], ["bea", 65, 3]]);
  });

  it("members tied with each other beside a stand-in still split: ann and bea 72.5, dee 4th = 55", () => {
    // cal 1st, gus (stand-in), ann, bea all 2nd, dee 5th. Members: cal 1, ann and bea tied 2nd, dee 4th among four.
    const s = seriesStandings([ev("s", [["cal", 1], ["gus", 2], ["ann", 2], ["bea", 2], ["dee", 5]], ["gus"])], cfg());
    expect(row(s, "ann").total).toBe(72.5);
    expect(row(s, "bea").total).toBe(72.5);
    expect(row(s, "dee").total).toBe(55);
    expect(s.reduce((n, r) => n + r.total, 0)).toBe(300);
  });

  it("a member who was a stand-in in one round only has a row for the round they scored", () => {
    // gus stands in round 1 (no points), plays round 2 as a member (2nd = 80). Rows: ann, bea, gus = 3, gus with ONE entry.
    const r1 = ev("1", [["ann", 1], ["gus", 2], ["bea", 3]], ["gus"]);
    const r2 = ev("2", [["ann", 1], ["gus", 2], ["bea", 3]]);
    const s = seriesStandings([r1, r2], cfg());
    expect(s).toHaveLength(3);
    expect(row(s, "gus").entries).toHaveLength(1);
    expect(row(s, "gus").total).toBe(80);
    // round 1: ann 100, bea 80 (2nd among members); round 2: ann 100, gus 80, bea 65
    expect(row(s, "ann").total).toBe(200);
    expect(row(s, "bea").total).toBe(145);
  });

  it("two players who did not return share no rank and score nothing; the others are paid from the top", () => {
    const s = seriesStandings([ev("n", [["ann", 1], ["bea", 2], ["zed", 0], ["yan", 0]])], cfg());
    expect(row(s, "zed").total).toBe(0);
    expect(row(s, "yan").total).toBe(0);
    expect(row(s, "ann").total).toBe(100);
    expect(row(s, "bea").total).toBe(80);
  });
});

describe("seriesStandings: a second route to the points, over many generated seasons", () => {
  // Worked by laying the finishers out in order and giving the n-th in line the n-th place of the table, then letting
  // everybody tied on a rank take the mean of their slots. The code averages a run of the table from a rank; this never does.
  const slots = (table: number[], ranks: number[]) => {
    const order = ranks.map((r, i) => ({ r, i })).sort((a, b) => a.r - b.r || a.i - b.i);
    const slotOf = order.map((_, n) => table[n] ?? 0);
    return ranks.map((r) => {
      const mine = order.map((o, n) => (o.r === r ? slotOf[n] : null)).filter((v): v is number => v !== null);
      return mine.reduce((a, b) => a + b, 0) / mine.length;
    });
  };

  it("any season of 3 to 5 rounds: every member's total is the sum of their rounds, and the pay-out is the places' worth", () => {
    let seed = 4242;
    const rnd = (k: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % k;
    };
    for (let i = 0; i < 150; i += 1) {
      const rounds = 3 + rnd(3);
      const pool = ["a", "b", "c", "d", "e", "f"];
      const events: EventFinish[] = [];
      const expectTotal = new Map<string, number>();
      let paid = 0;
      for (let r = 0; r < rounds; r += 1) {
        const n = 2 + rnd(5);
        const who = pool.slice().sort(() => rnd(3) - 1).slice(0, n);
        const scores = who.map(() => rnd(4));
        const ranks = scores.map((s) => 1 + scores.filter((o) => o < s).length);
        events.push(ev(`g${r}`, who.map((id, k) => [id, ranks[k]] as [string, number])));
        const pts = slots(TABLE, ranks);
        who.forEach((id, k) => expectTotal.set(id, (expectTotal.get(id) ?? 0) + pts[k]));
        paid += TABLE.slice(0, n).reduce((a, b) => a + b, 0);
      }
      const s = seriesStandings(events, cfg());
      const label = JSON.stringify(events.map((e) => e.finishers.map((f) => f.memberId + f.rank)));
      expect(s, label).toHaveLength(expectTotal.size);
      for (const r of s) expect(r.total, label + r.memberId).toBeCloseTo(expectTotal.get(r.memberId)!, 9);
      expect(s.reduce((a, r) => a + r.total, 0), label).toBeCloseTo(paid, 9);
      // positions: the first is 1, never skips backwards, and each is no later than its place in the list
      expect(s[0].position).toBe(1);
      s.forEach((r, k) => expect(r.position!).toBeLessThanOrEqual(k + 1));
      for (let k = 1; k < s.length; k += 1) expect(s[k].total).toBeLessThanOrEqual(s[k - 1].total + 1e-9);
    }
  });
});

describe("seriesStandings: equal totals share a place whatever order the results are added in", () => {
  // The table is the default one, times ten. A shared place pays a fraction, so the same results added in another order
  // end in different float digits; the place must not follow those digits.
  const TEN = DEFAULT_POINTS_TABLE.map((p) => p * 10);
  const tenCfg = (o: Partial<SeriesConfig> = {}): SeriesConfig => ({ pointsTable: TEN, bestOf: 0, minEvents: 0, ...o });
  const group = (id: string, n: number, first: string, rank = 1): Array<[string, number]> =>
    Array.from({ length: n }, (_, k) => [k === 0 ? first : `${id}-f${k}`, rank] as [string, number]);

  it("a seven-way tie for 1st, a win and a six-way tie for 1st total 95750/42 in any order: both members share 1st", () => {
    // Worked by hand: (100+80+65+55+50+45+40)*10/7 + 1000 + (100+80+65+55+50+45)*10/6 = 4350/7 + 1000 + 3950/6 = 95750/42.
    const X = (m: string, id: string) => ev(id, group(id, 7, m));
    const Y = (m: string, id: string) => ev(id, [[m, 1], [`${id}-o`, 2]]);
    const Z = (m: string, id: string) => ev(id, group(id, 6, m));
    // zed is listed X, Y, Z; yan is listed X, Z, Y: the same three results added in a different order.
    const list = [X("zed", "x1"), Y("zed", "y1"), Z("zed", "z1"), X("yan", "x2"), Z("yan", "z2"), Y("yan", "y2")];
    for (const events of [list, [...list].reverse()]) {
      const rows = seriesStandings(events, tenCfg());
      expect(row(rows, "zed").position).toBe(1);
      expect(row(rows, "yan").position).toBe(1);
      expect(row(rows, "zed").total).toBeCloseTo(95750 / 42, 9);
      expect(row(rows, "yan").total).toBeCloseTo(95750 / 42, 9);
    }
  });

  it("over seeded seasons (ties up to 9, 20 to 40 results) shuffling the listing never moves any member's place", () => {
    let seed = 20261207;
    const rnd = (k: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor(seed / 65536) % k;
    };
    const shuffled = <T,>(xs: T[]): T[] => {
      const a = [...xs];
      for (let i = a.length - 1; i > 0; i -= 1) {
        const j = rnd(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    for (let season = 0; season < 1200; season += 1) {
      const members = Array.from({ length: 12 + rnd(13) }, (_, k) => `m${k}`);
      const half = 10 + rnd(11); // 10..20 events, twice over = 20..40 results for the twins
      const base: Array<Array<[string, number]>> = [];
      for (let e = 0; e < half; e += 1) {
        const order = shuffled(members);
        const finish: Array<[string, number]> = [];
        let next = 0;
        while (next < order.length) {
          const size = Math.min(order.length - next, 1 + rnd(9));
          for (let k = 0; k < size; k += 1) finish.push([order[next + k], next + 1]);
          next += size;
        }
        base.push(finish);
      }
      // The second copy swaps the twins m0 and m1 everywhere, so their results are the same set in a different order.
      const swapped = base.map((f) => f.map(([m, r]) => [m === "m0" ? "m1" : m === "m1" ? "m0" : m, r] as [string, number]));
      const events = [...base.map((f, i) => ev(`a${i}`, f)), ...swapped.map((f, i) => ev(`b${i}`, f))];
      const places = (list: EventFinish[]) => seriesStandings(list, tenCfg()).map((r) => [r.memberId, r.position] as const).sort();
      const want = places(events);
      expect(places(shuffled(events)), `season ${season}`).toEqual(want);
      expect(places([...events].reverse()), `season ${season}`).toEqual(want);
      const byId = Object.fromEntries(want);
      expect(byId["m0"], `twins, season ${season}`).toBe(byId["m1"]);
    }
  });
});
