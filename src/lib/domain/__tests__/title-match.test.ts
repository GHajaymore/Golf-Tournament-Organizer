import { describe, expect, it } from "vitest";
import { finalNote, parseNamedPair, singleMatchIs, withTheFinal } from "../title-match";

/** Which single match is for first place, and what its result does to the table it was played from. Every answer by hand. */
const rule = (r: object | null) => singleMatchIs({ type: "Single Match Stage", singleMatchRule: r ? JSON.stringify(r) : "" });

describe("which single match is a final", () => {
  it("first against second either way round, and the winners of two rounds", () => {
    expect([rule({ kind: "seeds", a: 1, b: 2 }), rule({ kind: "seeds", a: 2, b: 1 }), rule({ kind: "stage-winners", a: "x", b: "y" })]).toEqual(["final", "final", "final"]);
  });
  it("first against fourth leads to one; third against fourth, and second against third, are not for first", () => {
    expect([rule({ kind: "seeds", a: 1, b: 4 }), rule({ kind: "seeds", a: 3, b: 4 }), rule({ kind: "seeds", a: 2, b: 3 })]).toEqual(["leads-to-one", "no", "no"]);
  });
  it("two players chosen, or no rule kept, is asked of the table; a medal is no match", () => {
    expect([rule({ kind: "named", a: "p", b: "q" }), rule(null)]).toEqual(["asks", "asks"]);
    expect(singleMatchIs({ type: "Stroke Play Round", singleMatchRule: "" })).toBe("no");
    expect([parseNamedPair(JSON.stringify({ kind: "named", a: "p", b: "q" })), parseNamedPair("")]).toEqual([["p", "q"], []]);
  });
});

describe("the table with its final read into it", () => {
  // Ann leads, Bea and Cat share second, Dan and Eve share fourth, and Fay returned no card.
  const rows = [["ann", 1], ["bea", 2], ["cat", 2], ["dan", 4], ["eve", 4], ["fay", 0]].map(([id, rank]) => ({ id: String(id), rank: Number(rank) }));
  const read = (winnerId: string, loserId: string, halved = false) =>
    withTheFinal({ rows, who: (r) => r.id, holds: (r) => r.rank > 0, winnerId, loserId, halved }).map((r) => `${r.rank} ${r.id}`);

  it("the winner is first, the beaten player second, and the rest keep their order and the places they share", () => {
    expect(read("bea", "ann")).toEqual(["1 bea", "2 ann", "3 cat", "4 dan", "4 eve", "0 fay"]);
  });
  it("a winner from lower down passes everybody between, and they close up", () => {
    expect(read("eve", "bea")).toEqual(["1 eve", "2 bea", "3 ann", "4 cat", "5 dan", "0 fay"]);
  });
  it("halved, the two share first and the next is third", () => {
    expect(read("bea", "ann", true)).toEqual(["1 ann", "1 bea", "3 cat", "4 dan", "4 eve", "0 fay"]);
  });
  it("a beaten player with no place takes none, and the next is second", () => {
    expect(read("ann", "fay")).toEqual(["1 ann", "2 bea", "2 cat", "4 dan", "4 eve", "0 fay"]);
  });
});

it("the words", () => {
  const said = (is: Parameters<typeof finalNote>[0]["is"], names: string[], how = "", completed = false) => finalNote({ is, names, how, completed });
  expect(said("won", ["Bea", "Ann"], "3&2")).toBe("Bea won the final 3&2, beating Ann.");
  expect(said("halved", ["Ann", "Bea"])).toBe("Ann and Bea halved the final, so they share first place.");
  expect(said("to-play", [])).toBe("The final is still to be won. Nobody is first until it is over.");
  expect(said("to-play", ["Ann", "Bea"], "", true)).toBe("The final, Ann v Bea, has no result, so nobody is first.");
  expect(said("vacant", ["Bea", "Ann"])).toContain("The committee decides who has the title.");
  expect(said("unsaid", ["Ann"])).toBe("Ann led after the rounds and then lost a match the committee chose. The app cannot tell what that match was for, so nobody is first.");
  expect(finalNote({ is: "unsaid", names: ["Ann"], how: "", completed: false, flight: "Flight B" })).toBe("Ann led after the rounds and then lost the final of Flight B, so nobody is first in the tournament. The committee decides who has the title.");
  expect(said("won", ["Bea", "Ann"], "in a play-off at the 19th")).toBe("Bea won the final in a play-off at the 19th, beating Ann.");
});
