import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import {
  NONE_TAKEN_BACK,
  forgetTakenBack,
  settleTakenBack,
  signedOffBy,
  takeBackSignOff,
} from "@/lib/domain/sign-off-line";

/**
 * REOPEN TAKES THE "SIGNED OFF BY" LINE AWAY WITH ITS "SAVED" (B182, 2026-12-05).
 *
 * Measured on a phone (run 46939593607): after Reopen the card said "Saved" while it still said
 * "Signed off by Zz Organizer"; ~300 ms later the refreshed page removed the line, the card
 * shrank 30 px and the Clear button moved out from under the finger. The line belongs to the
 * same answer as the "Saved", so it must change in the same update.
 *
 * Two halves: the sequence a card goes through (answer, refresh, a later sign-off), worked on the
 * helper; and that the screen's Reopen calls it in the same synchronous block as its "Saved".
 */

const MATCH = "zz-match-1";
const SIGNER = "Zz Organizer";

describe("the sign-off line across Reopen", () => {
  it("is shown before Reopen (the control)", () => {
    expect(signedOffBy(SIGNER, NONE_TAKEN_BACK[MATCH])).toBe(SIGNER);
  });

  it("is gone the moment Reopen's answer arrives, while the page still serves the old name", () => {
    const taken = takeBackSignOff(NONE_TAKEN_BACK, MATCH, SIGNER);
    // The page has NOT been refreshed yet: it still serves the signer.
    expect(signedOffBy(SIGNER, taken[MATCH]), "the card says Saved but still Signed off by").toBe("");
  });

  it("stays gone when the refreshed page lands, and the memory is dropped", () => {
    const taken = takeBackSignOff(NONE_TAKEN_BACK, MATCH, SIGNER);
    const settled = settleTakenBack(taken, [{ id: MATCH, confirmedBy: "" }]);
    expect(signedOffBy("", settled[MATCH])).toBe("");
    expect(settled).toEqual({});
  });

  it("shows a later sign-off by the same person once its page lands", () => {
    const taken = takeBackSignOff(NONE_TAKEN_BACK, MATCH, SIGNER);
    const refreshed = settleTakenBack(taken, [{ id: MATCH, confirmedBy: "" }]);
    expect(signedOffBy(SIGNER, refreshed[MATCH])).toBe(SIGNER);
    // Signed off again on this screen before the reopen's page landed: Confirm forgets too.
    const confirmed = forgetTakenBack(taken, [MATCH]);
    expect(signedOffBy(SIGNER, confirmed[MATCH])).toBe(SIGNER);
  });

  it("keeps the memory while the page still serves the taken-back name, and touches no other card", () => {
    const taken = takeBackSignOff(NONE_TAKEN_BACK, MATCH, SIGNER);
    const same = settleTakenBack(taken, [
      { id: MATCH, confirmedBy: SIGNER },
      { id: "zz-match-2", confirmedBy: "Zz Captain" },
    ]);
    expect(same).toBe(taken);
    expect(signedOffBy("Zz Captain", same["zz-match-2"])).toBe("Zz Captain");
  });

  it("takes nothing back from a card nobody had signed off", () => {
    expect(takeBackSignOff(NONE_TAKEN_BACK, MATCH, "")).toBe(NONE_TAKEN_BACK);
    expect(signedOffBy(undefined, undefined)).toBe("");
  });
});

describe("score entry's Reopen clears the sign-off in the same update as its Saved", () => {
  const src = readSource("src/components/ScoreEntryClient.tsx");

  it("takes the line back between the answer and the Saved, with nothing awaited in between", () => {
    const start = src.indexOf("const doReopen");
    expect(start, "doReopen not found").toBeGreaterThan(-1);
    const answer = src.indexOf("await reopenMatch(", start);
    const saved = src.indexOf('setSaveState("saved")', answer);
    expect(answer, "doReopen no longer awaits reopenMatch").toBeGreaterThan(start);
    expect(saved, "doReopen never says Saved").toBeGreaterThan(answer);
    const between = src.slice(answer + "await reopenMatch(".length, saved);
    expect(between, "Reopen says Saved without taking the sign-off back").toContain("takeBackSignOff(");
    expect(between, "an await between the sign-off and the Saved splits them into two renders").not.toContain("await ");
  });

  it("draws the line through signedOffBy, never straight from the served page", () => {
    expect(src, "the header reads confirmedBy straight from the page").not.toMatch(/\{\s*active\.confirmedBy\s*&&/);
    expect(src).toMatch(/signedOffBy\(\s*active\.confirmedBy/);
  });

  it("forgets what it took back once the served page catches up", () => {
    expect(src).toMatch(/settleTakenBack\(/);
  });
});
