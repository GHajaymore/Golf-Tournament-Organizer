import "server-only";
import { prisma } from "@/lib/db";
import type { Session } from "@/lib/auth";
import { organizationsForOrganizer } from "./organization";
import { clubHasNoOwner } from "@/lib/domain/membership-rule";

/**
 * Who may administer a CLUB, as opposed to one of its tournaments.
 *
 * S1 of the 2026-08-12 audit, and the most dangerous thing it found. Both
 * callers carried their own copy of this:
 *
 *   canEdit: membership?.role === "owner" || membership?.role === "admin" ||
 *            (session.role === "admin" && !membership)
 *
 * The last clause exists so a legitimate owner whose membership row predates
 * organization membership isn't locked out of their own tenant. But
 * `addAccount` creates an `Account` row and never an `OrganizationMember`, so
 * a guest organizer granted admin on ONE event had `session.role === "admin"`
 * with no membership — and therefore rights over the entire organization.
 * `addOrganizationMember(self, "owner")` followed by
 * `removeOrganizationMember(realOwner)` takes the club: every event, the
 * roster, the branding.
 *
 * `roles.audit.test.ts` asserts one club's rights don't leak SIDEWAYS into
 * another, and the structural IDOR sweep finds no unscoped id here because
 * there isn't one — the id is right and the role is wrong. Nothing asserted
 * that a per-event admin's rights don't leak UPWARD.
 *
 * The rule now: an explicit membership, or an organization nobody runs — no
 * Commissioner and no Admin (`clubHasNoOwner` in `domain/membership-rule.ts`,
 * the one reading; J42). The escape hatch keeps a genuinely ownerless tenant
 * administrable — nobody can be locked out of a club nobody owns — while
 * closing the attack, which needs a club that HAS an owner to take it from.
 * Until 5 Dec 2026 the hatch asked "no members at all", so a club whose
 * organizer added a plain Member first was stranded for good. `scripts/backfill-org-
 * owners.ts` converts those ownerless organizations into owned ones; the hatch
 * is what makes deploying this safe before that has been run everywhere.
 *
 * One function, one place, because the two copies were identical and would not
 * have stayed that way.
 */

export interface OrganizationAccess {
  organizationId: string;
  canEdit: boolean;
  /** Why, for the message and for the tests. */
  reason: "member" | "ownerless" | "denied";
}

/** The pure half: given the membership and whether anyone owns the club. */
export function canAdministerOrganization(input: {
  /** The caller's OrganizationMember role in this club, or null. */
  membershipRole: string | null;
  /** The caller's role in the tournament they are currently managing. */
  sessionRole: string;
  /** Whether nobody runs this organization: `clubHasNoOwner(every member's role)`. */
  ownerless: boolean;
}): OrganizationAccess["reason"] {
  if (input.membershipRole === "owner" || input.membershipRole === "admin") return "member";
  // Deliberately not `!membership`: that reads "I am not a member of this
  // club", which is true of an attacker. This reads "nobody runs this club",
  // which cannot be true of a club being taken from someone.
  if (input.ownerless && input.sessionRole === "admin") return "ownerless";
  return "denied";
}

/**
 * The organization that owns the tournament being managed, and whether this
 * person may change it.
 */
export async function organizationAccess(session: Session | null): Promise<OrganizationAccess | null> {
  if (!session) return null;

  /**
   * WHICH CLUB, when there is no tournament yet.
   *
   * This returned null without an open tournament, so a new society's owner
   * saw their own settings page rendered read-only — "Only an organization
   * owner or admin can change these settings", on the page for the club they
   * had just created — and every save refused (walked 2026-09-28). The page
   * itself was already reachable through `requireOrgScreen`'s no-tournament
   * rule; this is the same rule: the club they own or administer. The rights
   * are then decided exactly as before, from their membership.
   */
  const event = session.eventId
    ? await prisma.event.findUnique({
        where: { id: session.eventId },
        select: { organizationId: true },
      })
    : await (async () => {
        const owned = await organizationsForOrganizer(session.email);
        return owned[0] ? { organizationId: owned[0].id } : null;
      })();
  if (!event) return null;
  return organizationAccessFor(session.email, event.organizationId, session.role);
}

/**
 * The same answer for a NAMED club — the one a tournament being copied belongs
 * to, which need not be the one the caller has open (`cloneEvent`). `roleInEvent`
 * is the caller's role in a tournament of that club, for the ownerless hatch.
 */
export async function organizationAccessFor(
  email: string,
  organizationId: string,
  roleInEvent: string,
): Promise<OrganizationAccess> {
  const user = await prisma.user.findUnique({ where: { email } });
  const membership = user
    ? await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: user.id } },
      })
    : null;

  // Every seat's role, not a head count: a club whose only staff are Members
  // or Guests is run by nobody, and the one reading says so.
  const seats = await prisma.organizationMember.findMany({ where: { organizationId }, select: { role: true } });

  const reason = canAdministerOrganization({
    membershipRole: membership?.role ?? null,
    sessionRole: roleInEvent,
    ownerless: clubHasNoOwner(seats.map((s) => s.role)),
  });

  return { organizationId, canEdit: reason !== "denied", reason };
}
