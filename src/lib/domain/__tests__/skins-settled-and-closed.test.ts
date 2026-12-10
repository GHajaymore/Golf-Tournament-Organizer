import { describe, it, expect } from "vitest";
import { playSkins, skinsRoundClosed, type SkinsPlayer } from "@/lib/domain/skins";

/**
 * A closed skins round, worked by hand from the rule (docs/claude/money.md: final only, never live).
 *
 * A skin is not paid while the round can still change. So "is the round closed" has exactly two ways to
 * be yes (the committee closed it, or the event completed) and otherwise a blank hole is "not yet".
 * Once closed, a blank is a pick-up: it can neither win nor halve a hole; a hole nobody holed out
 * carries; blanks past the last hole anybody played were never played.
 */

const p = (playerId: string, strokes: (number | null)[]): SkinsPlayer => ({ playerId, strokes, courseHandicap: 20 });

describe("skinsRoundClosed: the one answer to 'can the pot still change'", () => {
  it("is closed when the committee closed the round, whatever the event says", () => {
    expect(skinsRoundClosed({ closedAt: new Date("2026-06-01T12:00:00Z") }, { status: "active" })).toBe(true);
  });
  it("is closed when closedAt arrives as an ISO string", () => {
    expect(skinsRoundClosed({ closedAt: "2026-06-01T12:00:00.000Z" }, { status: "active" })).toBe(true);
  });
  it("is closed when the event completed though the round was never closed by hand", () => {
    expect(skinsRoundClosed({ closedAt: null }, { status: "completed" })).toBe(true);
  });
  it("is OPEN when neither: the pot stays provisional", () => {
    expect(skinsRoundClosed({ closedAt: null }, { status: "active" })).toBe(false);
    expect(skinsRoundClosed({ closedAt: null }, { status: "draft" })).toBe(false);
    expect(skinsRoundClosed({ closedAt: null }, { status: "" })).toBe(false);
  });
  it("treats a missing closedAt like null, not as a closure", () => {
    expect(skinsRoundClosed({ closedAt: undefined as unknown as null }, { status: "active" })).toBe(false);
  });
  it("is closed when both say so", () => {
    expect(skinsRoundClosed({ closedAt: new Date("2026-06-01T12:00:00Z") }, { status: "completed" })).toBe(true);
  });
});

describe("playSkins settled: blanks after the last played hole were never played", () => {
  it("leaves trailing blank holes out, with nothing carried or unclaimed", () => {
    // Hole 1: A 4 beats B 5 -> A takes 1. Hole 2: B 4 beats A 5 -> B takes 1. Holes 3-4 never played.
    const out = playSkins([p("A", [4, 5, null, null]), p("B", [5, 4, null, null])], 4, { net: false, settled: true });
    expect(out.holes).toEqual([
      { hole: 1, playerId: "A", value: 1, score: 4, carried: false },
      { hole: 2, playerId: "B", value: 1, score: 4, carried: false },
    ]);
    expect(out.unclaimed).toBe(0);
  });

  it("a round nobody scored at all has no holes and no carry", () => {
    const out = playSkins([p("A", [null, null, null]), p("B", [null, null, null])], 3, { net: false, settled: true });
    expect(out.holes).toEqual([]);
    expect(out.unclaimed).toBe(0);
    expect(out.standings.map((s) => s.skins)).toEqual([0, 0]);
  });

  it("a non-finite stroke is not a return, so it does not extend the played holes", () => {
    const out = playSkins([p("A", [4, 5, NaN]), p("B", [5, 4, NaN])], 3, { net: false, settled: true });
    expect(out.holes.map((h) => h.hole)).toEqual([1, 2]);
    expect(out.unclaimed).toBe(0);
  });
});

describe("playSkins settled: a blank hole BEFORE the last played one carries", () => {
  it("rolls the skin on and the next winner takes it with the carry", () => {
    // H1 tie 4-4 -> value 1 carried. H2 nobody holed out -> value 2 carried (score null). H3 A 3 beats B 5 -> A takes 3.
    const out = playSkins([p("A", [4, null, 3]), p("B", [4, null, 5])], 3, { net: false, settled: true });
    expect(out.holes).toEqual([
      { hole: 1, playerId: null, value: 1, score: 4, carried: true },
      { hole: 2, playerId: null, value: 2, score: null, carried: true },
      { hole: 3, playerId: "A", value: 3, score: 3, carried: false },
    ]);
    expect(out.standings[0]).toEqual({ playerId: "A", skins: 3, holesWon: [3] });
    expect(out.unclaimed).toBe(0);
  });

  it("a blank hole before the end with nobody winning later leaves its skin unclaimed", () => {
    // H1 A 4 beats B 5 -> A 1. H2 blank -> carried value 1. H3 tie 4-4 -> value 2 carried. Unclaimed 2.
    const out = playSkins([p("A", [4, null, 4]), p("B", [5, null, 4])], 3, { net: false, settled: true });
    expect(out.holes[1]).toEqual({ hole: 2, playerId: null, value: 1, score: null, carried: true });
    expect(out.holes[2]).toEqual({ hole: 3, playerId: null, value: 2, score: 4, carried: true });
    expect(out.unclaimed).toBe(2);
  });

  it("a lone finisher wins the hole outright once settled, where live it is not yet a contest", () => {
    const players = [p("A", [4]), p("B", [null])];
    const settled = playSkins(players, 1, { net: false, settled: true });
    expect(settled.holes).toEqual([{ hole: 1, playerId: "A", value: 1, score: 4, carried: false }]);
    expect(playSkins(players, 1, { net: false }).holes).toEqual([]);
  });
});

describe("playSkins with no options: live and gross", () => {
  it("a tie carries, a lone score is not yet a contest, and handicap is ignored", () => {
    // courseHandicap 20 would give strokes if it were net; gross: H1 tie 4-4 carries, H2 B 3 beats A 4 -> B takes 2, H3 one score only -> skipped.
    const out = playSkins([p("A", [4, 4, 4]), p("B", [4, 3, null])], 3);
    expect(out.holes).toEqual([
      { hole: 1, playerId: null, value: 1, score: 4, carried: true },
      { hole: 2, playerId: "B", value: 2, score: 3, carried: false },
    ]);
    expect(out.unclaimed).toBe(0);
  });
});
