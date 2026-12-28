import { describe, it, expect } from "vitest";
import { holeOnCard, strokesOnCardHole } from "../domain/hole-on-card";
import { cardWorking, NOT_ON_CARD } from "../domain/figure-working";
import { cardPoints, pickedUpHoles, type PointsTable } from "../domain/card-points";
import { adjustedGrossScore, handicapRecordFrom, type RoundForRecord } from "../domain/handicap-record";

/**
 * A MISSING PAR OR STROKE INDEX FAILS CLOSED (P44-B1, 2026-12-06).
 *
 * The Golf Pro's ruling (uncarded-course ruling, 5 Dec 2026, B1): "fail CLOSED.
 * A missing par or index is not a number; the hole is not scored and the card
 * says why. Never a default." Brief step 2: such a hole "adds nothing to points
 * or strokes received". Readers filled the gap with `?? 18`, `?? 0` and `?? 4`.
 *
 * Reached when the card is SHORTER than the strokes (a round's holes changed
 * after cards came in, a card replaced by a shorter one) or holds the stored
 * "missing" marker 0 on a hole.
 *
 * Every expectation is worked by a route the code does not take:
 *
 *   - strokes are DEALT one at a time round the stroke-index ring, hardest
 *     first, a plus handicap's taken back from the easiest (Rules of
 *     Handicapping 6.2 and Appendix E) — the code works them by floor and
 *     remainder (`holeStrokesReceived`);
 *   - over a FINISHED round the strokes dealt add up to the playing handicap,
 *     wherever they fall, so its net is the gross less the playing handicap
 *     even where a hole has no index; part-way round, a played hole with no
 *     index leaves the strokes so far unknown, and there is no net yet;
 *   - a Stableford point is par + 2 + strokes − gross, floored at nought
 *     (Rules of Golf 21.1b); a hole with no par, or (on a round that gives
 *     strokes) no index, scores nothing; the Modified table is the
 *     tournament's own, read from a lookup;
 *   - an Adjusted Gross Score needs par and strokes on EVERY hole (Rules 3.1
 *     and 3.2), so a card without them gives no differential at all.
 *
 * The screen's own dots on a hole with no index are passed in as nonsense on
 * purpose (they are whatever a held reader drew): the figures must not read
 * them, and a hole's "why" may say "no strokes" only beside an empty box.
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

  it("strokes on a hole with no index: unknown on a round that gives strokes, nought off scratch, as drawn when nobody prices the card", () => {
    const card = { pars: [4, 4], strokeIndex: [1, 0] };
    expect(strokesOnCardHole(card, 1, 18, 20, [2, 7])).toBeNull();
    expect(strokesOnCardHole(card, 1, 18, -2, [0, 7])).toBeNull();
    expect(strokesOnCardHole(card, 1, 18, 0, [0, 7])).toBe(0);
    expect(strokesOnCardHole(card, 1, 18, null, [0, 7])).toBe(7);
    expect(strokesOnCardHole(card, 0, 18, 20, [2, 7])).toBe(2);
  });
});

describe("case A, worked by hand: a nine-hole card under an eighteen-hole round, off 20 (the round's holes changed after cards came in)", () => {
  // Gross 43 out, 39 home: 82. Dealt by hand, 20 strokes over 18 holes is one on
  // every hole and a second on index 1 and 2: the round's strokes are 20 and its
  // net 82 − 20 = 62, whatever the back nine's indexes would have been.
  // The front nine's strokes are known (index 1 to 9): 1,1,1,2,1,2,1,1,1.
  // The back nine has no par and no index: no points there.
  const strokes = [5, 5, 4, 6, 4, 5, 3, 5, 6, 4, 4, 7, 4, 4, 4, 4, 4, 4];
  // What a held reader drew on the back nine is nonsense here on purpose.
  const drawn = [1, 1, 1, 2, 1, 2, 1, 1, 1, 7, 7, 7, 7, 7, 7, 7, 7, 7];
  const cw = cardWorking({ holes: 18, pars: PARS9, strokeIndex: SI9, strokes, shotsPerHole: drawn, playingHandicap: 20, pointsTable: "standard", pickedUp: [], roundOver: false });

  it("net 62: the finished round's strokes are its playing handicap (RoH 6.2, Appendix E)", () => {
    expect(cw.figures.netKnown).toBe(true);
    expect(cw.figures.received).toBe(20);
    expect(cw.figures.net).toBe(62);
    expect(cw.net?.says).toContain("Gross 82 − playing handicap 20 = net 62.");
  });

  it("Stableford: 22 points, all from the front nine (Rule 21.1b by hand)", () => {
    // Net front nine 4,4,3,4,3,3,2,4,5 against par 4,4,3,5,4,4,3,4,5: 2,2,2,3,3,3,3,2,2 = 22.
    expect(cw.points).toBe(22);
    expect(cardPoints(strokes, PARS9, SI9, drawn, 20, 18, "standard", { pickedUp: [], over: false })).toBe(22);
    expect(cw.pointsWhy?.says).toContain("22 points over the 9 holes the round's card can score");
    expect(cw.pointsWhy?.says).toContain("Holes 10, 11, 12, 13, 14, 15, 16, 17, 18 have no par or no stroke index on it");
  });

  it("par counts 36 for the nine holes that have one, and says the to-par is not known", () => {
    expect(cw.figures.parThru).toBe(36);
    expect(cw.figures.parKnown).toBe(false);
  });

  it("a hole's why never contradicts its dot: 'no strokes' only beside an empty box, never 'stroke index 18'", () => {
    expect(cw.hole(11)).toContain(NOT_ON_CARD.par);
    expect(cw.hole(11)).not.toContain(NOT_ON_CARD.index);
    expect(cw.hole(11)).not.toMatch(/stroke index 18/);
    const empty = cardWorking({ holes: 18, pars: PARS9, strokeIndex: SI9, strokes, shotsPerHole: drawn.map((d, i) => (i < 9 ? d : 0)), playingHandicap: 20, pointsTable: "standard", pickedUp: [], roundOver: false });
    expect(empty.hole(11)).toContain(NOT_ON_CARD.index);
  });

  it("part-way round (twelve holes in) there is no net yet, and the working names the holes", () => {
    const part = cardWorking({ holes: 18, pars: PARS9, strokeIndex: SI9, strokes: strokes.map((s, i) => (i < 12 ? s : null)), shotsPerHole: drawn, playingHandicap: 20, pointsTable: null, pickedUp: [], roundOver: false });
    expect(part.figures.netKnown).toBe(false);
    expect(part.net?.says).toContain("No net yet. Holes 10, 11, 12 have no stroke index on the round's card");
  });

  it("a 7 on hole 12 is not a Stableford pick-up: there is no par + 2 + strokes to be at", () => {
    // With the old par 4 and index 18 put in, 4 + 2 + 1 = 7 read as picked up.
    expect(pickedUpHoles(strokes, PARS9, SI9, 20, 18, [], "standard")[11]).toBe(false);
  });

  it("no Adjusted Gross Score and no differential: the record counts it out as no card", () => {
    const adj = adjustedGrossScore({ strokes, pars: PARS9, courseHandicap: 20, strokeIndex: SI9, holes: 18, blankHole: "refuse-card", pickedUp: [] });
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
      feed: { feeds: true, blankHole: "refuse-card" },
      pickedUp: [],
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

describe("case B, worked by hand: a whole card with hole 16's index stored as 0, off 20", () => {
  // Gross 44 out, 41 home: 85. Dealt by hand: 2 on index 1 (hole 5) and 2 (hole
  // 11), 1 everywhere else; hole 16 would take its 1 too. The finished round's
  // strokes are 20: net 85 − 20 = 65 (not 66, the 19 a reader drew).
  // Points by hole, par + 2 + strokes − gross, floored at 0:
  //   out 1,4,3,4,3,0,3,0,3 = 21; home 2,5,3,0,3,1,(16: none),2,3 = 19; total 40.
  // Hole 16 has no index, so it scores NOTHING (not 3 at no strokes, not 4).
  const si = SI18.map((v, i) => (i === 15 ? 0 : v));
  const drawn = SI18.map((v, i) => (i === 15 ? 0 : dealt(20, v, 18)));
  const cw = cardWorking({ holes: 18, pars: PARS18, strokeIndex: si, strokes: GROSS18, shotsPerHole: drawn, playingHandicap: 20, pointsTable: "standard", pickedUp: [], roundOver: false });

  it("net 65 and 40 points", () => {
    expect(cw.figures.net).toBe(65);
    expect(cw.figures.netKnown).toBe(true);
    expect(cw.points).toBe(40);
  });

  it("hole 16 says why, beside its empty box", () => {
    expect(cw.hole(15)).toContain(NOT_ON_CARD.index);
    expect(cw.hole(15)).toContain(NOT_ON_CARD.indexPoints);
    expect(cw.pointsWhy?.says).toContain("40 points over the 17 holes the round's card can score. Hole 16 has no stroke index on it");
  });
});

describe("matrix cell: a card short of a par or an index scores nothing there, and says so", () => {
  const PHS = Array.from({ length: 60 }, (_, i) => i - 5);

  for (const holes of [9, 18] as const) {
    const gross = holes === 9 ? GROSS9 : GROSS18;
    const fullSi = holes === 9 ? SI9 : SI18;
    const fullPars = holes === 9 ? PARS9 : PARS18;
    const total = gross.reduce((a, b) => a + b, 0);

    it(`${holes} holes: points, net, pick-ups and the hole's why on every damaged card, at every handicap and table`, () => {
      let cells = 0;
      for (const c of damagedCards(holes)) {
        for (const ph of PHS) {
          // Dealt by hand off the FULL card's index where the hole keeps one; elsewhere
          // the dot a held reader drew, nonsense on purpose (0 or 1, alternately).
          const want = fullSi.map((s, i) => dealt(ph, c.siOn[i] ? s : null, holes));
          const drawn = want.map((w, i) => (c.siOn[i] ? w : i % 2));
          // A hole is scored when it has a par, and an index unless the round gives no strokes.
          const scores = (i: number) => c.parOn[i] && (c.siOn[i] || ph === 0);

          for (const table of ["standard", "modified"] as PointsTable[]) {
            const byHand = gross.reduce((sum, g, i) => (scores(i) ? sum + pointsByHand(g, fullPars[i], want[i], table) : sum), 0);
            // No index on any hole and strokes to place: no figure at all, never the 0 that adding nothing came to (ruling of 24 Dec 2026, no. 7).
            const nobodyCanSay = ph !== 0 && !c.siOn.some(Boolean);
            expect(cardPoints(gross, c.pars, c.strokeIndex, drawn, ph, holes, table, { pickedUp: [], over: false }), `${c.name} off ${ph} ${table}`).toBe(nobodyCanSay ? null : byHand);
            cells += 1;
          }

          const cw = cardWorking({ holes, pars: c.pars, strokeIndex: c.strokeIndex, strokes: gross, shotsPerHole: drawn, playingHandicap: ph, pointsTable: "standard", pickedUp: [], roundOver: false });
          // Finished: the round's strokes are its playing handicap, wherever they fall.
          expect(cw.figures.netKnown, `${c.name} off ${ph}`).toBe(true);
          expect(cw.figures.net, `${c.name} off ${ph}`).toBe(total - ph);
          expect(cw.figures.parKnown, c.name).toBe(c.parOn.every(Boolean));
          expect(cw.figures.parThru, c.name).toBe(fullPars.reduce((s, p, i) => (c.parOn[i] ? s + p : s), 0));

          // Part-way: the first holes - 1 played. Known only if every played hole's strokes are.
          const part = gross.map((g, i) => (i < holes - 1 ? g : null));
          const pw = cardWorking({ holes, pars: c.pars, strokeIndex: c.strokeIndex, strokes: part, shotsPerHole: drawn, playingHandicap: ph, pointsTable: null, pickedUp: [], roundOver: false });
          const knowable = part.every((g, i) => g === null || c.siOn[i] || ph === 0);
          expect(pw.figures.netKnown, `${c.name} off ${ph} part`).toBe(knowable);
          if (knowable) {
            const sub = part.reduce<number>((s, g, i) => (g === null ? s : s + g - want[i]), 0);
            expect(pw.figures.net, `${c.name} off ${ph} part`).toBe(sub);
          }

          const anyIndex = c.strokeIndex.some((v) => v > 0);
          for (let i = 0; i < holes; i += 1) {
            const words = cw.hole(i);
            if (c.pars.length > 0 && !c.parOn[i]) expect(words, `${c.name} off ${ph} hole ${i + 1}`).toContain(NOT_ON_CARD.par);
            if (!c.siOn[i]) {
              expect(words, `${c.name} off ${ph} hole ${i + 1}`).not.toMatch(/this hole is stroke index/);
              // "no strokes are given here" only beside an empty box.
              if (anyIndex) expect(words.includes(NOT_ON_CARD.index), `${c.name} off ${ph} hole ${i + 1}`).toBe(drawn[i] === 0);
            }
          }

          const picked = pickedUpHoles(gross, c.pars, c.strokeIndex, ph, holes, [], "standard");
          gross.forEach((_, i) => {
            if (!c.parOn[i] || !c.siOn[i]) expect(picked[i], `${c.name} off ${ph} hole ${i + 1}`).toBe(false);
          });
        }

        if (holes === 18) {
          const adj = adjustedGrossScore({ strokes: gross, pars: c.pars, courseHandicap: 12, strokeIndex: c.strokeIndex, holes: 18, blankHole: "refuse-card", pickedUp: [] });
          const uncarded = fullPars.map((_, i) => i + 1).filter((_, i) => !c.parOn[i] || !c.siOn[i]);
          expect(adj.uncarded, c.name).toEqual(uncarded);
          if (uncarded.length > 0) expect(adj.usable, c.name).toBe(false);
        }
      }
      expect(cells).toBeGreaterThan(1000);
    });
  }
});
