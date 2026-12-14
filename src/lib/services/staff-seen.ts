import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { seatsHeldAt } from "./access";

/**
 * A PERSON ADDED AS STAFF HAS NOW BEEN BACK (2026-10-11).
 *
 * `OrganizationMember.invitedUnseenAt` is set when somebody else adds a person
 * to a club's staff, and while it is set the staff list shows the address that
 * was typed and "Invited — not opened yet" — not the account's name, and not
 * whether the account has ever signed in (`organizationAccessReport`). This is
 * what clears it.
 *
 * Called from the two ACTIONS in which a person demonstrably arrives: signing
 * in (every club they were added to while away), and opening a tournament
 * (that tournament's club — the case of somebody already signed in when they
 * were added, who will not sign in again for days). Never during a render: a
 * screen that writes when it is merely looked at is a screen a crawler changes.
 *
 * It only ever clears, so calling it twice, or for somebody who is not staff
 * anywhere, does nothing — and it never throws into the sign-in it rides on.
 */
export async function markStaffSeen(userId: string, organizationId?: string | null): Promise<void> {
  if (!userId) return;
  try {
    await prisma.organizationMember.updateMany({
      where: { userId, invitedUnseenAt: { not: null }, ...(organizationId ? { organizationId } : {}) },
      data: { invitedUnseenAt: null },
    });
  } catch (err) {
    // The person is signing in or opening their tournament; a list that goes on
    // saying "invited" for a while is a far smaller fault than refusing them.
    console.error("[staff-seen] could not clear the invited mark", err);
  }
}

/**
 * WHO CAN TAKE A LEAVER'S EVENTS: the club's other Commissioners and Admins, who run every event of it already. One added by
 * address and not yet back is left out: nobody is handed a tournament before they have opened the app, and their name is theirs
 * to show.
 */
export async function whoCanTakeEvents(
  organizationId: string,
  leaverId: string,
  tx: Prisma.TransactionClient = prisma,
): Promise<Array<{ memberId: string; name: string; email: string }>> {
  const rows = await tx.organizationMember.findMany({
    where: { organizationId, role: { in: ["owner", "admin"] }, userId: { not: leaverId }, invitedUnseenAt: null },
    select: { id: true, user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({ memberId: r.id, name: r.user.name || r.user.email, email: r.user.email }));
}

export interface StaffClub {
  organizationId: string;
  name: string;
  role: string;
  onlyOwner: boolean;
  /** The events of this club that nobody but this person organizes, by name: leaving asks who takes them. */
  alone: string[];
  /** Who they may choose, where there is one to hand over. */
  takers: Array<{ memberId: string; name: string }>;
}

/** The clubs this person is staff at, for the "leave" control on their account page. */
export async function staffClubsOf(userId: string): Promise<StaffClub[]> {
  const rows = await prisma.organizationMember.findMany({
    where: { userId },
    select: { organizationId: true, role: true, organization: { select: { name: true } }, user: { select: { email: true } } },
    orderBy: { createdAt: "asc" },
  });
  const out: StaffClub[] = [];
  for (const r of rows) {
    const otherOwners =
      r.role === "owner"
        ? await prisma.organizationMember.count({ where: { organizationId: r.organizationId, role: "owner", userId: { not: userId } } })
        : 1;
    const { alone } = await seatsHeldAt(r.organizationId, r.user.email);
    const takers = alone.length > 0 ? await whoCanTakeEvents(r.organizationId, userId) : [];
    out.push({
      organizationId: r.organizationId,
      name: r.organization.name || "your club",
      role: r.role,
      onlyOwner: otherOwners === 0,
      alone,
      takers: takers.map(({ memberId, name }) => ({ memberId, name })),
    });
  }
  return out;
}
