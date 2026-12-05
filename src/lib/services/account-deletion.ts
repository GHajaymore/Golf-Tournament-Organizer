import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { mayChangeMembership } from "@/lib/domain/membership-rule";

/**
 * The clubs this person is the ONLY owner of — the ones their leaving would
 * strand. Named, so the refusal can say which.
 */
export async function soleOwnedClubs(userId: string): Promise<string[]> {
  const owned = await prisma.organizationMember.findMany({
    where: { userId, role: "owner" },
    select: { organizationId: true, organization: { select: { name: true } } },
  });
  const names: string[] = [];
  for (const o of owned) {
    const others = await prisma.organizationMember.count({
      where: { organizationId: o.organizationId, role: "owner", userId: { not: userId } },
    });
    if (others === 0) names.push(o.organization.name || "your club");
  }
  return names;
}

type Seats = Pick<Prisma.TransactionClient, "organizationMember">;

/**
 * The clubs this person's going would leave to NOBODY, asked of the one
 * membership rule seat by seat: where they are the last Commissioner, and —
 * in a legacy club with no Commissioner — where they are the last Admin
 * (F-1464-2, 5 Dec 2026). Read through `db`, so the deletion asks it inside
 * its own transaction.
 */
async function clubsLeftToNobody(db: Seats, userId: string): Promise<{ soleOwnerOf: string[]; lastAdminOf: string[] }> {
  const mine = await db.organizationMember.findMany({
    where: { userId, role: { in: ["owner", "admin"] } },
    select: { organizationId: true, role: true, organization: { select: { name: true } } },
  });
  const soleOwnerOf: string[] = [];
  const lastAdminOf: string[] = [];
  for (const seat of mine) {
    const roles = (await db.organizationMember.findMany({ where: { organizationId: seat.organizationId }, select: { role: true } })).map((s) => s.role);
    const v = mayChangeMembership({
      actorRole: seat.role,
      targetCurrentRole: seat.role,
      targetNewRole: null,
      commissionerCount: roles.filter((r) => r === "owner").length,
      adminCount: roles.filter((r) => r === "admin").length,
    });
    if (!v.ok) (seat.role === "owner" ? soleOwnerOf : lastAdminOf).push(seat.organization.name || "your club");
  }
  return { soleOwnerOf, lastAdminOf };
}

/** The legacy clubs with no Commissioner whose only Admin this person is (see `clubsLeftToNobody`). */
export async function lastAdminClubs(userId: string): Promise<string[]> {
  return (await clubsLeftToNobody(prisma, userId)).lastAdminOf;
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
export async function deleteAccountAndAccess(
  userId: string,
  email: string,
): Promise<{ soleOwnerOf: string[]; lastAdminOf: string[] }> {
  const byEmail = { email: { equals: email, mode: "insensitive" as const } };
  const none = { soleOwnerOf: [] as string[], lastAdminOf: [] as string[] };
  try {
    return await prisma.$transaction(
      async (tx) => {
        // The membership rule, asked INSIDE this transaction: a club must keep a Commissioner, or, with
        // none, an Admin (F-1464-2).
        const blocked = await clubsLeftToNobody(tx, userId);
        if (blocked.soleOwnerOf.length || blocked.lastAdminOf.length) return blocked;
        await tx.account.deleteMany({ where: byEmail });
        await tx.pushSubscription.deleteMany({ where: byEmail });
        // The who-key of an account IS its email (J39/J40 PR 2): the same rows, under the renamed field.
        const byWhoKey = { whoKey: { equals: email, mode: "insensitive" as const } };
        await tx.threadRead.deleteMany({ where: byWhoKey });
        await tx.threadParticipant.deleteMany({ where: byWhoKey });
        await tx.user.delete({ where: { id: userId } });
        return none;
      },
      { isolationLevel: "Serializable" },
    );
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2034") {
      return { ...none, soleOwnerOf: ["a club whose people were changing at that moment — try again"] };
    }
    throw e;
  }
}
