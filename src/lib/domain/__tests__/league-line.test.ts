import { describe, it, expect } from "vitest";
import { placeClubs, type ClubRecord, type HeadToHead } from "../league-order";
import {
  clubLineOutcome,
  lineDecisionStands,
  playoffSeeds,
  type ClubLineDecision,
  type ClubLineOutcome,
  type OwedClubDecision,
} from "../league-line";
import type { TiebreakerKey } from "../types";

/**
 * A TIE AT THE CLUBS' PLAY-OFF LINE IS OWED TO THE COMMITTEE, NEVER SETTLED BY
 * THE NAME (Golf Pro, RULING FB2, 8 Dec 2026; QA sweep 2, FB2 and FV2).
 *
 * QA probe P8: Ardlui, Balfron and Cardross on 6 points each, beat each other in
 * a circle, with the same holes. In a 2-club play-off Cardross was out because
 * of its name. The Rules leave this to the Terms (Committee Procedures 5A(6));
 * a league's terms end with a play-off or "the Committee will decide, by lot if
 * necessary". So the line says what is OWED, and the committee's record
 * settles it only while it names exactly the clubs that are level.
 *
 * Every cell is worked by hand in the comment above it, from the clubs'
 * records through the chain to the line, then run through `placeClubs` and
 * `clubLineOutcome` together. Chain: head-to-head, holes won less lost, holes
 * lost. The head-to-head map arrives summed (RULING FB1). Where a cell says
 * "every way", it runs in every entry order AND with the names handed round, so
 * no answer can lean on the alphabet.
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

const line = (rows: ClubRecord[], met: HeadToHead, size: number) => clubLineOutcome(placeClubs(rows, CHAIN, met), size);

/** The level group is listed in the table's display order (by name); the answer is the SET. */
const norm = (o: ClubLineOutcome) =>
  o.owed ? { ...o, decisions: o.decisions.map((d) => ({ ...d, level: [...d.level].sort() })) } : o;

/** Every entry order and every hand-round of the names: one answer. */
function everyWay(rows: ClubRecord[], met: HeadToHead, size: number): ClubLineOutcome[] {
  const names = rows.map((r) => r.name);
  const out: ClubLineOutcome[] = [];
  for (const order of permutations(rows)) {
    for (const nameOrder of permutations(names)) {
      out.push(norm(line(order.map((r, i) => ({ ...r, name: nameOrder[i] })), met, size)));
    }
  }
  return out;
}

const owed = (o: ClubLineOutcome): OwedClubDecision[] => (o.owed ? o.decisions : []);

// The three-club cycle: Ardlui b Balfron, Balfron b Cardross, Cardross b Ardlui.
// Each club's mini-league among the three is +1 -1 = 0, so head-to-head decides nothing.
const CYCLE = h2h([
  ["zz-ardlui", "zz-balfron", 1],
  ["zz-balfron", "zz-cardross", 1],
  ["zz-cardross", "zz-ardlui", 1],
]);

describe("FB2 example B: two clubs level on the whole chain, across the line", () => {
  // Dunoon 10 points, clear. Ardlui and Balfron 8 each; they met twice and won
  // one each, so head-to-head is 0 (FB1); holes 34-30 = +4 each; 30 lost each.
  // Nothing separates them, 1 place is left (play-off of 2): OWED, 1 of 2.
  const rows = [
    club("zz-dunoon", "Dunoon", 10, 40, 30),
    club("zz-ardlui", "Ardlui", 8, 34, 30),
    club("zz-balfron", "Balfron", 8, 34, 30),
    club("zz-cardross", "Cardross", 4, 20, 40),
  ];
  const met = h2h([["zz-ardlui", "zz-balfron", 0]]);

  it("owes the committee 1 place of 2; Dunoon is certain as seed 1 (every way)", () => {
    for (const o of everyWay(rows, met, 2)) {
      expect(o).toEqual({
        owed: true,
        certain: [{ clubId: "zz-dunoon", seed: 1 }],
        decisions: [{ why: "line", level: ["zz-ardlui", "zz-balfron"], seeds: [2], places: 1 }],
      });
    }
  });

  it("the committee's record settles it: Balfron, by a play-off, is seed 2", () => {
    const o = line(rows, met, 2);
    const record: ClubLineDecision = { tied: ["zz-balfron", "zz-ardlui"], through: ["zz-balfron"], by: "playoff" };
    expect(lineDecisionStands(record, owed(o)[0])).toBe(true);
    expect(playoffSeeds(o, 2, [record])).toEqual({ seeded: ["zz-dunoon", "zz-balfron"], undecided: [] });
  });

  it("until it is recorded, the seed is null and the group is undecided: the draw has nothing to draw with", () => {
    const o = line(rows, met, 2);
    expect(playoffSeeds(o, 2, [])).toEqual({ seeded: ["zz-dunoon", null], undecided: owed(o) });
  });
});

describe("FB2 example C: the three-club cycle across the line (probe P8)", () => {
  // Ardlui, Balfron, Cardross: 6 points each, head-to-head 0, 0, 0, holes
  // 34-30 each, 30 lost each. Level on the whole chain.
  const three = [
    club("zz-ardlui", "Ardlui", 6, 34, 30),
    club("zz-balfron", "Balfron", 6, 34, 30),
    club("zz-cardross", "Cardross", 6, 34, 30),
  ];

  it("with Dunoon clear on 9: 1 place for 3, owed (every way)", () => {
    const rows = [club("zz-dunoon", "Dunoon", 9, 40, 30), ...three];
    for (const o of everyWay(rows, CYCLE, 2)) {
      expect(o).toEqual({
        owed: true,
        certain: [{ clubId: "zz-dunoon", seed: 1 }],
        decisions: [{ why: "line", level: ["zz-ardlui", "zz-balfron", "zz-cardross"], seeds: [2], places: 1 }],
      });
    }
  });

  it("with nobody clear (the three are 1st to 3rd): 2 places for 3, owed, no club certain (every way)", () => {
    const rows = [...three, club("zz-dunoon", "Dunoon", 3, 20, 40)];
    for (const o of everyWay(rows, CYCLE, 2)) {
      expect(o).toEqual({
        owed: true,
        certain: [],
        decisions: [{ why: "line", level: ["zz-ardlui", "zz-balfron", "zz-cardross"], seeds: [1, 2], places: 2 }],
      });
    }
  });

  it("the 2-of-3 record names 2 clubs in seeding order, and the seeds follow it", () => {
    const o = line([...three, club("zz-dunoon", "Dunoon", 3, 20, 40)], CYCLE, 2);
    const record: ClubLineDecision = {
      tied: ["zz-ardlui", "zz-balfron", "zz-cardross"],
      through: ["zz-cardross", "zz-balfron"],
      by: "lot",
    };
    expect(playoffSeeds(o, 2, [record])).toEqual({ seeded: ["zz-cardross", "zz-balfron"], undecided: [] });
  });

  // Partly separated: the same cycle, but holes Cardross 38-30 = +8, Ardlui and
  // Balfron +4. Head-to-head is 0 for all three, so holes are asked: Cardross 2nd,
  // through, NOTHING owed. Ardlui and Balfron go on to holes lost (never back to
  // head-to-head) and share 3rd, below a line at 2.
  const partly = [
    club("zz-dunoon", "Dunoon", 9, 40, 30),
    club("zz-ardlui", "Ardlui", 6, 34, 30),
    club("zz-balfron", "Balfron", 6, 34, 30),
    club("zz-cardross", "Cardross", 6, 38, 30),
  ];

  it("a cycle the holes step partly separates: Cardross through, nothing owed (every way)", () => {
    for (const o of everyWay(partly, CYCLE, 2)) {
      expect(o).toEqual({ owed: false, seeded: ["zz-dunoon", "zz-cardross"] });
    }
  });

  it("the same table with a play-off of 4: Ardlui and Balfron (T3) fill seeds 3 and 4, which pairs differ, so their order is owed", () => {
    // Bracket of 4: 1 v 4, 2 v 3. Whichever is seed 4 plays Dunoon; seed 3 plays Cardross.
    for (const o of everyWay(partly, CYCLE, 4)) {
      expect(o).toEqual({
        owed: true,
        certain: [
          { clubId: "zz-dunoon", seed: 1 },
          { clubId: "zz-cardross", seed: 2 },
        ],
        decisions: [{ why: "seeding", level: ["zz-ardlui", "zz-balfron"], seeds: [3, 4], places: 2 }],
      });
    }
  });

  it("and once holes lost split them (Balfron 36-32, lost 32), nothing is owed: 1 Dunoon, 2 Cardross, 3 Ardlui, 4 Balfron", () => {
    // Ardlui +4 lost 30; Balfron 36-32 = +4 lost 32: the third step puts Ardlui above.
    const rows = partly.map((r) => (r.clubId === "zz-balfron" ? { ...r, holesWon: 36, holesLost: 32 } : r));
    for (const o of everyWay(rows, CYCLE, 4)) {
      expect(o).toEqual({ owed: false, seeded: ["zz-dunoon", "zz-cardross", "zz-ardlui", "zz-balfron"] });
    }
  });
});

describe("a level group above or below the line", () => {
  it("level for seeds 1 and 2 of a 4-club play-off: owed (1 meets 4, 2 meets 3)", () => {
    const rows = [
      club("zz-a", "Ardlui", 10, 34, 30),
      club("zz-b", "Balfron", 10, 34, 30),
      club("zz-c", "Cardross", 8, 30, 30),
      club("zz-d", "Dunoon", 6, 30, 30),
      club("zz-e", "Eskbank", 4, 30, 30),
    ];
    const o = norm(line(rows, h2h([["zz-a", "zz-b", 0]]), 4));
    expect(o).toEqual({
      owed: true,
      certain: [
        { clubId: "zz-c", seed: 3 },
        { clubId: "zz-d", seed: 4 },
      ],
      decisions: [{ why: "seeding", level: ["zz-a", "zz-b"], seeds: [1, 2], places: 2 }],
    });
  });

  it("level for seeds 2 and 3 of a 4-club play-off: they meet each other in round one, so nothing is owed", () => {
    const rows = [
      club("zz-a", "Ardlui", 10, 34, 30),
      club("zz-b", "Balfron", 8, 34, 30),
      club("zz-c", "Cardross", 8, 34, 30),
      club("zz-d", "Dunoon", 6, 30, 30),
    ];
    const o = line(rows, h2h([["zz-b", "zz-c", 0]]), 4);
    expect(o.owed).toBe(false);
    if (!o.owed) {
      expect(o.seeded[0]).toBe("zz-a");
      expect(new Set(o.seeded.slice(1, 3))).toEqual(new Set(["zz-b", "zz-c"]));
      expect(o.seeded[3]).toBe("zz-d");
    }
  });

  it("level for seeds 1 and 2 of a 2-club play-off: the final is the same final, nothing owed", () => {
    const rows = [club("zz-a", "Ardlui", 10, 34, 30), club("zz-b", "Balfron", 10, 34, 30), club("zz-c", "Cardross", 6, 34, 30)];
    expect(line(rows, h2h([]), 2).owed).toBe(false);
  });

  it("an 8-club play-off: level for seeds 4 and 5 (they meet) is not owed; level for seeds 2 and 3 (they do not) is", () => {
    // Bracket of 8: 1 v 8, 4 v 5, 2 v 7, 3 v 6.
    // Points 10 down to 3, one a seed; the two named are given the higher one's points.
    const base = [10, 9, 8, 7, 6, 5, 4, 3];
    const pts = (level: [number, number]) =>
      base.map((p, i) => club(`zz-${i + 1}`, `Club ${8 - i}`, level.includes(i + 1) ? base[level[0] - 1] : p, 30, 30));
    const fourFive = line(pts([4, 5]), h2h([]), 8);
    expect(fourFive.owed).toBe(false);
    const twoThree = norm(line(pts([2, 3]), h2h([]), 8));
    expect(owed(twoThree)).toEqual([{ why: "seeding", level: ["zz-2", "zz-3"], seeds: [2, 3], places: 2 }]);
  });

  it("a group wholly below the line is owed nothing", () => {
    const rows = [
      club("zz-a", "Ardlui", 10, 30, 30),
      club("zz-b", "Balfron", 8, 30, 30),
      club("zz-c", "Cardross", 6, 30, 30),
      club("zz-d", "Dunoon", 6, 30, 30),
    ];
    expect(line(rows, h2h([]), 2)).toEqual({ owed: false, seeded: ["zz-a", "zz-b"] });
  });

  it("two owed at once: the seeding at the top and the line at the bottom", () => {
    // Ardlui and Balfron level on 10 (seeds 1, 2: owed seeding), Cardross 8 (seed 3),
    // Dunoon and Eskbank level on 6 for the one seed left (seed 4: owed at the line).
    const rows = [
      club("zz-a", "Ardlui", 10, 30, 30),
      club("zz-b", "Balfron", 10, 30, 30),
      club("zz-c", "Cardross", 8, 30, 30),
      club("zz-d", "Dunoon", 6, 30, 30),
      club("zz-e", "Eskbank", 6, 30, 30),
    ];
    const o = norm(line(rows, h2h([]), 4));
    expect(owed(o)).toEqual([
      { why: "seeding", level: ["zz-a", "zz-b"], seeds: [1, 2], places: 2 },
      { why: "line", level: ["zz-d", "zz-e"], seeds: [4], places: 1 },
    ]);
    const lineOnly: ClubLineDecision = { tied: ["zz-d", "zz-e"], through: ["zz-e"], by: "lot" };
    const seeds = playoffSeeds(o, 4, [lineOnly]);
    expect(seeds.seeded).toEqual([null, null, "zz-c", "zz-e"]);
    expect(seeds.undecided.map((d) => d.why)).toEqual(["seeding"]);
  });

  it("a chain holding nothing a club has: clubs level on points are level at the line", () => {
    const rows = [club("zz-a", "Ardlui", 10, 40, 20), club("zz-b", "Balfron", 8, 40, 20), club("zz-c", "Cardross", 8, 20, 40)];
    const o = norm(clubLineOutcome(placeClubs(rows, ["toughest-9"], h2h([["zz-b", "zz-c", 1]])), 2));
    expect(owed(o)).toEqual([{ why: "line", level: ["zz-b", "zz-c"], seeds: [2], places: 1 }]);
  });
});

describe("CONTROL: clubs separated by points owe nothing", () => {
  it("the top two by points are seeds 1 and 2, whatever the names and the entry order", () => {
    const rows = [
      club("zz-a", "Ardlui", 4, 50, 0),
      club("zz-b", "Balfron", 9, 0, 50),
      club("zz-c", "Cardross", 7, 30, 30),
    ];
    for (const o of everyWay(rows, h2h([["zz-a", "zz-b", 1]]), 2)) {
      expect(o).toEqual({ owed: false, seeded: ["zz-b", "zz-c"] });
    }
  });

  it("no play-offs, or too few clubs for the bracket: nothing to seed, nothing owed", () => {
    const rows = [club("zz-a", "Ardlui", 6, 30, 30), club("zz-b", "Balfron", 6, 30, 30)];
    expect(line(rows, h2h([]), 0)).toEqual({ owed: false, seeded: [] });
    expect(line(rows, h2h([]), 4)).toEqual({ owed: false, seeded: [] });
  });
});

describe("FB2 (d): a record stands only for the group it was made for", () => {
  const rows = [
    club("zz-dunoon", "Dunoon", 10, 40, 30),
    club("zz-ardlui", "Ardlui", 8, 34, 30),
    club("zz-balfron", "Balfron", 8, 34, 30),
    club("zz-cardross", "Cardross", 4, 34, 30),
  ];
  const met = h2h([["zz-ardlui", "zz-balfron", 0]]);
  const group = owed(line(rows, met, 2))[0];
  const good: ClubLineDecision = { tied: ["zz-ardlui", "zz-balfron"], through: ["zz-ardlui"], by: "lot" };

  it("stands when it names exactly the level group and as many clubs as places", () => {
    expect(lineDecisionStands(good, group)).toBe(true);
  });

  it.each([
    ["through names two clubs for one place", { ...good, through: ["zz-ardlui", "zz-balfron"] }],
    ["through names nobody", { ...good, through: [] }],
    ["through names a club outside the group", { ...good, through: ["zz-cardross"] }],
    ["tied is missing a club of the group", { ...good, tied: ["zz-ardlui"] }],
    ["tied holds a club that is not level", { ...good, tied: ["zz-ardlui", "zz-balfron", "zz-cardross"] }],
    ["tied repeats a club", { ...good, tied: ["zz-ardlui", "zz-ardlui", "zz-balfron"] }],
    ["through repeats a club", { tied: ["zz-ardlui", "zz-balfron"], through: ["zz-ardlui", "zz-ardlui"], by: "lot" }],
    ["by is not a play-off or a lot", { ...good, by: "name" as unknown as ClubLineDecision["by"] }],
  ])("does not stand when %s", (_why, record) => {
    expect(lineDecisionStands(record as ClubLineDecision, group)).toBe(false);
  });

  it("a corrected result that brings Cardross into the group makes the decision owed again", () => {
    // Cardross's late result lifts it to 8 points, head-to-head 0 with both and
    // 34-30: the level group is now three clubs, and the record for two applies to nobody.
    const corrected = rows.map((r) => (r.clubId === "zz-cardross" ? { ...r, points: 8 } : r));
    const o = line(corrected, h2h([["zz-ardlui", "zz-balfron", 0], ["zz-cardross", "zz-ardlui", 0], ["zz-cardross", "zz-balfron", 0]]), 2);
    expect(norm(o)).toEqual({
      owed: true,
      certain: [{ clubId: "zz-dunoon", seed: 1 }],
      decisions: [{ why: "line", level: ["zz-ardlui", "zz-balfron", "zz-cardross"], seeds: [2], places: 1 }],
    });
    expect(playoffSeeds(o, 2, [good])).toEqual({ seeded: ["zz-dunoon", null], undecided: owed(o) });
  });
});
