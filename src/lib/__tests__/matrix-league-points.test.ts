import { describe, it, expect } from "vitest";
import { meetingsIn, LEAGUE_POINTS_SYSTEMS, type PairingResult } from "../domain/league-meeting";
import { meetingPoints, pairingOf, pairingPoints } from "./pairing-card";
import { seriesStandings, pointsForRank, DEFAULT_POINTS_TABLE as DEFAULT, type EventFinish, type SeriesConfig } from "../domain/series";
import type { HoleResult } from "../domain/types";

/**
 * LEAGUE POINTS AND THE SEASON TABLE (foundation row M).
 *
 * `pairingPoints` / `meetingPoints` turn four-ball results into league points; `seriesStandings` turns finishing positions
 * into an order of merit. Every expectation is worked by hand in the comment above it, from Rule 3.2a (a match is won when
 * a side leads by more holes than remain; halves are the Terms' business) and from the table the club writes down, and is
 * typed in. Cards are "A", "B", "H" per hole and "." for a hole not played.
 *
 * FINDING F1 (was it.fails; fixed by N-S3, 11 Dec 2026, so the cases below are plain tests):
 *   F1  a Nassau segment that is NOT over scores nothing, as a match-system pairing of the same card does.
 */

/** How a league's holes are counted in every event not finished before 12 Dec 2026 (`leagueHolesRuleFor`). */
const NOW = "to-the-closeout";

const card = (s: string): HoleResult[] =>
  Array.from({ length: 18 }, (_, i) => {
    const c = s[i] ?? ".";
    return c === "A" || c === "B" || c === "H" ? c : null;
  });

describe("pairingPoints: the 'match' system, one point a pairing, a half when level", () => {
  // Worked: 18 holes, 7 pairs of AB (14 holes, 7-7) then AHHA = A 9, B 7, H 2: A 2 up after 18 (never more than 1 up
  // with a hole count to beat, so no closeout) -> A wins 2 UP.
  const AWINS = "ABABABABABABAB" + "AHHA";
  // Level: odd holes A, even holes B for 16 holes (8-8) and the last two halved: AS.
  const LEVEL = "ABABABABABABABAB" + "HH";

  it("a won match is 1-0, a lost 0-1, a halved 1/2-1/2", () => {
    expect(pairingPoints(card(AWINS), "match", NOW, false)).toEqual([1, 0]);
    expect(pairingPoints(card(AWINS.replaceAll("A", "x").replaceAll("B", "A").replaceAll("x", "B")), "match", NOW, false)).toEqual([0, 1]);
    expect(pairingPoints(card(LEVEL), "match", NOW, false)).toEqual([0.5, 0.5]);
  });

  it("a pairing not yet over is worth nothing to either side", () => {
    // 5 holes played, A 3 up with 13 to play: not over.
    expect(pairingPoints(card("AAAHH"), "match", NOW, false)).toEqual([0, 0]);
    expect(pairingPoints(card(""), "match", NOW, false)).toEqual([0, 0]);
  });

  it("closed out 3&2 on the 16th and then lost the 17th and 18th is still 3&2: the extra holes are not the match", () => {
    // A leads 3 after 16 with 2 to play: 3 > 2, over (Rule 3.2a(3)). Holes 17 and 18 B: nothing to do with it.
    const c = "AA" + "H".repeat(13) + "A" + "BB";
    // After 15: A 2 up, 3 to play, not over. After 16: A 3 up, 2 to play: 3 > 2, over, 3&2. Holes 17, 18 are B's and do not count.
    expect(pairingPoints(card(c), "match", NOW, false)).toEqual([1, 0]);
  });
});

describe("pairingPoints: 'holes-and-match' and 'holes', worked from a card with no closeout", () => {
  // AWINS: A 9, B 7, H 2, A wins 2 UP. Holes system: a point a hole, a half to each for a halved hole: A 9 + 1 = 10, B 7 + 1 = 8.
  const AWINS = "ABABABABABABAB" + "AHHA";
  const LEVEL = "ABABABABABABABAB" + "HH"; // A 8, B 8, H 2 -> 9 each; match halved

  it("holes: 10 - 8 on the won card, 9 - 9 on the level one", () => {
    expect(pairingPoints(card(AWINS), "holes", NOW, false)).toEqual([10, 8]);
    expect(pairingPoints(card(LEVEL), "holes", NOW, false)).toEqual([9, 9]);
  });

  it("holes-and-match with the default bonus 2: the winner adds 2, a halved match splits it", () => {
    expect(pairingPoints(card(AWINS), "holes-and-match", NOW, false)).toEqual([12, 8]); // 10 + 2, 8
    expect(pairingPoints(card(LEVEL), "holes-and-match", NOW, false)).toEqual([10, 10]); // 9 + 1, 9 + 1
  });

  it("the bonus is the club's to set: 5 for the win makes it 15 - 8", () => {
    expect(pairingPoints(card(AWINS), "holes-and-match", NOW, false, 5)).toEqual([15, 8]);
  });

  it("holes-and-match pays the holes while the match is still being played, the bonus only when it is over", () => {
    // 4 holes: A, A, B, H -> A 2, B 1, H 1: holes 2.5 - 1.5; not over (A 1 up, 14 to play): no bonus.
    expect(pairingPoints(card("AABH"), "holes-and-match", NOW, false)).toEqual([2.5, 1.5]);
  });
});

describe("pairingPoints: 'nassau' is three points a pairing over eighteen holes", () => {
  // AWINS by segment: front holes 1-9 ABABABABA = A 5, B 4 -> A. Back holes 10-18 BABABA + AHHA?? written out:
  //   holes 10-14 = B A B A B, holes 15-18 = A H H A  -> A 4, B 3, H 2 -> A. Eighteen: A 9, B 7 -> A. [3, 0].
  // LEVEL: front A; back holes 10-18 = B A B A B A B H H -> A 3, B 4 -> B; eighteen 8 - 8 -> halved. [1 + .5, 1 + .5] = [1.5, 1.5].
  it("a clean sweep is 3-0, and a front won and back lost with the eighteen halved is 1.5 each", () => {
    expect(pairingPoints(card("ABABABABABABAB" + "AHHA"), "nassau", NOW, false)).toEqual([3, 0]);
    expect(pairingPoints(card("ABABABABABABABAB" + "HH"), "nassau", NOW, false)).toEqual([1.5, 1.5]);
  });

  it("a nine-hole week is ONE point, not two or three for the same nine", () => {
    // Nine holes, A 5 - B 4: A wins the only nine. [1, 0]. Level nine (A 4 B 4 H 1): halved [.5, .5].
    expect(pairingPoints("ABABABABA".split("") as HoleResult[], "nassau", NOW, false)).toEqual([1, 0]);
    expect(pairingPoints("ABABABABH".split("") as HoleResult[], "nassau", NOW, false)).toEqual([0.5, 0.5]);
  });

  it("when all three segments are over the pairing is worth exactly 3 points, whoever wins them", () => {
    // Deterministic sweep over complete 18-hole cards: points always sum to 3.
    let seed = 7;
    for (let i = 0; i < 300; i += 1) {
      const c = Array.from({ length: 18 }, () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return (["A", "B", "H"] as const)[seed % 3];
      }) as HoleResult[];
      const [a, b] = pairingPoints(c, "nassau", NOW, false);
      expect(a + b, JSON.stringify(c)).toBe(3);
    }
  });

  // Golf Pro Example 1: holes 1-17 `AAAHHHHHH | BHHHHHHH`, hole 18 varied. Front A; eighteen A (closed out 2&1 on the 17th).
  it.each([
    ["A", [2.5, 0.5]], // back level 1-1 after 18: halved, half each
    ["B", [2, 1]], // back B 2 up: B
    ["H", [2, 1]], // back B 1 up after 18: B
  ] as const)("Example 1, hole 18 won by %s: %j", (last, expected) => {
    expect(pairingPoints(card("AAAHHHHHH" + "BHHHHHHH" + last), "nassau", NOW, false)).toEqual(expected);
  });

  // Golf Pro Example 2: holes 1-15 `AAAAHHHHH | HHHHHH`, the eighteen closed out 4&3 on the 15th. Front A 4 up.
  it.each([
    ["BBB", [2, 1]], // back: B 2 up with 1 to play after 17: B 2&1
    ["ABH", [2.5, 0.5]], // back level after 18: halved
    ["AAA", [3, 0]], // back: A 2&1
  ] as const)("Example 2, holes 16-18 `%s`: %j", (last, expected) => {
    expect(pairingPoints(card("AAAAHHHHH" + "HHHHHH" + last), "nassau", NOW, false)).toEqual(expected);
  });

  it("holes played after a segment's own closeout do not change the points (Rule 3.2a(3))", () => {
    // Front closed out 5&4 on the 5th (A wins 1-5): the front is A whatever holes 6-9 are. Back: A 9 up, eighteen A.
    const aBase = card("AAAAA" + "HHHH" + "AAAAAAAAA");
    const aFlip = card("AAAAA" + "BBBB" + "AAAAAAAAA");
    // Front A 5 up with 4 to play -> A both ways. Overall: 5 + 9 vs 0 / 4 -> A. Back A. [3, 0].
    expect(pairingPoints(aBase, "nassau", NOW, false)).toEqual([3, 0]);
    expect(pairingPoints(aFlip, "nassau", NOW, false)).toEqual([3, 0]);
  });

  // F1. A nine still being played is not a result: the 'match' system pays nothing for it, a Nassau segment is a match, and
  // Rule 3.2a(3) says it is won only when decided. Main scores the lead.
  it("F1: a back nine with a hole to play and a lead is pending, worth nothing yet (Example 1, hole 18 not played)", () => {
    // Front A, eighteen A (2&1 on the 17th), back B 1 up with hole 18 to play: pending. [2, 0], not [2, 1].
    expect(pairingPoints(card("AAAHHHHHH" + "BHHHHHHH"), "nassau", NOW, false)).toEqual([2, 0]);
  });
  it("F1: Example 2, back nine `HB.` (B 1 up, hole 18 unplayed) is pending: [2, 0]", () => {
    expect(pairingPoints(card("AAAAHHHHH" + "HHHHHH" + "HB."), "nassau", NOW, false)).toEqual([2, 0]);
  });
  it("F1: Example 2, holes 16-18 not played: the back nine is level with 3 to play, pending, not halved: [2, 0]", () => {
    expect(pairingPoints(card("AAAAHHHHH" + "HHHHHH"), "nassau", NOW, false)).toEqual([2, 0]);
  });
  it("F1: a front nine closed out 5&4 on the 5th pays the front only: [1, 0] (the eighteen has 13 to play and is not over)", () => {
    // Hand: A 5 up with 4 to play in the nine: 5 > 4, front over, A 1 point. Eighteen: 5 up with 13 to play, not over: nothing.
    // Back not played: nothing. The Rules answer [1, 0].
    expect(pairingPoints(card("AAAAA"), "nassau", NOW, false)).toEqual([1, 0]);
  });
});

describe("pairingPoints: every system, the invariants that hold for all", () => {
  const swap = (h: HoleResult): HoleResult => (h === "A" ? "B" : h === "B" ? "A" : h);
  const samples = ["ABABABABABABAB" + "AHHA", "ABABABABABABABAB" + "HH", "AAAAAAAAAA", "AAAHHHHHHBHHHHHHHB", "HHHHHHHHHHHHHHHHHH", "ABBA"];

  it("swapping the sides swaps the points, under every system", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      for (const s of samples) {
        const [a, b] = pairingPoints(card(s), system, NOW, false);
        const [a2, b2] = pairingPoints(card(s).map(swap), system, NOW, false);
        expect([a2, b2], `${system} ${s}`).toEqual([b, a]);
      }
    }
  });

  it("no system pays a negative or fractional-quarter point", () => {
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      for (const s of samples) {
        for (const p of pairingPoints(card(s), system, NOW, false)) {
          expect(p).toBeGreaterThanOrEqual(0);
          expect(p * 2 % 1).toBe(0);
        }
      }
    }
  });
});

describe("meetingPoints and meetingsIn: six pairings between two club teams", () => {
  const X = "club-x";
  const Y = "club-y";
  const won = card("ABABABABABABAB" + "AHHA"); // A wins 2 UP
  const lost = card("ABABABABABABAB" + "BHHB"); // A 7+0... B wins 2 UP
  const level = card("ABABABABABABABAB" + "HH");
  const p = (holes: HoleResult[], a = X, b = Y): PairingResult => pairingOf(a, b, holes);

  it("'match': X takes 3 wins, Y 2 wins, one halved: X 3.5, Y 2.5, six points up in all", () => {
    // X: 3 + 0 + 0.5 = 3.5. Y: 0 + 2 + 0.5 = 2.5. 3.5 + 2.5 = 6, one point a pairing.
    const m = meetingPoints([p(won), p(won), p(won), p(lost), p(lost), p(level)], "match", NOW, false);
    expect(m).toEqual([
      { teamId: X, points: 3.5 },
      { teamId: Y, points: 2.5 },
    ]);
  });

  it("a pairing whose sides are the other way round counts for the right club", () => {
    // Y's pair is on the A side and wins: Y 1, X 0.
    expect(meetingPoints([p(won, Y, X)], "match", NOW, false)).toEqual([
      { teamId: Y, points: 1 },
      { teamId: X, points: 0 },
    ]);
  });

  it("level meetings list the clubs in id order, and a pairing with no parent adds to nobody", () => {
    const m = meetingPoints([p(level), p(won, "", Y)], "match", NOW, false);
    // Pairing 2: A side has no parent so it is dropped, Y's side loses it: 0. Pairing 1: 0.5 each.
    expect(m).toEqual([
      { teamId: X, points: 0.5 },
      { teamId: Y, points: 0.5 },
    ]);
  });

  it("the meeting's points are the sum of its FINISHED pairings' under every system", () => {
    // 10&8 (A wins the first ten): over for "match", "holes" and "holes-and-match". Under "nassau" it is NOT finished:
    // the eighteen's closeout ends only the overall match, and the back nine has one hole played (A 1 up, 8 left), so
    // the pairing puts nothing into the meeting until the back nine is decided (Golf Pro ruling, 8 Dec 2026).
    const closed108 = p(card("AAAAAAAAAA"));
    const pairings = [p(won), p(lost), p(level), closed108];
    for (const system of LEAGUE_POINTS_SYSTEMS) {
      const finished = system === "nassau" ? pairings.filter((q) => q !== closed108) : pairings;
      const total = finished.reduce((n, q) => n + pairingPoints(q.holes, system, NOW, false).reduce((a, b) => a + b, 0), 0);
      const m = meetingPoints(pairings, system, NOW, false);
      expect(m.reduce((n, r) => n + r.points, 0), system).toBe(total);
    }
  });

  it("two meetings are one when the clubs are the same pair in either order, and a club cannot meet itself", () => {
    expect(meetingsIn([p(won, X, Y), p(won, Y, X), p(won, X, X), p(won, "", Y)])).toEqual([[X, Y]]);
  });
});

describe("seriesStandings: the order of merit from finishing positions", () => {
  const TABLE = [100, 80, 65, 55, 50];
  const cfg = (o: Partial<SeriesConfig> = {}): SeriesConfig => ({ pointsTable: TABLE, bestOf: 0, minEvents: 0, ...o });
  const ev = (id: string, order: Array<[string, number]>, standIns: string[] = []): EventFinish => ({
    eventId: id,
    eventName: `zz-round-${id}`,
    finishers: order.map(([memberId, rank]) => ({ memberId, name: memberId, rank, standIn: standIns.includes(memberId) })),
  });
  const row = (rows: ReturnType<typeof seriesStandings>, id: string) => rows.find((r) => r.memberId === id)!;

  // Worked by hand. Round 1: ann 1st, bea and cal tied 2nd, dee 4th (a tie for 2nd makes the next place 4th).
  //   Tied 2nd take the average of 2nd and 3rd: (80 + 65) / 2 = 72.5 each. dee 4th = 55. ann 100.
  //   The round pays 100 + 72.5 + 72.5 + 55 = 300 = 100 + 80 + 65 + 55, the first four places of the table.
  // Round 2: bea 1st 100, cal 2nd 80, ann 3rd 65.
  // Seasons: ann 100 + 65 = 165, bea 72.5 + 100 = 172.5, cal 72.5 + 80 = 152.5, dee 55 (one round).
  const R1 = ev("1", [["ann", 1], ["bea", 2], ["cal", 2], ["dee", 4]]);
  const R2 = ev("2", [["bea", 1], ["cal", 2], ["ann", 3]]);

  it("ties split the points of the places they fill, and the round pays out exactly the places' worth", () => {
    expect(pointsForRank(TABLE, 2, 2)).toBe(72.5);
    const one = seriesStandings([R1], cfg());
    expect(one.reduce((n, r) => n + r.total, 0)).toBe(300);
  });

  it("a season adds each member's rounds and ranks by the total: bea 172.5, ann 165, cal 152.5, dee 55", () => {
    const s = seriesStandings([R1, R2], cfg());
    expect(s.map((r) => [r.memberId, r.total, r.position])).toEqual([
      ["bea", 172.5, 1],
      ["ann", 165, 2],
      ["cal", 152.5, 3],
      ["dee", 55, 4],
    ]);
  });

  it("best 1 of 2 keeps the better round and marks the other dropped, not deleted", () => {
    // ann best 100 (round 1), bea best 100 (round 2). Countback reads only the COUNTING finishes (ruling 7 Dec 2026):
    // ann [1] against bea [1] (ann's 3rd and bea's 2nd are dropped and decide nothing) -> level, they SHARE 1st.
    const s = seriesStandings([R1, R2], cfg({ bestOf: 1 }));
    expect(row(s, "ann").total).toBe(100);
    expect(row(s, "bea").total).toBe(100);
    expect(row(s, "cal").total).toBe(80);
    expect(row(s, "bea").position).toBe(1);
    expect(row(s, "ann").position).toBe(1);
    expect(row(s, "cal").position).toBe(3);
    expect(row(s, "ann").entries.filter((e) => !e.counted)).toHaveLength(1);
    expect(row(s, "ann").entries).toHaveLength(2);
  });

  it("best of 2 on equal points at different places keeps the better place, whatever order the rounds are listed in", () => {
    // Default table. Ann: 1st (100), a three-way tie for 5th ((50 + 45 + 40) / 3 = 45), 6th (45). Bea: 1st (100), 6th (45).
    // Best of 2: both 145. Ann keeps the 5th over the 6th (better place), so [1, 5] against Bea's [1, 6]: Ann 1st, Bea 2nd.
    const e = (id: string, order: Array<[string, number]>) => ev(id, order);
    const rounds = [e("1", [["ann", 1]]), e("2", [["bea", 1]]), e("3", [["ann", 5], ["x", 5], ["y", 5]]), e("4", [["ann", 6]]), e("5", [["bea", 6]])];
    for (const list of [rounds, [...rounds].reverse(), [rounds[3], rounds[0], rounds[4], rounds[2], rounds[1]]]) {
      const s = seriesStandings(list, cfg({ pointsTable: DEFAULT, bestOf: 2 }));
      expect([row(s, "ann").total, row(s, "bea").total]).toEqual([145, 145]);
      expect([row(s, "ann").position, row(s, "bea").position]).toEqual([1, 2]);
    }
  });

  it("level points: a dropped round and a round that scored nothing decide nothing, the members share the place", () => {
    // Default table 100, 80, 65, 55, 50, 45, ... 8 (20 places). Case 1, best of 2: ann 1st, 5th, 6th = 100 + 50 (45 dropped) = 150;
    // bea 1st, 5th = 150. Case 2, all count: ann 1st and 25th (past the table, 0) = 100; bea 1st = 100.
    const one = (id: string, m: string, rank: number): EventFinish => ev(id, [[m, rank]]);
    const c1 = seriesStandings(
      [one("1", "ann", 1), one("2", "bea", 1), one("3", "ann", 5), one("4", "bea", 5), one("5", "ann", 6)],
      cfg({ pointsTable: DEFAULT, bestOf: 2 }),
    );
    expect([row(c1, "ann").total, row(c1, "bea").total]).toEqual([150, 150]);
    expect([row(c1, "ann").position, row(c1, "bea").position]).toEqual([1, 1]);
    const c2 = seriesStandings([one("1", "ann", 1), one("2", "bea", 1), one("3", "ann", 25)], cfg({ pointsTable: DEFAULT }));
    expect([row(c2, "ann").total, row(c2, "bea").total]).toEqual([100, 100]);
    expect([row(c2, "ann").position, row(c2, "bea").position]).toEqual([1, 1]);
  });

  it("a member short of the minimum is shown, unranked, after everybody ranked", () => {
    const s = seriesStandings([R1, R2], cfg({ minEvents: 2 }));
    expect(row(s, "dee").position).toBeNull();
    expect(s[s.length - 1].memberId).toBe("dee");
    expect(row(s, "bea").position).toBe(1);
  });

  it("a guest who stood in takes no place and no points: the member behind them is 1st (B46)", () => {
    // gus (guest) 1st, ann 2nd, bea 3rd. Among the members ann is 1st = 100, bea 2nd = 80; gus has no row.
    const s = seriesStandings([ev("3", [["gus", 1], ["ann", 2], ["bea", 3]], ["gus"])], cfg());
    expect(row(s, "gus")).toBeUndefined();
    expect(row(s, "ann").total).toBe(100);
    expect(row(s, "bea").total).toBe(80);
  });

  it("a rank below 1 scores nothing, and a rank past the table scores nothing", () => {
    expect(pointsForRank(TABLE, 0, 3)).toBe(0);
    expect(pointsForRank(TABLE, 6, 1)).toBe(0);
  });

  it("over many generated rounds a round never pays more than its places are worth, whatever the ties", () => {
    // Standard competition ranking: n members in 1..n with ties. Expected pay-out is the first n places of the table
    // (here at most 5 members, so every place has a value) - worked as table[0] + ... + table[n-1], by a route that
    // never asks about ties.
    let seed = 99;
    const rnd = (k: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % k;
    };
    for (let i = 0; i < 200; i += 1) {
      const n = 1 + rnd(5);
      const scores = Array.from({ length: n }, () => rnd(4)); // a lower number finishes better
      const ids = scores.map((_, k) => `m${k}`);
      const ranks = scores.map((s) => 1 + scores.filter((o) => o < s).length);
      const s = seriesStandings([ev("g", ids.map((id, k) => [id, ranks[k]] as [string, number]))], cfg());
      const expected = TABLE.slice(0, n).reduce((a, b) => a + b, 0);
      expect(s.reduce((a, r) => a + r.total, 0), JSON.stringify(ranks)).toBeCloseTo(expected, 9);
    }
  });

  it("the season total does not depend on the order the rounds are listed in", () => {
    const a = seriesStandings([R1, R2], cfg());
    const b = seriesStandings([R2, R1], cfg());
    expect(a.map((r) => [r.memberId, r.total]).sort()).toEqual(b.map((r) => [r.memberId, r.total]).sort());
  });
});
