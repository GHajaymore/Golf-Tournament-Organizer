import { describe, it, expect } from "vitest";
import { cutLineOutcome, cutLineRows, type CutCandidate, type CutRule } from "../domain/cut";
import { cutStartersOf, cutBaseRound, type PhaseRound } from "../domain/cut-base";
import type { StartCard } from "../domain/started";

/**
 * WHO A PERCENTAGE CUT IS SIZED ON, WITH THE NR MARK (the Golf Pro's rulings "second-cut" and "started-mark",
 * 8 Dec 2026; FV5).
 *
 *   a cut's base = the players in the field of the first round of its phase (round 1, or the round the last made
 *   cut fed) who STARTED that round: a hole entered, OR the committee's NR mark;
 *   a withdrawal or disqualification AFTER starting counts; one before teeing off (a blank card, no mark) does not;
 *   places = ceil(base x percent / 100), filled from the ranked cards.
 *
 * Every expected figure is worked by hand in the cell's comment from the ruling's tables, never from the code.
 */

type Card = StartCard & { stageId: string; playerId: string };
type Who = { id: string; groupId: string | null };

const BLANK = JSON.stringify(new Array(18).fill(null));
const FULL = JSON.stringify(new Array(18).fill(4));
const NINE = JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < 9 ? 4 : null)));
const MARK = new Date("2026-12-08T15:00:00Z");
const half: CutRule = { scope: "overall", mode: "percent", count: 0, percent: 50 };

const card = (stageId: string, playerId: string, strokes: string, nr = false): Card => ({
  stageId,
  playerId,
  strokes,
  noReturnAt: nr ? MARK : null,
});
const who = (id: string): Who => ({ id, groupId: null });

/**
 * The board's ranked rows: the ids in finishing order, every score different (70, 71, …), then the starters the
 * board has no place for at rank 0 (`cutLineRows`), and the cut on them.
 */
function cut(ranked: string[], starters: CutCandidate[]) {
  const standings = ranked.map((id, i) => ({
    player: { id, groupId: null },
    rank: i + 1,
    ranked: true,
    gross: 70 + i,
    net: 70 + i,
    points: 0,
    parThru: 0,
    levelPoints: 0,
  }));
  return cutLineOutcome(cutLineRows(standings, "gross", starters), half, "ties", []).through;
}

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
const sorted = (xs: Iterable<string>) => [...xs].sort();

describe("the first cut: 20 started round 1, 4 of them with nothing entered", () => {
  const rounds: PhaseRound[] = [{ id: "r1", cutMadeInto: false }];
  const players = [...ids("s", 16), ...ids("nr", 4)].map(who);
  const fieldCards = (marked: boolean) => [
    ...ids("s", 16).map((p) => card("r1", p, FULL)),
    ...ids("nr", 4).map((p) => card("r1", p, BLANK, marked)),
  ];
  const starters = (marked: boolean) =>
    cutStartersOf({ rounds, candidates: players, cards: fieldCards(marked), fieldCards: fieldCards(marked), cutOut: new Set() });

  it("the 4 marked NR are starters: 20, so top 50% is 10, all from the 16 returned cards", () => {
    const s = starters(true);
    expect(s).toHaveLength(20);
    // ceil(20 x 50 / 100) = 10, filled from the 16 ranked: s1-s10.
    const through = cut(ids("s", 16), s);
    expect(sorted(through)).toEqual(sorted(ids("s", 10)));
  });

  it("CONTROL: the same 4 blank and unmarked did not start: 16, so 8", () => {
    const s = starters(false);
    expect(s).toHaveLength(16);
    expect(cut(ids("s", 16), s).size).toBe(8);
  });
});

describe("the second cut (72 holes, cuts after 36 and 54): 40 started, 20 made the first cut into round 3", () => {
  const rounds: PhaseRound[] = [
    { id: "r1", cutMadeInto: false },
    { id: "r2", cutMadeInto: false },
    { id: "r3", cutMadeInto: true },
  ];
  /**
   * m1-m20 made the first cut and hold round 3 cards (the rows `applyStrokeCut` writes); x1-x20 missed it and hold
   * none. Of the 20: `noReturns` marked NR with a blank card, `noShows` a blank card with no mark (one of them
   * withdrawn overnight), the rest a full round 3.
   */
  function secondCut(noReturns: number, noShows: number) {
    const made = ids("m", 20);
    const missed = ids("x", 20);
    const returned = made.slice(0, 20 - noReturns - noShows);
    const nr = made.slice(returned.length, returned.length + noReturns);
    const dns = made.slice(returned.length + noReturns);
    const cards: Card[] = [
      ...[...made, ...missed].flatMap((p) => [card("r1", p, FULL), card("r2", p, FULL)]),
      ...returned.map((p) => card("r3", p, FULL)),
      ...nr.map((p) => card("r3", p, BLANK, true)),
      ...dns.map((p) => card("r3", p, BLANK)),
    ];
    // The confirmed field, then those who left it: the first no-show withdrew overnight.
    const withdrawn = dns.slice(0, 1);
    const candidates = [...made.filter((p) => !withdrawn.includes(p)), ...missed, ...withdrawn].map(who);
    const starters = cutStartersOf({ rounds, candidates, cards, fieldCards: cards, cutOut: new Set(missed) });
    return { starters, through: cut(returned, starters), returned };
  }

  it("QA's example: all 20 tee off, 2 no-returns: base 20, so 10 from the 18 ranked 54-hole totals", () => {
    const { starters, through, returned } = secondCut(2, 0);
    expect(starters).toHaveLength(20);
    expect(sorted(through)).toEqual(sorted(returned.slice(0, 10)));
  });

  it("2 of the 20 do not tee off in round 3, plus 2 no-returns: base 18, so 9 (from 16), not 10", () => {
    const { starters, through } = secondCut(2, 2);
    expect(starters).toHaveLength(18);
    expect(starters.map((p) => p.id)).not.toContain("m19");
    expect(starters.map((p) => p.id)).not.toContain("m20");
    expect(through.size).toBe(9);
  });

  it("1 does not tee off: base 19, ceil(9.5) = 10", () => {
    const { starters, through } = secondCut(2, 1);
    expect(starters).toHaveLength(19);
    expect(through.size).toBe(10);
  });

  it("never of the original 40, never of the cards alone", () => {
    const { starters, through } = secondCut(2, 2);
    expect(starters.some((p) => p.id.startsWith("x"))).toBe(false);
    expect(through.size).not.toBe(20);
    expect(through.size).not.toBe(8); // 50% of the 16 returned cards
  });
});

describe("cuts after round 1 and round 3 (a 4-round event): the second cut's base is set in round 2", () => {
  it("a player who started round 2 and did not start round 3 is still in the base", () => {
    const rounds: PhaseRound[] = [
      { id: "r1", cutMadeInto: false },
      { id: "r2", cutMadeInto: true },
      { id: "r3", cutMadeInto: false },
    ];
    expect(cutBaseRound(rounds)?.id).toBe("r2");
    const made = ids("m", 6);
    const cards: Card[] = [
      ...made.map((p) => card("r1", p, FULL)),
      ...made.map((p) => card("r2", p, FULL)),
      ...made.slice(0, 5).map((p) => card("r3", p, FULL)),
      card("r3", "m6", BLANK),
    ];
    const starters = cutStartersOf({ rounds, candidates: made.map(who), cards, fieldCards: cards, cutOut: new Set() });
    // m6 started round 2, the phase's first round: 6 in the base, ceil(3) = 3.
    expect(starters).toHaveLength(6);
    expect(cut(made.slice(0, 5), starters).size).toBe(3);
  });
});

describe("leaving the field: before teeing off is not a start, after it is", () => {
  const rounds: PhaseRound[] = [{ id: "r1", cutMadeInto: false }];

  it("a withdrawal before teeing off (no card, or a blank card with no mark) is not counted", () => {
    const cards = [...ids("s", 8).map((p) => card("r1", p, FULL)), card("r1", "wd2", BLANK)];
    const starters = cutStartersOf({
      rounds,
      candidates: [...ids("s", 8), "wd1", "wd2"].map(who),
      cards,
      fieldCards: cards,
      cutOut: new Set(),
    });
    expect(sorted(starters.map((p) => p.id))).toEqual(sorted(ids("s", 8)));
  });

  it("withdrawn after nine holes is counted", () => {
    const cards = [...ids("s", 8).map((p) => card("r1", p, FULL)), card("r1", "wd", NINE)];
    const starters = cutStartersOf({ rounds, candidates: [...ids("s", 8), "wd"].map(who), cards, fieldCards: cards, cutOut: new Set() });
    expect(starters.map((p) => p.id)).toContain("wd");
  });

  it("marked NR and then disqualified is counted; disqualified with a blank unmarked card (late to the tee) is not", () => {
    const cards = [...ids("s", 8).map((p) => card("r1", p, FULL)), card("r1", "dqNr", BLANK, true), card("r1", "dqLate", BLANK)];
    const starters = cutStartersOf({
      rounds,
      candidates: [...ids("s", 8), "dqNr", "dqLate"].map(who),
      cards,
      fieldCards: cards,
      cutOut: new Set(),
    });
    const got = starters.map((p) => p.id);
    expect(got).toContain("dqNr");
    expect(got).not.toContain("dqLate");
    // 9 starters: ceil(4.5) = 5 of the 8 ranked.
    expect(cut(ids("s", 8), starters).size).toBe(5);
  });
});

describe("a mark set after a cut is made never moves that cut", () => {
  it("marking NR, after the cut into round 2, a round 1 card of a player the cut left out changes no field or base", () => {
    const rounds: PhaseRound[] = [
      { id: "r1", cutMadeInto: false },
      { id: "r2", cutMadeInto: true },
    ];
    const field = ids("m", 5);
    const missed = ids("x", 5);
    const before: Card[] = [
      ...field.map((p) => card("r1", p, FULL)),
      ...missed.slice(0, 4).map((p) => card("r1", p, FULL)),
      card("r1", "x5", BLANK),
      ...field.map((p) => card("r2", p, NINE)),
    ];
    const after = before.map((c) => (c.playerId === "x5" && c.stageId === "r1" ? { ...c, noReturnAt: MARK } : c));
    const base = (cards: Card[]) =>
      cutStartersOf({ rounds, candidates: [...field, ...missed].map(who), cards, fieldCards: cards, cutOut: new Set(missed) })
        .map((p) => p.id)
        .sort();
    // The field of round 2 is the five rows the cut wrote; the next base is who of them started round 2.
    expect(base(after)).toEqual(base(before));
    expect(base(after)).toEqual(sorted(field));
  });
});
