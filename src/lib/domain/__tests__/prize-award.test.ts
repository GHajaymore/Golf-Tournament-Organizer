import { describe, it, expect } from "vitest";
import { PRIZE_AWARD_WAITS, PRIZE_AWARD_WAITS_FOR_CUP, prizeAwardRefusal, prizeAwardWhenOf } from "../prize-award";
import { SCOPE_WORDS } from "../tournament-status";

/** A prize is awarded once play is over (walk A, WA-1; the Golf Pro's ruling of 6 Dec: no exceptions). */
describe("a prize waits for the result", () => {
  // Skill and per-round lines are held to the same rule as any other: the predicate never sees the prize's name.
  it.each(["Nearest the pin (Hole 7)", "Longest drive", "Day 1 winner", "Best gross"])("%s is refused while live", () => {
    expect(prizeAwardRefusal({ step: "live" })).toBe(PRIZE_AWARD_WAITS);
  });
  it("is refused while setting up and live; allowed at play over and completed", () => {
    expect(prizeAwardRefusal({ step: "setting-up" })).toBe(PRIZE_AWARD_WAITS);
    expect(prizeAwardRefusal({ step: "live" })).toBe(PRIZE_AWARD_WAITS);
    expect(prizeAwardRefusal({ step: "play-over" })).toBeNull();
    expect(prizeAwardRefusal({ step: "completed" })).toBeNull();
  });
  it("a cup waits until every session is closed, even when the cup is decided and play reads as over", () => {
    expect(prizeAwardRefusal({ step: "play-over", family: "teamCup", sessionsClosed: false })).toBe(PRIZE_AWARD_WAITS_FOR_CUP);
    expect(prizeAwardRefusal({ step: "play-over", family: "teamCup" })).toBe(PRIZE_AWARD_WAITS_FOR_CUP);
    expect(prizeAwardRefusal({ step: "live", family: "teamCup", sessionsClosed: false })).toBe(PRIZE_AWARD_WAITS_FOR_CUP);
    expect(prizeAwardRefusal({ step: "play-over", family: "teamCup", sessionsClosed: true })).toBeNull();
    expect(prizeAwardRefusal({ step: "completed", family: "teamCup", sessionsClosed: false })).toBeNull();
  });
  it("a casual round never reaches play over, so it is not stranded", () => {
    expect(prizeAwardRefusal({ step: "live", family: "casual" })).toBeNull();
  });
  it("reads the sessions off the machine's facts; no playing round is not closed", () => {
    const told = (rounds: Array<{ playing: boolean; closed: boolean }>) =>
      prizeAwardWhenOf({ facts: { rounds } as never, status: { step: "play-over", family: "teamCup" } });
    expect(told([{ playing: true, closed: true }, { playing: true, closed: false }]).sessionsClosed).toBe(false);
    expect(told([{ playing: true, closed: true }, { playing: false, closed: false }]).sessionsClosed).toBe(true);
    expect(told([]).sessionsClosed).toBe(false);
  });
  it("the money scope is named for what it locks (the ledger stays open)", () => {
    expect(SCOPE_WORDS.money).toBe("Prizes and games offered");
  });
});
