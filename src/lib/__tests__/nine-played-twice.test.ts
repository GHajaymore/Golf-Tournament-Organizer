import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { cardForStage } from "@/lib/services/course-resolution";
import { courseHandicap } from "@/lib/domain/handicap";
import { holeStrokesReceived } from "@/lib/domain/stroke";

/**
 * S6 (foundation golf audit, 6 Dec 2026): AN EIGHTEEN-HOLE ROUND ON A NINE-HOLE COURSE.
 *
 * The nine is played twice. Its eighteen-hole stroke index was built `[k, k + 9]`, so every
 * index from 1 to 9 sat on the FIRST loop: a player off 9 took all nine strokes on holes 1-9
 * and none on 10-18. The net total over eighteen did not change, so no board showed it; the
 * front and back of a Nassau, every match hole, net skins and the countback's last nine did.
 *
 * The Rules (Rules of Handicapping, Appendix E, and the R&A / USGA stroke index guidance;
 * confirmed by the Golf Pro, 6 Dec): strokes are spread evenly across the two nines, odd
 * indexes on one and even on the other. A hole whose nine-hole index is k is 2k - 1 on the
 * first loop and 2k on the second. Off 9: five strokes on loop one and four on loop two,
 * never nine and none. The club's own printed eighteen-hole index wins when it is entered.
 *
 * WORKED BY A ROUTE THE CODE DOES NOT TAKE. The code turns the nine into an eighteen-hole
 * index and asks `holeStrokesReceived`. This file instead DEALS the strokes like cards, in the
 * order the guidance gives them out (the nine's hardest hole first time round, the same hole
 * second time round, the nine's second-hardest first time round, ...) and gives a plus
 * handicap's strokes back from the far end of that order. The Course Handicap is worked in
 * whole numbers (1130ths of a stroke), so it shares neither formula nor floating point with
 * `courseHandicapExact`. And each worked example also states its answer as literal figures,
 * written out by hand below.
 */

/** A nine-hole card whose index does not run in hole order. Par 36; played twice, 72. */
const NINE = {
  name: "zz-s6 Short Nine",
  pars: [4, 4, 3, 5, 4, 4, 3, 5, 4],
  yards: [360, 380, 150, 500, 340, 410, 170, 520, 390],
  //            h1 h2 h3 h4 h5 h6 h7 h8 h9
  strokeIndex: [5, 9, 1, 3, 7, 8, 2, 4, 6],
};

/**
 * Course Handicap by the Rule (6.1): Index x Slope / 113 + (Course Rating - Par), rounded
 * half upwards — worked in 1130ths of a stroke from an index and a rating given in TENTHS,
 * so no step is a fraction.
 */
function courseHandicapByHand(indexTenths: number, slope: number, ratingTenths: number, par: number): number {
  const units = indexTenths * slope + (ratingTenths - par * 10) * 113; // in 1130ths
  // Half upwards: floor(x + 1/2), with x = units / 1130.
  return Math.floor((2 * units + 1130) / 2260);
}

/** Strokes per hole on [loop one, loop two], dealt in the guidance's order. */
function dealt(courseHcp: number, nineIndex: readonly number[]): [number[], number[]] {
  const loops: [number[], number[]] = [new Array(9).fill(0), new Array(9).fill(0)];
  // The order strokes are given: rank 1 loop one, rank 1 loop two, rank 2 loop one, ...
  const order: { loop: 0 | 1; hole: number }[] = [];
  for (let rank = 1; rank <= 9; rank += 1) {
    const hole = nineIndex.indexOf(rank);
    order.push({ loop: 0, hole }, { loop: 1, hole });
  }
  if (courseHcp >= 0) {
    for (let n = 0; n < courseHcp; n += 1) loops[order[n % 18].loop][order[n % 18].hole] += 1;
  } else {
    // A plus handicap gives strokes back on the EASIEST holes first: the far end of the order.
    for (let n = 0; n < -courseHcp; n += 1) {
      const at = order[17 - (n % 18)];
      loops[at.loop][at.hole] -= 1;
    }
  }
  return loops;
}

/** What the app gives, read the way every scorer reads it: the round's card, then the hole's strokes. */
function appGives(course: typeof NINE, courseHcp: number): [number[], number[]] {
  const card = cardForStage(course, { holes: 18, nine: "full" });
  expect(card.strokeIndex).toHaveLength(18);
  const perHole = card.strokeIndex.map((si) => holeStrokesReceived(courseHcp, si, 18));
  return [perHole.slice(0, 9), perHole.slice(9, 18)];
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("a nine-hole course played as eighteen: strokes on both loops (S6)", () => {
  it("worked example 1: index 9.9 off 70.2 / 118, par 72, is 9 strokes: FIVE on loop one, FOUR on loop two", () => {
    // 9.9 x 118 / 113 + (70.2 - 72) = 10.3381 - 1.8 = 8.538, so 9.
    // In 1130ths: 99 x 118 + (702 - 720) x 113 = 11682 - 2034 = 9648; 9648 / 1130 = 8.538.
    const ch = courseHandicapByHand(99, 118, 702, 72);
    expect(ch).toBe(9);
    expect(courseHandicap(9.9, { courseRating: 70.2, slopeRating: 118, par: 72 })).toBe(ch);

    // Eighteen-hole indexes 1-9: the odd ones (1,3,5,7,9) are the nine's ranks 1-5 on loop one,
    // the even ones (2,4,6,8) ranks 1-4 on loop two. Ranks 1-5 are holes 3,7,4,8,1; ranks 1-4 holes 3,7,4,8.
    const loopOne = [1, 0, 1, 1, 0, 0, 1, 1, 0];
    const loopTwo = [0, 0, 1, 1, 0, 0, 1, 1, 0];
    expect(dealt(ch, NINE.strokeIndex)).toEqual([loopOne, loopTwo]);
    expect(sum(loopOne)).toBe(5);
    expect(sum(loopTwo)).toBe(4);

    // Before the fix: [1,1,1,1,1,1,1,1,1] and [0,0,0,0,0,0,0,0,0] — nine and none.
    expect(appGives(NINE, ch)).toEqual([loopOne, loopTwo]);
  });

  it("worked example 2: index 18.3 off 71.4 / 131, par 72, is 21 strokes: ELEVEN on loop one, TEN on loop two", () => {
    // 18.3 x 131 / 113 + (71.4 - 72) = 21.2150 - 0.6 = 20.615, so 21.
    // In 1130ths: 183 x 131 + (714 - 720) x 113 = 23973 - 678 = 23295; 23295 / 1130 = 20.615.
    const ch = courseHandicapByHand(183, 131, 714, 72);
    expect(ch).toBe(21);
    expect(courseHandicap(18.3, { courseRating: 71.4, slopeRating: 131, par: 72 })).toBe(ch);

    // One stroke on all eighteen holes, and three more on eighteen-hole indexes 1, 2 and 3:
    // the nine's rank 1 (hole 3) on BOTH loops, and its rank 2 (hole 7) on loop one.
    const loopOne = [1, 1, 2, 1, 1, 1, 2, 1, 1];
    const loopTwo = [1, 1, 2, 1, 1, 1, 1, 1, 1];
    expect(dealt(ch, NINE.strokeIndex)).toEqual([loopOne, loopTwo]);
    expect(sum(loopOne)).toBe(11);
    expect(sum(loopTwo)).toBe(10);

    // Before the fix: 12 and 9 (the three extra strokes all on loop one, holes 3, 7 and 4).
    expect(appGives(NINE, ch)).toEqual([loopOne, loopTwo]);
  });

  it("worked example 3: a plus 2.4 off 72.0 / 113, par 72, gives back ONE on each loop", () => {
    // -2.4 x 113 / 113 + (72.0 - 72) = -2.4, so plus 2 (half upwards is towards zero here).
    // In 1130ths: -24 x 113 + 0 = -2712; -2712 / 1130 = -2.4.
    const ch = courseHandicapByHand(-24, 113, 720, 72);
    expect(ch).toBe(-2);
    expect(courseHandicap(-2.4, { courseRating: 72.0, slopeRating: 113, par: 72 })).toBe(ch);

    // Strokes go back on eighteen-hole indexes 18 and 17: the nine's easiest hole (rank 9, hole 2)
    // on loop two (18) and on loop one (17).
    const loopOne = [0, -1, 0, 0, 0, 0, 0, 0, 0];
    const loopTwo = [0, -1, 0, 0, 0, 0, 0, 0, 0];
    expect(dealt(ch, NINE.strokeIndex)).toEqual([loopOne, loopTwo]);

    // Before the fix: both back on loop two (holes 2 and 6: ranks 9 and 8), none on loop one.
    expect(appGives(NINE, ch)).toEqual([loopOne, loopTwo]);
  });

  it("the club's own printed eighteen-hole index wins when it is entered", () => {
    // A club that prints its two loops EVEN first: the card's nine pars with an index of eighteen.
    const printed = [10, 18, 2, 6, 14, 16, 4, 8, 12, 9, 17, 1, 5, 13, 15, 3, 7, 11];
    const club = { ...NINE, strokeIndex: printed };
    const card = cardForStage(club, { holes: 18, nine: "full" });
    expect(card.strokeIndex).toEqual(printed);

    // Off 9 by the club's card: indexes 1-9 are holes 3,4,7,8 on loop one (2,6,4,8) and
    // holes 1,3,4,7,8 on loop two (9,1,5,3,7). Four and five: the club's order, not ours.
    expect(appGives(club, 9)).toEqual([
      [0, 0, 1, 1, 0, 0, 1, 1, 0],
      [1, 0, 1, 1, 0, 0, 1, 1, 0],
    ]);
  });

  it("a nine stored with one half of an eighteen's numbers is ranked within itself, then spread odd and even", () => {
    // 1,3,...,17 is ranks 1..9 in hole order; the same card as ranks [1..9].
    const half = { ...NINE, strokeIndex: [1, 3, 5, 7, 9, 11, 13, 15, 17] };
    expect(cardForStage(half, { holes: 18, nine: "full" }).strokeIndex).toEqual([
      1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18,
    ]);
  });

  it("every handicap from plus 5 to 54 on this card: the app deals exactly what the guidance deals", () => {
    for (let ch = -5; ch <= 54; ch += 1) {
      expect(appGives(NINE, ch), `course handicap ${ch}`).toEqual(dealt(ch, NINE.strokeIndex));
    }
  });
});

/**
 * ONE PLACE (gate 1 on #1511): the rule was written out twice, in `applyNine` and in the importer
 * (`importClubCourseCard`), and fixing one left a pasted nine dealt 9 and 0 while a typed one got 5 and 4.
 * `nineTwiceStrokeIndex` (`domain/hole-number.ts`) is the one place; this sweep refuses the old shape —
 * an index mapped to itself plus nine — anywhere in the app or its scripts. Ban the shape, not the spelling.
 */
describe("a nine played twice is indexed in one place", () => {
  // `.map(` then the first parameter k, optionally typed (`k: number`), optionally followed by more
  // parameters (`, i`), optionally a return type; then either `=> k + 9` / `=> { return k + 9 }`
  // or `function (k) { return k + 9 }`. The sum may be written either way round.
  const PARAMS = String.raw`\(?\s*([A-Za-z_$][\w$]*)\s*(?::[^,)=]*)?(?:,[^)]*)?\)?`;
  const SUM = String.raw`(?:\1\s*\+\s*9|9\s*\+\s*\1)`;
  const PLUS_NINE = new RegExp(
    String.raw`\.map\(\s*(?:` +
      String.raw`${PARAMS}\s*(?::[^=]*?)?\s*=>\s*(?:${SUM}\s*\)|\{\s*return\s+${SUM}\s*;?\s*\})` +
      String.raw`|function\s*\w*\s*\(\s*([A-Za-z_$][\w$]*)\s*(?::[^,)]*)?(?:,[^)]*)?\)\s*(?::[^{]*)?\{\s*return\s+(?:\2\s*\+\s*9|9\s*\+\s*\2)\s*;?\s*\}` +
      String.raw`)`,
  );

  const walk = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) {
        if (name !== "__tests__" && name !== "node_modules") walk(p, out);
      } else if (/\.(ts|tsx|mjs)$/.test(name)) out.push(p.split("\\").join("/"));
    }
    return out;
  };

  it("CONTROL: the shape is recognised in both lines it replaced, and not in a hole loop", () => {
    expect(PLUS_NINE.test("strokeIndex: [...base, ...base.map((si) => si + 9)],")).toBe(true);
    expect(PLUS_NINE.test("holes === 9 ? [...card.strokeIndex, ...card.strokeIndex.map((n) => n + 9)] : card.strokeIndex,")).toBe(true);
    expect(PLUS_NINE.test("idx.map(k => 9 + k)")).toBe(true);
    expect(PLUS_NINE.test("Array.from({ length: holes - 9 }, (_, i) => i + 9)")).toBe(false);
  });

  it("CONTROL: the typed and longer spellings are recognised too (planted, each must be flagged)", () => {
    const planted = [
      "[...si, ...si.map((k: number) => k + 9)]",
      "[...si, ...si.map((k: number): number => k + 9)]",
      "[...si, ...si.map(k => k+9)]",
      "[...si, ...si.map(function (k) { return k + 9; })]",
      "[...si, ...si.map(function (k: number): number { return 9 + k })]",
      "[...si, ...si.map((k, i) => k + 9)]",
      "[...si, ...si.map((k: number, i: number, all: number[]) => 9 + k)]",
      "[...si, ...si.map((k) => { return k + 9; })]",
    ];
    for (const line of planted) expect(PLUS_NINE.test(line), line).toBe(true);
    // And still not a different sum: a loop over the back nine's holes, or another offset.
    for (const line of [
      "si.map((k: number) => k + 8)",
      "si.map((k, i) => i + 9)",
      "si.map(function (k) { return k * 9; })",
    ]) expect(PLUS_NINE.test(line), line).toBe(false);
  });

  it("no file maps an index to itself plus nine", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = [...walk("src"), ...walk("scripts")];
    expect(files.length).toBeGreaterThan(100);
    const found = files.filter((f) => PLUS_NINE.test(readSource(f)));
    expect(found, "index a nine played twice with nineTwiceStrokeIndex() from domain/hole-number").toEqual([]);
  });

  it("the builder of a round's card and the importer both call it", () => {
    expect(readSource("src/lib/services/course-resolution.ts")).toMatch(/nineTwiceStrokeIndex\(/);
    const actions = readSource("src/app/actions/courses.ts");
    const start = actions.indexOf("export async function importClubCourseCard");
    expect(start).toBeGreaterThan(-1);
    const next = actions.indexOf("\nexport ", start + 1);
    expect(actions.slice(start, next === -1 ? undefined : next)).toMatch(/nineTwiceStrokeIndex\(/);
  });
});
