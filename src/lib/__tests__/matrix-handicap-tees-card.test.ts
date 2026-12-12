import { describe, it, expect } from "vitest";
import { adjustedGrossScore, handicapRecordFrom, type RoundForRecord } from "../domain/handicap-record";
import { feedsClubHandicap } from "../domain/handicap-feed";
import { pickedUpHoles } from "../domain/card-points";
import { courseHandicap } from "../domain/handicap";
import { handicapCardFor } from "../services/handicap-card";

/**
 * THE CAP IS TAKEN ON THE CARD OF THE TEES PLAYED (the Golf Pro's ruling, 11 Dec 2026).
 *
 * The cell `matrix.test.ts` would carry, in its own file as the other `matrix-*.test.ts` do (that one is held by
 * several open PRs). The club handicap record capped each hole on the ROUND's par and stroke index, so a player on
 * tees with a card of their own was capped a stroke too low or too high.
 *
 * Worked from the Rules of Handicapping, never from the code:
 *
 *   Rule 6.1   Course Handicap = Index x Slope / 113 + (Course Rating - Par), to the nearest whole number: rating,
 *              slope and par all those of the tees played. 6.1b: for nine holes the index is halved, to a tenth.
 *   Rule 3.1b  a hole counts at most its par + 2 + the strokes received on it, off the Course Handicap. Par and
 *              stroke index are set for each set of tees (Appendices E and F), so they are the played set's.
 *   Rule 5.1   differential = (113 / Slope) x (Adjusted Gross - Course Rating), to one decimal.
 *   Rule 5.2a  three scores: the lowest less 2.0; four: the lowest less 1.0; five: the lowest.
 *
 * By a route the code does not take: handicaps in whole 1130ths of a stroke, strokes DEALT one at a time round the
 * holes, the differential in tenths by integer arithmetic, and each set's card written out or derived here.
 */

/** The round's card, par 71: what the competition is scored on. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [5, 11, 17, 1, 9, 3, 15, 7, 13, 6, 2, 18, 4, 12, 8, 16, 10, 14];
const ROUND = { pars: PARS, strokeIndex: SI };
const CID = "zz-course";
const total = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

interface Set {
  name: string;
  cr10: number;
  slope: number;
  /** What the set stores of its own; null where it has none. */
  ownPars: number[] | null;
  ownSi: number[] | null;
}
const at = (xs: readonly number[], changes: Record<number, number>) => xs.map((v, i) => changes[i + 1] ?? v);

/** Hole 4, the round's par 4 at stroke index 1, is a par 5 from here: par 72. */
const RED: Set = { name: "Red", cr10: 723, slope: 127, ownPars: at(PARS, { 4: 5 }), ownSi: null };
/** Hole 2, the round's par 5 at stroke index 11, is a par 4 from here: par 70. */
const GOLD: Set = { name: "Gold", cr10: 689, slope: 121, ownPars: at(PARS, { 2: 4 }), ownSi: null };
/** The round's pars; holes 3 and 8 change places in the index: hole 3 is 7 (17 on the round's), hole 8 is 17 (7). */
const BLUE: Set = { name: "Blue", cr10: 719, slope: 131, ownPars: null, ownSi: at(SI, { 3: 7, 8: 17 }) };
/** THE CONTROL: a set with no card of its own. */
const WHITE: Set = { name: "White", cr10: 706, slope: 124, ownPars: null, ownSi: null };

const teeOf = (s: Set) => ({
  id: `zz-${s.name}`,
  name: s.name,
  courseId: CID,
  pars: s.ownPars ? JSON.stringify(s.ownPars) : "",
  strokeIndex: s.ownSi ? JSON.stringify(s.ownSi) : "",
});
const parsOf = (s: Set) => s.ownPars ?? PARS;
const siOf = (s: Set) => s.ownSi ?? SI;

/** Rule 6.1 in 1130ths of a stroke, to the nearest whole number; null on an exact half (not this file's question). */
function byHandCourse(index10: number, s: Set): number | null {
  const n = index10 * s.slope + (s.cr10 - 10 * total(parsOf(s))) * 113;
  const r = ((n % 1130) + 1130) % 1130;
  if (2 * r === 1130) return null;
  const below = (n - r) / 1130;
  return 2 * r > 1130 ? below + 1 : below;
}

/** Appendix E, dealt by hand: one at a time, hardest first; a plus handicap gives back from the easiest. */
function dealt(strokes: number, si: readonly number[]): number[] {
  const out = si.map(() => 0);
  const ring = si.map((index, hole) => ({ index, hole })).sort((a, b) => (strokes < 0 ? b.index - a.index : a.index - b.index));
  for (let k = 0; k < Math.abs(strokes); k += 1) out[ring[k % ring.length].hole] += strokes < 0 ? -1 : 1;
  return out;
}

/** Rule 5.1 in tenths by whole numbers, a half up. */
const byHandDifferential = (adjusted: number, s: Set) =>
  Math.floor((2 * 113 * (adjusted * 10 - s.cr10) + s.slope) / (2 * s.slope)) / 10;

const STROKE = feedsClubHandicap({ format: "Stroke Play", scoringBasis: "net", entryStatus: "confirmed", country: "GB" });
const STABLEFORD = feedsClubHandicap({ format: "Stableford", scoringBasis: "net", entryStatus: "confirmed", country: "GB" });

/** The round as `memberHandicapRecord` builds it, on the card `handicapCardFor` answers. */
function roundOn(s: Set, courseHcp: number, strokes: (number | null)[], over: Partial<RoundForRecord> = {}): RoundForRecord {
  return {
    playedOn: "2026-05-01",
    strokes,
    ...handicapCardFor(ROUND, teeOf(s), CID, "full", 18),
    holes: 18,
    courseHandicap: courseHcp,
    tee: { courseRating: s.cr10 / 10, slopeRating: s.slope, par: total(parsOf(s)) },
    feed: STROKE,
    pickedUp: [],
    ...over,
  };
}
/** Level with the set's own card but for one hole. */
const cardWith = (s: Set, hole: number, score: number) => at(parsOf(s), { [hole]: score });

describe("the fixture's own facts", () => {
  it("the round is par 71, Red 72, Gold 70, Blue and White the round's 71, and Blue's index is a whole one", () => {
    expect([PARS, parsOf(RED), parsOf(GOLD), parsOf(BLUE), parsOf(WHITE)].map(total)).toEqual([71, 72, 70, 71, 71]);
    expect([...siOf(BLUE)].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });
});

describe("worked by hand, one hole blown up", () => {
  it("par HIGHER on the tees played: index 14.7 off 72.3 / 127, a 9 on her par 5 counts 8, not 7: 2.4, not 1.5", () => {
    // Rule 6.1: 147 x 127 + (723 - 720) x 113 = 18669 + 339 = 19008 1130ths = 16.821, so 17: no second stroke, one on
    // stroke index 1. Rule 3.1b on HER card: 5 + 2 + 1 = 8. Adjusted 72 - 5 + 8 = 75; (113 / 127) x 2.7 = 2.402, 2.4.
    // On the round's card: 4 + 2 + 1 = 7, adjusted 74, (113 / 127) x 1.7 = 1.513, 1.5. The 0.9.
    expect(byHandCourse(147, RED)).toBe(17);
    expect(courseHandicap(14.7, { courseRating: 72.3, slopeRating: 127, par: 72 })).toBe(17);
    const r = handicapRecordFrom([roundOn(RED, 17, cardWith(RED, 4, 9))]);
    expect(r.differentials).toEqual([byHandDifferential(75, RED)]);
    expect(r.differentials).toEqual([2.4]);
  });

  it("par LOWER on the tees played: index 9.4 off 68.9 / 121, an 8 on a par 4 counts 6, not 7: 2.9, not 3.8", () => {
    // Rule 6.1: 94 x 121 + (689 - 700) x 113 = 11374 - 1243 = 10131 1130ths = 8.965, so 9: none at stroke index 11.
    // Rule 3.1b: 4 + 2 + 0 = 6. Adjusted 70 - 4 + 6 = 72; (113 / 121) x 3.1 = 2.895, 2.9.
    // On the round's card: 5 + 2 = 7, adjusted 73, (113 / 121) x 4.1 = 3.829, 3.8: 0.9 too HIGH.
    expect(byHandCourse(94, GOLD)).toBe(9);
    const r = handicapRecordFrom([roundOn(GOLD, 9, cardWith(GOLD, 2, 8))]);
    expect(r.differentials).toEqual([byHandDifferential(72, GOLD)]);
    expect(r.differentials).toEqual([2.9]);
  });

  it("their own STROKE INDEX, both ways: index 6.3 off 71.9 / 131, the stroke is on hole 3 and not on hole 8", () => {
    // Rule 6.1: 63 x 131 + (719 - 710) x 113 = 8253 + 1017 = 9270 1130ths = 8.204, so 8: stroke indexes 1 to 8.
    // Hole 3, par 3, is 7 on their card: 3 + 2 + 1 = 6. Adjusted 71 - 3 + 6 = 74; (113 / 131) x 2.1 = 1.811, 1.8.
    // Hole 8, par 4, is 17 on their card: 4 + 2 + 0 = 6. Adjusted 71 - 4 + 6 = 73; (113 / 131) x 1.1 = 0.949, 0.9.
    // On the round's card the two change places: 0.9 and 1.8.
    expect(byHandCourse(63, BLUE)).toBe(8);
    expect(handicapRecordFrom([roundOn(BLUE, 8, cardWith(BLUE, 3, 9))]).differentials, "hole 3").toEqual([1.8]);
    expect(handicapRecordFrom([roundOn(BLUE, 8, cardWith(BLUE, 8, 9))]).differentials, "hole 8").toEqual([0.9]);
  });

  it("CONTROL: no card of their own, nothing moves: index 11.6 off 70.6 / 124 is the round's card exactly", () => {
    // Rule 6.1: 116 x 124 + (706 - 710) x 113 = 14384 - 452 = 13932 1130ths = 12.329, so 12. Hole 4, par 4, stroke
    // index 1: 4 + 2 + 1 = 7. Adjusted 71 - 4 + 7 = 74; (113 / 124) x 3.4 = 3.098, 3.1.
    expect(byHandCourse(116, WHITE)).toBe(12);
    expect(handicapCardFor(ROUND, teeOf(WHITE), CID, "full", 18)).toEqual(ROUND);
    expect(handicapCardFor(ROUND, null, CID, "full", 18), "no set known").toEqual(ROUND);
    expect(handicapRecordFrom([roundOn(WHITE, 12, cardWith(WHITE, 4, 9))]).differentials).toEqual([3.1]);
  });

  it("a new member with three cards is offered the whole of it: 0.4, where the round's card offered plus 0.5", () => {
    // Rule 5.2a with three scores: the lowest less 2.0. Three Red cards of 2.4: 0.4. At 1.5 each it was -0.5.
    const card = cardWith(RED, 4, 9);
    const r = handicapRecordFrom(["2026-05-01", "2026-05-08", "2026-05-15"].map((playedOn) => roundOn(RED, 17, card, { playedOn })));
    expect(r.differentials).toEqual([2.4, 2.4, 2.4]);
    expect(r.suggestion?.handicap).toBe(0.4);
  });
});

describe("a Stableford pick-up: READ off the card it was written on, COUNTED on the tees' own", () => {
  it("index 14.7 at 95% on Red: the card wrote 7 on hole 4, the Rule counts 8: 2.4, not 1.5", () => {
    // Rule 6.2a: 95% of the unrounded 16.821 is 15.980, so 16 (Rule 6.1 gave 17). The competition is scored on the
    // ROUND's card, so the pick-up is written 4 + 2 + 1 = 7. Rule 3.1b: 5 + 2 + 1 = 8 on hers, off 17. Adjusted 75, 2.4.
    const written = cardWith(RED, 4, 7);
    const asWritten = pickedUpHoles(written, PARS, SI, 16, 18, [], "standard");
    expect(asWritten.map((v, i) => (v ? i + 1 : 0)).filter(Boolean), "only hole 4 is a pick-up").toEqual([4]);
    const r = handicapRecordFrom([roundOn(RED, 17, written, { feed: STABLEFORD, pickedUp: asWritten })]);
    expect(r.differentials).toEqual([2.4]);
    // Looked for on her own card it is not found (her figure there is 8), and the 7 is taken at face value.
    expect(pickedUpHoles(written, parsOf(RED), SI, 16, 18, [], "standard").some(Boolean)).toBe(false);
  });

  it("a blank on that card counts the same 8", () => {
    const blank: (number | null)[] = [...parsOf(RED)];
    blank[3] = null;
    expect(handicapRecordFrom([roundOn(RED, 17, blank, { feed: STABLEFORD })]).differentials).toEqual([2.4]);
  });
});

describe("nine holes", () => {
  it("the back nine of THEIR card, ranked as theirs: index 13.8, hole 15 counts 5 and hole 11 counts 8", () => {
    // Their card: hole 11 is a par 5 (the round's 4), hole 15 a par 3 (the round's 4); the index of holes 15 and 12 changed.
    const pars = at(PARS, { 11: 5, 15: 3 });
    const si = at(SI, { 15: 18, 12: 8 });
    const tee = { id: "zz-nine", name: "Nine", courseId: CID, pars: JSON.stringify(pars), strokeIndex: JSON.stringify(si) };
    const card = handicapCardFor(ROUND, tee, CID, "back", 9);
    // Holes 10 to 18 by hand: pars 4 5 3 4 5 3 3 4 4; indexes 6 2 8 4 12 18 16 10 14 ranked 3 1 4 2 6 9 8 5 7.
    expect(card).toEqual({ pars: [4, 5, 3, 4, 5, 3, 3, 4, 4], strokeIndex: [3, 1, 4, 2, 6, 9, 8, 5, 7] });
    // Rule 6.1b: 13.8 / 2 = 6.9. Off 35.2 / 118 for the nine, par 35: 69 x 118 + (352 - 350) x 113 = 8368 1130ths =
    // 7.405, so 7: a stroke on ranks 1 to 7. A 9 on hole 11 (par 5, rank 1) counts 5 + 2 + 1 = 8; a 9 on hole 15
    // (par 3, rank 9) counts 3 + 2 + 0 = 5. The rest level: 35 - 5 - 3 + 8 + 5 = 40. On the round's card hole 11 is
    // 4 + 2 + 1 = 7 and hole 15 4 + 2 + 1 (its index 8 ranks 4) = 7: 41.
    const strokes = [4, 9, 3, 4, 5, 9, 3, 4, 4];
    const agsOn = (c: { pars: number[]; strokeIndex: number[] }) =>
      adjustedGrossScore({ strokes, ...c, courseHandicap: 7, holes: 9, blankHole: "refuse-card", pickedUp: [] }).adjusted;
    expect(agsOn(card)).toBe(40);
    expect(agsOn(handicapCardFor(ROUND, null, CID, "back", 9)), "the round's card: the old answer").toBe(41);
    // The record still takes no nine on its own (two nines make one score, not built): counted out, never halved.
    const nine = { ...roundOn(RED, 7, strokes), ...card, holes: 9 };
    expect(handicapRecordFrom([nine]).skipped["nine-hole"]).toBe(1);
  });

  it("a nine-hole course played twice: their nine doubled, the index odd on loop one and even on loop two", () => {
    const nine = { pars: [4, 3, 4, 3, 4, 4, 3, 4, 3], strokeIndex: [3, 9, 1, 7, 5, 2, 8, 4, 6] };
    const own = [5, 3, 4, 3, 4, 4, 3, 4, 3];
    const tee = { id: "zz-n", name: "Red", courseId: CID, pars: JSON.stringify(own), strokeIndex: "" };
    const loops = [5, 17, 1, 13, 9, 3, 15, 7, 11, 6, 18, 2, 14, 10, 4, 16, 8, 12];
    expect(handicapCardFor(nine, tee, CID, "full", 18)).toEqual({ pars: [...own, ...own], strokeIndex: loops });
    // Their card printed as its two loops, eighteen long, on a course stored as a nine: both halves come to eighteen.
    const printed = { ...tee, pars: JSON.stringify([...own, ...own]) };
    expect(handicapCardFor(nine, printed, CID, "full", 18)).toEqual({ pars: [...own, ...own], strokeIndex: loops });
    const twoLoops = at(loops, { 1: 6, 10: 5 });
    const index = { ...tee, strokeIndex: JSON.stringify(twoLoops) };
    expect(handicapCardFor(nine, index, CID, "full", 18)).toEqual({ pars: [...own, ...own], strokeIndex: twoLoops });
    // CONTROL: no card of their own is the course's nine, twice.
    expect(handicapCardFor(nine, { ...tee, pars: "" }, CID, "full", 18)).toEqual({ pars: [...nine.pars, ...nine.pars], strokeIndex: loops });
  });
});

describe("a card that is not one is never capped on: the round's, each half on its own", () => {
  const tee = teeOf(RED);
  it.each([
    ["pars with a par of 8", { ...tee, pars: JSON.stringify(at(PARS, { 4: 8 })) }],
    ["pars one hole short", { ...tee, pars: JSON.stringify(PARS.slice(1)) }],
    ["pars for nine holes of an eighteen", { ...tee, pars: JSON.stringify(PARS.slice(0, 9)) }],
    ["pars that do not parse", { ...tee, pars: "not a card" }],
    ["an index holding 1 twice", { ...tee, pars: "", strokeIndex: JSON.stringify(at(SI, { 1: 1 })) }],
    ["an index of noughts", { ...tee, pars: "", strokeIndex: JSON.stringify(new Array(18).fill(0)) }],
    ["a set from another course", { ...teeOf(RED), strokeIndex: teeOf(BLUE).strokeIndex, courseId: "zz-elsewhere" }],
  ])("%s", (_label, bad) => {
    expect(handicapCardFor(ROUND, bad, CID, "full", 18)).toEqual(ROUND);
  });
});

describe("the sweep: plus 5.0 to 36.0 by tenths, a 15 on each hole in turn, on all four sets", () => {
  for (const s of [RED, GOLD, BLUE, WHITE]) {
    it(`${s.name}: every adjusted gross is the one dealt by hand on that set's card`, () => {
      let checked = 0;
      let movedUp = 0;
      let movedDown = 0;
      const wrong: string[] = [];
      for (let index10 = -50; index10 <= 360; index10 += 1) {
        const ch = byHandCourse(index10, s);
        if (ch === null) continue;
        const own = dealt(ch, siOf(s));
        const rounds = dealt(ch, SI);
        const card = handicapCardFor(ROUND, teeOf(s), CID, "full", 18);
        for (let h = 0; h < 18; h += 1) {
          const strokes = cardWith(s, h + 1, 15);
          const cap = parsOf(s)[h] + 2 + own[h];
          const expected = total(parsOf(s)) - parsOf(s)[h] + cap;
          const got = adjustedGrossScore({ strokes, ...card, courseHandicap: ch, holes: 18, blankHole: "refuse-card", pickedUp: [] }).adjusted;
          checked += 1;
          if (got !== expected && wrong.length < 5) wrong.push(`${index10 / 10} hole ${h + 1}: ${got}, by hand ${expected}`);
          const old = PARS[h] + 2 + rounds[h];
          if (cap > old) movedUp += 1;
          if (cap < old) movedDown += 1;
        }
      }
      expect(wrong).toEqual([]);
      expect(checked).toBeGreaterThan(7000);
      // What the round's card would have got wrong, each way: and nothing at all for the set with no card.
      const ways = { Red: [true, false], Gold: [false, true], Blue: [true, true], White: [false, false] }[s.name];
      expect([movedUp > 0, movedDown > 0]).toEqual(ways);
    });
  }
});
