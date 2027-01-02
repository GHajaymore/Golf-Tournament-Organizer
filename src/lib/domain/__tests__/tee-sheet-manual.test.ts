import { describe, expect, it } from "vitest";
import type { TeeSheet } from "../tee-sheet";
import {
  addGroup,
  clearAll,
  emptyGroupsFor,
  fillTheRest,
  groupsShort,
  handEmptiesAsk,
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
  type BeingMade,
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
/** No picker is open on a group, and nobody is ticked. */
const NONE: BeingMade = { group: null, ticked: [] };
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
  it("where a group has been taken off the middle, one more takes a time no group has: 8:00 and 8:20 are kept, so not a second 8:20", () => {
    const two = { ...sheetOf([["a"], [], ["c"]]) };
    const s = addGroup({ ...two, groups: [two.groups[0], two.groups[2]] }, "tee", opts);
    expect(slots(s)).toEqual(["Group 1|8:00 AM|1|", "Group 3|8:20 AM|1|", "Group 4|8:30 AM|1|"]);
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
  it("groups of three go on to the next group, and the first is offered a fourth only once every group has its three", () => {
    const ten = world(singles("abcdefghij".split("")), { size: 3 });
    expect(nextGroupWithRoom(sheetOf([["a", "b", "c"], [], []]), ten, 0)).toBe(1);
    expect(nextGroupWithRoom(sheetOf([["a", "b"], ["d", "e", "f"], []]), ten, 1), "the group after the one just filled, not the gap behind it").toBe(2);
    expect(nextGroupWithRoom(sheetOf([["a", "b", "c"], ["d", "e", "f"], ["g", "h", "i"]]), ten, 2)).toBe(0);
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
  it("starting by hand over a sheet asks in numbers: a b c d, e f and g are three groups and seven players; one who has left is not counted; nobody in a group asks nothing", () => {
    expect(handEmptiesAsk(s, new Set("abcdefg".split("")))).toBe("By hand empties 3 groups, and 7 players go back to waiting for a group. Empty them?");
    // g has left the field, so Group 3 has nobody playing in it: two groups, six players.
    expect(handEmptiesAsk(s, new Set("abcdef".split("")))).toBe("By hand empties 2 groups, and 6 players go back to waiting for a group. Empty them?");
    expect(handEmptiesAsk(sheetOf([["a"], []]), new Set(["a", "b"]))).toBe("By hand empties 1 group, and 1 player goes back to waiting for a group. Empty them?");
    expect(handEmptiesAsk(sheetOf([[], []]), new Set(["a", "b"]))).toBeNull();
  });
});

describe("sides", () => {
  const blues: ManualUnit = { ids: ["b1", "b2", "b3", "b4"], name: "Blues" };
  const whites: ManualUnit = { ids: ["w1", "w2", "w3", "w4"], name: "Whites" };
  const w = world([blues, whites], { opponents: [[0, 1]] });

  it("two placed partners in different groups is a refusal that names the side; together, or one still unplaced, is not", () => {
    const pair: ManualUnit = { ids: ["m", "n"], name: "Avery Park and Jamie Heath" };
    expect(sideSplitRefusal(sheetOf([["m"], ["n"]]), [pair])).toBe("Avery Park and Jamie Heath are a side, but they are in different groups. Put them in one group.");
    expect(sideSplitRefusal(sheetOf([["m", "n"], []]), [pair])).toBeNull();
    expect(sideSplitRefusal(sheetOf([["m"], []]), [pair])).toBeNull();
  });
  it("RED: two sides split, or three, are counted and not named; a side that is whole is not counted", () => {
    const side = (a: string, b: string): ManualUnit => ({ ids: [a, b], name: `zz ${a} and zz ${b}` });
    const four = [side("a", "b"), side("c", "d"), side("e", "f"), side("g", "h")];
    // a and b, c and d are apart; e and f, g and h are together.
    expect(sideSplitRefusal(sheetOf([["a", "c", "e", "f"], ["b", "d", "g", "h"]]), four)).toBe("2 sides are split between groups. Put each side in one group.");
    // And e from f.
    expect(sideSplitRefusal(sheetOf([["a", "c", "e"], ["b", "d", "f"], ["g", "h"]]), four)).toBe("3 sides are split between groups. Put each side in one group.");
  });
  it("opposing sides two groups apart are named in one calm line; next to each other, or with no opponents, nothing is said", () => {
    const apart = sheetOf([blues.ids as string[], [], whites.ids as string[]]);
    expect(opponentsApartLine(apart, w)).toBe("The Blues play the Whites, but their groups (8:00 AM and 8:20 AM) are not next to each other. Move one so they go out together.");
    expect(opponentsApartLine(sheetOf([blues.ids as string[], whites.ids as string[], []]), w)).toBeNull();
    expect(opponentsApartLine(apart, world([blues, whites]))).toBeNull();
  });
  it("the list of who is still to place is whole sides, not players: one side placed leaves one row of four", () => {
    const offered = unitsOffered(sheetOf([blues.ids as string[], []]), w, [], NONE);
    expect(offered.map((u) => u.ids)).toEqual([whites.ids]);
    expect(offered[0].name).toBe("Whites");
    expect(offered[0].askedWith).toEqual([]);
  });
});

describe("who is still to place, those who asked for each other together (brief section 8, item 10)", () => {
  // Six players on their own, in the order they entered: a b c d e f. Every order below is written out by hand.
  const six = "abcdef".split("");
  const w = world(singles(six));
  const nobody = sheetOf([[], []]);
  const listed = (s: TeeSheet, over: ManualWorld, requests: [string, string][], making = NONE) => unitsOffered(s, over, requests, making).map((u) => u.ids.join("+")).join(" ");
  const askedOf = (s: TeeSheet, over: ManualWorld, requests: [string, string][], id: string) => unitsOffered(s, over, requests, NONE).find((u) => u.ids.includes(id))?.askedWith;

  it("where nobody asked, they are in the order they came, and `requests` cannot be forgotten", () => {
    expect(listed(nobody, w, [])).toBe("a b c d e f");
    expect(unitsOffered(nobody, w, [], NONE).every((u) => u.askedWith.length === 0)).toBe(true);
    // @ts-expect-error REQUIRED: a caller says [] when nobody asked, and never leaves it out (held by the type check).
    const forgotten = () => unitsOffered(nobody, w);
    expect(forgotten).toBeTypeOf("function");
  });
  it("b asked for e: e comes up beside b, nobody else changes order, and each names the other", () => {
    expect(listed(nobody, w, [["b", "e"]])).toBe("a b e c d f");
    expect(askedOf(nobody, w, [["b", "e"]], "b")).toEqual(["e"]);
    expect(askedOf(nobody, w, [["b", "e"]], "e")).toEqual(["b"]);
    expect(askedOf(nobody, w, [["b", "e"]], "a")).toEqual([]);
  });
  it("whoever asked, the answer is one answer: e asked for b, or each for the other, or the same request stored twice", () => {
    const once = unitsOffered(nobody, w, [["b", "e"]], NONE);
    expect(unitsOffered(nobody, w, [["e", "b"]], NONE)).toEqual(once);
    expect(unitsOffered(nobody, w, [["b", "e"], ["e", "b"]], NONE)).toEqual(once);
    expect(unitsOffered(nobody, w, [["b", "e"], ["b", "e"]], NONE)).toEqual(once);
  });
  it("a chain of three: b asked for f, f asked for d, so b, d and f are together, though b and d never asked", () => {
    const chain: [string, string][] = [["b", "f"], ["f", "d"]];
    expect(listed(nobody, w, chain)).toBe("a b d f c e");
    expect(["b", "d", "f"].map((id) => askedOf(nobody, w, chain, id))).toEqual([["d", "f"], ["b", "f"], ["b", "d"]]);
  });
  it("two pairs that cross are not run together: a with d, b with e", () => {
    expect(listed(nobody, w, [["b", "e"], ["a", "d"]])).toBe("a d b e c f");
  });
  it("somebody asked for who has left is not named, brings nobody up, and joins nobody to anybody", () => {
    // e has left the field and is out of the list; b and f each asked for e, and never for each other.
    const without = world(singles(six.filter((x) => x !== "e")));
    expect(listed(nobody, without, [["b", "e"], ["f", "e"]])).toBe("a b c d f");
    expect(["b", "f"].map((id) => askedOf(nobody, without, [["b", "e"], ["f", "e"]], id))).toEqual([[], []]);
    // The same where the list still holds their name and only the field has lost it.
    const stale = world(singles(six), { field: new Set(without.field) });
    expect(listed(nobody, stale, [["b", "e"], ["f", "e"]])).toBe("a b c d f");
    // CONTROL: with e there, the three are one.
    expect(listed(nobody, w, [["b", "e"], ["f", "e"]])).toBe("a b e f c d");
  });
  it("a partner already in a group is still named, is not offered again, and the middle one of a chain still joins the two left", () => {
    expect(askedOf(sheetOf([["e"], []]), w, [["b", "e"]], "b")).toEqual(["e"]);
    expect(listed(sheetOf([["f"], []]), w, [["b", "f"], ["f", "e"]])).toBe("a b e c d");
  });
  it("a request inside a side is nothing to say; one to another side brings the whole side up", () => {
    const sides: ManualUnit[] = [
      { ids: ["m1", "m2"], name: "zz Park & Heath" },
      { ids: ["n1", "n2"], name: "zz Marsh & Field" },
      { ids: ["o1", "o2"], name: "zz Ford & Bridge" },
    ];
    const own = unitsOffered(nobody, world(sides), [["m1", "m2"]], NONE);
    expect(own.map((u) => u.askedWith)).toEqual([[], [], []]);
    expect(listed(nobody, world(sides), [["m2", "o1"]])).toBe("m1+m2 o1+o2 n1+n2");
  });
  it("whatever was asked, everybody with no group is offered once and nobody else is", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const rng = seeded(seed);
      const one = () => six[Math.floor(rng() * 6)];
      const requests = Array.from({ length: 1 + (seed % 5) }, (): [string, string] => [one(), one()]);
      const placed = one();
      const offered = unitsOffered(sheetOf([[placed], []]), w, requests, NONE);
      expect(offered.flatMap((u) => u.ids).sort(), JSON.stringify(requests)).toEqual(six.filter((x) => x !== placed));
      for (const u of offered) expect(u.askedWith, "asked with themselves, or somebody twice").toEqual([...new Set(u.askedWith)].filter((x) => x !== u.ids[0]));
    }
  });
  it("RED: e's partner is already in the group being made, so e is the first offered", () => {
    // Group 1 has b in it, and b asked for e: with b placed e is next to go, before a, c, d and f.
    expect(listed(sheetOf([["b"], []], ["b"]), w, [["b", "e"]], { group: 0, ticked: [] })).toBe("e a c d f");
  });
});

/**
 * WHOEVER FILL LEAVES OUT IS COUNTED (28 Dec 2026). A figure of 0 says "there is a place for everybody": said while somebody is left
 * out, she is told nothing is wrong and Publish refuses her. So after Fill either nobody is left out, or a group is said to be short.
 * A side of more than four is no part of this: no group takes it, and it is said in words of its own.
 */
describe("groupsShort is never 0 with somebody left out", () => {
  const opts = { firstTee: "08:00", interval: 10, holes: 18 };

  it("RED R6: the Blues are placed by hand with the groups either side of them taken, and the Whites who play them have no place", () => {
    const blues: ManualUnit = { ids: ["b1", "b2", "b3"], name: "zz Blues" };
    const whites: ManualUnit = { ids: ["w1", "w2", "w3"], name: "zz Whites" };
    const w = world([blues, whites, ...singles(["k", "l", "m", "n"])], { opponents: [[0, 1]] });
    // Group 4 is empty and is not beside Group 2.
    const s = sheetOf([["k", "l"], ["b1", "b2", "b3"], ["m", "n"], []], ["k", "l", "b1", "b2", "b3", "m", "n"]);
    const { left } = fillTheRest(s, w, seeded(1));
    expect(left.length === 0 || groupsShort(s, w) > 0, `${left} left out, and ${groupsShort(s, w)} more groups are asked for`).toBe(true);
  });

  /** Sides of one to four in any mix, some of them against each other, some placed by hand: 1,500 of them, each from its own seed. */
  const mixed = (seed: number, hands: boolean) => {
    const rng = seeded(seed);
    const pick = (n: number) => Math.min(n - 1, Math.floor(rng() * n));
    const units: ManualUnit[] = Array.from({ length: 2 + pick(8) }, (_, u) => ({ ids: Array.from({ length: 1 + pick(4) }, (_, i) => `zz${u}-${i}`), name: `zz side ${u}` }));
    const opponents: [number, number][] = [];
    // Two that fit one group are one unit, so only the bigger pairs are opponents.
    for (let i = 0; i + 1 < units.length; i += 2) if (units[i].ids.length + units[i + 1].ids.length > 4 && pick(3) > 0) opponents.push([i, i + 1]);
    const w = world(units, { opponents, size: 2 + pick(3) });
    let s = emptyGroupsFor(w, "tee", opts);
    if (hands) {
      for (const u of units.filter(() => pick(2) === 0)) {
        const put = placeUnit(s, u.ids, pick(s.groups.length), w);
        if (put.ok) s = put.sheet;
      }
    }
    const { left } = fillTheRest(s, w, seeded(seed + 7));
    return { left, short: groupsShort(s, w), says: `seed ${seed}: sides of ${units.map((u) => u.ids.length)}, ${w.size}s, against ${JSON.stringify(opponents)}, by hand ${s.byHand}: ${left.length} left out` };
  };
  const seeds = Array.from({ length: 1500 }, (_, i) => i + 1);

  it.each([
    ["on the empty sheet the app itself makes", false],
    ["RED R6: with some sides placed by hand", true],
  ])("%s", (_, hands) => {
    const wrong = seeds.map((n) => mixed(n, hands)).filter((r) => r.left.length > 0 && r.short === 0);
    expect(wrong.slice(0, 4).map((r) => r.says), `${wrong.length} of ${seeds.length}`).toEqual([]);
  });
  it("CONTROL: the sweep meets sheets where Fill places everybody, and sheets where it asks for a group", () => {
    const all = seeds.map((n) => mixed(n, true));
    expect(all.filter((r) => r.left.length === 0).length).toBeGreaterThan(300);
    expect(all.filter((r) => r.left.length > 0 && r.short > 0).length).toBeGreaterThan(100);
  });
});

/** Rows of the correction, each worked on paper from the groups written in it (28 Dec 2026). */
describe("the groups Fill starts from, and who is next", () => {
  const opts = { firstTee: "08:00", interval: 10, holes: 18 };
  const side = (name: string, n: number): ManualUnit => ({ ids: Array.from({ length: n }, (_, i) => `${name}${i + 1}`), name: `zz ${name}` });

  it("five in pairs, in threes: a pair, and a pair with the odd one, are two groups and not three", () => {
    expect(emptyGroupsFor(world([side("a", 2), side("b", 2), side("c", 1)], { size: 3 }), "tee", opts).groups).toHaveLength(2);
  });
  it("three play two and two play three: the sheet it starts from is never a group short", () => {
    // Each side whole and beside the side it plays. Packed as 3, 2 + 2, 3 by the automatic draw; whatever Fill makes of it, all ten go out.
    const w = world([side("a", 3), side("b", 2), side("c", 2), side("d", 3)], { opponents: [[0, 1], [2, 3]] });
    const start = emptyGroupsFor(w, "tee", opts);
    expect(groupsShort(start, w)).toBe(0);
    expect(fillTheRest(start, w, seeded(1)).left).toEqual([]);
  });
  it("two sides whose opponents are placed each go beside their own, and neither takes the only place the other has", () => {
    // Group 2 plays a, Group 4 plays b; Groups 1 and 3 are empty. b can only go to Group 3, so a goes to Group 1.
    const [a, b, x, y] = [side("a", 3), side("b", 3), side("x", 3), side("y", 3)];
    const w = world([a, b, x, y], { opponents: [[0, 2], [1, 3]] });
    const placed = [...x.ids, ...y.ids];
    const s = sheetOf([[], [...x.ids], [], [...y.ids]], placed);
    expect(groupsShort(s, w)).toBe(0);
    expect(fillTheRest(s, w, seeded(1)).sheet.groups.map((g) => g.playerIds)).toEqual([a.ids, x.ids, b.ids, y.ids]);
  });
  it("b is ticked for the group being made and asked for e: the two of them come first, before a", () => {
    const w = world(singles("abcdef".split("")));
    const names = (ticked: string[]) => unitsOffered(sheetOf([[], []]), w, [["b", "e"]], { group: 0, ticked }).map((u) => u.name).join(" ");
    expect(names([])).toBe("a b e c d f");
    expect(names(["b"])).toBe("b e a c d f");
    // Ticked, and nobody asked for them: the list does not move under her finger.
    expect(names(["d"])).toBe("a b e c d f");
  });
});
