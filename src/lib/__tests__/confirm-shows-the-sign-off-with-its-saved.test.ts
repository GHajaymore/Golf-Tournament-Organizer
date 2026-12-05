import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import {
  NONE_GIVEN,
  NONE_TAKEN_BACK,
  forgetGiven,
  giveSignOff,
  settleGiven,
  signedOffBy,
  takeBackSignOff,
} from "@/lib/domain/sign-off-line";

/**
 * CONFIRM SHOWS THE "SIGNED OFF BY" LINE WITH ITS "SAVED" (B182, the mirror of Reopen).
 *
 * After Confirm the card said "Saved" with no sign-off, and ~300 ms later the refreshed page
 * brought the line (and the card grew under the finger). The answer to Confirm names the signer,
 * so the line must arrive in the same update as the "Saved", through the same `signedOffBy`
 * Reopen uses.
 */

const MATCH = "zz-match-1";
const SIGNER = "Zz Organizer";

describe("the sign-off line across Confirm", () => {
  it("is not shown before Confirm (the control)", () => {
    expect(signedOffBy("", undefined, NONE_GIVEN[MATCH])).toBe("");
  });

  it("is shown the moment Confirm's answer arrives, while the page still serves nobody", () => {
    const given = giveSignOff(NONE_GIVEN, MATCH, SIGNER);
    expect(signedOffBy("", NONE_TAKEN_BACK[MATCH], given[MATCH]), "the card says Saved but not Signed off by").toBe(SIGNER);
  });

  it("names nobody for a result still waiting on other signatures", () => {
    expect(giveSignOff(NONE_GIVEN, MATCH, "")).toBe(NONE_GIVEN);
  });

  it("is forgotten once the refreshed page serves a signer, and the page's name then shows", () => {
    const given = giveSignOff(NONE_GIVEN, MATCH, SIGNER);
    expect(settleGiven(given, [{ id: MATCH, confirmedBy: "" }])).toBe(given);
    const settled = settleGiven(given, [{ id: MATCH, confirmedBy: SIGNER }]);
    expect(settled).toEqual({});
    expect(signedOffBy(SIGNER, undefined, settled[MATCH])).toBe(SIGNER);
  });

  it("is taken away again by a Reopen on the same screen", () => {
    const given = giveSignOff(NONE_GIVEN, MATCH, SIGNER);
    const reopened = forgetGiven(given, [MATCH]);
    const taken = takeBackSignOff(NONE_TAKEN_BACK, MATCH, SIGNER);
    expect(signedOffBy(SIGNER, taken[MATCH], reopened[MATCH])).toBe("");
  });
});

describe("score entry's Confirm shows the sign-off in the same update as its Saved", () => {
  const src = readSource("src/components/ScoreEntryClient.tsx");

  it("gives the sign-off between the answer and the Saved, with nothing awaited in between", () => {
    const start = src.indexOf("const doConfirm");
    expect(start, "doConfirm not found").toBeGreaterThan(-1);
    const answer = src.indexOf("await confirmMatch(", start);
    const saved = src.indexOf('setSaveState("saved")', answer);
    expect(answer, "doConfirm no longer awaits confirmMatch").toBeGreaterThan(start);
    expect(saved, "doConfirm never says Saved").toBeGreaterThan(answer);
    const between = src.slice(answer + "await confirmMatch(".length, saved);
    expect(between, "Confirm says Saved without showing who signed it off").toContain("giveSignOff(");
    expect(between, "an await between the sign-off and the Saved splits them into two renders").not.toContain("await ");
  });

  it("draws the name through signedOffBy with Confirm's given name, never only from the served page", () => {
    expect(src).toMatch(/signedOffBy\(\s*active\.confirmedBy,\s*signOffsTakenBack\[active\.id\],\s*signOffsGiven\[active\.id\]/);
    expect(src).not.toMatch(/Signed off by \{active\.confirmedBy\}/);
  });

  it("forgets what Confirm gave once the page catches up", () => {
    expect(src).toMatch(/settleGiven\(/);
  });
});
