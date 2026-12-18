import { describe, it, expect } from "vitest";
import { resolveSingleMatch, type SeededPlayer, type SingleMatchRule } from "@/lib/domain/single-match";
import { readSource } from "../../__tests__/source";

/**
 * FC2: A SEEDED FINAL NEVER TAKES A PLAYER FROM A TIE NOBODY BROKE.
 *
 * A round set to "first against second" (or seed N against seed M) read LIST
 * positions: `standingIds[rule.a - 1]`. With Bea and Cat level on 2nd and
 * nothing separating them, whichever the list held second played the final,
 * and the round looked properly drawn.
 *
 * The ruling: the rule sees PLACES. A tie at the line is the committee's to
 * settle (Committee Procedures 5A: its published tie rule, which is already in
 * the place the board prints; a play-off; or the committee naming the two).
 *
 * Every expectation below is worked by hand, by SEATS: a place shared by k
 * players starting at p covers seats p .. p+k-1 (the next player is p+k, as a
 * results sheet numbers it). A rule's two seats are drawn only when every
 * player covering either seat is inside the two seats. The code counts places;
 * this file writes the seats out.
 */

const RULE_1V2: SingleMatchRule = { kind: "seeds", a: 1, b: 2 };
const seeds = (a: number, b: number): SingleMatchRule => ({ kind: "seeds", a, b });

/** Invented players. Ids are opaque so nothing can lean on their order. */
const ANN = { id: "q7", name: "Ann" };
const BEA = { id: "c2", name: "Bea" };
const CAT = { id: "x9", name: "Cat" };
const DAN = { id: "a1", name: "Dan" };
const EVE = { id: "m5", name: "Eve" };

const at = (p: { id: string; name: string }, place: number): SeededPlayer => ({ ...p, place });

const resolve = (rule: SingleMatchRule, standing: SeededPlayer[]) =>
  resolveSingleMatch(rule, {
    standing,
    standingHeld: "",
    winnerOfStage: () => null,
    fieldIds: standing.map((s) => s.id),
  });

/** The pair as a set of ids — who is A and who is B changes nothing. */
const pairOf = (r: ReturnType<typeof resolve>) =>
  r.pairing ? [r.pairing.playerAId, r.pairing.playerBId].sort() : null;
const ids = (...ps: Array<{ id: string }>) => ps.map((p) => p.id).sort();

function permutations<T>(list: readonly T[]): T[][] {
  if (list.length <= 1) return [[...list]];
  return list.flatMap((head, i) =>
    permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [head, ...rest]),
  );
}

describe("a seeded final reads places, never list positions", () => {
  it("CONTROL: places 1, 2, 3 and first against second gives 1st v 2nd", () => {
    // Seat 1: Ann alone on 1st. Seat 2: Bea alone on 2nd. Both seats filled.
    const r = resolve(RULE_1V2, [at(ANN, 1), at(BEA, 2), at(CAT, 3)]);
    expect(pairOf(r)).toEqual(ids(ANN, BEA));
    expect(r.problem).toBe("");
  });

  it("1, T2, T2 with first against second: no pairing, and the sentence names both level players and 2nd", () => {
    // Bea and Cat share 2nd, which covers seats 2 and 3. Seat 3 is not one of
    // the rule's two seats, so seat 2 has two claimants and nothing decides.
    const r = resolve(RULE_1V2, [at(ANN, 1), at(BEA, 2), at(CAT, 2)]);
    expect(r.pairing).toBeNull();
    expect(r.problem).toContain("Bea");
    expect(r.problem).toContain("Cat");
    expect(r.problem).toContain("2nd");
    expect(r.problem).not.toContain("Ann");
    expect(r.problem).toMatch(/committee/i);
  });

  it("T1, T1, 3 with first against second: the two level players ARE the final", () => {
    // Ann and Bea share 1st: seats 1 and 2, exactly the rule's seats.
    const r = resolve(RULE_1V2, [at(ANN, 1), at(BEA, 1), at(CAT, 3)]);
    expect(pairOf(r)).toEqual(ids(ANN, BEA));
    expect(r.problem).toBe("");
  });

  it("T1, T1, T1 with first against second: no pairing, all three named", () => {
    // 1st shared by three covers seats 1, 2 and 3; seat 3 is outside.
    const r = resolve(RULE_1V2, [at(ANN, 1), at(BEA, 1), at(CAT, 1)]);
    expect(r.pairing).toBeNull();
    for (const name of ["Ann", "Bea", "Cat"]) expect(r.problem).toContain(name);
    expect(r.problem).toContain("1st");
  });

  it("seed 3 against seed 4 on 1, 2, T3, T3, T3: no pairing", () => {
    // 3rd shared by three covers seats 3, 4 and 5; seat 5 is outside.
    const r = resolve(seeds(3, 4), [at(ANN, 1), at(BEA, 2), at(CAT, 3), at(DAN, 3), at(EVE, 3)]);
    expect(r.pairing).toBeNull();
    for (const name of ["Cat", "Dan", "Eve"]) expect(r.problem).toContain(name);
    expect(r.problem).toContain("3rd");
    expect(r.problem).not.toContain("Ann");
    expect(r.problem).not.toContain("Bea");
  });

  it("seed 2 against seed 3 on 1, T2, T2, 4: pairs the two level players", () => {
    // 2nd shared by two covers seats 2 and 3, exactly the rule's seats.
    const r = resolve(seeds(2, 3), [at(ANN, 1), at(BEA, 2), at(CAT, 2), at(DAN, 4)]);
    expect(pairOf(r)).toEqual(ids(BEA, CAT));
  });

  it("a tie below the line changes nothing: 1, 2, T3, T3 with first against second", () => {
    const r = resolve(RULE_1V2, [at(ANN, 1), at(BEA, 2), at(CAT, 3), at(DAN, 3)]);
    expect(pairOf(r)).toEqual(ids(ANN, BEA));
  });

  it("seed 1 against seed 3 on T1, T1, 3: the shared 1st spills onto seat 2, so no pairing", () => {
    // 1st shared by two covers seats 1 and 2; seat 2 is not one of {1, 3}.
    const r = resolve(seeds(1, 3), [at(ANN, 1), at(BEA, 1), at(CAT, 3)]);
    expect(r.pairing).toBeNull();
    expect(r.problem).toContain("1st");
    expect(r.problem).not.toContain("Cat");
  });

  it("both seats in two different ties: both places are named", () => {
    // Seed 1 v seed 3 on T1, T1, T3, T3: seat 1 is in {1, 2}, seat 3 in {3, 4}.
    const r = resolve(seeds(1, 3), [at(ANN, 1), at(BEA, 1), at(CAT, 3), at(DAN, 3)]);
    expect(r.pairing).toBeNull();
    for (const word of ["Ann", "Bea", "Cat", "Dan", "1st", "3rd"]) expect(r.problem).toContain(word);
  });

  it("a countback that DID split them is already in the places: 1, 2, 3 is drawn", () => {
    // Bea and Cat level on the score, Bea better over the last nine: the board
    // prints 2 and 3, and the seed rule takes that ruling as the board made it.
    const r = resolve(RULE_1V2, [at(ANN, 1), at(CAT, 3), at(BEA, 2)]);
    expect(pairOf(r)).toEqual(ids(ANN, BEA));
  });
});

describe("no answer depends on entry order, a name or an id", () => {
  const cells: Array<{ rule: SingleMatchRule; standing: SeededPlayer[] }> = [
    { rule: RULE_1V2, standing: [at(ANN, 1), at(BEA, 2), at(CAT, 3)] },
    { rule: RULE_1V2, standing: [at(ANN, 1), at(BEA, 2), at(CAT, 2)] },
    { rule: RULE_1V2, standing: [at(ANN, 1), at(BEA, 1), at(CAT, 3)] },
    { rule: RULE_1V2, standing: [at(ANN, 1), at(BEA, 1), at(CAT, 1)] },
    { rule: seeds(3, 4), standing: [at(ANN, 1), at(BEA, 2), at(CAT, 3), at(DAN, 3), at(EVE, 3)] },
    { rule: seeds(2, 3), standing: [at(ANN, 1), at(BEA, 2), at(CAT, 2), at(DAN, 4)] },
  ];

  it("every entry order of each cell gives the same pair, or the same refusal word for word", () => {
    for (const { rule, standing } of cells) {
      const first = resolve(rule, standing);
      for (const order of permutations(standing)) {
        const r = resolve(rule, order);
        expect(pairOf(r), JSON.stringify(order)).toEqual(pairOf(first));
        expect(r.problem, JSON.stringify(order)).toBe(first.problem);
      }
    }
  });

  it("swapping who carries which name and id swaps nothing about who is drawn", () => {
    // The same places handed to people named in the reverse order: the
    // decision follows the PLACE, whoever holds it.
    const renamed = [
      { id: "zz-1", name: "Zed" },
      { id: "aa-2", name: "Yan" },
      { id: "mm-3", name: "Xia" },
    ];
    const level = resolve(RULE_1V2, [at(renamed[0], 1), at(renamed[1], 2), at(renamed[2], 2)]);
    expect(level.pairing).toBeNull();
    const clear = resolve(RULE_1V2, [at(renamed[0], 1), at(renamed[1], 2), at(renamed[2], 3)]);
    expect(pairOf(clear)).toEqual(ids(renamed[0], renamed[1]));
  });
});

describe("the other two kinds are untouched", () => {
  it("stage-winners and named do not read the standing at all", () => {
    const standing = [at(ANN, 1), at(BEA, 1), at(CAT, 1)];
    const winners: Record<string, string> = { s1: ANN.id, s2: CAT.id };
    const w = resolveSingleMatch(
      { kind: "stage-winners", a: "s1", b: "s2" },
      { standing, standingHeld: "", winnerOfStage: (id) => winners[id] ?? null, fieldIds: standing.map((s) => s.id) },
    );
    expect(w.pairing).toEqual({ playerAId: ANN.id, playerBId: CAT.id });
    const n = resolveSingleMatch(
      { kind: "named", a: BEA.id, b: CAT.id },
      { standing, standingHeld: "", winnerOfStage: () => null, fieldIds: standing.map((s) => s.id) },
    );
    expect(n.pairing).toEqual({ playerAId: BEA.id, playerBId: CAT.id });
  });
});

/**
 * ONE RULE: the service hands over the place each board prints (`rank`), never
 * a ranking of its own. A `sort(`, an index or a counter in the standing it
 * builds would be a second ranking that can disagree with the board.
 */
function standingExpression(source: string): string {
  const start = source.indexOf("standing:");
  const end = source.indexOf("winnerOfStage:", start);
  return start >= 0 && end > start ? source.slice(start, end) : "";
}

function secondRankingIn(expr: string): string[] {
  const faults: string[] = [];
  if (!expr) return ["no standing expression found"];
  for (const banned of ["sort(", "toSorted(", "indexOf(", "findIndex(", "i + 1", "index"]) {
    if (expr.includes(banned)) faults.push(`builds its own order with ${banned}`);
  }
  if (!expr.includes("place: s.rank")) faults.push("the stroke board's place (s.rank) is not what it passes");
  if (!expr.includes("place: r.rank")) faults.push("the match board's place (r.rank) is not what it passes");
  return faults;
}

describe("services/single-match.ts passes the board's own places", () => {
  it("the standing it builds reads rank from both boards, and never re-ranks", () => {
    const expr = standingExpression(readSource("src", "lib", "services", "single-match.ts"));
    expect(expr).not.toBe("");
    expect(secondRankingIn(expr)).toEqual([]);
  });

  it("CONTROL: the check refuses a positional place and a sort", () => {
    const planted = [
      "standing: state.isStroke",
      "  ? state.strokeStandings.filter((s) => s.ranked).map((s, i) => ({ id: s.player.id, name: s.player.name, place: i + 1 }))",
      "  : [...state.overall].sort((x, y) => y.stats.totalPoints - x.stats.totalPoints).map((r) => ({ id: r.player.id, name: r.player.name, place: r.rank })),",
      "winnerOfStage: winnerOfStageFrom(matches),",
    ].join("\n");
    const faults = secondRankingIn(standingExpression(planted));
    expect(faults).toContain("builds its own order with sort(");
    expect(faults).toContain("builds its own order with i + 1");
    expect(faults).toContain("the stroke board's place (s.rank) is not what it passes");
  });
});
