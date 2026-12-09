import { describe, it, expect } from "vitest";
import { nassauIsDecided, playNassau } from "@/lib/domain/nassau";
import type { HoleResult } from "@/lib/domain/types";

/**
 * J49-b: a Nassau is three matches on one card (front nine, back nine, overall 18), each worth the same. Hole
 * results are "A" (A won the hole), "B", "H" (halved) or null (not played). Every case is worked by hand from
 * the Rules (Rule 3.2: a match is won when a side is up by more holes than remain).
 */
const n = (k: number, v: HoleResult): HoleResult[] => Array.from({ length: k }, () => v);

describe("segments", () => {
  it("eighteen holes make three segments in order, labelled front, back, overall", () => {
    const o = playNassau(n(18, null));
    expect(o.segments.map((s) => [s.key, s.label])).toEqual([
      ["front", "Front nine"],
      ["back", "Back nine"],
      ["overall", "Overall 18"],
    ]);
  });
  it("nine holes make ONE segment, overall; ten holes already make three", () => {
    const nine = playNassau(n(9, "A"));
    expect(nine.segments.map((s) => [s.key, s.label])).toEqual([["overall", "Overall"]]);
    expect(playNassau(n(10, null)).segments).toHaveLength(3);
  });
  it("an untouched card has no result in any segment and no money in play", () => {
    const o = playNassau(n(18, null));
    expect(o.segments.map((s) => [s.result, s.played])).toEqual([[null, 0], [null, 0], [null, 0]]);
    expect(o.balance).toBe(0);
    expect(o.decided).toBe(0);
  });
});

describe("balance and decided", () => {
  it("one hole won by A: A leads front and overall (+2), nothing is decided", () => {
    const o = playNassau([...n(1, "A"), ...n(17, null)]);
    expect(o.balance).toBe(2);
    expect(o.decided).toBe(0);
    expect(o.segments.map((s) => s.played)).toEqual([1, 0, 1]);
    expect(o.segments[0].result?.lead).toBe(1);
    expect(o.segments[1].result).toBeNull();
  });
  it("one hole won by B counts against A: -2", () => {
    expect(playNassau([...n(1, "B"), ...n(17, null)]).balance).toBe(-2);
  });
  it("a halved hole leaves a segment all square: balance 0, not decided", () => {
    const o = playNassau([...n(1, "H"), ...n(17, null)]);
    expect(o.balance).toBe(0);
    expect(o.decided).toBe(0);
    expect(o.segments[0].played).toBe(1);
  });
  it("A wins the first five holes: the front is closed out 5&4 (decided 1), overall still live", () => {
    const o = playNassau([...n(5, "A"), ...n(13, null)]);
    expect(o.segments[0].result?.complete).toBe(true);
    expect(o.segments[0].result?.resultText).toBe("5&4");
    expect(o.segments[2].result?.complete).toBe(false);
    expect(o.decided).toBe(1);
    expect(o.balance).toBe(2);
  });
  it("front 5 up at the turn, A wins 10-12: overall closed 8&6, back nine still live (decided 2)", () => {
    // Holes 1-5 A, 6-9 halved (5 up), holes 10-12 A (8 up with 6 to play), rest unplayed.
    const holes: HoleResult[] = [...n(5, "A"), ...n(4, "H"), ...n(3, "A"), ...n(6, null)];
    const o = playNassau(holes);
    expect(o.segments[2].result?.resultText).toBe("8&6");
    expect(o.segments[1].result?.complete).toBe(false);
    expect(o.decided).toBe(2);
    expect(o.balance).toBe(3);
    expect(nassauIsDecided(holes)).toBe(false);
  });
  it("then B wins 13-18: the back closes 2&1 to B at the 17th (3 decided), balance +1 -1 +1 = +1", () => {
    const holes: HoleResult[] = [...n(5, "A"), ...n(4, "H"), ...n(3, "A"), ...n(6, "B")];
    const o = playNassau(holes);
    expect(o.segments[1].result?.lead).toBe(-2);
    expect(o.segments[1].result?.resultText).toBe("2&1");
    expect(o.decided).toBe(3);
    expect(o.balance).toBe(1);
    expect(nassauIsDecided(holes)).toBe(true);
  });
  it("A takes the front, B takes the back: overall all square, balance 0, decided 3", () => {
    const o = playNassau([...n(9, "A"), ...n(9, "B")]);
    expect(o.balance).toBe(0);
    expect(o.decided).toBe(3);
    expect(o.segments[2].result?.winner).toBe("H");
  });
  it("B wins the front, the back is halved: B takes the front and the overall, balance -2", () => {
    const o = playNassau([...n(9, "B"), ...n(9, "H")]);
    expect(o.balance).toBe(-2);
    expect(o.decided).toBe(3);
  });
  it("a nine-hole round counts as one bet", () => {
    const o = playNassau(n(9, "A"));
    expect(o.decided).toBe(1);
    expect(o.balance).toBe(1);
    expect(nassauIsDecided(n(9, "A"))).toBe(true);
    expect(nassauIsDecided([...n(4, "A"), ...n(5, null)])).toBe(false);
  });
});

describe("nassauIsDecided", () => {
  it("an untouched card is not decided", () => {
    expect(nassauIsDecided(n(18, null))).toBe(false);
    expect(nassauIsDecided([])).toBe(false);
  });
  it("a card with a single halved hole is touched but not decided", () => {
    expect(nassauIsDecided([...n(1, "H"), ...n(17, null)])).toBe(false);
  });
  it("is decided only when all three bets are", () => {
    expect(nassauIsDecided([...n(9, "A"), ...n(9, "H")])).toBe(true);
    expect(nassauIsDecided([...n(9, "A"), ...n(8, "H"), null])).toBe(false);
  });
});

/**
 * EQUIVALENT MUTANTS (named, not killable):
 *
 * - `nassau.ts` line 78, `if (!holes.some((h) => h !== null)) return false` replaced by `if (false)` or by
 *   `some(() => true)`: an untouched card (or an empty one) has no segment with a result, so `decided` is 0 and
 *   `decided === segments.length` (1 or 3) is false by itself. The guard is the documented intent, and no input
 *   can tell the two apart.
 */
