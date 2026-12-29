import { describe, it, expect } from "vitest";
import { parseTeeSheet, publishRefusal, unplacedRefusal, validateTeeSheet, groupForPlayer, type TeeSheet } from "../domain/tee-sheet";

/**
 * The tee sheet as a saved thing.
 *
 * The property under test: what gets stored is exactly the known shape, and
 * a sheet that would be wrong on the day — a player in two places, a name
 * outside the field, a tee time with nobody on it — is refused whole.
 */

const SHEET: TeeSheet = {
  savedAt: "2026-08-08T12:00:00Z",
  startType: "tee",
  groups: [
    { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["a", "b"] },
    { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ["c", "d"] },
  ],
  byHand: [],
};

describe("parsing what was stored", () => {
  it("round-trips a real sheet", () => {
    const parsed = parseTeeSheet(JSON.stringify(SHEET));
    expect(parsed).not.toBeNull();
    expect(parsed!.groups).toHaveLength(2);
    expect(parsed!.groups[0].playerIds).toEqual(["a", "b"]);
  });

  it("returns null for junk rather than throwing", () => {
    expect(parseTeeSheet("")).toBeNull();
    expect(parseTeeSheet("not json")).toBeNull();
    expect(parseTeeSheet('{"groups": "nope"}')).toBeNull();
  });

  it("drops malformed entries instead of storing them", () => {
    const parsed = parseTeeSheet(JSON.stringify({
      groups: [
        { name: "ok", startHole: 3, time: "9:00 AM", playerIds: ["a", 7, "", "b"] },
        { name: "bad", playerIds: "not-an-array" },
      ],
    }));
    expect(parsed!.groups).toHaveLength(1);
    expect(parsed!.groups[0].playerIds).toEqual(["a", "b"]);
  });

  it("repairs a nonsense start hole to the 1st", () => {
    const parsed = parseTeeSheet(JSON.stringify({ groups: [{ name: "g", startHole: -4, time: "", playerIds: ["a"] }] }));
    expect(parsed!.groups[0].startHole).toBe(1);
  });
});

describe("what makes a sheet publishable", () => {
  const field = new Set(["a", "b", "c", "d"]);

  it("passes a clean sheet", () => {
    expect(validateTeeSheet(SHEET, field, "publish")).toEqual([]);
  });

  it("names a player drawn in two groups", () => {
    const bad = { ...SHEET, groups: [SHEET.groups[0], { ...SHEET.groups[1], playerIds: ["b", "c"] }] };
    const problems = validateTeeSheet(bad, field, "publish");
    expect(problems.some((p) => p.includes("both"))).toBe(true);
  });

  it("refuses a player outside the confirmed field", () => {
    const bad = { ...SHEET, groups: [{ ...SHEET.groups[0], playerIds: ["a", "ghost"] }] };
    expect(validateTeeSheet(bad, field, "publish").some((p) => p.includes("confirmed field"))).toBe(true);
  });

  it("refuses a tee time with nobody on it", () => {
    const bad = { ...SHEET, groups: [{ ...SHEET.groups[0], playerIds: [] }] };
    expect(validateTeeSheet(bad, field, "publish").some((p) => p.includes("nobody"))).toBe(true);
  });

  it("refuses an empty sheet", () => {
    expect(validateTeeSheet({ ...SHEET, groups: [] }, new Set(), "publish")).toHaveLength(1);
  });
});

describe("your tee time", () => {
  it("finds the group a player is drawn in", () => {
    expect(groupForPlayer(SHEET, "c")!.name).toBe("Group 2");
    expect(groupForPlayer(SHEET, "ghost")).toBeNull();
  });
});

/**
 * A RE-DRAW STARTS FROM HOW THE SAVED SHEET WENT OFF (sweep 1, b17, 2026-10-10).
 *
 * A saved sheet stores whether the field went off one tee, a split, or a
 * shotgun. Nothing read it back: pressing Re-draw on a shotgun sheet opened
 * the builder on "One tee", and a secretary who only wanted to move two
 * players had quietly changed how sixty people start.
 */
describe("the start style a re-draw begins from", () => {
  it("is the saved sheet's own", async () => {
    const { startStyleOf } = await import("@/lib/domain/tee-sheet");
    expect(startStyleOf("shotgun")).toBe("shotgun");
    expect(startStyleOf("split")).toBe("split");
    expect(startStyleOf("tee")).toBe("tee");
  });

  it("is one tee when there is no sheet, or the stored word is not a start", async () => {
    const { startStyleOf } = await import("@/lib/domain/tee-sheet");
    expect(startStyleOf(undefined)).toBe("tee");
    expect(startStyleOf("")).toBe("tee");
    expect(startStyleOf("constructor")).toBe("tee");
  });

  it("the tee-sheet screen hands it to the builder, and the builder starts there", async () => {
    const { readSource } = await import("@/lib/__tests__/source");
    expect(readSource("src/app/(app)/foursomes/page.tsx")).toContain("savedStart={savedSheet?.startType}");
    expect(readSource("src/components/FoursomeMaker.tsx")).toContain("useState<StartStyle>(startStyleOf(savedStart))");
  });
});

/**
 * GROUPS MADE BY HAND (M1; written before the build, 28 Dec 2026, from the Principal Engineer's brief and the golf rulings of
 * that day). Every answer is counted on paper from the sheet written out in the row, and every sentence is typed as ruled.
 * RED before M1 unless a row says GREEN (by reading; nothing was run where these were written).
 */
describe("who was placed by hand is kept by the parser, and kept honest", () => {
  const stored = (byHand: unknown) =>
    JSON.stringify({
      savedAt: "2026-12-20T18:00:00Z",
      startType: "tee",
      groups: [
        { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["a", "b"] },
        { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [] },
        { name: "Group 3", startHole: 1, time: "8:20 AM", playerIds: ["c"] },
      ],
      ...(byHand === undefined ? {} : { byHand }),
    });

  it("the marks of players who are in a group come back, in the order stored", () => {
    expect(parseTeeSheet(stored(["c", "a"]))!.byHand).toEqual(["c", "a"]);
  });
  it("a mark for somebody in no group, a stranger, a number and a repeat are dropped: [a, a, z, 7, c, a] reads [a, c]", () => {
    expect(parseTeeSheet(stored(["a", "a", "z", 7, "c", "a"]))!.byHand).toEqual(["a", "c"]);
  });
  it("a sheet stored before M1 (no key), and a key that is not a list, read as nobody placed by hand", () => {
    expect(parseTeeSheet(stored(undefined))!.byHand).toEqual([]);
    expect(parseTeeSheet(stored("a"))!.byHand).toEqual([]);
    expect(parseTeeSheet(stored({ a: true }))!.byHand).toEqual([]);
  });
  it("GREEN: an empty group is kept by the parser with its time and hole (control: three groups stored, three read)", () => {
    const groups = parseTeeSheet(stored(["a"]))!.groups;
    expect(groups.map((g) => g.playerIds.length)).toEqual([2, 0, 1]);
    expect(groups[1]).toMatchObject({ name: "Group 2", time: "8:10 AM", startHole: 1 });
  });
  it("the same people off the same tees at the same times is the same sheet, whoever was placed by hand", async () => {
    const { sameSheet } = await import("../domain/tee-sheet");
    const one = parseTeeSheet(stored(["a"]))!;
    const other = parseTeeSheet(stored(["c"]))!;
    expect(one.byHand).not.toEqual(other.byHand);
    expect(sameSheet(one.groups, other.groups)).toBe(true);
  });
});

describe("a draft may be part-built, a sheet shown to players may not", () => {
  // Twelve in the field, a to l. Nine placed (a to i), one empty group: 12 - 9 = 3 with no group.
  const FIELD = new Set("abcdefghijkl".split(""));
  const group = (n: number, time: string, ids: string): TeeSheet["groups"][number] => ({ name: `Group ${n}`, startHole: 1, time, playerIds: ids.split("").filter(Boolean) });
  const made = (groups: TeeSheet["groups"], byHand: string[] = []): TeeSheet => ({ savedAt: "", startType: "tee", groups, byHand });
  const PART = made([group(1, "8:00 AM", "abcd"), group(2, "8:10 AM", "efgh"), group(3, "8:20 AM", "i"), group(4, "8:30 AM", "")], ["a", "i"]);
  const WHOLE = made([group(1, "8:00 AM", "abcd"), group(2, "8:10 AM", "efgh"), group(3, "8:20 AM", "ijkl")]);

  it("the one spelling of the refusal: plural, and one player", () => {
    expect(unplacedRefusal(3)).toBe("3 players have no group. Put each in a group, or draw the sheet again.");
    expect(unplacedRefusal(1)).toBe("1 player has no group. Put them in a group, or draw the sheet again.");
    expect(unplacedRefusal(12)).toBe("12 players have no group. Put each in a group, or draw the sheet again.");
  });

  it("as a draft the part-built sheet has nothing wrong with it", () => {
    expect(validateTeeSheet(PART, FIELD, "draft")).toEqual([]);
  });
  it("to publish it is refused, and the first thing said is the count of players with no group", () => {
    const problems = validateTeeSheet(PART, FIELD, "publish");
    expect(problems[0]).toBe("3 players have no group. Put each in a group, or draw the sheet again.");
    expect(problems).toContain("Group 4 has nobody in it.");
  });
  it("GREEN: a whole sheet has nothing wrong with it either way (the control for both rows above)", () => {
    expect(validateTeeSheet(WHOLE, FIELD, "draft")).toEqual([]);
    expect(validateTeeSheet(WHOLE, FIELD, "publish")).toEqual([]);
  });
  it("GREEN: a draft is still refused a player drawn twice, a stranger, a group of five and a sheet with no groups", () => {
    expect(validateTeeSheet(made([group(1, "8:00 AM", "ab"), group(2, "8:10 AM", "a")]), FIELD, "draft")).toEqual(["A player appears in both Group 1 and Group 2."]);
    expect(validateTeeSheet(made([group(1, "8:00 AM", "az")]), FIELD, "draft")).toEqual(["Group 1 includes a player who isn't in the confirmed field."]);
    expect(validateTeeSheet(made([group(1, "8:00 AM", "abcde")]), FIELD, "draft")).toEqual(["Group 1 has 5 players. A group takes four at most. Move one to another group."]);
    expect(validateTeeSheet(made([]), FIELD, "draft")).toEqual(["The sheet has no groups."]);
  });

  it("the flag door's question is the unplaced sentence or nothing: it never asks about a stored id that has left the field", () => {
    expect(publishRefusal(PART, FIELD)).toBe("3 players have no group. Put each in a group, or draw the sheet again.");
    expect(publishRefusal(WHOLE, FIELD)).toBeNull();
    // l withdrew after the draw: eleven in the field, all eleven on the sheet, and l's id still stored in Group 3.
    const eleven = new Set("abcdefghijk".split(""));
    expect(publishRefusal(WHOLE, eleven)).toBeNull();
    // The control: the whole validation does refuse that sheet, which is why the flag door must not run it.
    expect(validateTeeSheet(WHOLE, eleven, "publish")).toEqual(["Group 3 includes a player who isn't in the confirmed field."]);
  });
  it("one late entry on a whole sheet: 13 - 12 = 1", () => {
    expect(publishRefusal(WHOLE, new Set([...FIELD, "m"]))).toBe("1 player has no group. Put them in a group, or draw the sheet again.");
  });
});
