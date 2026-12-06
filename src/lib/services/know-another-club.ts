import { prisma } from "@/lib/db";
import { planFor } from "@/lib/plans";
import { isFinished } from "@/lib/domain/lifecycle-state";
import { showsKnowAnotherClub } from "@/lib/domain/know-another-club";

/**
 * Whether to draw the "Know another club?" card for this person on this event's home. The rule is
 * `showsKnowAnotherClub`; this only reads its two facts from the database.
 */
export async function knowAnotherClubFor(input: {
  userId: string;
  organizationId: string;
  status: string;
  isStaff: boolean;
}): Promise<boolean> {
  // Cheapest answers first: an event still running, or a player, needs no query.
  if (!input.isStaff || !isFinished(input.status)) return false;
  const [user, sub] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { knowAnotherClubDismissedAt: true } }),
    prisma.subscription.findUnique({ where: { organizationId: input.organizationId }, select: { plan: true } }),
  ]);
  return showsKnowAnotherClub({
    status: input.status,
    plan: planFor(sub?.plan).key,
    isStaff: input.isStaff,
    dismissedAt: user?.knowAnotherClubDismissedAt ?? null,
  });
}

/** Records the dismissal on the person. Idempotent: pressing twice keeps the first moment. */
export async function dismissKnowAnotherClubFor(userId: string, now: Date): Promise<void> {
  await prisma.user.updateMany({ where: { id: userId, knowAnotherClubDismissedAt: null }, data: { knowAnotherClubDismissedAt: now } });
}
