import { describe, it, expect } from "vitest";
import { accountDeletionRefusal } from "../account-deletion";

const base = { email: "zz-me@example.invalid", typedEmail: "zz-me@example.invalid", soleOwnerOf: [] as string[], soleAdminOf: [] as string[] };

describe("who may delete their own account", () => {
  it("anyone, typing their own email address", () => {
    expect(accountDeletionRefusal(base)).toBeNull();
  });

  it("the address is compared as an address: case and edge spaces do not matter", () => {
    expect(accountDeletionRefusal({ ...base, typedEmail: "  ZZ-Me@Example.Invalid " })).toBeNull();
  });

  it("not on a different address, a near miss, or nothing", () => {
    for (const typed of ["", "zz-me@example.invali", "zz-you@example.invalid", "zz-me"]) {
      expect(accountDeletionRefusal({ ...base, typedEmail: typed }), typed).toMatch(/Type your account's email/);
    }
  });

  it("never the last owner of a club — it would be left with nobody to run it", () => {
    expect(accountDeletionRefusal({ ...base, soleOwnerOf: ["ZZ Fairway Society"] })).toMatch(
      /only Commissioner of ZZ Fairway Society\. Give it another Commissioner/,
    );
    expect(accountDeletionRefusal({ ...base, soleOwnerOf: ["ZZ One", "ZZ Two"] })).toMatch(
      /only Commissioner of ZZ One, ZZ Two\. Give each of them another Commissioner/,
    );
  });

  // The Golf Product Lead's words, 22 Dec 2026, question 5.
  it("never the only Admin of a club with no Commissioner, in the ruling's words", () => {
    expect(accountDeletionRefusal({ ...base, soleAdminOf: ["ZZ Links Club"] })).toBe(
      "You're the only Admin of ZZ Links Club, and it has no Commissioner. Make somebody a Commissioner of it in Staff & access first — otherwise nobody could run it.",
    );
    expect(accountDeletionRefusal({ ...base, soleAdminOf: ["ZZ One", "ZZ Two"] })).toBe(
      "You're the only Admin of ZZ One, ZZ Two, and they have no Commissioner. Make somebody a Commissioner of each of them in Staff & access first — otherwise nobody could run them.",
    );
  });

  it("the only Commissioner of one club and the only Admin of another: the Commissioner sentence first, then the Admin one", () => {
    const said = accountDeletionRefusal({ ...base, soleOwnerOf: ["ZZ Heath"], soleAdminOf: ["ZZ Dunes"] }) ?? "";
    expect(said.indexOf("only Commissioner of ZZ Heath"), said).toBe(11);
    expect(said.indexOf("You're the only Admin of ZZ Dunes, and it has no Commissioner."), said).toBeGreaterThan(said.indexOf("otherwise nobody could run it."));
  });
});
