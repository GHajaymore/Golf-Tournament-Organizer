import { describe, it, expect } from "vitest";
import { courseHandicapMap, playingHandicapFrom, type TeeRating } from "../domain/handicap";
import { holeStrokesReceived } from "../domain/stroke";
import { cardPoints } from "../domain/card-points";

/**
 * A NINE-HOLE STABLEFORD PLAYER WHOSE HALF INDEX LANDS ON .x5: THE POINTS, NOT ONLY THE STROKES.
 *
 * Rules of Handicapping 6.1b: over nine holes the Course Handicap is (Handicap Index / 2, ROUNDED TO
 * THE NEAREST TENTH) x Slope / 113 + (9-hole Course Rating - 9-hole par); 6.2a takes the allowance of
 * that unrounded figure and rounds once, a half upwards. The Golf Pro's ruling C2 (6 Dec 2026): the half
 * goes to the larger tenth. Only an index with an ODD count of tenths halves onto .x5, so only such a
 * player can tell the Rule from a plain half; `nine-hole-half-index-to-a-tenth.test.ts` and the matrix
 * hold the playing handicap, and this holds what a Stableford board prints from it: the points.
 *
 * THE CASE IS THE SEEDED CLUB'S TWILIGHT NINE (scripts/seed-club.mjs, an invented member), where
 * `e2e/boards-by-the-rules.spec.ts` found the board saying 14 points and its own oracle 13, on 6 Dec
 * 2026: the oracle still halved the index unrounded. Worked by hand, in decimals:
 *
 *   index 15.1, an eighteen-hole index; the Ardmore tees store eighteen-hole figures 58.6 / 96 / par 62,
 *   so the nine plays 29.3 / 96 / par 31 (the app's stated approximation where no nine-hole rating is
 *   published); the round is Stableford at 95%.
 *   half index  15.1 / 2 = 7.55, to the nearest tenth, .05 up      = 7.6   (unrounded: 7.55)
 *   course      7.6 x 96 / 113 + (29.3 - 31) = 6.4566 - 1.7         = 4.7566 (unrounded: 4.7142)
 *   allowance   4.7566 x 0.95                                       = 4.5188 -> plays 5 (unrounded: 4.4785 -> 4)
 *   strokes     one on each hole of stroke index 1 to 5 of the nine: holes 1, 3, 5, 6 and 8
 *   card        6 2 6 4 6 4 6 5 3 on pars 4 3 4 3 4 4 3 4 3
 *   net         5 2 5 4 5 3 6 4 3
 *   points      1 3 1 1 1 3 0 2 2  = 14   (off 4 the 5th is a net double bogey, 0: 13)
 */

const PARS_9 = [4, 3, 4, 3, 4, 4, 3, 4, 3];
const SI_9 = [3, 9, 1, 7, 5, 2, 8, 4, 6];
const ARDMORE: TeeRating = { courseRating: 58.6, slopeRating: 96, par: 62 };
const THRELFALL_CARD = [6, 2, 6, 4, 6, 4, 6, 5, 3];

/** The app, as a board prices one player: the field's map over nine holes, the allowance, the strokes, the points. */
function appNine(index: number, tee: TeeRating, pct: number, card: number[]) {
  const tees = new Map([["t", { ...tee, courseId: "c" }]]);
  const map = courseHandicapMap([{ id: "p", handicap: index, handicapType: "18", flightTeeId: null }], tees, "t", 9, "one");
  const plays = playingHandicapFrom(map.exact("p")!, pct);
  const shots = SI_9.map((si) => holeStrokesReceived(plays, si, 9));
  return { plays, points: cardPoints(card, PARS_9, SI_9, shots, plays, 9, "standard", { pickedUp: [], over: false }) };
}

/**
 * The Rule, in whole numbers and by another route: the half index in tenths is the NEAREST whole number
 * to tenths / 2 with a half going up (an odd count of tenths has its half on a five); the nine-hole
 * course handicap is then an exact count of 226,000ths at the allowance; strokes are dealt nine at a
 * time, one more on the holes whose index is within the remainder; points are two less the net over par.
 */
function ruleNine(indexTenths: number, tee: TeeRating, pct: number, card: number[], halfRounded = true) {
  const halfTwentieths = halfRounded ? 2 * Math.floor((indexTenths + 1) / 2) : indexTenths;
  // (half / 10) x slope / 113 + (rating / 2 - par / 2), in 2,260ths: half20ths x slope + (rating10 - 10 par) x 113.
  const n = (halfTwentieths * tee.slopeRating + (Math.round(tee.courseRating * 10) - 10 * tee.par) * 113) * pct;
  const plays = Math.floor((2 * n + 226_000) / 452_000);
  let points = 0;
  card.forEach((gross, h) => {
    const dealt = plays >= 0 ? Math.floor(plays / 9) + (SI_9[h] <= plays % 9 ? 1 : 0) : -(Math.floor(-plays / 9) + (SI_9[h] > 9 - (-plays % 9) ? 1 : 0));
    points += Math.max(0, 2 - (gross - dealt - PARS_9[h]));
  });
  return { plays, points };
}

describe("the seeded twilight nine: 15.1 at Stableford, 95%, on 58.6 / 96 / par 62 over nine", () => {
  it("plays off 5 and scores 14 points, as the hand-worked Rule gives", () => {
    expect(appNine(15.1, ARDMORE, 95, THRELFALL_CARD)).toEqual({ plays: 5, points: 14 });
    expect(ruleNine(151, ARDMORE, 95, THRELFALL_CARD)).toEqual({ plays: 5, points: 14 });
  });

  it("CONTROL: with the half index left unrounded (7.55) the same card is off 4 and 13 points, so this case can tell", () => {
    expect(ruleNine(151, ARDMORE, 95, THRELFALL_CARD, false)).toEqual({ plays: 4, points: 13 });
  });
});

describe("every index whose nine-hole half lands on .x5, at Stableford, prints the Rule's points", () => {
  const SETS: Record<string, TeeRating> = {
    ardmore: ARDMORE,
    standard: { courseRating: 71.0, slopeRating: 113, par: 72 },
    long: { courseRating: 74.8, slopeRating: 141, par: 72 },
  };
  // A card that scores on every hole at any handicap, and the seeded one.
  const CARDS = { seeded: THRELFALL_CARD, bogeys: PARS_9.map((p) => p + 1) };

  for (const [set, tee] of Object.entries(SETS)) {
    for (const pct of [95, 100]) {
      it(`${set} tees at ${pct}%: every odd tenth from 0.1 to 53.9, both cards`, () => {
        const wrong: string[] = [];
        let tells = 0;
        for (let t = 1; t <= 539; t += 2) {
          for (const [name, card] of Object.entries(CARDS)) {
            const got = appNine(t / 10, tee, pct, card);
            const want = ruleNine(t, tee, pct, card);
            if (got.plays !== want.plays || got.points !== want.points) wrong.push(`${t / 10} (${name}): ${got.plays}/${got.points}, Rule ${want.plays}/${want.points}`);
            if (ruleNine(t, tee, pct, card, false).points !== want.points) tells += 1;
          }
        }
        expect(wrong.slice(0, 10)).toEqual([]);
        // CONTROL: on every set and allowance some .x5 player scores differently with the half unrounded.
        expect(tells).toBeGreaterThan(0);
      });
    }
  }
});
