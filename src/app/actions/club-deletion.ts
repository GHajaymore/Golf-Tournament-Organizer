"use server";
import { redirect } from "next/navigation";
import { createSession } from "@/lib/auth";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { prisma } from "@/lib/db";
import { primaryOrganizationFor } from "@/lib/services/organization";
import { clubDeletionRefusal, stillAtStripeRefusal } from "@/lib/domain/club-deletion";
import { paymentAtStripeAfterClosingPages } from "@/lib/services/billing";
import { orgProfile } from "@/lib/domain/org-profile";
import { deleteClubAndEverything } from "@/lib/services/club-deletion";

/**
 * The owner deletes their club (2026-10-03). The rule and its reasons are in
 * `domain/club-deletion.ts`.
 *
 * WHICH club comes from the server — `primaryOrganizationFor`, the very
 * resolver the settings page shows its club through — never from the caller:
 * a "use server" export is a public endpoint, and an id in its arguments is an
 * id anybody can change. Were the two ever to disagree, the typed name would
 * not match and nothing would be deleted.
 *
 * The ROLE is read from this person's own membership of that club, not from
 * `canEdit`, which an admin also has.
 *
 * Afterwards the session is re-issued so no cookie still points at a
 * tournament that has gone, and they land where somebody with no club starts.
 */
export async function deleteClub(typedNameInput: unknown): Promise<{ ok: false; error: string }> {
  const typedName = typeof typedNameInput === "string" ? typedNameInput : "";
  const session = await sessionOnScreen();
  if (!session) return { ok: false, error: "Sign in first." };

  const organizationId = await primaryOrganizationFor(session);
  if (!organizationId) return { ok: false, error: "There's no club here to delete." };

  const club = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      name: true,
      kind: true,
      country: true,
      communityNoun: true,
      members: { where: { userId: session.userId }, select: { role: true } },
      subscription: { select: { plan: true, status: true, provider: true, providerSubscriptionId: true } },
    },
  });
  if (!club) return { ok: false, error: "There's no club here to delete." };

  const refusal = clubDeletionRefusal({
    role: club.members[0]?.role ?? null,
    clubName: club.name,
    typedName,
    subscription: club.subscription,
    noun: orgProfile(club.kind, club.country, club.communityNoun).noun,
  });
  if (refusal) return { ok: false, error: refusal };
  // STRIPE IS ASKED AS WELL AS OUR ROW (F-DELAYED-PAY, code review of #1891, M3). The row is written
  // by the webhook: before its news arrives, or while Stripe holds a first payment `incomplete`
  // (which writes no row), only Stripe knows. Deleted then, Stripe would go on billing a club nobody
  // can cancel for. Any payment it holds refuses, and so does Stripe not answering. The club's payment
  // pages still open are CLOSED first, so none is left that could be paid for a club that is gone.
  const atStripe = await paymentAtStripeAfterClosingPages(organizationId).catch((err: unknown) => {
    console.error("stripe check before deleting a club failed", err);
    return "unasked" as const;
  });
  if (atStripe) {
    return { ok: false, error: stillAtStripeRefusal(orgProfile(club.kind, club.country, club.communityNoun).noun, atStripe === "unasked") };
  }

  await deleteClubAndEverything(organizationId);
  await createSession(session.userId);
  redirect("/choose");
}
