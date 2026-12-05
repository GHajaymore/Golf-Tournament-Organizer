import { describe, it, expect } from "vitest";
import { clubCardToStore, isPlaceholderCard } from "../club-course-card";
import { readSource } from "@/lib/__tests__/source";

/**
 * AN EMPTY BOX IS NOT A PAR. Worked from the rule, not from the code: a card exists only when every
 * hole has a par and a stroke index; yardage is optional and is never invented.
 */
const blank = (n: number) => new Array(n).fill(0);
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const SI = [7, 1, 15, 5, 11, 3, 17, 9, 13, 8, 2, 16, 6, 12, 4, 18, 10, 14];

describe("clubCardToStore", () => {
  it("a course saved by its name alone has no card at all", () => {
    const r = clubCardToStore({ pars: blank(18), yards: blank(18), strokeIndex: blank(18) }, 18);
    expect(r).toEqual({ ok: true, pars: "", yards: "[]", strokeIndex: "", hasCard: false, hasIndex: false });
  });
  it("one blank par is refused, naming the hole", () => {
    const pars = [...PARS];
    pars[6] = 0;
    expect(clubCardToStore({ pars, yards: blank(18), strokeIndex: SI }, 18)).toEqual({ ok: false, error: "Par is needed for hole 7." });
  });
  it("every par and NO stroke index saves pars only (par known, index missing: gross only)", () => {
    expect(clubCardToStore({ pars: PARS, yards: [], strokeIndex: blank(18) }, 18)).toEqual({
      ok: true, pars: JSON.stringify(PARS), yards: "[]", strokeIndex: "", hasCard: true, hasIndex: false,
    });
  });
  it("every index filled saves both", () => {
    const r = clubCardToStore({ pars: PARS, yards: [], strokeIndex: SI }, 18);
    expect(r.ok && r.hasIndex).toBe(true);
    expect(r.ok && r.strokeIndex).toBe(JSON.stringify(SI));
  });
  it("one blank index is refused, naming the hole; a stroke index with no pars names hole 1's par", () => {
    const si = [...SI];
    si[11] = 0;
    expect(clubCardToStore({ pars: PARS, yards: [], strokeIndex: si }, 18)).toEqual({ ok: false, error: "Stroke index is needed for hole 12." });
    expect(clubCardToStore({ pars: blank(18), yards: [], strokeIndex: SI }, 18)).toEqual({ ok: false, error: "Par is needed for hole 1." });
  });
  it("a full card is stored as typed, and blank yards are never 400", () => {
    const r = clubCardToStore({ pars: PARS, yards: [], strokeIndex: SI }, 18);
    expect(r).toEqual({ ok: true, pars: JSON.stringify(PARS), yards: "[]", strokeIndex: JSON.stringify(SI), hasCard: true, hasIndex: true });
  });
  it("a nine-hole card is nine long, never padded to eighteen", () => {
    const r = clubCardToStore({ pars: PARS.slice(0, 9), yards: [], strokeIndex: [1, 5, 3, 9, 7, 2, 8, 4, 6] }, 9);
    expect(r.ok && JSON.parse(r.pars)).toHaveLength(9);
  });
  it("partly filled yards keep their blanks as 0, not 400", () => {
    const yards = blank(18);
    yards[0] = 350;
    const r = clubCardToStore({ pars: PARS, yards, strokeIndex: SI }, 18);
    expect(r.ok && JSON.parse(r.yards)).toEqual([350, ...new Array(17).fill(0)]);
  });
});

describe("the old fingerprint", () => {
  it("is exactly 18 x 4, index 1..18, 18 x 400", () => {
    const si = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(isPlaceholderCard(JSON.stringify(new Array(18).fill(4)), JSON.stringify(new Array(18).fill(400)), si)).toBe(true);
    expect(isPlaceholderCard(JSON.stringify(PARS), JSON.stringify(new Array(18).fill(400)), si)).toBe(false);
    expect(isPlaceholderCard("", "[]", "")).toBe(false);
  });
});

describe("no second copy of the invention", () => {
  it("saveClubCourse has no numeric fallback for a blank box", () => {
    const src = readSource("src", "app", "actions", "courses.ts");
    expect(src).not.toMatch(/holeArray\s*\(/);
    expect(src).not.toMatch(/\.fill\(\s*4\s*\)|\.fill\(\s*400\s*\)/);
    expect(src).toContain("clubCardToStore");
  });
});
