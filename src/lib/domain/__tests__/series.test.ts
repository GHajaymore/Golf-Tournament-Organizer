import { describe, it, expect } from "vitest";
import {
  seriesStandings,
  pointsForRank,
  countback,
  sameTotal,
  describeTable,
  DEFAULT_POINTS_TABLE,
  type EventFinish,
  type SeriesConfig,
} from "../series";

const TABLE = [100, 80, 65, 55, 50];
const cfg = (over: Partial<SeriesConfig> = {}): SeriesConfig => ({
  pointsTable: TABLE,
  bestOf: 0,
  minEvents: 0,
  ...over,
});

const ev = (id: string, order: Array<[string, number]>): EventFinish => ({
  eventId: id,
  eventName: `Round ${id}`,
  finishers: order.map(([memberId, rank]) => ({ memberId, name: memberId.toUpperCase(), rank, standIn: false })),
});

const find = (rows: ReturnType<typeof seriesStandings>, id: string) =>
  rows.find((r) => r.memberId === id)!;

describe("points for a finishing position", () => {
  it("awards the table straight when nobody ties", () => {
    expect(pointsForRank(TABLE, 1, 1)).toBe(100);
    expect(pointsForRank(TABLE, 3, 1)).toBe(65);
  });

  it("splits what tied positions are collectively worth", () => {
    // Two tied for 2nd occupy 2nd and 3rd: (80 + 65) / 2 = 72.5 each. The pair
    // receives exactly what those two places were worth.
    expect(pointsForRank(TABLE, 2, 2)).toBe(72.5);
  });

  it("never invents points a congested event didn't allocate", () => {
    // Three tied for 1st take 1st, 2nd and 3rd between them. Awarding all three
    // 100 would let a messy event outscore a clean one.
    const each = pointsForRank(TABLE, 1, 3);
    expect(each * 3).toBe(100 + 80 + 65);
  });

  it("scores nothing past the end of the table", () => {
    expect(pointsForRank(TABLE, 99, 1)).toBe(0);
    // A tie straddling the end takes only what exists.
    expect(pointsForRank(TABLE, 5, 2)).toBe(50 / 2);
  });
});

describe("a season adds up", () => {
  const events = [
    ev("a", [["ann", 1], ["bob", 2], ["cal", 3]]),
    ev("b", [["bob", 1], ["ann", 2], ["cal", 3]]),
  ];

  it("aggregates one member across many events", () => {
    // The point of using Member and not Player: the same golfer entering two
    // rounds is two Player rows and must be one line here.
    const rows = seriesStandings(events, cfg());
    expect(rows).toHaveLength(3);
    expect(find(rows, "ann").total).toBe(180);
    expect(find(rows, "ann").played).toBe(2);
  });

  it("ranks by total and numbers the table", () => {
    const rows = seriesStandings(events, cfg());
    expect(rows[0].position).toBe(1);
    expect(rows[0].total).toBe(180);
    expect(rows[2].memberId).toBe("cal");
  });

  it("keeps every result, dropped or not, for the organizer to see", () => {
    const rows = seriesStandings(events, cfg());
    expect(find(rows, "ann").entries.map((e) => e.eventName)).toEqual(["Round a", "Round b"]);
  });

  it("handles a season with no events at all", () => {
    expect(seriesStandings([], cfg())).toEqual([]);
  });
});

describe("best N of M", () => {
  const four = [
    ev("1", [["ann", 1]]),
    ev("2", [["ann", 5]]),
    ev("3", [["ann", 2]]),
    ev("4", [["ann", 4]]),
  ];

  it("counts only the best results", () => {
    // 100 + 80 = 180, dropping the 55 and the 50.
    const rows = seriesStandings(four, cfg({ bestOf: 2 }));
    expect(find(rows, "ann").total).toBe(180);
  });

  it("marks what was dropped rather than hiding it", () => {
    const s = find(seriesStandings(four, cfg({ bestOf: 2 })), "ann");
    expect(s.entries.filter((e) => e.counted).map((e) => e.rank).sort()).toEqual([1, 2]);
    expect(s.entries.filter((e) => !e.counted)).toHaveLength(2);
    expect(s.played).toBe(4); // played is everything, not just what counted
  });

  it("counts everything when best-of is off", () => {
    expect(find(seriesStandings(four, cfg()), "ann").total).toBe(100 + 50 + 80 + 55);
  });

  it("does not penalise someone who played fewer than the best-of", () => {
    // Best 5 of a season where they only played twice is just their two.
    const rows = seriesStandings(four.slice(0, 2), cfg({ bestOf: 5 }));
    expect(find(rows, "ann").total).toBe(150);
    expect(find(rows, "ann").entries.every((e) => e.counted)).toBe(true);
  });
});

describe("a minimum number of events to qualify", () => {
  const events = [
    ev("a", [["ann", 1], ["bob", 2]]),
    ev("b", [["bob", 1]]),
    ev("c", [["bob", 1]]),
  ];

  it("leaves someone short of the minimum unranked", () => {
    // A player who turned up once and won should not top a season. Ann has 100
    // and Bob 260, but the rule matters even when it doesn't change the order.
    const rows = seriesStandings(events, cfg({ minEvents: 2 }));
    expect(find(rows, "ann").position).toBeNull();
    expect(find(rows, "bob").position).toBe(1);
  });

  it("still shows them, because hiding them looks like a bug to the player", () => {
    const rows = seriesStandings(events, cfg({ minEvents: 2 }));
    expect(rows.map((r) => r.memberId)).toContain("ann");
    expect(find(rows, "ann").total).toBe(100);
  });

  it("sorts the unqualified after everyone ranked", () => {
    const oneWin = [ev("a", [["solo", 1]]), ev("b", [["reg", 2]]), ev("c", [["reg", 2]])];
    const rows = seriesStandings(oneWin, cfg({ minEvents: 2 }));
    expect(rows[0].memberId).toBe("reg");
    expect(rows[rows.length - 1].memberId).toBe("solo");
  });

  it("ranks everyone when there is no minimum", () => {
    const rows = seriesStandings(events, cfg());
    expect(rows.every((r) => r.position !== null)).toBe(true);
  });
});

describe("ties in the season table", () => {
  it("separates equal totals on most wins", () => {
    // A table where a win-plus-a-poor-round exactly equals two middling ones:
    //   Ann  1st + 4th = 100 + 50 = 150
    //   Bob  2nd + 3rd =  90 + 60 = 150
    // Level on points, but Ann has the win, so Ann takes it.
    const table = [100, 90, 60, 50];
    const events = [
      ev("a", [["ann", 1], ["bob", 2]]),
      ev("b", [["bob", 3], ["ann", 4]]),
    ];
    const rows = seriesStandings(events, cfg({ pointsTable: table }));
    expect(find(rows, "ann").total).toBe(150);
    expect(find(rows, "bob").total).toBe(150);
    expect(rows[0].memberId).toBe("ann");
    expect(rows[0].position).toBe(1);
    expect(rows[1].position).toBe(2);
  });

  it("goes deeper when wins are level", () => {
    expect(countback([1, 3], [1, 4])).toBeLessThan(0); // a has a 3rd, b a 4th
    expect(countback([1, 2], [1, 2])).toBe(0);
    expect(countback([1, 1], [1, 2])).toBeLessThan(0);
  });

  it("shares a position when even the countback is level", () => {
    // Identical seasons should read as a genuine tie, not an arbitrary order.
    const events = [
      ev("a", [["ann", 1], ["bob", 1]]),
      ev("b", [["ann", 3], ["bob", 3]]),
    ];
    const rows = seriesStandings(events, cfg());
    expect(rows[0].total).toBe(rows[1].total);
    expect(rows[0].position).toBe(1);
    expect(rows[1].position).toBe(1);
  });
});

// Golf ruling 7 Dec 2026 (series countback): countback reads only the finishes that COUNT toward the total, those kept by
// best-of AND worth more than 0 points. A dropped round and a round that scored nothing decide nothing. Worked by hand
// from the default table (100, 80, 65, 55, 50, 45, 40, ... 8 for 20th).
describe("countback reads only the counting finishes", () => {
  it("A1: best of 2, a dropped 6th does not beat a member who never played a third round", () => {
    // Ann 1st (100), 5th (50), 6th (45): best 2 = 100 + 50 = 150, the 6th is dropped. Bea 1st, 5th = 150.
    // Level on 150 and on the counting finishes [1, 5], so they share 1st; Ann's dropped 6th decides nothing.
    const events = [
      ev("1", [["ann", 1]]), ev("2", [["bea", 1]]),
      ev("3", [["ann", 5]]), ev("4", [["bea", 5]]),
      ev("5", [["ann", 6]]),
    ];
    const rows = seriesStandings(events, cfg({ pointsTable: DEFAULT_POINTS_TABLE, bestOf: 2 }));
    expect(find(rows, "ann").total).toBe(150);
    expect(find(rows, "bea").total).toBe(150);
    expect(find(rows, "ann").position).toBe(1);
    expect(find(rows, "bea").position).toBe(1);
  });

  it("A2: a 25th place, past the 20-place table, scores 0 and decides nothing", () => {
    // Ann 1st (100) and 25th (0) = 100. Bea 1st = 100. Level, counting finishes [1] each: shared 1st.
    const events = [ev("1", [["ann", 1]]), ev("2", [["bea", 1]]), ev("3", [["ann", 25]])];
    const rows = seriesStandings(events, cfg({ pointsTable: DEFAULT_POINTS_TABLE }));
    expect(find(rows, "ann").total).toBe(100);
    expect(find(rows, "bea").total).toBe(100);
    expect(find(rows, "ann").position).toBe(1);
    expect(find(rows, "bea").position).toBe(1);
  });

  it("A3 (control): counting [1, 3] against counting [1, 4] on level totals, the 3rd is ahead", () => {
    // Table 100, 70, 60, 60: Ann 1st + 3rd = 160, Bea 1st + 4th = 160. Both finishes count, so the countback is read.
    const events = [
      ev("1", [["ann", 1]]), ev("2", [["bea", 1]]),
      ev("3", [["ann", 3]]), ev("4", [["bea", 4]]),
    ];
    const rows = seriesStandings(events, cfg({ pointsTable: [100, 70, 60, 60] }));
    expect(find(rows, "ann").total).toBe(160);
    expect(find(rows, "bea").total).toBe(160);
    expect(find(rows, "ann").position).toBe(1);
    expect(find(rows, "bea").position).toBe(2);
  });

  it("A4: a dropped result still shows in entries, marked not counted, and leaves only the countback", () => {
    const events = [ev("1", [["ann", 1]]), ev("2", [["ann", 5]]), ev("3", [["ann", 6]])];
    const ann = find(seriesStandings(events, cfg({ pointsTable: DEFAULT_POINTS_TABLE, bestOf: 2 })), "ann");
    expect(ann.entries.map((e) => [e.rank, e.counted])).toEqual([[1, true], [5, true], [6, false]]);
    expect(ann.played).toBe(3);
    expect(ann.finishes).toEqual([1, 5]);
  });
});

describe("best-of keeps the better place when two results score the same", () => {
  it("gives the same answer whichever order the rounds are listed in", () => {
    // Default table: 5th shared three ways = (50 + 45 + 40) / 3 = 45, the same as a clear 6th (45).
    // Ann: 1st (100), a three-way tie for 5th (45), 6th (45). Bea: 1st (100), 6th (45). Best of 2: both total 145.
    // Ann keeps the better place, so her counting finishes are [1, 5] against Bea's [1, 6]: Ann is 1st, Bea 2nd.
    const e1 = ev("1", [["ann", 1]]);
    const e2 = ev("2", [["bea", 1]]);
    const e3 = ev("3", [["ann", 5], ["x", 5], ["y", 5]]);
    const e4 = ev("4", [["ann", 6]]);
    const e5 = ev("5", [["bea", 6]]);
    const c = cfg({ pointsTable: DEFAULT_POINTS_TABLE, bestOf: 2 });
    for (const list of [[e1, e2, e3, e4, e5], [e1, e2, e4, e5, e3], [e5, e4, e3, e2, e1]]) {
      const rows = seriesStandings(list, c);
      expect(find(rows, "ann").total).toBe(145);
      expect(find(rows, "bea").total).toBe(145);
      expect(find(rows, "ann").finishes).toEqual([1, 5]);
      expect(find(rows, "ann").position).toBe(1);
      expect(find(rows, "bea").position).toBe(2);
    }
  });
});

describe("robustness", () => {
  it("uses the default table when none is configured", () => {
    const rows = seriesStandings([ev("a", [["ann", 1]])], cfg({ pointsTable: [] }));
    expect(find(rows, "ann").total).toBe(DEFAULT_POINTS_TABLE[0]);
  });

  it("shows the current roster name rather than a stale one", () => {
    const events: EventFinish[] = [
      { eventId: "a", eventName: "A", finishers: [{ memberId: "m", name: "Old Name", rank: 1, standIn: false }] },
      { eventId: "b", eventName: "B", finishers: [{ memberId: "m", name: "New Name", rank: 1, standIn: false }] },
    ];
    expect(seriesStandings(events, cfg())[0].name).toBe("New Name");
  });

  it("copes with an event nobody finished", () => {
    const rows = seriesStandings([ev("a", [["ann", 1]]), { eventId: "b", eventName: "B", finishers: [] }], cfg());
    expect(find(rows, "ann").played).toBe(1);
  });

  it("describes a table an organizer can check", () => {
    expect(describeTable(TABLE)).toBe("100, 80, 65… down to 50 for 5th");
    expect(describeTable([10, 5])).toBe("10, 5 points");
  });
});

describe("identical results listed in a different order share the place", () => {
  it("a season total does not depend on the order the thirds are added in", () => {
    // Default table. Three tied for 1st = (100 + 80 + 65) / 3, for 3rd = (65 + 55 + 50) / 3, for 4th = (55 + 50 + 45) / 3.
    // Ann meets them in the order 1st, 3rd, 4th; Bea in the order 4th, 3rd, 1st. Same three results, so the same total
    // (245 + 170 + 150) / 3 = 188.33333 and they SHARE the place. Added in those orders the raw sums differ in the last digit; the tolerance sees them equal.
    const tied = (id: string, who: string, rank: number) => ev(id, [[who, rank], [`x${id}`, rank], [`y${id}`, rank]]);
    const events = [tied("a1", "ann", 1), tied("b4", "bea", 4), tied("a3", "ann", 3), tied("b3", "bea", 3), tied("a4", "ann", 4), tied("b1", "bea", 1)];
    const rows = seriesStandings(events, cfg({ pointsTable: DEFAULT_POINTS_TABLE }));
    expect(sameTotal(find(rows, "ann").total, find(rows, "bea").total)).toBe(true);
    expect(find(rows, "ann").position).toBe(find(rows, "bea").position);
  });
});
