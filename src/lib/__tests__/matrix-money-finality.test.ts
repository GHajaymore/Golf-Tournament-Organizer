import { describe, it, expect } from "vitest";
import { roundMoneyIsFinal, cardsNotReturned, paysWhen, SIDE_GAME_PAYS, CARD_SIDE_GAMES } from "../domain/money-layout";
import { derivedNets, nassauNets, matchBetNets, DERIVED_KINDS, type PotCard, type Net } from "../domain/derived-games";
import type { HoleResult } from "../domain/types";

/**
 * MONEY FINALITY: "FINAL ONLY, NEVER LIVE" (foundation row M; CLAUDE.md, "Money: what may be reported while a round is live").
 *
 * The rule is asked as "can the amount still change", not "has the event happened". It has two halves, and each is tested
 * by its own route:
 *
 *   1. A pot whose amount is a share RELATIVE to the whole field (low gross, low net, birdies, eagles, twos) is withheld
 *      until the round is final. The WITNESS for why: one more hole returned changes somebody's amount. The cells below
 *      build that witness by hand for each kind, so the classification `SIDE_GAME_PAYS` is argued, not just copied.
 *   2. A bet between two sides on a match or a segment (match, Nassau) pays the moment it is decided, because nothing that
 *      is still to be played can re-decide it. The cells sweep every way the remaining holes could go and check the
 *      amount does not move.
 */

describe("roundMoneyIsFinal: every combination of holes returned and the organizer closing the round", () => {
  it("is final only when every hole has been returned or the organizer has closed the round", () => {
    for (const holeCount of [9, 18]) {
      for (let holesReturned = 0; holesReturned <= holeCount + 2; holesReturned += 1) {
        for (const roundComplete of [false, true]) {
          // By hand: final = closed, or all holes in. Nothing else makes it final.
          const expected = roundComplete || holesReturned >= holeCount;
          expect(roundMoneyIsFinal({ holesReturned, holeCount, roundComplete }), `${holesReturned}/${holeCount} closed=${roundComplete}`).toBe(expected);
        }
      }
    }
  });

  it("one hole short is not final: the 17th hole of 18 is still live", () => {
    expect(roundMoneyIsFinal({ holesReturned: 17, holeCount: 18, roundComplete: false })).toBe(false);
    expect(roundMoneyIsFinal({ holesReturned: 18, holeCount: 18, roundComplete: false })).toBe(true);
  });

  it("WA-2b: every hole in but a card only entered (Rule 3.3b(2)) is not final; closing the round still is", () => {
    expect(roundMoneyIsFinal({ holesReturned: 18, holeCount: 18, roundComplete: false, cardsNotReturned: 1 })).toBe(false);
    expect(roundMoneyIsFinal({ holesReturned: 18, holeCount: 18, roundComplete: false, cardsNotReturned: 0 })).toBe(true);
    expect(roundMoneyIsFinal({ holesReturned: 18, holeCount: 18, roundComplete: true, cardsNotReturned: 3 })).toBe(true);
    expect(cardsNotReturned([{ status: "certified" }, { status: "approved" }])).toBe(0);
    expect(cardsNotReturned([{ status: "entered" }, { status: "disputed" }, { status: "certified" }])).toBe(2);
  });

  it("a round with no holes is never final, even if marked closed (nothing was played to report)", () => {
    expect(roundMoneyIsFinal({ holesReturned: 0, holeCount: 0, roundComplete: true })).toBe(false);
    expect(roundMoneyIsFinal({ holesReturned: 5, holeCount: -1, roundComplete: false })).toBe(false);
  });
});

describe("the classification: what pays when", () => {
  it("every derived pot waits for the round to be final", () => {
    for (const kind of DERIVED_KINDS) expect(paysWhen(kind), kind).toBe("when-the-round-is-final");
    expect(paysWhen("skins")).toBe("when-the-round-is-final");
  });

  it("only the two bets between sides pay as each is decided; a contest waits for the committee to name the winner", () => {
    expect(paysWhen("nassau")).toBe("as-each-bet-is-decided");
    expect(paysWhen("match")).toBe("as-each-bet-is-decided");
    expect(paysWhen("contest")).toBe("when-a-winner-is-named");
  });

  it("a kind the app does not know pays nothing", () => {
    expect(paysWhen("jackpot")).toBeNull();
    expect(paysWhen("")).toBeNull();
    expect(paysWhen("toString")).toBeNull(); // not read off the object's prototype
  });

  it("every card side game is classified", () => {
    for (const kind of CARD_SIDE_GAMES) expect(Object.keys(SIDE_GAME_PAYS)).toContain(kind);
  });
});

describe("why the round-final pots wait: one more hole changes the amount (the witness, built by hand)", () => {
  const pars = [4, 4, 3, 5, 4, 4, 3, 4, 5];
  const entrants = ["p1", "p2"];
  const card = (playerId: string, strokes: (number | null)[], strokesReceived = 0): PotCard => ({ playerId, strokes, strokesReceived });
  const pot = (kind: (typeof DERIVED_KINDS)[number], cards: PotCard[]) => derivedNets({ kind, buyInCents: 500, entrantIds: entrants, cards, pars });
  const netOf = (n: Net[], id: string) => n.find((x) => x.playerId === id)?.netCents ?? 0;
  const par = [...pars];
  const upTo = (s: (number | null)[], n: number) => s.map((x, i) => (i < n ? x : null));

  // Each case: p1's card is fixed and complete; p2 returns the 9th hole last. Before it, p1 is the winner; after it, p2 changes the result.

  it("birdies: p1 one birdie after 8 holes takes the $10 pot; p2's birdie on the 9th makes it a split ($5 each, net nothing)", () => {
    const p1 = [3, ...par.slice(1)]; // birdie on hole 1
    const p2full = [...par.slice(0, 8), 4]; // par 5 played in 4 on the 9th: birdie
    const before = pot("birdies", [card("p1", p1), card("p2", upTo(p2full, 8))]);
    const after = pot("birdies", [card("p1", p1), card("p2", p2full)]);
    // Pot $10, one birdie to p1: p1 +$5, p2 -$5. Then two birdies, one each: $5 back to each, net 0.
    expect(netOf(before, "p1")).toBe(500);
    expect(netOf(after, "p1")).toBe(0);
  });

  it("eagles: p1's eagle (a 3 on the par-5 4th) takes the pot; p2's eagle on the 9th (a 3 on the par 5) halves it", () => {
    const p1 = [...par.slice(0, 3), 3, ...par.slice(4)];
    const p2full = [...par.slice(0, 8), 3];
    const before = pot("eagles", [card("p1", p1), card("p2", upTo(p2full, 8))]);
    const after = pot("eagles", [card("p1", p1), card("p2", p2full)]);
    expect(netOf(before, "p1")).toBe(500);
    expect(netOf(after, "p1")).toBe(0);
  });

  it("twos: p1's 2 on the 3rd takes the pot; p2's 2 on the 9th halves it", () => {
    const p1 = [...par.slice(0, 2), 2, ...par.slice(3)];
    const p2full = [...par.slice(0, 8), 2];
    const before = pot("twos", [card("p1", p1), card("p2", upTo(p2full, 8))]);
    const after = pot("twos", [card("p1", p1), card("p2", p2full)]);
    expect(netOf(before, "p1")).toBe(500);
    expect(netOf(after, "p1")).toBe(0);
  });

  it("low gross: p1 finishes on 36 and leads alone while p2 is on the 8th; p2's 9th hole gives p2 35 and the pot", () => {
    // p1 pars = 4+4+3+5+4+4+3+4+5 = 36. p2: pars on the first 8 = 31, then a 4 on the par-5 9th = 35.
    const p2full = [...par.slice(0, 8), 4];
    const before = pot("low-gross", [card("p1", par), card("p2", upTo(p2full, 8))]);
    const after = pot("low-gross", [card("p1", par), card("p2", p2full)]);
    expect(netOf(before, "p1")).toBe(500); // only the finished card is eligible
    expect(netOf(after, "p2")).toBe(500);
    expect(netOf(after, "p1")).toBe(-500);
  });

  it("low net: the same, with strokes: p2 receives 3, so 35 - 3 = 32 beats p1's 36 - 0 only once p2's card is in", () => {
    const p2full = [...par.slice(0, 8), 4];
    const before = pot("low-net", [card("p1", par), card("p2", upTo(p2full, 8), 3)]);
    const after = pot("low-net", [card("p1", par), card("p2", p2full, 3)]);
    expect(netOf(before, "p1")).toBe(500);
    expect(netOf(after, "p2")).toBe(500);
  });
});

describe("why a bet between two sides may pay when decided: nothing still to play can move it", () => {
  const h = (s: string): HoleResult[] =>
    Array.from({ length: 18 }, (_, i) => {
      const c = s[i] ?? ".";
      return c === "A" || c === "B" || c === "H" ? c : null;
    });
  const bet = (holes: HoleResult[]) => ({ matchId: "zz-m", sideA: ["a"], sideB: ["b"], holes, stakeCents: 500 });
  const netOf = (n: Net[], id: string) => n.find((x) => x.playerId === id)?.netCents ?? 0;
  const each = ["A", "B", "H", "."];
  const tails = (len: number): string[] => (len === 0 ? [""] : tails(len - 1).flatMap((t) => each.map((c) => c + t)));

  it("a Nassau front nine A has won pays A $5 however the next three holes go (the back nine and eighteen are not decided)", () => {
    // Front `AAHHHHHHH`: A 2 up, nine played. The front pays A +$5 and B -$5 on its own. Back holes 10-12 in any of the 4^3 = 64
    // states: the back has nine holes to play after at most three, so cannot be complete, and the eighteen (A 2 up + at most
    // 3 more = 5 up with 6 to play) cannot be closed out. So the only money is the front's.
    for (const t of tails(3)) {
      const n = nassauNets(bet(h("AAHHHHHHH" + t)));
      expect(netOf(n, "a"), t).toBe(500);
      expect(netOf(n, "b"), t).toBe(-500);
    }
  });

  it("a Nassau that is level or leading but undecided pays nobody", () => {
    // 5 holes in, A 3 up: the front nine has 4 to play, so 3 up is not decided, and the eighteen has 13 to play.
    expect(nassauNets(bet(h("AAAHH")))).toEqual([]);
    expect(nassauNets(bet(h("")))).toEqual([]);
  });

  it("a match bet pays only when over, and nothing played after the closeout moves it", () => {
    // Closed out 3&2: A 3 up after 16 with 2 to play. Holes 17 and 18 in all 16 ways change nothing: A +$5, B -$5.
    const closed = "AA" + "H".repeat(13) + "A";
    for (const t of tails(2)) {
      const n = matchBetNets(bet(h(closed + t)));
      expect(netOf(n, "a"), t).toBe(500);
      expect(netOf(n, "b"), t).toBe(-500);
    }
    // One hole earlier, A is 2 up with 3 to play: not over, nothing paid, whatever the three holes turn out to be.
    expect(matchBetNets(bet(h("AA" + "H".repeat(13))))).toEqual([]);
  });

  it("a Nassau's money always nets to nothing: what A wins B loses", () => {
    for (const t of tails(4)) {
      const n = nassauNets(bet(h("AAAAHHHHH" + "HHHHH" + t)));
      expect(n.reduce((a, x) => a + x.netCents, 0), t).toBe(0);
    }
  });
});
