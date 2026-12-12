import { describe, it, expect } from "vitest";
import { pointsGraphic, ladderGraphic, ladderLeaders } from "@/lib/domain/report-graphics";

/**
 * The final report's hero graphic never names part of a tie, and never
 * settles one by name or list order. A caption counts the whole board; a drawn
 * list ends on a whole place.
 */

const bars = (spec: Array<[string, number]>) =>
  spec.map(([place, points], i) => ({ place, name: `zz P${String(i + 1).padStart(2, "0")}`, points }));

describe("the points graphic: captions count the whole board", () => {
  it("(a) twelve level on top: the caption counts twelve, names none of them", () => {
    const g = pointsGraphic(bars(Array.from({ length: 12 }, () => ["T1", 30] as [string, number])), true)!;
    expect(g.caption).toBe("12 players finished level on 30 points.");
    const live = pointsGraphic(bars(Array.from({ length: 12 }, () => ["T1", 30] as [string, number])), false)!;
    expect(live.caption).toBe("12 players are level on 30 points.");
  });

  it("(a) up to four level leaders are named, even when the fourth is past the tenth bar", () => {
    const rows = bars([["T1", 30], ["T1", 30], ["T1", 30], ["T1", 30], ["5", 20]]);
    expect(pointsGraphic(rows, true)!.caption).toBe("zz P01, zz P02, zz P03 and zz P04 finished level on 30 points.");
  });

  it("(a) leaders past the tenth row are still counted", () => {
    // 3 leaders listed AFTER ten other placed rows can't happen; a board is in order. Eleven level is five-or-more.
    const g = pointsGraphic(bars(Array.from({ length: 11 }, () => ["T1", 30] as [string, number])), true)!;
    expect(g.caption).toBe("11 players finished level on 30 points.");
  });

  it("(b) 'N clear' is measured to the next place on the whole board", () => {
    const rows = bars([["1", 40], ["2", 36], ["3", 30]]);
    expect(pointsGraphic(rows, true)!.caption).toBe("zz P01 won on 40 points, 4 clear.");
  });
});

describe("the points graphic: bars end on a whole place", () => {
  it("(c) ten bars cut back when the tenth is level with an eleventh", () => {
    const spec: Array<[string, number]> = [["1", 50], ["2", 48], ["3", 46], ["4", 44], ["5", 42], ["6", 40], ["7", 38], ["8", 36], ["T9", 34], ["T9", 34], ["T9", 34]];
    const g = pointsGraphic(bars(spec), true)!;
    expect(g.rows.map((r) => r.place)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
  });

  it("(c) ten stay when the tie fits whole", () => {
    const spec: Array<[string, number]> = [["1", 50], ["2", 48], ["3", 46], ["4", 44], ["5", 42], ["6", 40], ["7", 38], ["8", 36], ["T9", 34], ["T9", 34], ["11", 30]];
    expect(pointsGraphic(bars(spec), true)!.rows).toHaveLength(10);
  });

  it("(c) the floor wins where the rule would leave fewer than two rows", () => {
    const spec: Array<[string, number]> = [["1", 50], ...Array.from({ length: 10 }, () => ["T2", 40] as [string, number])];
    expect(pointsGraphic(bars(spec), true)!.rows).toHaveLength(10);
  });

  it("(e) no tie at the cut: today's graphic", () => {
    const spec: Array<[string, number]> = Array.from({ length: 12 }, (_, i) => [String(i + 1), 50 - i] as [string, number]);
    const g = pointsGraphic(bars(spec), true)!;
    expect(g.rows).toHaveLength(10);
    expect(g.caption).toBe("zz P01 won on 50 points, 1 clear.");
  });

  it("(f) the level rows' names never change the picture", () => {
    const spec: Array<[string, number]> = [["1", 50], ["2", 48], ["3", 46], ["4", 44], ["5", 42], ["6", 40], ["7", 38], ["8", 36], ["T9", 34], ["T9", 34], ["T9", 34]];
    const a = pointsGraphic(bars(spec), true)!;
    const reversed = bars(spec).map((r, i) => (r.place === "T9" ? { ...r, name: `zz Z${i}` } : r));
    const b = pointsGraphic(reversed, true)!;
    expect(b.rows.map((r) => r.place)).toEqual(a.rows.map((r) => r.place));
    expect(b.caption).toBe(a.caption);
  });
});

describe("the ladder ends on a whole place", () => {
  const rounds = [
    { label: "Round 1", rows: [] },
  ] as never;
  const run = (places: string[]) =>
    ladderGraphic({
      rounds: [...(rounds as never[]), { label: "Round 2", rows: [] }] as never,
      final: places.map((place, i) => ({ id: `p${i}`, name: `zz P${i + 1}`, place })),
      shortLabel: (l) => l,
      completed: true,
      cutAfterRound: "",
    });

  it("(d) eight lines cut back when the eighth is level with a ninth", () => {
    const g = run(["1", "2", "3", "4", "5", "6", "T7", "T7", "T7"])!;
    expect(g.rows.map((r) => r.name)).toEqual(["zz P1", "zz P2", "zz P3", "zz P4", "zz P5", "zz P6"]);
  });

  it("(d) a tie that fits whole stays", () => {
    const g = run(["1", "2", "3", "4", "5", "6", "T7", "T7", "9"])!;
    expect(g.rows).toHaveLength(8);
  });

  it("(e) no tie at the cut: eight lines", () => {
    expect(run(["1", "2", "3", "4", "5", "6", "7", "8", "9"])!.rows).toHaveLength(8);
  });

  it("(g) one thick line per tied leader, never one by list order", () => {
    expect(ladderLeaders(run(["T1", "T1", "3", "4"])!.rows)).toEqual([true, true, false, false]);
    expect(ladderLeaders(run(["T1", "T1", "T1", "4"])!.rows)).toEqual([true, true, true, false]);
  });

  it("(g) the caption names every tied leader, never the first by list order", () => {
    expect(run(["T1", "T1", "3"])!.caption).toBe("zz P1 and zz P2 finished level on top.");
    expect(run(["T1", "T1", "T1", "T1", "T1", "6"])!.caption).toBe("5 players finished level on top.");
    expect(run(["1", "2", "3"])!.caption).not.toMatch(/level/);
  });

  it("(h) nine level on top: eight lines drawn, the caption counts nine", () => {
    const g = run(["T1", "T1", "T1", "T1", "T1", "T1", "T1", "T1", "T1", "10"])!;
    expect(g.rows).toHaveLength(8);
    expect(g.caption).toBe("9 players finished level on top.");
  });

  it("(g) a clear leader holds the only thick line", () => {
    expect(ladderLeaders(run(["1", "2", "T3", "T3"])!.rows)).toEqual([true, false, false, false]);
  });
});
