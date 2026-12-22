import { describe, it, expect } from "vitest";
import { defaultTeeFor, type TeeLike } from "@/lib/domain/venue";
import { roundPlayingHandicap, NO_PAR_STROKES } from "@/lib/domain/handicap";
import { teeForPlay, teeViewsOf, roundCourseHandicaps, type TeeWithCard } from "@/lib/services/handicaps";

/**
 * WA-3: NETS WORKED OFF ONE TEE WHILE EVERY SCREEN NAMED ANOTHER.
 *
 * A course imported from the directory stores its sets in the directory's order
 * (`position`), so the first set by position need not be first by name. With no
 * tournament tee chosen, the board priced the first by position (US Open) while
 * the two projections behind the tee NAME on Score entry, the player's card and
 * the print kit dropped `position` and so sorted by name alone (Blue). The print
 * kit then printed strokes worked off Blue beside a board worked off US Open.
 *
 * Here the same three rows reach each reader in the shape it is given: the raw
 * rows the board loads, `teeViewsOf` (card, Score entry, print kit) and the
 * `clubCourses` shape. All must name and price ONE set.
 *
 * The expected figures are worked from the Rules of Handicapping (6.1, 6.2a) in
 * whole units of 1/1130 of a stroke (index in tenths, rating in tenths), so they
 * share neither the code's formula nor its floating point.
 */

const COURSE = "zz-course";
// Position order (US Open, Blue, Green) differs from name order (Blue, Green, US Open).
const ROWS = [
  { id: "t-green", name: "Green", position: 2, courseRating: 69.4, slopeRating: 117, par: 70 },
  { id: "t-blue", name: "Blue", position: 1, courseRating: 72.1, slopeRating: 125, par: 72 },
  { id: "t-open", name: "US Open", position: 0, courseRating: 76.5, slopeRating: 138, par: 70 },
];

/** What the course's card gives each set, as `teeViewsOf` reads it. */
const rowFor = (t: (typeof ROWS)[number]) => ({
  id: t.id,
  name: t.name,
  gender: "men",
  courseRating: t.courseRating,
  slopeRating: t.slopeRating,
  par: t.par,
  position: t.position,
  pars: "[]",
  yards: "[]",
  strokeIndex: "[]",
});
const course = { id: COURSE, name: "zz Pinehurst", pars: "[]", yards: "[]", strokeIndex: "[]", tees: ROWS.map(rowFor) };

/** The three shapes the same rows reach a reader in. */
const raw: TeeLike[] = ROWS.map((t) => ({ ...t, courseId: COURSE }));
const views: TeeLike[] = teeViewsOf(course);
const clubShape: TeeLike[] = ROWS.map((t) => ({
  id: t.id,
  courseId: COURSE,
  name: t.name,
  courseRating: t.courseRating,
  slopeRating: t.slopeRating,
  par: t.par,
  position: t.position,
}));

/**
 * Course Handicap exact, by the Rule, in integers: index tenths `h`, slope, rating tenths `cr`, par.
 * h/10 x slope/113 + (cr/10 - par) = (h x slope + (cr - 10 par) x 113) / 1130.
 */
const exactNumerator = (h: number, t: { courseRating: number; slopeRating: number; par: number }) =>
  h * t.slopeRating + (Math.round(t.courseRating * 10) - t.par * 10) * 113;
/** 95% of that, rounded once, a half upwards (Appendix C; 6.2a). */
const playingAt95 = (h: number, t: { courseRating: number; slopeRating: number; par: number }) => {
  const num = exactNumerator(h, t) * 95;
  const den = 1130 * 100;
  return Math.floor((2 * num + den) / (2 * den));
};

const OPEN = ROWS[2];
const BLUE = ROWS[1];
const INDEXES = [42, 118, 183]; // 4.2, 11.8, 18.3 in tenths

describe("the default tee, with no tournament tee chosen (WA-3)", () => {
  it("is set up so that the wrong answer is a different number (control)", () => {
    for (const h of INDEXES) expect(playingAt95(h, OPEN)).not.toBe(playingAt95(h, BLUE));
    // The worked figures: 4.2 -> 11, 11.8 -> 20, 18.3 -> 27 off US Open.
    expect(INDEXES.map((h) => playingAt95(h, OPEN))).toEqual([11, 20, 27]);
    expect(INDEXES.map((h) => playingAt95(h, BLUE))).toEqual([5, 12, 19]);
  });

  it("names US Open from the raw rows, from teeViewsOf and from the clubCourses shape", () => {
    for (const list of [raw, views, clubShape]) {
      expect(defaultTeeFor(COURSE, list)?.name).toBe("US Open");
      const id = teeForPlay(list, {}, COURSE);
      expect(list.find((t) => t.id === id)?.name).toBe("US Open");
    }
  });

  it("carries position through teeViewsOf", () => {
    expect(views.map((t) => [t.name, t.position]).sort()).toEqual([["Blue", 1], ["Green", 2], ["US Open", 0]]);
  });

  it("prices the printed strokes (from views) and the board (from raw rows) off the same set, to the Rule", () => {
    const players = INDEXES.map((h, i) => ({ id: `p${i}`, handicap: h / 10, teeId: null, gender: null }));
    const priced = (tees: TeeLike[]) => {
      // The card each set is worked from (GP-1a): none is entered here, so the typed par stands in every shape.
      const withCard: TeeWithCard[] = tees.map((t) => ({ ...t, pars: [] as readonly number[], course: { pars: "[]", strokeIndex: "[]" } }));
      const m = roundCourseHandicaps({
        tees: withCard,
        players,
        field: players,
        flightTeeOf: new Map(),
        stage: { courseId: COURSE },
        event: { defaultTeeId: null, courseId: COURSE, customPars: "", customStrokeIndex: "", teePolicy: "own" },
      });
      // Everyone is on the one set, so no strokes for a higher par (none among the field).
      return players.map((p) => roundPlayingHandicap(m.exact(p.id)!, 95, NO_PAR_STROKES));
    };
    const expected = INDEXES.map((h) => playingAt95(h, OPEN));
    expect(priced(raw)).toEqual(expected);
    expect(priced(views)).toEqual(expected);
    expect(priced(clubShape)).toEqual(expected);
  });
});
