import { describe, it, expect } from "vitest";
import { cupResultOf, cupTally, cupTargetFor, cupTargetRefusal, cupVerdict, pointsToWin, type CupMatchInput, type CupSide, type CupVerdict } from "../domain/cup";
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
const WON_BY_A: CupMatchInput = { holes: card("AAAAAAAAAA"), conceded: null }; // 10 up with 8 to play
const WON_BY_B: CupMatchInput = { holes: card("BBBBBBBBBB"), conceded: null };
const HALVED: CupMatchInput = { holes: card("H".repeat(18)), conceded: null };
const IN_PLAY: CupMatchInput = { holes: card("AH"), conceded: null }; // 1 UP thru 2: no points yet

/**
 * A score these cards cannot make — the ONE error a sweep may step over. Anything else `cupAt` throws (its own tally guard
 * below, an assertion) is a failure, and a sweep that caught every error would skip a wrong tally in silence.
 */
class CannotBuild extends Error {}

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
    throw new CannotBuild(`zz-fu6: cannot build ${a}-${b} with ${left} left from ${matches} matches + ${outside}`);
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

  /**
   * A HALF-POINT OUTSIDE THE MATCHES (`addCupPoint` takes ½). 28 matches and a ½ point is 28½ points, 57 halves; more
   * than half is 29 halves, 14½ (the other team can have at most 14). Before this the default was 28½ / 2 + ½ = 14¾, a
   * score nobody can have: printed "14½ to win" while 14½ was not enough, with "needs 0" (¼) beside it.
   */
  it("with a half point outside the matches, the default is still a score a team can have", () => {
    for (const [points, hand] of [[28.5, 14.5], [29.5, 15], [12.5, 6.5], [0.5, 0.5], [1.5, 1]] as const) {
      expect(targetByHand(points)).toBe(hand);
      expect(pointsToWin(0, points)).toBe(hand);
    }
  });
});

/**
 * THE TARGET THE ORGANIZER TYPES (`cupTargetFor`, and `setCupSettings`, which refuses with the same rule). A typed
 * target MEANS "more than half", fixed early (the Golf Pro's ruling, 8 Dec 2026). By hand, in half points:
 *   - at or below half it never stands: the other team, left with p - t, could have t too;
 *   - before every lineup is out (`totalKnown` false) any figure above half of the points so far stands: the organizer
 *     may know the planned total;
 *   - once every lineup is out it stands only as THE more-than-half figure, the smallest t the other team cannot equal.
 */
describe("matrix: a typed target stands only as more than half", () => {
  it("28 points: 14 is refused, 14½ stands, 15 stands only before every lineup is out; 29 points: 15 and nothing else", () => {
    expect([cupTargetFor(14, 28, true), cupTargetFor(14.5, 28, true), cupTargetFor(15, 28, true)]).toEqual([0, 14.5, 0]);
    expect([cupTargetFor(14, 28, false), cupTargetFor(14.5, 28, false), cupTargetFor(15, 28, false)]).toEqual([0, 14.5, 15]);
    expect([cupTargetFor(14.5, 29, true), cupTargetFor(15, 29, true), cupTargetFor(15.5, 29, true)]).toEqual([0, 15, 0]);
    // Nothing lined up yet: any target stands (there is no half to be under). 0 is "more than half", never a target.
    expect([cupTargetFor(14.5, 0, false), cupTargetFor(14.5, 0, true), cupTargetFor(0, 28, true)]).toEqual([14.5, 14.5, 0]);
  });

  it("every typed half point against every total up to 40, both before and after every lineup is out", () => {
    for (let halves = 1; halves <= 80; halves += 1) {
      const points = halves / 2;
      for (let t2 = 1; t2 <= 90; t2 += 1) {
        const typed = t2 / 2;
        const otherCouldHaveIt = points - typed >= typed;
        expect(cupTargetFor(typed, points, false), `${typed} of ${points}, lineups still to come`).toBe(otherCouldHaveIt ? 0 : typed);
        expect(cupTargetFor(typed, points, true), `${typed} of ${points}, every lineup out`).toBe(typed === targetByHand(points) ? typed : 0);
      }
      // The default always stands (empty box: always valid), and half a point under it never does.
      for (const known of [false, true]) {
        expect(cupTargetFor(pointsToWin(0, points), points, known)).toBe(targetByHand(points));
        expect(cupTargetFor(targetByHand(points) - 0.5, points, known)).toBe(0);
      }
    }
  });

  it("the save's words name the figure that stands", () => {
    expect(cupTargetRefusal(15, 28, true)).toBe("Points to win for 28 points is 14½, more than half. Type 14½, or leave it empty.");
    expect(cupTargetRefusal(14, 28, true)).toBe("Points to win for 28 points is 14½, more than half. Type 14½, or leave it empty.");
    expect(cupTargetRefusal(14.5, 28, true)).toBeNull();
    expect(cupTargetRefusal(0, 28, true)).toBeNull();
    // Before every lineup is out: above half of the points so far (8, so 4½ at least).
    expect(cupTargetRefusal(4, 8, false)).toBe("Points to win must be more than half of the 8 points lined up so far: 4½ at least. Or leave it empty.");
    expect(cupTargetRefusal(14.5, 8, false)).toBeNull();
  });
});

/**
 * A TYPED TARGET ABOVE HALF (the Golf Pro's ruling, 8 Dec 2026). Once every point is played the side with MORE points
 * wins; a holder keeps the cup only on LEVEL points, never while behind. Worked by hand on 28 points: 14½–13½ with
 * nothing left is more than half for A, so A has won, whoever holds it; 14–14 is level, the holder's or shared.
 * Before the last lineup a typed 15 is "more than half, fixed early": A on 15 has won (15 is more than half of 28).
 */
describe("matrix: a typed target above half gives way to more than half", () => {
  it("typed 15 of 28, every point played, 14½–13½, no holder: won by A, never 'Halved 14½–13½'", () => {
    const t = cupAt(28, 0, 14.5, 13.5, 0);
    const verdict = cupVerdict(t, 15, null);
    expect(verdict).toEqual({ kind: "won", by: "A" });
    const result = cupResultOf({ teams: TEAMS, tally: t, verdict, holder: null });
    expect([result.outcome, result.champion, result.scoreLine]).toEqual(["won", "A", "zz Oaks 14½–13½"]);
  });
  it("the same with B holding: won by A, not retained by a holder who is behind", () => {
    expect(cupVerdict(cupAt(28, 0, 14.5, 13.5, 0), 15, "B")).toEqual({ kind: "won", by: "A" });
  });
  it("typed 15 of 28, 14–14: retained by the holder B; with no holder, tied", () => {
    expect(cupVerdict(cupAt(28, 0, 14, 14, 0), 15, "B")).toEqual({ kind: "retained", by: "B" });
    expect(cupVerdict(cupAt(28, 0, 14, 14, 0), 15, null)).toEqual({ kind: "tied" });
  });
  it("typed 15 before the last lineup is out: A reaching 15 has won", () => {
    // Twenty matches lined up (the last eight not yet): A 15, B 3, two still out.
    expect(cupVerdict(cupAt(20, 0, 15, 3, 2), 15, null, false)).toEqual({ kind: "won", by: "A" });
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
   * A TYPED TARGET AT OR BELOW HALF IS NOT READ (the target finding, after #1601). 28 matches and an outside point
   * (29), typed at 14: half of 29 is 14½, so both teams can reach 14 and #1601's board said B "needs 0" on 14 with two
   * matches out, a team told it needs nothing that has not won. By hand, by counting half points: 29 points is 58
   * halves; more than half is 30 halves, 15 points. So the cup is decided at 15: A on 13 needs 2, B on 14 needs 1,
   * and two matches can still take either there, open. A 15, B 14, nothing left: A reached 15, A's.
   */
  it("a typed target the other team can also reach is not read: 'more than half' decides, and nobody needs 0", () => {
    expect(cupVerdict(cupAt(28, 1, 13, 14, 2), 14, null)).toEqual({ kind: "open", needA: 2, needB: 1 });
    expect(cupVerdict(cupAt(28, 1, 15, 14, 0), 14, "B")).toEqual({ kind: "won", by: "A" });
    // A cup saved with 14 of 28 (half exactly) and level 14-14 at the end: shared, or the holder's, never won.
    expect(cupVerdict(cupAt(28, 0, 14, 14, 0), 14, null)).toEqual({ kind: "tied" });
    expect(cupVerdict(cupAt(28, 0, 14, 14, 0), 14, "A")).toEqual({ kind: "retained", by: "A" });
    // 14-13 with one out under the stored 14: not a "needs 0" either. By hand 14½ decides: A needs ½, B 1½.
    expect(cupVerdict(cupAt(28, 0, 14, 13, 1), 14, null)).toEqual({ kind: "open", needA: 0.5, needB: 1.5 });
  });

  /**
   * NO OPEN CUP EVER SAYS "NEEDS 0". Every score of a 12-match cup with an outside point, under every typed target from
   * ½ to 13 and the empty one: if the verdict is open, both needs are at least ½. By hand, a team that needs nothing has
   * reached a target over half, so the other team is behind it and cannot draw level: it has won.
   */
  it("an open cup never tells a team it needs 0, whatever target was typed", () => {
    let open = 0;
    let ends = 0;
    for (let typed = 0; typed <= 13; typed += 0.5) {
      for (let left = 0; left <= 12; left += 1) {
        for (let aHalves = 0; aHalves <= 2 * (12 - left) + 2; aHalves += 1) {
          const a = aHalves / 2;
          const b = 13 - left - a;
          if (b < 0) continue;
          let t;
          try {
            t = cupAt(12, 1, a, b, left);
          } catch (e) {
            if (e instanceof CannotBuild) continue; // a score these cards cannot make (the outside point is A's)
            throw e;
          }
          // Every point played: more points wins, whoever holds it; a holder keeps it only on level points (the Golf Pro).
          if (left === 0) {
            ends += 1;
            for (const holder of ["A", "B", null] as const) {
              const end = cupVerdict(t, typed, holder);
              const byHandEnd = a > b ? { kind: "won", by: "A" } : b > a ? { kind: "won", by: "B" } : holder ? { kind: "retained", by: holder } : { kind: "tied" };
              expect(end, `${a}-${b} final, typed ${typed}, holder ${holder ?? "none"}`).toEqual(byHandEnd);
            }
          }
          const v = cupVerdict(t, typed, null);
          if (v.kind !== "open") continue;
          open += 1;
          expect([v.needA! >= 0.5, v.needB! >= 0.5], `${a}-${b}, ${left} left, typed ${typed}`).toEqual([true, true]);
        }
      }
    }
    // CONTROL: the sweep met open cups to judge.
    expect(open).toBeGreaterThan(100);
    // CONTROL, by hand: every final score the cards can make is judged. With A's outside point, A has 1 to 13 in half
    // points (25 scores; under 1 the cards would need a negative win), under each of the 27 typed figures 0 to 13: 675.
    expect(ends, "final scores judged").toBe(25 * 27);
  });
  it("CONTROL for FU6-b: the same final with the target left to the app (15 of 29) is tied", () => {
    expect(cupVerdict(cupAt(28, 1, 14.5, 14.5, 0), 0, null)).toEqual({ kind: "tied" });
    expect(cupVerdict(cupAt(28, 1, 14.5, 14.5, 0), 0, "B")).toEqual({ kind: "retained", by: "B" });
  });
});
