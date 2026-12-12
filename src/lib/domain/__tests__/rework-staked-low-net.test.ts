import { describe, it, expect } from "vitest";
import { countChangeAsk, countChangePlan } from "../best-ball-count-change";
import { reworkAsk, NO_STAKED_NET_POTS } from "../best-ball-side-rework";

const LOW = "The low net pot with a stake on this round may change.";

/** T5: a re-work's confirm names a staked net pot only when the round has one; plain words, one sentence. */

const countPlan = countChangePlan(
  { format: "Best Ball", type: "stroke", scoringBasis: "net", handicapAllowance: 0, pinned: false },
  [{ size: 4, from: 75 }],
  2,
);

describe("the count change's confirm", () => {
  it("is as it was when no low net pot is staked", () => {
    expect(countChangeAsk("Round 1", 2, 1, 2, countPlan, NO_STAKED_NET_POTS).says).not.toContain("with a stake");
  });
  it("names the pot, after the board line, when one is staked", () => {
    const says = countChangeAsk("Round 1", 2, 1, 2, countPlan, { lowNet: true, netSkins: false }).says;
    expect(says.endsWith(`The board will change. ${LOW}`)).toBe(true);
    expect(countChangeAsk("Round 1", 2, 1, 2, countPlan, { lowNet: false, netSkins: true }).says).toContain("The net skins pot with a stake on this round may change.");
  });
});

describe("the side re-work's confirm", () => {
  const round = { type: "stroke", format: "Best Ball", scoringBasis: "net", countBest: 1, handicapAllowance: 0 };
  const plan = { name: "Zz Side", size: 4, from: [75], to: 85, kept: "75%" };
  it("names the pot only when one is staked", () => {
    expect(reworkAsk(round, plan, 1, NO_STAKED_NET_POTS).says).not.toContain("low net");
    expect(reworkAsk(round, plan, 1, { lowNet: true, netSkins: false }).says).toContain(` The board will change. ${LOW}`);
  });
});
