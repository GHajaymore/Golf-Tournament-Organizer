import { brandLines, brandMonogram, isBrandDisplay } from "../brand";
import { DEFAULT_PLAN, featureAllowed } from "../plans";
import { DEFAULT_APPEARANCE, DEFAULT_CLUB_THEME, isAppearance, type ClubTheme } from "../themes";
import { logoSrc } from "./logo-upload";

/**
 * WHAT OF THE CLUB SHOWS — the one answer (Ajay, 6 Dec 2026).
 *
 * "There should not be any club branding for the par membership." So Par shows
 * NOTHING of the club: no logo, no colour, no name; TourneyHQ's lockup alone and
 * TourneyHQ's default colours. The club's own light or dark choice is kept,
 * because that is legibility, not branding. Birdie and Eagle show the club's
 * logo, name and colour with TourneyHQ alongside; Albatross with a logo shows
 * the club alone. A stored logo or colour is never deleted by any of this: it is
 * hidden on Par and comes back on an upgrade.
 *
 * ONE FUNCTION, no prisma, and every display reader asks it (the console's
 * header and colours, the player's screens, the public board, print, reports,
 * emails, the registration page, the logo's own URL). It asks `featureAllowed`
 * on the same row `organizationAllows` reads, so what the doors refuse to save
 * and what the screens refuse to show cannot disagree.
 * `club-look-is-the-one-reader.test.ts` refuses a second reader.
 */

export type BrandMode = "tourneyhq" | "signed" | "club";
//  tourneyhq: TourneyHQ alone, nothing of the club (Par; or a club that set no name and no logo)
//  signed:    the club's look with TourneyHQ alongside (Birdie, Eagle; Albatross without a logo)
//  club:      the club alone (white-label AND a logo)

/** What the header, the board, a card and a print head draw for the club. */
export interface EventBrand {
  name: string;
  /** Second line, when the club asked for both names. Empty otherwise. */
  secondary: string;
  /** Initials for the fallback mark. */
  monogram: string;
  logoUrl: string;
  /** Whether to keep a "Powered by TourneyHQ" line alongside the club's mark. */
  showAttribution: boolean;
}

/** Exactly the columns `CLUB_LOOK_SELECT` reads. */
export interface ClubLookRow {
  id: string;
  name: string;
  shortName: string;
  brandDisplay: string;
  logoUrl: string;
  themeKey: string;
  themeHex: string;
  themeSecondaryKey: string;
  themeSecondaryHex: string;
  themeAppearance: string;
}

/** The subscription row, or null when the club has none (grandfathered, as `organizationAllows`). */
export interface ClubPlanRow {
  plan: string | null;
  featureOverrides: string | null;
  planTermsApply: boolean;
}

export interface ClubLook {
  /** `featureAllowed(…, "clubBranding")`: the same answer `organizationAllows` gives the doors. */
  branding: boolean;
  mode: BrandMode;
  /** null on Par, and when the club set neither a name nor a logo. */
  brand: EventBrand | null;
  /** The club's accent and secondary, or TourneyHQ's default pair on Par. Appearance is always the club's. */
  theme: ClubTheme;
  /** The club's name for any display outside `brand`. "" on Par. */
  displayName: string;
  /** "Powered by TourneyHQ" shows: `mode !== "club"`. */
  attribution: boolean;
  /** Stored but not shown on this plan: drives the settings card's "your logo is saved". */
  held: { logo: boolean; colour: boolean };
}

const NOTHING = { logo: false, colour: false };

function appearanceOf(stored: string | undefined) {
  return isAppearance(stored ?? "") ? (stored as ClubTheme["appearance"]) : DEFAULT_APPEARANCE;
}

/** `plan` is REQUIRED: null means no subscription row, which is grandfathered. */
export function clubLook(org: ClubLookRow | null, plan: ClubPlanRow | null): ClubLook {
  if (!org) {
    return {
      branding: false,
      mode: "tourneyhq",
      brand: null,
      theme: { ...DEFAULT_CLUB_THEME },
      displayName: "",
      attribution: true,
      held: NOTHING,
    };
  }

  const planKey = plan?.plan ?? DEFAULT_PLAN;
  const termsApply = plan?.planTermsApply === true;
  const branding = featureAllowed(planKey, plan?.featureOverrides, "clubBranding", termsApply);

  if (!branding) {
    // Par: the club's look is stored and kept, and not shown.
    return {
      branding: false,
      mode: "tourneyhq",
      brand: null,
      theme: { ...DEFAULT_CLUB_THEME, appearance: appearanceOf(org.themeAppearance) },
      displayName: "",
      attribution: true,
      held: {
        logo: org.logoUrl.trim() !== "",
        colour:
          org.themeKey !== DEFAULT_CLUB_THEME.accentKey ||
          org.themeHex.trim() !== "" ||
          org.themeSecondaryKey !== DEFAULT_CLUB_THEME.secondaryKey ||
          org.themeSecondaryHex.trim() !== "",
      },
    };
  }

  // whiteLabel is subordinate: a club whose look may not show cannot be white-labelled (it is already true here).
  const whiteLabel = featureAllowed(planKey, plan?.featureOverrides, "whiteLabel", termsApply);
  const lines = brandLines(org.name, org.shortName, isBrandDisplay(org.brandDisplay) ? org.brandDisplay : "short");
  const theme: ClubTheme = {
    accentKey: org.themeKey || DEFAULT_CLUB_THEME.accentKey,
    accentHex: org.themeHex ?? "",
    // DEFAULT_CLUB_THEME, not a literal: this line decides what a club with no stored secondary sees.
    secondaryKey: org.themeSecondaryKey || DEFAULT_CLUB_THEME.secondaryKey,
    secondaryHex: org.themeSecondaryHex ?? "",
    appearance: appearanceOf(org.themeAppearance),
  };

  if (!lines.primary && !org.logoUrl) {
    return { branding: true, mode: "tourneyhq", brand: null, theme, displayName: org.name, attribution: true, held: NOTHING };
  }

  const clubAlone = whiteLabel && org.logoUrl.trim() !== "";
  const brand: EventBrand = {
    name: lines.primary,
    secondary: lines.secondary,
    monogram: brandMonogram(org.name, org.shortName),
    // Converted HERE, where the brand is built, so no screen has to remember: an uploaded logo
    // becomes `/api/logo/<id>?v=`, which keeps its bytes out of a board that reloads every 30 seconds.
    logoUrl: logoSrc(org.id, org.logoUrl),
    showAttribution: !clubAlone,
  };
  return {
    branding: true,
    mode: clubAlone ? "club" : "signed",
    brand,
    theme,
    displayName: brand.name || org.name,
    attribution: !clubAlone,
    held: NOTHING,
  };
}
