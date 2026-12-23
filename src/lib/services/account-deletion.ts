import "server-only";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { mayChangeMembership } from "@/lib/domain/membership-rule";

/**
 * The clubs this person is the ONLY owner of — the ones their leaving would
 * strand. Named, so the refusal can say which.
 */
export async function soleOwnedClubs(userId: string): Promise<string[]> {
  return (await strandedClubs(userId)).soleOwnerOf;
}

/** The clubs this person's going would leave with nobody to run them, named for the refusal. */
export interface StrandedClubs {
  /** Clubs where they are the only Commissioner. */
  soleOwnerOf: string[];
  /** Clubs with no Commissioner where they are the only Admin. */
  soleAdminOf: string[];
}

/** `clubsLeftWithNobody`, read now: for the press's first answer, before the transaction asks it again. */
export async function strandedClubs(userId: string): Promise<StrandedClubs> {
  return clubsLeftWithNobody(prisma, userId);
}

/**
 * THE MEMBERSHIP RULE FOR EACH CLUB THIS PERSON RUNS, as if they were removed from it — the one rule Staff & access
 * and Leave ask (`mayChangeMembership`), so a club keeps a Commissioner, and a club with none keeps an Admin. Every
 * read is on `db`, which is the deleting transaction's own when it is asked there.
 */
async function clubsLeftWithNobody(db: Prisma.TransactionClient, userId: string): Promise<StrandedClubs> {
  const seats = await db.organizationMember.findMany({
    where: { userId, role: { in: ["owner", "admin"] } },
    select: { role: true, organizationId: true, organization: { select: { name: true } } },
  });
  const stranded: StrandedClubs = { soleOwnerOf: [], soleAdminOf: [] };
  for (const seat of seats) {
    const commissionerCount = await db.organizationMember.count({ where: { organizationId: seat.organizationId, role: "owner" } });
    const adminCount = await db.organizationMember.count({ where: { organizationId: seat.organizationId, role: "admin" } });
    const v = mayChangeMembership({
      actorRole: seat.role,
      targetCurrentRole: seat.role,
      targetNewRole: null,
      commissionerCount,
      adminCount,
      targetIsActor: true,
    });
    if (!v.ok) (seat.role === "owner" ? stranded.soleOwnerOf : stranded.soleAdminOf).push(seat.organization.name || "your club");
  }
  return stranded;
}

/**
 * Delete a person's login and access, in one transaction (2026-10-03). What
 * goes and what stays, and why, is in `domain/account-deletion.ts`.
 *
 * The User row cascades to its staff memberships, join requests and reset
 * tokens. Four things are keyed by EMAIL, not by the user, so they do not
 * cascade and are deleted by address here — and per-tournament access is the
 * one that matters most: left behind, anybody who later registered the same
 * address would inherit it.
 */
export async function deleteAccountAndAccess(userId: string, email: string): Promise<StrandedClubs & { changedAtOnce?: boolean }> {
  const byEmail = { email: { equals: email, mode: "insensitive" as const } };
  try {
    return await prisma.$transaction(
      async (tx) => {
        // The membership rule, asked INSIDE this transaction: a club must keep a Commissioner, or with none an Admin.
        const stranded = await clubsLeftWithNobody(tx, userId);
        if (stranded.soleOwnerOf.length || stranded.soleAdminOf.length) return stranded;
        await tx.account.deleteMany({ where: byEmail });
        await tx.pushSubscription.deleteMany({ where: byEmail });
        // The who-key of an account IS its email (J39/J40 PR 2): the same rows, under the renamed field.
        const byWhoKey = { whoKey: { equals: email, mode: "insensitive" as const } };
        await tx.threadRead.deleteMany({ where: byWhoKey });
        await tx.threadParticipant.deleteMany({ where: byWhoKey });
        await tx.user.delete({ where: { id: userId } });
        return { soleOwnerOf: [], soleAdminOf: [] };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (e) {
    // Somebody changed a club's people at the same moment: nothing was deleted, and the press is said so.
    if ((e as { code?: string } | null)?.code === "P2034") return { soleOwnerOf: [], soleAdminOf: [], changedAtOnce: true };
    throw e;
  }
}
