import { describe, expect, it } from "vitest";
import { weekDrawnNote } from "../league-draw";
import { pairMatchWord } from "@/lib/formats";
import { readSource } from "@/lib/__tests__/source";

const note = (format: string, matches: number, extra: { byeClub?: string | null; unmatched?: number } = {}) =>
  weekDrawnNote({ matches, matchWord: pairMatchWord(format), byeClub: extra.byeClub ?? null, unmatched: extra.unmatched ?? 0 });

describe("a league week says what was drawn in the round's own word", () => {
  it("a foursomes week is not called a four-ball", () => {
    expect(note("Foursomes", 1)).toBe("1 foursomes match drawn.");
    expect(note("Foursomes", 6)).toBe("6 foursomes matches drawn.");
    expect(note("Alternate Shot", 2)).toBe("2 foursomes matches drawn.");
  });

  it("control: a four-ball week keeps the present words", () => {
    expect(note("Four-Ball", 1)).toBe("1 four-ball drawn.");
    expect(note("Four-Ball", 6)).toBe("6 four-balls drawn.");
  });

  it("any other pairs format is just a match, and the bye and the short club are still said", () => {
    expect(note("Greensomes", 2)).toBe("2 matches drawn.");
    expect(note("Four-Ball", 3, { byeClub: "zz Club", unmatched: 1 })).toBe(
      "3 four-balls drawn. zz Club sits out this week. 1 pair has no opponent — the other club put up fewer.",
    );
  });

  it("the screen takes the word from the action and keeps no literal of its own", () => {
    const src = readSource("src/components/LeagueDraw.tsx");
    expect(src).not.toContain("four-ball");
    expect(src).toContain("weekDrawnNote(res)");
  });
});
