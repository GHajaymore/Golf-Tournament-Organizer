import { describe, it, expect } from "vitest";
import {
  seedOrder,
  bracketSizeFor,
  roundLabels,
  buildBracket,
  drawBrackets,
  plateField,
  knockoutProgress,
  SEED_ORDER_8,
  type BracketView,
} from "../bracket";
import type { Player } from "../types";

const field = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, handicap: 0, seed: i + 1 }));

describe("bracket sizing", () => {
  it("rounds up to the next power of two", () => {
    expect(bracketSizeFor(5)).toBe(8);
    expect(bracketSizeFor(8)).toBe(8);
    expect(bracketSizeFor(9)).toBe(16);
    expect(bracketSizeFor(32)).toBe(32);
  });

  it("never goes below two", () => {
    // A one-player bracket is a final nobody plays; two is the floor.
    expect(bracketSizeFor(0)).toBe(2);
    expect(bracketSizeFor(1)).toBe(2);
  });
});

describe("seed order", () => {
  it("keeps the eight-player table this app has always used", () => {
    // Reflection gives the same pairs in a different order, which would redraw
    // any eight-player bracket already under way.
    expect(seedOrder(8)).toEqual(SEED_ORDER_8);
  });

  it("puts the top two seeds in opposite halves at every size", () => {
    // The whole point of a seeded draw: 1 and 2 can only meet in the final.
    for (const size of [4, 8, 16, 32]) {
      const order = seedOrder(size);
      const halfMatches = size / 4; // matches in the top half of the draw
      const matchOf = (seed: number) => Math.floor(order.indexOf(seed) / 2);
      expect(matchOf(1) < halfMatches, `size ${size}`).toBe(true);
      expect(matchOf(2) >= halfMatches, `size ${size}`).toBe(true);
    }
  });

  it("uses every seed exactly once", () => {
    for (const size of [2, 4, 8, 16, 32]) {
      const order = seedOrder(size);
      expect(order).toHaveLength(size);
      expect(new Set(order).size).toBe(size);
      expect(Math.max(...order)).toBe(size);
    }
  });

  it("pairs each seed with its complement in the opening round", () => {
    const order = seedOrder(16);
    for (let i = 0; i < order.length; i += 2) {
      expect(order[i] + order[i + 1]).toBe(17);
    }
  });
});

describe("round labels", () => {
  it("names the closing rounds properly", () => {
    expect(roundLabels(8, 8)).toEqual(["Quarter-finals", "Semi-finals", "Final"]);
    expect(roundLabels(4, 4)).toEqual(["Semi-finals", "Final"]);
    expect(roundLabels(2, 2)).toEqual(["Final"]);
  });

  it("numbers the early ones as a club does, from Round 1 (the panel, 2026-10-23)", () => {
    expect(roundLabels(32, 32)).toEqual([
      "Round 1", "Round 2", "Quarter-finals", "Semi-finals", "Final",
    ]);
    // A field that does not fill its sheet plays a preliminary round first.
    expect(roundLabels(32, 20)).toEqual([
      "Preliminary round", "Round 1", "Quarter-finals", "Semi-finals", "Final",
    ]);
  });
});

describe("brackets of any size", () => {
  it("builds a 16-player bracket, which used to be impossible", () => {
    const v = buildBracket("winners", field(16), {});
    expect(v.rounds).toHaveLength(4);
    expect(v.rounds[0].matches).toHaveLength(8);
    expect(v.rounds[3].matches).toHaveLength(1);
    expect(v.rounds[3].label).toBe("Final");
  });

  it("still builds the eight-player bracket the same way", () => {
    const v = buildBracket("winners", field(8), {});
    expect(v.rounds).toHaveLength(3);
    expect(v.rounds[0].matches[0].a.seed).toBe(1);
    expect(v.rounds[0].matches[0].b.seed).toBe(8);
  });

  it("gives byes to the unfilled seeds and advances them", () => {
    // Five players in an eight bracket: three byes, and nobody waits for a
    // match that will never be played.
    const v = buildBracket("winners", field(5), {});
    const byes = v.rounds[0].matches.filter((m) => m.winnerId !== null);
    expect(byes.length).toBeGreaterThan(0);
    for (const m of byes) {
      expect(m.a.playerId === null || m.b.playerId === null).toBe(true);
    }
  });

  it("crowns nobody until the final is decided", () => {
    expect(buildBracket("winners", field(4), {}).champion).toBeNull();
  });

  it("handles a two-player bracket as a single final", () => {
    const v = buildBracket("winners", field(2), {});
    expect(v.rounds).toHaveLength(1);
    expect(v.rounds[0].label).toBe("Final");
    expect(v.rounds[0].matches).toHaveLength(1);
  });
});

describe("how the knockout is arranged", () => {
  const q = field(8);

  it("single puts everyone in one bracket", () => {
    const d = drawBrackets(q, "single");
    expect(d.main).toHaveLength(8);
    expect(d.second).toHaveLength(0);
    expect(d.secondLabel).toBe("");
  });

  it("split draws two flights by rank", () => {
    const d = drawBrackets(q, "split");
    expect(d.main.map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4"]);
    expect(d.second.map((p) => p.id)).toEqual(["p5", "p6", "p7", "p8"]);
    /**
     * FLIGHTS, WHICH IS WHAT THIS CELL IS ALREADY CALLED.
     *
     * It pinned "Consolation" under the title "split draws two FLIGHTS by
     * rank", and the mode's own note says a split is "not a consolation:
     * nobody drops into the second bracket, they are drawn into it". The
     * title and the docstring agreed with each other; only the string
     * disagreed, and a club dividing a field by qualifying rank writes
     * flights on the sheet.
     */
    expect(d.mainLabel).toBe("Flight A");
    expect(d.secondLabel).toBe("Flight B");
  });

  it("plate keeps everyone in the main bracket", () => {
    // The difference that matters: in a plate nobody is written off before
    // they tee up — the second bracket fills from results.
    const d = drawBrackets(q, "plate");
    expect(d.main).toHaveLength(8);
    expect(d.second).toHaveLength(0);
    expect(d.secondLabel).toBe("Plate");
  });

  it("plate fills from first-round losers once they exist", () => {
    const losers = [q[4], q[5]];
    expect(drawBrackets(q, "plate", losers).second).toEqual(losers);
  });

  it("defaults to the arrangement existing tournaments already use", () => {
    /**
     * THE GUARANTEE IS THE MODE, NOT THE WORD IT PRINTS.
     *
     * This asserted `secondLabel === "Consolation"`, which is a display
     * string standing in for the thing that actually matters: a tournament
     * saved before `bracketMode` existed must keep drawing the way it always
     * did. Renaming the label to "Flight B" broke the cell while changing
     * nothing about the draw — the proxy failing where the guarantee held.
     *
     * Pinned against `split` itself, so it now fails only if the DEFAULT
     * moves, which is the thing that would re-draw somebody's knockout.
     */
    const byDefault = drawBrackets(q);
    const asSplit = drawBrackets(q, "split");
    expect(byDefault.main.map((p) => p.id)).toEqual(asSplit.main.map((p) => p.id));
    expect(byDefault.second.map((p) => p.id)).toEqual(asSplit.second.map((p) => p.id));
    expect(byDefault.secondLabel).toBe(asSplit.secondLabel);
    // And the control: `single` genuinely differs, so this cannot pass by the
    // two sides being the same whatever the default is.
    expect(drawBrackets(q, "single").second).toHaveLength(0);
  });
});

describe("how much of a knockout has been played", () => {
  /**
   * A BRACKET STAGE FILES NO `Match` ROWS — its results are `BracketWinner`
   * rows keyed by slot — so every counter that measures a round in fixtures
   * answers zero for one. The dashboard printed "Matches complete 0/0" and
   * "0% of round robin" over the seeded club's Summer Knockout on 2026-09-20,
   * which had five ties decided and its final drawn, two inches above a card
   * describing that same bracket correctly.
   *
   * Eight players, so the draw is four ties, then two, then one.
   */
  const q = field(8);

  it("counts the whole draw: eight players are seven ties (2026-09-28)", () => {
    // Ajay's call: "5 of 6 ties decided" read as one left when the second
    // semi AND the final were. A knockout of n players is n − 1 ties.
    const fresh = buildBracket("winners", q, {});
    expect(knockoutProgress(fresh)).toEqual({ decided: 0, total: 7 });
  });

  it("moves as ties are decided", () => {
    const one = buildBracket("winners", q, { "winners-0-0": "p1" });
    expect(knockoutProgress(one)).toEqual({ decided: 1, total: 7 });
  });

  it("is not finished until the final is played", () => {
    // The whole first round in reads 4 of 7 — never 4 of 4, which says done.
    const full = buildBracket("winners", q, {
      "winners-0-0": "p1",
      "winners-0-1": "p4",
      "winners-0-2": "p3",
      "winners-0-3": "p2",
    });
    expect(knockoutProgress(full)).toEqual({ decided: 4, total: 7 });
  });

  it("does not count a first-round bye, which nobody plays", () => {
    // Six players in a draw of eight: two byes, so five ties (n − 1), not seven.
    expect(knockoutProgress(buildBracket("winners", field(6), {})).total).toBe(5);
  });

  it("counts nothing in a draw nobody is in yet", () => {
    // Qualifying still on: every seat TBD. Not "0 of 3" from the later rounds.
    const undrawn = buildBracket("winners", q.map((p) => ({ ...p, id: "" }) as typeof p), {});
    const blank = { ...undrawn, rounds: undrawn.rounds.map((r) => ({ ...r, matches: r.matches.map((m) => ({ ...m, a: { ...m.a, playerId: null }, b: { ...m.b, playerId: null } })) })) };
    expect(knockoutProgress(blank)).toEqual({ decided: 0, total: 0 });
  });

  it("adds the plate's ties to the main bracket's", () => {
    // A club running a consolation is playing those ties too, and the screen
    // shows both brackets: two draws of four, three ties each.
    const a = buildBracket("winners", field(4), { "winners-0-0": "p1" });
    const b = buildBracket("consolation", field(4), {});
    expect(knockoutProgress(a, b)).toEqual({ decided: 1, total: 6 });
  });

  it("says nothing is drawn rather than dividing by zero", () => {
    const empty = buildBracket("winners", [], {});
    expect(knockoutProgress(empty)).toEqual({ decided: 0, total: 0 });
  });
});

describe("plateField: one place for each first-round tie", () => {
  const q = field(8);
  const byId = new Map(q.map((p) => [p.id, p]));

  it("reads the recorded winners rather than guessing", () => {
    const v: BracketView = buildBracket("winners", q, { "winners-0-0": "p1" });
    // Seed 1 beat seed 8, so seed 8 drops into the first place; the other three wait by name,
    // in the order of the draw sheet: 4 v 5, 3 v 6, 2 v 7.
    expect(plateField(v, byId)).toEqual([
      q[7],
      { waitingOn: "Loser of P4 v P5" },
      { waitingOn: "Loser of P3 v P6" },
      { waitingOn: "Loser of P2 v P7" },
    ]);
  });

  it("holds nobody while the round is unplayed, and nothing before there is a draw", () => {
    expect(plateField(buildBracket("winners", q, {}), byId).every((s) => "waitingOn" in s)).toBe(true);
    expect(plateField(buildBracket("winners", [], {}), byId)).toEqual([]);
  });

  it("never drops a player who advanced on a bye", () => {
    // A bye isn't a defeat, and putting that player in the plate would take
    // them out of a bracket they are still winning.
    const v = buildBracket("winners", field(5), {});
    // Five in a draw of eight: one tie, 4 v 5, and one place in the plate.
    expect(plateField(v, new Map(field(5).map((x) => [x.id, x])))).toEqual([{ waitingOn: "Loser of P4 v P5" }]);
  });
});
