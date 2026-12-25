import { describe, expect, it } from "vitest";
import { clearArgumentsInPlace, pressArgumentsInPlace, resultArgumentsInPlace } from "@/lib/domain/arguments-in-place";
import { readSource } from "./source";

/**
 * A PAGE OPEN ACROSS A RELEASE SENDS AN ARGUMENT ONE PLACE EARLIER (the second read of row 49's cure, C.4, 25 Dec 2026).
 *
 * A page of before sends `unpressed` where the concession the page drew is read now, and what a play-off showed where the cards a
 * match may have started from are read now. One row each, and the controls: a page of today is read exactly as it sends.
 */
describe("a Final result: `true` in the concession's place is that page's `unpressed`", () => {
  it("RED: a page of before says the result was not pressed, one place early", () => {
    expect(resultArgumentsInPlace(true, undefined)).toEqual({ concession: undefined, unpressed: true });
  });
  it("RED: and one that says it was pressed", () => {
    expect(resultArgumentsInPlace(false, undefined)).toEqual({ concession: undefined, unpressed: false });
  });
  it("CONTROL: a page of today is read as it sends: a side that conceded, and whether it was pressed", () => {
    expect(resultArgumentsInPlace("A", true)).toEqual({ concession: "A", unpressed: true });
    expect(resultArgumentsInPlace("", undefined)).toEqual({ concession: "", unpressed: undefined });
    expect(resultArgumentsInPlace(undefined, undefined)).toEqual({ concession: undefined, unpressed: undefined });
  });
});

describe("a Clear: what is not a list in the third place is what the page showed", () => {
  it("RED: a page of before says what the play-off showed, where the cards it started from are read", () => {
    const showed = "play-off: 2nd extra hole";
    expect(clearArgumentsInPlace(showed as unknown as string[][], undefined)).toEqual({ startedFrom: undefined, showed });
  });
  it("CONTROL: a page of today is read as it sends", () => {
    const cards = [["A", null]];
    expect(clearArgumentsInPlace(cards, "shown")).toEqual({ startedFrom: cards, showed: "shown" });
    expect(clearArgumentsInPlace(undefined, undefined)).toEqual({ startedFrom: undefined, showed: undefined });
    expect(clearArgumentsInPlace([], undefined)).toEqual({ startedFrom: [], showed: undefined });
  });
});

describe("holes and a stroke card: an object in the concession's place is that page's order", () => {
  const from = { p: "page-1", seen: 3, n: [1, 2] };
  it("RED: a page of before says which page it is and which press, one place early", () => {
    expect(pressArgumentsInPlace(from, undefined)).toEqual({ concession: undefined, from });
  });
  it("CONTROL: a page of today is read as it sends: a mark, none drawn, and a page that says nothing", () => {
    expect(pressArgumentsInPlace("A", from)).toEqual({ concession: "A", from });
    expect(pressArgumentsInPlace("", from)).toEqual({ concession: "", from });
    expect(pressArgumentsInPlace(undefined, from)).toEqual({ concession: undefined, from });
    expect(pressArgumentsInPlace(null, undefined)).toEqual({ concession: null, from: undefined });
  });
});

describe("the doors read their arguments into place before anything else is made of them", () => {
  const desk = readSource("src/app/actions/tournament.ts");
  const door = (name: string) => {
    const at = desk.indexOf(`export async function ${name}(`);
    return desk.slice(at, desk.indexOf("\n}\n", at));
  };
  it("RED: `applyMatchResult`, which the phone's door hands its own on to", () => {
    // Put back into the two names the door goes on with: asked and not kept, a page of before is read one place out all the same.
    expect(door("applyMatchResult")).toMatch(/\(\{ concession, unpressed \} = resultArgumentsInPlace\(concession, unpressed\)\);/);
    expect(door("keepMyMatchResult")).toMatch(/ = await applyMatchResult\(.*, seen, concession, unpressed, from\);/);
  });
  it("RED: the three doors of holes and stroke cards, first of all", () => {
    for (const name of ["saveMatchHoles", "saveMatchScorecard", "saveTeamScorecard"]) {
      expect(door(name), name).toMatch(/^[^{]*?\): Promise<[^{]*> \{\s*\(\{ concession, from \} = pressArgumentsInPlace\(concession, from\)\);/);
    }
  });
  it("RED: `clearMatch`, above its first use of the cards it started from", () => {
    const clear = door("clearMatch");
    const read = clear.indexOf("clearArgumentsInPlace(startedFrom, showed)");
    expect(read).toBeGreaterThan(-1);
    const uses = [...clear.matchAll(/\bstartedFrom\b/g)].map((m) => m.index).filter((at) => at > clear.indexOf("): Promise<"));
    expect(Math.min(...uses)).toBeGreaterThanOrEqual(read - "({ startedFrom, showed } = ".length);
  });
});
