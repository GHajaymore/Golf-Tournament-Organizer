import { describe, it, expect } from "vitest";
import { holdsPosition, placeText, positionLabel, sharedRanks, type PositionRow } from "@/lib/domain/shared-position";

/**
 * J49-b: who shares a place. Golf convention: players level on 2nd are all "T2"; a player who has not teed off,
 * or whose card holds no place (rank 0), is level with nobody.
 */
const row = (id: string, rank: number, started = true, ranked = true): PositionRow => ({ id, rank, started, ranked });

describe("holdsPosition needs BOTH a result and a place", () => {
  it("is true only when ranked and started", () => {
    expect(holdsPosition({ ranked: true, started: true })).toBe(true);
    expect(holdsPosition({ ranked: true, started: false })).toBe(false);
    expect(holdsPosition({ ranked: false, started: true })).toBe(false);
    expect(holdsPosition({ ranked: false, started: false })).toBe(false);
  });
});

describe("sharedRanks", () => {
  it("names a rank two rows sit on, and only that rank", () => {
    const s = sharedRanks([row("a", 1), row("b", 2), row("c", 2), row("d", 4)]);
    expect([...s]).toEqual([2]);
  });
  it("three level on 2 are one shared rank", () => {
    expect(sharedRanks([row("a", 2), row("b", 2), row("c", 2)]).size).toBe(1);
  });
  it("no ties, no shared ranks", () => {
    expect(sharedRanks([row("a", 1), row("b", 2)]).size).toBe(0);
  });
  it("rank 0 (a card that holds no place) is never shared, even when both rows are started and ranked", () => {
    expect(sharedRanks([row("a", 0), row("b", 0)]).size).toBe(0);
  });
  it("a negative rank is not a place either", () => {
    expect(sharedRanks([row("a", -1), row("b", -1)]).size).toBe(0);
  });
  it("a player who has not started is not level with the one who has", () => {
    expect(sharedRanks([row("a", 2), row("b", 2, false)]).size).toBe(0);
  });
  it("an unranked row is not level with a ranked one", () => {
    expect(sharedRanks([row("a", 2), row("b", 2, true, false)]).size).toBe(0);
  });
});

describe("placeText and positionLabel", () => {
  it("prints T2 for a shared rank and 2 for a solo one", () => {
    expect(placeText(row("a", 2), new Set([2]))).toBe("T2");
    expect(placeText(row("a", 3), new Set([2]))).toBe("3");
    expect(placeText(row("a", 2), new Set())).toBe("2");
  });
  it("labels each player from the whole field", () => {
    const rows = [row("a", 1), row("b", 2), row("c", 2), row("d", 4)];
    expect(positionLabel(rows, "a")).toBe("1");
    expect(positionLabel(rows, "b")).toBe("T2");
    expect(positionLabel(rows, "c")).toBe("T2");
    expect(positionLabel(rows, "d")).toBe("4");
  });
  it("is empty for an unknown player, one not started, one unranked", () => {
    const rows = [row("a", 2), row("b", 2, false), row("c", 2, true, false)];
    expect(positionLabel(rows, "zz-nobody")).toBe("");
    expect(positionLabel(rows, "b")).toBe("");
    expect(positionLabel(rows, "c")).toBe("");
  });
  it("does not call a player tied with one who has not teed off", () => {
    expect(positionLabel([row("a", 2), row("b", 2, false)], "a")).toBe("2");
  });
});
