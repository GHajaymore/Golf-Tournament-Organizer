import { describe, it, expect } from "vitest";
import { courseHandicap, indexForHoles, nineHoleTee } from "@/lib/domain/handicap";
import { holeStrokesReceived } from "@/lib/domain/stroke";
import { needsStrokeIndex } from "@/lib/domain/card-trust";
import {
  countbackCardsFor,
  matchCardsFor,
  matchPlayCard,
  roundCard,
  type EventCourseFields,
  type StoredCourse,
} from "@/lib/services/course-resolution";

/**
 * MATRIX CELL: A STORED NINE IS RANKED 1 TO 9 BEFORE STROKES ARE DEALT (row 10, 9 Dec 2026).
 *
 * A nine-hole club that plays eighteen as two loops prints odd numbers on its nine (1, 3, ..., 17), or
 * even ones (2, 4, ..., 18) for the second loop. In a nine-hole round a stroke falls where the index is at
 * most the strokes received (Rules of Handicapping 6.2 and Appendix E: the allocation is the order of
 * difficulty of the holes being PLAYED), so a nine-hole card must deal on ranks 1 to 9. Handed on as
 * stored, a player receiving 5 got three strokes (the holes printed 1, 3 and 5) and a player receiving 10
 * got six (an index above 9 is not a hole of a nine and receives nothing).
 *
 * Swept: 5 stored forms of the same nine x 6 readers x 3 settings of the round's nine x 5 players = 450
 * cells, count asserted. Invariants, each from the Rules and never from the code:
 *   (i)   an index form deals on a permutation of 1..9; a missing index stays missing (all zeros);
 *   (ii)  the holes each player is dealt on are the hand-worked ones below;
 *   (iii) the strokes dealt over the nine add up to the player's nine-hole Course Handicap (none on a
 *         card with no index);
 *   (iv)  every reader gives the same index (`roundCard`, `matchPlayCard` at all three rungs,
 *         `matchCardsFor`, the countback).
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
  ["matchPlayCard, the match's venue", (c, r) => matchPlayCard({ match: c, round: null }, { nine: null }, r, ELSEWHERE).strokeIndex],
  ["matchPlayCard, the round's venue", (c, r) => matchPlayCard({ match: null, round: c }, null, r, ELSEWHERE).strokeIndex],
  [
    "matchCardsFor, the round's venue",
    (c, r) =>
      matchCardsFor(ELSEWHERE, [{ ...r, courseId: c.id }], [{ id: "zz-m", stageId: r.id, courseId: null, nine: null }], (id) =>
        id === c.id ? c : null,
      )({ id: "zz-m" }).strokeIndex,
  ],
  [
    "the countback, the match's venue",
    (c, r) =>
      countbackCardsFor(ELSEWHERE, [r], [{ id: "zz-m", stageId: r.id, courseId: c.id, nine: null }], (id) =>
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
  it("covers 5 stored forms x 6 readers x 3 round settings x 5 players", () => {
    expect(CELLS).toHaveLength(5 * 6 * 3 * 5);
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

/**
 * THE RESOLVER SAYS "NONE NAMED" (row 10, Fable's SHOULD 1 on #1666).
 *
 * A net stored result must never be dealt on a card nobody named. `matchPlayCard` labelled its fallback
 * "event", the label a real tournament card gets; it now says "none", and the card it hands back carries
 * no index, so a reader that checks only `needsStrokeIndex` still refuses it in the missing-index words.
 */
describe("matchPlayCard says when no card was named", () => {
  const NINE = stored("zz-nine", ODD);
  const nothing = (extra: Partial<EventCourseFields> = {}): EventCourseFields => ({
    course: "zz-nowhere",
    city: "",
    customPars: "",
    customYards: "",
    customStrokeIndex: "",
    ...extra,
  });
  // A tournament with two venues and a round that names neither: which one it "is" was never said.
  const TWO_VENUES = nothing({ courses: [{ course: NINE }, { course: stored("zz-other", EVEN) }] });
  const UNPARSEABLE = nothing({ courseRef: { ...NINE, strokeIndex: "not a card" } });

  const ROUNDS = [null, { holes: 18, nine: "full" }, { holes: 9, nine: "full" }, { holes: 9, nine: "back" }];
  const MATCHES = [null, { nine: null }, { nine: "back" }];
  const NONE_EVENTS: Array<[string, EventCourseFields]> = [
    ["no card at all", nothing()],
    ["two venues, neither named", TWO_VENUES],
    ["a tournament card that will not parse", UNPARSEABLE],
  ];

  it("nothing named at any rung: source 'none', no index, so the missing-index refusal applies", () => {
    let n = 0;
    for (const [label, event] of NONE_EVENTS)
      for (const round of ROUNDS)
        for (const match of MATCHES) {
          const card = matchPlayCard({ match: null, round: null }, match, round, event);
          expect(card.source, label).toBe("none");
          expect(needsStrokeIndex(card.strokeIndex), label).toBe(true);
          n += 1;
        }
    expect(n).toBe(3 * 4 * 3);
  });

  it("a card named at any rung keeps its own label, never 'none'", () => {
    const round = { holes: 18, nine: "full" };
    expect(matchPlayCard({ match: NINE, round: null }, null, round, nothing()).source).toBe("match");
    expect(matchPlayCard({ match: null, round: NINE }, null, round, nothing()).source).toBe("round");
    expect(matchPlayCard({ match: null, round: null }, null, round, nothing({ courseRef: NINE })).source).toBe("event");
    expect(matchPlayCard({ match: null, round: null }, null, round, ELSEWHERE).source).toBe("event");
    // The tournament's ONLY venue is its card (`soleVenueCourse`): named, so "event".
    expect(matchPlayCard({ match: null, round: null }, null, round, nothing({ courses: [{ course: NINE }] })).source).toBe("event");
  });

  it("matchCardsFor says 'none' for a match whose tournament, round and match name nothing", () => {
    const cardOf = matchCardsFor(nothing(), [{ id: "zz-r", courseId: null, holes: 18, nine: "full" }], [{ id: "zz-m", stageId: "zz-r", courseId: null, nine: null }], () => null);
    expect(cardOf({ id: "zz-m" }).source).toBe("none");
    expect(cardOf({ id: "zz-unknown", stageId: null }).source).toBe("none");
  });
});
