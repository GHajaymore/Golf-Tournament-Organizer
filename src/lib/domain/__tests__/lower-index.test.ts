import { describe, expect, it } from "vitest";
import { entryIndex, lowerIndexAfter, lowerIndexFirst, NO_FIGURE } from "../lower-index";

/**
 * WHICH OF TWO LEVEL PLAYERS HAS THE LOWER HANDICAP INDEX (ruling 9, 14 Dec 2026). Every figure below is worked by hand.
 *
 * Course Handicap = Index x Slope / 113 + (Course Rating - par), to the nearest whole number (Rules of Handicapping, 6.1a and
 * 6.2a). Off a set rated 72.0, slope 120, par 72: 10.1 x 120 / 113 = 10.73, and 10.4 x 120 / 113 = 11.04. Both play off 11.
 */
const ROUNDS = [
  { id: "r1", position: 1, holes: 18 },
  { id: "r2", position: 2, holes: 18 },
  { id: "nine", position: 3, holes: 9 },
];
const entry = (id: string, handicap: number, more: { handicapType?: string; handicapSource?: string } = {}) => ({ id, handicap, handicapType: "18", handicapSource: "manual", ...more });
type Says = Parameters<typeof lowerIndexAfter>[1][number];
const said = (stageId: string, playerId: string, more: Partial<Says>): Says => ({ stageId, playerId, override: null, frozenIndex: null, ...more });
/** Who comes first on the table `round` left, or "level". */
const first = (a: ReturnType<typeof entry>, b: ReturnType<typeof entry>, says: Says[] = [], round = "r1") => {
  const of = lowerIndexAfter(ROUNDS, says, [a, b]);
  const at = ROUNDS.find((r) => r.id === round)!;
  const [x, y] = [of(a.id, at), of(b.id, at)];
  return x === y ? "level" : x < y ? a.id : b.id;
};

describe("the lower handicap index", () => {
  it("10.1 is before 10.4, though both play off 11; 10.4 and 10.4 are level", () => {
    expect([10.1, 10.4].map((i) => Math.round((i * 120) / 113))).toEqual([11, 11]);
    expect(first(entry("a", 10.4), entry("b", 10.1))).toBe("b");
    expect(first(entry("a", 10.4), entry("b", 10.4))).toBe("level");
  });

  it("to one decimal: 10.14 and 10.06 are both 10.1", () => {
    expect([entryIndex(entry("a", 10.14)), entryIndex(entry("b", 10.06))]).toEqual([10.1, 10.1]);
    expect(first(entry("a", 10.14), entry("b", 10.06))).toBe("level");
  });

  it("a plus player, held below nought, is lower than scratch, and the bigger plus the lower of two", () => {
    expect(first(entry("a", 0), entry("b", -1.2))).toBe("b");
    expect(first(entry("a", -0.4), entry("b", -2.6))).toBe("b");
  });

  it("a nine-hole 6.8 is 13.6 over eighteen, so 10.1 is before it; CONTROL: an eighteen-hole 6.8 is before 10.1", () => {
    expect(entryIndex(entry("b", 6.8, { handicapType: "9" }))).toBe(13.6);
    expect(first(entry("a", 10.1), entry("b", 6.8, { handicapType: "9" }))).toBe("a");
    expect(first(entry("a", 10.1), entry("b", 6.8))).toBe("b");
  });

  describe("no handicap index", () => {
    const none = entry("none", 0, { handicapSource: "none" });

    it("with 11 typed for him he is before a 12.0; CONTROL: and after a 10.9", () => {
      const eleven = [said("r1", "none", { override: 11 })];
      expect(first(entry("a", 12), none, eleven)).toBe("none");
      expect(first(entry("a", 10.9), none, eleven)).toBe("a");
    });

    it("with nothing typed he comes after everybody, never as a scratch golfer, and two of them are level", () => {
      expect(entryIndex(none)).toBeNull();
      expect(first(entry("a", 36.4), none)).toBe("a");
      expect(first(entry("other", 0, { handicapSource: "none" }), none)).toBe("level");
    });

    it("six typed for a nine-hole round is twelve over eighteen: after 11.9, before 12.1", () => {
      const six = [said("nine", "none", { override: 6 })];
      expect(first(entry("a", 11.9), none, six, "nine")).toBe("a");
      expect(first(entry("a", 12.1), none, six, "nine")).toBe("none");
    });

    it("the strokes of the table's own round, or the last before it; a later round's say nothing of it", () => {
      const says = [said("r1", "none", { override: 8 }), said("nine", "none", { override: 20 })];
      const of = lowerIndexAfter(ROUNDS, says, [none]);
      expect(ROUNDS.map((r) => of("none", r))).toEqual([8, 8, 40]);
    });

    it("a round keeps nought for him, as it would for a scratch golfer, and nought is not his index", () => {
      expect(first(entry("a", 12), none, [said("r1", "none", { frozenIndex: 0 })])).toBe("a");
      expect(first(entry("a", 12), entry("b", 0), [said("r1", "b", { frozenIndex: 0 })]), "CONTROL: a scratch golfer").toBe("b");
    });
  });

  it("a round goes on the index it kept, whatever the entry says since; CONTROL: the next round goes on the entry", () => {
    // b was 10.1 when round 1 was played and is 14.2 now.
    const says = [said("r1", "b", { frozenIndex: 10.1 })];
    expect(first(entry("a", 10.4), entry("b", 14.2), says, "r1")).toBe("b");
    expect(first(entry("a", 10.4), entry("b", 14.2), says, "r2")).toBe("a");
  });

  it("strokes given for a round do not move a player who has an index", () => {
    expect(first(entry("a", 10.4), entry("b", 10.1), [said("r1", "b", { override: 18 })])).toBe("b");
  });

  it("somebody nobody entered has no figure", () => {
    expect(lowerIndexAfter(ROUNDS, [], [])("gone", ROUNDS[0])).toBe(NO_FIGURE);
  });

  it("as a sort: lower first, none last, and level is level", () => {
    expect([null, 10.4, -1.2, 10.1, 0].sort(lowerIndexFirst)).toEqual([-1.2, 0, 10.1, 10.4, null]);
    expect([lowerIndexFirst(10.4, 10.4), lowerIndexFirst(null, null)]).toEqual([0, 0]);
  });
});
