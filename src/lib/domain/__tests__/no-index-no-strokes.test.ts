import { describe, expect, it } from "vitest";
import { cardForStage } from "@/lib/services/course-resolution";
import { holeStrokesReceived, computeStrokeCard } from "../stroke";

/**
 * NO STROKE INDEX, NO STROKES. Every expectation is worked by hand from the Rules of Handicapping 6.2 (a playing
 * handicap is allocated one stroke per full lap of the holes, then one more on the hardest holes by stroke index),
 * never read off the code.
 */
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

describe("stroke allocation by stroke index", () => {
  it("PH 10 on SI 1..18: one stroke on each of SI 1-10, none on 11-18", () => {
    const got = SI.map((si) => holeStrokesReceived(10, si, 18));
    expect(got).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(got.reduce((a, b) => a + b, 0)).toBe(10);
  });

  it("PH 20 on 18 holes: one lap plus a second stroke on SI 1 and 2 (20 in all)", () => {
    const got = SI.map((si) => holeStrokesReceived(20, si, 18));
    expect(got[0]).toBe(2);
    expect(got[1]).toBe(2);
    expect(got[2]).toBe(1);
    expect(got.reduce((a, b) => a + b, 0)).toBe(20);
  });

  it("a scratch player gets nothing on any hole", () => {
    expect(SI.map((si) => holeStrokesReceived(0, si, 18)).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("a missing stroke index (0) receives nothing", () => {
  it("a scratch player is not given 18 strokes", () => {
    expect(Array.from({ length: 18 }, () => holeStrokesReceived(0, 0, 18)).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("PH 10 on an all-zero card is not given 18", () => {
    expect(Array.from({ length: 18 }, () => holeStrokesReceived(10, 0, 18)).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("an index that is not on the card receives nothing and NEVER throws (a screen must not crash on a card fault)", () => {
  it.each([[-1], [19], [2.5], [Number.NaN]])("18 holes, index %s", (si) => {
    expect(holeStrokesReceived(10, si, 18)).toBe(0);
  });

  it("nine holes: 9 is the last index, 10 and the `?? 18` default are not on the card", () => {
    expect(holeStrokesReceived(10, 9, 9)).toBe(1);
    expect(holeStrokesReceived(10, 10, 9)).toBe(0);
    expect(holeStrokesReceived(20, 18, 9)).toBe(0);
  });
});

/** THE SMOKE FIXTURE'S SHAPE (CI 5 Dec, 500 on 60 routes): scores past the end of a nine-hole card, through the stroke card the dashboard reads. */
describe("a stroke card whose scores outrun a nine-hole card does not throw", () => {
  it("eighteen scores against a nine-hole card: holes 10-18 read the `?? 18` default and receive nothing", () => {
    const strokes = new Array(18).fill(5);
    const card = computeStrokeCard(strokes, new Array(9).fill(4), 7, Array.from({ length: 9 }, (_, i) => i + 1));
    // Hand work (Rule 6.2, PH 7 on nine holes): one stroke on SI 1-7 of the nine = 7 strokes on holes 1-9, none after.
    expect(card.net).toBe(90 - 7);
  });
});

/**
 * THROUGH THE NINE NARROWING (`cardForStage`): a missing index must stay missing. Re-ranking nine zeros gives 1..9 in
 * hole order, which is an index nobody printed, and PH 5 would be dealt five strokes on holes 1-5.
 */
describe("a missing index stays missing through cardForStage", () => {
  const zeros18 = { name: "zz-links", pars: new Array(18).fill(4), yards: [], strokeIndex: new Array(18).fill(0) };
  const zeros9 = { name: "zz-nine", pars: new Array(9).fill(4), yards: [], strokeIndex: new Array(9).fill(0) };
  const dealt = (card: { strokeIndex: number[] }, ph: number, holes: number) =>
    card.strokeIndex.reduce((sum, si) => sum + holeStrokesReceived(ph, si, holes), 0);

  it("an 18-hole all-zero card on a nine-hole round (front and back) deals 0 strokes", () => {
    for (const nine of ["front", "back"]) {
      const card = cardForStage(zeros18, { holes: 9, nine });
      expect(card.strokeIndex).toEqual(new Array(9).fill(0));
      expect(dealt(card, 5, 9)).toBe(0);
    }
  });

  it("a nine-hole all-zero card played as eighteen (the nine twice) deals 0 strokes", () => {
    const card = cardForStage(zeros9, { holes: 18, nine: "full" });
    expect(card.pars).toHaveLength(18);
    expect(card.strokeIndex).toEqual(new Array(18).fill(0));
    expect(dealt(card, 10, 18)).toBe(0);
  });

  it("CONTROL: a real 18-hole index on a nine-hole round still deals the 5 strokes a PH of 5 is owed", () => {
    // Front nine of a card whose odd indexes sit on the front: 1,3,5,..,17 re-ranks to 1..9; PH 5 gets five holes.
    const real = { ...zeros18, strokeIndex: [1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18] };
    expect(dealt(cardForStage(real, { holes: 9, nine: "front" }), 5, 9)).toBe(5);
  });
});
