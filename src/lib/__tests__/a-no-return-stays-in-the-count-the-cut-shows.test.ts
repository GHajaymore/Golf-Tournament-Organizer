import { describe, it, expect } from "vitest";
import { cutIfTheyStarted } from "@/lib/services/stroke-cut";

/**
 * THE TWO FIGURES THE CUT CARD SHOWS KEEP THE NO-RETURNS IN THEM (N-NRMARK, the Golf Pro's ruling of 8 Dec 2026: a player
 * who teed off started the round). By hand, top 55%: seven cards returned, one player withdrew after a hole, two have no
 * card. Eight started. Had the two teed off it is ten, and 5.5 rounds up to six. Without the withdrawn player it would be
 * nine, 4.95, and five: the wrong figure.
 */
const standing = (n: number) => ({ player: { id: `p${n}`, groupId: null }, rank: n, ranked: true, gross: 69 + n, net: 69 + n, toPar: n - 3, parKnown: true, points: 0, thru: 18, parThru: 72 });
const starter = (n: number) => ({ id: `p${n}`, groupId: null });
const made = (cutMode: string) =>
  ({
    next: { cutScope: "overall", cutMode, cutCount: 4, cutPercent: 55, cutTies: "ties", cutTieDecisions: "[]" },
    state: {
      strokeStandings: [1, 2, 3, 4, 5, 6, 7].map(standing),
      strokeRankingBasis: "gross",
      cutStarters: [1, 2, 3, 4, 5, 6, 7, 8].map(starter),
      players: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ id: `p${n}`, name: `zz p${n}`, groupId: null })),
    },
  }) as unknown as Parameters<typeof cutIfTheyStarted>[0];

describe("a percentage cut, had the players with no card started", () => {
  it("adds them to everybody who did start, the withdrawn player included", () => {
    expect(cutIfTheyStarted(made("percent"), ["p9", "p10"])).toEqual({ names: ["zz p9", "zz p10"], starters: 8, ifStarted: { starters: 10, through: 6 } });
  });

  it("CONTROL: nothing to say of a cut to a number, nor of a player already counted", () => {
    expect(cutIfTheyStarted(made("count"), ["p9", "p10"])).toBeNull();
    expect(cutIfTheyStarted(made("percent"), ["p8"])).toBeNull();
  });
});
