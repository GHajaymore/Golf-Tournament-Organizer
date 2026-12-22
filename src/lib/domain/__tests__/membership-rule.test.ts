import { describe, it, expect } from "vitest";
import { LAST_ADMIN_OTHER, LAST_ADMIN_OWN_ROW, mayChangeMembership, mayDeleteClub } from "../membership-rule";
import { readSource } from "../../__tests__/source";

// Two Admins unless a case says otherwise: the last-Admin rule has its own block below.
const ask = (actorRole: string | null, targetCurrentRole: string | null, targetNewRole: string | null, commissionerCount: number, adminCount = 2) =>
  mayChangeMembership({ actorRole, targetCurrentRole, targetNewRole, commissionerCount, adminCount, targetIsActor: false }).ok;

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

/**
 * THE LAST ADMIN OF A CLUB WITH NO COMMISSIONER (Golf Product Lead, 22 Dec 2026, questions 4 and 5), worked from the
 * ruling's own table rather than from the code: "nobody left to run the club" is no Commissioner AND no Admin; a
 * Commissioner and no Admin is fine; Member and Guest never count; refuse, never promote.
 */
describe("a club with no Commissioner keeps an Admin", () => {
  const cases: Array<[string, string | null, number, number, boolean]> = [
    // what, the Admin's new role, Commissioners, Admins, would it leave nobody
    ["the only Admin, no Commissioner, made a Member", "member", 0, 1, true],
    ["the only Admin, no Commissioner, made a Guest", "guest", 0, 1, true],
    ["the only Admin, no Commissioner, removed (or leaving, or deleting their account)", null, 0, 1, true],
    ["one of two Admins, no Commissioner, removed", null, 0, 2, false],
    ["the only Admin, with a Commissioner, removed", null, 1, 1, false],
    ["the only Admin, no Commissioner, made the Commissioner (the way out)", "owner", 0, 1, false],
    ["the only Admin, no Commissioner, kept an Admin", "admin", 0, 1, false],
  ];
  // Asked as the Admin themselves (the legacy hatch makes a seatless caller of an ownerless club an Admin too).
  const leavesNobody = (current: string | null, next: string | null, commissionerCount: number, adminCount: number) =>
    !mayChangeMembership({ actorRole: "admin", targetCurrentRole: current, targetNewRole: next, commissionerCount, adminCount, targetIsActor: true }).ok;
  for (const [what, next, commissioners, admins, nobody] of cases) {
    it(what, () => {
      expect(leavesNobody("admin", next, commissioners, admins)).toBe(nobody);
    });
  }
  it("a Member or a Guest is never what keeps a club run", () => {
    for (const r of ["member", "guest", null]) {
      expect(leavesNobody(r, null, 0, 0), String(r)).toBe(false);
    }
  });
  it("the one rule refuses it in the ruling's words: to the person pressing on their own row, and about somebody else", () => {
    const own = mayChangeMembership({ actorRole: "admin", targetCurrentRole: "admin", targetNewRole: "member", commissionerCount: 0, adminCount: 1, targetIsActor: true });
    expect(own).toEqual({ ok: false, reason: LAST_ADMIN_OWN_ROW });
    expect(LAST_ADMIN_OWN_ROW).toBe(
      "You are this club's only Admin and it has no Commissioner, so nobody would be left to run it. Make somebody else a Commissioner first.",
    );
    // The legacy hatch: a caller with no seat in an ownerless club acts as an Admin.
    const other = mayChangeMembership({ actorRole: "admin", targetCurrentRole: "admin", targetNewRole: null, commissionerCount: 0, adminCount: 1, targetIsActor: false });
    expect(other).toEqual({ ok: false, reason: LAST_ADMIN_OTHER });
    expect(LAST_ADMIN_OTHER).toBe("This is the club's only Admin and it has no Commissioner. Make somebody else a Commissioner first.");
  });
  it("the way out stays open: the only Admin of a club with no Commissioner may make somebody a Commissioner", () => {
    expect(ask("admin", "member", "owner", 0, 1)).toBe(true);
    expect(ask("admin", "admin", "owner", 0, 1)).toBe(true);
  });
});

describe("every door asks the one rule", () => {
  const src = readSource("src/app/actions/organization.ts");
  for (const fn of ["addOrganizationMember", "setOrganizationMemberRole", "removeOrganizationMember", "leaveOrganization"]) {
    it(`${fn} asks it inside a transaction`, () => {
      const own = src.split("export async function ").find((c) => c.startsWith(`${fn}(`)) ?? "";
      expect(own.includes("$transaction(") || own.includes("serially(")).toBe(true);
      expect(own).toContain("askMembershipRule(");
    });
  }
  it("deleting an account asks it, inside the transaction that deletes", () => {
    const svc = readSource("src/lib/services/account-deletion.ts");
    const helper = svc.slice(svc.indexOf("async function clubsLeftWithNobody("));
    expect(helper.slice(0, helper.indexOf("\n}\n")), "the account's clubs are not judged by the one rule").toContain("mayChangeMembership(");
    const deletes = svc.slice(svc.indexOf("export async function deleteAccountAndAccess("));
    expect(deletes, "the deleting transaction does not ask it on its own connection").toContain("await clubsLeftWithNobody(tx, userId)");
  });
  it("deleteClub asks it through clubDeletionRefusal", () => {
    expect(readSource("src/lib/domain/club-deletion.ts")).toContain("mayDeleteClub(");
    expect(readSource("src/app/actions/club-deletion.ts")).toContain("clubDeletionRefusal(");
  });
});
