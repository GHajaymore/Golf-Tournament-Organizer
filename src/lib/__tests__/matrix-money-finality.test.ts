import { describe, it, expect } from "vitest";
import {
  roundMoneyIsFinal, paysWhen, SIDE_GAME_PAYS, CARD_SIDE_GAMES, contestState, contestIsSettled, contestLine, stillToSettle,
  type ContestState,
} from "../domain/money-layout";
import { contestNets, potOf, type Contest } from "../domain/contests";
import { derivedNets, nassauNets, matchBetNets, DERIVED_KINDS, type PotCard, type Net } from "../domain/derived-games";
import type { HoleResult } from "../domain/types";
import { AS_PLAYED } from "./match-endings";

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

  it("only the two bets between sides pay as each is decided; a contest waits until it is over", () => {
    expect(paysWhen("nassau")).toBe("as-each-bet-is-decided");
    expect(paysWhen("match")).toBe("as-each-bet-is-decided");
    expect(paysWhen("contest")).toBe("when-it-is-over");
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
  const card = (playerId: string, strokes: (number | null)[], strokesReceived = 0): PotCard => ({ playerId, strokes, pickedUp: [], strokesReceived });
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
  const bet = (holes: HoleResult[]) => ({ matchId: "zz-m", sideA: ["a"], sideB: ["b"], holes, startHole: 1, ending: AS_PLAYED, stakeCents: 500 });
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

/**
 * 3. A NAMED CONTEST (closest to the pin, long drive) is neither class above: nobody's card decides it.
 *
 * THE RULE (Golf Pro R13, and the outing rule of 11 Dec 2026). A closest to the pin can change until the last group has
 * played the hole, so a name on an open round is only who is LEADING. And one nobody won is ordinary: no ball on the
 * green. No Rule of Golf says where those stakes go, so it is the Committee's to state in the Terms of the Competition
 * (Committee Procedures, 5A). The term the app states on the game from set-up: if nobody wins it, every stake goes back.
 *
 * Every row below is written out by hand from those sentences, never worked out by an expression that could share the
 * code's mistake. The real rows (the ledger, the settle-up, the report, a casual round) are held by
 * `an-unwon-contest-settles-at-the-close.audit.test.ts`.
 */
describe("a named contest: what its round closing, and its tournament completing, do to it", () => {
  // [the contest is on, its round is closed, the tournament is completed, somebody is named] => where it stands
  const ROWS: Array<[string, boolean, boolean, boolean, ContestState]> = [
    ["one round", false, false, false, "open"],
    ["one round", false, false, true, "leading"],
    ["one round", true, false, false, "nobody-won"],
    ["one round", true, false, true, "won"],
    ["one round", false, true, false, "nobody-won"],
    ["one round", false, true, true, "won"],
    ["one round", true, true, false, "nobody-won"],
    ["one round", true, true, true, "won"],
    // Across the whole tournament: no one round's close is its own, so only the tournament completing decides it.
    ["the tournament", false, false, false, "open"],
    ["the tournament", false, false, true, "leading"],
    ["the tournament", true, false, false, "open"],
    ["the tournament", true, false, true, "leading"],
    ["the tournament", false, true, false, "nobody-won"],
    ["the tournament", false, true, true, "won"],
    ["the tournament", true, true, false, "nobody-won"],
    ["the tournament", true, true, true, "won"],
  ];

  // Five entrants at $2, so a pot of $10. Bo named: Bo is up 10 - 2 = $8 and the other four are down $2 each.
  const pin = (winnerIds: string[]): Contest => ({
    id: "zz-kp", kind: "closest-pin", name: "zz Closest to the pin", buyInCents: 200, entrantIds: ["al", "bo", "cy", "di", "ed"], winnerIds,
  });
  const HAND: Record<ContestState, Array<[string, number]>> = {
    open: [],
    leading: [],
    "nobody-won": [],
    "confirm-again": [],
    won: [["al", -200], ["bo", 800], ["cy", -200], ["di", -200], ["ed", -200]],
  };
  const WAITS: Record<ContestState, boolean> = { open: true, leading: true, "nobody-won": false, won: false, "confirm-again": true };

  it.each(ROWS)("on %s, round closed %s, completed %s, somebody named %s: %s", (on, roundClosed, eventCompleted, named, stands) => {
    const c = pin(named ? ["bo"] : []);
    const state = contestState({ stageId: on === "one round" ? "r1" : "", roundClosed, eventCompleted, winnerIds: c.winnerIds, takenBack: false });
    expect(state).toBe(stands);
    // The settle-up waits for a game still open, and for no other. A game nobody won holds nothing up.
    expect(contestIsSettled(state)).toBe(!WAITS[stands]);
    // What may be reported: the figures once it is won, nothing otherwise.
    const reported = state === "won" ? contestNets(c).map((n) => [n.playerId, n.netCents]).sort() : [];
    expect(reported).toEqual(HAND[stands]);
    expect(HAND[stands].reduce((a, [, cents]) => a + cents, 0)).toBe(0);
  });

  it("a blank winner is nobody, and two names are a tie that is still only leading until the close", () => {
    const open = { stageId: "r1", roundClosed: false, eventCompleted: false, takenBack: false };
    expect(contestState({ ...open, winnerIds: [""] })).toBe("open");
    expect(contestState({ ...open, roundClosed: true, winnerIds: [""] })).toBe("nobody-won");
    expect(contestState({ ...open, winnerIds: ["al", "bo"] })).toBe("leading");
  });

  /**
   * ITS WINNER DISQUALIFIED (G3, 13 Dec 2026): the app cannot know who was second nearest. So a pot with nobody named is
   * not "nobody won it" until the Committee has said so, and it pays, charges and gives back nothing while it waits. A
   * name given since is a winner as any other; completing the tournament is the Committee saying nobody won, as for any pot.
   */
  it.each([
    ["one round", false, false, false, "confirm-again"],
    ["one round", true, false, false, "confirm-again"],
    ["the tournament", true, false, false, "confirm-again"],
    ["one round", false, false, true, "leading"],
    ["one round", true, false, true, "won"],
    ["one round", true, true, false, "nobody-won"],
    ["one round", true, true, true, "won"],
  ] as Array<[string, boolean, boolean, boolean, ContestState]>)(
    "its winner was disqualified, on %s, round closed %s, completed %s, somebody named since %s: %s",
    (on, roundClosed, eventCompleted, named, stands) => {
      const state = contestState({ stageId: on === "one round" ? "r1" : "", roundClosed, eventCompleted, winnerIds: named ? ["bo"] : [], takenBack: true });
      expect(state).toBe(stands);
      expect(contestIsSettled(state)).toBe(!WAITS[stands]);
    },
  );

  it("the card shows an amount only once it is won, and says where the stakes go before anybody plays", () => {
    const pot = `$${potOf(pin([])) / 100}.00`;
    expect(pot).toBe("$10.00");
    const line = (state: ContestState, over: Partial<{ eventWide: boolean; winnerCount: number; pot: string }> = {}) =>
      contestLine({ state, eventWide: false, winnerCount: state === "open" || state === "nobody-won" ? 0 : 1, pot, ...over });
    expect(line("open")).toBe("Still open until you close this round. Nobody is charged or paid before then. If nobody wins it, every stake goes back.");
    expect(line("open", { eventWide: true })).toContain("until you complete the tournament");
    expect(line("leading")).toBe("Leading. It is final when you close this round, and the pot is paid then.");
    expect(line("leading", { winnerCount: 2 })).toContain("Leading, tied 2 ways.");
    expect(line("nobody-won")).toBe("Nobody won it, so every stake goes back. If somebody did, name them above.");
    expect(line("won")).toBe("$10.00 to the winner.");
    expect(line("won", { winnerCount: 2 })).toBe("$10.00 split 2 ways.");
    expect(line("confirm-again")).toBe("Nobody is charged or paid until you do.");
    for (const state of ["open", "leading", "nobody-won", "confirm-again"] as const) expect(line(state), state).not.toContain("$");
    // A game with no stake in it never speaks of one.
    for (const state of ["open", "leading", "nobody-won", "won", "confirm-again"] as const) expect(line(state, { pot: "" }), state).not.toMatch(/stake|pot|paid|charged/);
  });

  it("the settle-up names what it waits for, and says nothing when nothing waits", () => {
    expect(stillToSettle([], false)).toBe("");
    expect(stillToSettle([], true)).toBe("A game with money in it is not final yet. What everybody owes can change until then.");
    expect(stillToSettle(["Long drive"], true)).toBe("Still to be decided: Long drive. What everybody owes can change until then.");
    expect(stillToSettle(["Long drive", "Closest to the pin", "Poker"], false)).toBe(
      "Still to be decided: Long drive, Closest to the pin and Poker. What everybody owes can change until then.",
    );
  });
});
