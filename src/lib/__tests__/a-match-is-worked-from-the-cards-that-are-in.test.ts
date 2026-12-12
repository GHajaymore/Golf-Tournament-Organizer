import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { untilTheCardsStandStill } from "@/lib/services/match-from-cards";

/**
 * A card that lands while a match is being worked is in the result (12 Dec 2026). By hand: A's 4 is in, B's 5 lands after
 * the cards were read and before the result is stored. 4 beats 5 (Rule 3.2c(1)), so the 18th is A's, not "not played".
 */
describe("untilTheCardsStandStill", () => {
  const result = (a: number | null, b: number | null) => (a === null || b === null ? null : a < b ? "A" : a > b ? "B" : "H");

  it("works the match again when a card moved while it was worked, and only then", async () => {
    let b: number | null = null;
    let stored: string | null = "unset";
    let worked = 0;
    const derive = async () => {
      worked += 1;
      const read = b;
      if (worked === 1) b = 5; // the other side's save
      stored = result(4, read);
    };
    await untilTheCardsStandStill(async () => JSON.stringify([4, b]), derive);
    expect(stored).toBe("A");
    expect(worked).toBe(2);
    await untilTheCardsStandStill(async () => JSON.stringify([4, b]), derive);
    expect(worked).toBe(3);
  });

  it("a card that never stands still does not hold the save for ever", async () => {
    let n = 0;
    let worked = 0;
    await untilTheCardsStandStill(async () => String((n += 1)), async () => void (worked += 1));
    expect(worked).toBe(5);
  });
});
