import { describe, it, expect } from "vitest";
import { pairsTableChain, teamMatchStandings as tableOf, type TeamMatchPairing } from "../domain/team-match-standings";
import { LEAGUE_POINTS_SYSTEMS, type LeaguePointsSystem } from "../domain/league-meeting";
import { DEFAULT_TIEBREAKERS, tiebreakersFrom, type HoleResult, type TiebreakerKey } from "../domain/types";
import { NO_NINES } from "../domain/result-only";
import { pairingCard } from "./pairing-card";

/**
 * THE TEAM-MATCH BOARD, WORKED BY HAND (FU7).
 *
 * `teamMatchStandings` ranks a four-ball / foursomes round robin on its matches. Every expected figure below is typed
 * from the Terms of the competition and Rule 3.2a, never read off the function under test:
 *
 *   - a match is won by the side that leads by more holes than remain (Rule 3.2a(3)); holes played on afterwards count
 *     for nobody; a hole conceded (Rule 3.2b) is a hole won.
 *   - "match":           a win is 1, a half is 1/2 each, a match not over is 0.
 *   - "holes":           1 a hole won, 1/2 each a halved hole, up to the hole the match was won on.
 *   - "holes-and-match": the holes, plus the bonus (default 2) to the winner, 1 each if halved, once the match is over.
 *   - "nassau":          three matches (front nine, back nine, overall 18), each 1 point (1/2 each if halved), each
 *                        scoring only once it is decided or its holes are all played.
 *   - holesDiff is holes won less holes lost on the holes walked (a 6&5 is +6, not +11).
 *   - order: a side that has played nothing is last; then points; then the committee's own steps. In the cells about what a match
 *     pays the committee chose one step, the holes difference; level on both share a place and the next place skips (1, 1, 3). The
 *     steps themselves are the last cells of this file.
 *
 * Cards are "A", "B", "H" a hole and "." a hole not played, 18 holes.
 *
 * THE PROBE (d): the code added points BEFORE it asked whether the match was over, so under "holes", "holes-and-match"
 * and (once a nine was finished) "nassau" a match still on the course moved Points while Played did not. RULED (Golf Pro,
 * 8 Dec 2026): the table moves only when a pairing is FINISHED (`pairingFinished`: a forfeit, `matchIsOver`, or under
 * "nassau" all three matches decided), and then every column together. Those cells were `it.fails` and are plain `it`
 * since the fix.
 */

const card = (s: string): HoleResult[] =>
  Array.from({ length: 18 }, (_, i) => {
    const c = s[i] ?? ".";
    return c === "A" || c === "B" || c === "H" ? c : null;
  });

const H = (n: number) => "H".repeat(n);

// Named cards, each worked below.
const CARDS = {
  // A wins the 1st, the other 17 halved: 1 UP after 18 (never more than 1 up with a hole to beat; at the 17th lead 1, one left).
  won1: "A" + H(17),
  // B wins the 1st instead: B 1 UP.
  lost1: "B" + H(17),
  // A, B, then 16 halved: all square.
  halved: "AB" + H(16),
  // A wins 6, 7 halved = 13 holes: after 12 lead 6 with 6 left (not over), after 13 lead 6 with 5 left: A wins 6&5.
  closed65: "AAAAAA" + H(7),
  // The same, then B wins the last five that need not have been played: still 6&5, the five are nobody's.
  playedOn: "AAAAAA" + H(7) + "BBBBB",
  // B concedes the 13th and 14th holes after 3 won and 9 halved: A 5 up with 4 left = 5&4.
  conceded54: "AAA" + H(9) + "AA",
  // Nothing played.
  notStarted: "",
} as const;
type CardName = keyof typeof CARDS;

const SYSTEMS = LEAGUE_POINTS_SYSTEMS;

/**
 * Points to [A, B] for one card, by hand.
 *   won1:       holes A 1 + 17/2 = 9.5, B 8.5.  match bonus 2 -> 11.5 / 8.5.
 *               nassau: front A 1UP (A), back all halved (1/2 each), overall A -> A 2.5, B 0.5.
 *   halved:     holes 1 + 8 = 9 each; bonus 1 each -> 10; nassau 3 x 1/2 = 1.5 each.
 *   closed65:   counted holes 13: A 6 + 7/2 = 9.5, B 3.5; +2 -> 11.5. nassau: front closed out (5&4 on the 5th) A 1,
 *               back nine has only 4 halved holes played so it scores nothing, overall A 1 -> A 2, B 0.
 *   playedOn:   the same for match/holes/h&m (the five are nobody's). nassau: back nine now HHHH BBBBB, B 3 up with
 *               2 left on the 7th: B wins it -> A 2 (front, overall), B 1.
 *   conceded54: counted holes 14: A 5 + 9/2 = 9.5, B 4.5; +2 -> 11.5. nassau: front 3UP complete (A 1), back nine
 *               HHH AA is 5 of 9 with a 2-hole lead and 4 left: nothing; overall A -> A 2, B 0.
 */
const POINTS: Record<LeaguePointsSystem, Record<CardName, [number, number]>> = {
  match: {
    won1: [1, 0],
    lost1: [0, 1],
    halved: [0.5, 0.5],
    closed65: [1, 0],
    playedOn: [1, 0],
    conceded54: [1, 0],
    notStarted: [0, 0],
  },
  holes: {
    won1: [9.5, 8.5],
    lost1: [8.5, 9.5],
    halved: [9, 9],
    closed65: [9.5, 3.5],
    playedOn: [9.5, 3.5],
    conceded54: [9.5, 4.5],
    notStarted: [0, 0],
  },
  "holes-and-match": {
    won1: [11.5, 8.5],
    lost1: [8.5, 11.5],
    halved: [10, 10],
    closed65: [11.5, 3.5],
    playedOn: [11.5, 3.5],
    conceded54: [11.5, 4.5],
    notStarted: [0, 0],
  },
  nassau: {
    won1: [2.5, 0.5],
    lost1: [0.5, 2.5],
    halved: [1.5, 1.5],
    closed65: [2, 0],
    playedOn: [2, 1],
    conceded54: [2, 0],
    notStarted: [0, 0],
  },
};

/** Holes won less lost for side A on the holes walked, and the match's result for A. */
const RESULT: Record<CardName, { diff: number; res: "W" | "H" | "L" | "-" }> = {
  won1: { diff: 1, res: "W" },
  lost1: { diff: -1, res: "L" },
  halved: { diff: 0, res: "H" },
  closed65: { diff: 6, res: "W" },
  playedOn: { diff: 6, res: "W" },
  conceded54: { diff: 5, res: "W" },
  notStarted: { diff: 0, res: "-" },
};

/**
 * A round-robin cell. Under "nassau" these cells carry the Golf Pro's 8 Dec ruling (a pairing is in the table only when
 * every Nassau segment is decided; a closed-out overall match leaves the back nine live).
 */
const roundRobinCell = (system: LeaguePointsSystem, body: () => void) =>
  system === "nassau"
    ? it(`nassau: RULING (Golf Pro, 8 Dec): table moves only when the pairing is finished`, body)
    : it(system, body);

const pair = (a: string, b: string, name: CardName): TeamMatchPairing => ({
  teamAId: a,
  teamBId: b,
  ...pairingCard(card(CARDS[name])),
});

/** The table of a committee whose one step after the points is the holes difference. */
const teamMatchStandings = (ids: readonly string[], pairings: readonly TeamMatchPairing[], system?: LeaguePointsSystem, bonus?: number) =>
  tableOf(ids, pairings, ["holes-won-ratio"], system, bonus);

/** [teamId, played, wins, halved, losses, holesDiff, points, rank] */
type Row = [string, number, number, number, number, number, number, number];
const table = (system: LeaguePointsSystem, ids: string[], pairings: TeamMatchPairing[]): Row[] =>
  teamMatchStandings(ids, pairings, system).map((r) => [
    r.teamId,
    r.played,
    r.wins,
    r.halved,
    r.losses,
    r.holesDiff,
    r.points,
    r.rank,
  ]);

describe("one match between two sides: every points system x every result", () => {
  for (const system of SYSTEMS) {
    for (const name of Object.keys(CARDS) as CardName[]) {
      if (system === "nassau" && (name === "closed65" || name === "conceded54")) {
        // RULING (Golf Pro, 8 Dec): table moves only when the pairing is finished. Closed out overall, the back nine is
        // still live (4 or 5 holes, undecided), so the pairing is not finished: Played 0, no result, no points. Before
        // the fix the code showed Played 1 and 2-0.
        it(`nassau: ${name} (RULING (Golf Pro, 8 Dec): table moves only when the pairing is finished)`, () => {
          const rows = table(system, ["zz-a", "zz-b"], [pair("zz-a", "zz-b", name)]);
          expect(rows).toEqual([
            ["zz-a", 0, 0, 0, 0, 0, 0, 1],
            ["zz-b", 0, 0, 0, 0, 0, 0, 1],
          ]);
        });
        continue;
      }
      it(`${system}: ${name}`, () => {
        const [pa, pb] = POINTS[system][name];
        const { diff, res } = RESULT[name];
        const rows = table(system, ["zz-a", "zz-b"], [pair("zz-a", "zz-b", name)]);
        const played = res === "-" ? 0 : 1;
        const rowA: Row = ["zz-a", played, res === "W" ? 1 : 0, res === "H" ? 1 : 0, res === "L" ? 1 : 0, diff, pa, 0];
        const rowB: Row = ["zz-b", played, res === "L" ? 1 : 0, res === "H" ? 1 : 0, res === "W" ? 1 : 0, diff === 0 ? 0 : -diff, pb, 0];
        // Ranks, by hand: a side that played nothing is last (but both are level, so they share); else by points, then
        // holes; level on both is 1, 1. Sorted best first.
        const best = [rowA, rowB].sort((x, y) => (x[0] === "zz-a" ? 0 : 1) - (y[0] === "zz-a" ? 0 : 1));
        const tied = pa === pb && diff === 0;
        const aFirst = pa > pb || (pa === pb && diff >= 0);
        const ordered = aFirst ? [best[0], best[1]] : [best[1], best[0]];
        ordered[0][7] = 1;
        ordered[1][7] = tied ? 1 : 2;
        expect(rows).toEqual(ordered);
      });
    }
  }

  it("a bonus the club sets is the bonus paid: holes-and-match with a bonus of 3, a 1 UP win is 9.5 + 3", () => {
    const [a, b] = teamMatchStandings(["zz-a", "zz-b"], [pair("zz-a", "zz-b", "won1")], "holes-and-match", 3);
    expect([a.points, b.points]).toEqual([12.5, 8.5]);
  });
});

describe("a round robin of three sides, worked match by match (S, T, U)", () => {
  // S v T: S wins 1 UP. T v U: halved. U v S: U wins 6&5 (U is side A of that card).
  const ids = ["zz-side-s", "zz-side-t", "zz-side-u"];
  const pairings = [
    pair("zz-side-s", "zz-side-t", "won1"),
    pair("zz-side-t", "zz-side-u", "halved"),
    pair("zz-side-u", "zz-side-s", "closed65"),
  ];
  // Records: S W1 L1 (+1, -6 = -5); T L1 H1 (-1, 0 = -1); U H1 W1 (0, +6 = +6). All three have played two.
  // The systems DISAGREE: under "match" and "nassau" S is second, under "holes" and "holes-and-match" T is.
  const EXPECT: Record<LeaguePointsSystem, Row[]> = {
    // S 1 + 0 = 1; T 0 + 1/2 = 1/2; U 1/2 + 1 = 1.5
    match: [
      ["zz-side-u", 2, 1, 1, 0, 6, 1.5, 1],
      ["zz-side-s", 2, 1, 0, 1, -5, 1, 2],
      ["zz-side-t", 2, 0, 1, 1, -1, 0.5, 3],
    ],
    // S 9.5 + 3.5 = 13; T 8.5 + 9 = 17.5; U 9 + 9.5 = 18.5
    holes: [
      ["zz-side-u", 2, 1, 1, 0, 6, 18.5, 1],
      ["zz-side-t", 2, 0, 1, 1, -1, 17.5, 2],
      ["zz-side-s", 2, 1, 0, 1, -5, 13, 3],
    ],
    // S 11.5 + 3.5 = 15; T 8.5 + 10 = 18.5; U 10 + 11.5 = 21.5
    "holes-and-match": [
      ["zz-side-u", 2, 1, 1, 0, 6, 21.5, 1],
      ["zz-side-t", 2, 0, 1, 1, -1, 18.5, 2],
      ["zz-side-s", 2, 1, 0, 1, -5, 15, 3],
    ],
    // RULING (Golf Pro, 8 Dec): U v S (closed 6&5) leaves the back nine live, so that pairing is not finished and is
    // not in the table. S 2.5 (1 pairing); T 0.5 + 1.5 = 2; U 1.5 (1 pairing).
    nassau: [
      ["zz-side-s", 1, 1, 0, 0, 1, 2.5, 1],
      ["zz-side-t", 2, 0, 1, 1, -1, 2, 2],
      ["zz-side-u", 1, 0, 1, 0, 0, 1.5, 3],
    ],
  };
  for (const system of SYSTEMS) {
    roundRobinCell(system, () => expect(table(system, ids, pairings)).toEqual(EXPECT[system]));
  }
});

describe("a round robin of four sides, one pairing not yet started (W, X, Y, Z)", () => {
  // W v X closed 6&5 (W); W v Y halved; W v Z conceded 5&4 (W); X v Y X 1 UP; X v Z Z 1 UP; Y v Z not started.
  const ids = ["zz-side-w", "zz-side-x", "zz-side-y", "zz-side-z"];
  const pairings = [
    pair("zz-side-w", "zz-side-x", "closed65"),
    pair("zz-side-w", "zz-side-y", "halved"),
    pair("zz-side-w", "zz-side-z", "conceded54"),
    pair("zz-side-x", "zz-side-y", "won1"),
    pair("zz-side-x", "zz-side-z", "lost1"),
    pair("zz-side-y", "zz-side-z", "notStarted"),
  ];
  // Played: W 3, X 3, Y 2, Z 2 (the unstarted pairing counts for nobody).
  // Records: W W2 H1, diff 6 + 0 + 5 = +11 | X L2 W1, diff -6 + 1 - 1 = -6 | Y H1 L1, diff 0 - 1 = -1 | Z L1 W1, diff -5 + 1 = -4.
  const rec = {
    w: [3, 2, 1, 0, 11],
    x: [3, 1, 0, 2, -6],
    y: [2, 0, 1, 1, -1],
    z: [2, 1, 0, 1, -4],
  } as const;
  const row = (k: keyof typeof rec, points: number, rank: number): Row => [
    `zz-side-${k}`,
    rec[k][0],
    rec[k][1],
    rec[k][2],
    rec[k][3],
    rec[k][4],
    points,
    rank,
  ];
  const EXPECT: Record<LeaguePointsSystem, Row[]> = {
    // W 1 + 1/2 + 1 = 2.5; X 0 + 1 + 0 = 1; Y 1/2 + 0 = 1/2; Z 0 + 1 = 1. X and Z level on 1, Z ahead on holes (-4 v -6).
    match: [row("w", 2.5, 1), row("z", 1, 2), row("x", 1, 3), row("y", 0.5, 4)],
    // W 9.5 + 9 + 9.5 = 28; X 3.5 + 9.5 + 8.5 = 21.5; Y 9 + 8.5 = 17.5; Z 4.5 + 9.5 = 14
    holes: [row("w", 28, 1), row("x", 21.5, 2), row("y", 17.5, 3), row("z", 14, 4)],
    // W 11.5 + 10 + 11.5 = 33; X 3.5 + 11.5 + 8.5 = 23.5; Y 10 + 8.5 = 18.5; Z 4.5 + 11.5 = 16
    "holes-and-match": [row("w", 33, 1), row("x", 23.5, 2), row("y", 18.5, 3), row("z", 16, 4)],
    // W 2 + 1.5 + 2 = 5.5; X 0 + 2.5 + 0.5 = 3; Y 1.5 + 0.5 = 2; Z 0 + 2.5 = 2.5
    // RULING (Golf Pro, 8 Dec): W v X (closed 6&5) and W v Z (conceded 5&4) leave the back nine live: not in the table.
    // W 1.5 (W v Y only, played 1); X 0 + 2.5 + 0.5 = 3; Y 1.5 + 0.5 = 2; Z 2.5 (X v Z only).
    nassau: [
      ["zz-side-x", 2, 1, 0, 1, 0, 3, 1],
      ["zz-side-z", 1, 1, 0, 0, 1, 2.5, 2],
      ["zz-side-y", 2, 0, 1, 1, -1, 2, 3],
      ["zz-side-w", 1, 0, 1, 0, 0, 1.5, 4],
    ],
  };
  for (const system of SYSTEMS) {
    roundRobinCell(system, () => expect(table(system, ids, pairings)).toEqual(EXPECT[system]));
  }
});

describe("a round robin of five sides, four pairings not drawn or not started (V, W, X, Y, Z)", () => {
  // V v W V 6&5; V v X halved; W v Y Y 1 UP; X v Z X wins 5&4 (conceded); Y v Z Y 1 UP; V v Z V 6&5, the five holes
  // after it played on; W v X and X v Y not started.
  const ids = ["zz-side-v", "zz-side-w", "zz-side-x", "zz-side-y", "zz-side-z"];
  const pairings = [
    pair("zz-side-v", "zz-side-w", "closed65"),
    pair("zz-side-v", "zz-side-x", "halved"),
    pair("zz-side-w", "zz-side-y", "lost1"),
    pair("zz-side-x", "zz-side-z", "conceded54"),
    pair("zz-side-y", "zz-side-z", "won1"),
    pair("zz-side-v", "zz-side-z", "playedOn"),
    pair("zz-side-w", "zz-side-x", "notStarted"),
    pair("zz-side-x", "zz-side-y", "notStarted"),
  ];
  // Played: V 3, W 2, X 2, Y 2, Z 3. Records and holes (diff on the holes walked):
  // V W2 H1: +6 + 0 + 6 = +12 | W L2: -6 - 1 = -7 | X H1 W1: 0 + 5 = +5 | Y W2: +1 + 1 = +2 | Z L3: -5 - 1 - 6 = -12
  const rec = {
    v: [3, 2, 1, 0, 12],
    w: [2, 0, 0, 2, -7],
    x: [2, 1, 1, 0, 5],
    y: [2, 2, 0, 0, 2],
    z: [3, 0, 0, 3, -12],
  } as const;
  const row = (k: keyof typeof rec, points: number, rank: number): Row => [
    `zz-side-${k}`,
    rec[k][0],
    rec[k][1],
    rec[k][2],
    rec[k][3],
    rec[k][4],
    points,
    rank,
  ];
  const EXPECT: Record<LeaguePointsSystem, Row[]> = {
    // V 1 + 1/2 + 1 = 2.5; W 0; X 1/2 + 1 = 1.5; Y 1 + 1 = 2; Z 0. W and Z level on 0, W ahead on holes (-7 v -12).
    match: [row("v", 2.5, 1), row("y", 2, 2), row("x", 1.5, 3), row("w", 0, 4), row("z", 0, 5)],
    // V 9.5 + 9 + 9.5 = 28; W 3.5 + 8.5 = 12; X 9 + 9.5 = 18.5; Y 9.5 + 9.5 = 19; Z 4.5 + 8.5 + 3.5 = 16.5
    holes: [row("v", 28, 1), row("y", 19, 2), row("x", 18.5, 3), row("z", 16.5, 4), row("w", 12, 5)],
    // V 11.5 + 10 + 11.5 = 33; W 3.5 + 8.5 = 12; X 10 + 11.5 = 21.5; Y 11.5 + 11.5 = 23; Z 4.5 + 8.5 + 3.5 = 16.5
    "holes-and-match": [row("v", 33, 1), row("y", 23, 2), row("x", 21.5, 3), row("z", 16.5, 4), row("w", 12, 5)],
    // V 2 + 1.5 + 2 = 5.5; W 0 + 0.5 = 0.5; X 1.5 + 2 = 3.5; Y 2.5 + 2.5 = 5; Z 0 + 0.5 + 1 = 1.5
    // RULING (Golf Pro, 8 Dec): V v W (closed 6&5) and X v Z (conceded 5&4) are unfinished: not in the table. V v Z is
    // played out (A 2, B 1) and finished. V 1.5 + 2 = 3.5; W 0.5 (W v Y); X 1.5 (V v X); Y 2.5 + 2.5 = 5; Z 0.5 + 1 = 1.5.
    nassau: [
      ["zz-side-y", 2, 2, 0, 0, 2, 5, 1],
      ["zz-side-v", 2, 1, 1, 0, 6, 3.5, 2],
      ["zz-side-x", 1, 0, 1, 0, 0, 1.5, 3],
      ["zz-side-z", 2, 0, 0, 2, -7, 1.5, 4],
      ["zz-side-w", 1, 0, 0, 1, -1, 0.5, 5],
    ],
  };
  for (const system of SYSTEMS) {
    roundRobinCell(system, () => expect(table(system, ids, pairings)).toEqual(EXPECT[system]));
  }
});

describe("ties: level on points then holes share a place, and the next place skips", () => {
  for (const system of SYSTEMS) {
    it(`${system}: a cycle of 1 UP wins leaves all three level on everything: 1, 1, 1`, () => {
      // A beats B, B beats C, C beats A, each 1 UP: every side has a win (9.5) and a loss (8.5) = 18 holes points,
      // 1 point, 1 match + 11.5 + 8.5 = 20, nassau 2.5 + 0.5 = 3; holes diff +1 - 1 = 0.
      const rows = teamMatchStandings(
        ["zz-a", "zz-b", "zz-c"],
        [pair("zz-a", "zz-b", "won1"), pair("zz-b", "zz-c", "won1"), pair("zz-c", "zz-a", "won1")],
        system,
      );
      expect(rows.map((r) => r.rank)).toEqual([1, 1, 1]);
      expect(rows.map((r) => r.holesDiff)).toEqual([0, 0, 0]);
      const each = { match: 1, holes: 18, "holes-and-match": 20, nassau: 3 }[system];
      expect(rows.map((r) => r.points)).toEqual([each, each, each]);
    });

    it(`${system}: two sides level at the top and two level below are 1, 1, 3, 3`, () => {
      // A v C: A 6&5. B v D: B 6&5. A v B halved. C v D halved. Under nassau the 6&5 cards are played out (playedOn:
      // A 2, B 1 each) so the pairings are finished (back nine decided); a bare 6&5 is a separate pending cell below.
      const decided: CardName = system === "nassau" ? "playedOn" : "closed65";
      // A and B each: a 6&5 win and a half. C and D each: a 6&5 loss and a half. Holes diff A +6, B +6, C -6, D -6.
      const rows = teamMatchStandings(
        ["zz-a", "zz-b", "zz-c", "zz-d"],
        [
          pair("zz-a", "zz-c", decided),
          pair("zz-b", "zz-d", decided),
          pair("zz-a", "zz-b", "halved"),
          pair("zz-c", "zz-d", "halved"),
        ],
        system,
      );
      expect(rows.map((r) => r.rank)).toEqual([1, 1, 3, 3]);
      expect(new Set(rows.slice(0, 2).map((r) => r.teamId))).toEqual(new Set(["zz-a", "zz-b"]));
      // winners: match 1.5, holes 9.5 + 9, h&m 11.5 + 10, nassau 2 + 1.5. losers: 0.5, 3.5 + 9, 3.5 + 10, 0 + 1.5.
      const top = { match: 1.5, holes: 18.5, "holes-and-match": 21.5, nassau: 3.5 }[system];
      // nassau (played out): winners 2 + 1.5 = 3.5, losers 1 + 1.5 = 2.5.
      const bottom = { match: 0.5, holes: 12.5, "holes-and-match": 13.5, nassau: 2.5 }[system];
      expect(rows.map((r) => r.points)).toEqual([top, top, bottom, bottom]);
    });
  }

  it("nassau: two 6&5 pairings with the back nine live are unfinished: all four sides level on 1.5 and 0 holes, ranks 1, 1, 1, 1 (RULING (Golf Pro, 8 Dec): table moves only when the pairing is finished)", () => {
    // Only A v B and C v D (halved, finished) count: each side 1.5, holes 0.
    const rows = teamMatchStandings(
      ["zz-a", "zz-b", "zz-c", "zz-d"],
      [
        pair("zz-a", "zz-c", "closed65"),
        pair("zz-b", "zz-d", "closed65"),
        pair("zz-a", "zz-b", "halved"),
        pair("zz-c", "zz-d", "halved"),
      ],
      "nassau",
    );
    expect(rows.map((r) => [r.points, r.holesDiff, r.rank])).toEqual([
      [1.5, 0, 1],
      [1.5, 0, 1],
      [1.5, 0, 1],
      [1.5, 0, 1],
    ]);
  });

  it("level on points, apart on holes, the committee's step: not a shared place (match; a 6&5 win and a 1 UP win)", () => {
    // P v Q P 6&5 (P +6); R v S R 1 UP (R +1). P and R are on 1, Q and S on 0.
    const rows = teamMatchStandings(
      ["zz-p", "zz-q", "zz-r", "zz-s"],
      [pair("zz-p", "zz-q", "closed65"), pair("zz-r", "zz-s", "won1")],
      "match",
    );
    expect(rows.map((r) => [r.teamId, r.rank])).toEqual([
      ["zz-p", 1],
      ["zz-r", 2],
      ["zz-s", 3],
      ["zz-q", 4],
    ]);
  });
});

describe("a side that has played nothing is last, whatever its points", () => {
  it("match: X beat Y 6&5, Z has no match: Z (0 points, 0 holes) is below Y (0 points, -6 holes)", () => {
    // On points and holes alone Z (0, 0) would beat Y (0, -6); Z has played nothing so it is last.
    const rows = teamMatchStandings(["zz-x", "zz-y", "zz-z"], [pair("zz-x", "zz-y", "closed65")], "match");
    expect(rows.map((r) => [r.teamId, r.played, r.rank])).toEqual([
      ["zz-x", 1, 1],
      ["zz-y", 1, 2],
      ["zz-z", 0, 3],
    ]);
  });

  it("holes: sides in a match still on the course sit below sides with a result", () => {
    // Match 1: L1 leads L2 nine holes to none after nine (not over). Match 2: M1 beat M2 6&5. M2 has 3.5 and L1 has 9
    // under the code's "holes" arithmetic, but L1 and L2 have played nothing and M2 has a result: L1, L2 are last.
    const live = "A".repeat(9);
    const rows = teamMatchStandings(
      ["zz-l1", "zz-l2", "zz-m1", "zz-m2"],
      [
        { teamAId: "zz-l1", teamBId: "zz-l2", ...pairingCard(card(live)) },
        pair("zz-m1", "zz-m2", "closed65"),
      ],
      "holes",
    );
    expect(rows.map((r) => r.teamId).slice(0, 2)).toEqual(["zz-m1", "zz-m2"]);
    expect(rows.slice(2).every((r) => r.played === 0 && r.rank >= 3)).toBe(true);
  });

  it("holes: a match still on the course earns its sides nothing (RULING (Golf Pro, 8 Dec): table moves only when the pairing is finished)", () => {
    const rows = teamMatchStandings(
      ["zz-l1", "zz-l2"],
      [{ teamAId: "zz-l1", teamBId: "zz-l2", ...pairingCard(card("A".repeat(9))) }],
      "holes",
    );
    expect(rows.map((r) => [r.played, r.points])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });
});

describe("CONTROL: a round robin nobody has started", () => {
  for (const system of SYSTEMS) {
    it(`${system}: every side on 0 and one shared place; empty cards change nothing`, () => {
      const ids = ["zz-a", "zz-b", "zz-c"];
      const bare = teamMatchStandings(ids, [], system);
      expect(bare.map((r) => [r.played, r.wins, r.halved, r.losses, r.holesDiff, r.points, r.rank])).toEqual([
        [0, 0, 0, 0, 0, 0, 1],
        [0, 0, 0, 0, 0, 0, 1],
        [0, 0, 0, 0, 0, 0, 1],
      ]);
      const drawn = teamMatchStandings(
        ids,
        [pair("zz-a", "zz-b", "notStarted"), pair("zz-b", "zz-c", "notStarted"), pair("zz-a", "zz-c", "notStarted")],
        system,
      );
      expect(drawn.map((r) => [r.played, r.points, r.rank])).toEqual([
        [0, 0, 1],
        [0, 0, 1],
        [0, 0, 1],
      ]);
    });
  }

  it("no sides at all is an empty board", () => {
    expect(teamMatchStandings([], [], "match")).toEqual([]);
  });
});

describe("THE PROBE: a match still on the course (hole 7)", () => {
  // Seven holes: A, A, H, B, A, H, A = A 4, B 1, 2 halved. A 3 up with 11 to play: not over.
  const hole7 = "AAHBAHA";
  const live = (system: LeaguePointsSystem) =>
    teamMatchStandings(["zz-a", "zz-b"], [{ teamAId: "zz-a", teamBId: "zz-b", ...pairingCard(card(hole7)) }], system);

  it("match: nothing moves (a match not over is worth nothing, Played 0)", () => {
    expect(live("match").map((r) => [r.played, r.points])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it("nassau: nothing moves while no nine is decided (hole 4, A 1 up with 5 left in the front nine)", () => {
    const rows = teamMatchStandings(
      ["zz-a", "zz-b"],
      [{ teamAId: "zz-a", teamBId: "zz-b", ...pairingCard(card("AHHH")) }],
      "nassau",
    );
    expect(rows.map((r) => [r.played, r.points])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  // By hand, hole 7: the front nine is A 4, B 1 after seven holes, A 3 up with 2 left = won 3&2 (Rule 3.2a(3)), so
  // the Nassau's front-nine match is DECIDED and is worth 1 to A on its own; the overall match is on hole 7. Before the
  // fix the code paid A 1 and B 0 with Played 0: the same question as "holes", asked of the front nine.
  it("nassau: a match on hole 7 leaves Points at 0 while Played is 0 (RULING (Golf Pro, 8 Dec); a decided front nine waits for the finish)", () => {
    expect(live("nassau").map((r) => [r.played, r.points])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  // RULED (Golf Pro, 8 Dec): a match not yet over does not move the table; Played, Won and Points move together, at
  // the finish. Before the fix the code added points before the matchIsOver test, so under "holes" and
  // "holes-and-match" A was shown 5 points and B 2 while Played was 0 for both.
  for (const system of ["holes", "holes-and-match"] as const) {
    it(`${system}: a match on hole 7 leaves Points at 0 while Played is 0 (RULING (Golf Pro, 8 Dec); was A 5, B 2)`, () => {
      expect(live(system).map((r) => [r.played, r.points])).toEqual([
        [0, 0],
        [0, 0],
      ]);
    });
  }

  it("nassau: a match on hole 10 (front nine finished, A 4-1) leaves Points at 0 while Played is 0 (RULING (Golf Pro, 8 Dec); was A 1)", () => {
    // Front nine AAHBAHAHH: A 4 B 1, A 3 up, closed 3&2 at the 7th: the front-nine match is decided, 1 point to A. The overall
    // match is on hole 10 and not over.
    const rows = teamMatchStandings(
      ["zz-a", "zz-b"],
      [{ teamAId: "zz-a", teamBId: "zz-b", ...pairingCard(card("AAHBAHAHHB")) }],
      "nassau",
    );
    expect(rows.map((r) => [r.played, r.points])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });
});

/**
 * A FORFEIT FINISHES THE PAIRING (Golf Pro ruling, 8 Dec 2026; Rule 3.2b(1): a match conceded before it is decided is
 * won by the opponent).
 * Played +1 for both, a Win for the side that did not forfeit and a Loss for the one that did, in every system. Holes
 * counts only the holes on the card (a walkover is a W with 0 holes). Points, by hand:
 *   walkover (nothing played), B forfeits: match 1-0; holes 18-0 (every hole conceded, Rule 3.2b); holes-and-match
 *     18 + 2 - 0; nassau 3-0 (each match not decided goes to the winner).
 *   mid-match, B B B H H then B (leading 3 up) forfeits: A 0 + 2/2 + 13 not played = 14, B 3 + 1 = 4; +2 bonus to A;
 *     nassau: no match decided on the card, so 3-0. Holes for A: 0 won less 3 lost = -3; B +3. A still ranks first.
 */
describe("a forfeit finishes the pairing, in every system (before the start and mid-match)", () => {
  const FORFEIT_POINTS: Record<LeaguePointsSystem, { walkover: [number, number]; midMatch: [number, number] }> = {
    match: { walkover: [1, 0], midMatch: [1, 0] },
    holes: { walkover: [18, 0], midMatch: [14, 4] },
    "holes-and-match": { walkover: [20, 0], midMatch: [16, 4] },
    nassau: { walkover: [3, 0], midMatch: [3, 0] },
  };
  const forfeited = (s: string, by: "A" | "B"): TeamMatchPairing => ({
    teamAId: "zz-a",
    teamBId: "zz-b",
    ...pairingCard(card(s), { forfeitedBy: by }),
  });

  for (const system of SYSTEMS) {
    it(`${system}: a walkover before a ball is hit is a W with 0 holes`, () => {
      const [pa, pb] = FORFEIT_POINTS[system].walkover;
      expect(table(system, ["zz-a", "zz-b"], [forfeited("", "B")])).toEqual([
        ["zz-a", 1, 1, 0, 0, 0, pa, 1],
        ["zz-b", 1, 0, 0, 1, 0, pb, 2],
      ]);
    });

    it(`${system}: the side that forfeits loses, the other wins, whoever was ahead on the card`, () => {
      const [pa, pb] = FORFEIT_POINTS[system].midMatch;
      expect(table(system, ["zz-a", "zz-b"], [forfeited("BBBHH", "B")])).toEqual([
        ["zz-a", 1, 1, 0, 0, -3, pa, 1],
        ["zz-b", 1, 0, 0, 1, 3, pb, 2],
      ]);
    });

    it(`${system}: side A forfeiting is the mirror`, () => {
      const [pa, pb] = FORFEIT_POINTS[system].walkover;
      expect(table(system, ["zz-a", "zz-b"], [forfeited("", "A")])).toEqual([
        ["zz-b", 1, 1, 0, 0, 0, pa, 1],
        ["zz-a", 1, 0, 0, 1, 0, pb, 2],
      ]);
    });
  }

  it("CONTROL: the same mid-match card with no forfeit is not finished, and moves nothing", () => {
    for (const system of SYSTEMS) {
      expect(table(system, ["zz-a", "zz-b"], [pair("zz-a", "zz-b", "notStarted"), { ...forfeited("BBBHH", "B"), forfeitedBy: null }]), system).toEqual([
        ["zz-a", 0, 0, 0, 0, 0, 0, 1],
        ["zz-b", 0, 0, 0, 0, 0, 0, 1],
      ]);
    }
  });
});

/**
 * A FORFEIT STORED ON A PAIRING ALREADY DECIDED IS IGNORED (Golf Pro ruling 2, 8 Dec 2026). QA's case: A closed it 6&5
 * at the 13th, B won the five holes played on (playedOn), and then A is recorded as forfeiting. A match is conceded only
 * before it is decided (Rule 3.2b(1)); this one was decided at the 13th (Rule 3.2a(3)). The card stands, by hand:
 *   match 1-0; holes 13 counted, A 6 + 7/2 = 9.5, B 3.5; holes-and-match 9.5 + 2 = 11.5, 3.5; nassau front A, back B
 *   (3&2), overall A: 2-1. Played 1 each, A W, B L, holes A +6, B -6. (#1630 gave 0-1, 9.5-8.5, 9.5-10.5 and A a Loss.)
 */
describe("a forfeit on a decided card is ignored, in every system", () => {
  const RULED: Record<LeaguePointsSystem, [number, number]> = {
    match: [1, 0],
    holes: [9.5, 3.5],
    "holes-and-match": [11.5, 3.5],
    nassau: [2, 1],
  };
  for (const system of SYSTEMS) {
    it(`${system}: the winner on the card stays the winner, on the card's points`, () => {
      const [pa, pb] = RULED[system];
      expect(table(system, ["zz-a", "zz-b"], [{ ...pair("zz-a", "zz-b", "playedOn"), forfeitedBy: "A" }])).toEqual([
        ["zz-a", 1, 1, 0, 0, 6, pa, 1],
        ["zz-b", 1, 0, 0, 1, -6, pb, 2],
      ]);
    });
  }
});

/**
 * A NASSAU WALK-IN IS FINISHED WHEN THE ROUND IS CLOSED (Golf Pro ruling 2, 8 Dec 2026). closed65: front A (5&4),
 * overall A (6&5), back nine four halved with five to play. Round closed: the undecided back nine is halved, A 2.5,
 * B 0.5, Played 1, A W (the eighteen), holes +6. Round open: not finished, nothing moves. Under every other system the
 * card is finished either way and closing changes nothing.
 */
describe("a Nassau walk-in: the round's close finishes it, the undecided nine halved", () => {
  it("nassau, round closed: A 2.5, B 0.5, Played 1, A W", () => {
    expect(table("nassau", ["zz-a", "zz-b"], [{ ...pair("zz-a", "zz-b", "closed65"), roundClosed: true }])).toEqual([
      ["zz-a", 1, 1, 0, 0, 6, 2.5, 1],
      ["zz-b", 1, 0, 0, 1, -6, 0.5, 2],
    ]);
  });

  it("nassau, round open: Played 0, nothing moves", () => {
    expect(table("nassau", ["zz-a", "zz-b"], [{ ...pair("zz-a", "zz-b", "closed65"), roundClosed: false }])).toEqual([
      ["zz-a", 0, 0, 0, 0, 0, 0, 1],
      ["zz-b", 0, 0, 0, 0, 0, 0, 1],
    ]);
  });

  it("CONTROL: match play, closed or not, is the same 6&5", () => {
    for (const roundClosed of [true, false]) {
      expect(table("match", ["zz-a", "zz-b"], [{ ...pair("zz-a", "zz-b", "closed65"), roundClosed }])).toEqual([
        ["zz-a", 1, 1, 0, 0, 6, 1, 1],
        ["zz-b", 1, 0, 0, 1, -6, 0, 2],
      ]);
    }
  });
});

/**
 * LEVEL ON POINTS: THE COMMITTEE'S OWN STEPS (14 Dec 2026), the ones the rules page prints, as its singles players and its clubs
 * are parted. The table read points and then the holes difference whatever they said. Every place below is worked from the results.
 *
 * FOUR PAIRS, a win worth 1. Q beat P by 1, P beat R and S by 6&5, Q beat R by 1, S beat Q by 1, R beat S by 1.
 *   P  2 points, holes +6 +6 -1 = +11      Q  2 points, +1 +1 -1 = +1      Q beat P
 *   R  1 point,  -6 -1 +1 = -6             S  1 point,  -6 +1 -1 = -6      R beat S
 */
describe("sides level on points are parted by the committee's own steps", () => {
  const FOUR = ["zz-p", "zz-q", "zz-r", "zz-s"];
  const MATCHES = [
    pair("zz-q", "zz-p", "won1"), pair("zz-p", "zz-r", "closed65"), pair("zz-p", "zz-s", "closed65"),
    pair("zz-q", "zz-r", "won1"), pair("zz-s", "zz-q", "won1"), pair("zz-r", "zz-s", "won1"),
  ];
  const places = (chain: readonly TiebreakerKey[], ids = FOUR, matches = MATCHES) => tableOf(ids, matches, chain).map((r) => [r.teamId, r.rank]);

  it("head-to-head first, as the app's own chain has it: the pair that won the meeting is above, however many holes the other won", () => {
    expect(DEFAULT_TIEBREAKERS[0]).toBe("head-to-head");
    expect(places(DEFAULT_TIEBREAKERS)).toEqual([["zz-q", 1], ["zz-p", 2], ["zz-r", 3], ["zz-s", 4]]);
  });

  it("a committee that put the holes first has the holes first: P, then Q, and R and S share", () => {
    expect(places(["holes-won-ratio"])).toEqual([["zz-p", 1], ["zz-q", 2], ["zz-r", 3], ["zz-s", 3]]);
    expect(places(["holes-won-ratio", "head-to-head"])).toEqual([["zz-p", 1], ["zz-q", 2], ["zz-r", 3], ["zz-s", 4]]);
  });

  it("CONTROL: no steps, or steps that say nothing of a pair, share the place, in the order the pairs were drawn", () => {
    const shared = [["zz-p", 1], ["zz-q", 1], ["zz-r", 3], ["zz-s", 3]];
    expect(places([])).toEqual(shared);
    expect(places(["lower-handicap", "toughest-6"])).toEqual(shared);
  });

  it("three pairs that beat each other in a circle go to the next step together", () => {
    // A beat B 6&5, B beat C by 1, C beat A by 1: a point each, and the holes are A +5, B -5, C 0.
    const circle = [pair("zz-a", "zz-b", "closed65"), pair("zz-b", "zz-c", "won1"), pair("zz-c", "zz-a", "won1")];
    const three = ["zz-a", "zz-b", "zz-c"];
    expect(places(["head-to-head", "holes-won-ratio"], three, circle)).toEqual([["zz-a", 1], ["zz-c", 2], ["zz-b", 3]]);
    expect(places(["head-to-head"], three, circle), "nothing after it").toEqual([["zz-a", 1], ["zz-b", 1], ["zz-c", 1]]);
  });

  it("a pair that met another twice, one win each, is level on their meetings", () => {
    const twice = [pair("zz-a", "zz-b", "won1"), pair("zz-b", "zz-a", "closed65")];
    expect(places(["head-to-head"], ["zz-a", "zz-b"], twice)).toEqual([["zz-a", 1], ["zz-b", 1]]);
    expect(places(["head-to-head", "holes-won-ratio"], ["zz-a", "zz-b"], twice)).toEqual([["zz-b", 1], ["zz-a", 2]]);
  });

  it("most wins, and the share of matches won", () => {
    // D beat A; A beat C; B halved with C and with D. A and B have a point each: A a win and a loss, B two halves.
    const four = [pair("zz-d", "zz-a", "won1"), pair("zz-a", "zz-c", "won1"), pair("zz-b", "zz-c", "halved"), pair("zz-b", "zz-d", "halved")];
    for (const step of ["most-wins", "win-percentage"] as const) {
      expect(places([step], ["zz-a", "zz-b", "zz-c", "zz-d"], four), step).toEqual([["zz-d", 1], ["zz-a", 2], ["zz-b", 3], ["zz-c", 4]]);
    }
  });

  it("fewest holes lost, except where a result came in with no card: nobody in that tie is asked for a figure one of them has not got", () => {
    // P won 1 up losing a hole (A, B, A, fifteen halved), Q won 1 up losing none. R lost two holes and S one.
    const lostAHole: TeamMatchPairing = { teamAId: "zz-p", teamBId: "zz-r", ...pairingCard(card("ABA" + H(15))) };
    const q = pair("zz-q", "zz-s", "won1");
    expect(places(["fewest-holes-lost"], FOUR, [lostAHole, q])).toEqual([["zz-q", 1], ["zz-p", 2], ["zz-s", 3], ["zz-r", 4]]);
    const told = { ...q, resultOnly: NO_NINES };
    expect(places(["fewest-holes-lost"], FOUR, [lostAHole, told])).toEqual([["zz-p", 1], ["zz-q", 1], ["zz-r", 3], ["zz-s", 3]]);
  });

  it("a pair that has played nothing is last, whatever the steps are", () => {
    for (const chain of [DEFAULT_TIEBREAKERS, [], ["most-wins"]] as const) {
      expect(places(chain, ["zz-n", ...FOUR]).at(-1), chain.join()).toEqual(["zz-n", 5]);
    }
  });

  it("a tournament completed before the day keeps the order it published; one still played, or finished since, follows the committee", () => {
    const on = (status: string, at: string | null) => pairsTableChain({ status, completedAt: at === null ? null : new Date(at) }, DEFAULT_TIEBREAKERS);
    expect(places(on("completed", "2026-12-11T18:00:00Z"))).toEqual([["zz-p", 1], ["zz-q", 2], ["zz-r", 3], ["zz-s", 3]]);
    expect(on("completed", null)).toEqual(["holes-won-ratio"]);
    for (const chain of [on("live", null), on("completed", "2026-12-12T00:00:00Z")]) expect(places(chain)[0]).toEqual(["zz-q", 1]);
  });

  it("the steps as stored: a column that cannot be read is the app's own chain, and an empty list is the committee's answer", () => {
    expect(tiebreakersFrom('["most-wins"]')).toEqual(["most-wins"]);
    expect(tiebreakersFrom("[]")).toEqual([]);
    for (const unread of ["", "not a list", "null", "{}"]) expect(tiebreakersFrom(unread), unread).toEqual(DEFAULT_TIEBREAKERS);
  });
});
