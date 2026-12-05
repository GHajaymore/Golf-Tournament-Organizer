import { describe, it, expect } from "vitest";
import { clubHasNoOwner, mayChangeMembership, mayDeleteClub } from "../membership-rule";
import { readSource } from "../../__tests__/source";

const ask = (actorRole: string | null, targetCurrentRole: string | null, targetNewRole: string | null, commissionerCount: number, adminCount = 1) =>
  mayChangeMembership({ actorRole, targetCurrentRole, targetNewRole, commissionerCount, adminCount }).ok;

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
  // F-1464-2: a legacy club with no Commissioner is run by its Admins alone, so its last Admin is kept
  // exactly as a last Commissioner is: not removed, not stepped down below Admin, not gone.
  it("keeps the last Admin of a club with no Commissioner, self included", () => {
    expect(ask("admin", "admin", null, 0, 1), "leave or be removed").toBe(false);
    expect(ask("admin", "admin", "member", 0, 1), "step down to Member").toBe(false);
    expect(ask("admin", "admin", "guest", 0, 1), "step down to Guest").toBe(false);
    expect(ask("admin", "admin", "owner", 0, 1), "the way out: become its Commissioner").toBe(true);
    expect(ask("admin", "admin", "admin", 0, 1)).toBe(true);
  });
  it("lets an Admin go when somebody else still runs the club (the controls)", () => {
    expect(ask("admin", "admin", null, 0, 2), "another Admin remains").toBe(true);
    expect(ask("admin", "admin", "member", 0, 2)).toBe(true);
    expect(ask("admin", "admin", null, 1, 1), "a Commissioner runs it").toBe(true);
    expect(ask("owner", "admin", "member", 1, 1)).toBe(true);
    expect(ask("admin", "member", null, 0, 1), "a Member runs nothing and may always go").toBe(true);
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
  // Security gate on #1472, owed item 2: the leaver's seat was read before the write, so a Member
  // promoted to last Admin in between walked out unchecked.
  it("leaveOrganization reads the leaver's seat inside the serially write and judges by that", () => {
    const own = src.split("export async function ").find((c) => c.startsWith("leaveOrganization(")) ?? "";
    const [outside, inside = ""] = own.split("serially(async (tx) => {");
    expect(outside, "a seat read before the write").not.toMatch(/organizationMember\.find(Unique|First)\(/);
    const ask = inside.indexOf("askMembershipRule(");
    expect(ask, "no askMembershipRule inside serially").toBeGreaterThan(-1);
    expect(inside.slice(0, ask), "the seat is not read through tx before the rule").toMatch(/tx\.organizationMember\.findUnique\(/);
  });
  // Owed item 3: the account page's two warnings counted Commissioners themselves, so the last Admin of
  // a club with no Commissioner was offered Leave and Delete and only then refused.
  for (const [file, fn] of [
    ["src/lib/services/account-deletion.ts", "soleOwnedClubs"],
    ["src/lib/services/staff-seen.ts", "staffClubsOf"],
  ] as const) {
    it(`${fn} (the account page's warning) asks the one rule, and counts nothing itself`, () => {
      const file_ = readSource(file);
      const own = file_.split("export async function ").find((c) => c.startsWith(`${fn}(`)) ?? "";
      expect(own, `${fn} not found`).not.toBe("");
      expect(file_).toMatch(/seatsLeftToNobody\(/);
      expect(own, "a Commissioner count of its own").not.toMatch(/organizationMember\.count\(/);
      expect(own, "a Commissioner count of its own").not.toMatch(/role:\s*"owner"/);
      expect(own.includes("seatsLeftToNobody(") || own.includes("clubsLeftToNobody(")).toBe(true);
    });
  }
  it("seatsLeftToNobody asks mayChangeMembership with both counts", () => {
    const ask = readSource("src/lib/services/membership-ask.ts");
    const own = ask.split("export async function seatsLeftToNobody(")[1] ?? "";
    expect(own).toContain("mayChangeMembership(");
    expect(own).toContain("adminCount:");
  });
  it("adding staff answers that person's pending request, so it cannot be approved over the seat later", () => {
    const add = src.split("export async function ").find((c) => c.startsWith("addOrganizationMember(")) ?? "";
    expect(add).toContain("joinRequest.updateMany(");
  });
  it("deleteClub asks it through clubDeletionRefusal", () => {
    expect(readSource("src/lib/domain/club-deletion.ts")).toContain("mayDeleteClub(");
    expect(readSource("src/app/actions/club-deletion.ts")).toContain("clubDeletionRefusal(");
  });
});
