import { describe, it, expect } from "vitest";
import { orderClubs, placeClubs, type ClubRecord, type HeadToHead } from "../league-order";
import { placeTexts } from "../flight-places";
import type { TiebreakerKey } from "../types";

/**
 * THE CLUBS' PLACES ARE THE CHAIN'S PLACES (Golf Pro, RULING FB4, 8 Dec 2026).
 *
 * "The table prints the places the chain gives. Clubs the chain separated get
 * their own places (2, 3), never 'T2'. A shared 'T' place appears only where
 * the whole chain could not separate them."
 *
 * QA sweep 2, probe P3: Zetland beat Ardlui and both are on 6 points; the
 * table (placing on points alone) printed "T2, T2" for an order the chain had
 * decided. `placeClubs` keeps the place `orderClubs` used to compute and throw
 * away. Every expectation below is worked by hand from the clubs' records, in
 * the comment above it; none depends on a club's name (each is run with the
 * names swapped round as well as in every entry order).
 */

const CHAIN: TiebreakerKey[] = ["head-to-head", "holes-won-ratio", "fewest-holes-lost"];

const club = (id: string, name: string, points: number, holesWon: number, holesLost: number): ClubRecord => ({
  clubId: id,
  name,
  points,
  played: 6,
  won: 0,
  holesWon,
  holesLost,
});

/** The h2h map already summed over every meeting (RULING FB1), both sides written. */
const h2h = (pairs: Array<[string, string, number]>): HeadToHead => {
  const m: HeadToHead = new Map();
  const put = (a: string, b: string, v: number) => {
    if (!m.has(a)) m.set(a, new Map());
    m.get(a)!.set(b, v);
  };
  for (const [a, b, v] of pairs) {
    put(a, b, v);
    put(b, a, -v);
  }
  return m;
};

function permutations<T>(xs: readonly T[]): T[][] {
  if (xs.length <= 1) return [[...xs]];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

/**
 * Every entry order, and every way of handing the names round: the answer, as
 * club id to place, must be the same each time.
 */
function placesEveryWay(rows: ClubRecord[], chain: TiebreakerKey[], met: HeadToHead): Map<string, number>[] {
  const names = rows.map((r) => r.name);
  const out: Map<string, number>[] = [];
  for (const order of permutations(rows)) {
    for (const nameOrder of permutations(names)) {
      const renamed = order.map((r, i) => ({ ...r, name: nameOrder[i] }));
      out.push(new Map(placeClubs(renamed, chain, met).map((p) => [p.row.clubId, p.place])));
    }
  }
  return out;
}

const printed = (placed: ReturnType<typeof placeClubs>) =>
  placeTexts(placed.map((p) => p.place)).map((t, i) => `${placed[i].row.clubId}:${t}`);

describe("FB4: the clubs' places are the chain's places", () => {
  // Probe P3. Dunoon 9 points. Zetland and Ardlui 6 each; Zetland beat Ardlui,
  // so head-to-head is Zetland +1, Ardlui -1: Zetland 2nd, Ardlui 3rd. Their
  // holes are equal, so the alphabet (Ardlui first) and the chain disagree.
  const P3 = [club("zz-dunoon", "Dunoon", 9, 40, 30), club("zz-zetland", "Zetland", 6, 34, 30), club("zz-ardlui", "Ardlui", 6, 34, 30)];
  const P3_MET = h2h([["zz-zetland", "zz-ardlui", 1]]);

  it("separated by head-to-head: Zetland 2, Ardlui 3, printed '2' and '3', never 'T2'", () => {
    expect(printed(placeClubs(P3, CHAIN, P3_MET))).toEqual(["zz-dunoon:1", "zz-zetland:2", "zz-ardlui:3"]);
    for (const places of placesEveryWay(P3, CHAIN, P3_MET)) {
      expect(Object.fromEntries(places)).toEqual({ "zz-dunoon": 1, "zz-zetland": 2, "zz-ardlui": 3 });
    }
  });

  // Example A (FB1's double round robin, handed in summed): Ardlui b Balfron
  // and Balfron b Ardlui, so head-to-head is 0 each and the chain goes on to
  // holes: Ardlui 36-30 = +6, Balfron 32-30 = +2. Ardlui 2nd, Balfron 3rd.
  it("head-to-head level after two meetings, holes separate: 1, 2, 3, 4 with no T", () => {
    const rows = [
      club("zz-dunoon", "Dunoon", 10, 40, 30),
      club("zz-ardlui", "Ardlui", 8, 36, 30),
      club("zz-balfron", "Balfron", 8, 32, 30),
      club("zz-cardross", "Cardross", 4, 20, 40),
    ];
    const met = h2h([["zz-ardlui", "zz-balfron", 0]]);
    expect(printed(placeClubs(rows, CHAIN, met))).toEqual([
      "zz-dunoon:1",
      "zz-ardlui:2",
      "zz-balfron:3",
      "zz-cardross:4",
    ]);
  });

  // Example B: as A, but holes equal (both 34-30, both 30 lost). Nothing
  // separates them: they share 2nd, and Cardross is 4th (the place after a
  // shared one skips).
  it("level on points and on the whole chain: T2, T2, and the next club is 4th", () => {
    const rows = [
      club("zz-dunoon", "Dunoon", 10, 40, 30),
      club("zz-ardlui", "Ardlui", 8, 34, 30),
      club("zz-balfron", "Balfron", 8, 34, 30),
      club("zz-cardross", "Cardross", 4, 20, 40),
    ];
    const met = h2h([["zz-ardlui", "zz-balfron", 0]]);
    const placed = placeClubs(rows, CHAIN, met);
    expect(placeTexts(placed.map((p) => p.place))).toEqual(["1", "T2", "T2", "4"]);
    for (const places of placesEveryWay(rows, CHAIN, met)) {
      expect(Object.fromEntries(places)).toEqual({ "zz-dunoon": 1, "zz-ardlui": 2, "zz-balfron": 2, "zz-cardross": 4 });
    }
  });

  // Example C, partly separated: Ardlui b Balfron, Balfron b Cardross, Cardross
  // b Ardlui, all on 6 points; head-to-head 0, 0, 0 decides nothing; holes
  // Cardross +8, Ardlui +4, Balfron +4: Cardross 2nd. Ardlui and Balfron go on
  // to holes lost (never back to head-to-head): both lost 30, so they share 3rd.
  it("a cycle the holes step partly separates: Cardross 2, Ardlui and Balfron T3", () => {
    const rows = [
      club("zz-dunoon", "Dunoon", 9, 40, 30),
      club("zz-ardlui", "Ardlui", 6, 34, 30),
      club("zz-balfron", "Balfron", 6, 34, 30),
      club("zz-cardross", "Cardross", 6, 38, 30),
    ];
    const met = h2h([
      ["zz-ardlui", "zz-balfron", 1],
      ["zz-balfron", "zz-cardross", 1],
      ["zz-cardross", "zz-ardlui", 1],
    ]);
    for (const places of placesEveryWay(rows, CHAIN, met)) {
      expect(Object.fromEntries(places)).toEqual({ "zz-dunoon": 1, "zz-cardross": 2, "zz-ardlui": 3, "zz-balfron": 3 });
    }
  });

  // CONTROL: separated by points alone, the chain is never asked: 1, 2, 3.
  it("CONTROL: clubs separated by points take their own places, whatever the chain", () => {
    const rows = [club("zz-a", "Ardlui", 4, 0, 50), club("zz-b", "Balfron", 8, 0, 50), club("zz-c", "Cardross", 6, 50, 0)];
    for (const places of placesEveryWay(rows, CHAIN, h2h([]))) {
      expect(Object.fromEntries(places)).toEqual({ "zz-b": 1, "zz-c": 2, "zz-a": 3 });
    }
  });

  it("a chain holding nothing a club has (a countback only) separates nobody level on points", () => {
    const rows = [club("zz-a", "Ardlui", 6, 40, 30), club("zz-b", "Balfron", 6, 30, 40)];
    expect(placeClubs(rows, ["toughest-9"], h2h([["zz-a", "zz-b", 1]])).map((p) => p.place)).toEqual([1, 1]);
  });

  it("orderClubs is placeClubs' order, so the table's order is unchanged", () => {
    const rows = [
      club("zz-dunoon", "Dunoon", 9, 40, 30),
      club("zz-ardlui", "Ardlui", 6, 34, 30),
      club("zz-balfron", "Balfron", 6, 34, 30),
      club("zz-cardross", "Cardross", 6, 38, 30),
    ];
    const met = h2h([["zz-cardross", "zz-ardlui", 1]]);
    for (const order of permutations(rows)) {
      expect(orderClubs(order, CHAIN, met)).toEqual(placeClubs(order, CHAIN, met).map((p) => p.row));
    }
  });
});
