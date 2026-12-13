import { describe, expect, it } from "vitest";
import { assignCardRows, parseCard } from "../domain/scorecard-parse";
import { cardBoxes } from "../domain/club-course-card";
import { cardDifferences } from "../domain/course-directory";
import { cardTrustNote, inHoleOrder } from "../domain/card-trust";
import { pickedCardNote } from "../domain/picked-card";
import { readSource } from "./source";

/**
 * A BLANK STROKE INDEX IS NEVER SAVED AS HOLE ORDER (S2b; the Golf Pro's ruling, 6 Dec 2026).
 *
 * Rules of Handicapping, Appendix E, and Committee Procedures 5I: strokes fall by the Committee's stroke
 * index. 1 to 18 in hole order is what a blank one was once filled with, and it puts the strokes on the
 * wrong holes while every total still looks ordinary. Worked by hand on the invented card below, a player
 * receiving five strokes: the holes whose printed index is 1 to 5 are holes 2, 4, 6, 11 and 15; by hole
 * order they would be holes 1 to 5. One hole in five is right, so in a match four strokes fall on holes
 * they were never given on.
 *
 * The doors left open after `saveClubCourse` stopped inventing one (C2): the paste box read a table's
 * hole-number header as the index; score entry's course prompt was handed 4s, 400s and 1 to 18 for a
 * course with no card; the directory's "missing" marker could be copied over a club's own index.
 */
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4]; // 36 + 36 = 72
const SI = [7, 1, 15, 3, 11, 5, 17, 9, 13, 8, 2, 16, 6, 12, 4, 18, 10, 14];
const HOLE_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];

it("the worked figure: five strokes by the printed index fall on 2, 4, 6, 11 and 15, by hole order on 1 to 5", () => {
  const given = (si: number[]) => si.flatMap((v, i) => (v <= 5 ? [i + 1] : []));
  expect(given(SI)).toEqual([2, 4, 6, 11, 15]);
  expect(given(HOLE_ORDER)).toEqual([1, 2, 3, 4, 5]);
});

describe("the paste box", () => {
  it("a table with no index row does not take its unlabelled hole-number header as one", () => {
    const rows = assignCardRows([HOLE_ORDER.join(" "), `Par ${PARS.join(" ")}`].join("\n"));
    expect(rows.pars).toContain("Par");
    expect(rows.strokeIndex, "the hole numbers were read as the stroke index").toBe("");
    expect(rows.recognised).toContain("hole numbers");
  });

  it("the same with the header after two unlabelled rows short of a card, and with Out and In between", () => {
    const header = "1 2 3 4 5 6 7 8 9 OUT 10 11 12 13 14 15 16 17 18 IN";
    expect(assignCardRows([PARS.join(" "), header].join("\n")).strokeIndex).toBe("");
  });

  it("CONTROL: a real index row beside the header is still read", () => {
    const card = parseCard(assignCardRows([HOLE_ORDER.join(" "), PARS.join(" "), SI.join(" ")].join("\n")), 18);
    expect(card.ok).toBe(true);
    expect(card.pars).toEqual(PARS);
    expect(card.strokeIndex).toEqual(SI);
  });

  it("CONTROL: a row the club LABELS as its index is theirs, whatever it says", () => {
    const rows = assignCardRows([`Par ${PARS.join(" ")}`, `S.I. ${HOLE_ORDER.join(" ")}`].join("\n"));
    expect(parseCard(rows, 18).strokeIndex).toEqual(HOLE_ORDER);
  });
});

describe("the boxes a stored card opens in", () => {
  it("a missing index is eighteen empty boxes, whether stored empty or as the directory's zeros", () => {
    expect(cardBoxes([], 18)).toEqual(new Array(18).fill(""));
    expect(cardBoxes(new Array(18).fill(0), 18)).toEqual(new Array(18).fill(""));
  });
  it("a course with pars and no index keeps its pars in the boxes", () => {
    expect(cardBoxes(PARS, 18)).toEqual(PARS.map(String));
  });
  it("a nine keeps its nine, and the boxes past it are empty", () => {
    expect(cardBoxes(PARS.slice(0, 9), 18)).toEqual([...PARS.slice(0, 9).map(String), ...new Array(9).fill("")]);
  });
  it("the club's course list hands the screens what is stored, with no card made up beside it", () => {
    const src = readSource("src", "lib", "services", "courses.ts");
    expect(src).not.toMatch(/i\s*\+\s*1/);
    expect(src).not.toMatch(/\.fill\(\s*\d+\s*\)/);
  });
});

describe("the directory's missing index", () => {
  const zeros = new Array(18).fill(0);
  it("is not a difference from the club's own: the source has nothing to say about it", () => {
    expect(cardDifferences({ pars: PARS, strokeIndex: SI }, { pars: PARS, strokeIndex: zeros })).toEqual([]);
  });
  it("CONTROL: a real index that differs is still named", () => {
    const theirs = [...SI];
    [theirs[0], theirs[1]] = [theirs[1], theirs[0]];
    expect(cardDifferences({ pars: PARS, strokeIndex: SI }, { pars: PARS, strokeIndex: theirs })).toHaveLength(2);
  });
});

describe("a card stored in hole order before this is SAID, never rewritten", () => {
  const unchecked = { source: "manual", verifiedAt: null, verifiedBy: "" };
  const stored = (si: number[]) => ({ ...unchecked, pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(si) });

  it("knows hole order at nine and at eighteen, and nothing else", () => {
    expect(inHoleOrder(HOLE_ORDER)).toBe(true);
    expect(inHoleOrder(HOLE_ORDER.slice(0, 9))).toBe(true);
    expect(inHoleOrder(SI)).toBe(false);
    expect(inHoleOrder([])).toBe(false);
    expect(inHoleOrder([1, 2, 3])).toBe(false);
  });
  it("warns when the course is picked, and on the screens that score against it", () => {
    expect(pickedCardNote(stored(HOLE_ORDER))?.text).toContain("1 to 18 in hole order");
    expect(pickedCardNote(stored(HOLE_ORDER))?.warn).toBe(true);
    expect(cardTrustNote(unchecked, new Date("2026-12-11"), undefined, HOLE_ORDER)?.short).toContain("hole order");
  });
  it("says nothing of the kind about a real index, nor once somebody at the club has checked the card", () => {
    expect(pickedCardNote(stored(SI))?.text).not.toContain("hole order");
    const checked = { source: "manual", verifiedAt: new Date("2026-12-01"), verifiedBy: "zz Checker" };
    expect(cardTrustNote(checked, new Date("2026-12-11"), undefined, HOLE_ORDER)?.level).toBe("checked");
  });
});
