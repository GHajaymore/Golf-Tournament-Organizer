import { describe, it, expect } from "vitest";
import { countChangeAsk, countChangePlan } from "../best-ball-count-change";
import { reworkAsk, STAKED_LOW_NET_MAY_CHANGE } from "../best-ball-side-rework";

/** T5: a re-work's confirm names a staked low net pot only when the round has one; plain words, one sentence. */

const countPlan = countChangePlan(
  { format: "Best Ball", type: "stroke", scoringBasis: "net", handicapAllowance: 0, pinned: false },
  [{ size: 4, from: 75 }],
  2,
);

describe("the count change's confirm", () => {
  it("is as it was when no low net pot is staked", () => {
    expect(countChangeAsk("Round 1", 2, 1, 2, countPlan).says).not.toContain("low net");
    expect(countChangeAsk("Round 1", 2, 1, 2, countPlan, false).says).not.toContain("low net");
  });
  it("names the pot, after the board line, when one is staked", () => {
    const says = countChangeAsk("Round 1", 2, 1, 2, countPlan, true).says;
    expect(says.endsWith(`The board will change. ${STAKED_LOW_NET_MAY_CHANGE}`)).toBe(true);
    expect(STAKED_LOW_NET_MAY_CHANGE).toBe("The low net pot with a stake on this round may change.");
  });
});

describe("the side re-work's confirm", () => {
  const round = { type: "stroke", format: "Best Ball", scoringBasis: "net", countBest: 1, handicapAllowance: 0 };
  const plan = { name: "Zz Side", size: 4, from: [75], to: 85, kept: "75%" };
  it("names the pot only when one is staked", () => {
    expect(reworkAsk(round, plan, 1).says).not.toContain("low net");
    expect(reworkAsk(round, plan, 1, true).says).toContain(` The board will change. ${STAKED_LOW_NET_MAY_CHANGE}`);
  });
});
