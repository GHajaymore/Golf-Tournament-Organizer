import { describe, expect, it } from "vitest";
import { concessionMark, concessionStands, type Pressing, type Standing } from "@/lib/domain/concession-stands";

/**
 * WHO MAY TAKE A CONCESSION OFF WITH A TYPED RESULT (Golf Product Lead, 24 Dec 2026, sheet s, decisions 1 to 5).
 *
 * THE TABLE, WORKED BY HAND from the ruling and not from the code. zz-Ann is one side of the match and zz-Bea the other.
 *   1. A recorded concession stands against every press whose page did not draw it.
 *   2. Only staff whose page drew it may take it off. A player never does, whether his page drew it or not.
 *   3. A file names no page, so it never does.
 *   4. A pair that did not turn up and LOSES is held in the same column, and is the same: but it is not a concession, so a page,
 *      or a yes, that was about the one does not take off the other.
 *   5. In a cup nothing takes a concession off, and the result is stored beside it, as before.
 * And a page that says nothing drew none: a page from before this, a file, a test.
 */
const ANN = "zz-ann";
const BEA = "zz-bea";
const EVERYBODY: Pressing[] = ["staff", "player", "file"];
/** What a page may send that is no side: nothing at all, "nobody", and what no page of ours sends. */
const DREW_NONE: [string, unknown][] = [
  ["says nothing (a page from before this)", undefined],
  ["says nobody", ""],
  ["sends null", null],
  ["sends a number", 7],
  ["sends the side inside a list", [BEA]],
  ["sends an object", { forfeitedBy: BEA }],
  ["sends more than an id can be", BEA.padEnd(65, "x")],
];
const asked = (forfeitedBy: string, by: Pressing, drew: unknown, cup = false): Standing => concessionStands({ row: { forfeitedBy, absentSide: "" }, by, drew, cup, beneath: false });

describe("a match nobody conceded", () => {
  it.each(EVERYBODY.flatMap((by) => DREW_NONE.map(([says, drew]) => ({ by, says, drew }))))("$by, a page that $says: nothing to ask", ({ by, drew }) => {
    expect(asked("", by, drew)).toBe("none");
  });
  it.each(EVERYBODY)("%s, a page that drew zz-Bea's concession: it was taken back since", (by) => {
    expect(asked("", by, BEA)).toBe("gone");
  });
});

describe("a match zz-Bea conceded", () => {
  it("staff whose page drew zz-Bea's concession may take it off (case 11)", () => {
    expect(asked(BEA, "staff", BEA)).toBe("may-go");
  });
  it.each(DREW_NONE)("staff, a page that %s: it stands (cases 6 and 17)", (_says, drew) => {
    expect(asked(BEA, "staff", drew)).toBe("stands");
  });
  it("staff whose page, or whose Yes, was about zz-Ann's concession: zz-Bea's stands (case 7)", () => {
    expect(asked(BEA, "staff", ANN)).toBe("stands");
  });
  it.each([BEA, ANN, ...DREW_NONE.map(([, drew]) => drew)])("a player never takes it off, whatever the page drew: %j (cases 1, 2, 3 and 5)", (drew) => {
    expect(asked(BEA, "player", drew)).toBe("stands");
  });
  it.each([BEA, undefined])("a file never does: %j (case 13)", (drew) => {
    expect(asked(BEA, "file", drew)).toBe("stands");
  });
});

/** The committee set zz-Bea's concession aside with a won card, and it is kept beneath: none is on the row (Golf's ruling, 24 Dec 2026, row 2). */
describe("a match whose concession is kept beneath a won card", () => {
  const beneath = (by: Pressing, drew: unknown, cup = false) => concessionStands({ row: { forfeitedBy: "", absentSide: "" }, by, drew, cup, beneath: true });
  it.each(["player", "file"] as const)("a result from a %s does not end it, whatever the page drew", (by) => {
    expect([beneath(by, undefined), beneath(by, ""), beneath(by, BEA)]).toEqual(["beneath", "beneath", "beneath"]);
  });
  it("the committee's does: their page drew nobody's, and there is nothing to ask", () => {
    expect(beneath("staff", "")).toBe("none");
    expect(beneath("staff", BEA), "their page still drew it on the match").toBe("gone");
  });
  it("CONTROL: a cup keeps none beneath, and nor is one read where a concession is on the match", () => {
    expect(beneath("player", "", true)).toBe("none");
    expect(concessionStands({ row: { forfeitedBy: BEA, absentSide: "" }, by: "player", drew: BEA, cup: false, beneath: true })).toBe("stands");
  });
});

describe("zz-Bea's pair did not turn up, and loses", () => {
  const absent = { forfeitedBy: BEA, absentSide: BEA };
  const askedOfIt = (by: Pressing, drew: unknown) => concessionStands({ row: absent, by, drew, cup: false, beneath: false });
  it("what a page says it drew tells the two apart, and says nothing where there is neither", () => {
    const marks = [concessionMark({ forfeitedBy: BEA, absentSide: "" }), concessionMark(absent), concessionMark({ forfeitedBy: ANN, absentSide: "" })];
    expect(new Set(marks).size).toBe(3);
    expect(marks[0], "a concession is said by the side's own id, as Clear says it").toBe(BEA);
    // Answered "play it later", or halved: no side lost, and the column of concessions is empty.
    for (const none of [{}, { forfeitedBy: null, absentSide: null }, { forfeitedBy: "", absentSide: BEA }]) expect(concessionMark(none)).toBe("");
  });
  it("staff whose page drew it may take it off; one that drew nothing, or a concession by the same pair, does not", () => {
    expect(askedOfIt("staff", concessionMark(absent))).toBe("may-go");
    expect([askedOfIt("staff", ""), askedOfIt("staff", undefined), askedOfIt("staff", BEA)]).toEqual(["stands", "stands", "stands"]);
  });
  it("and the other way about: zz-Bea conceded, under a page that drew her as not there", () => {
    expect(asked(BEA, "staff", concessionMark(absent))).toBe("stands");
  });
  it.each(["player", "file"] as const)("a %s never does", (by) => {
    expect(askedOfIt(by, concessionMark(absent))).toBe("stands");
  });
});

describe("in a cup the concession is the organizer's to undo, and what is typed is stored beside it (case 15)", () => {
  it.each(EVERYBODY.flatMap((by) => [BEA, ANN, undefined].map((drew) => ({ by, drew }))))("$by, the page drew $drew: kept", ({ by, drew }) => {
    expect(asked(BEA, by, drew, true)).toBe("kept-in-cup");
  });
  it.each(EVERYBODY)("CONTROL, %s: with nobody conceding there is nothing to keep, nor where one was undone since: a cup is as it was", (by) => {
    expect([asked("", by, undefined, true), asked("", by, BEA, true)]).toEqual(["none", "none"]);
  });
});
