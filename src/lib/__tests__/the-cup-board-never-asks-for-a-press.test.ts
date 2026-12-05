import { describe, it, expect } from "vitest";
import { cupVerdictLine } from "@/components/CupScoreboard";
import type { CupBoard } from "@/lib/services/cup";
import { cupTally, cupVerdict } from "@/lib/domain/cup";

/**
 * THE CUP BOARD NEVER ASKS FOR A PRESS THE LOCK HAS SHUT (B94 remainder; TD ruling A on PR L #1190, 21 Nov 2026).
 *
 * `setCupSettings` asks the `rounds` lock, so Points to win is shut at launch: a cup that wants a fixed target sets it
 * before play. With the target left at 0 ("more than half the points on offer") the figure is DERIVED when the last
 * lineup is published, and nobody presses anything. The board used to say "Points to win: set once every lineup is
 * out.", which a secretary can read as "go and set it then" — a press the live cup refuses. The TD's words: "known".
 */

const teams: CupBoard["teams"] = [
  { id: "zz-a", name: "zz-Blues", captain: "Ana Blue" },
  { id: "zz-b", name: "zz-Whites", captain: "Ben White" },
];

/** Four matches out, two decided (one each), while a later session's lineup is still to come: no target yet. */
function openBoard(): CupBoard {
  const tally = { ...cupTally([]), a: 1, b: 1, total: 4, decided: 2, notStarted: 2 };
  return { teams, sessions: [], tally, outside: [], target: 0, verdict: cupVerdict(tally, 0, null, false) };
}

describe("the cup board's line while the target is still to be worked out", () => {
  it("CONTROL: the fixture is the case the line is for (target 0, not every lineup out, so nothing to need yet)", () => {
    expect(openBoard().verdict).toEqual({ kind: "open", needA: null, needB: null });
  });

  it("says the figure will be KNOWN once every lineup is out, never that somebody sets it", () => {
    const line = cupVerdictLine(openBoard());
    expect(line).toBe("Points to win: known once every lineup is out.");
    expect(line).not.toMatch(/\bset\b/i);
  });

  it("CONTROL: once the target is known, the line says what each team needs", () => {
    const tally = { ...cupTally([]), a: 1, b: 1, total: 4, decided: 2, notStarted: 2 };
    const board: CupBoard = { teams, sessions: [], tally, outside: [], target: 0, verdict: cupVerdict(tally, 0, null) };
    expect(cupVerdictLine(board)).toMatch(/to win · zz-Blues need .+, zz-Whites need .+\.$/);
  });
});
