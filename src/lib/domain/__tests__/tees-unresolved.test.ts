import { describe, it, expect } from "vitest";
import { teesUnresolvedRefusal } from "../phase-gate";
import { setupFlow } from "../setup-flow";
import { tournamentStatus } from "../tournament-status";
import { FAMILIES, FAMILY_FIXTURES } from "./tournament-facts-fixtures";

/**
 * GP-2 INTERIM: LAUNCH REFUSES A PLAYER NO CHOSEN TEES RESOLVE FOR (8 Dec 2026). The rule itself
 * (`teesUnresolvedFact`) is worked from Rule 6.1 in `matrix.test.ts`; this holds the words, their place
 * in the gate's order, the Details step and the press's way out, in every family.
 */
const TWO = { players: 2, rounds: ["Round 1", "Round 2"] };

describe("the tees refusal", () => {
  it("says who, where, why, and what to do, in the gate's shape", () => {
    expect(teesUnresolvedRefusal(null)).toBeNull();
    expect(teesUnresolvedRefusal({ players: 0, rounds: [] })).toBeNull();
    expect(teesUnresolvedRefusal({ players: 1, rounds: ["Round 1"] })).toBe(
      "1 player has no tees chosen for Round 1, so there is no Course Handicap to give them: handicaps are worked from the tees played. Choose the tees on Tournament details, then launch.",
    );
    expect(teesUnresolvedRefusal(TWO)).toBe(
      "2 players have no tees chosen for Round 1 and Round 2, so there is no Course Handicap to give them: handicaps are worked from the tees played. Choose the tees on Tournament details, then launch.",
    );
    // A single-round event whose round has no label of its own still says the rest.
    expect(teesUnresolvedRefusal({ players: 3, rounds: [] })).toMatch(/^3 players have no tees chosen, so /);
  });

  it("holds the Details step open with the tees words, and comes after the gate's earlier refusals", () => {
    const base = { named: true, dated: true, confirmed: 4, rounds: [{ label: "Round 1", scheduled: true, scorable: true, drawsPairings: false, cutFed: false, matches: 0 }], groups: 1, moneyAnswered: true, venued: true, launched: false };
    const flow = setupFlow({ ...base, teesUnresolved: TWO }, (h) => h);
    expect(flow.steps[0].done).toBe(false);
    expect(flow.steps[0].missing).toBe("Choose the tees it is played from.");
    expect(flow.launch.refusal).toBe(teesUnresolvedRefusal(TWO));
    // Nobody entered is refused first, in its own words.
    expect(setupFlow({ ...base, confirmed: 0, teesUnresolved: TWO }, (h) => h).launch.refusal).toMatch(/^Nobody is entered yet/);
    // CONTROL: no fact, no refusal.
    expect(setupFlow({ ...base, teesUnresolved: null }, (h) => h).launch.refusal).toBeNull();
  });

  it.each(FAMILIES.filter((f) => f !== "casual"))("%s: a ready tournament is refused, and the press's way out is Tournament details", (family) => {
    const ready = FAMILY_FIXTURES[family]();
    const st = tournamentStatus({ ...ready, teesUnresolved: TWO });
    expect(st.refusals.launch).toBe(teesUnresolvedRefusal(TWO));
    expect(st.nextAction?.enabled).toBe(false);
    expect(st.nextAction?.wayOut).toEqual({ says: "Choose the tees on Tournament details", href: "/event" });
    // CONTROL: the same tournament without the fact is not refused for it.
    expect(tournamentStatus(ready).refusals.launch).not.toBe(teesUnresolvedRefusal(TWO));
  });
});
