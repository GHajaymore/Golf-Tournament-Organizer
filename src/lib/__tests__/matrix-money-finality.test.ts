import { describe, it, expect } from "vitest";
import { roundMoneyIsFinal, paysWhen, SIDE_GAME_PAYS, CARD_SIDE_GAMES } from "../domain/money-layout";
import { derivedNets, nassauNets, matchBetNets, DERIVED_KINDS, type PotCard, type Net } from "../domain/derived-games";
import type { HoleResult } from "../domain/types";
import * as moneyLayout from "../domain/money-layout";
import { contestNets, type Contest } from "../domain/contests";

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

/**
 * 3. A NAMED CONTEST (closest to the pin, long drive, the evening's poker) is neither class above. Nobody's card decides it:
 *    the committee names the winner. So "every hole is in" proves nothing about it, and a winner ticked mid-round is not a
 *    result either.
 *
 * THE RULE (Golf Pro R13, golf money rulings 8 Dec, section 6; GPL S16.5): a closest to the pin can change until the LAST
 * group has played the hole (the afternoon wave beats the morning leader), and a named winner can still be changed by the
 * committee (a ball found off the green, a measurement query). So:
 *
 *   a contest on ONE round        final when THAT round is closed and a winner is named
 *   a contest on the whole event  final at the tournament's Completed (stageId "", the outing's contest)
 *   the tournament Completed      the result is official, so every contest with a winner is final
 *   before that                   "Leading: <name>", and NO amount owed or won
 *
 * FINDING contest-live-8dec (QA Director, 8 Dec, confirmed, go-live blocker): on main a contest pays the moment a winner is
 * ticked (`contestNets` asks only "is there a winner"; `gameNets` adds it with no finality gate). Main has no answer to
 * "is this contest final" at all, so every row below that asks it is `it.fails` until PR 2c ("contest final at the sink")
 * gives one; PR 2c turns each `it.fails` into `it`.
 *
 * THE CONTRACT these rows hold PR 2c to: a pure `contestMoneyIsFinal({ stageId, roundClosed, eventCompleted, winnerIds })`
 * exported from `domain/money-layout.ts`, beside `roundMoneyIsFinal`. If PR 2c names it otherwise, change CONTEST_FINAL_NAME
 * and nothing else. The real rows (gameNets, yourCents, the ledger, the report, a casual round) are held by
 * `a-contest-pays-only-when-final.audit.test.ts`.
 *
 * Each row's answer is read off R13's sentences above and written out as a literal, never computed by an expression that
 * could share the fix's mistake.
 */
describe("a named contest: final when its round is closed or the tournament Completed, and a winner named (R13)", () => {
  const CONTEST_FINAL_NAME = "contestMoneyIsFinal";
  type ContestState = { stageId: string; roundClosed: boolean; eventCompleted: boolean; winnerIds: readonly string[] };
  const contestMoneyIsFinal = (s: ContestState): boolean => {
    const fn = (moneyLayout as Record<string, unknown>)[CONTEST_FINAL_NAME];
    if (typeof fn !== "function") throw new Error(`FINDING contest-live-8dec: main has no ${CONTEST_FINAL_NAME}; a contest has no "final"`);
    return (fn as (s: ContestState) => boolean)(s);
  };

  // Four entrants at $10 each, Ann named. Worked by hand: the pot is 4 x $10 = $40; Ann takes it, so Ann is up $40 - $10 = $30
  // and each of the other three is down their $10. 30 - 10 - 10 - 10 = 0.
  const kp: Contest = { id: "zz-kp7", kind: "closest-pin", name: "zz Closest to the pin, 7th", buyInCents: 1000, entrantIds: ["ann", "bea", "cat", "dan"], winnerIds: ["ann"] };
  const FINAL_FIGURE: Array<{ playerId: string; netCents: number }> = [
    { playerId: "ann", netCents: 3000 },
    { playerId: "bea", netCents: -1000 },
    { playerId: "cat", netCents: -1000 },
    { playerId: "dan", netCents: -1000 },
  ];
  /** What a screen may report for the contest: its figure once final, nothing before. */
  const reported = (s: Omit<ContestState, "winnerIds">, c: Contest = kp) =>
    contestMoneyIsFinal({ ...s, winnerIds: c.winnerIds }) ? contestNets(c) : [];

  it("the absolute row, once final: a $40 pot of four, Ann named, is Ann +$30 and each other entrant -$10, summing to nothing", () => {
    expect(contestNets(kp)).toEqual(FINAL_FIGURE);
    expect(contestNets(kp).reduce((a, n) => a + n.netCents, 0)).toBe(0);
  });

  it("FINDING contest-live-8dec: one-round contest, round OPEN, winner ticked: not final, no amount (the afternoon wave can beat it)", () => {
    expect(contestMoneyIsFinal({ stageId: "r1", roundClosed: false, eventCompleted: false, winnerIds: ["ann"] })).toBe(false);
    expect(reported({ stageId: "r1", roundClosed: false, eventCompleted: false })).toEqual([]);
  });

  it("FINDING contest-live-8dec: one-round contest, round CLOSED, winner named: final, Ann +$30 (the control that flips at closed)", () => {
    expect(contestMoneyIsFinal({ stageId: "r1", roundClosed: true, eventCompleted: false, winnerIds: ["ann"] })).toBe(true);
    expect(reported({ stageId: "r1", roundClosed: true, eventCompleted: false })).toEqual(FINAL_FIGURE);
  });

  it("FINDING contest-live-8dec: one-round contest, round closed, NO winner named: not final (closing a round names nobody)", () => {
    expect(contestMoneyIsFinal({ stageId: "r1", roundClosed: true, eventCompleted: false, winnerIds: [] })).toBe(false);
    expect(contestMoneyIsFinal({ stageId: "r1", roundClosed: true, eventCompleted: true, winnerIds: [] })).toBe(false);
  });

  it("FINDING contest-live-8dec: one-round contest, round never closed but the tournament Completed: final (the result is official)", () => {
    expect(contestMoneyIsFinal({ stageId: "r1", roundClosed: false, eventCompleted: true, winnerIds: ["ann"] })).toBe(true);
  });

  it("FINDING contest-live-8dec: event-wide contest before Completed, winner named: not final, no amount", () => {
    expect(contestMoneyIsFinal({ stageId: "", roundClosed: false, eventCompleted: false, winnerIds: ["ann"] })).toBe(false);
    expect(reported({ stageId: "", roundClosed: false, eventCompleted: false })).toEqual([]);
  });

  it("FINDING contest-live-8dec: event-wide contest at Completed, winner named: final, Ann +$30 (the control that flips at Completed)", () => {
    expect(contestMoneyIsFinal({ stageId: "", roundClosed: false, eventCompleted: true, winnerIds: ["ann"] })).toBe(true);
    expect(reported({ stageId: "", roundClosed: false, eventCompleted: true })).toEqual(FINAL_FIGURE);
  });

  it("FINDING contest-live-8dec: the outing's contest (stageId \"\") is not made final by a round closing, only by Completed", () => {
    // The outing's poker, or a long drive across both days. A caller that hands it a closed round (the last round closed, the
    // first round closed, or `over.has("")`) must not pay it: R13 says a contest across the whole event waits for Completed.
    const poker: Contest = { ...kp, id: "zz-poker", kind: "off-course", name: "zz Saturday poker" };
    expect(contestMoneyIsFinal({ stageId: "", roundClosed: true, eventCompleted: false, winnerIds: ["ann"] })).toBe(false);
    expect(reported({ stageId: "", roundClosed: true, eventCompleted: false }, poker)).toEqual([]);
    expect(reported({ stageId: "", roundClosed: true, eventCompleted: true }, poker)).toEqual(FINAL_FIGURE);
  });
});

/**
 * 4. A CASUAL ROUND'S CONTEST (Golf Product Lead, 8 Dec 2026, "casual close"). A casual round (`shape: "match"`) has no Close
 *    control and no committee, so under R13 alone its contest would never be final and its money would never show. The ruling:
 *    in a casual round ONLY, a contest is final when every card is in AND a winner is named. No press. Until then it reads
 *    "Leading: <name>" with no amount. A tournament keeps R13: every card in is not a close.
 *
 * Each row's answer is read off the ruling's sentences and written as a literal.
 */
describe("a casual round's contest: final when every card is in and a winner is named, with no Close (GPL 8 Dec)", () => {
  const kp: Contest = { id: "zz-kp3", kind: "closest-pin", name: "zz Closest to the pin, 3rd", buyInCents: 1000, entrantIds: ["eve", "fay", "gus"], winnerIds: ["eve"] };
  // Worked by hand: 3 x $10 = a $30 pot; Eve takes it, so Eve is up $30 - $10 = $20 and Fay and Gus are each down $10.
  const EVE_WINS: Array<{ playerId: string; netCents: number }> = [
    { playerId: "eve", netCents: 2000 },
    { playerId: "fay", netCents: -1000 },
    { playerId: "gus", netCents: -1000 },
  ];
  const casual = { stageId: "r1", roundClosed: false, eventCompleted: false, casualRound: true };
  const reported = (everyCardIn: boolean, winnerIds: readonly string[]) =>
    moneyLayout.contestMoneyIsFinal({ ...casual, everyCardIn, winnerIds }) ? contestNets({ ...kp, winnerIds: [...winnerIds] }) : [];

  it("every card in, Eve named: final with no press, Eve +$20, Fay and Gus -$10 each", () => {
    expect(moneyLayout.contestMoneyIsFinal({ ...casual, everyCardIn: true, winnerIds: ["eve"] })).toBe(true);
    expect(reported(true, ["eve"])).toEqual(EVE_WINS);
  });

  it("one card still short of a hole, Eve named: not final, no amount (she is only Leading)", () => {
    expect(moneyLayout.contestMoneyIsFinal({ ...casual, everyCardIn: false, winnerIds: ["eve"] })).toBe(false);
    expect(reported(false, ["eve"])).toEqual([]);
  });

  it("every card in, a tie and nobody named yet: not final; naming the winner is the press that makes it final", () => {
    expect(moneyLayout.contestMoneyIsFinal({ ...casual, everyCardIn: true, winnerIds: [] })).toBe(false);
    expect(moneyLayout.contestMoneyIsFinal({ ...casual, everyCardIn: true, winnerIds: [""] })).toBe(false);
    expect(reported(true, [])).toEqual([]);
    // The host names both of the tie: the pot splits, $15 each to Eve and Fay, so each is up $5 and Gus is down $10.
    expect(reported(true, ["eve", "fay"])).toEqual([
      { playerId: "eve", netCents: 500 },
      { playerId: "fay", netCents: 500 },
      { playerId: "gus", netCents: -1000 },
    ]);
  });

  it("a casual contest across the whole round (stageId \"\") is final with every card in too", () => {
    expect(moneyLayout.contestMoneyIsFinal({ ...casual, stageId: "", everyCardIn: true, winnerIds: ["eve"] })).toBe(true);
    expect(moneyLayout.contestMoneyIsFinal({ ...casual, stageId: "", everyCardIn: false, winnerIds: ["eve"] })).toBe(false);
  });

  it("CONTROL, a TOURNAMENT keeps R13: every card in and a winner named is still only Leading until the round is closed", () => {
    const tournament = { stageId: "r1", eventCompleted: false, casualRound: false, everyCardIn: true, winnerIds: ["eve"] };
    expect(moneyLayout.contestMoneyIsFinal({ ...tournament, roundClosed: false })).toBe(false);
    expect(moneyLayout.contestMoneyIsFinal({ ...tournament, roundClosed: true })).toBe(true);
    // The outing's contest in a tournament: every card in and every round closed still waits for Completed.
    expect(moneyLayout.contestMoneyIsFinal({ ...tournament, stageId: "", roundClosed: true })).toBe(false);
  });
});
