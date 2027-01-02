import { describe, expect, it } from "vitest";
import { skinsGamesUneven, skinsHolesUneven } from "../skins-pot";

/**
 * WHO HAS NO SCORE ON A HOLE SOMEBODY ELSE IN THE POT HAS SCORED (design of 2 Jan 2027, cure 2, step 3; Golf Pro, 2 Jan 2027).
 * Written before the build, from the ruling. It is the fact behind the question a casual round's finish press asks.
 *
 * THE RULE, from the Rules of the game and not from the function: a skin goes to the low score among those who holed out, so
 * once a round is finished a player with no score on a hole somebody else scored cannot win it. That player is SHORT on that
 * hole. A hole nobody scored is no skin for anybody and makes nobody short. Any hole of the pot's own holes counts, not only
 * the last ones. With no score anywhere in the pot, nobody is short and nobody scored.
 *
 * Holes are written here as a person counts them on an eighteen-hole card, 1 to 18; the pot's own holes are handed as the
 * places on the card they start and stop at (`scopeRange`: 0 to 18 for the whole round, 9 to 18 for the back nine).
 */
const card = (holes: string): (number | null)[] => [...holes].map((hole) => (hole === "." ? null : Number(hole)));
const WHOLE = { from: 0, to: 18 };
const after15 = "444444444444444...";

describe("skinsHolesUneven", () => {
  it("even holes: both scored the same fifteen and neither the last three: nobody is short, and somebody scored", () => {
    expect(skinsHolesUneven([{ name: "Ann", card: card(after15) }, { name: "Bea", card: card(after15) }], WHOLE)).toEqual({ short: [], nobodyScored: false });
  });

  it("Bea has no score on 16, 17 and 18 where Ann has: Bea is short on those three, and Ann is who scored them", () => {
    const uneven = skinsHolesUneven([{ name: "Ann", card: card("444444444444444444") }, { name: "Bea", card: card(after15) }], WHOLE);
    expect(uneven).toEqual({ short: [{ name: "Bea", holes: [16, 17, 18], scoredBy: ["Ann"] }], nobodyScored: false });
  });

  it("the other way round: Ann is short, and Bea is who scored them", () => {
    const uneven = skinsHolesUneven([{ name: "Ann", card: card(after15) }, { name: "Bea", card: card("444444444444444444") }], WHOLE);
    expect(uneven.short).toEqual([{ name: "Ann", holes: [16, 17, 18], scoredBy: ["Bea"] }]);
  });

  it("a blank in the middle of the round counts: the 7th alone, and not the holes nobody scored", () => {
    const uneven = skinsHolesUneven([{ name: "Ann", card: card(after15) }, { name: "Bea", card: card("444444.44444444...") }], WHOLE);
    expect(uneven.short).toEqual([{ name: "Bea", holes: [7], scoredBy: ["Ann"] }]);
  });

  it("an entrant with no score at all is short on every hole somebody else scored", () => {
    const uneven = skinsHolesUneven([{ name: "Ann", card: card("444...............") }, { name: "Bea", card: card("..................") }], WHOLE);
    expect(uneven).toEqual({ short: [{ name: "Bea", holes: [1, 2, 3], scoredBy: ["Ann"] }], nobodyScored: false });
  });

  it("an entrant whose card was never started (no holes on it at all) is short the same way", () => {
    const uneven = skinsHolesUneven([{ name: "Ann", card: card("444...............") }, { name: "Bea", card: [] }], WHOLE);
    expect(uneven.short).toEqual([{ name: "Bea", holes: [1, 2, 3], scoredBy: ["Ann"] }]);
  });

  it("nobody has a score anywhere: nobody is short, and nobody scored", () => {
    expect(skinsHolesUneven([{ name: "Ann", card: card("..................") }, { name: "Bea", card: [] }], WHOLE)).toEqual({ short: [], nobodyScored: true });
  });

  it("each short on a hole of their own: both are named, each with their own hole", () => {
    const uneven = skinsHolesUneven([{ name: "Ann", card: card("44.444444444444...") }, { name: "Bea", card: card("444444.44444444...") }], WHOLE);
    expect(uneven.short).toEqual([
      { name: "Ann", holes: [3], scoredBy: ["Bea"] },
      { name: "Bea", holes: [7], scoredBy: ["Ann"] },
    ]);
  });

  it("three in the pot: Cat is short on the 7th, and both of the others scored it", () => {
    const uneven = skinsHolesUneven(
      [{ name: "Ann", card: card("444444444444444444") }, { name: "Bea", card: card("444444444444444444") }, { name: "Cat", card: card("444444.44444444444") }],
      WHOLE,
    );
    expect(uneven).toEqual({ short: [{ name: "Cat", holes: [7], scoredBy: ["Ann", "Bea"] }], nobodyScored: false });
  });

  it("three in the pot: a hole only one of them scored leaves the other two short on it", () => {
    const uneven = skinsHolesUneven(
      [{ name: "Ann", card: card("4.................") }, { name: "Bea", card: card("..................") }, { name: "Cat", card: card("..................") }],
      WHOLE,
    );
    expect(uneven.short.map((one) => [one.name, one.holes, one.scoredBy])).toEqual([["Bea", [1], ["Ann"]], ["Cat", [1], ["Ann"]]]);
    expect(uneven.nobodyScored).toBe(false);
  });

  it("a pot on the back nine reads only its own holes: a blank on the 7th is not its business, a blank on the 16th is", () => {
    const back = { from: 9, to: 18 };
    const ann = card("444444444444444444");
    expect(skinsHolesUneven([{ name: "Ann", card: ann }, { name: "Bea", card: card("444444.44444444444") }], back).short).toEqual([]);
    expect(skinsHolesUneven([{ name: "Ann", card: ann }, { name: "Bea", card: card("444444444444444.44") }], back).short).toEqual([{ name: "Bea", holes: [16], scoredBy: ["Ann"] }]);
  });

  it("a pot on the front nine stops at the 9th: the first hole after it is not read, the last hole of it is", () => {
    const front = { from: 0, to: 9 };
    const ann = card("444444444444444444");
    expect(skinsHolesUneven([{ name: "Ann", card: ann }, { name: "Bea", card: card("444444444.44444444") }], front).short).toEqual([]);
    expect(skinsHolesUneven([{ name: "Ann", card: ann }, { name: "Bea", card: card("44444444.444444444") }], front).short).toEqual([{ name: "Bea", holes: [9], scoredBy: ["Ann"] }]);
    expect(skinsHolesUneven([{ name: "Ann", card: ann }, { name: "Bea", card: card(".44444444444444444") }], front).short).toEqual([{ name: "Bea", holes: [1], scoredBy: ["Ann"] }]);
  });

  it("scores outside the pot's own holes are not scores in it: strokes on the front nine only, and a pot on the back nine: nobody scored", () => {
    const uneven = skinsHolesUneven([{ name: "Ann", card: card("444444444.........") }, { name: "Bea", card: card("444...............") }], { from: 9, to: 18 });
    expect(uneven).toEqual({ short: [], nobodyScored: true });
  });

  it("one entrant alone in the pot, with scores: nobody else scored anything, so nobody is short", () => {
    expect(skinsHolesUneven([{ name: "Ann", card: card(after15) }], WHOLE)).toEqual({ short: [], nobodyScored: false });
  });
});

/**
 * A ROUND CAN HOLD MORE THAN ONE SKINS GAME, AND THE PRESS ASKS OF ALL OF THEM IN ONE QUESTION (main session, 2 Jan 2027).
 * Each game's answer is one of the above; the card's first hole is 1, or 10 where nine holes are played as the back nine, so
 * that a hole is named as the card on screen numbers it. Somebody short in two games is one person to the host: named once,
 * with every hole once, in the order of the card. "No skins game in this round has a score" is true only when no game has one.
 */
const game = (short: { name: string; holes: number[]; scoredBy: string[] }[], nobodyScored = false) => ({ short, nobodyScored });
const named = (uneven: { short: { name: string; holes: number[] }[] }) => uneven.short.map((one) => [one.name, one.holes]);

describe("skinsGamesUneven", () => {
  it("no games at all: nobody is short, and nothing is said about nobody scoring", () => {
    expect(skinsGamesUneven([], 1)).toEqual({ short: [], nobodyScored: false });
  });

  it("one game, passed through: the same person, the same holes, whoever scored them", () => {
    expect(skinsGamesUneven([game([{ name: "Bea", holes: [16, 17, 18], scoredBy: ["Ann"] }])], 1)).toEqual({ short: [{ name: "Bea", holes: [16, 17, 18], scoredBy: ["Ann"] }], nobodyScored: false });
  });

  it("short in two games on the same holes: named once, each hole once", () => {
    const uneven = skinsGamesUneven([game([{ name: "Bea", holes: [16, 17, 18], scoredBy: ["Ann"] }]), game([{ name: "Bea", holes: [16, 17, 18], scoredBy: ["Ann"] }])], 1);
    expect(named(uneven)).toEqual([["Bea", [16, 17, 18]]]);
    expect(uneven.short[0].scoredBy, "Ann scored them in both games and is said twice").toEqual(["Ann"]);
  });

  it("short in two games on different holes: named once, with every hole in the order of the card", () => {
    const uneven = skinsGamesUneven([game([{ name: "Bea", holes: [16, 18], scoredBy: ["Ann"] }]), game([{ name: "Bea", holes: [7, 17], scoredBy: ["Cat"] }])], 1);
    expect(named(uneven)).toEqual([["Bea", [7, 16, 17, 18]]]);
    expect([...uneven.short[0].scoredBy].sort(), "whoever scored them in either game").toEqual(["Ann", "Cat"]);
  });

  it("two people, each short in a game of their own: both are named, each with their own holes", () => {
    const uneven = skinsGamesUneven([game([{ name: "Bea", holes: [7], scoredBy: ["Ann"] }]), game([{ name: "Dot", holes: [3], scoredBy: ["Cat"] }])], 1);
    expect(named(uneven)).toEqual([["Bea", [7]], ["Dot", [3]]]);
  });

  it("no game has a score: nobody has a score in the round", () => {
    expect(skinsGamesUneven([game([], true), game([], true)], 1)).toEqual({ short: [], nobodyScored: "round" });
    expect(skinsGamesUneven([game([], true)], 1).nobodyScored, "one game, and it has no score").toBe("round");
  });

  it("one game has no score and another has: a game, never the round, whichever comes first", () => {
    expect(skinsGamesUneven([game([], true), game([])], 1).nobodyScored).toBe("game");
    expect(skinsGamesUneven([game([]), game([], true)], 1).nobodyScored).toBe("game");
    const withShort = skinsGamesUneven([game([{ name: "Bea", holes: [7], scoredBy: ["Ann"] }]), game([], true)], 1);
    expect([named(withShort), withShort.nobodyScored]).toEqual([[["Bea", [7]]], "game"]);
  });

  it("every game has a score: nothing is said about nobody scoring", () => {
    expect(skinsGamesUneven([game([]), game([])], 1).nobodyScored).toBe(false);
  });

  it("nine holes played as the back nine: the card's first hole is the 10th, so its last two places are named 17 and 18", () => {
    const uneven = skinsGamesUneven([game([{ name: "Bea", holes: [8, 9], scoredBy: ["Ann"] }])], 10);
    expect(named(uneven)).toEqual([["Bea", [17, 18]]]);
    expect(named(skinsGamesUneven([game([{ name: "Bea", holes: [1], scoredBy: ["Ann"] }])], 10)), "the first place on a back nine's card is the 10th").toEqual([["Bea", [10]]]);
    expect(named(skinsGamesUneven([game([{ name: "Bea", holes: [8, 9], scoredBy: ["Ann"] }])], 1)), "a card that starts at the 1st names its places as they are").toEqual([["Bea", [8, 9]]]);
  });
});
