import "server-only";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { clubLook, type ClubLook, type ClubLookRow, type ClubPlanRow } from "../domain/club-look";

/**
 * WHAT OF THE CLUB SHOWS, read from the database: the one select and the one
 * query behind `clubLook` (`domain/club-look.ts`, which holds the rule).
 *
 * `brandForEvent`, `themeForEvent` and `cardBrand` (`services/organization.ts`)
 * are wrappers over `clubLookForEvent`, so the console's header and colours,
 * the player's screens, the public board, print and reports all ask here and
 * about 25 callers did not change. `club-look-is-the-one-reader.test.ts` refuses
 * a second reader of the club's logo, colour or name.
 */
export const CLUB_LOOK_SELECT = {
  id: true,
  name: true,
  shortName: true,
  brandDisplay: true,
  logoUrl: true,
  themeKey: true,
  themeHex: true,
  themeSecondaryKey: true,
  themeSecondaryHex: true,
  themeAppearance: true,
  subscription: { select: { plan: true, featureOverrides: true, planTermsApply: true } },
} satisfies Prisma.OrganizationSelect;

type LookRowWithPlan = ClubLookRow & { subscription: ClubPlanRow | null };

/** For a caller that already loaded the row with `...CLUB_LOOK_SELECT` spread in: no second query. */
export function lookOfRow(row: LookRowWithPlan): ClubLook {
  return clubLook(row, row.subscription);
}

/** Memoised per request with React's `cache`, so a layout and its page share one query. */
export const clubLookForEvent = cache(async (eventId: string): Promise<ClubLook> => {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { organization: { select: CLUB_LOOK_SELECT } },
  });
  const org = event?.organization;
  return org ? lookOfRow(org) : clubLook(null, null);
});

export const clubLookForOrganization = cache(async (organizationId: string): Promise<ClubLook> => {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: CLUB_LOOK_SELECT });
  return org ? lookOfRow(org) : clubLook(null, null);
});
