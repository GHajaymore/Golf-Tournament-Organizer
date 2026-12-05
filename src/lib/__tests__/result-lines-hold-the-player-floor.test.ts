import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * The day's result on a player's Board is read in sentences, so it holds the
 * player's 14px floor (the console and the other player components hold 13px
 * for labels, console-type-floor.test.ts). Swept from the file, comments
 * stripped by readSource.
 */
const FLOOR = 14;
const sizes = (src: string) => [...src.matchAll(/fontSize:\s*(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));

describe("the result lines hold the player floor", () => {
  it("reads sizes, and tells 14 from 13 - the control", () => {
    expect(sizes("style={{ fontSize: 14 }}").filter((n) => n < FLOOR)).toEqual([]);
    expect(sizes("style={{ fontSize: 13 }}").filter((n) => n < FLOOR)).toEqual([13]);
    expect(sizes(readSource("src/components/ResultLines.tsx")).length).toBeGreaterThanOrEqual(4);
  });

  it("sets nothing under 14px in ResultLines", () => {
    const small = sizes(readSource("src/components/ResultLines.tsx")).filter((n) => n < FLOOR);
    expect(small, `ResultLines sets text at ${small.join(", ")}px`).toEqual([]);
  });
});
