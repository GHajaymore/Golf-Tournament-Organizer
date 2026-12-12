import { describe, it, expect } from "vitest";
import { courseHandicap, indexForHoles, nineHoleTee } from "@/lib/domain/handicap";
import { holeStrokesReceived } from "@/lib/domain/stroke";
import {
  cardForMatch,
  countbackCardsFor,
  courseForMatch,
  roundCard,
  type EventCourseFields,
  type StoredCourse,
} from "@/lib/services/course-resolution";

/**
 * MATRIX CELL: A STORED NINE IS RANKED 1 TO 9 BEFORE STROKES ARE DEALT (row 10, 12 Dec 2026).
 *
 * A nine-hole club that plays eighteen as two loops prints odd numbers on its nine (1, 3, ..., 17), or
 * even ones (2, 4, ..., 18) for the second loop. In a nine-hole round a stroke falls where the index is at
 * most the strokes received (Rules of Handicapping 6.2 and Appendix E: the allocation is the order of
 * difficulty of the holes being PLAYED), so a nine-hole card must deal on ranks 1 to 9. Handed on as
 * stored, a player receiving 5 got three strokes (the holes printed 1, 3 and 5) and a player receiving 10
 * got six (an index above 9 is not a hole of a nine and receives nothing).
 *
 * Swept: 5 stored forms of the same nine x 6 readers x 3 settings of the round's nine x 6 players = 540
 * cells, count asserted. Invariants, each from the Rules and never from the code:
 *   (i)   an index form deals on a permutation of 1..9; a missing index stays missing (all zeros);
 *   (ii)  the holes each player is dealt on are the hand-worked ones below;
 *   (iii) the strokes dealt over the nine add up to the player's nine-hole Course Handicap (none on a
 *         card with no index);
 *   (iv)  every reader gives the same index (`roundCard` at both rungs, `cardForMatch` at all three, the
 *         countback).
 *
 * ROUTES THE CODE DOES NOT TAKE. The hardest-first order of holes is READ OFF THE PRINTED VALUES by eye
 * and written out as hole numbers; nothing here ranks or sorts. The Course Handicaps are worked in whole
 * numbers of 1,130ths of a stroke from a decimal index, halved to a tenth first (Rule 6.1b, .05 to the
 * larger number), on the eighteen-hole rating halved for nine.
 */

/**
 * One nine, five ways it can be stored. Holes 1 to 9 in order. Read by value, hardest first, every
 * index form has the same order: hole 5, 3, 9, 1, 7, 4, 8, 2, 6.
 */
const ODD = [7, 15, 3, 11, 1, 17, 9, 13, 5]; // the first loop of a nine played twice
const EVEN = [8, 16, 4, 12, 2, 18, 10, 14, 6]; // the second loop
const SCATTERED = [9, 16, 2, 12, 1, 18, 10, 14, 6]; // nine different numbers out of an eighteen
const RANKED = [4, 8, 2, 6, 1, 9, 5, 7, 3]; // CONTROL: already 1 to 9, must not move
const NONE = new Array(9).fill(0); // CONTROL: no index, must stay none

const FORMS: Array<[string, number[]]> = [
  ["odd 1..17", ODD],
  ["even 2..18", EVEN],
  ["scattered", SCATTERED],
  ["already 1..9", RANKED],
  ["no index", NONE],
];

/**
 * The tees: Course Rating 70.4, Slope 127, par 72 for eighteen; for nine, 35.2 and par 36 (the app holds
 * no nine-hole rating, so the eighteen's is halved). Over nine, in 1,130ths of a stroke:
 *   F = (half index in tenths) x 127 + (352 - 360) x 113 = halfTenths x 127 - 904.
 * Whole strokes, a half upwards: floor((2F + 1130) / 2260).
 */
const TEE = { courseRating: 70.4, slopeRating: 127, par: 72 };
const PLAYERS = [
  // index, half index in tenths (6.1b, by hand), F, whole Course Handicap over nine
  { index: -2.4, halfTenths: -12, F: -2428, whole: -2 }, // a plus 2.4: half is plus 1.2
  { index: 1.3, halfTenths: 7, F: -15, whole: 0 }, // 0.65 goes up to 0.7
  { index: 7.4, halfTenths: 37, F: 3795, whole: 3 },
  { index: 10.6, halfTenths: 53, F: 5827, whole: 5 },
  { index: 18.9, halfTenths: 95, F: 11161, whole: 10 }, // 9.45 goes up to 9.5
  { index: 36.3, halfTenths: 182, F: 22210, whole: 20 }, // 18.15 goes up to 18.2; two on every hole and more
];

/** The strokes on holes 1 to 9 for each whole Course Handicap, off the order 5, 3, 9, 1, 7, 4, 8, 2, 6. */
const DEALT: Record<number, number[]> = {
  // a plus 2 gives back on the two EASIEST holes, 6 then 2
  [-2]: [0, -1, 0, 0, 0, -1, 0, 0, 0],
  0: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  // the three hardest: holes 5, 3, 9
  3: [0, 0, 1, 0, 1, 0, 0, 0, 1],
  // the five hardest: holes 5, 3, 9, 1, 7. As stored (odd), it was 3 of them: holes 5, 3, 9.
  5: [1, 0, 1, 0, 1, 0, 1, 0, 1],
  // one on every hole and a second on the hardest, hole 5. As stored (odd), it was six.
  10: [1, 1, 1, 1, 2, 1, 1, 1, 1],
  // two on every hole and a third on the two hardest, holes 5 and 3. As stored (odd), it was nineteen.
  20: [2, 2, 3, 2, 3, 2, 2, 2, 2],
};

const stored = (id: string, si: number[]): StoredCourse => ({
  id,
  name: id,
  city: "",
  pars: JSON.stringify([4, 5, 3, 4, 4, 3, 5, 4, 4]),
  yards: "",
  strokeIndex: JSON.stringify(si),
});

/** A tournament whose own card is neither, so a fall to it would be seen. */
const ELSEWHERE: EventCourseFields = {
  course: "zz-elsewhere",
  city: "",
  customPars: JSON.stringify(new Array(18).fill(4)),
  customYards: "",
  customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => 18 - i)),
};
const eventOn = (nine: StoredCourse): EventCourseFields => ({
  course: nine.name,
  city: "",
  customPars: "",
  customYards: "",
  customStrokeIndex: "",
  courseRef: nine,
});

type Round = { id: string; courseId: string | null; holes: number; nine: string };

/** The six readers, each handed the nine at the rung it reads. */
const READERS: Array<[string, (nine: StoredCourse, round: Round) => number[]]> = [
  ["roundCard, the round's venue", (c, r) => roundCard(r, ELSEWHERE, c).strokeIndex],
  ["roundCard, the tournament's own card", (c, r) => roundCard(r, eventOn(c), null).strokeIndex],
  ["cardForMatch, the match's venue", (c, r) => cardForMatch(courseForMatch(c, null, ELSEWHERE)!, { nine: null }, r).strokeIndex],
  ["cardForMatch, the round's venue", (c, r) => cardForMatch(courseForMatch(null, c, ELSEWHERE)!, null, r).strokeIndex],
  ["cardForMatch, the tournament's card", (c, r) => cardForMatch(courseForMatch(null, null, eventOn(c))!, null, r).strokeIndex],
  [
    "the countback, the match's venue",
    (c, r) =>
      countbackCardsFor(ELSEWHERE, [r], [{ id: "zz-m", stageId: r.id, courseId: c.id, nine: null, scoredAt: null }], (id) =>
        id === c.id ? c : null,
      )({ id: "zz-m" }),
  ],
];

const SETTINGS = ["full", "front", "back"];

const CELLS = (() => {
  const out: Array<{ label: string; form: number[]; hasIndex: boolean; si: number[]; player: (typeof PLAYERS)[number] }> = [];
  for (const [formName, form] of FORMS)
    for (const [readerName, read] of READERS)
      for (const setting of SETTINGS)
        for (const player of PLAYERS) {
          const nine = stored(`zz-nine-${formName}`, form);
          const round: Round = { id: "zz-r", courseId: null, holes: 9, nine: setting };
          out.push({
            label: `${formName} / ${readerName} / round nine "${setting}" / index ${player.index}`,
            form,
            hasIndex: form !== NONE,
            si: read(nine, round),
            player,
          });
        }
  return out;
})();

/** The app's own chain for a nine-hole Course Handicap: half the index to a tenth, on the halved rating. */
const appCourseHandicap = (index: number) => courseHandicap(indexForHoles(index, "18", 9), nineHoleTee(TEE));

describe("matrix: a stored nine in a nine-hole round is dealt on ranks 1 to 9", () => {
  it("covers 5 stored forms x 6 readers x 3 round settings x 6 players", () => {
    expect(CELLS).toHaveLength(5 * 6 * 3 * 6);
  });

  it("the hand-worked Course Handicaps hold in whole numbers, and the app's chain agrees with each", () => {
    for (const p of PLAYERS) {
      expect(p.halfTenths * 127 - 904, `F for ${p.index}`).toBe(p.F);
      expect(Math.floor((2 * p.F + 1130) / 2260), `whole for ${p.index}`).toBe(p.whole);
      expect(appCourseHandicap(p.index), `the app's figure for ${p.index}`).toBe(p.whole);
    }
  });

  it("(i) an index is dealt on a permutation of 1..9; a missing one stays missing", () => {
    for (const c of CELLS) {
      if (c.hasIndex) expect([...c.si].sort((a, b) => a - b), c.label).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      else expect(c.si, c.label).toEqual(NONE);
    }
  });

  it("(ii) each player is dealt on the hand-worked holes; (iii) the strokes add up to the Course Handicap", () => {
    for (const c of CELLS) {
      const dealt = c.si.map((v) => holeStrokesReceived(c.player.whole, v, 9));
      const expected = c.hasIndex ? DEALT[c.player.whole] : NONE;
      expect(dealt, c.label).toEqual(expected);
      expect(dealt.reduce((a, b) => a + b, 0), c.label).toBe(c.hasIndex ? c.player.whole : 0);
    }
  });

  it("(iv) every reader gives the same index for the same stored nine and the same round", () => {
    for (const [formName] of FORMS)
      for (const setting of SETTINGS) {
        const same = CELLS.filter((c) => c.label.startsWith(`${formName} /`) && c.label.includes(`"${setting}"`));
        const first = same[0].si;
        for (const c of same) expect(c.si, c.label).toEqual(first);
      }
  });

  it("CONTROL: a nine already ranked 1..9 is not moved, on every reader", () => {
    for (const c of CELLS.filter((x) => x.form === RANKED)) expect(c.si, c.label).toEqual(RANKED);
  });
});

describe("the same stored nine, where it must NOT be ranked within nine", () => {
  it("an eighteen-hole round plays it twice, odd on the first loop and even on the second (S6), unchanged", () => {
    const round = { holes: 18, nine: "full" };
    expect(roundCard(round, ELSEWHERE, stored("zz-odd", ODD)).strokeIndex).toEqual([...ODD, ...EVEN]);
    expect(roundCard(round, ELSEWHERE, stored("zz-ranked", RANKED)).strokeIndex).toEqual([...ODD, ...EVEN]);
  });

  it("a nine-hole card printed for its two loops, eighteen long, gives a nine-hole round that loop's own nine, ranked", () => {
    // Loop one hardest first: holes 5, 3, 9, 1, 7, 4, 8, 2, 6 (RANKED). Loop two is printed in its own order,
    // hardest first 1, 2, ..., 9, so taking the wrong loop shows.
    const twoLoops = stored("zz-two-loops", [...ODD, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
    for (const nine of ["full", "front"]) expect(roundCard({ holes: 9, nine }, ELSEWHERE, twoLoops).strokeIndex, nine).toEqual(RANKED);
    expect(roundCard({ holes: 9, nine: "back" }, ELSEWHERE, twoLoops).strokeIndex).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // Eighteen holes: the club's own printed index wins, exactly as entered.
    expect(roundCard({ holes: 18, nine: "full" }, ELSEWHERE, twoLoops).strokeIndex).toEqual([...ODD, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
  });

  it("a nine carrying a number twice is a malformed table: left as stored, never mended here (ruling of 9 Dec)", () => {
    const twice = [1, 1, 3, 5, 7, 9, 11, 13, 15];
    expect(roundCard({ holes: 9, nine: "full" }, ELSEWHERE, stored("zz-twice", twice)).strokeIndex).toEqual(twice);
  });

  it("an eighteen-hole card's nine is still narrowed and ranked as before (the home front nine, ranked by hand)", () => {
    const home = { ...stored("zz-home", []), pars: JSON.stringify(new Array(18).fill(4)), strokeIndex: JSON.stringify([...ODD, ...EVEN]) };
    expect(roundCard({ holes: 9, nine: "front" }, ELSEWHERE, home).strokeIndex).toEqual(RANKED);
    expect(roundCard({ holes: 9, nine: "back" }, ELSEWHERE, home).strokeIndex).toEqual(RANKED);
  });
});
