import { describe, it, expect } from "vitest";
import { resultsCard, cardFooterWords, sideRowsForCard, fitTitle, titleWraps, type BoardForCard } from "@/lib/domain/results-card";
import { readSource } from "@/lib/__tests__/source";
import { wholePlaceCut, sharesFirstPlace } from "@/lib/domain/whole-place-cut";
import { pointsGraphic } from "@/lib/domain/report-graphics";

/**
 * The club's share card ends on a WHOLE place. A member left off a published
 * placing while a player level with them is on is never settled by list order.
 */

const board = (ranks: number[]): BoardForCard => ({
  name: "zz Club Day",
  dates: "",
  venue: "",
  roundLabel: "Round 1",
  official: true,
  rows: ranks.map((rank, i) => ({
    rank,
    name: `Player ${String.fromCharCode(65 + i)}`,
    toPar: String(rank),
    thru: "F",
    ranked: true,
  })),
});

const cardOf = (ranks: number[]) => {
  const c = resultsCard(board(ranks), "public", "zz Club");
  if (c.kind !== "standings") throw new Error("expected standings");
  return c;
};

describe("the share card ends on a whole place", () => {
  it("(a) 1,2,3,4,T5,T5,T5: four rows, three more", () => {
    const c = cardOf([1, 2, 3, 4, 5, 5, 5]);
    expect(c.rows.map((r) => r.place)).toEqual(["1", "2", "3", "4"]);
    expect(c.more).toBe(3);
  });

  it("(b) 1,2,3,T4,T4,6: the tie fits whole, five rows, one more", () => {
    const c = cardOf([1, 2, 3, 4, 4, 6]);
    expect(c.rows.map((r) => r.place)).toEqual(["1", "2", "3", "T4", "T4"]);
    expect(c.more).toBe(1);
  });

  it("(c) 1,T2 x5: one row, five more", () => {
    const c = cardOf([1, 2, 2, 2, 2, 2]);
    expect(c.rows.map((r) => r.place)).toEqual(["1"]);
    expect(c.more).toBe(5);
  });

  it("(d) six level on T1: five rows, all T1, one more (the stated exception)", () => {
    const c = cardOf([1, 1, 1, 1, 1, 1]);
    expect(c.rows.map((r) => r.place)).toEqual(["T1", "T1", "T1", "T1", "T1"]);
    expect(c.more).toBe(1);
  });

  it("(e) no tie at the cut: today's card", () => {
    const c = cardOf([1, 2, 3, 4, 5, 6, 7]);
    expect(c.rows.map((r) => r.place)).toEqual(["1", "2", "3", "4", "5"]);
    expect(c.more).toBe(2);
  });

  it("(f) the level rows' names and order never change what is drawn", () => {
    const a = cardOf([1, 2, 3, 4, 5, 5, 5]);
    const b = resultsCard(
      { ...board([1, 2, 3, 4, 5, 5, 5]), rows: board([1, 2, 3, 4, 5, 5, 5]).rows.slice().reverse().sort((x, y) => x.rank - y.rank) },
      "public",
      "zz Club",
    );
    if (b.kind !== "standings") throw new Error("expected standings");
    expect(b.rows.map((r) => r.place)).toEqual(a.rows.map((r) => r.place));
    expect(b.more).toBe(a.more);
  });

  it("(h) a private board is unchanged: nothing identifying", () => {
    const c = resultsCard(board([1, 2, 3, 4, 5, 5, 5]), "private", "zz Club");
    expect(c.kind).toBe("private");
    expect(JSON.stringify(c)).not.toContain("Player");
  });
});

describe("wholePlaceCut, the one rule", () => {
  it("cuts back, keeps a fit, and falls to max when nothing fits whole", () => {
    expect(wholePlaceCut([1, 2, 3, 4, 5, 5, 5], 5)).toBe(4);
    expect(wholePlaceCut([1, 2, 3, 4, 4, 6], 5)).toBe(5);
    expect(wholePlaceCut([1, 2, 2, 2, 2, 2], 5)).toBe(1);
    expect(wholePlaceCut([1, 1, 1, 1, 1, 1], 5)).toBe(5);
    expect(wholePlaceCut([1, 2], 5)).toBe(2);
    expect(wholePlaceCut(["1", "T2", "T2", "T2"], 3, 2)).toBe(3);
  });
});

describe("side rows go through the same cut", () => {
  it("(g) six sides, three level on 4th: the card stops at 3", () => {
    const side = (name: string, place: number) => ({ name, gross: 70, net: 68, points: 0, played: 1, toPar: 0, place });
    const rows = sideRowsForCard(
      [side("zz A", 1), side("zz B", 2), side("zz C", 3), side("zz D", 4), side("zz E", 4), side("zz F", 4)],
      "gross",
      18,
    );
    const c = resultsCard({ ...board([1]), rows }, "public", "zz Club");
    if (c.kind !== "standings") throw new Error("expected standings");
    expect(c.rows.map((r) => r.place)).toEqual(["1", "2", "3"]);
    expect(c.more).toBe(3);
  });
});

describe("the footer says the tie only when the card cannot", () => {
  it("a two-way tie, both drawn, says nothing about T1", () => {
    expect(cardFooterWords(cardOf([1, 1, 3]))).toBe("");
  });
  it("a two-way tie with players below the cut says only the field", () => {
    expect(cardFooterWords(cardOf([1, 1, 3, 4, 5, 6, 7]))).toBe("+2 more players");
  });
  it("six level on T1: the count and the field share one footer note", () => {
    expect(cardFooterWords(cardOf([1, 1, 1, 1, 1, 1, 7]))).toBe("6 level on T1 · +2 more players");
  });
  it("a tie lower down, or a clear leader, never mentions T1", () => {
    expect(cardFooterWords(cardOf([1, 2, 3, 4, 5, 5, 5]))).toBe("+3 more players");
    expect(cardFooterWords(cardOf([1, 2]))).toBe("");
  });
  it("the card draws no row of its own for it", () => {
    expect(readSource("src/app/live/[token]/opengraph-image.tsx")).not.toContain("card.levelAtFirst");
  });
});

describe("level at first: no tied leader is singled out or dropped", () => {
  it("counts every player level on T1, at any tie size", () => {
    const two = cardOf([1, 1, 3]);
    expect(two.levelAtFirst).toBe(2);
    const six = cardOf([1, 1, 1, 1, 1, 1, 7]);
    expect(six.rows).toHaveLength(5);
    expect(six.more).toBe(2);
    expect(six.levelAtFirst).toBe(6);
    expect(cardOf([1, 2, 2]).levelAtFirst).toBe(0);
  });

  it("sharesFirstPlace: every row on the first row's place, by place only", () => {
    expect(sharesFirstPlace(["T1", "T1", "3"])).toEqual([true, true, false]);
    expect(sharesFirstPlace([1, 2])).toEqual([true, false]);
    expect(sharesFirstPlace([])).toEqual([]);
  });

  it("the card's rows carry the flag: two level at first both lead; parted by countback, one", () => {
    expect(cardOf([1, 1, 3]).rows.map((r) => r.lead)).toEqual([true, true, false]);
    expect(cardOf([1, 2, 3]).rows.map((r) => r.lead)).toEqual([true, false, false]);
  });

  it("the points bars carry the flag the same way", () => {
    const b = (places: string[]) => places.map((place, i) => ({ place, name: `zz P${i}`, points: 30 - i }));
    expect(pointsGraphic(b(["T1", "T1", "3"]), true)!.rows.map((r) => r.lead)).toEqual([true, true, false]);
    expect(pointsGraphic(b(["1", "2", "3"]), true)!.rows.map((r) => r.lead)).toEqual([true, false, false]);
  });

  it("a drawn list is cut by the one rule: no plain slice of placed rows (planted control)", () => {
    const plain = /\.slice\(0, (CARD_ROWS|rowRoom|8|10)\)/;
    expect(plain.test("ranked.slice(0, CARD_ROWS)")).toBe(true); // the control: the check can refuse
    for (const f of ["src/lib/domain/results-card.ts", "src/lib/domain/report-graphics.ts"]) {
      const src = readSource(f);
      expect(src, f).toContain("wholePlaceCut(");
      expect(plain.test(src), f).toBe(false);
    }
  });

  it("emphasis is by place, never by list position, on the card and both report pictures", () => {
    const card = readSource("src/app/live/[token]/opengraph-image.tsx");
    expect(card).not.toMatch(/\bi === 0\b/);
    expect(card).toContain("r.lead");
    expect(card).not.toContain("rows[0]");
    // The count is said in the footer, through the one function that decides when (`cardFooterWords`).
    expect(card).toContain("cardFooterWords(card)");
    expect(card).not.toContain("level on T1");
    const rg = readSource("src/components/report/ReportGraphics.tsx");
    expect(rg).not.toMatch(/className=\{i === 0 \?/);
    expect(rg).toContain("r.lead");
    expect(rg).not.toContain("rows[0]");
  });
});

describe("a long event name never pushes the footer off the card", () => {
  const named = (name: string, n = 8): BoardForCard => ({ ...board(Array.from({ length: n }, (_, i) => i + 1)), name });
  const draw = (name: string) => {
    const c = resultsCard(named(name), "public", "zz Club");
    if (c.kind !== "standings") throw new Error("expected standings");
    return c;
  };

  it("a short name keeps five rows", () => {
    expect(draw("zz Summer Medal").rows).toHaveLength(5);
  });

  it("a name on two lines costs a row, and the footer still counts what is left off", () => {
    const c = draw("zz Club Championship Round 2 Summer Medal");
    expect(titleWraps(c.event, c.live)).toBe(true);
    expect(c.rows).toHaveLength(4);
    expect(c.more).toBe(4);
    expect(cardFooterWords(c)).toBe("+4 more players");
  });

  it("a name is held to two lines, cut at a word with an ellipsis", () => {
    const t = fitTitle("Larchfield Invitational Championship Trophy Weekend Finals And Presentation Dinner");
    expect(t.length).toBeLessThanOrEqual(66);
    expect(t.endsWith("…")).toBe(true);
    expect(t).not.toMatch(/ …$/);
    expect(fitTitle("Spring Medal")).toBe("Spring Medal");
  });

  it("the renderer gives the footer room and the title the full width when there is no pill", () => {
    const src = readSource("src/app/live/[token]/opengraph-image.tsx");
    expect(src.includes("flexShrink: 0")).toBe(true);
    expect(src.includes("card.live ? 780 : 1088")).toBe(true);
  });
});
