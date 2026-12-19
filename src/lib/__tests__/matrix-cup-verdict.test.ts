import { describe, it, expect } from "vitest";
import { cupResultOf, cupTally, cupVerdict, pointsToWin, type CupMatchInput, type CupSide, type CupVerdict } from "../domain/cup";
import type { HoleResult } from "../domain/types";

/**
 * THE TEAM CUP'S VERDICT AT ITS BOUNDARIES (foundation row FU6).
 *
 * Won, retained and halved are each decided by half a point, so every cell sits on a boundary. Worked from the
 * format's published rules (the Ryder Cup shape the app plays, `domain/cup.ts`), never from the code:
 *
 *   a point a match won, half a point each for a match halved, and any points outside the matches on top;
 *   the cup goes to the first team to reach the points to win: a typed target, or "more than half of every point
 *   there is" (14½ of 28, 6½ of 12, 7 of 13);
 *   a named holder keeps the cup on a tie, and keeps it the moment the challenger can no longer reach the target
 *   (14 of 28 in a Ryder Cup); with no holder a tie is halved; a tie is never "won".
 *
 * The independent route is `byHand` at the foot: it plays out EVERY way the undecided matches can still fall and
 * asks which results are still possible, sharing no arithmetic with `cupVerdict` (which subtracts and compares).
 * Halves come from halved matches on real cards, through `cupTally`, never from a tally typed in by hand.
 */

const card = (s: string): HoleResult[] => [...s.padEnd(18, "-")].map((c) => (c === "-" ? null : (c as HoleResult)));
const WON_BY_A: CupMatchInput = { holes: card("AAAAAAAAAA"), startHole: 1, conceded: null }; // 10 up with 8 to play
const WON_BY_B: CupMatchInput = { holes: card("BBBBBBBBBB"), startHole: 1, conceded: null };
const HALVED: CupMatchInput = { holes: card("H".repeat(18)), startHole: 1, conceded: null };
const IN_PLAY: CupMatchInput = { holes: card("AH"), startHole: 1, conceded: null }; // 1 UP thru 2: no points yet

/**
 * A cup of `matches` matches (plus `outside` outside points, all awarded) standing at `a`-`b` with `left` matches
 * still in play. The points come from real match cards: wins, and one or two halves where a score needs a half.
 */
function cupAt(matches: number, outside: number, a: number, b: number, left: number, outsideTo: CupSide = "A") {
  const outA = outsideTo === "A" ? outside : 0;
  const outB = outside - outA;
  const am = a - outA;
  const bm = b - outB;
  const halves = am % 1 === 0.5 ? 1 : am > 0 && bm > 0 ? 2 : 0;
  const winsA = am - halves / 2;
  const winsB = bm - halves / 2;
  if (winsA < 0 || winsB < 0 || winsA % 1 !== 0 || winsB % 1 !== 0 || winsA + winsB + halves + left !== matches) {
    throw new Error(`zz-fu6: cannot build ${a}-${b} with ${left} left from ${matches} matches + ${outside}`);
  }
  const list: CupMatchInput[] = [
    ...Array.from({ length: winsA }, () => WON_BY_A),
    ...Array.from({ length: winsB }, () => WON_BY_B),
    ...Array.from({ length: halves }, () => HALVED),
    ...Array.from({ length: left }, () => IN_PLAY),
  ];
  const outsidePoints = outside > 0 ? [{ side: outsideTo, points: outside }] : [];
  const t = cupTally(list, outsidePoints);
  // The tally reads the cards the way a scoreboard does: guard the fixture before trusting a verdict on it.
  expect([t.a, t.b, t.total, t.decided, t.inPlay]).toEqual([a, b, matches, matches - left, left]);
  return t;
}

/** The target by hand: the smallest score in half points that the other team cannot also reach. */
function targetByHand(points: number): number {
  let k = 0;
  while (k / 2 <= points - k / 2) k += 1;
  return k / 2;
}

/**
 * The verdict by hand, by playing out every future. `left` matches each still go A, halved or B.
 * A FINISHED cup: a team at the target or over it has won; otherwise the holder keeps it, or nobody has it (tied).
 * NOW: won only once a team has reached the target; retained once every future leaves the holder with the cup;
 * a cup with nothing left is its finished verdict; anything else is open, with what each team still needs.
 */
function byHand(a: number, b: number, left: number, win: number, holder: CupSide | null): CupVerdict {
  const finals: CupVerdict[] = [];
  const play = (fa: number, fb: number, n: number) => {
    if (n === 0) {
      if (fa >= win) finals.push({ kind: "won", by: "A" });
      else if (fb >= win) finals.push({ kind: "won", by: "B" });
      else finals.push(holder ? { kind: "retained", by: holder } : { kind: "tied" });
      return;
    }
    play(fa + 1, fb, n - 1);
    play(fa + 0.5, fb + 0.5, n - 1);
    play(fa, fb + 1, n - 1);
  };
  play(a, b, left);
  if (a >= win) return { kind: "won", by: "A" };
  if (b >= win) return { kind: "won", by: "B" };
  if (left === 0) return finals[0];
  if (holder && finals.every((f) => f.kind === "retained" || (f.kind === "won" && f.by === holder))) {
    return { kind: "retained", by: holder };
  }
  return { kind: "open", needA: win - a, needB: win - b };
}

const TEAMS: [{ id: string; name: string; players: [] }, { id: string; name: string; players: [] }] = [
  { id: "zz-fu6-oaks", name: "zz Oaks", players: [] },
  { id: "zz-fu6-pines", name: "zz Pines", players: [] },
];

describe("matrix: pointsToWin, odd and even totals", () => {
  it("is more than half of every point there is, in half points", () => {
    for (const [points, hand] of [[28, 14.5], [29, 15], [12, 6.5], [13, 7], [5, 3], [1, 1], [2, 1.5]] as const) {
      expect(targetByHand(points)).toBe(hand);
      expect(pointsToWin(0, points)).toBe(hand);
    }
    // No matches yet: there is no target to name.
    expect(pointsToWin(0, 0)).toBe(0);
    // A typed target is the target, whatever the total.
    expect(pointsToWin(14.5, 29)).toBe(14.5);
    expect(pointsToWin(10, 28)).toBe(10);
  });
});

/**
 * THE GRID: 12 and 28 matches x no outside point or one x the target left to the app or typed x holder A, B or none
 * x the leading side A or B x the leader at target - ½ (one match in play), at the target (one in play), at target
 * + ½ (one in play), the exact tie with everything decided, and level with the last match out.
 *
 * The typed target is the committee typing the right figure for the points in play (6½, 7, 14½, 15): the same number
 * by another road, so a typed target and an empty one must agree. A typed target that the OTHER team can equal is a
 * separate case below.
 */
describe("matrix: the team cup verdict at its boundaries", () => {
  let cells = 0;
  for (const matches of [12, 28]) {
    for (const outside of [0, 1]) {
      const points = matches + outside;
      const win = targetByHand(points);
      for (const typed of [false, true]) {
        for (const holder of ["A", "B", null] as const) {
          for (const lead of ["A", "B"] as const) {
            const cases = [
              { name: "target - ½", top: win - 0.5, left: 1 },
              { name: "the target", top: win, left: 1 },
              { name: "target + ½", top: win + 0.5, left: 1 },
              { name: "the exact tie", top: points / 2, left: 0 },
              // Level with the last match out: whoever wins it reaches the target exactly, so the holder has NOT
              // kept the cup yet (the challenger can still get to it, not merely past it).
              { name: "level, one match out", top: (points - 1) / 2, left: 1 },
            ];
            for (const c of cases) {
              const other = points - c.top - c.left;
              const [a, b] = lead === "A" ? [c.top, other] : [other, c.top];
              const label = `${matches} matches + ${outside}, target ${typed ? `typed ${win}` : "left to the app"}, holder ${holder ?? "none"}: ${lead} at ${c.name} (${a}-${b}, ${c.left} left)`;
              cells += 1;
              it(label, () => {
                const t = cupAt(matches, outside, a, b, c.left, lead);
                const verdict = cupVerdict(t, typed ? win : 0, holder);
                expect(verdict).toEqual(byHand(a, b, c.left, win, holder));
                if (c.left === 0) {
                  // A tie is never won: the holder keeps it, or it is halved.
                  expect(verdict).toEqual(holder ? { kind: "retained", by: holder } : { kind: "tied" });
                  expect(cupResultOf({ teams: TEAMS, tally: t, verdict, holder }).outcome).toBe("halved");
                }
              });
            }
          }
        }
      }
    }
  }
  it("CONTROL: the grid reached every cell", () => {
    expect(cells).toBe(2 * 2 * 2 * 3 * 2 * 5);
  });
});

describe("matrix: the cup's named boundaries, by hand", () => {
  it("28 matches: the holder keeps the cup on 14 with a match still out; the challenger needs 14½", () => {
    // Holder A on 14, B on 13, one match in play. B's best is 14: level, and level is the holder's.
    expect(cupVerdict(cupAt(28, 0, 14, 13, 1), 0, "A")).toEqual({ kind: "retained", by: "A" });
    // B holding instead: A needs ½ from the last match, B a whole point more than it can win.
    expect(cupVerdict(cupAt(28, 0, 14, 13, 1), 0, "B")).toEqual({ kind: "open", needA: 0.5, needB: 1.5 });
    // Nobody holding: still open.
    expect(cupVerdict(cupAt(28, 0, 14, 13, 1), 0, null)).toEqual({ kind: "open", needA: 0.5, needB: 1.5 });
  });

  it("13 points (12 matches and an outside point): 6½ each is a tie, never a win", () => {
    const t = cupAt(12, 1, 6.5, 6.5, 0);
    expect(cupVerdict(t, 0, null)).toEqual({ kind: "tied" });
    expect(cupVerdict(t, 0, "B")).toEqual({ kind: "retained", by: "B" });
    // 7 of 13 wins.
    expect(cupVerdict(cupAt(12, 1, 7, 5, 1), 0, "B")).toEqual({ kind: "won", by: "A" });
  });

  /**
   * "MORE THAN HALF" OF A LINEUP NOT YET MADE IS NOT A TARGET: with no target typed, nothing is decided until every
   * session has its lineup (`totalKnown`).
   */
  it("target left to the app, a session not lined up: nothing is decided, whatever the score", () => {
    for (const [a, b, left] of [[5, 3, 0], [8, 0, 0], [4, 4, 0], [3, 2, 3]] as const) {
      for (const holder of ["A", "B", null] as const) {
        expect(cupVerdict(cupAt(8, 0, a, b, left), 0, holder, false)).toEqual({ kind: "open", needA: null, needB: null });
      }
    }
  });

  it("a typed target with a session not lined up: reaching it wins, and short of it the cup is open", () => {
    // Friday's eight matches of a 28-match cup typed at 14½; Saturday not yet lined up. Two Friday matches still out.
    expect(cupVerdict(cupAt(8, 0, 4, 2, 2), 14.5, null, false)).toEqual({ kind: "open", needA: 10.5, needB: 12.5 });
    expect(cupVerdict(cupAt(8, 0, 4, 2, 2), 14.5, "A", false)).toEqual({ kind: "open", needA: 10.5, needB: 12.5 });
    // The typed target is honoured with or without the lineup: 14½ reached is won.
    expect(cupVerdict(cupAt(16, 0, 14.5, 0.5, 1), 14.5, "B", false)).toEqual({ kind: "won", by: "A" });
  });

  /**
   * FINDING (FU6-a), red on main f9849f58e. A typed target with a session not yet lined up, and every match that
   * EXISTS decided: Friday's eight matches of a 28-match cup typed at 14½ finish 5-3, Saturday is not lined up.
   * Worked by hand: 5 is 9½ short of 14½ and twenty matches are still to be lined up, so the cup is OPEN (A needs 9½,
   * B 11½). `cupVerdict` reads "nothing left" off the matches that exist and says "tied" (no holder) or "retained"
   * (holder), and `cupResultOf` turns either into a HALVED cup, which `cupFinishingPositions` then ranks everybody 1st
   * on. Reachable: `cupBoard` passes `totalKnown = false` exactly when a session has no announced lineup, and
   * `setCupSettings` takes any typed target. Same trap as "count what there SHOULD be" in knockouts-and-leagues.md.
   */
  it("FU6-a (fixed): a typed target, Friday finished 5-3, Saturday not lined up, is open, not tied", () => {
    const friday = cupAt(8, 0, 5, 3, 0);
    const verdict = cupVerdict(friday, 14.5, null, false);
    expect(verdict).toEqual({ kind: "open", needA: 9.5, needB: 11.5 });
    // And so never stored as a halved cup: no "halved" result, nobody placed in a season.
    expect(cupResultOf({ teams: TEAMS, tally: friday, verdict, holder: null }).outcome).toBe("open");
  });
  it("FU6-a (fixed): the same with a holder is open, not retained", () => {
    const friday = cupAt(8, 0, 4, 4, 0);
    const verdict = cupVerdict(friday, 14.5, "A", false);
    expect(verdict).toEqual({ kind: "open", needA: 10.5, needB: 10.5 });
    expect(cupResultOf({ teams: TEAMS, tally: friday, verdict, holder: "A" }).outcome).toBe("open");
  });

  /**
   * FINDING (FU6-b), red on main f9849f58e. A typed target the other team can EQUAL: the committee types 14½ for a
   * 28-match cup and then adds one outside point (a team net total), so 29 points are in play and 14½-14½ is a
   * possible final. Worked by hand: both teams reached the target, so neither reached it FIRST in any sense the
   * verdict can see; level is the holder's, or halved, never won. `cupVerdict` checks A before B and says
   * "won by A" — swap the teams' order and the other team wins the same cup. `setCupSettings` does not refuse a target
   * at or below half the points in play.
   */
  it("FU6-b (fixed): 14½-14½ under a typed 14½ with 29 points in play is not won by whoever is listed first", () => {
    const t = cupAt(28, 1, 14.5, 14.5, 0);
    expect(cupVerdict(t, 14.5, null)).toEqual({ kind: "tied" });
    // The outside point to the other team: the same final, the same verdict.
    expect(cupVerdict(cupAt(28, 1, 14.5, 14.5, 0, "B"), 14.5, null)).toEqual({ kind: "tied" });
  });

  /**
   * THE HOLDER'S TIE AT THE END (`left === 0`). #1599 found that turning it into "won" stayed green: with a target
   * over half the points the holder is "retained" earlier (the challenger cannot reach the target), so only a target
   * the other team can equal ever gets there. By hand: 14½-14½, everything decided, a typed 14½ of 29; both are level,
   * so the holder keeps the cup, the result is halved, and nobody is the champion.
   */
  it("the holder's tie with everything decided is retained and halved, never won (either holder)", () => {
    const t = cupAt(28, 1, 14.5, 14.5, 0);
    for (const holder of ["A", "B"] as const) {
      const verdict = cupVerdict(t, 14.5, holder);
      expect(verdict).toEqual({ kind: "retained", by: holder });
      const result = cupResultOf({ teams: TEAMS, tally: t, verdict, holder });
      expect([result.outcome, result.champion]).toEqual(["halved", null]);
    }
  });

  /**
   * A TYPED TARGET AT OR BELOW HALF IS NOT READ. 28 matches and an outside point (29), typed at 14: half of 29 is
   * 14½, so both teams can reach 14. By hand, in half points: 29 points is 58 halves; more than half is 30 halves, 15
   * points. So the cup is decided at 15: A on 13 needs 2, B on 14 needs 1, and two matches can still take either
   * there, open. A 15, B 14, nothing left: A reached 15, A's.
   */
  it("a typed target the other team can also reach is not read: 'more than half' decides, and nobody needs 0", () => {
    expect(cupVerdict(cupAt(28, 1, 13, 14, 2), 14, null)).toEqual({ kind: "open", needA: 2, needB: 1 });
    expect(cupVerdict(cupAt(28, 1, 15, 14, 0), 14, "B")).toEqual({ kind: "won", by: "A" });
  });
  it("CONTROL for FU6-b: the same final with the target left to the app (15 of 29) is tied", () => {
    expect(cupVerdict(cupAt(28, 1, 14.5, 14.5, 0), 0, null)).toEqual({ kind: "tied" });
    expect(cupVerdict(cupAt(28, 1, 14.5, 14.5, 0), 0, "B")).toEqual({ kind: "retained", by: "B" });
  });
});

// Imported here, not on the first line, so that #1604 (which rewrites the first import) meets no change of ours there.
import { cupFinishingPositions, cupKeepsAt, cupResultNote, cupTargetFor } from "../domain/cup";
import { cupVerdictLine } from "@/components/CupScoreboard";
import { cupProgress, reportRibbon, type ReportMatch } from "../domain/final-report";

/**
 * THE THREE RULES OF ITEM 1, worked from match play's rules and not from `cupVerdict`. A point a match won, half a
 * point a match halved; a cup is won by a team that has reached the points to win and that the other team can no
 * longer draw level with; level at the end is the holder's, or halved; and nothing is over while a session's matches
 * are still to be lined up (count what there SHOULD be, not the rows that exist).
 */
describe("matrix: no early verdict, a tie is never won (item 1)", () => {
  type Side = { id: string; name: string; players: Array<{ id: string; name: string }> };
  const PLAYED: [Side, Side] = [
    { id: "zz-item1-oaks", name: "zz Oaks", players: [{ id: "zz-item1-a1", name: "zz Ash" }, { id: "zz-item1-a2", name: "zz Alder" }] },
    { id: "zz-item1-pines", name: "zz Pines", players: [{ id: "zz-item1-b1", name: "zz Birch" }, { id: "zz-item1-b2", name: "zz Beech" }] },
  ];

  /**
   * Friday's eight matches of a 28-match cup finish 5-3, typed target 14½, Saturday not lined up. By hand: twenty
   * matches are still to come, so A (5) can still reach 14½ (needs 9½) and so can B (3, needs 11½): open, whoever
   * holds it. Open is never a halved cup and places nobody in a season.
   */
  it("Friday 5-3 under a typed 14½, Saturday not lined up: open, never halved, nobody placed (every holder)", () => {
    const friday = cupAt(8, 0, 5, 3, 0);
    for (const holder of ["A", "B", null] as const) {
      const verdict = cupVerdict(friday, 14.5, holder, false);
      expect(verdict, `holder ${holder ?? "none"}`).toEqual({ kind: "open", needA: 9.5, needB: 11.5 });
      const result = cupResultOf({ teams: PLAYED, tally: friday, verdict, holder });
      expect([result.outcome, result.champion]).toEqual(["open", null]);
      expect(cupFinishingPositions(result)).toEqual([]);
    }
  });
  it("CONTROL: the same 5-3 as a whole 8-match cup (every lineup out, more than half is 4½) is won and places everybody", () => {
    const whole = cupAt(8, 0, 5, 3, 0);
    const verdict = cupVerdict(whole, 0, "B", true);
    expect(verdict).toEqual({ kind: "won", by: "A" });
    const ranks = cupFinishingPositions(cupResultOf({ teams: PLAYED, tally: whole, verdict, holder: "B" })).map((p) => [p.playerId, p.rank]);
    expect(ranks).toEqual([["zz-item1-a1", 1], ["zz-item1-a2", 1], ["zz-item1-b1", 3], ["zz-item1-b2", 3]]);
  });

  /**
   * 28 matches and one outside point (29), typed 14½: both teams can reach it. 14½-14½ with every point decided is
   * LEVEL: halved with no holder, the holder's (retained, halved, nobody champion) with one. Which team the outside
   * point went to decides nothing, so the verdict is the same with it on either side.
   */
  it("14½ each of 29 under a typed 14½: tied with no holder, retained and halved with either holder, either team order", () => {
    for (const outsideTo of ["A", "B"] as const) {
      const t = cupAt(28, 1, 14.5, 14.5, 0, outsideTo);
      expect(cupVerdict(t, 14.5, null), `outside point to ${outsideTo}`).toEqual({ kind: "tied" });
      for (const holder of ["A", "B"] as const) {
        const verdict = cupVerdict(t, 14.5, holder);
        expect(verdict, `outside point to ${outsideTo}, holder ${holder}`).toEqual({ kind: "retained", by: holder });
        const result = cupResultOf({ teams: PLAYED, tally: t, verdict, holder });
        expect([result.outcome, result.champion]).toEqual(["halved", null]);
        expect(cupFinishingPositions(result).map((p) => p.rank)).toEqual([1, 1, 1, 1]);
      }
    }
  });

  /**
   * CONTROL: a target over half is won the moment it is reached. 14½ of 28: the other team can have at most 13½, so a
   * team on 14½ has won with four matches still out, whoever holds it, either team leading, and before the last lineup.
   */
  it("CONTROL: 14½ of 28 wins the moment it is reached, with matches still out", () => {
    for (const holder of ["A", "B", null] as const) {
      expect(cupVerdict(cupAt(28, 0, 14.5, 9.5, 4), 14.5, holder)).toEqual({ kind: "won", by: "A" });
      expect(cupVerdict(cupAt(28, 0, 9.5, 14.5, 4), 14.5, holder)).toEqual({ kind: "won", by: "B" });
      expect(cupVerdict(cupAt(28, 0, 14.5, 9.5, 4), 0, holder)).toEqual({ kind: "won", by: "A" });
      expect(cupVerdict(cupAt(20, 0, 14.5, 1.5, 4), 14.5, holder, false)).toEqual({ kind: "won", by: "A" });
    }
  });

  /**
   * THE HOLDER'S CLINCH UNDER A LOW TARGET (the PE's read of #1745). 14-13 of 28, one match out, 14 typed. By hand, the
   * last match leaves 15-13, 14½-13½ or 14-14. Holder A has the cup in all three, so it is A's now. With B holding,
   * 14-14 is B's and 15-13 is A's; with nobody holding, 14-14 is shared: both still open, A ½ short of 14½, B 1½.
   */
  it("14-13 of 28, one match out, typed 14: kept by holder A; open with B holding, or nobody", () => {
    const t = cupAt(28, 0, 14, 13, 1);
    expect(cupVerdict(t, 14, "A")).toEqual({ kind: "retained", by: "A" });
    expect(cupVerdict(t, 14, "B")).toEqual({ kind: "open", needA: 0.5, needB: 1.5 });
    expect(cupVerdict(t, 14, null)).toEqual({ kind: "open", needA: 0.5, needB: 1.5 });
  });

  /** Typed 4, Friday 5-3 of eight, Saturday not out: 4 is half of Friday alone, so it names no winner and no need. */
  it("typed 4, Friday 5-3, Saturday not lined up: open with no target yet, never won on Friday", () => {
    for (const holder of ["A", "B", null] as const) {
      expect(cupVerdict(cupAt(8, 0, 5, 3, 0), 4, holder, false)).toEqual({ kind: "open", needA: null, needB: null });
    }
  });

  /**
   * A HALF POINT OUTSIDE THE MATCHES: 28½ points is 57 halves, so more than half is 29 halves, 14½ (the other team can
   * have at most 14). 14½-14 is a win for the team on 14½, with the target empty, typed at 14½, or typed too low at 14.
   */
  it("28½ points: 14½ wins, and a typed 14 is read as 14½", () => {
    expect(targetByHand(28.5)).toBe(14.5);
    expect(pointsToWin(0, 28.5)).toBe(14.5);
    for (const typed of [0, 14, 14.5]) {
      expect(cupVerdict(cupAt(28, 0.5, 14.5, 14, 0), typed, "B"), `typed ${typed}`).toEqual({ kind: "won", by: "A" });
      expect(cupVerdict(cupAt(28, 0.5, 14, 14.5, 0, "B"), typed, "A"), `typed ${typed}`).toEqual({ kind: "won", by: "B" });
    }
  });

  it("the typed target that stands: above half only (CONTROL: 14½ of 28 stands; nothing lined up yet, any does)", () => {
    for (const known of [true, false]) {
      expect([14, 14.5].map((typed) => cupTargetFor(typed, 28, known))).toEqual([0, 14.5]);
      expect([14.5, 15].map((typed) => cupTargetFor(typed, 29, known))).toEqual([0, 15]);
      expect([cupTargetFor(0, 28, known), cupTargetFor(14.5, 0, known)]).toEqual([0, 14.5]);
    }
  });

  /**
   * THE REPORT NAMES ONE TEAM. 28 points, 14 typed: A wins the first thirteen matches and halves two (14), then B wins
   * the other thirteen: 14-14, level, kept by B, and no match clinched anything. And ten points, 4 typed: A wins the
   * first four, B the last six; B wins 6-4, and it was B's sixth win that passed half (5½).
   */
  it("the report never says 'B win the cup' beside a match that clinched it for A", () => {
    const won = (by: CupSide): ReportMatch => ({ a: ["zz Ash"], b: ["zz Birch"], points: by === "A" ? [1, 0] : [0, 1], final: true, label: "3&2" });
    const run = (n: number, by: CupSide) => Array.from({ length: n }, () => won(by));
    const halved: ReportMatch = { ...won("A"), points: [0.5, 0.5], label: "A/S" };
    const read = (matches: ReportMatch[], t: ReturnType<typeof cupAt>, typed: number, holder: CupSide | null) => {
      const points = t.total + t.outside;
      const verdict = cupVerdict(t, typed, holder);
      if (verdict.kind === "open") throw new Error("a finished cup is not open");
      return {
        ribbon: reportRibbon({ teams: ["zz Oaks", "zz Pines"], verdict }),
        clinchedFor: cupProgress([{ name: "Singles", matches }], pointsToWin(cupTargetFor(typed, points, true), points)).clinch?.by ?? null,
      };
    };
    const tenPoints = [...run(4, "A"), ...run(6, "B")];
    expect(read(tenPoints, cupAt(10, 0, 4, 6, 0), 4, null)).toEqual({ ribbon: "zz Pines win the cup", clinchedFor: "B" });
    const level = [...run(13, "A"), halved, halved, ...run(13, "B")];
    expect(read(level, cupAt(28, 0, 14, 14, 0), 14, "B").clinchedFor).toBeNull();
    // CONTROL: handed the figure as typed, the same ten matches credit A, the team that lost.
    expect(cupProgress([{ name: "Singles", matches: tenPoints }], 4).clinch?.by).toBe("A");
  });

  /**
   * THE BOARD'S WORDS (Golf Product Lead's ruling, 11 Dec 2026). Keeping is not winning: the holder on half keeps the
   * cup, a team on more than half wins it, and the board names the target the cup is played to, never the typed 14.
   */
  it("the board's line: the target used, what keeps it for the holder, and keep / win / shared", () => {
    const line = (t: ReturnType<typeof cupAt>, typed: number, holder: CupSide | null, known = true) => {
      const points = t.total + t.outside;
      const used = cupTargetFor(typed, points, known);
      const target = used > 0 || known ? pointsToWin(used, points) : 0;
      const at = cupKeepsAt(target, points, known);
      const teams = [{ name: "Oaks" }, { name: "Pines" }];
      const board = { teams, sessions: [], outside: [], tally: t, target, verdict: cupVerdict(t, typed, holder, known), keeps: holder && at !== null ? { by: holder, at } : null };
      return cupVerdictLine(board as unknown as Parameters<typeof cupVerdictLine>[0]);
    };
    // 12 each of 28 with four out: both need 2½ for 14½, typed 14, typed 10 or empty.
    for (const typed of [0, 10, 14, 14.5]) {
      expect(line(cupAt(28, 0, 12, 12, 4), typed, "A")).toBe("14½ to win · 14 keeps it for Oaks · Oaks need 2½, Pines need 2½.");
      expect(line(cupAt(28, 0, 12, 12, 4), typed, null)).toBe("14½ to win · Oaks need 2½, Pines need 2½.");
    }
    expect(line(cupAt(28, 1, 13, 14, 2), 0, "B")).toBe("15 to win · 14½ keeps it for Pines · Oaks need 2, Pines need 1.");
    // The holder on half with a match out keeps it; a point later they have won it.
    expect(line(cupAt(28, 0, 14, 13, 1), 14, "A")).toBe("Oaks keep the cup.");
    expect(line(cupAt(28, 0, 15, 13, 0), 14, "A")).toBe("Oaks win the cup.");
    expect(line(cupAt(28, 0, 14, 14, 0), 14, "A")).toBe("Level — Oaks keep the cup.");
    expect(line(cupAt(28, 0, 14, 14, 0), 14, null)).toBe("Level — the cup is shared.");
    // A lineup missing: what keeps it is not known yet, and nothing is tied or shared.
    expect(line(cupAt(8, 0, 4, 4, 0), 14.5, "A", false)).toBe("14½ to win · Oaks need 10½, Pines need 10½.");
    expect(line(cupAt(8, 0, 4, 4, 0), 4, "A", false)).toBe("Points to win: set once every lineup is out.");
  });
  it("what keeps the cup: half, when two teams can halve the points and more than half is the target", () => {
    expect([cupKeepsAt(14.5, 28, true), cupKeepsAt(15, 29, true), cupKeepsAt(13.5, 26, true)]).toEqual([14, 14.5, 13]);
    // 28½ cannot be halved in half points; 15 of 28 is not more than half's figure; no total yet.
    expect([cupKeepsAt(14.5, 28.5, true), cupKeepsAt(15, 28, true), cupKeepsAt(14.5, 28, false), cupKeepsAt(0, 0, true)]).toEqual([null, null, null, null]);
  });

  /**
   * NOBODY IS EVER TOLD THEY NEED 0, at any score of a 12-match cup under any typed target from 0 to 13, with every
   * lineup out or one missing, whoever holds it. A team that needs nothing more has won it, or keeps it.
   */
  it("an open cup never says 'need 0'", () => {
    let open = 0;
    for (let typed = 0; typed <= 13; typed += 0.5) {
      for (let left = 0; left <= 12; left += 1) {
        for (let a = 0; a <= 12 - left; a += 0.5) {
          const t = { a, b: 12 - left - a, total: 12, decided: 12 - left, inPlay: left, notStarted: 0, outside: 0, outsideDecided: 0 };
          for (const holder of ["A", "B", null] as const) {
            for (const known of [true, false]) {
              const v = cupVerdict(t, typed, holder, known);
              if (v.kind !== "open" || v.needA === null || v.needB === null) continue;
              open += 1;
              expect(Math.min(v.needA, v.needB), `${a}-${t.b}, ${left} left, typed ${typed}`).toBeGreaterThanOrEqual(0.5);
            }
          }
        }
      }
    }
    expect(open, "CONTROL: the sweep met open cups").toBeGreaterThan(1000);
  });

  it("the printed note never says '0 of 8 points still to be decided' (CONTROL: points left are still counted)", () => {
    const noteOf = (t: ReturnType<typeof cupAt>) =>
      cupResultNote(cupResultOf({ teams: PLAYED, tally: t, verdict: cupVerdict(t, 14.5, null, false), holder: null }));
    expect(noteOf(cupAt(8, 0, 5, 3, 0))).toBe("zz Oaks 5–3 zz Pines, with matches still to be lined up.");
    expect(noteOf(cupAt(8, 0, 4, 2, 2))).toBe("zz Oaks 4–2 zz Pines, with 2 of 8 points still to be decided.");
  });
});
