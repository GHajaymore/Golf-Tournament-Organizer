/**
 * Who may change who is on a club's staff — ONE function, asked by every
 * membership action, by club deletion, and by the screen that greys a button
 * (so the screen can never offer what the server refuses).
 *
 * Security sweep 2026-11-12 (HIGH): a club Admin could make themselves
 * Commissioner (stored "owner"), demote or remove the real Commissioner, and
 * delete the club. Team ruling (Security Lead + Tournament Director):
 *
 *   - only a Commissioner may appoint, demote or remove a Commissioner;
 *   - an Admin may add, change and remove people only up to Admin level —
 *     never touch a Commissioner, never grant Commissioner;
 *   - a club always keeps at least one Commissioner (self included);
 *   - a club with no Commissioner always keeps an Admin: "nobody left to run
 *     it" is no Commissioner AND no Admin (Golf Product Lead, 22 Dec 2026,
 *     questions 4 and 5). Refused, never promoted: the way out is to make
 *     somebody else a Commissioner first (`leavesNobodyToRun`);
 *   - only a Commissioner may delete the club.
 *
 * "Ownerless" club (no Commissioner at all): the legacy hatch in
 * `org-access.ts` keeps it administrable, so an Admin may then appoint one.
 *
 * Every argument is REQUIRED so the compiler lists every caller the day the
 * rule grows. The Commissioner and Admin counts are the ones read INSIDE the
 * transaction that writes.
 */

export type MembershipVerdict = { ok: true } | { ok: false; reason: string };

const COMMISSIONER = "owner";
const ADMIN = "admin";

/** The last Admin of a club with no Commissioner, lowering or removing their own row (Staff & access). */
export const LAST_ADMIN_OWN_ROW =
  "You are this club's only Admin and it has no Commissioner, so nobody would be left to run it. Make somebody else a Commissioner first.";
/** The same rule, when the person pressing is not the one it would take away. */
export const LAST_ADMIN_OTHER = "This is the club's only Admin and it has no Commissioner. Make somebody else a Commissioner first.";
/** The same rule, at Your account → Leave. */
export const LAST_ADMIN_LEAVING = "You are this club's only Admin and it has no Commissioner. Make somebody else a Commissioner first.";

/**
 * WOULD THIS LEAVE THE CLUB WITH NOBODY TO RUN IT — no Commissioner and no Admin? The one question every door that can
 * lower or remove an Admin asks (Staff & access, Leave, Delete account), always through `mayChangeMembership`, so
 * no door can ask half of the rule. Member and Guest never count. Both counts are the club's NOW, the target
 * included, read inside the transaction that writes.
 */
function leavesNobodyToRun(input: {
  targetCurrentRole: string | null;
  targetNewRole: string | null;
  commissionerCount: number;
  adminCount: number;
}): boolean {
  if (input.targetCurrentRole !== ADMIN) return false;
  if (input.targetNewRole === ADMIN || input.targetNewRole === COMMISSIONER) return false;
  if (input.commissionerCount > 0) return false;
  return input.adminCount <= 1;
}

export function mayChangeMembership(input: {
  /** The caller's own role in this club ("owner" = Commissioner), or null. */
  actorRole: string | null;
  /** The target's role now, or null for somebody not yet on the staff. */
  targetCurrentRole: string | null;
  /** The role they would hold afterwards, or null when they are removed. */
  targetNewRole: string | null;
  /** How many Commissioners the club has NOW, the target included. */
  commissionerCount: number;
  /** How many Admins the club has NOW, the target included. */
  adminCount: number;
  /** Whether the target is the person pressing: the refusal speaks to them as "you". */
  targetIsActor: boolean;
}): MembershipVerdict {
  const { actorRole, targetCurrentRole, targetNewRole, commissionerCount, adminCount, targetIsActor } = input;
  const actorIsCommissioner = actorRole === COMMISSIONER;
  const ownerless = commissionerCount === 0;

  if (!actorIsCommissioner && actorRole !== "admin") {
    return { ok: false, reason: "Only a Commissioner or Admin can manage staff." };
  }

  const touchesCommissioner = targetCurrentRole === COMMISSIONER || targetNewRole === COMMISSIONER;
  if (touchesCommissioner && !actorIsCommissioner && !ownerless) {
    return {
      ok: false,
      reason:
        targetCurrentRole === COMMISSIONER
          ? "Only a Commissioner can change or remove a Commissioner."
          : "Only a Commissioner can make somebody a Commissioner.",
    };
  }

  if (targetCurrentRole === COMMISSIONER && targetNewRole !== COMMISSIONER && commissionerCount <= 1) {
    return {
      ok: false,
      reason:
        targetNewRole === null
          ? "This is the only Commissioner — make somebody else a Commissioner before removing them."
          : "This is the only Commissioner — make somebody else a Commissioner first.",
    };
  }

  if (leavesNobodyToRun({ targetCurrentRole, targetNewRole, commissionerCount, adminCount })) {
    return { ok: false, reason: targetIsActor ? LAST_ADMIN_OWN_ROW : LAST_ADMIN_OTHER };
  }
  return { ok: true };
}

/** Only a Commissioner may delete the club. */
export function mayDeleteClub(actorRole: string | null): boolean {
  return actorRole === COMMISSIONER;
}
