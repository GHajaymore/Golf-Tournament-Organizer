import { describe, expect, it } from "vitest";
import { qualifiedByHand } from "@/lib/domain/draw-seeding";

/**
 * WHICH TOURNAMENTS HAVE A ROUND SCORED BY HAND BEFORE THEIR KNOCKOUT (Golf Product Lead, 20 Dec 2026). The app has no score
 * for such a round and never will, so a published draw must not wait for one. What follows from the answer is on real rows
 * in `the-knockout-draw-and-the-rounds-around-it.audit.test.ts` (d and h); this is who it is asked of.
 */
const HAND = { type: "Stroke Play Round", format: "Other (scored by hand)" };
const MEDAL = { type: "Stroke Play Round", format: "Stroke Play" };
const KNOCKOUT = { type: "Bracket Stage", format: "Match Play" };

describe("a round scored by hand before the knockout", () => {
  it.each([
    { rounds: [HAND, KNOCKOUT], want: true, why: "the one round before it" },
    { rounds: [HAND, MEDAL, KNOCKOUT], want: true, why: "one of two" },
    { rounds: [MEDAL, KNOCKOUT], want: false, why: "a round the app scores: with its cards cleared nobody holds a place" },
    { rounds: [MEDAL, KNOCKOUT, HAND], want: false, why: "played after the knockout, so it sent nobody into it" },
    { rounds: [{ type: "Single Match Stage", format: HAND.format }, KNOCKOUT], want: false, why: "a single match is two players and qualifies nobody" },
    { rounds: [KNOCKOUT], want: false, why: "nothing before it" },
    { rounds: [HAND], want: false, why: "no knockout" },
  ])("$why: $want", ({ rounds, want }) => {
    expect(qualifiedByHand(rounds)).toBe(want);
  });
});
