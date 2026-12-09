import { describe, it, expect } from "vitest";
import { handicapRecordFrom, pickUpsAsBlanks, type RoundForRecord } from "../domain/handicap-record";
import { feedsClubHandicap } from "../domain/handicap-feed";
import { offersPickUp, pickedUpHoles, stablefordPickUp } from "../domain/card-points";
import { stablefordPointsForHole } from "../domain/stroke";
import { courseHandicap, courseHandicapExact, NO_PAR_STROKES } from "../domain/handicap";
import { playingHandicapInRound } from "../round-allowance";

/**
 * A PICK-UP THE CARD RECORDS IS PRICED OFF THE COURSE HANDICAP IN THE CLUB HANDICAP RECORD (9 Dec 2026).
 *
 * The cell `matrix.test.ts` would carry, in its own file as the other `matrix-*.test.ts` do (that one is
 * held by several open PRs). The second reader of #1665 (SHOULD 4): the cards write a Stableford pick-up
 * as `stablefordPickUp(par, shots)` with the shots of the PLAYING handicap, after the allowance. The club
 * handicap record read that stored figure as a played score, capped at net double bogey off the COURSE
 * handicap. Index 18.0 at 95% (course 19, playing 18): a pick-up on stroke index 1 was stored 7 and counted
 * 7, where Rule 3.1b gives 8, and the differential came out 0.9 low. Always downward, one hole for each
 * stroke the allowance removes.
 *
 * Worked from the Rules, never from the code:
 *
 *   Rule 6.1   Course Handicap = Index x Slope / 113 + (Course Rating - Par), to the nearest whole number.
 *   Rule 6.2a  Playing Handicap = the allowance taken of the UNROUNDED Course Handicap, rounded once.
 *              Stableford gets no strokes for the pars (6.2b).
 *   Rule 21.1b A player who cannot score a point picks up; the card records net double bogey off the
 *              strokes the competition gives, the figure worth zero points (`stablefordPickUp`).
 *   Rule 3.1b  For handicap a hole counts at most par + 2 + the strokes received off the COURSE handicap;
 *              Rule 3.3: a hole not holed out counts that figure (row 16: a blank on a Stableford card).
 *   App. E     strokes are dealt by stroke index, one at a time round the ring.
 *   Rule 5.1   differential = (113 / Slope) x (Adjusted Gross - Course Rating), to one decimal.
 *
 * By a route the code does not take: handicaps in WHOLE NUMBERS (1130ths of a stroke for 6.1, 113000ths
 * for 6.2a), strokes DEALT one at a time (the code works them by floor and remainder), and the
 * differential in tenths by integer arithmetic. The card's recorded figure is worked by hand too; the code
 * is asked only to read it back (`pickedUpHoles`) and price the round (`handicapRecordFrom`).
 */

/** Row 16's own card (`which-rounds-feed-a-handicap.audit.test.ts`): par 72, stroke index in order, 71.0 / 125. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const CR10 = 710;
const PAR10 = 720;
const SLOPE = 125;
const TEE = { courseRating: 71.0, slopeRating: SLOPE, par: 72 };
const STABLEFORD = feedsClubHandicap({ format: "Stableford", scoringBasis: "net", entryStatus: "confirmed", country: "GB" });

/** Rule 6.1 in 1130ths of a stroke. `index10` in tenths. */
const courseN = (index10: number) => index10 * SLOPE + (CR10 - PAR10) * 113;

/** Nearest whole number of `n / d` (d > 0, n >= 0 here), or null on an exact half (not this cell's question). */
function nearest(n: number, d: number): number | null {
  const r = ((n % d) + d) % d;
  if (2 * r === d) return null;
  const below = (n - r) / d;
  return 2 * r > d ? below + 1 : below;
}

/** Appendix E, dealt by hand: one stroke at a time round the ring, hardest first. */
function dealt(strokes: number): number[] {
  const out = SI.map(() => 0);
  const ring = SI.map((si, hole) => ({ si, hole })).sort((a, b) => a.si - b.si);
  for (let k = 0; k < strokes; k += 1) out[ring[k % ring.length].hole] += 1;
  return out;
}

/** Rule 5.1 in tenths, a half up (adjusted gross above the rating in every case here). */
const differentialByHand = (adjusted: number) => Math.floor((2 * 113 * (adjusted * 10 - CR10) + SLOPE) / (2 * SLOPE)) / 10;

/** A card at par but for the holes given, as the record's caller (`memberHandicapRecord`) builds it. */
function roundFor(strokes: (number | null)[], playing: number): RoundForRecord {
  return {
    playedOn: "2026-05-01",
    strokes,
    pars: PARS,
    strokeIndex: SI,
    holes: 18,
    courseHandicap: 0, // set by the caller
    tee: TEE,
    feed: STABLEFORD,
    // What the service reads back: the card's own pick-up reading off the playing handicap.
    pickedUp: pickedUpHoles(strokes, PARS, SI, playing, 18),
  };
}

describe("the second reader's case, worked by hand: index 18.0 off 71.0 / 125, par 72, at 95%", () => {
  // Rule 6.1: 180 x 125 + (710 - 720) x 113 = 22500 - 1130 = 21370 1130ths = 18.912, so 19.
  // Rule 6.2a: 21370 x 95 = 2030150 113000ths = 17.966, so 18. (Rounded first, 19 x 0.95 = 18.05, also 18.)
  // Course 19 deals one stroke to every hole and a second to stroke index 1; playing 18 one to every hole.
  // Hole 1 (par 4, stroke index 1): the card records a pick-up as 4 + 2 + 1 = 7 (net 6, zero points);
  // Rule 3.1b with course 19: 4 + 2 + 2 = 8. Adjusted 72 - 4 + 8 = 76; (113 / 125) x 5 = 4.52, so 4.5.
  // At face value: 75, (113 / 125) x 4 = 3.616, so 3.6. The 0.9 the reader found.
  const C = nearest(courseN(180), 1130)!;
  const P = nearest(courseN(180) * 95, 113000)!;
  const recorded = [...PARS];
  recorded[0] = 7;

  it("the figures, by hand, and the code's own handicaps agree with them", () => {
    expect([C, P]).toEqual([19, 18]);
    expect(courseHandicap(18.0, TEE)).toBe(19);
    const round = { format: "Stableford", type: "Stroke Play Round", scoringBasis: "net", handicapAllowance: 95 };
    expect(
      playingHandicapInRound(round, null, { whole: 19, exact: courseHandicapExact(18.0, TEE), parStrokes: NO_PAR_STROKES }),
      "the playing handicap the record reads the card with",
    ).toBe(18);
    expect(dealt(C)[0]).toBe(2);
    expect(dealt(P)[0]).toBe(1);
    expect(stablefordPickUp(4, dealt(P)[0]), "what the card writes").toBe(7);
    expect(stablefordPointsForHole(7, 4, dealt(P)[0]), "a pick-up is worth nothing in the competition").toBe(0);
  });

  it("the record counts the recorded 7 as 8: adjusted 76, differential 4.5, not 3.6", () => {
    const round = { ...roundFor(recorded, P), courseHandicap: C };
    expect(round.pickedUp[0], "hole 1 reads as picked up").toBe(true);
    expect(round.pickedUp.filter(Boolean)).toHaveLength(1);
    const r = handicapRecordFrom([round]);
    expect(r.differentials).toEqual([differentialByHand(76)]);
    expect(r.differentials).toEqual([4.5]);
  });

  it("is priced exactly as a blank there is (one rule for a pick-up, however the card stored it)", () => {
    const blank = [...PARS] as (number | null)[];
    blank[0] = null;
    const asBlank = handicapRecordFrom([{ ...roundFor(blank, P), courseHandicap: C }]);
    const asRecorded = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C }]);
    expect(asRecorded.differentials).toEqual(asBlank.differentials);
  });

  it("a 7 on a Stroke Play card is a holed score and stands: no pick-up is read there", () => {
    expect(offersPickUp("net", "Stroke Play")).toBe(false);
    const stroke = feedsClubHandicap({ format: "Stroke Play", scoringBasis: "net", entryStatus: "confirmed", country: "GB" });
    expect(pickUpsAsBlanks(recorded, [true, ...new Array(17).fill(false)], stroke.feeds ? stroke.blankHole : "refuse-card")).toEqual(recorded);
    // 75: (113 / 125) x 4 = 3.616, so 3.6, as played.
    const r = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C, feed: stroke, pickedUp: [] }]);
    expect(r.differentials).toEqual([3.6]);
  });
});

describe("the control: at 100% the two handicaps are one, and nothing changes", () => {
  it("index 18.0 at 100%: the card records 8 on stroke index 1, the record counts 8, 4.5", () => {
    // Rule 6.2a at 100%: 18.912, so 19, the course handicap itself. Pick-up 4 + 2 + 2 = 8 = the Rule 3.1b cap.
    const C = nearest(courseN(180), 1130)!;
    const P = nearest(courseN(180) * 100, 113000)!;
    expect(P).toBe(C);
    const recorded = [...PARS];
    recorded[0] = 4 + 2 + dealt(P)[0];
    expect(recorded[0]).toBe(8);
    const asPickUp = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C }]);
    const atFace = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C, pickedUp: [] }]);
    expect(asPickUp.differentials).toEqual([4.5]);
    expect(atFace.differentials, "reading it as a pick-up changes nothing at 100%").toEqual(asPickUp.differentials);
  });
});

describe("the sweep: every tenth of an index from 0.0 to 36.0, five allowances, a pick-up on each hole", () => {
  const ALLOWANCES = [100, 95, 90, 85, 80];

  it("the record counts each recorded pick-up par + 2 + the COURSE handicap's strokes, and differs from face value on exactly C - P holes", () => {
    let walked = 0;
    let moved = 0;
    for (let index10 = 0; index10 <= 360; index10 += 1) {
      const C = nearest(courseN(index10), 1130);
      if (C === null || C < 0) continue;
      const toCourse = dealt(C);
      for (const allowance of ALLOWANCES) {
        const P = nearest(courseN(index10) * allowance, 113000);
        if (P === null || P < 0) continue;
        const toPlaying = dealt(P);
        let differs = 0;
        for (let h = 0; h < 18; h += 1) {
          const recorded = [...PARS] as (number | null)[];
          recorded[h] = PARS[h] + 2 + toPlaying[h]; // what the card writes (Rule 21.1b)
          const round = { ...roundFor(recorded, P), courseHandicap: C };
          const r = handicapRecordFrom([round]);
          const counted = PARS[h] + 2 + toCourse[h]; // Rule 3.1b, off the course handicap
          const expected = differentialByHand(72 - PARS[h] + counted);
          if (r.differentials[0] !== expected) {
            expect.fail(`index ${index10 / 10} at ${allowance}%: hole ${h + 1} (stroke index ${SI[h]}), course ${C}, playing ${P}: record ${r.differentials[0]}, Rule ${expected}`);
          }
          if (counted !== recorded[h]) differs += 1;
          walked += 1;
        }
        // One hole for each stroke the allowance removes (C - P < 18 everywhere here).
        expect(differs, `index ${index10 / 10} at ${allowance}%`).toBe(C - P);
        moved += differs;
      }
    }
    // The sweep reached the cases it is for: thousands of cards, and hundreds where face value was wrong.
    expect(walked).toBeGreaterThan(30000);
    expect(moved).toBeGreaterThan(1000);
  });
});
