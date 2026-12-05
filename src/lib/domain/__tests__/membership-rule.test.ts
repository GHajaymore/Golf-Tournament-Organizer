import { describe, it, expect } from "vitest";
import { clubHasNoOwner, mayChangeMembership, mayDeleteClub } from "../membership-rule";
import { readSource } from "../../__tests__/source";

const ask = (actorRole: string | null, targetCurrentRole: string | null, targetNewRole: string | null, commissionerCount: number) =>
  mayChangeMembership({ actorRole, targetCurrentRole, targetNewRole, commissionerCount }).ok;

describe("who may change a club's staff", () => {
  it("lets a Commissioner do anything while another Commissioner remains", () => {
    expect(ask("owner", "member", "owner", 1)).toBe(true);
    expect(ask("owner", "owner", "admin", 2)).toBe(true);
    expect(ask("owner", "owner", null, 2)).toBe(true);
    expect(ask("owner", "admin", null, 1)).toBe(true);
  });
  it("lets an Admin work only up to Admin level", () => {
    expect(ask("admin", null, "admin", 1)).toBe(true);
    expect(ask("admin", "member", "admin", 1)).toBe(true);
    expect(ask("admin", "admin", null, 1)).toBe(true);
    expect(ask("admin", "member", "guest", 1)).toBe(true);
  });
  it("refuses an Admin each takeover step", () => {
    expect(ask("admin", "member", "owner", 1), "grant Commissioner").toBe(false);
    expect(ask("admin", null, "owner", 1), "add as Commissioner").toBe(false);
    expect(ask("admin", "owner", "admin", 2), "demote a Commissioner").toBe(false);
    expect(ask("admin", "owner", null, 2), "remove a Commissioner").toBe(false);
    expect(ask("admin", "owner", null, 1), "remove the last one").toBe(false);
  });
  it("keeps at least one Commissioner, self included", () => {
    expect(ask("owner", "owner", "admin", 1)).toBe(false);
    expect(ask("owner", "owner", null, 1)).toBe(false);
    expect(ask("owner", "owner", "owner", 1)).toBe(true);
  });
  it("refuses anybody who is not staff", () => {
    for (const r of ["member", "guest", null]) expect(ask(r, null, "member", 1)).toBe(false);
  });
  it("lets an Admin appoint the first Commissioner of an ownerless club", () => {
    expect(ask("admin", "member", "owner", 0)).toBe(true);
  });
  it("lets only a Commissioner delete the club", () => {
    expect(mayDeleteClub("owner")).toBe(true);
    for (const r of ["admin", "member", "guest", null]) expect(mayDeleteClub(r)).toBe(false);
  });
});

describe("one reading of 'ownerless' (J42): nobody runs the club", () => {
  it("is no Commissioner and no Admin; Members and Guests run nothing", () => {
    expect(clubHasNoOwner([])).toBe(true);
    expect(clubHasNoOwner(["member"]), "the stranded club").toBe(true);
    expect(clubHasNoOwner(["guest", "member"])).toBe(true);
    expect(clubHasNoOwner(["owner"])).toBe(false);
    expect(clubHasNoOwner(["admin"]), "an Admin runs it without a Commissioner").toBe(false);
    expect(clubHasNoOwner(["member", "admin"])).toBe(false);
  });

  // The three places that asked three different questions until 5 Dec 2026. Each must ask the
  // predicate, and none may decide it from a bare head count or "no members at all".
  const readers: [string, string][] = [
    ["src/lib/services/org-access.ts", "organizationAccessFor"],
    ["src/lib/services/membership-ask.ts", "askMembershipRule"],
    ["scripts/backfill-org-owners.ts", "planOwnerBackfill"],
  ];
  for (const [file, fn] of readers) {
    it(`${file} (${fn}) asks clubHasNoOwner`, () => {
      const src = readSource(file);
      expect(src).toContain("clubHasNoOwner(");
      expect(src, "no members at all is not the reading").not.toMatch(/members:\s*\{\s*none:\s*\{\s*\}\s*\}/);
      expect(src, "a head count of members is not the reading").not.toMatch(/organizationMember\.count\(\{\s*where:\s*\{\s*organizationId\s*\}\s*\}\)/);
    });
  }
  it("askMembershipRule's hatch identity asks it, not the Commissioner count", () => {
    const src = readSource("src/lib/services/membership-ask.ts");
    const own = src.split("async function askMembershipRule(")[1]?.split(/\r?\n\}\r?\n/)[0] ?? "";
    expect(own).toContain("clubHasNoOwner(");
    expect(own).not.toMatch(/commissionerCount === 0 \?/);
  });
});

describe("every door asks the one rule", () => {
  const src = readSource("src/app/actions/organization.ts");
  for (const fn of ["addOrganizationMember", "setOrganizationMemberRole", "removeOrganizationMember"]) {
    it(`${fn} asks it inside a transaction`, () => {
      const own = src.split("export async function ").find((c) => c.startsWith(`${fn}(`)) ?? "";
      expect(own.includes("$transaction(") || own.includes("serially(")).toBe(true);
      expect(own).toContain("askMembershipRule(");
    });
  }
  // F-1464-1: approving a request to join wrote a seat with no rule, over any seat the person held.
  it("approveJoinRequest asks it inside a transaction, and never re-seats somebody already on the staff", () => {
    const join = readSource("src/app/actions/join.ts");
    const own = join.split("export async function ").find((c) => c.startsWith("approveJoinRequest(")) ?? "";
    expect(own).toContain("serially(");
    expect(own).toContain("askMembershipRule(");
    expect(own, "an upsert re-seats whoever already holds a seat").not.toContain("organizationMember.upsert(");
  });
  // F-1464-3: the target's current seat is judged as it is INSIDE the write, never as it was read before it.
  for (const fn of ["addOrganizationMember", "setOrganizationMemberRole", "removeOrganizationMember"]) {
    it(`${fn} reads the target's seat inside the serially write it asks the rule in`, () => {
      const own = src.split("export async function ").find((c) => c.startsWith(`${fn}(`)) ?? "";
      const inside = own.split("serially(async (tx) => {")[1] ?? "";
      const ask = inside.indexOf("askMembershipRule(");
      expect(ask, "no askMembershipRule inside serially").toBeGreaterThan(-1);
      expect(inside.slice(0, ask), "the seat is not re-read through tx before the rule").toMatch(/tx\.organizationMember\.find(Unique|First)\(/);
      const call = inside.slice(ask, inside.indexOf(";", ask));
      expect(call, "the rule is handed a seat read outside the write").not.toMatch(/existingMembership/);
    });
  }
  it("adding staff answers that person's pending request, so it cannot be approved over the seat later", () => {
    const add = src.split("export async function ").find((c) => c.startsWith("addOrganizationMember(")) ?? "";
    expect(add).toContain("joinRequest.updateMany(");
  });
  it("deleteClub asks it through clubDeletionRefusal", () => {
    expect(readSource("src/lib/domain/club-deletion.ts")).toContain("mayDeleteClub(");
    expect(readSource("src/app/actions/club-deletion.ts")).toContain("clubDeletionRefusal(");
  });
});
