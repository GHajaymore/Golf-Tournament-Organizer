import { describe, it, expect } from "vitest";
import { PLANS, planFor } from "@/lib/plans";
import { readSource } from "./source";

/**
 * Ajay, 6 Dec 2026, "Yes, only Albatross": only the Albatross plan (key
 * "enterprise") may hide the TourneyHQ name and logo. Eagle ("club"), Birdie,
 * Par and Free show them. The list of keys is written out here, not read from
 * PLANS, so a plan added or flipped there is judged against the ruling.
 */
describe("only Albatross hides TourneyHQ", () => {
  const keys = ["free", "society", "club", "enterprise"];

  it("the plan table holds exactly the plans this ruling was made about, and no others", () => {
    for (const k of Object.keys(PLANS)) expect(keys, `plan ${k} needs a ruling on attribution`).toContain(k);
  });

  for (const key of Object.keys(PLANS)) {
    it(`${key}: attribution is shown unless the plan is enterprise`, () => {
      // showAttribution (organization.ts) is the negation of this flag.
      const showAttribution = !planFor(key).features.whiteLabel;
      expect(showAttribution).toBe(key !== "enterprise");
    });
  }

  it("an unknown or missing plan shows TourneyHQ", () => {
    expect(!planFor(null).features.whiteLabel).toBe(true);
    expect(!planFor("zz-nonsense").features.whiteLabel).toBe(true);
  });

  it("the screen and the email both read the same answer: clubLook, never the flag themselves", () => {
    // Was pinned to each file reading `planFor(...).features.whiteLabel` itself, which ignored a club's
    // overrides and grandfathering. Now ONE resolver decides (`club-look-is-the-one-reader.test.ts`).
    expect(readSource("src/lib/domain/club-look.ts")).toMatch(/featureAllowed\([^)]*"whiteLabel"/);
    expect(readSource("src/lib/services/email-brand.ts")).toMatch(/whiteLabel:\s*look\.mode === "club"/);
    expect(readSource("src/lib/services/organization.ts")).toMatch(/clubLookForEvent/);
  });
});
