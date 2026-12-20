import "server-only";
import { prisma } from "@/lib/db";
import { isOwner } from "@/lib/owner";

/**
 * WHO HOLDS OTHER PEOPLE'S DETAILS: the PLATFORM OWNERS (`OWNER_EMAILS`,
 * 2026-11-13) and club staff. Two rules ask it, and both ask it here:
 *
 *   - who is asked for a code on a browser not seen before (`actions/auth.ts`).
 *     The owner's password alone used to open launch, every club's plan, prices
 *     and discount codes on any browser, and an owner may hold no club seat at
 *     all, so the staff test below never named them. Owners are the most
 *     valuable account, not the least asked;
 *   - how long a sign-in lasts (`lib/auth.ts`): seven days for them, thirty for
 *     a player.
 *
 * Club staff: a seat at a club (every `OrganizationMember` is staff — players
 * are never members, see the schema), or an admin or assistant on any
 * tournament. Asked by address as well as by user, because an event seat is
 * keyed on the address.
 *
 * A file of its own because `lib/auth.ts` reads it and `known-device.ts` reads
 * `lib/auth.ts`.
 */
export async function isClubStaff(userId: string, email: string): Promise<boolean> {
  if (isOwner(email)) return true;
  const seat = await prisma.organizationMember.findFirst({ where: { userId }, select: { id: true } });
  if (seat) return true;
  const event = await prisma.account.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, role: { in: ["admin", "assistant"] } },
    select: { id: true },
  });
  return !!event;
}
