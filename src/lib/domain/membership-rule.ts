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
 *   - a club always keeps at least one Commissioner (self included); a
 *     legacy club with none keeps at least one Admin (F-1464-2);
 *   - only a Commissioner may delete the club.
 *
 * A club with no Commissioner may be given its first one by an Admin (below,
 * `commissionerCount === 0`); otherwise nobody could ever seat one. That is a
 * question about Commissioners only. Whether ANYBODY runs the club — the
 * ownerless hatch — is `clubHasNoOwner`, the one reading every place asks.
 *
 * Every argument is REQUIRED so the compiler lists every caller the day the
 * rule grows. The Commissioner count is the one read INSIDE the transaction
 * that writes.
 */

export type MembershipVerdict = { ok: true } | { ok: false; reason: string };

const COMMISSIONER = "owner";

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
}): MembershipVerdict {
  const { actorRole, targetCurrentRole, targetNewRole, commissionerCount, adminCount } = input;
  const actorIsCommissioner = actorRole === COMMISSIONER;
  const noCommissioner = commissionerCount === 0;

  if (!actorIsCommissioner && actorRole !== "admin") {
    return { ok: false, reason: "Only a Commissioner or Admin can manage staff." };
  }

  const touchesCommissioner = targetCurrentRole === COMMISSIONER || targetNewRole === COMMISSIONER;
  if (touchesCommissioner && !actorIsCommissioner && !noCommissioner) {
    return {
      ok: false,
      reason:
        targetCurrentRole === COMMISSIONER
          ? "Only a Commissioner can change or remove a Commissioner."
          : "Only a Commissioner can make someone a Commissioner.",
    };
  }

  if (targetCurrentRole === COMMISSIONER && targetNewRole !== COMMISSIONER && commissionerCount <= 1) {
    return {
      ok: false,
      reason:
        targetNewRole === null
          ? "This is the only Commissioner — make someone else a Commissioner before removing them."
          : "This is the only Commissioner — make someone else a Commissioner first.",
    };
  }

  // F-1464-2 (5 Dec 2026): a club with no Commissioner (only legacy rows; every club made since has
  // one) is run by its Admins alone, so the LAST of them is kept exactly as the last Commissioner is.
  // Let them go, step down or delete their account and the club falls to nobody: its Members and
  // Guests are stranded, and the ownerless hatch hands it to every event Admin of any of its events.
  // The way out is the one an Admin already has here: seat a Commissioner (which an Admin may
  // do in a club with none, above), then go.
  const staysInCharge = targetNewRole === COMMISSIONER || targetNewRole === "admin";
  if (noCommissioner && targetCurrentRole === "admin" && !staysInCharge && adminCount <= 1) {
    return {
      ok: false,
      reason:
        "This is the club's only Admin and it has no Commissioner — make someone else a Commissioner first.",
    };
  }
  return { ok: true };
}

/**
 * THE ONE READING OF "OWNERLESS" (J42, 5 Dec 2026): nobody on the club's staff
 * can run it — no Commissioner and no Admin. Plain Members and Guests do not
 * count: they hold no rights over the club.
 *
 * Three places asked three different questions. The hatch in `org-access.ts`
 * opened only for a club with NO members at all; `askMembershipRule` treated a
 * non-member as Admin when there was no Commissioner; the owner backfill looked
 * for clubs with no members. So a member-less club whose organizer added a
 * Member or a Guest was stranded — the hatch shut, nobody held a seat that could
 * run it, and the backfill skipped it because it had a member. Now all three
 * ask this, with the roles of everybody on the staff.
 */
export function clubHasNoOwner(memberRoles: readonly string[]): boolean {
  return !memberRoles.some((role) => role === COMMISSIONER || role === "admin");
}

/**
 * Run by Admins alone: at least one Admin and no Commissioner. Only legacy rows (every club made since
 * 12 Nov 2026 is made with a Commissioner). Not ownerless — somebody runs it — but its last Admin is the
 * one `mayChangeMembership` keeps (F-1464-2), and the owner backfill's --dry-run counts these clubs so
 * the number in production is known before sign-ins open.
 */
export function clubRunByAdminsAlone(memberRoles: readonly string[]): boolean {
  return memberRoles.includes("admin") && !memberRoles.includes(COMMISSIONER);
}

/** Only a Commissioner may delete the club. */
export function mayDeleteClub(actorRole: string | null): boolean {
  return actorRole === COMMISSIONER;
}
