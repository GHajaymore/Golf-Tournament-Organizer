import { describe, it, expect } from "vitest";
import { placesByValue, placeTexts } from "../flight-places";

/**
 * FD5: A PLACE NEVER RESTARTS ACROSS AN UNPLACED ROW.
 *
 * The Golf Pro's ruling (agent report "golf-pro-fd5-places-8dec", 8 Dec 2026, decision (b)): a place is
 * one more than the number of placed competitors who did better. Nothing else goes into it. A row with
 * no card is not a competitor for a place, so where it is printed cannot change anybody's place, and it
 * cannot split two level rows into 1st and 2nd.
 *
 * `placesByValue` used to end the run at an unplaced row, so 68, (no card), 68 read 1, none, 2 — a
 * results sheet telling the committee there is no tie when there is (QA sweep 2, probe P4). No caller
 * interleaves today (they sort unplaced rows last), so nothing on screen moved; the next caller that did
 * would have printed a wrong place.
 *
 * Every case below is worked by hand from that rule. The sweep at the bottom checks the code against the
 * rule by a route the code does not take: it counts the placed rows strictly better, rather than walking
 * the list.
 */

/** A row on a lower-is-better board (net strokes). `null` is a row with no card: it holds no place. */
type Row = { net: number; carded: boolean };
const r = (net: number): Row => ({ net, carded: true });
/** No card. Its figure is set level with its neighbours on purpose, so it would join a run if it could. */
const none = (net = 68): Row => ({ net, carded: false });
const places = (rows: Row[]) => placesByValue(rows, (x) => x.net, (x) => x.carded);

describe("level rows share a place wherever unplaced rows fall between them", () => {
  it("probe P4: 68, none, 68 reads T1, none, T1", () => {
    const p = places([r(68), none(), r(68)]);
    expect(p).toEqual([1, null, 1]);
    expect(placeTexts(p)).toEqual(["T1", null, "T1"]);
  });

  it("the place after a shared one skips: 66, 68, none, 68, 70 reads 1, T2, none, T2, 4", () => {
    const p = places([r(66), r(68), none(), r(68), r(70)]);
    expect(p).toEqual([1, 2, null, 2, 4]);
    expect(placeTexts(p)).toEqual(["1", "T2", null, "T2", "4"]);
  });

  it("a pair split by two unplaced rows: 68, none, none, 68 reads T1, none, none, T1", () => {
    expect(places([r(68), none(), none(), r(68)])).toEqual([1, null, null, 1]);
  });

  it("a three split by one unplaced row, either side of the middle", () => {
    expect(places([r(68), none(), r(68), r(68)])).toEqual([1, null, 1, 1]);
    expect(places([r(68), r(68), none(), r(68)])).toEqual([1, 1, null, 1]);
  });

  it("a three split twice, the second gap two rows wide, below a leader and above a fifth", () => {
    // 66 is 1st. Three 68s have one better: all 2nd. 70 has four better: 5th.
    const p = places([r(66), r(68), none(), none(), r(68), none(), r(68), r(70)]);
    expect(p).toEqual([1, 2, null, null, 2, null, 2, 5]);
    expect(placeTexts(p)).toEqual(["1", "T2", null, null, "T2", null, "T2", "5"]);
  });

  it("two separate ties, each split, keep their own places", () => {
    // 68 68 share 1st; 70 70 have two better: share 3rd.
    expect(places([r(68), none(), r(68), r(70), none(70), none(), r(70)])).toEqual([1, null, 1, 3, null, null, 3]);
  });

  it("a higher-is-better board (skins) works the same way: 3, (no skins), 3, 1 reads T1, none, T1, 3", () => {
    const rows = [3, 0, 3, 1];
    expect(placesByValue(rows, (s) => s, (s) => s > 0)).toEqual([1, null, 1, 3]);
  });
});

describe("an unplaced row first, last, or everywhere", () => {
  it("first: none, 68, 68 reads none, T1, T1", () => {
    expect(places([none(), r(68), r(68)])).toEqual([null, 1, 1]);
  });

  it("first and between: none, 66, none, 66 reads none, T1, none, T1", () => {
    expect(places([none(66), r(66), none(66), r(66)])).toEqual([null, 1, null, 1]);
  });

  it("last: 68, 68, none reads T1, T1, none; 66, 68, none reads 1, 2, none", () => {
    expect(places([r(68), r(68), none()])).toEqual([1, 1, null]);
    expect(places([r(66), r(68), none()])).toEqual([1, 2, null]);
  });

  it("all unplaced: nobody holds a place, and none of them share one", () => {
    const p = places([none(), none(), none()]);
    expect(p).toEqual([null, null, null]);
    expect(placeTexts(p)).toEqual([null, null, null]);
  });
});

describe("controls: nothing interleaves, so nothing changes", () => {
  it("66, 68, 68, 70 reads 1, T2, T2, 4", () => {
    const p = places([r(66), r(68), r(68), r(70)]);
    expect(p).toEqual([1, 2, 2, 4]);
    expect(placeTexts(p)).toEqual(["1", "T2", "T2", "4"]);
  });

  it("68, none, 70 reads 1, none, 2: a gap between rows that are NOT level separates nothing new", () => {
    expect(places([r(68), none(), r(70)])).toEqual([1, null, 2]);
  });

  it("unplaced rows at the foot, as every caller sorts them, read as they always did", () => {
    expect(places([r(66), r(68), r(68), none(), none()])).toEqual([1, 2, 2, null, null]);
  });

  it("rows out of ranking order are outside the contract: the list is numbered as given, never sorted", () => {
    // The function takes a list already in ranking order (Golf Pro's ruling). Given 70 above 68 it does
    // not re-sort them; the caller's sort decides. Pinned so nobody "fixes" this by sorting inside.
    expect(places([r(70), r(68)])).toEqual([1, 2]);
  });
});

describe("every interleaving of four rows with 0, 1 or 2 unplaced, against the rule on paper", () => {
  /** Place = 1 + placed rows strictly better. Counted, not walked: the route the code does not take. */
  const oracle = (rows: Row[]): (number | null)[] =>
    rows.map((row) => (row.carded ? 1 + rows.filter((o) => o.carded && o.net < row.net).length : null));

  /** Non-decreasing sequences of length k from {68, 69, 70}: placed rows in ranking order. */
  const ranked = (k: number): number[][] => {
    if (k === 0) return [[]];
    const out: number[][] = [];
    for (const rest of ranked(k - 1)) for (const v of [68, 69, 70]) if (rest.length === 0 || v >= rest[rest.length - 1]) out.push([...rest, v]);
    return out;
  };

  const masks: boolean[][] = [];
  for (let m = 0; m < 16; m += 1) {
    const carded = [0, 1, 2, 3].map((b) => ((m >> b) & 1) === 1);
    if (carded.filter((c) => !c).length <= 2) masks.push(carded);
  }

  it("11 interleavings, every ranked set of figures, every figure on the unplaced rows", () => {
    expect(masks).toHaveLength(11); // 1 with none unplaced, 4 with one, 6 with two
    let cases = 0;
    for (const carded of masks) {
      const k = carded.filter(Boolean).length;
      const gaps = 4 - k;
      // Every figure the unplaced rows could carry, including one level with a neighbour.
      const gapFigures = gaps === 0 ? [[]] : gaps === 1 ? [[68], [69], [70]] : [68, 69, 70].flatMap((a) => [68, 69, 70].map((b) => [a, b]));
      for (const figures of ranked(k)) {
        for (const g of gapFigures) {
          let fi = 0;
          let gi = 0;
          const rows = carded.map((c) => (c ? r(figures[fi++]) : none(g[gi++])));
          expect(places(rows), JSON.stringify(rows)).toEqual(oracle(rows));
          cases += 1;
        }
      }
    }
    expect(cases).toBeGreaterThan(100);
  });
});
