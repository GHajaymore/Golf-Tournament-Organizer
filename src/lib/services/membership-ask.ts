import "server-only";
import { prisma } from "@/lib/db";
import { clubHasNoOwner, mayChangeMembership, type MembershipVerdict } from "@/lib/domain/membership-rule";

/**
 * THE MEMBERSHIP RULE, ASKED INSIDE THE TRANSACTION THAT WRITES
 * (`domain/membership-rule.ts`). The caller's own role and the Commissioner
 * count are read through `tx`, so two Commissioners demoting each other at
 * once cannot leave a club with none (the transaction is serializable).
 *
 * Its own module, not a helper inside a "use server" file, because every door
 * that writes a seat asks it: the staff actions (`actions/organization.ts`) and
 * approving a request to join (`actions/join.ts`), which wrote seats without it
 * until F-1464-1 (5 Dec 2026) — an Admin could approve the sole Commissioner's
 * stale request as a Member and leave the club with no Commissioner.
 */
export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function askMembershipRule(
  tx: Tx,
  organizationId: string,
  actorEmail: string | null,
  targetCurrentRole: string | null,
  targetNewRole: string | null,
): Promise<MembershipVerdict> {
  const actor = actorEmail
    ? await tx.organizationMember.findFirst({ where: { organizationId, user: { email: actorEmail } }, select: { role: true } })
    : null;
  const seats = await tx.organizationMember.findMany({ where: { organizationId }, select: { role: true } });
  const commissionerCount = seats.filter((s) => s.role === "owner").length;
  const verdict = mayChangeMembership({
    // A club nobody runs (`clubHasNoOwner`, the hatch's own reading): the caller
    // got here through the hatch as an event Admin, so they hold Admin level —
    // even when they are a plain Member of it, which gives no rights of its own.
    actorRole: clubHasNoOwner(seats.map((s) => s.role)) ? "admin" : (actor?.role ?? null),
    targetCurrentRole,
    targetNewRole,
    commissionerCount,
    adminCount: seats.filter((s) => s.role === "admin").length,
  });
  return verdict;
}

/**
 * THE SEATS THIS PERSON MAY NOT GIVE UP: where their going would leave the club
 * to nobody — the last Commissioner, or, in a legacy club with no Commissioner,
 * the last Admin (F-1464-2). Asked of the one rule seat by seat, so the account
 * page's warnings (`soleOwnedClubs`, `staffClubsOf`) and the deletion's own
 * transaction can never disagree with what Leave and Delete refuse. Read through
 * `db`: pass the transaction when the answer guards a write.
 */
export async function seatsLeftToNobody(
  db: Pick<Tx, "organizationMember">,
  userId: string,
): Promise<Array<{ organizationId: string; name: string; role: string }>> {
  const mine = await db.organizationMember.findMany({
    where: { userId, role: { in: ["owner", "admin"] } },
    select: { organizationId: true, role: true, organization: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  const blocked: Array<{ organizationId: string; name: string; role: string }> = [];
  for (const seat of mine) {
    const roles = (await db.organizationMember.findMany({ where: { organizationId: seat.organizationId }, select: { role: true } })).map((s) => s.role);
    const v = mayChangeMembership({
      actorRole: seat.role,
      targetCurrentRole: seat.role,
      targetNewRole: null,
      commissionerCount: roles.filter((r) => r === "owner").length,
      adminCount: roles.filter((r) => r === "admin").length,
    });
    if (!v.ok) blocked.push({ organizationId: seat.organizationId, name: seat.organization.name || "your club", role: seat.role });
  }
  return blocked;
}

const SERIALIZABLE = { isolationLevel: "Serializable" as const };

/** Two people changing a club's staff at the same instant: a clean refusal, not a thrown error. */
const CHANGED_AT_ONCE = "Somebody else changed the club's people at the same moment — try again.";
export async function serially<T>(run: (tx: Tx) => Promise<T>): Promise<T | { ok: false; reason: string }> {
  try {
    return await prisma.$transaction(run, SERIALIZABLE);
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2034") return { ok: false, reason: CHANGED_AT_ONCE };
    throw e;
  }
}
