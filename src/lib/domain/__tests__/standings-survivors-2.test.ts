import { describe, it, expect } from "vitest";
import {
  aggregateStats,
  computeStandings,
  decidedOutcome,
  qualificationBubble,
  type RankedPlayer,
} from "@/lib/domain/standings";
import { DEFAULT_SCORING } from "@/lib/domain/types";
import type { HoleResult, Match, Player, TiebreakerKey } from "@/lib/domain/types";

/**
 * J49-d: the mutants in `domain/standings.ts` that `standings-survivors.test.ts` still let live
 * (Stryker, 8 Dec 2026). Every expectation is worked by hand from the rule it states, with invented
 * players. Mutants no input can tell from the real code are named at the foot of this file.
 *
 * Cards are four holes written as a string: A / B = the hole won by that side, H = halved,
 * - = not played. Rule 3.2a: a match is won by the side that wins more holes; a halved match
 * is "all square". A meeting not yet played is held against nobody (the tie-break's own help).
 */

const holesOf = (card: string): HoleResult[] => [...card].map((c) => (c === "-" ? null : (c as HoleResult)));
const player = (id: string, seed: number, handicap = 10): Player => ({ id, name: id.toUpperCase(), handicap, seed });

let n = 0;
const match = (a: string, b: string, card: string, extra: Partial<Match> = {}): Match => ({
  id: `zz-m${++n}`,
  stageId: "s",
  groupId: "g",
  round: 1,
  playerAId: a,
  playerBId: b,
  holes: holesOf(card),
  ...extra,
});

/** Standings in which everybody finishes level on points, whatever they did, so only the chain can separate. */
function levelled(players: Player[], matches: Match[], chain: TiebreakerKey[]): RankedPlayer[] {
  const scoring = { ...DEFAULT_SCORING, tiebreakers: chain };
  const stats = aggregateStats(players, matches, scoring);
  const carried = Object.fromEntries(players.map((p) => [p.id, 100 - stats.get(p.id)!.points]));
  return computeStandings(players, matches, scoring, carried);
}
const ids = (r: RankedPlayer[]) => r.map((x) => x.player.id);
const ranks = (r: RankedPlayer[]) => r.map((x) => x.rank);

describe("a forfeit is named, never guessed from an empty id (standings.ts 250)", () => {
  it("a match with nobody forfeiting and an empty player column is decided by its card", () => {
    // Rule 3.2a: A wins all four holes, so A wins. Nothing was forfeited; an empty column is
    // not a player who walked off.
    expect(decidedOutcome(match("", "zz-b", "AAAA"))).toBe("A");
    expect(decidedOutcome(match("zz-a", "", "BBBB"))).toBe("B");
  });
});

describe("a head-to-head meeting not yet played, or halved, counts for nothing (standings.ts 276)", () => {
  const abc = [player("a", 1), player("b", 2), player("c", 3)];

  it("not yet played: the one who has not met the others sits BETWEEN the winner and the loser", () => {
    // a beat b; a-c and b-c are arranged but not played. Mini-league among the three level players:
    // a +1, b -1, c 0 (nothing played is held against anybody). So a, c, b.
    const r = levelled(abc, [match("a", "b", "AAAA"), match("a", "c", "----"), match("b", "c", "----")], ["head-to-head"]);
    expect(ids(r)).toEqual(["a", "c", "b"]);
    expect(ranks(r)).toEqual([1, 2, 3]);
  });

  it("halved: a halved meeting is neither a win nor a loss for either", () => {
    // a beat b, a halved with c, b halved with c: a +1, b -1 (the halves count nothing), c 0.
    const r = levelled(abc, [match("a", "b", "AAAA"), match("a", "c", "HHHH"), match("b", "c", "HHHH")], ["head-to-head"]);
    expect(ids(r)).toEqual(["a", "c", "b"]);
    expect(ranks(r)).toEqual([1, 2, 3]);
  });
});

describe("head-to-head asks again of a part it leaves level (standings.ts 414)", () => {
  it("four level players: the mini-league splits them c / a,b / d, then a-b's own meeting decides a over b", () => {
    // Meetings: a beat b, c beat a, b beat d. Among all four: a +1-1 = 0, b -1+1 = 0, c +1, d -1.
    // a and b are level on the group's mini-league; asked over only themselves, a beat b, so a is ahead.
    const players = [player("a", 1), player("b", 2), player("c", 3), player("d", 4)];
    const r = levelled(players, [match("a", "b", "AAAA"), match("c", "a", "AAAA"), match("b", "d", "AAAA")], ["head-to-head"]);
    expect(ids(r)).toEqual(["c", "a", "b", "d"]);
    expect(ranks(r)).toEqual([1, 2, 3, 4]);
  });
});

describe("a committee's chain of any length is honoured as written (standings.ts 456)", () => {
  it("a chain of lower-handicap alone separates two players on the lower handicap", () => {
    // The chain is not the default four, so it is the committee's: lower handicap ranks first and
    // separates them. x (seed 1) has 12, y (seed 2) has 5: y first, places 1 and 2, not a shared 1.
    const r = levelled([player("x", 1, 12), player("y", 2, 5)], [], ["lower-handicap"]);
    expect(ids(r)).toEqual(["y", "x"]);
    expect(ranks(r)).toEqual([1, 2]);
  });
});

describe("the bubble keeps the first of equals (standings.ts 777)", () => {
  it("strokes: of two level worst qualifiers the first stays last in, of two level near-misses the first stays first out", () => {
    const players = [
      { id: "x", score: 70, advancing: true },
      { id: "y", score: 70, advancing: true },
      { id: "o1", score: 74, advancing: false },
      { id: "o2", score: 74, advancing: false },
    ];
    const b = qualificationBubble(players, "overall", false);
    expect(b!.lastIn.id).toBe("x");
    expect(b!.firstOut.id).toBe("o1");
    expect(b!.gap).toBe(4);
  });
});

describe("a missing, null and empty flight are one flight (standings.ts 783)", () => {
  it("a qualifier with no flight and a near-miss with an empty one are in the same race", () => {
    const b = qualificationBubble(
      [
        { id: "in", score: 5, advancing: true, groupId: null },
        { id: "out", score: 4, advancing: false, groupId: "" },
      ],
      "perFlight",
      true,
    );
    expect(b).not.toBeNull();
    expect(b!.gap).toBe(1);
  });
});

/**
 * EQUIVALENT MUTANTS — no input can tell them from the real code (reasoned, not assumed).
 *
 *  135, 136, 178, 179, 185, 186   `if (a) take(...)` / `if (loser) take(...)` -> true: `take` for a player who is not in
 *                                 the table writes an `earned` entry that is only ever read for players that are.
 *  108                            `if (!a && !b) continue` -> false: the same unread entries; it only costs time (a Timeout).
 *  171                            `else if (outcome === "B")` -> true: here the outcome is not null, not H and not A.
 *  249                            `forfeitedBy ?? ""` -> a non-empty string: it names neither player, so it is no forfeit.
 *  262, 263                       the `filter` that leaves out the player themselves, and the empty-group early return:
 *                                 no match is played against oneself, and an empty group scores nothing either way.
 *  329                            `if (!r.winner) return null`: `matchIsOver` is true only when `resolveMatch` has a winner.
 *  410                            `regroup: false` -> true on a step whose figure never depends on the group: asking it
 *                                 again of a part it left level finds them level again, and moves to the next step.
 *  435, 436                       the "no stroke index" early return: without a card, `holesDiffOn` reads no holes and
 *                                 gives 0 to every player, exactly what the early return gives; `() => undefined` gives
 *                                 every player the same value, which also separates nobody.
 *  594, 599, 600, 602, 605        `within` and `bySeed` both put a shared place in seed order; each alone is enough, so
 *                                 breaking one of them leaves the other doing the work, and the order-only steps only
 *                                 differ from the separating ones inside a place where every step already gave equals.
 *  619, 623, 627                  a placeholder default sequence or stroke index: an unknown key and a non-numeric index
 *                                 are skipped by the countback exactly as the empty ones are.
 *  696                            `group.length < 2`: one player cannot be on both sides of the cut line, so the line
 *                                 below it skips the group anyway.
 *  783 (`"__all__"` -> `""`)      the key of the one overall race only has to be the same for everybody.
 */
