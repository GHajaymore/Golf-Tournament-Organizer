import { describe, expect, it } from "vitest";
import { teeParToStore } from "../domain/tee-par";
import { readSource } from "./source";

/**
 * A TEE'S PAR COMES FROM ITS CARD, NOT FROM A TYPED FIGURE (F3; the Golf Pro's follow-up to GP-1a).
 *
 * Rule 6.1a: Course Handicap = Index x Slope / 113 + (Course Rating - Par). Worked by hand for an invented
 * set, Course Rating 71.2, Slope 131, on a card that adds to 71, index 12.4:
 *     12.4 x 131 / 113 = 1624.4 / 113 = 14.3752
 *     par 71 (the card):      14.3752 + 0.2 = 14.5752 -> 15
 *     par 72 (the old box):   14.3752 - 0.8 = 13.5752 -> 14      one stroke short, for every player
 * The round has been priced from the card since GP-1a; what was left was a box asking for the same figure
 * again and storing whatever was typed in it, 72 by default.
 */
const PAR_71 = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 4];
const NINE_35 = [4, 4, 3, 5, 4, 4, 3, 4, 4];

it("the worked figure: the card's par gives 15, the box's 72 gave 14", () => {
  expect(PAR_71.reduce((a, b) => a + b, 0)).toBe(71);
  expect(NINE_35.reduce((a, b) => a + b, 0)).toBe(35);
  const ch = (par: number) => Math.floor((12.4 * 131) / 113 + (71.2 - par) + 0.5);
  expect([ch(71), ch(72)]).toEqual([15, 14]);
});

describe("what is stored as a set's par", () => {
  it.each([72, 70, 0, 99, Number.NaN])("with a card it is the card's sum, whatever was typed (%s)", (typed) => {
    expect(teeParToStore({ pars: PAR_71 }, typed)).toBe(71);
  });
  it("a nine-hole card is played twice: 35 is stored as 70, the eighteen every rating here is for", () => {
    expect(teeParToStore({ pars: NINE_35 }, 35)).toBe(70);
  });
  it("with no card the typed par is all there is", () => {
    expect(teeParToStore(null, 72)).toBe(72);
    expect(teeParToStore(null, 54)).toBe(54);
  });
  it("with no card a nine's par is stored for the eighteen, as its card would be", () => {
    expect(teeParToStore(null, 36)).toBe(72);
    expect(teeParToStore(null, 27)).toBe(54);
  });
});

describe("nobody is asked for a par the card already says", () => {
  it("the tee editor draws its Par box only for a course with no card", () => {
    const src = readSource("src", "components", "TeeEditor.tsx");
    expect(src).toContain("{draftCard ? (");
    expect(src, "a par of 72 nobody typed").not.toContain(", 72)");
  });
  it("naming a match's course has no Par box and no par 72 waiting in it", () => {
    const src = readSource("src", "components", "VenuePrompt.tsx");
    expect(src).not.toContain("teePar");
    expect(src).not.toMatch(/["']72["']|,\s*72\)/);
  });
});
