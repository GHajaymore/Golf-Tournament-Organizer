import "server-only";
import { clubLookForOrganization } from "@/lib/services/club-look";
import type { EmailBrand } from "@/lib/domain/email-layout";

/**
 * A club's brand, for the head of an email it causes to be sent (2026-10-03).
 *
 * The same three facts the console header reads through `brandForEvent` — the
 * name the club chose to be shown by, its logo, and whether its plan is
 * white-label — with one difference that matters only here: the logo address
 * is made ABSOLUTE. A screen can say `/api/logo/<id>`; an inbox has no idea
 * which site that path belongs to.
 *
 * Never throws: an email that cannot find its club's brand is still worth
 * sending with TourneyHQ's alone.
 */
export async function emailBrandFor(organizationId: string | null | undefined, base: string): Promise<EmailBrand | undefined> {
  if (!organizationId) return undefined;
  try {
    const look = await clubLookForOrganization(organizationId);
    // Par (and a club that set nothing): the email is TourneyHQ's alone (Ajay, 6 Dec 2026).
    if (look.mode === "tourneyhq" || !look.brand) return undefined;
    const src = look.brand.logoUrl;
    const absolute = !src ? "" : /^https?:\/\//i.test(src) ? src : src.startsWith("/") ? `${base}${src}` : "";
    return {
      clubName: look.displayName,
      clubLogoUrl: absolute,
      whiteLabel: look.mode === "club",
    };
  } catch (err) {
    console.error("[email] could not read the club's brand:", err instanceof Error ? err.message : err);
    return undefined;
  }
}
