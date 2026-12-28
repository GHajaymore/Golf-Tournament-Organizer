import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RoundApproval } from "@/components/RoundApproval";
import { approvedCards, needsAttention, reviewCards, shortCardCost, type CardForReview } from "@/lib/domain/card-review";

/**
 * THE APPROVAL ROW SAYS WHAT A HOLE WITH NO SCORE COSTS (Golf rulings of 28 Dec 2026, sheet h, no. 1 and no. 5; the UX
 * Writer's signed words of the same day, section 3). Each sentence below is typed from that paper.
 *
 *   Rule 3.3c    stroke play: every hole must be holed out, so a card with a hole blank has no total.
 *   Rule 21.1    Stableford: a hole not holed out scores 0 points, and the rest of the card counts.
 *   Ruling 1     approving says "this is the card he returned", not "it is complete": the row says the cost, on an
 *                approved row too.
 *   Ruling 5     the Check cards list reads A to Z inside each group.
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
    expect(shortCardCost([7], false)).toBe("Hole 7 has no score, so this card has no total.");
    expect(shortCardCost([7, 12], false)).toBe("Holes 7 and 12 have no score, so this card has no total.");
    expect(shortCardCost([7, 12, 15], false)).toBe("Holes 7, 12 and 15 have no score, so this card has no total.");
    expect(shortCardCost([3, 7, 12, 15, 18], false)).toBe("5 holes have no score, so this card has no total.");
  });

  it("a whole card says nothing", () => {
    expect(shortCardCost([], false)).toBe("");
    expect(shortCardCost([], true)).toBe("");
  });
});

describe("the words, Stableford", () => {
  it("one hole “it counts”, more “each counts”: 0 points a hole, never 0 for the lot", () => {
    expect(shortCardCost([7], true)).toBe("Hole 7 has no score, so it counts 0 points.");
    expect(shortCardCost([7, 12], true)).toBe("Holes 7 and 12 have no score, so each counts 0 points.");
    expect(shortCardCost([7, 12, 15], true)).toBe("Holes 7, 12 and 15 have no score, so each counts 0 points.");
    expect(shortCardCost([3, 7, 12, 15, 18], true)).toBe("5 holes have no score, so each counts 0 points.");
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
  const draw = (cards: CardForReview[], o: { stableford?: boolean; firstHole?: number } = {}) =>
    text(renderToStaticMarkup(<RoundApproval stageId="s1" cards={cards} isAdmin stableford={o.stableford ?? false} firstHole={o.firstHole ?? 1} />));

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
    const page = draw([card("zz-Cy Ode", "approved", [6])], { stableford: true });
    expect(page).toContain("Hole 7 has no score, so it counts 0 points.");
    expect(page).not.toContain("no total");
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
