import { describe, expect, it } from "vitest";
import { courseHandicapMap, roundPlayingHandicap } from "../domain/handicap";
import { teeRatingsOf, type TeeWithCard } from "../services/handicaps";

/**
 * A WOMAN IS PRICED OFF A RATED WOMEN'S SET WHERE THE CARD HAS ONE, SWEPT (Golf Product Lead, 14 Dec 2026).
 *
 * Rules of Handicapping 6.1: a Course Handicap is worked from the Course Rating, the Slope Rating and the par of the
 * tees played. A set nobody has rated yet is stored with 0, the lowest "rating" there is, so it was picked as "the
 * ladies' tees" ahead of every rated set and she was given strokes worked from no rating at all.
 *
 *   4 kinds of second women's set (0/0; a slope and no rating; a rating and no slope; 0/0 with its own card of 73)
 *   x 2 places on the card (before and after the rated one)
 *   x 2 policies that consult it (each player, by flight)
 *   x 2 lengths x 2 indexes = 64 cells, counted.
 *
 * Invariant: the figure is the one the RATED set gives, worked here in whole numbers (tenths over 113,000, the half
 * index of 6.1b rounded to a tenth), the route the app does not take. The Golf Professional's hand table, at 95%:
 *
 *   18.0   (180 x 119 + (704 - 720) x 113) x 95 / 113,000 = 16.49   16      was 17, 18 or 18
 *    5.0   ( 50 x 119 + (704 - 720) x 113) x 95 / 113,000 =  3.48    3      was 5
 *   18.0 over nine, half index 9.0:                          8.24    8      was 9
 */
const CARD = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
const CARD_73 = CARD.map((p, i) => (i === 0 ? p + 1 : p));
const tee = (id: string, gender: string, courseRating: number, slopeRating: number, position: number, pars: number[] | null = null): TeeWithCard => ({
  id, courseId: "zz-course", name: `zz-${id}`, gender, courseRating, slopeRating, par: 72, position,
  pars: pars ? JSON.stringify(pars) : "", course: { pars: JSON.stringify(CARD), strokeIndex: "" },
});
const halfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));
/** Index x Slope / 113 + CR - Par for Red, 70.4 / 119 / 72, at 95%, rounded once. */
const offRed = (i10: number, holes: 9 | 18) =>
  holes === 18
    ? halfUp(95 * (i10 * 119 + (704 - 720) * 113), 113_000)
    : halfUp(95 * (2 * Math.floor((i10 + 1) / 2) * 119 + (704 - 720) * 113), 226_000);

describe("a rated women's set is priced ahead of an unrated one", () => {
  it("the working is the professional's table", () => {
    expect([offRed(180, 18), offRed(50, 18), offRed(180, 9)]).toEqual([16, 3, 8]);
  });

  let cells = 0;
  const KINDS: [string, number, number, number[] | null][] = [
    ["no figures", 0, 0, null],
    ["a slope and no rating", 0, 119, null],
    ["a rating and no slope", 69, 0, null],
    ["no figures, its own card of 73", 0, 0, CARD_73],
  ];
  for (const [kind, cr, slope, pars] of KINDS)
    for (const first of [true, false])
      for (const policy of ["own", "flight"])
        for (const holes of [18, 9] as const)
          it(`a second women's set with ${kind}, ${first ? "before" : "after"} Red, "${policy}", ${holes} holes`, () => {
            const white = tee("white", "men", 71.4, 128, 0);
            const red = tee("red", "women", 70.4, 119, first ? 2 : 1);
            const unrated = tee("unrated", "women", cr, slope, first ? 1 : 2, pars);
            const ratings = teeRatingsOf(first ? [white, unrated, red] : [white, red, unrated]);
            const field = [180, 50].flatMap((i10) => [
              { id: `w${i10}`, handicap: i10 / 10, teeId: null, flightTeeId: null, gender: "F", i10 },
              { id: `m${i10}`, handicap: i10 / 10, teeId: null, flightTeeId: null, gender: "M", i10 },
            ]);
            const map = courseHandicapMap(field, ratings, "white", holes, policy, field);
            for (const i10 of [180, 50]) {
              cells++;
              const got = roundPlayingHandicap(map.exact(`w${i10}`)!, 95, map.parStrokes(`w${i10}`));
              expect(got, `index ${i10 / 10}`).toBe(offRed(i10, holes));
            }
          });

  it("CONTROL: 64 cells were walked, and with only the unrated set she stays on it, not on the men's rating", () => {
    expect(cells).toBe(64);
    const field = [{ id: "w", handicap: 18, teeId: null, flightTeeId: null, gender: "F" }];
    const map = courseHandicapMap(field, teeRatingsOf([tee("white", "men", 71.4, 128, 0), tee("unrated", "women", 0, 0, 1)]), "white", 18, "own", field);
    expect(map.exact("w")).toBe(18);
  });
});
