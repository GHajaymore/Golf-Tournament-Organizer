import { describe, it, expect } from "vitest";
import { cardsReturned, cardsReturnedLine, notReturnedWords } from "../cards-returned";

const holes = (n: number) => JSON.stringify([...new Array(n).fill(4), ...new Array(18 - n).fill(null)]);
const field = ["a", "b", "c", "d", "e"].map((id) => ({ id, name: `zz-${id}` }));

describe("cards returned and not (B08), worked from Rule 3.3b: returned means signed", () => {
  const cards = [
    { playerId: "a", status: "approved", strokes: holes(18) },
    { playerId: "b", status: "certified", strokes: holes(18) },
    { playerId: "c", status: "entered", strokes: holes(9) },
    { playerId: "d", status: "disputed", strokes: holes(18) },
    // "e" has no card at all
  ];
  const r = cardsReturned(field, cards, new Set());

  it("a signed or accepted card is returned; a written one is not", () => {
    expect(r.returned.map((p) => p.id)).toEqual(["a", "b"]);
    expect(r.notReturned.map((p) => [p.id, p.state])).toEqual([
      ["c", "writing"],
      ["d", "disputed"],
      ["e", "none"],
    ]);
  });

  it("an empty card (every hole blank) is no card, so a half-opened card is not 'writing'", () => {
    const x = cardsReturned(field, [{ playerId: "a", status: "entered", strokes: holes(0) }], new Set());
    expect(x.notReturned.find((p) => p.id === "a")?.state).toBe("none");
  });

  it("a player marked out for the week with no hole in is in neither list; one with holes in played after all and is listed (ruling 6(a), 28 Dec 2026)", () => {
    // "e" has no card; "c" has 9 holes in. Until 28 Dec 2026 both were left out, and the count said every card was in.
    const x = cardsReturned(field, cards, new Set(["e", "c"]));
    expect([...x.returned, ...x.notReturned].map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
    expect(x.notReturned.map((p) => [p.id, p.state, p.holes])).toEqual([
      ["c", "writing", 9],
      ["d", "disputed", 18],
    ]);
  });

  it("the line counts the field and agrees with the home's 'cards in'", () => {
    expect(cardsReturnedLine(r)).toBe("2 of 5 cards returned");
  });

  it("says holes in for a card being written, from paper or phone alike", () => {
    expect(notReturnedWords(r.notReturned[0])).toBe("9 holes in, not signed or approved yet");
    expect(notReturnedWords(r.notReturned[2])).toBe("No card yet");
  });
});
