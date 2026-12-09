import { describe, it, expect } from "vitest";
import { buildBracket, bracketFinishOrderAll, flightKind } from "../domain/bracket";
import type { BracketView } from "../domain/bracket";
import { bracketDraws } from "../domain/my-tie";
import type { Player } from "../domain/types";

/**
 * QA gap FV4: a knockout's finishing places on a field that is NOT a power of two.
 *
 * The rule, worked on paper and never taken from the code under test: a player who
 * loses in round r (counted from 0) of an R-round draw finishes 2^(R-1-r) + 1, shared
 * with everybody else who went out in that round; the champion is 1st. A draw is
 * sized to the next power of two, S = 2^R, so for N entrants:
 *
 *   round 0 (the first round)   N - S/2 ties are played, so N - S/2 players go out
 *   every later round r         S / 2^(r+1) ties, all of them played (no byes past
 *                               round one), so that many players go out
 *
 * Worked tables (rank x how many share it), each adding up to N:
 *
 *   N = 5   S = 8    R = 3   1x1  2x1  3x2  5x1                       = 5
 *   N = 6   S = 8    R = 3   1x1  2x1  3x2  5x2                       = 6
 *   N = 7   S = 8    R = 3   1x1  2x1  3x2  5x3                       = 7
 *   N = 12  S = 16   R = 4   1x1  2x1  3x2  5x4  9x4                  = 12
 *   N = 129 S = 256  R = 8   1x1  2x1  3x2  5x4  9x8  17x16  33x32  65x64  129x1 = 129
 *   N = 8   S = 8    R = 3   1x1  2x1  3x2  5x4                       = 8   (the control)
 *
 * The 129th is the loser of the one preliminary-round tie: 1 + 1 + 2 + 4 + 8 + 16 + 32
 * + 64 = 128 players are placed above them.
 *
 * Several flights: each flight is its own knockout and its places are offset by the
 * number of players DRAWN into the flights above it (five, then six, then seven here:
 * the second flight starts at 6th, the third at 12th), and a place once given never
 * moves while a flight above it is still out on the course.
 *
 * Draws are made by the real builder (`buildBracket`, `bracketDraws`) and every
 * result is recorded the way the app records it: a winner id against the tie's key.
 * Names are invented.
 */

const field = (prefix: string, n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${i + 1}`,
    name: `zz-${prefix}-player-${i + 1}`,
    handicap: i + 1,
    seed: i + 1,
    groupId: null,
  }));

type Pick = "A" | "B" | "random";

/** A fixed pseudo-random sequence so the "random" winners are the same every run. */
function lcg(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

interface Played {
  views: BracketView[];
  /** playerId -> the round index (from 0) in which they lost; the champion is absent. */
  lostIn: Map<string, number>;
  /** playerId -> the number of rounds in the draw they were in. */
  roundsOf: Map<string, number>;
}

/**
 * Plays every flight through, a round at a time, through the real builder. `play[i]`
 * false leaves flight i untouched (out on the course).
 */
function playDraws(fields: Player[][], pick: Pick, play: boolean[] = fields.map(() => true)): Played {
  const rand = lcg(7);
  const winners: Record<string, string> = {};
  const build = () => fields.map((f, i) => buildBracket(flightKind(i), f, winners));
  let views = build();
  const lostIn = new Map<string, number>();
  const maxRounds = Math.max(...views.map((v) => v.rounds.length));
  for (let r = 0; r < maxRounds; r += 1) {
    views.forEach((view, i) => {
      if (!play[i] || !view.rounds[r]) return;
      for (const m of view.rounds[r].matches) {
        // A bye has nobody on one side and nobody is beaten in it.
        if (!m.a.playerId || !m.b.playerId) continue;
        const aWins = pick === "A" ? true : pick === "B" ? false : rand() < 0.5;
        const [win, lose] = aWins ? [m.a.playerId, m.b.playerId] : [m.b.playerId, m.a.playerId];
        winners[m.key] = win;
        lostIn.set(lose, r);
      }
    });
    views = build();
  }
  const roundsOf = new Map<string, number>();
  views.forEach((v, i) => fields[i].forEach((p) => roundsOf.set(p.id, v.rounds.length)));
  return { views, lostIn, roundsOf };
}

/** Rank x count, as worked on paper above, expanded to the sorted list of ranks. */
const expand = (table: Array<[rank: number, count: number]>): number[] =>
  table.flatMap(([rank, count]) => Array.from({ length: count }, () => rank));

const PAPER: Record<number, Array<[number, number]>> = {
  5: [[1, 1], [2, 1], [3, 2], [5, 1]],
  6: [[1, 1], [2, 1], [3, 2], [5, 2]],
  7: [[1, 1], [2, 1], [3, 2], [5, 3]],
  8: [[1, 1], [2, 1], [3, 2], [5, 4]],
  12: [[1, 1], [2, 1], [3, 2], [5, 4], [9, 4]],
  129: [[1, 1], [2, 1], [3, 2], [5, 4], [9, 8], [17, 16], [33, 32], [65, 64], [129, 1]],
};

/** The rule, applied to the round each player was seen to lose in. */
const paperRank = (played: Played, id: string): number => {
  const r = played.lostIn.get(id);
  if (r === undefined) return 1;
  return 2 ** (played.roundsOf.get(id)! - 1 - r) + 1;
};

describe("FV4: a single knockout places every player by the round they went out in", () => {
  // 8 is the CONTROL: a power of two, where the finish-order tests have always been right.
  for (const n of [8, 5, 6, 7, 12, 129]) {
    for (const pick of ["A", "B", "random"] as const) {
      it(`a field of ${n}${n === 8 ? " (control)" : ""}, ${pick} side winning every tie`, () => {
        const players = field("s", n);
        const played = playDraws([players], pick);
        const order = bracketFinishOrderAll(played.views);

        // Everyone placed once, none twice.
        expect(order).toHaveLength(n);
        expect(new Set(order.map((o) => o.playerId)).size).toBe(n);
        // The places, as worked on paper.
        expect(order.map((o) => o.rank)).toEqual(expand(PAPER[n]));
        // And each player at the place the rule gives the round they were beaten in.
        for (const o of order) expect(o.rank, `${o.playerId} in a field of ${n}`).toBe(paperRank(played, o.playerId));
      });
    }
  }

  it("a field of 5 reads 1, 2, 3, 3, 5 and the single first-round loser is 5th", () => {
    const players = field("f", 5);
    // Seeds 1, 2, 3 have byes; seed 4 v seed 5 is the only first-round tie. Seed 5 loses it.
    const played = playDraws([players], "A");
    const order = bracketFinishOrderAll(played.views);
    expect(order.map((o) => o.rank)).toEqual([1, 2, 3, 3, 5]);
    expect(order.find((o) => o.rank === 5)!.playerId).toBe("f5");
    expect(played.lostIn.get("f5")).toBe(0);
  });

  it("a field of 129: the loser of the one preliminary tie is 129th, alone", () => {
    const players = field("g", 129);
    const played = playDraws([players], "A");
    const order = bracketFinishOrderAll(played.views);
    // Seeds 128 and 129 play the only first-round tie (the others have byes); A wins, so 129 loses.
    expect(played.lostIn.get("g129")).toBe(0);
    expect(order.filter((o) => o.rank === 129).map((o) => o.playerId)).toEqual(["g129"]);
    // Everybody who lost in the next round (the 64 losers of round 128) shares 65th, below 64 of the 128 placed above.
    expect(order.filter((o) => o.rank === 65)).toHaveLength(64);
    expect(order[order.length - 1]).toMatchObject({ playerId: "g129", rank: 129 });
  });

  it("says nothing while the final is unplayed, on every odd field", () => {
    for (const n of [5, 6, 7, 12, 129]) {
      const players = field("u", n);
      const full = playDraws([players], "A");
      // Replay all but the last round: the draw has no champion yet.
      const winners: Record<string, string> = {};
      let views = [buildBracket("winners", players, winners)];
      const rounds = full.views[0].rounds.length;
      for (let r = 0; r < rounds - 1; r += 1) {
        for (const m of views[0].rounds[r].matches) if (m.a.playerId && m.b.playerId) winners[m.key] = m.a.playerId;
        views = [buildBracket("winners", players, winners)];
      }
      expect(views[0].champion, `field of ${n}`).toBeNull();
      expect(bracketFinishOrderAll(views), `field of ${n}`).toEqual([]);
    }
  });
});

describe("FV4: the play-off for third on an odd field", () => {
  for (const n of [5, 6, 7, 12]) {
    const sharedThird = (played: Played) =>
      [...played.lostIn.entries()]
        .filter(([id, r]) => 2 ** (played.roundsOf.get(id)! - 1 - r) + 1 === 3)
        .map(([id]) => id);

    it(`field of ${n}, play-off PLAYED: the winner is 3rd, the loser 4th, nothing else moves`, () => {
      const played = playDraws([field("t", n)], "A");
      const [one, two] = sharedThird(played);
      const without = bracketFinishOrderAll(played.views);
      const split = bracketFinishOrderAll(played.views, two);
      expect(split.find((o) => o.playerId === two)!.rank).toBe(3);
      expect(split.find((o) => o.playerId === one)!.rank).toBe(4);
      // Every other player keeps the place the rule gave them.
      for (const o of split) {
        if (o.playerId === one || o.playerId === two) continue;
        expect(o.rank).toBe(without.find((w) => w.playerId === o.playerId)!.rank);
      }
      // The other winner gives the other split.
      const flipped = bracketFinishOrderAll(played.views, one);
      expect(flipped.find((o) => o.playerId === one)!.rank).toBe(3);
      expect(flipped.find((o) => o.playerId === two)!.rank).toBe(4);
    });

    it(`field of ${n}, play-off NOT YET PLAYED: the two beaten semi-finalists share 3rd and nobody is 4th`, () => {
      const played = playDraws([field("t", n)], "A");
      for (const none of [undefined, null]) {
        const order = bracketFinishOrderAll(played.views, none);
        expect(order.filter((o) => o.rank === 3)).toHaveLength(2);
        expect(order.some((o) => o.rank === 4)).toBe(false);
        expect(order.map((o) => o.rank)).toEqual(expand(PAPER[n]));
      }
    });

    it(`field of ${n}, a play-off winner who is not a semi-final loser changes nothing`, () => {
      const played = playDraws([field("t", n)], "A");
      const champion = played.views[0].champion!.playerId!;
      expect(bracketFinishOrderAll(played.views, champion).map((o) => o.rank)).toEqual(expand(PAPER[n]));
      expect(bracketFinishOrderAll(played.views, "zz-nobody").map((o) => o.rank)).toEqual(expand(PAPER[n]));
    });

    it(`field of ${n}, a play-off winner with the final unplayed gives no places at all`, () => {
      const players = field("t", n);
      const winners: Record<string, string> = {};
      let views = [buildBracket("winners", players, winners)];
      const rounds = views[0].rounds.length;
      for (let r = 0; r < rounds - 1; r += 1) {
        for (const m of views[0].rounds[r].matches) if (m.a.playerId && m.b.playerId) winners[m.key] = m.a.playerId;
        views = [buildBracket("winners", players, winners)];
      }
      expect(bracketFinishOrderAll(views, "t1")).toEqual([]);
    });
  }
});

describe("FV4: three flights, odd fields, places offset by the players drawn above", () => {
  // Fields of 5, 6 and 7 (18 players). Own places 1,2,3,3,5 / 1,2,3,3,5,5 / 1,2,3,3,5,5,5, plus
  // 0, 5 and 11 players above. Worked on paper:
  //   flight 1:  1, 2, 3, 3, 5
  //   flight 2:  6, 7, 8, 8, 10, 10
  //   flight 3: 12, 13, 14, 14, 16, 16, 16
  const sizes = [5, 6, 7];
  const fieldsOf = () => sizes.map((n, i) => field(`fl${i + 1}-`, n));
  const offsets = [0, 5, 11];
  const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

  /** The way the service reads them: bracketDraws over the state, then every flight's view. */
  const viewsFor = (played: Played) =>
    bracketDraws({
      winners: played.views[0],
      consolation: played.views[1],
      draws: played.views.map((view, i) => ({ label: `Flight ${i + 1}`, view })),
    }).map((d) => d.view);

  for (const pick of ["A", "B", "random"] as const) {
    it(`all three flights decided, ${pick} side winning`, () => {
      const played = playDraws(fieldsOf(), pick);
      const draws = viewsFor(played);
      expect(draws).toHaveLength(3);
      const order = bracketFinishOrderAll(draws);

      expect(order).toHaveLength(18);
      expect(new Set(order.map((o) => o.playerId)).size).toBe(18);
      sizes.forEach((n, i) => {
        const mine = order.filter((o) => o.playerId.startsWith(`fl${i + 1}-`));
        expect(sorted(mine.map((o) => o.rank))).toEqual(sorted(expand(PAPER[n]).map((r) => r + offsets[i])));
        for (const o of mine) expect(o.rank).toBe(paperRank(played, o.playerId) + offsets[i]);
      });
      // Nobody in a lower flight finishes above anybody in a higher one.
      const best = (i: number) => Math.min(...order.filter((o) => o.playerId.startsWith(`fl${i + 1}-`)).map((o) => o.rank));
      const worst = (i: number) => Math.max(...order.filter((o) => o.playerId.startsWith(`fl${i + 1}-`)).map((o) => o.rank));
      expect(worst(0)).toBeLessThan(best(1));
      expect(worst(1)).toBeLessThan(best(2));
      // Absolute rows: the flight winners are 1st, 6th and 12th.
      expect(order.filter((o) => [1, 6, 12].includes(o.rank))).toHaveLength(3);
    });
  }

  it("the middle flight still out on the course: the third flight's places are kept for it (12th, not 7th)", () => {
    const played = playDraws(fieldsOf(), "A", [true, false, true]);
    const order = bracketFinishOrderAll(viewsFor(played));
    // Flight 2 has no champion so places nobody; flights 1 and 3 are placed, and flight 3 starts at 12th.
    expect(order.some((o) => o.playerId.startsWith("fl2-"))).toBe(false);
    expect(order).toHaveLength(5 + 7);
    const third = order.filter((o) => o.playerId.startsWith("fl3-")).map((o) => o.rank);
    expect(sorted(third)).toEqual([12, 13, 14, 14, 16, 16, 16]);

    // The middle flight then finishes: nothing already given moves.
    const before = new Map(order.map((o) => [o.playerId, o.rank]));
    const later = playDraws(fieldsOf(), "A");
    const after = bracketFinishOrderAll(viewsFor(later));
    for (const [id, rank] of before) expect(after.find((o) => o.playerId === id)!.rank, id).toBe(rank);
    expect(after).toHaveLength(18);
  });

  it("the top flight still out: there is no order at all, however far the others have got", () => {
    const played = playDraws(fieldsOf(), "A", [false, true, true]);
    expect(bracketFinishOrderAll(viewsFor(played))).toEqual([]);
  });
});
