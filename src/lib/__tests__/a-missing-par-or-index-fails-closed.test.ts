import { describe, it, expect } from "vitest";
import { holeOnCard } from "../domain/hole-on-card";
import { shotsOnCard, cardWorking, NOT_ON_CARD } from "../domain/figure-working";
import { cardPoints, pickedUpHoles, type PointsTable } from "../domain/card-points";
import { adjustedGrossScore, handicapRecordFrom, type RoundForRecord } from "../domain/handicap-record";

/**
 * A MISSING PAR OR STROKE INDEX FAILS CLOSED (P44-B1, 2026-12-06).
 *
 * The Golf Pro's ruling (uncarded-course ruling, 5 Dec 2026, B1): "fail CLOSED.
 * A missing par or index is not a number; the hole is not scored and the card
 * says why. Never a default." Readers filled the gap with `?? 18` (a stroke
 * placed as if the hole were the easiest), `?? 0` (a hole scored against par
 * nought) and `?? 4` (a par-4 invented into a member's handicap record).
 *
 * Reached when the card is SHORTER than the strokes (a round's holes changed
 * after cards came in, a card replaced by a shorter one) or holds the stored
 * "missing" marker 0 on a hole.
 *
 * Every expectation here is worked by a route the code does not take:
 *
 *   - strokes are DEALT one at a time round the stroke-index ring, hardest
 *     first, a plus handicap's taken back from the easiest (Rules of
 *     Handicapping 6.2 and Appendix E) — the code works them by floor and
 *     remainder (`holeStrokesReceived`);
 *   - a Stableford point is 2 for a net par, one more for each stroke under,
 *     none below nought (Rules of Golf 21.1b), written as par + 2 + strokes −
 *     gross; the Modified table is the tournament's own, read from a lookup;
 *   - an Adjusted Gross Score needs par and strokes on EVERY hole (Rules 3.1
 *     and 3.2: net double bogey and net par are both par plus the strokes
 *     received), so a card without them gives no differential at all.
 *
 * A matrix-style cell: both round lengths, every card length from none to
 * whole, every single hole blanked (par, index, both), playing handicaps +5 to
 * 54, both points tables. Invariants, not features.
 */

const PARS18 = [4, 5, 4, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI18 = [7, 3, 15, 17, 1, 11, 13, 5, 9, 8, 2, 16, 6, 14, 10, 18, 4, 12];
const GROSS18 = [6, 4, 4, 2, 5, 7, 3, 9, 4, 5, 3, 3, 8, 4, 6, 2, 5, 5];

const PARS9 = [4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI9 = [3, 7, 9, 1, 5, 2, 8, 6, 4];
const GROSS9 = [6, 4, 4, 2, 5, 7, 3, 9, 4];

/**
 * The strokes on a hole of index `s`, dealt by hand: PH strokes go one at a
 * time to index 1, 2, … n, 1, 2, … (hardest first); a plus handicap's come
 * back from index n, n−1, … (easiest first). No index, no stroke.
 */
function dealt(ph: number, s: number | null, n: 9 | 18): number {
  if (s === null) return 0;
  let shots = 0;
  if (ph >= 0) {
    for (let k = 0; k < ph; k += 1) if ((k % n) + 1 === s) shots += 1;
  } else {
    for (let k = 0; k < -ph; k += 1) if (n - (k % n) === s) shots -= 1;
  }
  return shots;
}

/** One hole's points by the Rule (standard) or the tournament's table (modified). */
function pointsByHand(gross: number, par: number, shots: number, table: PointsTable): number {
  if (table === "standard") return Math.max(0, par + 2 + shots - gross);
  const diff = gross - shots - par;
  const MODIFIED: Record<string, number> = { "-2": 5, "-1": 2, "0": 0, "1": -1 };
  if (diff <= -3) return 8;
  if (diff >= 2) return -3;
  return MODIFIED[String(diff)];
}

type Blank = "par" | "index" | "both";

/** Every damaged card a round can meet: cut short at k, or one hole blanked to the stored 0. */
function damagedCards(holes: 9 | 18) {
  const pars = holes === 9 ? PARS9 : PARS18;
  const si = holes === 9 ? SI9 : SI18;
  const out: Array<{ name: string; pars: number[]; strokeIndex: number[]; parOn: boolean[]; siOn: boolean[] }> = [];
  for (let k = 0; k <= holes; k += 1) {
    out.push({
      name: `card of ${k} of ${holes}`,
      pars: pars.slice(0, k),
      strokeIndex: si.slice(0, k),
      parOn: pars.map((_, i) => i < k),
      siOn: si.map((_, i) => i < k),
    });
  }
  for (let j = 0; j < holes; j += 1) {
    for (const blank of ["par", "index", "both"] as Blank[]) {
      out.push({
        name: `hole ${j + 1} ${blank} blank of ${holes}`,
        pars: pars.map((p, i) => (i === j && blank !== "index" ? 0 : p)),
        strokeIndex: si.map((v, i) => (i === j && blank !== "par" ? 0 : v)),
        parOn: pars.map((_, i) => !(i === j && blank !== "index")),
        siOn: si.map((_, i) => !(i === j && blank !== "par")),
      });
    }
  }
  return out;
}

describe("holeOnCard: what the card holds for a hole, or null", () => {
  it("a par is a whole number above nought; nought, a gap, a fraction or NaN is no par", () => {
    const card = { pars: [4, 0, 3.5, Number.NaN, 5], strokeIndex: [1, 2, 3, 4, 5] };
    expect([0, 1, 2, 3, 4, 5].map((i) => holeOnCard(card, i, 18).par)).toEqual([4, null, null, null, 5, null]);
  });

  it("an index is a whole number from 1 to the round's allocation; 0, 19, a nine's 10 or a fraction is no index", () => {
    const card = { pars: [4, 4, 4, 4, 4, 4], strokeIndex: [18, 0, 19, 2.5, 10, 1] };
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => holeOnCard(card, i, 18).strokeIndex)).toEqual([18, null, null, null, 10, 1, null]);
    // On a nine-hole round the strokes go over nine indexes (Appendix E), so 10 and 18 are not holes of it.
    expect([0, 4, 5].map((i) => holeOnCard(card, i, 9).strokeIndex)).toEqual([null, null, 1]);
  });
});

describe("a hand-worked card: a nine-hole card under an eighteen-hole round (the round's holes changed after cards came in)", () => {
  // Off 20 on an eighteen-hole allocation, dealt by hand: index 1 and 2 take
  // two strokes (20 = 18 + 2), every other index on the card one. The card has
  // indexes 1 to 9 only, so: hole 4 (SI 1) 2, hole 6 (SI 2) 2, the other seven 1.
  // Holes 10 to 18 are on no card: no par, no index, no strokes, no points.
  const strokes = [5, 5, 4, 6, 4, 5, 3, 5, 6, 4, 4, 7, 4, 4, 4, 4, 4, 4];
  const card = { pars: PARS9, strokeIndex: SI9 };
  const shots = shotsOnCard(20, card, 18, true);

  it("strokes fall on the nine carded holes only, 11 of them, never a stroke off an invented index 18", () => {
    expect(shots).toEqual([1, 1, 1, 2, 1, 2, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("Stableford: 22 points, all from the front nine (Rule 21.1b by hand)", () => {
    // Net front nine 4,4,3,4,3,3,2,4,5 against par 4,4,3,5,4,4,3,4,5:
    // 2,2,2,3,3,3,3,2,2 = 22. The back nine has no par: nothing, not points against par 0.
    expect(cardPoints(strokes, PARS9, shots, "standard")).toBe(22);
  });

  it("the totals say the par is not known, and count 36 for the nine holes that have one", () => {
    const cw = cardWorking({ holes: 18, pars: PARS9, strokeIndex: SI9, strokes, shotsPerHole: shots, playingHandicap: 20, pointsTable: "standard" });
    expect(cw.figures.parThru).toBe(36);
    expect(cw.figures.parKnown).toBe(false);
    expect(cw.figures.received).toBe(11);
    expect(cw.figures.net).toBe(82 - 11);
    expect(cw.pointsWhy?.says).toContain("22 points over the 9 holes with a par on the round's card");
    expect(cw.pointsWhy?.says).toContain("Holes 10, 11, 12, 13, 14, 15, 16, 17, 18 have no par on it");
    expect(cw.hole(11)).toContain(NOT_ON_CARD.index);
    expect(cw.hole(11)).toContain(NOT_ON_CARD.par);
    expect(cw.hole(11)).not.toMatch(/stroke index 18/);
  });

  it("a 7 on hole 12 is not a Stableford pick-up: there is no par + 2 + strokes to be at", () => {
    // With the old par 4 and index 18 put in, 4 + 2 + 1 = 7 read as picked up.
    expect(pickedUpHoles(strokes, PARS9, SI9, 20, 18)[11]).toBe(false);
  });

  it("no Adjusted Gross Score and no differential: the record counts it out as no card", () => {
    const adj = adjustedGrossScore({ strokes, pars: PARS9, courseHandicap: 20, strokeIndex: SI9, holes: 18 });
    expect(adj.usable).toBe(false);
    expect(adj.uncarded).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    const round: RoundForRecord = {
      playedOn: "2026-06-01",
      strokes,
      pars: PARS9,
      strokeIndex: SI9,
      holes: 18,
      courseHandicap: 20,
      tee: { courseRating: 71.2, slopeRating: 128, par: 72 },
    };
    const rec = handicapRecordFrom([round]);
    expect(rec.differentials).toEqual([]);
    expect(rec.skipped["no-card"]).toBe(1);
    // Control: the same strokes on a whole card count.
    const whole = handicapRecordFrom([{ ...round, pars: PARS18, strokeIndex: SI18 }]);
    expect(whole.differentials).toHaveLength(1);
    expect(whole.skipped["no-card"]).toBe(0);
  });
});

describe("matrix cell: a card short of a par or an index scores nothing there, and says so", () => {
  const PHS = Array.from({ length: 60 }, (_, i) => i - 5);

  for (const holes of [9, 18] as const) {
    const gross = holes === 9 ? GROSS9 : GROSS18;
    const fullSi = holes === 9 ? SI9 : SI18;
    const fullPars = holes === 9 ? PARS9 : PARS18;

    it(`${holes} holes: strokes, points, pick-ups and to-par on every damaged card, at every handicap and table`, () => {
      let cells = 0;
      for (const c of damagedCards(holes)) {
        const card = { pars: c.pars, strokeIndex: c.strokeIndex };
        for (const ph of PHS) {
          const shots = shotsOnCard(ph, card, holes, true);
          // Strokes: dealt by hand off the FULL card's index where the hole keeps one; none where it does not.
          const want = fullSi.map((s, i) => dealt(ph, c.siOn[i] ? s : null, holes));
          expect(shots, `${c.name} off ${ph}`).toEqual(want);

          for (const table of ["standard", "modified"] as PointsTable[]) {
            const byHand = gross.reduce((sum, g, i) => (c.parOn[i] ? sum + pointsByHand(g, fullPars[i], want[i], table) : sum), 0);
            expect(cardPoints(gross, c.pars, shots, table), `${c.name} off ${ph} ${table}`).toBe(byHand);
            cells += 1;
          }

          const picked = pickedUpHoles(gross, c.pars, c.strokeIndex, ph, holes);
          gross.forEach((_, i) => {
            if (!c.parOn[i] || !c.siOn[i]) expect(picked[i], `${c.name} off ${ph} hole ${i + 1}`).toBe(false);
          });
        }

        const cw = cardWorking({ holes, pars: c.pars, strokeIndex: c.strokeIndex, strokes: gross, shotsPerHole: shotsOnCard(18, card, holes, true), playingHandicap: 18, pointsTable: "standard" });
        const allPars = c.parOn.every(Boolean);
        expect(cw.figures.parKnown, c.name).toBe(allPars);
        expect(cw.figures.parThru, c.name).toBe(fullPars.reduce((s, p, i) => (c.parOn[i] ? s + p : s), 0));
        const anyIndex = c.strokeIndex.some((v) => v > 0);
        for (let i = 0; i < holes; i += 1) {
          const words = cw.hole(i);
          if (c.pars.length > 0 && !c.parOn[i]) expect(words, `${c.name} hole ${i + 1}`).toContain(NOT_ON_CARD.par);
          if (anyIndex && !c.siOn[i]) {
            expect(words, `${c.name} hole ${i + 1}`).toContain(NOT_ON_CARD.index);
            expect(words, `${c.name} hole ${i + 1}`).not.toMatch(/this hole is stroke index/);
          }
        }

        if (holes === 18) {
          const adj = adjustedGrossScore({ strokes: gross, pars: c.pars, courseHandicap: 12, strokeIndex: c.strokeIndex, holes: 18 });
          const uncarded = fullPars.map((_, i) => i + 1).filter((_, i) => !c.parOn[i] || !c.siOn[i]);
          expect(adj.uncarded, c.name).toEqual(uncarded);
          if (uncarded.length > 0) expect(adj.usable, c.name).toBe(false);
        }
      }
      expect(cells).toBeGreaterThan(1000);
    });
  }
});
