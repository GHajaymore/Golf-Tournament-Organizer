import { describe, it, expect } from "vitest";
import { cutLineOutcome, cutLineRows, cutPlaces, type CutLineRow, type CutRule } from "../domain/cut";

/**
 * A PERCENTAGE CUT IS SIZED ON THE PLAYERS WHO STARTED (foundation row FV5; the Golf Pro's ruling of 8 Dec 2026).
 *
 * The Rules leave the base to the Terms of the Competition (Committee Procedures 5A); where a percentage is printed,
 * "the leading 50% of the field and ties" means the field that TEED OFF in the competition's first round:
 *
 *   places = ceil(started x percent / 100), never fewer than one, capped at the RANKED cards;
 *   a no-return started (it counts in the field) but is never through; a player who never teed off is not in it;
 *   a per-flight cut takes the percentage of each flight's starters;
 *   ties at the line are the cut's tie rule, as before ("and ties", a play-off, a countback);
 *   a count cut ("top 8") is not sized on anything and does not change.
 *
 * Worked by hand from the ruling, never from the code. The sweep at the foot takes its expected size by COUNTING
 * (the least n with n x 100 >= started x percent), a route that shares no arithmetic with `cutPlaces`.
 */

const pct = (percent: number, scope: CutRule["scope"] = "overall"): CutRule => ({ scope, mode: "percent", count: 0, percent });
const top = (count: number): CutRule => ({ scope: "overall", mode: "count", count, percent: 0 });

/**
 * A flight's rows as `cutLineRows` hands them over: `ranked` returned cards in finishing order on strokes 70, 71, …
 * (every score different, so no line falls in a tie unless a cell makes one), then `noReturns` starters at rank 0.
 */
function field(ranked: number, noReturns: number, flight: string | null = null, prefix = "p"): CutLineRow[] {
  const rows: CutLineRow[] = [];
  for (let i = 0; i < ranked; i += 1) rows.push({ id: `${prefix}${i + 1}`, groupId: flight, rank: i + 1, score: 70 + i });
  for (let i = 0; i < noReturns; i += 1) rows.push({ id: `${prefix}nr${i + 1}`, groupId: flight, rank: 0, score: Number.NaN });
  return rows;
}
const through = (rows: CutLineRow[], rule: CutRule) => cutLineOutcome(rows, rule, "ties", []).through;

describe("FV5: top 50% of 20 starters with 4 no-returns", () => {
  it("is 10 places, filled from the 16 ranked cards (it was 8, 50% of the 16)", () => {
    const rows = field(16, 4);
    const out = through(rows, pct(50));
    expect(out.size).toBe(10);
    // The ten best ranked cards, and no no-return.
    expect([...out].sort()).toEqual(["p1", "p10", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
    for (let i = 1; i <= 4; i += 1) expect(out.has(`pnr${i}`)).toBe(false);
  });

  it("and ties: two more level with 10th both go through (12)", () => {
    const rows = field(16, 4);
    rows[10].score = rows[9].score; // 11th level with 10th
    rows[11].score = rows[9].score; // 12th too
    expect(through(rows, pct(50)).size).toBe(12);
  });

  it("under a play-off the tie at 10th waits for the committee, for the places left of TEN", () => {
    const rows = field(16, 4);
    rows[10].score = rows[9].score;
    const out = cutLineOutcome(rows, pct(50), "playoff", []);
    expect(out.through.size).toBe(9);
    expect(out.undecided).toHaveLength(1);
    expect(out.undecided[0].playerIds).toEqual(["p10", "p11"]);
    expect(out.undecided[0].places).toBe(1);
  });

  it("2 never teed off, 2 no-returns: the base is the 18 who started, so 9", () => {
    // The two who never teed off have no row at all (`cutLineRows` is given only the starters).
    expect(through(field(16, 2), pct(50)).size).toBe(9);
  });
});

describe("rounding up", () => {
  it("15 starters at 50% is 7.5, so 8", () => {
    expect(through(field(15, 0), pct(50)).size).toBe(8);
    expect(through(field(12, 3), pct(50)).size).toBe(8);
  });

  it("21 starters, 3 no-returns, at 50% is 10.5, so 11 (on the 18 cards it would have been 9)", () => {
    expect(through(field(18, 3), pct(50)).size).toBe(11);
  });

  it("25% of 9 starters with 2 no-returns is 2.25, so 3", () => {
    expect(through(field(7, 2), pct(25)).size).toBe(3);
  });
});

describe("the cap: never more places than ranked cards", () => {
  it("50% of 20 starters with only 6 ranked cards is 6, never a no-return", () => {
    const out = through(field(6, 14), pct(50));
    expect(out.size).toBe(6);
    expect([...out].every((id) => !id.includes("nr"))).toBe(true);
  });

  it("nobody ranked sends nobody, whatever the starters", () => {
    expect(through(field(0, 8), pct(50)).size).toBe(0);
    expect(cutPlaces(pct(50), 8, 0)).toBe(0);
  });

  it("one ranked card of five starters at 10% is still one (never fewer than one)", () => {
    expect(through(field(1, 4), pct(10)).size).toBe(1);
  });
});

describe("per flight: each flight's own starters", () => {
  it("A: 10 started, 2 no-returns -> 5; B: 6 started, none -> 3", () => {
    const rows = [...field(8, 2, "A", "a"), ...field(6, 0, "B", "b")];
    const out = through(rows, pct(50, "perFlight"));
    expect([...out].filter((id) => id.startsWith("a")).sort()).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    expect([...out].filter((id) => id.startsWith("b")).sort()).toEqual(["b1", "b2", "b3"]);
  });

  it("another flight's no-returns do not move this flight's line", () => {
    const quiet = [...field(8, 0, "A", "a"), ...field(6, 0, "B", "b")];
    const noisy = [...field(8, 0, "A", "a"), ...field(6, 6, "B", "b")];
    const inA = (rows: CutLineRow[]) => [...through(rows, pct(50, "perFlight"))].filter((id) => id.startsWith("a")).length;
    expect(inA(quiet)).toBe(4);
    expect(inA(noisy)).toBe(4);
    // B: 12 starters at 50% is 6, all six of its ranked cards.
    expect([...through(noisy, pct(50, "perFlight"))].filter((id) => id.startsWith("b")).length).toBe(6);
  });
});

describe("through the board's own rows (`cutLineRows`)", () => {
  const base = { net: 0, points: 0, levelPoints: 0, parThru: 72 };
  it("a no-return in the standings and a withdrawal after starting both count; a non-starter does not", () => {
    // Ten in the field: six ranked, s7 a no-return (in the standings, unranked), s8 never teed off (in the
    // standings, unranked, NOT a starter); w9 withdrew after teeing off (out of the standings, a starter).
    const standings = [
      ...[1, 2, 3, 4, 5, 6].map((i) => ({ ...base, gross: 70 + i, player: { id: `s${i}` }, rank: i, ranked: true })),
      { ...base, gross: 40, player: { id: "s7" }, rank: 0, ranked: false },
      { ...base, gross: 0, player: { id: "s8" }, rank: 0, ranked: false },
    ];
    const started = [1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: `s${i}` })).concat([{ id: "w9" }]);
    const rows = cutLineRows(standings, "gross", started);
    // Eight starters at 50%: 4 (on the six cards it would have been 3).
    expect([...through(rows, pct(50))].sort()).toEqual(["s1", "s2", "s3", "s4"]);
    // 75% of eight is 6: every ranked card, and neither the no-return nor the withdrawal.
    expect([...through(rows, pct(75))].sort()).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
  });
});

describe("CONTROL: a count cut is not sized on anybody", () => {
  it("top 8 of 20 starters with 4 no-returns is 8, as before FV5", () => {
    expect(through(field(16, 4), top(8)).size).toBe(8);
  });

  it("top 8 with only 6 ranked cards is 6, as before", () => {
    expect(through(field(6, 14), top(8)).size).toBe(6);
  });

  it("with nobody missing a card a percentage is what it always was", () => {
    expect(through(field(20, 0), pct(50)).size).toBe(10);
    expect(through(field(9, 0), pct(50)).size).toBe(5);
  });
});

describe("sweep: every field from 1 to 28 starters, every number of no-returns, five percentages", () => {
  /** The least n with n x 100 >= started x percent, by counting up: the ruling's "rounded up", no Math.ceil. */
  const byCounting = (started: number, percent: number) => {
    let n = 0;
    while (n * 100 < started * percent) n += 1;
    return n;
  };
  it("places = max(1, rounded-up share of the starters), capped at the ranked; never a no-return", () => {
    for (const percent of [10, 25, 33, 50, 75]) {
      for (let started = 1; started <= 28; started += 1) {
        for (let noReturns = 0; noReturns <= started; noReturns += 1) {
          const ranked = started - noReturns;
          const out = through(field(ranked, noReturns), pct(percent));
          const want = ranked === 0 ? 0 : Math.min(ranked, Math.max(1, byCounting(started, percent)));
          expect({ percent, started, noReturns, size: out.size }).toEqual({ percent, started, noReturns, size: want });
          expect([...out].some((id) => id.includes("nr"))).toBe(false);
        }
      }
    }
  });
});
