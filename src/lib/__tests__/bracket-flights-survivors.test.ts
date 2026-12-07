import { describe, it, expect } from "vitest";
import {
  FLIGHT_CRITERIA,
  flightNames,
  flightsNote,
  parseFlightPlan,
  planFlights,
  planRenamed,
  planReseeded,
  planWithPlayerAdded,
  planWithPlayerMoved,
  proposeShapes,
  seededOrder,
  topDownCounts,
  type FlightEntrant,
  type FlightPlan,
} from "@/lib/domain/bracket-flights";

/**
 * J49 — MUTANTS THE KNOCKOUT-IN-FLIGHTS TESTS LET LIVE (7 Dec 2026).
 *
 * `npm run mutation` changes one thing at a time in `bracket-flights.ts` and runs the suite; these are
 * the changes nothing noticed, each now pinned by a case worked from the rule it breaks, not from the
 * code's own expression:
 *
 *  - how a shape is worded to a club secretary ("3 flights of 8 and 2 of 5"), counted by hand;
 *  - the draw's own refusals and the sentences that go with them;
 *  - who stands first in a bracket: lowest handicap first, a player with none after everybody who has one,
 *    equal names told apart by id, a qualifying place before a handicap;
 *  - "at random" dealt round the brackets in turn, skipping a bracket that is full, from a seeded shuffle
 *    that is checked against a SECOND implementation (BigInt arithmetic) of the FNV-1a hash and the
 *    mulberry32 generator its own comment names;
 *  - a stored plan read back: a blank id, a stray number, a flight of exactly two.
 *
 * Mutants that are provably equivalent (no input, through the public functions, can tell them apart) are
 * named at the foot of this file, so a later reader does not hunt for a test that cannot exist.
 */

const e = (id: string, name: string, handicapIndex: number | null, extra: Partial<FlightEntrant> = {}): FlightEntrant => ({
  id,
  name,
  handicapIndex,
  ...extra,
});

/** `n` entrants zz-a, zz-b, ... with names in the same order (so a sort by name is a sort by id). */
function entrants(n: number, handicap: (i: number) => number | null = (i) => i): FlightEntrant[] {
  return Array.from({ length: n }, (_, i) => e(`zz-${String.fromCharCode(97 + i)}`, `Zz Name ${String.fromCharCode(97 + i)}`, handicap(i)));
}

function ok(r: ReturnType<typeof planFlights>): FlightPlan {
  if (!r.ok) throw new Error(`expected a plan, was refused: ${r.error}`);
  return r.plan;
}

function refusal(r: ReturnType<typeof planFlights>): string {
  if (r.ok) throw new Error("expected a refusal, got a plan");
  return r.error;
}

/**
 * A SECOND IMPLEMENTATION of the shuffle `seededOrder` documents: FNV-1a (32-bit) over the seed's UTF-16
 * code units, then mulberry32, then Fisher-Yates from the end. Unsigned BigInt arithmetic modulo 2^32
 * where the code uses Math.imul and `>>> 0`, so a slip in either's 32-bit arithmetic shows as a different
 * order, not as the same slip twice.
 */
function referenceShuffle<T>(items: T[], seed: string): T[] {
  const M = 0xffffffffn;
  const mul = (a: bigint, b: bigint) => (a * b) & M;
  let h = 2166136261n;
  for (let i = 0; i < seed.length; i += 1) h = mul(h ^ BigInt(seed.charCodeAt(i)), 16777619n);
  let s = h;
  const next = () => {
    s = (s + 0x6d2b79f5n) & M;
    let t = mul(s ^ (s >> 15n), s | 1n);
    t = (t ^ ((t + mul(t ^ (t >> 7n), t | 61n)) & M)) & M;
    return Number((t ^ (t >> 14n)) & M) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

describe("the words a club reads (J49)", () => {
  it("names the four ways to divide a field, each with its sentence", () => {
    expect(FLIGHT_CRITERIA.map((c) => [c.key, c.label])).toEqual([
      ["handicap", "By handicap"],
      ["flights", "By the flights you already have"],
      ["random", "Evenly, at random"],
      ["qualifying", "By qualifying score"],
    ]);
    for (const c of FLIGHT_CRITERIA) expect(c.blurb.length, `${c.key} has a sentence`).toBeGreaterThan(40);
  });

  it("names the brackets top first: the Championship flight, then First to Twelfth, then by number", () => {
    expect(flightNames(0)).toEqual([]);
    expect(flightNames(1)).toEqual(["Main draw"]);
    expect(flightNames(13)).toEqual([
      "Championship flight",
      "First flight",
      "Second flight",
      "Third flight",
      "Fourth flight",
      "Fifth flight",
      "Sixth flight",
      "Seventh flight",
      "Eighth flight",
      "Ninth flight",
      "Tenth flight",
      "Eleventh flight",
      "Twelfth flight",
    ]);
    // Past the twelfth the words run out and the bracket is numbered the way every screen numbers a flight.
    expect(flightNames(14)[13]).toBe("Flight 14");
  });

  it("says what the flights panel may and may not do, by what locked it", () => {
    expect(flightsNote("results")).toBe("Results are in, so the flights are fixed. Each is its own knockout.");
    expect(flightsNote("completed")).toBe("This tournament is completed, so the flights are fixed. Each is its own knockout.");
    expect(flightsNote(null)).toBe("Each is its own knockout. You can move players, reseed and rename until the first result is recorded.");
  });

  it("words each shape the way a secretary writes it on the sheet, counted by hand", () => {
    // 5 players: one bracket, nothing to divide.
    expect(proposeShapes(5).map((s) => s.label)).toEqual(["One bracket of 5"]);
    // 16: one bracket of 16, or two of eight.
    expect(proposeShapes(16).map((s) => [s.counts, s.label])).toEqual([
      [[16], "One bracket of 16"],
      [[8, 8], "2 flights of 8"],
    ]);
    // 52: 32+20; three of 16 and the four left; six of 8 and the four left.
    expect(proposeShapes(52).map((s) => s.label)).toEqual([
      "One bracket of 52",
      "One flight of 32 and one of 20",
      "3 flights of 16 and one of 4",
      "6 flights of 8 and one of 4",
    ]);
    // 34: a remainder of two is shared with the flight above, so the last two flights are the same size.
    expect(proposeShapes(34).map((s) => [s.counts, s.label])).toEqual([
      [[34], "One bracket of 34"],
      [[17, 17], "2 flights of 17"],
      [[16, 9, 9], "One flight of 16 and 2 of 9"],
      [[8, 8, 8, 5, 5], "3 flights of 8 and 2 of 5"],
    ]);
    // 33: a remainder of one is shared too, and the three flights differ: "A, B and C" with commas between.
    expect(proposeShapes(33).find((s) => s.counts.join() === "16,9,8")?.label).toBe("One flight of 16, one of 9 and one of 8");
  });

  it("offers the two-flight split from sixteen and not a player sooner", () => {
    expect(proposeShapes(15).map((s) => s.counts)).toEqual([[15]]);
    expect(proposeShapes(16).map((s) => s.counts)).toContainEqual([8, 8]);
  });

  it("recommends the fewest empty places, and among equals the fewest brackets", () => {
    // 32: every shape fills its brackets, so there is nothing to choose on byes: the one bracket.
    const thirtyTwo = proposeShapes(32);
    expect(thirtyTwo.map((s) => s.byes)).toEqual([0, 0, 0]);
    expect(thirtyTwo.filter((s) => s.recommended).map((s) => s.counts)).toEqual([[32]]);
    // 48: one bracket would leave 16 empty places; 32+16 leaves none and is the fewest brackets that leave none.
    const fortyEight = proposeShapes(48);
    expect(fortyEight.find((s) => s.counts.length === 1)?.byes).toBe(16);
    expect(fortyEight.filter((s) => s.recommended).map((s) => s.counts)).toEqual([[32, 16]]);
  });

  it("builds the shapes list from the table of flight sizes: 64 only above 64, 8 from 9", () => {
    expect(topDownCounts(1, 8)).toEqual([]);
    expect(topDownCounts(2, 8)).toEqual([2]);
    expect(topDownCounts(5, 8)).toEqual([5]);
    expect(topDownCounts(5, 1)).toEqual([]);
    expect(topDownCounts(4, 2)).toEqual([2, 2]);
  });
});

describe("the same shuffle, from a second implementation (J49)", () => {
  const ten = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

  it("agrees with the reference for a seed, an empty seed and a long seed", () => {
    for (const seed of ["zz-seed", "", "zz-other", "zz-a-seed-that-is-a-good-deal-longer-than-the-others-0123456789"]) {
      expect(seededOrder(ten, seed), `seed "${seed}"`).toEqual(referenceShuffle(ten, seed));
    }
  });

  it("is pinned to one worked order, so a change to the hash or the generator cannot go unseen", () => {
    expect(referenceShuffle(ten, "zz-seed")).toEqual([4, 6, 7, 5, 8, 3, 2, 1, 9, 0]);
    expect(seededOrder(ten, "zz-seed")).toEqual([4, 6, 7, 5, 8, 3, 2, 1, 9, 0]);
    expect(seededOrder(ten, "")).toEqual([7, 1, 5, 3, 0, 8, 2, 9, 4, 6]);
  });

  it("leaves what it was given alone, and keeps everybody exactly once", () => {
    const given = [...ten];
    const out = seededOrder(given, "zz-seed");
    expect(given).toEqual(ten);
    expect([...out].sort((a, b) => a - b)).toEqual(ten);
  });
});

describe("who stands first in a bracket (J49)", () => {
  it("puts the lowest handicap first, and a player with none after everybody who has one, by name among themselves", () => {
    const field = [
      e("zz-n3", "Zz Charlie", null),
      e("zz-h2", "Zz Hotel", 9.4),
      e("zz-n1", "Zz Alpha", null),
      e("zz-h1", "Zz India", 2.1),
      e("zz-n2", "Zz Bravo", null),
      e("zz-h3", "Zz Juliet", 9.4),
    ];
    const plan = ok(planFlights(field, "handicap", [6]));
    // 2.1; then the two 9.4s told apart by name; then the three with none, by name.
    expect(plan.brackets[0].playerIds).toEqual(["zz-h1", "zz-h2", "zz-h3", "zz-n1", "zz-n2", "zz-n3"]);
  });

  it("puts a player with a handicap ahead of one with none wherever each stands in the entry list, and the reverse", () => {
    const withNoneFirst = ok(planFlights([e("zz-a", "Zz Aa", null), e("zz-b", "Zz Bb", 30)], "handicap", [2]));
    expect(withNoneFirst.brackets[0].playerIds).toEqual(["zz-b", "zz-a"]);
    const withNoneLast = ok(planFlights([e("zz-b", "Zz Bb", 30), e("zz-a", "Zz Aa", null)], "handicap", [2]));
    expect(withNoneLast.brackets[0].playerIds).toEqual(["zz-b", "zz-a"]);
    // A player with none and a player with a good handicap: the name must not decide it.
    const nameWouldPutNoneFirst = ok(planFlights([e("zz-z", "Zz Zulu", 0), e("zz-a", "Zz Aaa", null)], "handicap", [2]));
    expect(nameWouldPutNoneFirst.brackets[0].playerIds).toEqual(["zz-z", "zz-a"]);
  });

  it("tells two players of the same name and handicap apart by their id, whatever order they were entered in", () => {
    const plan = ok(
      planFlights([e("zz-b", "Zz Same", 10), e("zz-a", "Zz Same", 10), e("zz-c", "Zz Same", 10), e("zz-0", "Zz Same", 10)], "handicap", [4]),
    );
    expect(plan.brackets[0].playerIds).toEqual(["zz-0", "zz-a", "zz-b", "zz-c"]);
  });

  it("divides by handicap and ignores a qualifying place the player happens to carry", () => {
    // qualifying places run the OTHER way to handicap
    const field = [
      e("zz-a", "Zz Aa", 1, { qualifyingRank: 5 }),
      e("zz-b", "Zz Bb", 2, { qualifyingRank: 4 }),
      e("zz-c", "Zz Cc", 3, { qualifyingRank: 3 }),
      e("zz-d", "Zz Dd", 4, { qualifyingRank: 2 }),
      e("zz-e", "Zz Ee", 5, { qualifyingRank: 1 }),
    ];
    expect(ok(planFlights(field, "handicap", [5])).brackets[0].playerIds).toEqual(["zz-a", "zz-b", "zz-c", "zz-d", "zz-e"]);
  });

  it("divides by qualifying place: best qualifier first, equal places told apart by handicap", () => {
    const field = [
      e("zz-a", "Zz Aa", 1, { qualifyingRank: 5 }),
      e("zz-b", "Zz Bb", 9, { qualifyingRank: 2 }),
      e("zz-c", "Zz Cc", 3, { qualifyingRank: 3 }),
      e("zz-d", "Zz Dd", 4, { qualifyingRank: 1 }),
      e("zz-e", "Zz Ee", 2, { qualifyingRank: 2 }),
      e("zz-f", "Zz Ff", 6, { qualifyingRank: 4 }),
    ];
    // 1: d. 2 and 2: e (2) before b (9). then c (3rd), f (4th), a (5th).
    expect(ok(planFlights(field, "qualifying", [3, 3])).brackets.map((b) => b.playerIds)).toEqual([
      ["zz-d", "zz-e", "zz-b"],
      ["zz-c", "zz-f", "zz-a"],
    ]);
  });
});

describe("what the draw refuses, in the words it gives (J49)", () => {
  it("refuses a qualifying division where somebody has no place yet", () => {
    const field = [e("zz-a", "Zz Aa", 1, { qualifyingRank: 1 }), e("zz-b", "Zz Bb", 2, { qualifyingRank: 2 }), e("zz-c", "Zz Cc", 3)];
    expect(refusal(planFlights(field, "qualifying", [3]))).toBe(
      "Not everybody has a qualifying place. Divide by handicap instead, or finish the qualifying round.",
    );
  });

  it("refuses counts that are not whole numbers, however many of them are", () => {
    const ten = entrants(10);
    // one fractional count among whole ones: the total (10) is right, so only the whole-number rule can refuse it
    expect(refusal(planFlights(ten, "handicap", [5, 2.5, 2.5]))).toBe("Say how many players each bracket holds.");
    expect(refusal(planFlights(ten, "handicap", [7.5, 2.5]))).toBe("Say how many players each bracket holds.");
    expect(refusal(planFlights(ten, "handicap", []))).toBe("Say how many players each bracket holds.");
  });

  it("divides by the tournament's own flights: a flight of two is a bracket, a flight of one is refused by name", () => {
    const field = [
      e("zz-a", "Zz Aa", 3, { flight: "A" }),
      e("zz-b", "Zz Bb", 1, { flight: "A" }),
      e("zz-c", "Zz Cc", 2, { flight: "B" }),
      e("zz-d", "Zz Dd", 4, { flight: "B" }),
      e("zz-e", "Zz Ee", 5, { flight: "B" }),
    ];
    const plan = ok(planFlights(field, "flights", []));
    expect(plan.brackets.map((b) => [b.name, b.playerIds])).toEqual([
      ["A", ["zz-b", "zz-a"]],
      ["B", ["zz-c", "zz-d", "zz-e"]],
    ]);
    const lone = [...field.slice(0, 4), e("zz-e", "Zz Ee", 5, { flight: "Gold" })];
    expect(refusal(planFlights(lone, "flights", []))).toBe("Gold has one player, who would have nobody to play.");
  });

  it("reads a player with no flight property, or a null one, as in no flight", () => {
    const some = [e("zz-a", "Zz Aa", 1, { flight: "A" }), e("zz-b", "Zz Bb", 2, { flight: "A" }), e("zz-c", "Zz Cc", 3), e("zz-d", "Zz Dd", 4, { flight: null })];
    expect(refusal(planFlights(some, "flights", []))).toBe("2 of the field are in no flight yet. Put them in one, or divide the field another way.");
    const none = [e("zz-a", "Zz Aa", 1), e("zz-b", "Zz Bb", 2)];
    expect(refusal(planFlights(none, "flights", []))).toBe("This tournament has no flights to divide by.");
  });

  it("treats a flight written with stray spaces as the same flight", () => {
    const field = [e("zz-a", "Zz Aa", 1, { flight: " A " }), e("zz-b", "Zz Bb", 2, { flight: "A" }), e("zz-c", "Zz Cc", 3, { flight: "A  " })];
    const plan = ok(planFlights(field, "flights", []));
    expect(plan.brackets).toHaveLength(1);
    expect(plan.brackets[0].name).toBe("A");
    expect(plan.brackets[0].playerIds).toEqual(["zz-a", "zz-b", "zz-c"]);
  });
});

describe("at random: dealt round the brackets in turn, a full bracket skipped (J49)", () => {
  // entrants zz-a.. in name order, so the field the code shuffles is zz-a.. and the expectation below is
  // the reference shuffle of exactly that list.
  const names = (n: number) => entrants(n).map((x) => x.id);

  it("deals one to each bracket in turn, and keeps dealing to the one with room once the others are full", () => {
    const seed = "zz-deal";
    const s = referenceShuffle(names(7), seed);
    // [2,5]: s0 b0, s1 b1, s2 b0, s3 b1, then b0 is full: s4 s5 s6 all to b1.
    expect(ok(planFlights(entrants(7), "random", [2, 5], seed)).brackets.map((b) => b.playerIds)).toEqual([
      [s[0], s[2]],
      [s[1], s[3], s[4], s[5], s[6]],
    ]);
    // [5,2]: b1 fills at s3; s4 b0, then b1 is full so s5, s6 go to b0.
    expect(ok(planFlights(entrants(7), "random", [5, 2], seed)).brackets.map((b) => b.playerIds)).toEqual([
      [s[0], s[2], s[4], s[5], s[6]],
      [s[1], s[3]],
    ]);
    // [2,2,3]: s0 b0, s1 b1, s2 b2, s3 b0, s4 b1, s5 b2, then b0 and b1 are full: s6 to b2.
    expect(ok(planFlights(entrants(7), "random", [2, 2, 3], seed)).brackets.map((b) => b.playerIds)).toEqual([
      [s[0], s[3]],
      [s[1], s[4]],
      [s[2], s[5], s[6]],
    ]);
  });

  it("with no seed given, deals from the empty seed: the same draw every time", () => {
    const s = referenceShuffle(names(6), "");
    const plan = ok(planFlights(entrants(6), "random", [3, 3]));
    expect(plan.brackets.map((b) => b.playerIds)).toEqual([
      [s[0], s[2], s[4]],
      [s[1], s[3], s[5]],
    ]);
    expect(ok(planFlights(entrants(6), "random", [3, 3]))).toEqual(plan);
  });

  it("names, sizes and counts each bracket it deals", () => {
    const plan = ok(planFlights(entrants(7), "random", [2, 5], "zz-deal"));
    expect(plan.brackets.map((b) => [b.name, b.size, b.byes, b.rounds])).toEqual([
      ["Championship flight", 2, 0, 1],
      ["First flight", 8, 3, 3],
    ]);
  });
});

describe("moving, adding, seeding and naming (J49)", () => {
  /** Three brackets of 3, 3 and 4. */
  const threeBrackets = () => ok(planFlights(entrants(10), "handicap", [3, 3, 4]));

  it("refuses a move to a bracket that does not exist, and leaves the draw as it was", () => {
    const plan = threeBrackets();
    for (const to of [-1, 3, 99]) {
      const r = planWithPlayerMoved(plan, "zz-a", to);
      expect(r, `to ${to}`).toEqual({ ok: false, error: "There is no such bracket." });
    }
  });

  it("refuses a player who is not in the draw, in so many words", () => {
    expect(planWithPlayerMoved(threeBrackets(), "zz-nobody", 1)).toEqual({ ok: false, error: "That player is not in this draw." });
  });

  it("lets a bracket of three give a player away (two are left, and two can play), but not a bracket of two", () => {
    const plan = threeBrackets();
    const r = planWithPlayerMoved(plan, "zz-a", 2);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.plan.brackets[0].playerIds).toEqual(["zz-b", "zz-c"]);
      expect(r.plan.brackets[2].playerIds).toEqual(["zz-g", "zz-h", "zz-i", "zz-j", "zz-a"]);
    }
    const twoLeft = ok(planFlights(entrants(6), "handicap", [2, 4]));
    expect(planWithPlayerMoved(twoLeft, "zz-a", 1)).toEqual({
      ok: false,
      error: "Championship flight would be left with one player, who would have nobody to play.",
    });
  });

  it("puts the moved player in the one bracket asked for and leaves every other bracket as it was", () => {
    const plan = threeBrackets();
    const r = planWithPlayerMoved(plan, "zz-a", 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.brackets[1].playerIds).toEqual(["zz-d", "zz-e", "zz-f", "zz-a"]);
    // the third bracket did not gain anybody: same object, same people
    expect(r.plan.brackets[2]).toBe(plan.brackets[2]);
    expect(r.plan.brackets[2].playerIds).toEqual(["zz-g", "zz-h", "zz-i", "zz-j"]);
  });

  it("adds a late entrant at the foot of the bracket asked for, at any real position including the first", () => {
    const plan = threeBrackets();
    for (const to of [0, 1, 2]) {
      const r = planWithPlayerAdded(plan, "zz-late", to);
      expect(r.ok, `to ${to}`).toBe(true);
      if (r.ok) {
        expect(r.plan.brackets[to].playerIds.at(-1)).toBe("zz-late");
        expect(r.plan.brackets.flatMap((b) => b.playerIds).filter((id) => id === "zz-late")).toHaveLength(1);
      }
    }
    expect(planWithPlayerAdded(plan, "zz-late", -1)).toEqual({ ok: false, error: "There is no such bracket." });
    expect(planWithPlayerAdded(plan, "zz-late", 3)).toEqual({ ok: false, error: "There is no such bracket." });
    expect(planWithPlayerAdded(plan, "zz-a", 0)).toEqual({ ok: false, error: "That player is already in the draw." });
  });

  it("reseeds only with the same players, each once, and says so", () => {
    const plan = threeBrackets();
    const refused = { ok: false, error: "A seeding has to list the same players, each once." };
    expect(planReseeded(plan, 7, ["zz-a"])).toEqual({ ok: false, error: "There is no such bracket." });
    expect(planReseeded(plan, 0, ["zz-a", "zz-b"])).toEqual(refused);
    expect(planReseeded(plan, 0, ["zz-a", "zz-b", "zz-b"])).toEqual(refused);
    expect(planReseeded(plan, 0, ["zz-a", "zz-b", "zz-d"])).toEqual(refused);
    const r = planReseeded(plan, 0, ["zz-c", "zz-a", "zz-b"]);
    expect(r.ok && r.plan.brackets[0].playerIds).toEqual(["zz-c", "zz-a", "zz-b"]);
  });

  it("renames a bracket to a name nobody else has, in a draw of several, and refuses a blank or a taken one", () => {
    const plan = threeBrackets();
    const renamed = planRenamed(plan, 2, "  Plate  ");
    expect(renamed.ok && renamed.plan.brackets.map((b) => b.name)).toEqual(["Championship flight", "First flight", "Plate"]);
    // its own name again, in other letters, is not "somebody else's"
    const own = planRenamed(plan, 0, "CHAMPIONSHIP flight");
    expect(own.ok && own.plan.brackets[0].name).toBe("CHAMPIONSHIP flight");
    expect(planRenamed(plan, 2, "first FLIGHT")).toEqual({ ok: false, error: "There is already a bracket called first FLIGHT." });
    expect(planRenamed(plan, 2, "   ")).toEqual({ ok: false, error: "Give the bracket a name." });
    expect(planRenamed(plan, 5, "Plate")).toEqual({ ok: false, error: "There is no such bracket." });
  });
});

describe("a stored plan read back (J49)", () => {
  const stored = (flights: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ v: 2, criterion: "handicap", flights, ...extra });

  it("reads a flight of exactly two, and trims the name it keeps", () => {
    const plan = parseFlightPlan(stored([{ name: "  Main draw  ", playerIds: ["zz-a", "zz-b"] }]));
    expect(plan?.brackets.map((b) => [b.name, b.playerIds, b.size, b.byes])).toEqual([["Main draw", ["zz-a", "zz-b"], 2, 0]]);
  });

  it("refuses a flight holding a blank id, a space for an id, or something that is not an id", () => {
    for (const ids of [["zz-a", "", "zz-b"], ["zz-a", "  ", "zz-b"], ["zz-a", "zz-b", 7], ["zz-a", "zz-b", null]]) {
      expect(parseFlightPlan(stored([{ name: "Main draw", playerIds: ids }])), JSON.stringify(ids)).toBeNull();
    }
  });

  it("refuses a flight of one, a nameless flight, a missing flights list, an old flat list and a wrong version", () => {
    expect(parseFlightPlan(stored([{ name: "Main draw", playerIds: ["zz-a"] }]))).toBeNull();
    expect(parseFlightPlan(stored([{ name: "  ", playerIds: ["zz-a", "zz-b"] }]))).toBeNull();
    expect(parseFlightPlan(stored([]))).toBeNull();
    expect(parseFlightPlan(JSON.stringify({ v: 2, criterion: "handicap" }))).toBeNull();
    expect(parseFlightPlan(JSON.stringify(["zz-a", "zz-b"]))).toBeNull();
    expect(parseFlightPlan(stored([{ name: "Main draw", playerIds: ["zz-a", "zz-b"] }], { v: 1 }))).toBeNull();
    expect(parseFlightPlan(stored([{ name: "Main draw", playerIds: ["zz-a", "zz-b"] }], { criterion: "alphabetical" }))).toBeNull();
    expect(parseFlightPlan("not json")).toBeNull();
    expect(parseFlightPlan(null)).toBeNull();
    expect(parseFlightPlan("")).toBeNull();
  });
});

/**
 * MUTANTS NAMED EQUIVALENT (J49). Each was run as a mutant of `bracket-flights.ts` and survived the suite;
 * none can be told apart from the real function through anything this module exports.
 *
 *  - L139 `n < 2 || size < 2` -> `n <= 2`: not equivalent, killed above (`topDownCounts(2, 8)`).
 *  - L183 `n < 2` -> false, and L187 (`counts.length === 0 || counts.some((c) => c < 2)`, seven mutants):
 *    two guards over the same fact. `proposeShapes(1)` would pass the first and be emptied by the second;
 *    `topDownCounts` never returns an empty list or a count under two for the `n > size` it is given
 *    (a remainder of one or two is shared, so each half is at least two). Each guard alone is dead code
 *    while the other stands.
 *  - L188 `counts.join(",")` -> `join("")`, L189 `seen.has(key)` -> false, L190 `seen.add(key)` removed, and
 *    L194 `n > size` -> true / `n >= size`: the `seen` set exists to drop `topDownCounts(n, size)` when that is
 *    `[n]` again, which `n > size` already prevents. Checked for every n from 2 to 600: with the `n > size`
 *    guard no two shapes are equal and no two keys collide without the comma; and with the guard mutated,
 *    `seen` drops the repeat. One defence stands behind the other.
 *  - L223 `i > 0` -> `i >= 0` in the shuffle: the last pass draws a number and swaps the first item with itself.
 *  - L243-L245 (`byQualifying`'s branches for a missing place): `planFlights` refuses a qualifying division
 *    unless every entrant has a place, before any sort, so no comparison ever meets a null. The two that
 *    would show when ranks are present (`return byHandicap` always, `return -1` always) are killed above.
 *  - L328 `tries < counts.length` -> true / `<=`, L330 `tries += 1` -> `-= 1`: `tries` only stops a deal when
 *    every bracket is full, which cannot happen while the counts add up to the field (checked just above).
 *    L328 `&&` -> `||` is the same: it spins once round the brackets before it looks, lands on the bracket it
 *    started at, and then keeps going while that one is full, so it stops at the same bracket with room
 *    (run by hand against the three deals above: unchanged).
 *  - L197 `a.counts.length - b.counts.length` -> `+`: the shapes are listed fewest brackets first (the one
 *    bracket, then flights of 64, 32, 16, 8), and the sort is stable, so breaking a tie on byes by "keep the
 *    list's order" picks the same shape. Checked for every field from 2 to 2000: no field recommends a
 *    different shape. (The tie itself is pinned above, so a change that lets a bigger shape win is seen.)
 *  - L115 `i += 1` -> `i -= 1` in `flightNames`: an endless loop (a Stryker timeout), which no assertion can fail.
 *  - L440 `!json` -> false, L443 (`!raw`, `typeof raw`, `Array.isArray(raw)`), L445 `typeof o.criterion`,
 *    L449 (`!f`, `typeof f`), L451 `typeof name !== "string"`, and L452 `typeof v === "string"` / `v.trim() !== ""`
 *    where the answer is still null: each guard is followed by a statement that throws or fails on the very
 *    value it keeps out, and `catch` answers null. The cases where the guard changes the answer (an
 *    empty or blank string kept, a number kept) are killed above.
 */
