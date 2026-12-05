import { describe, it, expect } from "vitest";
import { clubRunByAdminsAlone } from "@/lib/domain/membership-rule";
import { countsOf, dryRunLines, type Plan } from "../../../scripts/backfill-org-owners";

/**
 * THE OWNER BACKFILL'S --dry-run COUNTS CLUBS RUN BY ADMINS ALONE (security gate on #1472, owed item 4).
 *
 * A club with an Admin and no Commissioner is not ownerless (somebody runs it), so the backfill never
 * plans or writes it; but it is the one state in which F-1464-2's refusal (the last Admin is kept) can
 * be met, and no browser test can reach it. Whether production holds any must be KNOWN before sign-ins
 * open, so the dry run says how many, as its own figure — a number, never a name or an address.
 * The count on real rows is asserted in `org-owner-backfill.audit.test.ts` and
 * `ownerless-has-one-reading.audit.test.ts`.
 */

const plan = (over: Partial<Plan>): Plan => ({
  organizationId: "zz-club",
  organizationName: "ZZ Old Links",
  events: 1,
  members: 0,
  ownerEmail: "zz-owner@example.invalid",
  ownerName: "ZZ Owner",
  userExists: true,
  ...over,
});

describe("clubs run by Admins alone", () => {
  it("is at least one Admin and no Commissioner", () => {
    expect(clubRunByAdminsAlone(["admin"])).toBe(true);
    expect(clubRunByAdminsAlone(["admin", "member", "guest"])).toBe(true);
    expect(clubRunByAdminsAlone(["admin", "admin"])).toBe(true);
    expect(clubRunByAdminsAlone(["owner", "admin"]), "a Commissioner runs it").toBe(false);
    expect(clubRunByAdminsAlone(["member", "guest"]), "nobody runs it: ownerless, not this").toBe(false);
    expect(clubRunByAdminsAlone([])).toBe(false);
  });

  it("is its own figure in the counts, beside (never inside) the ownerless ones", () => {
    const n = countsOf([plan({}), plan({ members: 2, ownerEmail: "" })], 3);
    expect(n).toEqual({ ownerless: 2, stranded: 1, actionable: 1, usersToCreate: 0, stuck: 1, adminRunNoCommissioner: 3 });
  });

  it("--dry-run prints it as a number, with no name and no address", () => {
    const printed = dryRunLines(countsOf([plan({})], 4));
    const line = printed.find((l) => l.startsWith("run by Admins alone, no Commissioner"));
    expect(line, "the dry run says the figure").toBeDefined();
    expect(line).toMatch(/: 4$/);
    const all = printed.join("\n");
    expect(all).not.toContain("@");
    expect(all).not.toContain("ZZ Old Links");
    expect(all).not.toContain("ZZ Owner");
  });
});
