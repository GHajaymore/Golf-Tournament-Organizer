// `domain/tee-index.ts`: whose stroke index deals a player's strokes (row 9a; the Golf Pro's ruling of 9 Dec 2026).
// The ruling's 63 cells are in `src/lib/__tests__/matrix-tee-index.test.ts`; this file holds the module's own
// branches and the ruling's per-hole points assertion, worked by hand below.

import { describe, it, expect } from "vitest";
import { dealtIndex, strokeIndexRefusal, oneBallIndex, ownIndex, type PlayedTee } from "@/lib/domain/tee-index";
import { holeStrokesReceived, stablefordPointsForHole } from "@/lib/domain/stroke";
import { needsStrokeIndex, parseIndex } from "@/lib/domain/card-trust";

const COURSE = [7, 11, 15, 1, 9, 17, 5, 13, 3, 8, 16, 4, 12, 2, 18, 10, 6, 14];
const RED = [3, 1, 17, 9, 5, 15, 7, 11, 13, 6, 16, 2, 10, 12, 18, 14, 4, 8];
const SLIP = [3, 1, 17, 9, 5, 15, 7, 11, 13, 16, 16, 2, 10, 12, 18, 14, 4, 8];
const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4];
const CID = "zz-row9a-course";

function tee(name: string, strokeIndex: string, courseId = CID): PlayedTee {
  return { id: `zz-row9a-${name.toLowerCase()}`, name, courseId, strokeIndex };
}

describe("strokeIndexRefusal: is this a published order of holes (ruling 6)", () => {
  it("eighteen: each of 1 to 18 once, else not-once-each", () => {
    expect(strokeIndexRefusal(RED, 18)).toBeNull();
    expect(strokeIndexRefusal(COURSE, 18)).toBeNull();
    expect(strokeIndexRefusal(SLIP, 18)).toBe("not-once-each");
    expect(strokeIndexRefusal([...RED.slice(0, 17), 19], 18)).toBe("not-once-each");
    expect(strokeIndexRefusal([...RED.slice(0, 17), 0], 18)).toBe("not-once-each");
    expect(strokeIndexRefusal([...RED.slice(0, 17), 8.5], 18)).toBe("not-once-each");
    expect(strokeIndexRefusal([...RED.slice(0, 17), Number.NaN], 18)).toBe("not-once-each");
  });
  it("a nine-hole card's nine: nine different whole figures from 1 to 18", () => {
    expect(strokeIndexRefusal([1, 3, 5, 7, 9, 11, 13, 15, 17], 9)).toBeNull();
    expect(strokeIndexRefusal([1, 2, 3, 4, 5, 6, 7, 8, 9], 9)).toBeNull();
    expect(strokeIndexRefusal([1, 3, 5, 7, 9, 11, 13, 15, 15], 9)).toBe("not-once-each");
  });
  it("a nine-hole card's own printed two-loop eighteen: each of 1 to 18 exactly once (nineTwiceStrokeIndex: 'It wins')", () => {
    expect(strokeIndexRefusal(RED, 9)).toBeNull();
    expect(strokeIndexRefusal(SLIP, 9)).toBe("not-once-each");
  });
  it("any other length, or a card that is neither nine nor eighteen, is wrong-length", () => {
    expect(strokeIndexRefusal(RED.slice(0, 9), 18)).toBe("wrong-length");
    expect(strokeIndexRefusal(RED.slice(0, 10), 9)).toBe("wrong-length");
    expect(strokeIndexRefusal([...RED, 19], 9)).toBe("wrong-length");
    expect(strokeIndexRefusal([], 18)).toBe("wrong-length");
    expect(strokeIndexRefusal([1, 2, 3], 3)).toBe("wrong-length");
  });
});

describe("the stored card's holes decide the lengths accepted (cardHoles is the card's, never the round's)", () => {
  const NINE = [5, 1, 9, 3, 7, 2, 8, 4, 6];
  it("(a) a nine-hole card with the set's own two-loop eighteen is DEALT", () => {
    const d = dealtIndex(COURSE.slice(0, 9), tee("Red", JSON.stringify(RED)), undefined, 9, CID);
    expect(d.strokeIndex).toEqual(RED);
    expect(d.used).toEqual({ source: "tee", tee: { id: "zz-row9a-red", name: "Red" }, refused: null });
  });
  it("(b) a nine-hole card with a nine is dealt", () => {
    const d = dealtIndex(COURSE.slice(0, 9), tee("Red", JSON.stringify(NINE)), undefined, 9, CID);
    expect(d.strokeIndex).toEqual(NINE);
    expect(d.used.refused).toBeNull();
  });
  it("(c) an eighteen-hole card with a nine is refused as wrong-length, and the course's dealt", () => {
    const d = dealtIndex(COURSE, tee("Red", JSON.stringify(NINE)), undefined, 18, CID);
    expect(d.strokeIndex).toEqual(COURSE);
    expect(d.used.refused).toBe("wrong-length");
  });
});

describe("the name is the stroke index's own (M3)", () => {
  it("tee-index exports no `indexRefusal`: that name is the Handicap INDEX's check in handicap-label.ts", async () => {
    const mod: Record<string, unknown> = await import("@/lib/domain/tee-index");
    expect(Object.keys(mod)).not.toContain("indexRefusal");
    expect(typeof mod.strokeIndexRefusal).toBe("function");
  });
});

describe("ownIndex: a set's own table as stored (ruling 5)", () => {
  it("empty, an empty list, or blank in every place is no index of its own", () => {
    for (const blank of ["", "   ", "[]", JSON.stringify(new Array(18).fill(0)), JSON.stringify(new Array(18).fill(null))]) {
      expect(ownIndex(blank), JSON.stringify(blank)).toBeNull();
    }
    expect(ownIndex(null)).toBeNull();
    expect(ownIndex(undefined)).toBeNull();
  });
  it("a typed table is read as typed, and a blank among typed places is never filled in", () => {
    expect(ownIndex(JSON.stringify(RED))).toEqual(RED);
    const gap = ownIndex(JSON.stringify([...RED.slice(0, 17), null]))!;
    expect(gap).toHaveLength(18);
    expect(gap[17]).toBe(0);
    expect(strokeIndexRefusal(gap, 18)).toBe("not-once-each");
  });
  it("numerals stored as text, and text that is not a list, are none, as every other reader reads them", () => {
    expect(ownIndex(JSON.stringify(RED.map(String)))).toBeNull();
    for (const text of ["3,1,17", "{}", "null", "7", "[1,2"]) expect(ownIndex(text), text).toBeNull();
  });
  it("'none' is needsStrokeIndex(parseIndex(stored)) for every input: one answer with the cards and the boards", () => {
    const inputs: (string | null | undefined)[] = [
      null,
      undefined,
      "",
      "   ",
      "[]",
      JSON.stringify(new Array(18).fill(0)),
      JSON.stringify(new Array(18).fill(null)),
      JSON.stringify(new Array(18).fill("")),
      JSON.stringify(new Array(18).fill(" ")),
      JSON.stringify(RED),
      JSON.stringify(SLIP),
      JSON.stringify(RED.slice(0, 9)),
      JSON.stringify(RED.map(String)),
      JSON.stringify([...RED.slice(0, 17), null]),
      JSON.stringify([...RED.slice(0, 17), "6"]),
      JSON.stringify([0, 0, 0, 0, 0, 0, 0, 0, 7]),
      "3,1,17",
      "{}",
      "null",
      "7",
      "[1,2",
    ];
    for (const s of inputs) {
      expect(ownIndex(s) === null, JSON.stringify(s)).toBe(needsStrokeIndex(parseIndex(s)));
    }
  });
});

describe("dealtIndex: the table one player is dealt on", () => {
  it("a valid own table is dealt (ruling 1)", () => {
    const d = dealtIndex(COURSE, tee("Red", JSON.stringify(RED)), undefined, 18, CID);
    expect(d.strokeIndex).toEqual(RED);
    expect(d.used).toEqual({ source: "tee", tee: { id: "zz-row9a-red", name: "Red" }, refused: null });
  });
  it("no set, or a set with none of its own: the course's, nothing refused (ruling 5)", () => {
    expect(dealtIndex(COURSE, null, undefined, 18, CID)).toEqual({
      strokeIndex: COURSE,
      used: { source: "course", tee: null, refused: null },
    });
    const yellow = dealtIndex(COURSE, tee("Yellow", ""), undefined, 18, CID);
    expect(yellow.strokeIndex).toEqual(COURSE);
    expect(yellow.used).toEqual({ source: "course", tee: { id: "zz-row9a-yellow", name: "Yellow" }, refused: null });
  });
  it("a malformed table is never dealt from: the course's, and the refusal said (ruling 6)", () => {
    const slip = dealtIndex(COURSE, tee("Red", JSON.stringify(SLIP)), undefined, 18, CID);
    expect(slip.strokeIndex).toEqual(COURSE);
    expect(slip.used.refused).toBe("not-once-each");
    const short = dealtIndex(COURSE, tee("Red", JSON.stringify(RED.slice(0, 9))), undefined, 18, CID);
    expect(short.strokeIndex).toEqual(COURSE);
    expect(short.used.refused).toBe("wrong-length");
  });
  it("a set from another course is refused; with no card course id it is not judged", () => {
    const away = dealtIndex(COURSE, tee("Red", JSON.stringify(RED), "zz-row9a-other"), undefined, 18, CID);
    expect(away.strokeIndex).toEqual(COURSE);
    expect(away.used.refused).toBe("another-course");
    expect(dealtIndex(COURSE, tee("Red", JSON.stringify(RED), "zz-row9a-other"), undefined, 18, undefined).strokeIndex).toEqual(RED);
    // A set with no table of its own is the course's whichever course it names: nothing to refuse.
    expect(dealtIndex(COURSE, tee("Yellow", "", "zz-row9a-other"), undefined, 18, CID).used.refused).toBeNull();
  });
  it("frozen: null and '' are the course's; a frozen table is kept whatever the set says now; a malformed one is refused", () => {
    const red = tee("Red", JSON.stringify(RED));
    expect(dealtIndex(COURSE, red, null, 18, CID).strokeIndex).toEqual(COURSE);
    expect(dealtIndex(COURSE, red, "", 18, CID).strokeIndex).toEqual(COURSE);
    const edited = tee("Red", JSON.stringify(COURSE));
    const kept = dealtIndex(COURSE, edited, JSON.stringify(RED), 18, CID);
    expect(kept.strokeIndex).toEqual(RED);
    expect(kept.used.source).toBe("frozen");
    const bad = dealtIndex(COURSE, red, JSON.stringify(SLIP), 18, CID);
    expect(bad.strokeIndex).toEqual(COURSE);
    expect(bad.used.refused).toBe("not-once-each");
  });
  it("hands back a copy: a caller that narrows the table cannot change the course's", () => {
    const course = [...COURSE];
    const d = dealtIndex(course, null, undefined, 18, CID);
    d.strokeIndex[0] = 99;
    expect(course).toEqual(COURSE);
  });
});

describe("oneBallIndex: one ball a side takes one table (ruling 2)", () => {
  const red = () => dealtIndex(COURSE, tee("Red", JSON.stringify(RED)), undefined, 18, CID);
  const white = () => dealtIndex(COURSE, tee("White", ""), undefined, 18, CID);
  const yellow = () => dealtIndex(COURSE, tee("Yellow", ""), undefined, 18, CID);
  const slip = () => dealtIndex(COURSE, tee("Red", JSON.stringify(SLIP)), undefined, 18, CID);

  it("four on Red share Red's", () => {
    const d = oneBallIndex(COURSE, [red(), red(), red(), red()]);
    expect(d.strokeIndex).toEqual(RED);
    expect(d.used.source).toBe("tee");
  });
  it("Red and White do not share: the course's", () => {
    expect(oneBallIndex(COURSE, [red(), white(), red(), white()]).strokeIndex).toEqual(COURSE);
    expect(oneBallIndex(COURSE, [white(), red()]).strokeIndex).toEqual(COURSE);
  });
  it("White and Yellow share the course's, compared as tables, not as tee ids", () => {
    const d = oneBallIndex(COURSE, [white(), yellow()]);
    expect(d.strokeIndex).toEqual(COURSE);
    expect(d.used).toEqual({ source: "course", tee: null, refused: null });
  });
  it("a refused Red counts as the course's", () => {
    expect(oneBallIndex(COURSE, [slip(), white()]).strokeIndex).toEqual(COURSE);
  });
  it("nobody: the course's", () => {
    expect(oneBallIndex(COURSE, []).strokeIndex).toEqual(COURSE);
  });
});

describe("the per-hole points assertion (ruling 1, worked by hand)", () => {
  // P, Index 21.4 on Red (73.6 / 131, par 72): 21.4 x 131 / 113 + 1.6 = 26.4088; at 95% 25.0884, so 25: one stroke on
  // every hole and a second where the table reads 7 or less. Red reads 1, 9, 5, 13, 6, 12 on holes 2, 4, 5, 9, 10, 14
  // (strokes 2, 1, 2, 1, 2, 1); the course reads 11, 1, 9, 3, 8, 2 (strokes 1, 2, 1, 2, 1, 2). Gross 9, 5, 7, 6, 6, 4
  // on pars 5, 4, 4, 4, 4, 4. Points are 2 + par - net, never below nought (Rule 21.1b).
  const holes = [2, 4, 5, 9, 10, 14];
  const gross = [9, 5, 7, 6, 6, 4];

  function pointsOn(table: readonly number[]): number[] {
    return holes.map((h, i) => stablefordPointsForHole(gross[i], PARS[h - 1], holeStrokesReceived(25, table[h - 1], 18)));
  }

  it("scores 0, 2, 1, 1, 2, 3 on her own table, and refuses the course's 0, 3, 0, 2, 1, 4", () => {
    const own = dealtIndex(COURSE, tee("Red", JSON.stringify(RED)), undefined, 18, CID);
    expect(pointsOn(own.strokeIndex)).toEqual([0, 2, 1, 1, 2, 3]);
    expect(pointsOn(own.strokeIndex)).not.toEqual([0, 3, 0, 2, 1, 4]);
    expect(pointsOn(COURSE)).toEqual([0, 3, 0, 2, 1, 4]);
  });
});
