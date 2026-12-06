import { describe, it, expect } from "vitest";
import { scoredCardPar, teeParDisagrees, frozenParWords } from "../tee-par";

/**
 * GP-1a: the par a Course Handicap is worked from is the CARD's (Rules of Handicapping 6.1). Worked
 * from the cards by hand: a par-71 card of 35 and 36, a nine-hole card of 32 (the seeded away nine,
 * 64 for an eighteen), and cards nothing can be counted against.
 */
describe("scoredCardPar", () => {
  const PAR_71 = [4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4];
  const NINE_32 = [4, 3, 4, 3, 4, 4, 3, 4, 3];

  it("is the sum of the card's eighteen, whatever was typed for the tee", () => {
    expect(scoredCardPar({ pars: PAR_71 }, { par: 72 })).toBe(71);
    expect(scoredCardPar({ pars: PAR_71 }, { par: 70 })).toBe(71);
  });

  it("doubles a nine-hole card for an eighteen, as the nine is played twice", () => {
    // The seeded away course: typed 62, card 32, so 64.
    expect(scoredCardPar({ pars: NINE_32 }, { par: 62 })).toBe(64);
  });

  it("falls back to the typed par only where the card cannot be counted against", () => {
    expect(scoredCardPar(null, { par: 70 })).toBe(70);
    expect(scoredCardPar({ pars: [] }, { par: 70 })).toBe(70);
    expect(scoredCardPar({ pars: PAR_71.slice(0, 12) }, { par: 70 })).toBe(70);
    expect(scoredCardPar({ pars: PAR_71.map((p, i) => (i === 4 ? 0 : p)) }, { par: 70 })).toBe(70);
  });
});

describe("teeParDisagrees, the tee editor's warning", () => {
  it("says so when a typed par is not the card's, and never when there is no card", () => {
    expect(teeParDisagrees({ par: 72 }, { pars: new Array(18).fill(4) })).toBe(false);
    expect(teeParDisagrees({ par: 70 }, { pars: new Array(18).fill(4) })).toBe(true);
    expect(teeParDisagrees({ par: 70 }, null)).toBe(false);
  });
});

describe("frozenParWords, the committee's notice", () => {
  it("names each set whose typed par is not its card's, and says nothing was changed", () => {
    const words = frozenParWords([
      { name: "zz-White", storedPar: 72, cardPar: 71 },
      { name: "zz-Red", storedPar: 71, cardPar: 71 },
    ]);
    expect(words).toContain("Rounds whose handicaps were set earlier keep the strokes");
    expect(words).toContain("zz-White 72 (the card adds up to 71)");
    expect(words).not.toContain("zz-Red");
    expect(words).toContain("Nothing already played has been changed.");
  });

  it("is silent when every set agrees with its card", () => {
    expect(frozenParWords([{ name: "zz-White", storedPar: 71, cardPar: 71 }])).toBeNull();
    expect(frozenParWords([])).toBeNull();
  });
});
