import { describe, it, expect } from "vitest";
import {
  adjustedGrossScore,
  netDoubleBogey,
  scoreDifferential,
  handicapRecordFrom,
  type RoundForRecord,
} from "../domain/handicap-record";
import { feedsClubHandicap, type BlankHole, type FeedAnswer } from "../domain/handicap-feed";
import { stablefordPickUp, pickedUpHoles } from "../domain/card-points";
import { stablefordPointsForHole } from "../domain/stroke";

/**
 * A PLUS HANDICAP'S NET DOUBLE BOGEY GIVES THE STROKE BACK (S9, 8 Dec 2026), ON ROW 16'S BLANK RULE.
 *
 * The cell `matrix.test.ts` would carry, in its own file as the other `matrix-*.test.ts` do (that one
 * is held by several open PRs). Worked from the Rules of Handicapping, never from the code:
 *
 *   Rule 3.1b  net double bogey = "Par of the hole + 2 strokes + any handicap stroke(s) that the
 *              player receives on that hole (or minus any handicap stroke(s) that a plus handicap
 *              player gives back on that hole)", off the Course Handicap rounded to a whole number.
 *   Row 16     (the Golf Pro's re-rule, `feedsClubHandicap`): on a Stableford or Modified Stableford
 *              card a blank is a hole picked up and counts net double bogey (Rules 3.1b, 3.3); on a
 *              Stroke Play card a blank means the card does not feed (Rule 3.2b), "incomplete".
 *              A blank is NEVER net par: that would lower the member's handicap.
 *   Rule 6.1   Course Handicap = Index x Slope / 113 + (Course Rating - Par), rounded to the nearest
 *              whole number; 6.1b halves the index for nine holes, to a tenth, .05 to the larger.
 *   App. E     strokes go by stroke index; a plus handicap gives its strokes back from the EASIEST
 *              hole first (stroke index 18, then 17, ...), a receiving one takes them from the hardest.
 *   Rule 5.1   differential = (113 / Slope) x (Adjusted Gross - Course Rating), to one decimal.
 *
 * By a route the code does not take: the Course Handicap is worked in WHOLE NUMBERS (tenths of an
 * index x slope + tenths of CR - par x 113, over 1130), and the strokes are DEALT one at a time round
 * the stroke-index ring, where the code works them by floor and remainder (`holeStrokesReceived`).
 * The cap and the blank are then read back off `adjustedGrossScore` by playing one hole badly (or
 * leaving it blank) on a card otherwise at par.
 *
 * Until this change the cap floored a plus player's strokes at nought, so a plus 2 posted 6 on a par 4
 * it gives a stroke back on where the Rule allows 5, and a Stableford pick-up there was recorded 6:
 * every plus player's suggested club handicap read higher than their cards support.
 */

/** Row 16's own card (`which-rounds-feed-a-handicap.audit.test.ts`): par 72, stroke index in order, 71.0 / 125. */
const QA_PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
const QA_SI = Array.from({ length: 18 }, (_, i) => i + 1);
const QA_TEE10 = { cr10: 710, par10: 720, slope: 125 };
const QA_TEE = { courseRating: 71.0, slopeRating: 125, par: 72 };

/** An invented zz card, par 72: odd indexes on the front, even on the back. */
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 5, 4];
const SI = [7, 11, 15, 3, 9, 1, 17, 13, 5, 8, 2, 4, 16, 12, 10, 14, 6, 18];
//            hole 6 is stroke index 1 (par 4); hole 18 is 18 (par 4);
//            hole 7 is 17 (par 3); hole 13 is 16 (par 5).
/** The same card's front nine, on its own nine-hole index (18-hole index + 1, halved). */
const NINE_PARS = PARS.slice(0, 9);
const NINE_SI = [4, 6, 8, 2, 5, 1, 9, 7, 3];

/** Invented tees: tenths of the Course Rating and of par, and the slope. */
const TEE_A = { cr10: 724, par10: 720, slope: 130 }; // 72.4 / 130, par 72
const TEE_B = { cr10: 701, par10: 720, slope: 118 }; // 70.1 / 118, par 72
const NINE_A = { cr10: 362, par10: 360, slope: 130 }; // tee A's nine: 36.2 / 130, par 36

/**
 * Rule 6.1 in whole numbers. `index10` is the index in tenths, NEGATIVE for a plus handicap (plus
 * 1.4 is -14). Null on an exact half, which is the unruled plus-rounding question (C2) and not this
 * cell's.
 */
function wholeCourseHandicap(index10: number, tee: { cr10: number; par10: number; slope: number }): number | null {
  const n = index10 * tee.slope + (tee.cr10 - tee.par10) * 113; // in 1130ths of a stroke
  const r = ((n % 1130) + 1130) % 1130;
  if (2 * r === 1130) return null;
  const below = (n - r) / 1130;
  return 2 * r > 1130 ? below + 1 : below;
}

/** Rule 6.1b: half an index in tenths, .05 to the larger number (plus 2.1 is plus 1.0). */
function nineIndex10(index10: number): number {
  return Math.ceil(index10 / 2);
}

/** Appendix E, dealt by hand: one stroke at a time round the ring. */
function dealt(courseHandicap: number, strokeIndex: readonly number[]): number[] {
  const out = strokeIndex.map(() => 0);
  const giving = courseHandicap < 0;
  const ring = strokeIndex
    .map((si, hole) => ({ si, hole }))
    .sort((a, b) => (giving ? b.si - a.si : a.si - b.si));
  for (let k = 0; k < Math.abs(courseHandicap); k += 1) out[ring[k % ring.length].hole] += giving ? -1 : 1;
  return out;
}

type Card = { pars: readonly number[]; strokeIndex: readonly number[]; holes: 9 | 18 };
const EIGHTEEN: Card = { pars: PARS, strokeIndex: SI, holes: 18 };
const NINE: Card = { pars: NINE_PARS, strokeIndex: NINE_SI, holes: 9 };
const QA_CARD: Card = { pars: QA_PARS, strokeIndex: QA_SI, holes: 18 };
const total = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** What a blank counts as, asked of the ONE rule by format (row 16), never written here. */
function blankFor(format: "Stroke Play" | "Stableford" | "Modified Stableford"): BlankHole {
  const answer = feedsClubHandicap({ format, scoringBasis: "net", entryStatus: "confirmed", country: "GB" });
  if (!answer.feeds) throw new Error(`${format} should feed`);
  return answer.blankHole;
}
const STABLEFORD_BLANK = blankFor("Stableford");

/** What `adjustedGrossScore` counts for hole `i` (0-based) when everything else is par. */
function countedOn(card: Card, courseHandicap: number, i: number, gross: number | null, blankHole: BlankHole = STABLEFORD_BLANK): number {
  const strokes = card.pars.map((p, h) => (h === i ? gross : p));
  const r = adjustedGrossScore({ strokes, pars: card.pars, strokeIndex: card.strokeIndex, holes: card.holes, courseHandicap, blankHole, pickedUp: [] });
  return r.adjusted - (total(card.pars) - card.pars[i]);
}
const capOn = (card: Card, ch: number, i: number) => countedOn(card, ch, i, 30);
/** A blank on a Stableford card: a hole picked up. */
const pickUpOn = (card: Card, ch: number, i: number) => countedOn(card, ch, i, null);

/** One card for the record, the feed asked of the rule by the round's format. */
function roundOn(
  format: "Stroke Play" | "Stableford" | "Modified Stableford",
  strokes: readonly (number | null)[],
  courseHandicap: number,
  extra: Partial<RoundForRecord> = {},
): RoundForRecord {
  const feed: FeedAnswer = feedsClubHandicap({ format, scoringBasis: "net", entryStatus: "confirmed", country: "GB" });
  return { playedOn: "", strokes, pars: QA_PARS, strokeIndex: QA_SI, holes: 18, courseHandicap, tee: QA_TEE, feed, pickedUp: [], ...extra };
}

describe("the brief's cases, on row 16's card (71.0 / 125, par 72, stroke index in order)", () => {
  // Plus 0.8: -8 x 125 + (710 - 720) x 113 = -2130 1130ths = -1.885, so plus 2 (Rule 6.1).
  // Plus 2 gives back on stroke index 18 (hole 18, par 5) and 17 (hole 17, par 4) (Appendix E).
  const PLUS = wholeCourseHandicap(-8, QA_TEE10)!;
  const HOLE_17 = 16; // 0-based: par 4, stroke index 17

  it("the figures this cell plays off, worked by hand", () => {
    expect(PLUS).toBe(-2);
    expect(dealt(PLUS, QA_SI)[HOLE_17]).toBe(-1);
    expect(QA_PARS[HOLE_17]).toBe(4);
    // The control: 18.0 x 125 + (-10) x 113 = 21370 1130ths = 18.91, so 19.
    expect(wholeCourseHandicap(180, QA_TEE10)).toBe(19);
  });

  it("a plus player's blank par 4, stroke given back, on a Stableford card counts 5: not 6, not 3", () => {
    // 4 + 2 - 1 = 5. Floored, it was 6; net par would be 3.
    expect(pickUpOn(QA_CARD, PLUS, HOLE_17)).toBe(5);
    // Adjusted 72 - 4 + 5 = 73; (113 / 125) x (73 - 71.0) = 1.808, so 1.8 (the floored 6 gave 74 and 2.7).
    const strokes = QA_PARS.map((p, i) => (i === HOLE_17 ? null : p));
    for (const format of ["Stableford", "Modified Stableford"] as const) {
      const r = handicapRecordFrom([roundOn(format, strokes, PLUS)]);
      expect(r.differentials, format).toEqual([1.8]);
      expect(r.skipped.incomplete, format).toBe(0);
    }
  });

  it("the same blank on a Stroke Play card: the card does not feed, reason 'incomplete'", () => {
    const strokes = QA_PARS.map((p, i) => (i === HOLE_17 ? null : p));
    const r = handicapRecordFrom([roundOn("Stroke Play", strokes, PLUS)]);
    expect(r.differentials).toEqual([]);
    expect(r.skipped.incomplete).toBe(1);
  });

  it("a played 9 on that hole is cut to the same 5, on either card", () => {
    const strokes = QA_PARS.map((p, i) => (i === HOLE_17 ? 9 : p));
    expect(capOn(QA_CARD, PLUS, HOLE_17)).toBe(5);
    for (const format of ["Stroke Play", "Stableford", "Modified Stableford"] as const) {
      const adj = adjustedGrossScore({ strokes, pars: QA_PARS, strokeIndex: QA_SI, holes: 18, courseHandicap: PLUS, blankHole: blankFor(format), pickedUp: [] });
      expect(adj.adjusted, format).toBe(73);
      expect(adj.cappedHoles, format).toEqual([17]);
      expect(handicapRecordFrom([roundOn(format, strokes, PLUS)]).differentials, format).toEqual([1.8]);
    }
  });

  it("control: an 18.0 (course handicap 19) leaving hole 4 blank on a Stableford card counts 7, differential 3.6", () => {
    // Hole 4: par 4, stroke index 4, one stroke received: 4 + 2 + 1 = 7. Adjusted 72 - 4 + 7 = 75;
    // (113 / 125) x (75 - 71.0) = 3.616, so 3.6 (row 16's QA case; net par gave 0.9).
    expect(pickUpOn(QA_CARD, 19, 3)).toBe(7);
    const strokes = QA_PARS.map((p, i) => (i === 3 ? null : p));
    expect(handicapRecordFrom([roundOn("Stableford", strokes, 19)]).differentials).toEqual([3.6]);
    expect(handicapRecordFrom([roundOn("Stroke Play", strokes, 19)]).skipped.incomplete).toBe(1);
  });
});

describe("a plus handicap's net double bogey is par + 2 minus the strokes given back (Rule 3.1b)", () => {
  it("the course handicaps this cell plays off, worked from the decimal index", () => {
    // Plus 1.4 off 72.4 / 130: -1.4 x 130/113 + 0.4 = -1.211, so plus 1.
    expect(wholeCourseHandicap(-14, TEE_A)).toBe(-1);
    // Plus 3.0 off the same tee: -3.0 x 130/113 + 0.4 = -3.051, so plus 3.
    expect(wholeCourseHandicap(-30, TEE_A)).toBe(-3);
    // Plus 3.0 for nine: half is plus 1.5; -1.5 x 130/113 + 0.2 = -1.526, so plus 2.
    expect(nineIndex10(-30)).toBe(-15);
    expect(wholeCourseHandicap(nineIndex10(-30), NINE_A)).toBe(-2);
    // The control figures: 12.0 off tee A is 14.2, so 14; scratch is 0.4, so 0.
    expect(wholeCourseHandicap(120, TEE_A)).toBe(14);
    expect(wholeCourseHandicap(0, TEE_A)).toBe(0);
  });

  it("plus 3, par 4: 5 on stroke index 18, 6 on stroke index 1", () => {
    const ch = -3;
    expect(capOn(EIGHTEEN, ch, 17)).toBe(5); // hole 18, par 4, SI 18: gives one back
    expect(capOn(EIGHTEEN, ch, 5)).toBe(6); // hole 6, par 4, SI 1: gives nothing back
    expect(capOn(EIGHTEEN, ch, 6)).toBe(4); // hole 7, par 3, SI 17
    expect(capOn(EIGHTEEN, ch, 12)).toBe(6); // hole 13, par 5, SI 16
    expect(capOn(EIGHTEEN, ch, 2)).toBe(5); // hole 3, par 3, SI 15: the first hole past the three
    // And the rule itself, asked directly.
    expect(netDoubleBogey(4, -1)).toBe(5);
    expect(netDoubleBogey(3, -1)).toBe(4);
  });

  it("plus 1 gives back on stroke index 18 only", () => {
    expect(capOn(EIGHTEEN, -1, 17)).toBe(5); // hole 18, par 4, SI 18
    expect(capOn(EIGHTEEN, -1, 6)).toBe(5); // hole 7, par 3, SI 17: par + 2
  });

  it("a Stableford blank is the same figure as the cap, the stroke given back included", () => {
    expect(pickUpOn(EIGHTEEN, -3, 17)).toBe(5); // hole 18, par 4, SI 18
    expect(pickUpOn(EIGHTEEN, -3, 12)).toBe(6); // hole 13, par 5, SI 16
    expect(pickUpOn(EIGHTEEN, -3, 5)).toBe(6); // hole 6, par 4, SI 1
  });

  it("a whole Stableford eighteen for plus 3.0 off 72.4 / 130: 77, not 80, and a differential of 4.0", () => {
    // Par everywhere but four holes:
    //   hole 18, par 4, SI 18   7      capped at 4 + 2 - 1 = 5              (+1)
    //   hole 7,  par 3, SI 17   5      capped at 3 + 2 - 1 = 4              (+1)
    //   hole 6,  par 4, SI 1    9      capped at 4 + 2     = 6              (+2)
    //   hole 13, par 5, SI 16   blank  picked up: 5 + 2 - 1 = 6             (+1)
    // 72 + 1 + 1 + 2 + 1 = 77. (113 / 130) x (77 - 72.4) = 519.8 / 130 = 3.998, stated 4.0.
    // The floored figures were 6, 5 (not capped), 6 and 7: 80, and 6.6.
    const strokes: (number | null)[] = [...PARS];
    strokes[17] = 7;
    strokes[6] = 5;
    strokes[5] = 9;
    strokes[12] = null;
    const tee = { courseRating: 72.4, slopeRating: 130, par: 72 };
    const r = adjustedGrossScore({ strokes, pars: PARS, strokeIndex: SI, holes: 18, courseHandicap: -3, blankHole: STABLEFORD_BLANK, pickedUp: [] });
    expect(r.adjusted).toBe(77);
    expect(r.cappedHoles).toEqual([6, 7, 18]);
    expect(r.usable).toBe(true);
    expect(scoreDifferential(r.adjusted, tee)).toBe(4.0);

    // Three such cards: lowest 1, minus 2.0 (Rule 5.2a), so a suggestion of 2.0 (the floored cards said 4.6).
    const round: RoundForRecord = {
      playedOn: "2026-05-01",
      strokes,
      pars: PARS,
      strokeIndex: SI,
      holes: 18,
      courseHandicap: -3,
      tee,
      feed: feedsClubHandicap({ format: "Stableford", scoringBasis: "net", entryStatus: "confirmed", country: "GB" }),
      pickedUp: [],
    };
    const record = handicapRecordFrom([round, { ...round, playedOn: "2026-05-08" }, { ...round, playedOn: "2026-05-15" }]);
    expect(record.differentials).toEqual([4.0, 4.0, 4.0]);
    expect(record.suggestion?.handicap).toBe(2.0);
    // The same card scored as Stroke Play: the blank keeps every one of them out.
    const stroke = { ...round, feed: feedsClubHandicap({ format: "Stroke Play", scoringBasis: "net", entryStatus: "confirmed", country: "GB" }) };
    const refused = handicapRecordFrom([stroke, stroke, stroke]);
    expect(refused.differentials).toEqual([]);
    expect(refused.skipped.incomplete).toBe(3);
  });

  it("plus 1.4 off 72.4 / 130 over eighteen: the boundary hole is not given back", () => {
    //   hole 18, par 4, SI 18   6      capped at 5                     (+1)
    //   hole 7,  par 3, SI 17   5      cap 5, not capped               (+2)
    //   hole 13, par 5, SI 16   blank  picked up: 5 + 2, nothing back  (+2)
    // 72 + 1 + 2 + 2 = 77.
    const strokes: (number | null)[] = [...PARS];
    strokes[17] = 6;
    strokes[6] = 5;
    strokes[12] = null;
    const r = adjustedGrossScore({ strokes, pars: PARS, strokeIndex: SI, holes: 18, courseHandicap: -1, blankHole: STABLEFORD_BLANK, pickedUp: [] });
    expect(r.adjusted).toBe(77);
    expect(r.cappedHoles).toEqual([18]);
  });

  it("a Stableford nine for plus 3.0 (plus 2 for nine holes): 42, not 44", () => {
    // Plus 2 gives back on nine-hole index 9 (hole 7, par 3) and 8 (hole 3, par 3).
    //   hole 7, par 3, SI 9   6      capped at 3 + 2 - 1 = 4   (+1)
    //   hole 3, par 3, SI 8   blank  picked up: 3 + 2 - 1 = 4  (+1)
    //   hole 6, par 4, SI 1   8      capped at 4 + 2     = 6   (+2)
    //   hole 8, par 4, SI 7   6      cap 6, not capped         (+2)
    // 36 + 1 + 1 + 2 + 2 = 42. The floored figures were 5, 5, 6, 6: 44.
    const strokes: (number | null)[] = [...NINE_PARS];
    strokes[6] = 6;
    strokes[2] = null;
    strokes[5] = 8;
    strokes[7] = 6;
    const r = adjustedGrossScore({ strokes, pars: NINE_PARS, strokeIndex: NINE_SI, holes: 9, courseHandicap: -2, blankHole: STABLEFORD_BLANK, pickedUp: [] });
    expect(r.adjusted).toBe(42);
    expect(r.cappedHoles).toEqual([6, 7]);
    expect(r.usable).toBe(true);
    expect(capOn(NINE, -2, 6)).toBe(4);
    expect(capOn(NINE, -2, 7)).toBe(6);
    expect(pickUpOn(NINE, -2, 2)).toBe(4);
  });
});

describe("a plus player's Stableford pick-up is the same net double bogey (Rules of Golf 21.1b, RoH 3.1b)", () => {
  it("playing plus 3, par 4, SI 18: the pick-up is 5, not 6", () => {
    // Plus 3 gives a stroke back on SI 18, so net double bogey there is 4 + 2 - 1 = 5.
    // A 5 is net 6, a double bogey: 0 points. A 4 is net 5, a bogey: 1 point. So 5 is
    // the lowest score that earns nothing, which is what a pick-up records.
    expect(stablefordPickUp(4, -1)).toBe(5);
    expect(stablefordPointsForHole(5, 4, -1)).toBe(0);
    expect(stablefordPointsForHole(4, 4, -1)).toBe(1);
    // The same function the handicap cap is: one rule, not two copies of it.
    expect(stablefordPickUp(4, -1)).toBe(netDoubleBogey(4, -1));
    expect(stablefordPickUp(3, -1)).toBe(4);
    expect(stablefordPickUp(4, 0)).toBe(6);
    expect(stablefordPickUp(4, 1)).toBe(7);
  });

  it("skins and the record read the plus player's pick-ups back where the card wrote them", () => {
    // `pickedUpHoles` is what skins (`skins-pot.ts`) and the handicap record read on a card with nothing said.
    // Playing plus 3 on the zz card, par everywhere but:
    //   hole 18, par 4, SI 18   5   the pick-up (4 + 2 - 1)            picked up
    //   hole 6,  par 4, SI 1    6   the pick-up (4 + 2, nothing back)  picked up
    //   hole 7,  par 3, SI 17   5   one over the pick-up of 4          an ordinary 5
    const strokes: (number | null)[] = [...PARS];
    strokes[17] = 5;
    strokes[5] = 6;
    strokes[6] = 5;
    const up = pickedUpHoles(strokes, PARS, SI, -3, 18, [], "standard");
    expect(up.map((u, i) => (u ? i + 1 : 0)).filter(Boolean)).toEqual([6, 18]);
  });

  it("the card's recorded pick-up, read back by the record, is the hole's own net double bogey", () => {
    // A plus 2 on row 16's card picks up on hole 17 (par 4, SI 17): the card records 5 and the
    // record counts the 5 as played, the same 73 and 1.8 as the blank.
    const PLUS = wholeCourseHandicap(-8, QA_TEE10)!;
    const strokes = QA_PARS.map((p, i) => (i === 16 ? stablefordPickUp(4, dealt(PLUS, QA_SI)[16]) : p));
    expect(strokes[16]).toBe(5);
    expect(handicapRecordFrom([roundOn("Stableford", strokes, PLUS)]).differentials).toEqual([1.8]);
  });
});

describe("control: a scratch player and a receiving one score as before", () => {
  it("scratch and 14 on the same Stableford card as the plus 3", () => {
    const strokes: (number | null)[] = [...PARS];
    strokes[17] = 7;
    strokes[6] = 5;
    strokes[5] = 9;
    strokes[12] = null;
    const card = { strokes, pars: PARS, strokeIndex: SI, holes: 18 as const, blankHole: STABLEFORD_BLANK, pickedUp: [] };
    // Scratch: caps 6, 5, 6 and the blank par 5 picked up at 7: 72 + 2 + 2 + 2 + 2 = 80.
    expect(adjustedGrossScore({ ...card, courseHandicap: 0 }).adjusted).toBe(80);
    // 14 receives on SI 1-14 only: hole 6 (SI 1) capped at 7; holes 18, 7, 13 (SI 18, 17, 16) as scratch.
    // 72 + 2 + 2 + 3 + 2 = 81.
    expect(adjustedGrossScore({ ...card, courseHandicap: 14 }).adjusted).toBe(81);
    expect(capOn(EIGHTEEN, 14, 5)).toBe(7);
    expect(pickUpOn(EIGHTEEN, 14, 5)).toBe(7);
    expect(pickUpOn(EIGHTEEN, 0, 17)).toBe(6);
    expect(netDoubleBogey(4, 0)).toBe(6);
    expect(netDoubleBogey(4, 1)).toBe(7);
  });
});

describe("every tenth of an index, both ways, matches the strokes dealt by hand", () => {
  const sweep = (
    card: Card,
    tee: { cr10: number; par10: number; slope: number },
    indexes10: number[],
    forNine: boolean,
  ) => {
    let checked = 0;
    let givenBack = 0;
    const wrong: string[] = [];
    for (const i10 of indexes10) {
      const ch = wholeCourseHandicap(forNine ? nineIndex10(i10) : i10, tee);
      if (ch === null) continue; // an exact half: C2, unruled
      const strokes = dealt(ch, card.strokeIndex);
      card.pars.forEach((par, h) => {
        checked += 1;
        if (strokes[h] < 0) givenBack += 1;
        const want = par + 2 + strokes[h];
        const cap = capOn(card, ch, h);
        const pickUp = pickUpOn(card, ch, h);
        const recorded = stablefordPickUp(par, strokes[h]);
        if (cap !== want || pickUp !== want || recorded !== want) {
          wrong.push(`index ${i10 / 10}, CH ${ch}, hole ${h + 1}: cap ${cap}, blank ${pickUp}, pick-up ${recorded}; want ${want}`);
        }
      });
    }
    return { checked, givenBack, wrong };
  };
  const plus = Array.from({ length: 50 }, (_, k) => -(k + 1)); // plus 0.1 to plus 5.0
  const receiving = Array.from({ length: 301 }, (_, k) => k); // 0.0 to 30.0

  it("eighteen holes, plus 0.1 to plus 5.0, on three tees", () => {
    for (const tee of [TEE_A, TEE_B, QA_TEE10]) {
      for (const card of [EIGHTEEN, QA_CARD]) {
        const r = sweep(card, tee, plus, false);
        expect(r.wrong).toEqual([]);
        expect(r.checked).toBeGreaterThan(40 * 18); // the sweep ran
        expect(r.givenBack).toBeGreaterThan(50); // and it reached holes a stroke is given back on
      }
    }
  });

  it("nine holes, plus 0.1 to plus 5.0", () => {
    const r = sweep(NINE, NINE_A, plus, true);
    expect(r.wrong).toEqual([]);
    expect(r.givenBack).toBeGreaterThan(30);
  });

  it("control: 0.0 to 30.0 receiving, eighteen holes", () => {
    const r = sweep(EIGHTEEN, TEE_A, receiving, false);
    expect(r.wrong).toEqual([]);
    expect(r.givenBack).toBe(0);
    expect(r.checked).toBeGreaterThan(250 * 18);
  });
});
