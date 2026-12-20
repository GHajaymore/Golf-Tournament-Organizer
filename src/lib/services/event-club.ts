import "server-only";
import { cache } from "react";
import { prisma } from "@/lib/db";

/**
 * ONE READING OF A TOURNAMENT'S CLUB A DRAW (14 Dec 2026).
 *
 * The brand, the theme, the golf words, the currency, the club's day, the archive and the plan were each a question of their
 * own, and each read the tournament and its club again: thirty-six reads of one club to draw one casual round. They all ask
 * here now. ROWS AND NO RULE: what a theme falls back to, what a missing plan means and when a tournament is archived are
 * still said where they were (`organization.ts`, `entitlements.ts`, `club-archive.ts`).
 *
 * REMEMBERED FOR ONE DRAW OF A SCREEN AND NO LONGER. In an action React's `cache` remembers nothing, so a gate
 * (`assertEventWritable`) reads the row as it stands. A reader given a transaction never comes here: `zoneOfEventOn(db)`.
 *
 * Every column is named. The club's picture is apart (`clubLogo`): an uploaded one is the whole image, and every gate of
 * every action would have carried it.
 */
async function readClubOfEvent(eventId: string) {
  return prisma.event.findUnique({
    where: { id: eventId },
    select: {
      shape: true,
      status: true,
      archivedAt: true,
      organizationId: true,
      localeOverride: true,
      currencyOverride: true,
      organization: {
        select: {
          id: true,
          currency: true,
          locale: true,
          name: true,
          shortName: true,
          brandDisplay: true,
          kind: true,
          country: true,
          communityNoun: true,
          golfTerms: true,
          themeKey: true,
          themeHex: true,
          themeSecondaryKey: true,
          themeSecondaryHex: true,
          themeAppearance: true,
          timeZone: true,
          seasonStartsOn: true,
          seasonEndsOn: true,
          defaultCourseId: true,
        },
      },
    },
  });
}

type EventAndClub = NonNullable<Awaited<ReturnType<typeof readClubOfEvent>>>;

/** What the screens ask of a tournament's own row and its club's. Shared by every reader of one draw, so nobody may write on it. */
export type EventClub = Readonly<Omit<EventAndClub, "organization">> & { readonly organization: Readonly<EventAndClub["organization"]> };

/** The tournament's own answers and its club's, or null when there is no such tournament. */
export const clubOfEvent = cache((eventId: string): Promise<EventClub | null> => readClubOfEvent(eventId));

/** The club's picture as it is stored: "", a link, or the whole image. `logoSrc` is what a screen is given. */
export const clubLogo = cache(async (organizationId: string): Promise<string> => {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { logoUrl: true } });
  return org?.logoUrl ?? "";
});

/** The club's country, for a reader that holds the club and not the tournament. */
export const clubCountry = cache(async (organizationId: string): Promise<string | undefined> => {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { country: true } });
  return org?.country;
});

async function readPlanOfClub(organizationId: string) {
  return prisma.subscription.findUnique({
    where: { organizationId },
    select: { plan: true, status: true, featureOverrides: true, planTermsApply: true },
  });
}

export type ClubPlan = Readonly<NonNullable<Awaited<ReturnType<typeof readPlanOfClub>>>>;

/** The club's plan as it is stored, or null when it has no row. What no row MEANS is the reader's to say (`entitlements.ts`). */
export const planOfClub = cache((organizationId: string): Promise<ClubPlan | null> => readPlanOfClub(organizationId));
