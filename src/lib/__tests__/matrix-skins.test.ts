import { describe, it, expect } from "vitest";
import { playSkins, type SkinsOutcome, type SkinsPlayer } from "../domain/skins";

/**
 * SKINS BY THE HOLE (foundation row FU8, the domain half: `playSkins`; the pot and its money are not here).
 *
 * Worked from the format's published rules and the Golf Pro's ruling of 6 Dec 2026 (`docs/claude/money.md`), never
 * from the engine:
 *
 *   a hole is a skin, won only OUTRIGHT by the low score; a tie carries the hole's value into the next one;
 *   a carry left on the last hole is unclaimed, handed to nobody;
 *   net skins take each player's strokes by stroke index (Rules of Handicapping 6.2) off a course handicap worked
 *   from the Handicap Index, rounded ONCE (Rule 6.1);
 *   while the round is OPEN a blank is "not yet": a hole with fewer than two scores is not yet a contest;
 *   once the round is CLOSED a blank is no score: it never wins and never halves, a lone finisher wins with the
 *   carry, a hole nobody holed out carries, and holes after the last one anybody played were never played.
 *
 * Every cell holds the invariant that no skin is lost or invented: skins won plus skins unclaimed equals the holes
 * in play. Players are four invented zz- names; every hole's outcome is written out beside its scores.
 */

const ASH = "zz-fu8-ash";
const BIRCH = "zz-fu8-birch";
const CEDAR = "zz-fu8-cedar";
const DOGWOOD = "zz-fu8-dogwood";
const IDS = [ASH, BIRCH, CEDAR, DOGWOOD];

const field = (cards: (number | null)[][], handicaps: number[] = [0, 0, 0, 0]): SkinsPlayer[] =>
  IDS.map((playerId, i) => ({ playerId, strokes: cards[i], courseHandicap: handicaps[i] }));

const skins = (o: SkinsOutcome) => Object.fromEntries(o.standings.map((s) => [s.playerId, s.skins]));
const won = (o: SkinsOutcome) => o.holes.map((h) => [h.hole, h.playerId, h.value]);

/** No skin lost or invented: what was won plus what is left equals one skin a hole in play. */
function holdsTheInvariant(o: SkinsOutcome, holesInPlay: number) {
  const total = o.standings.reduce((n, s) => n + s.skins, 0);
  expect(total + o.unclaimed).toBe(holesInPlay);
  expect(o.holes.length).toBe(holesInPlay);
  // The standings and the hole list agree on who won what.
  for (const s of o.standings) {
    expect(s.skins).toBe(o.holes.filter((h) => h.playerId === s.playerId).reduce((n, h) => n + h.value, 0));
  }
}

// ── Eighteen holes, gross, every card complete ──────────────────────────────────────────────────────────────────
//   hole  1  2  3  4  5  6  7  8  9 10 11 12 13 14 15 16 17 18
const GROSS_18 = [
  [4, 4, 4, 5, 4, 3, 4, 5, 4, 4, 4, 4, 3, 4, 5, 4, 3, 4], // ash
  [5, 4, 4, 5, 4, 4, 4, 4, 4, 4, 4, 5, 4, 3, 5, 4, 3, 4], // birch
  [5, 5, 3, 5, 5, 4, 4, 5, 4, 4, 4, 5, 4, 4, 4, 4, 4, 4], // cedar
  [5, 5, 5, 5, 6, 4, 3, 5, 4, 4, 4, 3, 4, 4, 5, 5, 4, 4], // dogwood
];
// By hand:
//    1 ash 4 alone: ash 1          2 ash, birch 4: carry (1)      3 cedar 3 alone: cedar 2
//    4 all 5: carry (1)            5 ash, birch 4: carry (2)      6 ash 3 alone: ash 3
//    7 dogwood 3: dogwood 1        8 birch 4: birch 1             9-11 all 4: carry (1, 2, 3)
//   12 dogwood 3: dogwood 4       13 ash 3: ash 1                14 birch 3: birch 1
//   15 cedar 4: cedar 1           16 ash, birch, cedar 4: carry  17 ash, birch 3: carry (2)
//   18 all 4: carry (3), the last hole: 3 UNCLAIMED.
//   ash 1+3+1 = 5, birch 1+1 = 2, cedar 2+1 = 3, dogwood 1+4 = 5; 15 won + 3 unclaimed = 18.
const GROSS_18_WON = [
  [1, ASH, 1], [2, null, 1], [3, CEDAR, 2], [4, null, 1], [5, null, 2], [6, ASH, 3], [7, DOGWOOD, 1], [8, BIRCH, 1],
  [9, null, 1], [10, null, 2], [11, null, 3], [12, DOGWOOD, 4], [13, ASH, 1], [14, BIRCH, 1], [15, CEDAR, 1],
  [16, null, 1], [17, null, 2], [18, null, 3],
];

describe("matrix: skins by the hole, eighteen holes", () => {
  for (const settled of [false, true]) {
    it(`complete cards, round ${settled ? "closed" : "open"}: carries, and a carry on the 18th left unclaimed`, () => {
      const o = playSkins(field(GROSS_18), 18, { net: false, settled });
      expect(won(o)).toEqual(GROSS_18_WON);
      expect(skins(o)).toEqual({ [ASH]: 5, [BIRCH]: 2, [CEDAR]: 3, [DOGWOOD]: 5 });
      // The last hole's carry goes to nobody: not the leader, not the last winner, not split.
      expect(o.unclaimed).toBe(3);
      holdsTheInvariant(o, 18);
    });
  }

  // The same field with blanks: a pick-up or nothing entered.
  //   5   ash 4, birch -, cedar 5, dogwood 6     8   ash -, birch 4, cedar 5, dogwood 5
  //   9   nobody holes out                        15  ash -, birch 5, cedar 4, dogwood 5 (ash's blank is not a 0)
  //   17  ash -, birch 3, cedar 4, dogwood 4     18  ash 4, birch 4, cedar -, dogwood -
  const blanks = () => {
    const c = GROSS_18.map((r) => [...r] as (number | null)[]);
    c[1][4] = null; // birch, 5th
    c[0][7] = null; // ash, 8th
    for (const r of c) r[8] = null; // everybody, 9th
    c[0][14] = null; // ash, 15th
    c[0][16] = null; // ash, 17th
    c[2][17] = null; // cedar, 18th
    c[3][17] = null; // dogwood, 18th
    return c;
  };

  it("a CLOSED round with blank holes: a blank never wins, never halves; nobody holing out carries", () => {
    // By hand, round closed:
    //    5 birch's blank cannot halve ash's 4: ash wins it with the 4th's carry, 2.   6 ash 3 alone: 1 (no carry now)
    //    8 birch 4: 1.   9 nobody holed out: carries (1), then 10, 11 carry (2, 3); 12 dogwood 4.
    //   15 ash's blank is no score, not the lowest: cedar 4 wins 1.   16 carry (1).
    //   17 ash's blank: birch 3 alone wins the hole and the carry, 2.
    //   18 ash 4, birch 4, the other two blank: a tie of the two who holed out, carry (1), the last hole: 1 UNCLAIMED.
    //   ash 1+2+1+1 = 5, birch 1+1+2 = 4, cedar 2+1 = 3, dogwood 1+4 = 5; 17 won + 1 unclaimed = 18.
    const o = playSkins(field(blanks()), 18, { net: false, settled: true });
    expect(won(o)).toEqual([
      [1, ASH, 1], [2, null, 1], [3, CEDAR, 2], [4, null, 1], [5, ASH, 2], [6, ASH, 1], [7, DOGWOOD, 1], [8, BIRCH, 1],
      [9, null, 1], [10, null, 2], [11, null, 3], [12, DOGWOOD, 4], [13, ASH, 1], [14, BIRCH, 1], [15, CEDAR, 1],
      [16, null, 1], [17, BIRCH, 2], [18, null, 1],
    ]);
    expect(skins(o)).toEqual({ [ASH]: 5, [BIRCH]: 4, [CEDAR]: 3, [DOGWOOD]: 5 });
    expect(o.unclaimed).toBe(1);
    holdsTheInvariant(o, 18);
  });

  it("the same cards while the round is OPEN: a hole nobody has entered is not yet a hole", () => {
    // By hand, round open: a blank is "not yet", so the contest on a hole is among the scores in.
    //    5 ash 4, cedar 5, dogwood 6 are in: ash wins 2, as closed.
    //    9 has no score: not a hole yet, it neither counts nor carries. 10 tie (1), 11 tie (2), 12 dogwood 3.
    //   17 birch 3 alone among three in: 2.   18 ash, birch 4: carry 1, still unclaimed.
    //   ash 5, birch 4, cedar 3, dogwood 1+3 = 4; 16 won + 1 unclaimed = 17 holes in play (the 9th is not).
    const o = playSkins(field(blanks()), 18, { net: false });
    expect(o.holes.map((h) => h.hole)).not.toContain(9);
    expect(o.holes.find((h) => h.hole === 12)).toMatchObject({ playerId: DOGWOOD, value: 3 });
    expect(skins(o)).toEqual({ [ASH]: 5, [BIRCH]: 4, [CEDAR]: 3, [DOGWOOD]: 4 });
    expect(o.unclaimed).toBe(1);
    holdsTheInvariant(o, 17);
  });

  it("a closed round abandoned after the 16th: the holes nobody played are not holes, the carry is unclaimed", () => {
    // The 17th and 18th have no score from anybody: never played, left out. The 16th tied (carry 1) and is the last
    // hole played, so 1 is unclaimed; 16 holes in play.
    const c = GROSS_18.map((r) => [...r.slice(0, 16), null, null] as (number | null)[]);
    const o = playSkins(field(c), 18, { net: false, settled: true });
    expect(o.holes.map((h) => h.hole).at(-1)).toBe(16);
    expect(skins(o)).toEqual({ [ASH]: 5, [BIRCH]: 2, [CEDAR]: 3, [DOGWOOD]: 5 });
    expect(o.unclaimed).toBe(1);
    holdsTheInvariant(o, 16);
  });
});

// ── Net skins off decimal indexes ───────────────────────────────────────────────────────────────────────────────

/**
 * EIGHTEEN HOLES, NET. Par 72, Course Rating 71.4, Slope 119 (119/113 = 1.053097). Course handicap
 * = Index x Slope/113 + (CR - par), rounded ONCE (Rules of Handicapping 6.1a):
 *   ash      +1.2  -1.2 x 1.053097 - 0.6 = -1.86372  -> -2: gives two strokes BACK, on SI 18 and 17 (holes 11, 3)
 *   birch     6.3   6.3 x 1.053097 - 0.6 =  6.03451  ->  6: SI 1-6
 *   cedar    13.6  13.6 x 1.053097 - 0.6 = 13.72212  -> 14: SI 1-14 (all but holes 2, 3, 11, 13)
 *   dogwood  27.4  27.4 x 1.053097 - 0.6 = 28.25486  -> 28: one everywhere, two on SI 1-10
 * The EXACT figures go in: the one rounding is the engine's.
 */
const SI_18 = [7, 15, 17, 1, 11, 3, 13, 9, 5, 8, 18, 2, 16, 4, 10, 14, 6, 12];
const EXACT_18 = [-1.2 * (119 / 113) - 0.6, 6.3 * (119 / 113) - 0.6, 13.6 * (119 / 113) - 0.6, 27.4 * (119 / 113) - 0.6];
// The strokes, listed by hand from the stroke index above (not computed).
const STROKES_18 = [
  [0, 0, -1, 0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0], // ash: back on holes 3 (SI 17) and 11 (SI 18)
  [0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0], // birch: holes 4, 6, 9, 12, 14, 17
  [1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1], // cedar
  [2, 1, 1, 2, 1, 2, 1, 2, 2, 2, 1, 2, 1, 2, 2, 1, 2, 1], // dogwood
];

describe("matrix: net skins off decimal indexes", () => {
  it("the hand-listed strokes add up to each rounded course handicap", () => {
    expect(EXACT_18.map((x) => Math.round(x))).toEqual([-2, 6, 14, 28]);
    expect(STROKES_18.map((r) => r.reduce((a, b) => a + b, 0))).toEqual([-2, 6, 14, 28]);
  });

  it("eighteen holes, a plus handicap among them: every net figure worked by hand", () => {
    // Every player scores a NET 4 on every hole (gross = 4 + strokes), except:
    //    4th (SI 1)  dogwood gross 5 off two strokes, net 3: wins the 4th with three carried, 4
    //   12th (SI 2)  cedar gross 4 off one stroke, net 3: wins with the 5th-11th carried, 8
    //   17th (SI 6)  birch gross 4 off one stroke, net 3: wins with the 13th-16th carried, 5
    //   18th         all net 4: carry 1, the last hole: 1 UNCLAIMED
    // Ash's gross 3s on the 3rd and 11th are net 4 (a stroke given back on each): halves, never wins.
    // 4 + 8 + 5 = 17 won + 1 unclaimed = 18.
    const cards = STROKES_18.map((r) => r.map((s) => 4 + s) as (number | null)[]);
    cards[3][3] = 5;
    cards[2][11] = 4;
    cards[1][16] = 4;
    expect([cards[0][2], cards[0][10]]).toEqual([3, 3]);
    const o = playSkins(field(cards, EXACT_18), 18, { net: true, strokeIndex: SI_18, settled: true });
    expect(won(o).filter((h) => h[1] !== null)).toEqual([[4, DOGWOOD, 4], [12, CEDAR, 8], [17, BIRCH, 5]]);
    expect(skins(o)).toEqual({ [ASH]: 0, [BIRCH]: 5, [CEDAR]: 8, [DOGWOOD]: 4 });
    expect(o.unclaimed).toBe(1);
    holdsTheInvariant(o, 18);
    // The exact figures and the rounded ones are one rounding apart, never two: the same game.
    const rounded = playSkins(field(cards, [-2, 6, 14, 28]), 18, { net: true, strokeIndex: SI_18, settled: true });
    expect(won(rounded)).toEqual(won(o));
    // CONTROL: the same cards played GROSS give ash the 3rd (with two carried, 3) - the strokes are what decide it.
    const gross = playSkins(field(cards), 18, { net: false, settled: true });
    expect(gross.holes.find((h) => h.hole === 3)).toMatchObject({ playerId: ASH, value: 3 });
  });

  /**
   * NINE HOLES, NET. A nine of par 36, nine-hole Course Rating 35.6, Slope 124 (124/113 = 1.097345). A nine-hole
   * course handicap is half the Index x Slope/113 + (CR9 - par9) (Rules of Handicapping 6.1b), rounded once:
   *   ash       2.3   1.15 x 1.097345 - 0.4 =  0.86195  ->  1: SI 1
   *   birch     9.8   4.90 x 1.097345 - 0.4 =  4.97699  ->  5: SI 1-5
   *   cedar    15.1   7.55 x 1.097345 - 0.4 =  7.88496  ->  8: SI 1-8 (all but hole 2)
   *   dogwood  22.7  11.35 x 1.097345 - 0.4 = 12.05487  -> 12: one on every hole, two on SI 1-3
   * Strokes spread over NINE holes, the nine's own index 1-9.
   */
  const SI_9 = [5, 9, 1, 7, 3, 8, 2, 6, 4];
  const EXACT_9 = [1.15 * (124 / 113) - 0.4, 4.9 * (124 / 113) - 0.4, 7.55 * (124 / 113) - 0.4, 11.35 * (124 / 113) - 0.4];
  //   hole        1  2  3  4  5  6  7  8  9
  const NINE = [
    [4, 4, 5, 4, 5, 3, 5, 4, 4], // ash      strokes 0 0 1 0 0 0 0 0 0
    [5, 5, 5, 4, 5, 4, 5, 5, 5], // birch    strokes 1 0 1 0 1 0 1 0 1
    [5, 5, 6, 4, 5, 4, 6, 5, 5], // cedar    strokes 1 0 1 1 1 1 1 1 1
    [6, 5, 6, 5, 6, 5, 6, 4, 5], // dogwood  strokes 1 1 2 1 2 1 2 1 1
  ];
  for (const settled of [false, true]) {
    it(`nine holes net, round ${settled ? "closed" : "open"}: the strokes spread over nine, a carry left on the 9th`, () => {
      expect(EXACT_9.map((x) => Math.round(x))).toEqual([1, 5, 8, 12]);
      // Net, by hand:
      //   1  4 4 4 5   ash, birch, cedar tie: carry (1)      2  4 5 5 4   ash, dogwood tie: carry (2)
      //   3  4 4 5 4   ash, birch, dogwood: carry (3)         4  4 4 3 4   cedar wins with three carried: 4
      //   5  5 4 4 4   carry (1)                              6  3 4 3 4   ash, cedar: carry (2)
      //   7  5 4 5 4   birch, dogwood: carry (3)              8  4 5 4 3   dogwood wins with three carried: 4
      //   9  4 4 4 4   carry (1), the last hole: 1 UNCLAIMED.   cedar 4 + dogwood 4 + 1 unclaimed = 9.
      const o = playSkins(field(NINE, EXACT_9), 9, { net: true, strokeIndex: SI_9, settled });
      expect(won(o)).toEqual([
        [1, null, 1], [2, null, 2], [3, null, 3], [4, CEDAR, 4], [5, null, 1], [6, null, 2], [7, null, 3], [8, DOGWOOD, 4],
        [9, null, 1],
      ]);
      expect(skins(o)).toEqual({ [ASH]: 0, [BIRCH]: 0, [CEDAR]: 4, [DOGWOOD]: 4 });
      expect(o.unclaimed).toBe(1);
      holdsTheInvariant(o, 9);
    });
  }

  it("CONTROL: the nine played gross is a different game - ash's", () => {
    // Gross: 1 ash 4 alone (1); 2 ash 4 alone (1); 3 ash, birch 5: carry; 4 ash, birch, cedar 4: carry (2);
    // 5 ash, birch, cedar 5: carry (3); 6 ash 3 alone: 4; 7 ash, birch 5: carry; 8 ash, dogwood 4: carry (2);
    // 9 ash 4 alone: 3. Ash 1 + 1 + 4 + 3 = 9, nothing unclaimed.
    const o = playSkins(field(NINE), 9, { net: false, settled: true });
    expect(skins(o)).toEqual({ [ASH]: 9, [BIRCH]: 0, [CEDAR]: 0, [DOGWOOD]: 0 });
    expect(o.unclaimed).toBe(0);
    holdsTheInvariant(o, 9);
  });

  it("a nine with blanks, round closed: a lone net finisher takes the carry; a blank never halves", () => {
    // The nine above with: 4th cedar blank (it was cedar's win); 8th dogwood blank (it was dogwood's win);
    // 9th only birch holes out.
    //   4  ash 4, birch 4 net, cedar -, dogwood 4: a three-way tie, carry (4)
    //   5-7 as before: carry (5, 6, 7)
    //   8  ash 4, birch 5, cedar 4 net, dogwood -: ash and cedar tie, carry (8)
    //   9  birch alone holes out: wins the hole and everything carried, 9. Nothing unclaimed; 9 holes in play.
    const c = NINE.map((r) => [...r] as (number | null)[]);
    c[2][3] = null;
    c[3][7] = null;
    c[0][8] = null;
    c[2][8] = null;
    c[3][8] = null;
    const o = playSkins(field(c, EXACT_9), 9, { net: true, strokeIndex: SI_9, settled: true });
    expect(won(o)).toEqual([
      [1, null, 1], [2, null, 2], [3, null, 3], [4, null, 4], [5, null, 5], [6, null, 6], [7, null, 7], [8, null, 8],
      [9, BIRCH, 9],
    ]);
    expect(o.unclaimed).toBe(0);
    holdsTheInvariant(o, 9);
    // Open, the 9th has one score and is not yet a contest: the eight carried stay unclaimed, handed to nobody.
    const open = playSkins(field(c, EXACT_9), 9, { net: true, strokeIndex: SI_9 });
    expect(skins(open)).toEqual({ [ASH]: 0, [BIRCH]: 0, [CEDAR]: 0, [DOGWOOD]: 0 });
    expect(open.unclaimed).toBe(8);
    holdsTheInvariant(open, 8);
  });
});
