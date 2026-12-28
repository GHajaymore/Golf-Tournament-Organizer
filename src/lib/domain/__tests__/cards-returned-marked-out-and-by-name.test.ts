import { describe, it, expect } from "vitest";
import { cardsReturned, cardsReturnedLine } from "../cards-returned";

/**
 * WHO IS COUNTED AND IN WHAT ORDER, IN THE LIST OF CARDS RETURNED (Golf rulings of 28 Dec 2026, sheet h, no. 5 and
 * no. 6(a)). HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 28 Dec 2026). 6(b), the player who missed the cut, is
 * left out here: Golf is asked again.
 *
 * 6(a): a player marked out for the week who has holes in "played after all, and closing counts his holes". He is
 * owed a card like anybody who played, so he is listed and counted; "or the count says all in while the question names
 * him". Marked out with no holes, he stays out of both lists.
 *   Golf's row: a week of 12, one marked out with 5 holes in: "11 of 12 cards returned", and he is named.
 *               Marked out, no holes: "11 of 11", nobody.
 *
 * 5: "She looks for a name in a pile; nobody knows the order cards were made. As the name is shown, A to Z. The same in
 * the Check cards list."
 *
 * THE FAULT ON LIVE (be168953d): anybody marked out is skipped whatever his card holds, and each list is in the order
 * the field was handed in.
 */
const holes = (n: number) => JSON.stringify([...new Array(n).fill(4), ...new Array(18 - n).fill(null)]);
/** A week of twelve; the twelfth is the one marked out. */
const TWELVE = Array.from({ length: 12 }, (_, i) => ({ id: `p${i + 1}`, name: `zz-Player ${String(i + 1).padStart(2, "0")}` }));
const ELEVEN_RETURNED = TWELVE.slice(0, 11).map((p) => ({ playerId: p.id, status: "certified", strokes: holes(18) }));
const OUT = new Set(["p12"]);

describe("a player marked out for the week (28h no. 6a)", () => {
  it("RED UNTIL CURED: marked out with 5 holes in, he is listed as not returned and counted: “11 of 12 cards returned”", () => {
    const r = cardsReturned(TWELVE, [...ELEVEN_RETURNED, { playerId: "p12", status: "entered", strokes: holes(5) }], OUT);
    expect(cardsReturnedLine(r), "the count said every card was in while his five holes wait").toBe("11 of 12 cards returned");
    expect(r.notReturned.map((p) => [p.id, p.state, p.holes])).toEqual([["p12", "writing", 5]]);
  });

  it("CONTROL (green today): marked out with no holes, he is in neither list: “11 of 11 cards returned”", () => {
    const r = cardsReturned(TWELVE, ELEVEN_RETURNED, OUT);
    expect(cardsReturnedLine(r)).toBe("11 of 11 cards returned");
    expect([...r.returned, ...r.notReturned].some((p) => p.id === "p12")).toBe(false);
  });

  it("CONTROL (green today): marked out with a card opened and every hole blank, he is in neither list", () => {
    const r = cardsReturned(TWELVE, [...ELEVEN_RETURNED, { playerId: "p12", status: "entered", strokes: holes(0) }], OUT);
    expect(cardsReturnedLine(r)).toBe("11 of 11 cards returned");
  });

  it("CONTROL (green today): not marked out, with 5 holes in: “11 of 12 cards returned”", () => {
    const r = cardsReturned(TWELVE, [...ELEVEN_RETURNED, { playerId: "p12", status: "entered", strokes: holes(5) }], new Set());
    expect(cardsReturnedLine(r)).toBe("11 of 12 cards returned");
  });
});

describe("each list is by name, A to Z (28h no. 5)", () => {
  // The field as it was entered: Bo before Ann, Di before Cy.
  const field = [
    { id: "bo", name: "zz-Bo Park" },
    { id: "ann", name: "zz-Ann Lee" },
    { id: "di", name: "zz-Di Roe" },
    { id: "cy", name: "zz-Cy Ode" },
  ];
  const cards = [
    { playerId: "bo", status: "entered", strokes: holes(18) },
    { playerId: "ann", status: "entered", strokes: holes(18) },
    { playerId: "di", status: "certified", strokes: holes(18) },
    { playerId: "cy", status: "certified", strokes: holes(18) },
  ];

  it("RED UNTIL CURED: Bo entered before Ann and Di before Cy: the cards not returned read Ann, Bo and the cards returned Cy, Di", () => {
    const r = cardsReturned(field, cards, new Set());
    expect(r.notReturned.map((p) => p.name), "the list came in the order the field was entered").toEqual(["zz-Ann Lee", "zz-Bo Park"]);
    expect(r.returned.map((p) => p.name)).toEqual(["zz-Cy Ode", "zz-Di Roe"]);
  });

  it("CONTROL (green today): a field entered A to Z stays A to Z, and nobody moves between the lists", () => {
    const sorted = [field[1], field[0], field[3], field[2]];
    const r = cardsReturned(sorted, cards, new Set());
    expect(r.notReturned.map((p) => p.name)).toEqual(["zz-Ann Lee", "zz-Bo Park"]);
    expect(r.returned.map((p) => p.name)).toEqual(["zz-Cy Ode", "zz-Di Roe"]);
  });
});
