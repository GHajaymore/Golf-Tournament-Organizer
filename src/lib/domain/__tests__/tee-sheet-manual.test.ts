import { describe, expect, it } from "vitest";
import type { TeeSheet } from "../tee-sheet";
import {
  addGroup,
  clearAll,
  emptyGroupsFor,
  fillTheRest,
  groupsShort,
  nextGroupWithRoom,
  opponentsApartLine,
  placedByHand,
  placeUnit,
  reshuffle,
  roomFor,
  sideSplitRefusal,
  takeBackFill,
  takeOut,
  unitsOffered,
  type ManualUnit,
  type ManualWorld,
} from "../tee-sheet-manual";
import { readSource } from "../../__tests__/source";

/**
 * GROUPS MADE BY HAND: THE RULES (M1; written BEFORE the build, 28 Dec 2026, by somebody other than the builder).
 *
 * `tee-sheet-manual.ts` does not exist yet, so every row here is RED until it does (by reading; nothing was run). The answers are
 * counted on paper from the sheet written in the row, never by calling another function of the file:
 *
 *   thirteen at four     dealt to the group with the fewest, earliest on a tie: 1 2 3 4, 1 2 3 4, 1 2 3 4, 1  gives 4, 3, 3, 3
 *                        (Golf Product Lead, 8 Dec, ruling 2: nobody goes out alone, a single has no marker)
 *   four at most         a group takes four at most, a side included (28 Dec, ruling 2; no exception for a side of five)
 *   a side is never split, and two sides that play each other go out in groups next to each other (8 Dec, ruling 4, kept)
 *
 * THE SHAPES THESE ROWS ASK FOR are in the imports above and in `world()` below.
 */

const TIMES = ["8:00 AM", "8:10 AM", "8:20 AM", "8:30 AM", "8:40 AM", "8:50 AM"];
const sheetOf = (groups: string[][], byHand: string[] = []): TeeSheet => ({
  savedAt: "",
  startType: "tee",
  groups: groups.map((playerIds, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: TIMES[i], playerIds })),
  byHand,
});
const singles = (ids: readonly string[]): ManualUnit[] => ids.map((id) => ({ ids: [id], name: id }));
const world = (units: ManualUnit[], over: Partial<ManualWorld> = {}): ManualWorld => ({
  field: new Set(units.flatMap((u) => u.ids)),
  units,
  opponents: [],
  size: 4,
  locks: {},
  ...over,
});
/** A small seeded generator (mulberry32), so one seed deals one sheet. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const P13 = Array.from({ length: 13 }, (_, i) => `p${String(i + 1).padStart(2, "0")}`);
const sizes = (s: TeeSheet) => s.groups.map((g) => g.playerIds.length);
const everybody = (s: TeeSheet) => s.groups.flatMap((g) => g.playerIds).sort();
const slots = (s: TeeSheet) => s.groups.map((g) => `${g.name}|${g.time}|${g.startHole}|${g.half ?? ""}`);

describe("the empty sheet, and one more group", () => {
  const opts = { firstTee: "08:00", interval: 10, holes: 18 };

  it("thirteen at four need four groups (13 / 4 = 3 and one over), off one tee at 8:00, 8:10, 8:20, 8:30", () => {
    const s = emptyGroupsFor(world(singles(P13)), "tee", opts);
    expect(slots(s)).toEqual(["Group 1|8:00 AM|1|", "Group 2|8:10 AM|1|", "Group 3|8:20 AM|1|", "Group 4|8:30 AM|1|"]);
    expect(sizes(s)).toEqual([0, 0, 0, 0]);
    expect(s.byHand).toEqual([]);
    expect(s.startType).toBe("tee");
  });
  it("two tees: the 1st and the 10th at each time", () => {
    expect(slots(emptyGroupsFor(world(singles(P13)), "split", opts))).toEqual(["Group 1|8:00 AM|1|", "Group 2|8:00 AM|10|", "Group 3|8:10 AM|1|", "Group 4|8:10 AM|10|"]);
  });
  it("a shotgun that fits the course has one time, a hole each and no letters", () => {
    expect(slots(emptyGroupsFor(world(singles(P13)), "shotgun", opts))).toEqual(["Group 1|8:00 AM|1|", "Group 2|8:00 AM|2|", "Group 3|8:00 AM|3|", "Group 4|8:00 AM|4|"]);
  });

  it("one more group off one tee is the next time: three groups to 8:20, so 8:30", () => {
    const s = addGroup(sheetOf([["a"], ["b"], ["c"]]), "tee", opts);
    expect(slots(s)).toEqual(["Group 1|8:00 AM|1|", "Group 2|8:10 AM|1|", "Group 3|8:20 AM|1|", "Group 4|8:30 AM|1|"]);
    expect(sizes(s)).toEqual([1, 1, 1, 0]);
  });
  it("off two tees the fourth group is the 10th tee at the second time", () => {
    const three: TeeSheet = { ...sheetOf([["a"], ["b"], ["c"]]), startType: "split" };
    three.groups[1] = { ...three.groups[1], time: "8:00 AM", startHole: 10 };
    three.groups[2] = { ...three.groups[2], time: "8:10 AM", startHole: 1 };
    expect(slots(addGroup(three, "split", opts)).at(-1)).toBe("Group 4|8:10 AM|10|");
  });
  it("a shotgun past the hole count: the tenth group on nine holes is the 1st again, lettered B, and nobody else is re-lettered", () => {
    const nine: TeeSheet = {
      savedAt: "",
      startType: "shotgun",
      groups: Array.from({ length: 9 }, (_, i) => ({ name: `Group ${i + 1}`, startHole: i + 1, time: "8:00 AM", playerIds: [`s${i}`] })),
      byHand: [],
    };
    const before = slots(nine);
    const ten = addGroup(nine, "shotgun", { firstTee: "08:00", interval: 10, holes: 9 });
    expect(slots(ten).slice(0, 9)).toEqual(before);
    expect(slots(ten)[9]).toBe("Group 10|8:00 AM|1|B");
  });
});

describe("fill the rest", () => {
  const four = () => sheetOf([[], [], [], []]);

  it("thirteen at four give 4, 3, 3, 3, everybody once and nobody left, on three seeds", () => {
    for (const seed of [1, 2, 3]) {
      const r = fillTheRest(four(), world(singles(P13)), seeded(seed));
      expect(sizes(r.sheet)).toEqual([4, 3, 3, 3]);
      expect(everybody(r.sheet)).toEqual(P13);
      expect(r.left).toEqual([]);
      expect(slots(r.sheet)).toEqual(slots(four()));
      expect(r.sheet.byHand).toEqual([]);
    }
  });
  it("two seeds deal two different sheets (the control: the sizes above are not one fixed order)", () => {
    const a = fillTheRest(four(), world(singles(P13)), seeded(1)).sheet.groups.map((g) => g.playerIds.join());
    const b = fillTheRest(four(), world(singles(P13)), seeded(2)).sheet.groups.map((g) => g.playerIds.join());
    expect(a).not.toEqual(b);
  });
  it("never a fifth: seventeen into four groups places sixteen, leaves one, and says one more group is needed", () => {
    const seventeen = [...P13, "p14", "p15", "p16", "p17"];
    const w = world(singles(seventeen));
    expect(groupsShort(four(), w)).toBe(1);
    const r = fillTheRest(four(), w, seeded(5));
    expect(sizes(r.sheet)).toEqual([4, 4, 4, 4]);
    expect(r.left).toHaveLength(1);
    expect(groupsShort(sheetOf([[], [], [], [], []]), w)).toBe(0);
  });
  it("a player placed by hand is not moved, and their mark is kept", () => {
    const w = world(singles(P13));
    const placed = placeUnit(four(), ["p07"], 2, w);
    expect(placed.ok && placed.sheet.byHand).toEqual(["p07"]);
    if (!placed.ok) return;
    const r = fillTheRest(placed.sheet, w, seeded(9));
    expect(r.sheet.groups[2].playerIds[0]).toBe("p07");
    expect(r.sheet.byHand).toEqual(["p07"]);
    expect(sizes(r.sheet)).toEqual([4, 3, 3, 3]);
  });
  it("a group that has begun takes nobody: thirteen into three open groups places twelve and leaves one", () => {
    const w = world(singles(P13), { locks: { 0: "Group 1 teed off at 8:00 AM." } });
    const r = fillTheRest(four(), w, seeded(4));
    expect(sizes(r.sheet)).toEqual([0, 4, 4, 4]);
    expect(r.left).toHaveLength(1);
  });

  const SIDES: ManualUnit[] = ["A", "B", "C", "D", "E", "F"].map((n) => ({ ids: [`${n}1`, `${n}2`], name: `Side ${n}`.toLowerCase() }));
  it("six sides of two into three groups: two whole sides in each, no side over two groups", () => {
    const r = fillTheRest(sheetOf([[], [], []]), world(SIDES), seeded(3));
    expect(sizes(r.sheet)).toEqual([4, 4, 4]);
    for (const side of SIDES) expect(r.sheet.groups.filter((g) => side.ids.some((id) => g.playerIds.includes(id)))).toHaveLength(1);
  });
  it("a partner already placed by hand is joined by the other, never dealt apart", () => {
    const start = sheetOf([[], ["A1"], []], ["A1"]);
    const r = fillTheRest(start, world(SIDES), seeded(3));
    expect(r.sheet.groups[1].playerIds.slice(0, 2)).toEqual(["A1", "A2"]);
  });
  it("a stored side of five is left out whole and counted, never split and never five in a group", () => {
    const five: ManualUnit = { ids: ["v1", "v2", "v3", "v4", "v5"], name: "the Rovers" };
    const r = fillTheRest(sheetOf([[], []]), world([five, ...singles(["x", "y"])]), seeded(1));
    expect([...r.left].sort()).toEqual(["v1", "v2", "v3", "v4", "v5"]);
    expect(Math.max(...sizes(r.sheet))).toBeLessThanOrEqual(4);
    expect(everybody(r.sheet)).toEqual(["x", "y"]);
  });
  it("two sides of four that play each other each fill a group, in groups next to each other", () => {
    const blues: ManualUnit = { ids: ["b1", "b2", "b3", "b4"], name: "Blues" };
    const whites: ManualUnit = { ids: ["w1", "w2", "w3", "w4"], name: "Whites" };
    for (const seed of [1, 2, 3]) {
      const r = fillTheRest(sheetOf([[], [], ["x"], [], []]), world([blues, whites, ...singles(["x"])], { opponents: [[0, 1]] }), seeded(seed));
      const at = (u: ManualUnit) => r.sheet.groups.findIndex((g) => u.ids.every((id) => g.playerIds.includes(id)));
      expect(at(blues)).toBeGreaterThanOrEqual(0);
      expect(at(whites)).toBeGreaterThanOrEqual(0);
      expect(Math.abs(at(blues) - at(whites))).toBe(1);
    }
  });
});

describe("room for a unit, and the next group with room", () => {
  // Group 1 full (4), Group 2 begun with two, Group 3 with three, Group 4 empty.
  const s = sheetOf([["a", "b", "c", "d"], ["e", "f"], ["g", "h", "i"], []]);
  const pair: ManualUnit = { ids: ["m", "n"], name: "Park & Heath" };
  const w = world([...singles("abcdefghi".split("")), pair], { locks: { 1: "Group 2 has a card in." } });

  it("a full group, a group one place short for a side of two, a group that has begun, and a group with room", () => {
    expect(roomFor(s, 0, pair, w)).toEqual({ ok: false, says: "Group 1 is full. Choose a group with room." });
    expect(roomFor(s, 2, pair, w)).toEqual({ ok: false, says: "Group 3 has 1 place. Park & Heath need 2." });
    expect(roomFor(s, 1, pair, w)).toEqual({ ok: false, says: "Group 2 has a card in. Nobody moves into it." });
    expect(roomFor(s, 3, pair, w)).toEqual({ ok: true });
    expect(roomFor(s, 2, { ids: ["z"], name: "z" }, world([...w.units, { ids: ["z"], name: "z" }], { locks: w.locks }))).toEqual({ ok: true });
  });
  it("a stored side of five has no group to go to, and is told the way out (28 Dec, ruling 2)", () => {
    const five: ManualUnit = { ids: ["v1", "v2", "v3", "v4", "v5"], name: "the Rovers" };
    expect(roomFor(s, 3, five, world([five]))).toEqual({ ok: false, says: "This side has 5 players. A group takes four at most. Take one out of the side on Teams." });
  });
  it("the next group with room skips the full one and the one that has begun: Group 3", () => {
    expect(nextGroupWithRoom(s, w)).toBe(2);
    expect(nextGroupWithRoom(sheetOf([["a", "b", "c", "d"]]), world(singles(["a", "b", "c", "d", "e"])))).toBeNull();
  });
  it("placing asks that one rule and says its sentence; a refused place changes nothing", () => {
    expect(placeUnit(s, pair.ids, 2, w)).toEqual({ ok: false, says: "Group 3 has 1 place. Park & Heath need 2." });
    const placed = placeUnit(s, pair.ids, 3, w);
    expect(placed.ok && placed.sheet.groups[3].playerIds).toEqual(["m", "n"]);
    expect(placed.ok && placed.sheet.byHand).toEqual(["m", "n"]);
    const body = readSource("src", "lib", "domain", "tee-sheet-manual.ts");
    const place = body.slice(body.indexOf("export function placeUnit"), body.indexOf("export function", body.indexOf("export function placeUnit") + 10));
    expect(place, "CONTROL: placeUnit was not found in the file").toContain("placeUnit");
    expect(place).toContain("roomFor(");
    expect(place).not.toContain("GROUP_MOST");
  });
});

describe("take out, clear, take the fill back, reshuffle", () => {
  const s = sheetOf([["a", "b", "c", "d"], ["e", "f"], ["g"]], ["a", "e"]);
  const w = world(singles("abcdefg".split("")), { locks: { 0: "Group 1 teed off at 8:00 AM." } });

  it("taking a player out leaves their place and removes their mark; out of a group that has begun it is refused in the lock's words", () => {
    const out = takeOut(s, ["e"], w);
    expect(out.ok && sizes(out.sheet)).toEqual([4, 1, 1]);
    expect(out.ok && out.sheet.byHand).toEqual(["a"]);
    const refused = takeOut(s, ["a"], w);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.says).toContain("Group 1 teed off at 8:00 AM.");
  });
  it("clear all empties every group that has not begun and keeps only the marks of those still in a group", () => {
    const cleared = clearAll(s, w);
    expect(cleared.groups.map((g) => g.playerIds)).toEqual([["a", "b", "c", "d"], [], []]);
    expect(cleared.byHand).toEqual(["a"]);
    expect(slots(cleared)).toEqual(slots(s));
  });
  it("taking the fill back sends back everybody not placed by hand and not begun: f and g go, e stays", () => {
    const back = takeBackFill(s, w);
    expect(back.groups.map((g) => g.playerIds)).toEqual([["a", "b", "c", "d"], ["e"], []]);
    expect(back.byHand).toEqual(["a", "e"]);
  });
  it("reshuffle is that followed by fill, on one seed, with no second copy", () => {
    const one = reshuffle(s, w, seeded(11));
    const two = fillTheRest(takeBackFill(s, w), w, seeded(11));
    expect(one).toEqual(two);
    expect(one.sheet.groups[0].playerIds).toEqual(["a", "b", "c", "d"]);
    expect(one.sheet.groups[1].playerIds[0]).toBe("e");
    expect(everybody(one.sheet)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });
  it("the count of players placed by hand leaves out one who has withdrawn: marks a, e and g, e gone, so 2", () => {
    const marked = { ...s, byHand: ["a", "e", "g"] };
    expect(placedByHand(marked, new Set("abcdefg".split("")))).toBe(3);
    expect(placedByHand(marked, new Set("abcdfg".split("")))).toBe(2);
  });
});

describe("sides", () => {
  const blues: ManualUnit = { ids: ["b1", "b2", "b3", "b4"], name: "Blues" };
  const whites: ManualUnit = { ids: ["w1", "w2", "w3", "w4"], name: "Whites" };
  const w = world([blues, whites], { opponents: [[0, 1]] });

  it("two placed partners in different groups is a refusal that names the side; together, or one still unplaced, is not", () => {
    const pair: ManualUnit = { ids: ["m", "n"], name: "Park & Heath" };
    expect(sideSplitRefusal(sheetOf([["m"], ["n"]]), [pair])).toContain("Park & Heath");
    expect(sideSplitRefusal(sheetOf([["m", "n"], []]), [pair])).toBeNull();
    expect(sideSplitRefusal(sheetOf([["m"], []]), [pair])).toBeNull();
  });
  it("opposing sides two groups apart are named in one calm line; next to each other, or with no opponents, nothing is said", () => {
    const apart = sheetOf([blues.ids as string[], [], whites.ids as string[]]);
    expect(opponentsApartLine(apart, w)).toBe("The Blues play the Whites, but their groups (8:00 AM and 8:20 AM) are not next to each other. Move one so they go out together.");
    expect(opponentsApartLine(sheetOf([blues.ids as string[], whites.ids as string[], []]), w)).toBeNull();
    expect(opponentsApartLine(apart, world([blues, whites]))).toBeNull();
  });
  it("the list of who is still to place is whole sides, not players: one side placed leaves one row of four", () => {
    const offered = unitsOffered(sheetOf([blues.ids as string[], []]), w, []);
    expect(offered.map((u) => u.ids)).toEqual([whites.ids]);
    expect(offered[0].name).toBe("Whites");
    expect(offered[0].askedWith).toEqual([]);
  });
});
