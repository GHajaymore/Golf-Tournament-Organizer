// ROW 9a: A TEE SET'S OWN STROKE INDEX, the Golf Pro's ruling of 9 Dec 2026 as a matrix (design section 7).
//
// The cell lives here and not in `matrix.test.ts` because that file is held by twenty open PRs on 9 Dec 2026
// (#1493 to #1661); the house pattern since #1631 is a `matrix-*.test.ts` file of its own.
//
// THE RULE (rulings 1, 2, 5, 6):
//   - own ball (Stableford, singles, four-ball, the cap, a maximum, a net skin): each player is dealt strokes on
//     their OWN set's index (Committee Procedures 5J(4); the USGA's guidance for mixed competitions);
//   - one ball a side (foursomes): ONE table, the one every player in the match shares, else the course's;
//   - a set with no index of its own takes the course's; a malformed one is never dealt from (the course's is).
//
// THE AXES: 7 formats x 3 ways the field is on its sets x 3 states of Red's table = 63 cells, count asserted.
//
// HOW THE EXPECTATION IS WORKED, by a route the code does not take:
//   - Course Handicaps in WHOLE 1,130ths of a stroke from the decimal index (index tenths x slope + (Course Rating
//     tenths - par tenths) x 113: Rules of Handicapping 6.1), the allowance taken of that and rounded once, a half
//     upwards (6.2a, Appendix C), in integers. No call to `courseHandicapExact` or `playingHandicapFrom`.
//   - The table is chosen by the ruling TYPED as a decision (Red's own table only for a player on Red while Red's
//     table is valid; a one-ball side's shared table or the course's), never by asking `dealtIndex`.
//   - Strokes are allocated by INVERTING the table ("which hole carries each rank") and walking the strokes round
//     it: the Nth stroke goes on the hole ranked ((N - 1) mod 18) + 1 (Rule 6.2 / Appendix E). No call to
//     `holeStrokesReceived`.
//   The code's route: `courseHandicapExact` -> `playingHandicapFrom` -> `dealtIndex` / `oneBallIndex` ->
//   `holeStrokesReceived`, as 9b's readers will run it.
//
// INVARIANTS (design section 7): (i) the holes carrying a player's Nth stroke are the N lowest ranks of THAT
// player's table; (ii) the strokes dealt add up to the handicap whatever the table (the slip breaks it: 24 of 25);
// (iii) a one-ball side has one table for all its players; (iv) with Red's table empty, or refused, every cell
// equals the all-course allocation.
//
// The named cells below the matrix are the ruling's worked figures, typed from the ruling, not computed.

import { describe, it, expect } from "vitest";
import { dealtIndex, oneBallIndex, type DealtIndex, type PlayedTee } from "@/lib/domain/tee-index";
import { courseHandicapExact, playingHandicapFrom } from "@/lib/domain/handicap";
import { holeStrokesReceived, stablefordPointsForHole } from "@/lib/domain/stroke";

// ---- The ruling's course (par 72 on every set, so Rule 6.2b gives nobody a stroke) ---------------------------

const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4];
const COURSE = [7, 11, 15, 1, 9, 17, 5, 13, 3, 8, 16, 4, 12, 2, 18, 10, 6, 14];
const RED = [3, 1, 17, 9, 5, 15, 7, 11, 13, 6, 16, 2, 10, 12, 18, 14, 4, 8];
/** Ruling 6's slip: hole 10 typed 16 for 6. Sixteen twice, six missing. */
const SLIP = [3, 1, 17, 9, 5, 15, 7, 11, 13, 16, 16, 2, 10, 12, 18, 14, 4, 8];
const COURSE_ID = "zz-row9a-course";
const HOLES = 18;
const PAR_TENTHS = 720;

type SetName = "White" | "Red" | "Yellow";
/** Course Rating in tenths and Slope, typed from the ruling. */
const RATING: Record<SetName, { crTenths: number; slope: number }> = {
  White: { crTenths: 712, slope: 128 },
  Red: { crTenths: 736, slope: 131 },
  Yellow: { crTenths: 694, slope: 121 },
};

type Who = "P" | "Q" | "R" | "S";
const PLAYERS: Who[] = ["P", "Q", "R", "S"];
/** Handicap Index in tenths (decimal indexes, as a golfer has them). */
const INDEX_TENTHS: Record<Who | "T", number> = { P: 214, Q: 98, R: 43, S: 299, T: 146 };

// ---- The axes -----------------------------------------------------------------------------------------------

type Format = "stableford-95" | "singles-100" | "fourball-90" | "foursomes-50" | "cap-course" | "maximum-95" | "skin-95";
const FORMATS: Format[] = ["stableford-95", "singles-100", "fourball-90", "foursomes-50", "cap-course", "maximum-95", "skin-95"];

type Field = "all-course" | "mixed" | "all-red";
const FIELDS: Field[] = ["all-course", "mixed", "all-red"];
/** all-course: White and Yellow (neither has a table of its own). mixed: the ruling's field. all-red: every ball on Red. */
const SETS: Record<Field, Record<Who, SetName>> = {
  "all-course": { P: "Yellow", Q: "White", R: "White", S: "Yellow" },
  mixed: { P: "Red", Q: "White", R: "White", S: "Red" },
  "all-red": { P: "Red", Q: "Red", R: "Red", S: "Red" },
};

type RedState = "own" | "none" | "slip";
const RED_STATES: RedState[] = ["own", "none", "slip"];
const RED_STORED: Record<RedState, string> = { own: JSON.stringify(RED), none: "", slip: JSON.stringify(SLIP) };

// ---- The expectation's route ---------------------------------------------------------------------------------

/** Exact Course Handicap in 1,130ths of a stroke: index x slope / 113 + (CR - par), times 1,130. */
function ch1130(who: Who | "T", set: SetName): number {
  const { crTenths, slope } = RATING[set];
  return INDEX_TENTHS[who] * slope + (crTenths - PAR_TENTHS) * 113;
}
/** A figure in 1,130ths taken at `pct` per cent and rounded once, a half upwards, in integers (positive figures). */
function allowed(x1130: number, pct: number): number {
  return Math.floor((2 * x1130 * pct + 113_000) / 226_000);
}
/** Ruling 1 / 5 / 6 typed: Red's own table only for a ball on Red while Red's table is a valid order. */
function ruledTable(set: SetName, red: RedState): number[] {
  return set === "Red" && red === "own" ? RED : COURSE;
}
/** Strokes per hole by inverting the table: stroke N goes on the hole ranked ((N - 1) mod 18) + 1. */
function byInversion(table: readonly number[], strokes: number): number[] {
  const holeOfRank: number[] = [];
  table.forEach((rank, hole) => {
    holeOfRank[rank - 1] = hole;
  });
  expect(holeOfRank.filter((h) => h !== undefined)).toHaveLength(HOLES); // only a valid order may be inverted
  const out = new Array<number>(HOLES).fill(0);
  for (let n = 0; n < strokes; n += 1) out[holeOfRank[n % HOLES]] += 1;
  return out;
}

// ---- The code's route ----------------------------------------------------------------------------------------

function teeOf(set: SetName, red: RedState): PlayedTee {
  return {
    id: `zz-row9a-${set.toLowerCase()}`,
    name: set,
    courseId: COURSE_ID,
    strokeIndex: set === "Red" ? RED_STORED[red] : "",
  };
}
function exactOf(who: Who | "T", set: SetName): number {
  const { crTenths, slope } = RATING[set];
  return courseHandicapExact(INDEX_TENTHS[who] / 10, { courseRating: crTenths / 10, slopeRating: slope, par: 72 });
}
function dealt(set: SetName, red: RedState): DealtIndex {
  return dealtIndex(COURSE, teeOf(set, red), undefined, HOLES, COURSE_ID);
}
function allocate(table: readonly number[], strokes: number): number[] {
  return table.map((si) => holeStrokesReceived(strokes, si, HOLES));
}

// ---- One cell -------------------------------------------------------------------------------------------------

interface Ball {
  /** Who plays it (one name own ball; the side's two names for a one ball). */
  who: string;
  strokes: number;
  expectedTable: number[];
  dealtTable: number[];
}

/** The balls a format deals strokes to, each with its handicap worked both ways and checked equal. */
function ballsOf(format: Format, field: Field, red: RedState): Ball[] {
  const set = SETS[field];
  const own = (who: Who, strokesExpected: number, strokesCode: number): Ball => {
    expect(strokesCode, `${who}'s handicap, two routes`).toBe(strokesExpected);
    return { who, strokes: strokesExpected, expectedTable: ruledTable(set[who], red), dealtTable: dealt(set[who], red).strokeIndex };
  };
  switch (format) {
    case "stableford-95":
    case "maximum-95":
    case "skin-95":
      return PLAYERS.map((w) => own(w, allowed(ch1130(w, set[w]), 95), playingHandicapFrom(exactOf(w, set[w]), 95)));
    case "cap-course":
      // The cap for handicap purposes takes the full Course Handicap (Rules of Handicapping 3.1).
      return PLAYERS.map((w) => own(w, allowed(ch1130(w, set[w]), 100), playingHandicapFrom(exactOf(w, set[w]), 100)));
    case "singles-100": {
      // P v Q at 100%: the lower plays off nought, the other receives the difference (Appendix C).
      const e = { P: allowed(ch1130("P", set.P), 100), Q: allowed(ch1130("Q", set.Q), 100) };
      const c = { P: playingHandicapFrom(exactOf("P", set.P), 100), Q: playingHandicapFrom(exactOf("Q", set.Q), 100) };
      const low = { e: Math.min(e.P, e.Q), c: Math.min(c.P, c.Q) };
      return (["P", "Q"] as const).map((w) => own(w, e[w] - low.e, c[w] - low.c));
    }
    case "fourball-90": {
      // Four-ball match at 90%, the lowest of the four off nought (Appendix C).
      const e = Object.fromEntries(PLAYERS.map((w) => [w, allowed(ch1130(w, set[w]), 90)])) as Record<Who, number>;
      const c = Object.fromEntries(PLAYERS.map((w) => [w, playingHandicapFrom(exactOf(w, set[w]), 90)])) as Record<Who, number>;
      const low = { e: Math.min(...Object.values(e)), c: Math.min(...Object.values(c)) };
      return PLAYERS.map((w) => own(w, e[w] - low.e, c[w] - low.c));
    }
    case "foursomes-50": {
      // Q and P against R and S: 50% of the difference between the sides' combined exact handicaps (Appendix C).
      const sideE = { QP: ch1130("Q", set.Q) + ch1130("P", set.P), RS: ch1130("R", set.R) + ch1130("S", set.S) };
      const sideC = { QP: exactOf("Q", set.Q) + exactOf("P", set.P), RS: exactOf("R", set.R) + exactOf("S", set.S) };
      const receiverE = sideE.RS >= sideE.QP ? "RS" : "QP";
      const receiverC = sideC.RS >= sideC.QP ? "RS" : "QP";
      expect(receiverC, "the receiving side, two routes").toBe(receiverE);
      const strokesE = allowed(Math.abs(sideE.RS - sideE.QP), 50);
      const strokesC = playingHandicapFrom(Math.abs(sideC.RS - sideC.QP), 50);
      expect(strokesC, "the side's strokes, two routes").toBe(strokesE);
      // Ruling 2: one table for the match; every player in it compared on the table they would be dealt.
      const ruled = PLAYERS.map((w) => ruledTable(set[w], red));
      const expectedTable = ruled.every((t) => t === ruled[0]) ? ruled[0] : COURSE;
      const shared = oneBallIndex(COURSE, PLAYERS.map((w) => dealt(set[w], red)));
      return [
        { who: receiverE, strokes: strokesE, expectedTable, dealtTable: shared.strokeIndex },
        { who: receiverE === "RS" ? "QP" : "RS", strokes: 0, expectedTable, dealtTable: shared.strokeIndex },
      ];
    }
  }
}

const CELLS = FORMATS.flatMap((format) => FIELDS.flatMap((field) => RED_STATES.map((red) => ({ format, field, red }))));

describe("matrix: a tee set's own stroke index (row 9a, the Golf Pro's ruling of 9 Dec 2026)", () => {
  it("is 7 formats x 3 fields x 3 states of Red's table = 63 cells", () => {
    expect(CELLS).toHaveLength(63);
    expect(new Set(CELLS.map((c) => `${c.format}|${c.field}|${c.red}`)).size).toBe(63);
  });

  for (const { format, field, red } of CELLS) {
    it(`${format} · ${field} · Red's table ${red}`, () => {
      const balls = ballsOf(format, field, red);
      for (const b of balls) {
        const got = allocate(b.dealtTable, b.strokes);
        // (i) the Nth stroke on the Nth lowest rank of the RULED table, hole by hole.
        expect(got, `${b.who}: strokes per hole`).toEqual(byInversion(b.expectedTable, b.strokes));
        // (ii) every stroke dealt, whatever the table.
        expect(got.reduce((a, s) => a + s, 0), `${b.who}: strokes in all`).toBe(b.strokes);
        // (iv) with Red's table empty or refused, the cell is the all-course allocation.
        if (red !== "own") expect(got, `${b.who}: as on the course's`).toEqual(byInversion(COURSE, b.strokes));
      }
      // (iii) a one-ball side: one table for every ball in the match.
      if (format === "foursomes-50") expect(balls[0].dealtTable).toEqual(balls[1].dealtTable);
      // The cell that could only pass by accident on equal tables says which table it expected.
      const onRed = balls.some((b) => b.expectedTable === RED && b.strokes > 0);
      const redExpected = red === "own" && (format === "foursomes-50" ? field === "all-red" : field !== "all-course");
      expect(onRed, "some ball in this cell is dealt on Red's own table").toBe(redExpected);
    });
  }
});

// ---- The ruling's worked figures, typed from the ruling -------------------------------------------------------

/** Holes (1-based) where `strokes` holds at least `n`. */
function holesWith(strokes: readonly number[], n: number): number[] {
  return strokes.flatMap((s, i) => (s >= n ? [i + 1] : []));
}

describe("the ruling's worked cells", () => {
  const p = (red: RedState) => dealt("Red", red);
  const P95 = playingHandicapFrom(exactOf("P", "Red"), 95);

  it("ruling 1, Stableford 95%: P plays off 25 and her second stroke is on 1, 2, 5, 7, 10, 12, 17 (course's: 1, 4, 7, 9, 12, 14, 17)", () => {
    expect(P95).toBe(25);
    expect(holesWith(allocate(p("own").strokeIndex, 25), 2)).toEqual([1, 2, 5, 7, 10, 12, 17]);
    expect(holesWith(allocate(COURSE, 25), 2)).toEqual([1, 4, 7, 9, 12, 14, 17]);
  });

  it("ruling 1, the per-hole points: 0, 2, 1, 1, 2, 3 on her own table, and the course's 0, 3, 0, 2, 1, 4 refused", () => {
    const holes = [2, 4, 5, 9, 10, 14];
    const gross = [9, 5, 7, 6, 6, 4];
    const points = (table: readonly number[], g: readonly number[]) =>
      holes.map((h, i) => stablefordPointsForHole(g[i], PARS[h - 1], holeStrokesReceived(25, table[h - 1], HOLES)));
    const own = points(p("own").strokeIndex, gross);
    expect(own).toEqual([0, 2, 1, 1, 2, 3]);
    expect(own).not.toEqual([0, 3, 0, 2, 1, 4]);
    expect(points(COURSE, gross)).toEqual([0, 3, 0, 2, 1, 4]);
    expect(own.reduce((a, b) => a + b, 0)).toBe(9);
    // An 8 on hole 2: the totals tie at 10 and every one of the six holes still differs (hole 2 now 1 against 0;
    // the design's "five" counted the 9's row). A total cannot see it.
    const eight = [8, 5, 7, 6, 6, 4];
    const ownEight = points(p("own").strokeIndex, eight);
    const courseEight = points(COURSE, eight);
    expect(ownEight).toEqual([1, 2, 1, 1, 2, 3]);
    expect(courseEight).toEqual([0, 3, 0, 2, 1, 4]);
    expect(ownEight.reduce((a, b) => a + b, 0)).toBe(10);
    expect(courseEight.reduce((a, b) => a + b, 0)).toBe(10);
    expect(ownEight.filter((v, i) => v !== courseEight[i])).toHaveLength(6);
    // And with the 9 the total moves (9 against 10) while five of the six holes differ.
    expect(own.filter((v, i) => v !== points(COURSE, gross)[i])).toHaveLength(5);
  });

  it("ruling 2, singles 100%: P receives 16, none on 3 and 15; hole 6 (both 4) is hers, hole 3 (4 v 3) is Q's", () => {
    const given = playingHandicapFrom(exactOf("P", "Red"), 100) - playingHandicapFrom(exactOf("Q", "White"), 100);
    expect(given).toBe(16);
    const own = allocate(p("own").strokeIndex, given);
    expect(own.flatMap((s, i) => (s === 0 ? [i + 1] : []))).toEqual([3, 15]);
    const result = (pGross: number, qGross: number, s: number) => (pGross - s < qGross ? "P" : pGross - s > qGross ? "Q" : "halved");
    expect(result(4, 4, own[5])).toBe("P");
    expect(result(4, 3, own[2])).toBe("Q");
    // Refused: the course's table would halve both.
    const course = allocate(COURSE, given);
    expect(course.flatMap((s, i) => (s === 0 ? [i + 1] : []))).toEqual([6, 15]);
    expect([result(4, 4, course[5]), result(4, 3, course[2])]).toEqual(["halved", "halved"]);
  });

  it("ruling 2, four-ball 90%: 0, 5, 20, 29 off the low; each ball on its own table", () => {
    const ph = {
      R: playingHandicapFrom(exactOf("R", "White"), 90),
      Q: playingHandicapFrom(exactOf("Q", "White"), 90),
      P: playingHandicapFrom(exactOf("P", "Red"), 90),
      S: playingHandicapFrom(exactOf("S", "Red"), 90),
    };
    expect(ph).toEqual({ R: 4, Q: 9, P: 24, S: 33 });
    const q = allocate(dealt("White", "own").strokeIndex, 5);
    const pp = allocate(p("own").strokeIndex, 20);
    const s = allocate(p("own").strokeIndex, 29);
    expect(holesWith(q, 1)).toEqual([4, 7, 9, 12, 14]);
    expect(holesWith(pp, 1)).toHaveLength(18);
    expect(holesWith(pp, 2)).toEqual([2, 12]);
    expect(holesWith(s, 2)).toEqual([1, 2, 4, 5, 7, 8, 10, 12, 13, 17, 18]);
  });

  it("ruling 2, foursomes: R and S receive 2, on 4 and 14 in the mixed match (Red's 2 and 12 refused); all four on Red: 2 and 12", () => {
    const diff = exactOf("R", "White") + exactOf("S", "Red") - (exactOf("Q", "White") + exactOf("P", "Red"));
    expect(diff).toBeCloseTo(3.6239, 4);
    const given = playingHandicapFrom(diff, 50);
    expect(given).toBe(2);
    // In either order of the four: a one-ball table never depends on who is listed first.
    for (const order of [["White", "Red", "White", "Red"], ["Red", "White", "Red", "White"]] as const) {
      const mixed = oneBallIndex(COURSE, order.map((set) => dealt(set, "own")));
      expect(holesWith(allocate(mixed.strokeIndex, given), 1), order.join(" ")).toEqual([4, 14]);
      expect(mixed.used.source).toBe("course");
    }
    const allRed = oneBallIndex(COURSE, [p("own"), p("own"), p("own"), p("own")]);
    expect(holesWith(allocate(allRed.strokeIndex, 2), 1)).toEqual([2, 12]);
    expect(allRed.used.source).toBe("tee");
  });

  it("ruling 3, the cap: P's Course Handicap 26, hole 2 capped at 9 (the course's 8 refused)", () => {
    const ch = playingHandicapFrom(exactOf("P", "Red"), 100);
    expect(ch).toBe(26);
    const cap = (table: readonly number[]) => PARS[1] + 2 + holeStrokesReceived(ch, table[1], HOLES);
    expect(cap(p("own").strokeIndex)).toBe(9);
    expect(cap(COURSE)).toBe(8);
  });

  it("ruling 3, a maximum at net double bogey: playing 25, hole 18 is 7; the posting cap on the same hole is 8", () => {
    const t = p("own").strokeIndex;
    expect(PARS[17] + 2 + holeStrokesReceived(25, t[17], HOLES)).toBe(7);
    expect(PARS[17] + 2 + holeStrokesReceived(26, t[17], HOLES)).toBe(8);
  });

  it("ruling 3, a net skin on hole 5: P 6 net 4, Q 5 net 4, tied and it carries (course's: Q takes it)", () => {
    const qPh = playingHandicapFrom(exactOf("Q", "White"), 95);
    expect(qPh).toBe(10);
    const qNet = 5 - holeStrokesReceived(qPh, dealt("White", "own").strokeIndex[4], HOLES);
    const pNet = (table: readonly number[]) => 6 - holeStrokesReceived(25, table[4], HOLES);
    expect([pNet(p("own").strokeIndex), qNet]).toEqual([4, 4]);
    expect(pNet(COURSE)).toBe(5); // refused: Q's 4 would take the skin
  });

  it("ruling 4, the control: the field's handicaps (26, 10, 4, 36) are worked from no table at all; that no draw, flight or seed reads one is 9b's sweep", () => {
    for (const red of RED_STATES) {
      const field = PLAYERS.map((w) => playingHandicapFrom(exactOf(w, SETS.mixed[w]), 100));
      expect(field).toEqual([26, 10, 4, 36]);
      expect(dealt("Red", red).strokeIndex).toHaveLength(18); // the table is all that changes
    }
  });

  it("ruling 5, T on Yellow (no table, own pars): 12 strokes on 1, 2, 4, 5, 7, 9, 10, 12, 13, 14, 16, 17", () => {
    const yellowWithPars = { ...teeOf("Yellow", "own"), pars: JSON.stringify(PARS) };
    const d = dealtIndex(COURSE, yellowWithPars, undefined, HOLES, COURSE_ID);
    expect(d.used).toEqual({ source: "course", tee: { id: "zz-row9a-yellow", name: "Yellow" }, refused: null });
    const t = playingHandicapFrom(exactOf("T", "Yellow"), 95);
    expect(t).toBe(12);
    expect(holesWith(allocate(d.strokeIndex, t), 1)).toEqual([1, 2, 4, 5, 7, 9, 10, 12, 13, 14, 16, 17]);
  });

  it("ruling 6, the slip: P is dealt 25 on the course's seven and told why; dealt from, it would lose one (24)", () => {
    const d = p("slip");
    expect(d.used.refused).toBe("not-once-each");
    expect(d.used.tee).toEqual({ id: "zz-row9a-red", name: "Red" });
    const got = allocate(d.strokeIndex, 25);
    expect(got.reduce((a, b) => a + b, 0)).toBe(25);
    expect(holesWith(got, 2)).toEqual([1, 4, 7, 9, 12, 14, 17]);
    expect(allocate(SLIP, 25).reduce((a, b) => a + b, 0)).toBe(24); // the wrong answer, stated
    const s = playingHandicapFrom(exactOf("S", "Red"), 95);
    expect(s).toBe(34);
    expect(allocate(d.strokeIndex, s).reduce((a, b) => a + b, 0)).toBe(34);
  });

  it("the freeze: a round frozen before the record keeps the course's seven; one frozen on Red's keeps Red's when Red is edited", () => {
    const before = dealtIndex(COURSE, teeOf("Red", "own"), null, HOLES, COURSE_ID);
    expect(holesWith(allocate(before.strokeIndex, 25), 2)).toEqual([1, 4, 7, 9, 12, 14, 17]);
    const edited: PlayedTee = { ...teeOf("Red", "own"), strokeIndex: JSON.stringify([...RED].reverse()) };
    const after = dealtIndex(COURSE, edited, JSON.stringify(RED), HOLES, COURSE_ID);
    expect(after.used.source).toBe("frozen");
    expect(holesWith(allocate(after.strokeIndex, 25), 2)).toEqual([1, 2, 5, 7, 10, 12, 17]);
  });

  it("a medal: P's net is gross minus 25 on either table", () => {
    for (const table of [p("own").strokeIndex, COURSE]) expect(allocate(table, 25).reduce((a, b) => a + b, 0)).toBe(25);
  });

  it("design note 3: a woman moved to White is dealt White's (the course's); dealtIndex takes no gender (that nothing else reads one is 9b's)", () => {
    const d = dealtIndex(COURSE, { ...teeOf("White", "own"), gender: "F" } as PlayedTee, undefined, HOLES, COURSE_ID);
    expect(d.strokeIndex).toEqual(COURSE);
    expect(d.used.source).toBe("course");
  });

  it("a plus player: Index +3.5 on Red plays off -2 at 95% and gives back on Red's 17 and 18, holes 3 and 15 (the course's: 6 and 15)", () => {
    // Worked by hand, a route the code does not take: -3.5 x 131 / 113 + (73.6 - 72) = -4.0575 + 1.6 = -2.4575; at 95%
    // -2.3346, rounded once a half upwards (Rules of Handicapping 6.2a) -2. A plus handicap ADDS strokes back on the
    // EASIEST holes of the table the player is dealt on: Red reads 17 on hole 3 and 18 on hole 15; the course reads
    // 17 on hole 6 and 18 on hole 15. (Index +2.3 would play off -1: hole 15 on both, so it could not tell them apart.)
    const exact = courseHandicapExact(-3.5, { courseRating: 73.6, slopeRating: 131, par: 72 });
    expect(exact).toBeCloseTo(-2.4575, 4);
    const ph = playingHandicapFrom(exact, 95);
    expect(ph).toBe(-2);
    const givenBack = (strokes: readonly number[]) => strokes.flatMap((s, i) => (s === -1 ? [i + 1] : []));
    const own = allocate(p("own").strokeIndex, ph);
    expect(givenBack(own)).toEqual([3, 15]);
    expect(own.reduce((a, b) => a + b, 0)).toBe(-2);
    expect(own.every((s) => s === 0 || s === -1)).toBe(true);
    // Red's table refused (the slip) or none of its own: the course's easiest two.
    for (const red of ["slip", "none"] as const) expect(givenBack(allocate(p(red).strokeIndex, ph)), red).toEqual([6, 15]);
  });
});
