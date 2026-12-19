import { describe, expect, it } from "vitest";
import { firstToScore, holeComplete, nextPlace, type CardCursor } from "../card-cursor";

/**
 * WHOSE SCORE IS NEXT, worked by hand on a card drawn as text: a row a player, a column a hole, `.` for nothing,
 * `x` for a pick-up, `*` after a name for a signed card.
 */
function card(rows: Record<string, string>): CardCursor {
  const names = Object.keys(rows);
  const id = (n: string) => n.replace("*", "");
  return {
    players: names.map(id),
    signed: (p) => names.includes(`${p}*`),
    done: (p, h) => (rows[p] ?? rows[`${p}*`])[h] !== ".",
    holes: rows[names[0]].length,
  };
}
const after = (c: CardCursor, player: string, hole: number, wasComplete = false) => nextPlace({ ...c, player, hole, wasComplete });

describe("who a hole opens on", () => {
  it("the first with nothing on it; the first when all are in; never a signed card; nobody when all are signed", () => {
    expect(firstToScore(card({ Ann: "5", Ben: ".", Cy: "." }), 0)).toBe("Ben");
    expect(firstToScore(card({ Ann: "5", Ben: "4" }), 0)).toBe("Ann");
    expect(firstToScore(card({ "Ann*": ".", Ben: "4", Cy: "." }), 0)).toBe("Cy");
    expect(firstToScore(card({ "Ann*": "5", Ben: "4" }), 0)).toBe("Ben");
    expect(firstToScore(card({ "Ann*": "5", "Ben*": "." }), 0)).toBeNull();
  });
});

describe("a finished hole", () => {
  it("a pick-up finishes it, and a signed card with a hole missing does not hold it up", () => {
    expect(holeComplete(card({ Ann: "5", Ben: "x" }), 0)).toBe(true);
    expect(holeComplete(card({ Ann: "5", "Ben*": "." }), 0)).toBe(true);
    expect(holeComplete(card({ Ann: "5", Ben: "." }), 0)).toBe(false);
    expect(holeComplete(card({ "Ann*": "5", "Ben*": "." }), 0), "all signed: a hole with nothing on it is not complete").toBe(false);
  });
});

describe("where a press takes the card", () => {
  it("down the card, then everybody to the next hole", () => {
    expect(after(card({ Ann: "5.", Ben: "..", Cy: "..", Dee: ".." }), "Ann", 0)).toEqual({ hole: 0, player: "Ben" });
    expect(after(card({ Ann: "5.", Ben: "4.", Cy: "x.", Dee: "6." }), "Dee", 0)).toEqual({ hole: 1, player: "Ann" });
  });

  it("past a score that is in, a pick-up and a signed card", () => {
    expect(after(card({ Ann: "5.", Ben: "4.", Cy: "x.", "Dee*": "..", Eve: ".." }), "Ann", 0)).toEqual({ hole: 0, player: "Eve" });
  });

  it("round once to a player missed above, and back to one left out on purpose", () => {
    expect(after(card({ Ann: "..", Ben: "4.", Cy: "5." }), "Cy", 0)).toEqual({ hole: 0, player: "Ann" });
    expect(after(card({ Ann: "5.", Ben: "..", Cy: "5." }), "Ann", 0)).toEqual({ hole: 0, player: "Ben" });
  });

  it("nowhere, on a hole that was already finished when it was opened", () => {
    expect(after(card({ Ann: "5.", Ben: "4." }), "Ann", 0, true)).toEqual({ hole: 0, player: "Ann" });
  });

  it("the next hole opens on whoever it wants: a signed first player, a score already there", () => {
    expect(after(card({ "Ann*": "44", Ben: "4.", Cy: "5." }), "Cy", 0)).toEqual({ hole: 1, player: "Ben" });
    expect(after(card({ Ann: "44", Ben: "4." }), "Ben", 0)).toEqual({ hole: 1, player: "Ben" });
  });

  it("stays on the last hole, on the player just scored: eighteen, or nine off the 10th", () => {
    expect(after(card({ Ann: "444444444", Ben: "444444444" }), "Ben", 8)).toEqual({ hole: 8, player: "Ben" });
  });

  it("two players", () => {
    const two = card({ A: "4.", B: ".." });
    expect(after(two, "A", 0)).toEqual({ hole: 0, player: "B" });
    expect(after(card({ A: "4.", B: "5." }), "B", 0)).toEqual({ hole: 1, player: "A" });
  });

  it("one player: always the next hole, so a score put right returns by itself", () => {
    expect(after(card({ Ann: "5." }), "Ann", 0)).toEqual({ hole: 1, player: "Ann" });
    expect(after(card({ Ann: "55" }), "Ann", 0, true)).toEqual({ hole: 1, player: "Ann" });
    expect(after(card({ Ann: "55" }), "Ann", 1)).toEqual({ hole: 1, player: "Ann" });
  });
});
