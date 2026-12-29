import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RoundApproval } from "@/components/RoundApproval";
import { approvedCards, needsAttention, reviewCards, shortCardCost, type BlankHoleCost, type CardForReview } from "@/lib/domain/card-review";
import { blankHoleCostOf } from "@/lib/domain/blank-hole-cost";
import { skinsRoundClosed } from "@/lib/domain/skins";
import { blankHolePoints, MODIFIED_STABLEFORD_WORST, modifiedStablefordForHole } from "@/lib/domain/stroke";

/**
 * THE APPROVAL ROW SAYS WHAT A HOLE WITH NO SCORE COSTS (Golf rulings of 28 Dec 2026, sheet h, no. 1 and no. 5; the UX
 * Writer's signed words of the same day, section 3). Each sentence below is typed from that paper.
 *
 *   Rule 3.3c    stroke play: every hole must be holed out, so a card with a hole blank has no total.
 *   Rule 21.1    Stableford: a hole not holed out scores 0 points, and the rest of the card counts.
 *   Ruling 1     approving says "this is the card he returned", not "it is complete": the row says the cost, on an
 *                approved row too.
 *   Ruling 5     the Check cards list reads A to Z inside each group.
 *   Sheet n, 5   MODIFIED Stableford: a hole not holed out gets the worst result the table gives, a double bogey's, once
 *                no more holes are coming. The table is 8, 5, 2, 0, -1, -3, so that is 3 points OFF, not 0. The row says
 *                so before the round is closed ("once the round is closed") and, sheet n no. 6, in a closed round it
 *                ends at the figure, because the points are taken by then. The figure is printed with the true minus
 *                sign. (The code review's M1: the row said "counts 0 points" and the board went from 18 to 15.)
 *   Review L1    skins, Nassau and every round with no total to lose: a blank is an ordinary pick-up, no cost is said.
 *   Review L2    a card with no score at all is nobody's card yet (the morning after a cut): no cost is said.
 *
 * The holes are numbered as the card on the screen heads them: the 7th place on a back nine's card is hole 16
 * (10, 11, 12, 13, 14, 15, 16: counted on the fingers, not by adding).
 */
const card = (name: string, status: string, blank: number[] = [], holes = 18): CardForReview => ({
  id: name,
  playerId: name,
  playerName: name,
  status,
  strokes: Array.from({ length: holes }, (_, i) => (blank.includes(i) ? null : 4)),
  holes,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the words, stroke play", () => {
  it("one, two, three holes are named; four or more are counted", () => {
    expect(shortCardCost([7], "total", false)).toBe("Hole 7 has no score, so this card has no total.");
    expect(shortCardCost([7, 12], "total", false)).toBe("Holes 7 and 12 have no score, so this card has no total.");
    expect(shortCardCost([7, 12, 15], "total", false)).toBe("Holes 7, 12 and 15 have no score, so this card has no total.");
    expect(shortCardCost([3, 7, 12, 15, 18], "total", false)).toBe("5 holes have no score, so this card has no total.");
  });

  it("a whole card says nothing", () => {
    expect(shortCardCost([], "total", false)).toBe("");
    expect(shortCardCost([], "standard", false)).toBe("");
    expect(shortCardCost([], "modified", true)).toBe("");
  });

  it("the same words in a closed round: the card has no total before the close and after it", () => {
    expect(shortCardCost([7], "total", true)).toBe("Hole 7 has no score, so this card has no total.");
  });
});

describe("the words, Stableford", () => {
  it("one hole “it counts”, more “each counts”: 0 points a hole, never 0 for the lot", () => {
    expect(shortCardCost([7], "standard", false)).toBe("Hole 7 has no score, so it counts 0 points.");
    expect(shortCardCost([7, 12], "standard", false)).toBe("Holes 7 and 12 have no score, so each counts 0 points.");
    expect(shortCardCost([7, 12, 15], "standard", false)).toBe("Holes 7, 12 and 15 have no score, so each counts 0 points.");
    expect(shortCardCost([3, 7, 12, 15, 18], "standard", false)).toBe("5 holes have no score, so each counts 0 points.");
  });

  it("the same words in a closed round: 0 before the close and 0 after it", () => {
    expect(shortCardCost([7], "standard", true)).toBe("Hole 7 has no score, so it counts 0 points.");
    expect(shortCardCost([7, 12], "standard", true)).toBe("Holes 7 and 12 have no score, so each counts 0 points.");
  });
});

describe("the words, Modified Stableford (Golf, sheet n, no. 5 and no. 6)", () => {
  it("the figure is the table's worst, a double bogey's: 3 points off", () => {
    // Worked from the table and not from the constant: a 6 on a par 4 with no stroke is a double bogey.
    expect(modifiedStablefordForHole(6, 4, 0)).toBe(-3);
    expect(MODIFIED_STABLEFORD_WORST).toBe(-3);
  });

  it("an OPEN round: the hole may still be played, so the cost is said as what the close will take", () => {
    expect(shortCardCost([7], "modified", false)).toBe("Hole 7 has no score, so it counts −3 points once the round is closed.");
    expect(shortCardCost([7, 12], "modified", false)).toBe("Holes 7 and 12 have no score, so each counts −3 points once the round is closed.");
    expect(shortCardCost([7, 12, 15], "modified", false)).toBe("Holes 7, 12 and 15 have no score, so each counts −3 points once the round is closed.");
    expect(shortCardCost([3, 7, 12, 15, 18], "modified", false)).toBe("5 holes have no score, so each counts −3 points once the round is closed.");
  });

  it("a CLOSED round: the points are taken, so the sentence ends at the figure", () => {
    expect(shortCardCost([7], "modified", true)).toBe("Hole 7 has no score, so it counts −3 points.");
    expect(shortCardCost([7, 12], "modified", true)).toBe("Holes 7 and 12 have no score, so each counts −3 points.");
    expect(shortCardCost([3, 7, 12, 15, 18], "modified", true)).toBe("5 holes have no score, so each counts −3 points.");
  });

  it("the true minus sign, never a hyphen, and never “0 points”", () => {
    for (const over of [false, true]) {
      const said = shortCardCost([7], "modified", over);
      expect(said).toContain("−3");
      expect(said).not.toContain("-3");
      expect(said).not.toContain("0 points");
    }
  });
});

describe("the figure the row says is the figure the board takes (the pass's reading, L1)", () => {
  /**
   * TWO READERS OF ONE FIGURE: the row prints it (`shortCardCost`), the board charges it (`blankHolePoints`). If a blank were ever
   * priced apart from a double bogey, the board would follow and the row would go on saying the old figure.
   *
   * By hand, from Rule 21.1b (a hole not holed out is the worst result the form gives) and the table: albatross 8, eagle 5, birdie 2,
   * par 0, bogey 1 off, worse 3 off. The worst is 3 off. Nine birdies and eight pars, the 7th blank: 18, and once closed 18 - 3 = 15.
   */
  it("Modified, the round closed: both are 3 off, and 18 on 17 holes becomes 15", () => {
    const said = /counts −(\d+) points\.$/.exec(shortCardCost([7], "modified", true))?.[1];
    const taken = blankHolePoints("modified", true, true);
    expect({ said: -Number(said), taken }, "the row and the board price a blank hole differently").toEqual({ said: -3, taken: -3 });
    expect(9 * 2 + 8 * 0 + (taken ?? 0)).toBe(15);
  });
});

describe("a round with nothing to lose says nothing (review L1)", () => {
  it("no cost to say: no sentence, however many holes are blank", () => {
    expect(shortCardCost([7], null, false)).toBe("");
    expect(shortCardCost([3, 7, 12, 15, 18], null, true)).toBe("");
  });
});

describe("what a blank hole costs is asked of the round (blankHoleCostOf)", () => {
  it("each kind of round, by its own scoring", () => {
    const cases: [string | null, string | null, BlankHoleCost][] = [
      ["gross", "Individual Stroke Play", "total"],
      ["net", "Individual Stroke Play", "total"],
      ["stableford", "Individual Stroke Play", "standard"],
      ["net", "Stableford", "standard"],
      ["net", "Modified Stableford", "modified"],
      ["gross", "Skins", null],
      ["net", "Nassau", null],
    ];
    for (const [basis, format, want] of cases) expect(blankHoleCostOf(basis, format), `${basis} ${format}`).toBe(want);
  });
});

describe("which holes a verdict names", () => {
  it("the blank places of the card, in card order, on every verdict: a short card, an approved one, a disputed one", () => {
    const review = reviewCards([card("zz-Cy Ode", "certified", [6]), card("zz-Di Roe", "approved", [11, 6]), card("zz-Ed Moss", "disputed", [0])]);
    expect(review.exceptions.map((e) => [e.playerName, e.reason, e.missing, e.filled])).toEqual([
      ["zz-Cy Ode", "incomplete", [6], 17],
      ["zz-Di Roe", "already-approved", [6, 11], 16],
      ["zz-Ed Moss", "disputed", [0], 17],
    ]);
  });

  it("a nine-hole round is judged on nine: a card of nine whole holes misses none", () => {
    const [whole] = reviewCards([card("zz-Cy Ode", "approved", [], 9)]).exceptions;
    expect(whole.missing).toEqual([]);
    const [short] = reviewCards([card("zz-Cy Ode", "approved", [8], 9)]).exceptions;
    expect([short.missing, short.filled]).toEqual([[8], 8]);
  });
});

describe("the Check cards list reads A to Z inside each group (ruling 5)", () => {
  // Loaded in the order the cards were made: Di, Bo, Cy, Ann.
  const loaded = [card("zz-Di Roe", "approved"), card("zz-Bo Park", "entered"), card("zz-Cy Ode", "approved"), card("zz-Ann Lee", "entered")];

  it("the approved read Cy, Di; those waiting read Ann, Bo", () => {
    const review = reviewCards(loaded);
    expect(approvedCards(review).map((e) => e.playerName)).toEqual(["zz-Cy Ode", "zz-Di Roe"]);
    expect(needsAttention(review).map((e) => e.playerName)).toEqual(["zz-Ann Lee", "zz-Bo Park"]);
  });

  it("what is to be decided still comes first: a dispute before a short card before an unsigned one, whatever the names", () => {
    const review = reviewCards([card("zz-Ann Lee", "entered"), card("zz-Bo Park", "certified", [6]), card("zz-Cy Ode", "disputed")]);
    expect(needsAttention(review).map((e) => e.playerName)).toEqual(["zz-Cy Ode", "zz-Bo Park", "zz-Ann Lee"]);
  });
});

describe("the row on the screen", () => {
  const draw = (cards: CardForReview[], o: { costs?: BlankHoleCost; over?: boolean; firstHole?: number } = {}) =>
    text(renderToStaticMarkup(<RoundApproval stageId="s1" cards={cards} isAdmin costs={o.costs === undefined ? "total" : o.costs} over={o.over ?? false} firstHole={o.firstHole ?? 1} />));

  it("a card waiting with the 7th blank: “Holes missing — 17 of 18”, and under it what it costs", () => {
    const page = draw([card("zz-Cy Ode", "certified", [6])]);
    expect(page).toContain("Holes missing — 17 of 18");
    expect(page).toContain("Hole 7 has no score, so this card has no total.");
  });

  it("an APPROVED card with the 7th blank says it too, in the Approved list", () => {
    const page = draw([card("zz-Cy Ode", "approved", [6]), card("zz-Abe Roe", "approved")]);
    const approved = page.slice(page.indexOf("Approved (2)"));
    expect(approved).toContain("Hole 7 has no score, so this card has no total.");
    expect(page.split("has no score").length - 1, "a whole card was given a cost").toBe(1);
  });

  it("Stableford says points, never “no total”", () => {
    const page = draw([card("zz-Cy Ode", "approved", [6])], { costs: "standard" });
    expect(page).toContain("Hole 7 has no score, so it counts 0 points.");
    expect(page).not.toContain("no total");
  });

  it("Modified Stableford, the round OPEN, an approved card: 3 points off once the round is closed, never “0 points”", () => {
    const page = draw([card("zz-Cy Ode", "approved", [6])], { costs: "modified" });
    expect(page).toContain("Hole 7 has no score, so it counts −3 points once the round is closed.");
    expect(page).not.toContain("0 points");
    expect(page).not.toContain("no total");
  });

  it("Modified Stableford, the round CLOSED: the sentence ends at the figure", () => {
    const page = draw([card("zz-Cy Ode", "approved", [6]), card("zz-Di Roe", "certified", [6, 11])], { costs: "modified", over: true });
    expect(page).toContain("Hole 7 has no score, so it counts −3 points.");
    expect(page).toContain("Holes 7 and 12 have no score, so each counts −3 points.");
    expect(page).not.toContain("once the round is closed");
  });

  it("Modified Stableford, the tournament COMPLETED with the round never closed: over all the same, so the short sentence", () => {
    // The page hands `over` from the one rule for "is the round closed", which a completed tournament answers yes to.
    const over = skinsRoundClosed({ closedAt: null }, { status: "completed" });
    expect(over).toBe(true);
    const page = draw([card("zz-Cy Ode", "approved", [6])], { costs: "modified", over });
    expect(page).toContain("Hole 7 has no score, so it counts −3 points.");
    expect(page).not.toContain("once the round is closed");
  });

  it("skins or a Nassau (nothing to lose): the row still says “Holes missing”, and no cost under it (review L1)", () => {
    const page = draw([card("zz-Cy Ode", "certified", [6]), card("zz-Di Roe", "approved", [6])], { costs: null });
    expect(page).toContain("Holes missing — 17 of 18");
    expect(page).not.toContain("has no score");
  });

  it("a card with no score at all says no cost; the card beside it with one hole in says it (review L2)", () => {
    const blank = Array.from({ length: 18 }, (_, i) => i);
    const page = draw([card("zz-Cy Ode", "entered", blank), card("zz-Di Roe", "entered", blank.slice(1))]);
    expect(page.split("no score").length - 1, "the blank card was told what it costs").toBe(1);
    expect(page).toContain("17 holes have no score, so this card has no total.");
    expect(page).not.toContain("18 holes have no score");
  });

  it("a back nine's card heads its 7th place as hole 16", () => {
    const page = draw([card("zz-Cy Ode", "certified", [6], 9)], { firstHole: 10 });
    expect(page).toContain("Hole 16 has no score, so this card has no total.");
    expect(page).not.toContain("Hole 7 ");
  });

  it("CONTROL: every card whole, and no row says a cost", () => {
    const page = draw([card("zz-Cy Ode", "certified"), card("zz-Abe Roe", "approved"), card("zz-Bo Park", "entered")]);
    expect(page).not.toContain("has no score");
    expect(page).not.toContain("have no score");
  });

  it("the Approved list reads A to Z, whatever order the cards were made in", () => {
    const page = draw([card("zz-Di Roe", "approved"), card("zz-Cy Ode", "approved"), card("zz-Abe Roe", "approved")]);
    const approved = page.slice(page.indexOf("Approved (3)"));
    expect(approved.indexOf("zz-Abe Roe")).toBeLessThan(approved.indexOf("zz-Cy Ode"));
    expect(approved.indexOf("zz-Cy Ode")).toBeLessThan(approved.indexOf("zz-Di Roe"));
  });
});
