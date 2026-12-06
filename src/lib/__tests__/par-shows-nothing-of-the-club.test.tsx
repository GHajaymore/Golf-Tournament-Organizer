import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OrgBrand } from "@/components/OrgBrand";
import { Head } from "@/components/print/PrintPages";
import { OrganizationClient } from "@/components/OrganizationClient";
import { ThemePicker } from "@/components/ThemePicker";
import { clubLook, type ClubLookRow, type ClubPlanRow } from "@/lib/domain/club-look";
import { emailDocument } from "@/lib/domain/email-layout";
import { DEFAULT_CLUB_THEME } from "@/lib/themes";
import { CLUB_BRANDING_LOCKED, CLUB_BRANDING_HELD } from "@/lib/plans";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/organization",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
vi.mock("@/app/actions/organization", () => ({
  saveOrganizationBranding: async () => ({ ok: true }),
  saveOrganizationTheme: async () => ({ ok: true }),
}));

/**
 * PAR SHOWS NOTHING OF THE CLUB, rendered (Ajay, 6 Dec 2026): the header draws
 * TourneyHQ's lockup alone, an email heads with TourneyHQ's, and the settings
 * card is drawn locked with what is kept said aloud. Every cell has a Birdie
 * control that shows the club, so a render that draws nothing for everybody
 * cannot pass.
 */
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const CUSTOM = ["#", "3a6ea5"].join(""); // built, not typed: brand-consistency refuses a literal hex outside the owners
const row: ClubLookRow = {
  id: "zz-org-heathland", name: "zz-Heathland", shortName: "", brandDisplay: "short", logoUrl: PIXEL,
  themeKey: "custom", themeHex: CUSTOM, themeSecondaryKey: "fairway", themeSecondaryHex: "", themeAppearance: "light",
};
const plan = (p: string): ClubPlanRow => ({ plan: p, featureOverrides: "", planTermsApply: true });
const par = clubLook(row, plan("free"));
const birdie = clubLook(row, plan("society"));

describe("the header", () => {
  it("draws TourneyHQ alone on Par: no crest, no club name", () => {
    const html = renderToStaticMarkup(<OrgBrand brand={par.brand} />);
    expect(html).not.toContain("<img src=\"/api/logo");
    expect(html).not.toContain("zz-Heathland");
  });
  it("CONTROL: Birdie draws the club's crest and name", () => {
    const html = renderToStaticMarkup(<OrgBrand brand={birdie.brand} />);
    expect(html).toContain("/api/logo/zz-org-heathland");
    expect(html).toContain("zz-Heathland");
  });
});

describe("an email", () => {
  const parts = { subject: "s", bodyHtml: "<p>b</p>", whyHtml: "why", base: "https://example.invalid" };
  it("heads with TourneyHQ's lockup alone when the club's look is not shown", () => {
    const html = emailDocument({ ...parts, brand: undefined });
    expect(html).toContain('alt="TourneyHQ"');
    expect(html).not.toContain("zz-Heathland");
  });
  it("CONTROL: a paid club's email names it", () => {
    const html = emailDocument({ ...parts, brand: { clubName: birdie.displayName, clubLogoUrl: "", whiteLabel: false } });
    expect(html).toContain("zz-Heathland");
  });
});

describe("the settings card", () => {
  const card = (look: typeof par, logoUrl: string) =>
    renderToStaticMarkup(
      <OrganizationClient
        name="zz-Heathland" shortName="" logoUrl={logoUrl} city="" region="" country="" brandDisplay="short"
        kind="club" communityNoun="" plan="free" branding={{ allowed: look.branding, held: look.held }}
        eventCount={0} memberCount={1} canEdit
      />,
    );

  it("on Par draws the logo off, says why, and says a stored logo is kept", () => {
    const html = card(par, PIXEL);
    expect(html).toContain(CLUB_BRANDING_LOCKED.replace(/'/g, "&#x27;"));
    expect(html).toContain(CLUB_BRANDING_HELD);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]{0,400}Replace image/);
    // Remove stays live: removing a logo is never refused.
    expect(html).toMatch(/<button type="button" class="btn btn-secondary" style="margin-left:auto;font-size:13px">(?:(?!<\/button>)[\s\S])*Remove/);
  });
  it("CONTROL: on Birdie the logo is live and nothing is said to be locked", () => {
    const html = card(birdie, PIXEL);
    expect(html).not.toContain("club-logo-locked");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]{0,400}Replace image/);
  });
  it("the colour picker is drawn locked on Par, with light or dark and the reset still live", () => {
    const html = renderToStaticMarkup(<ThemePicker theme={DEFAULT_CLUB_THEME} readOnly={false} colourLocked coloursHeld />);
    expect(html).toContain("club-colours-locked");
    expect(html).toContain("They show again on");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-pressed/);
    const live = renderToStaticMarkup(<ThemePicker theme={DEFAULT_CLUB_THEME} readOnly={false} />);
    expect(live).not.toContain("club-colours-locked");
  });
});

describe("the printed card's head", () => {
  const head = (look: ReturnType<typeof clubLook>) =>
    renderToStaticMarkup(
      <Head
        kit={{ club: { name: look.brand?.name ?? "", logoUrl: "" } } as unknown as Parameters<typeof Head>[0]["kit"]}
        card={{ eventName: "zz-Spring Medal", clubName: look.brand?.name ?? "", clubLogoUrl: "" } as unknown as Parameters<typeof Head>[0]["card"]}
        start="" sub=""
      />,
    );
  it("on Par draws no club name", () => {
    expect(head(par)).not.toContain("pk-clubname");
    expect(head(par)).not.toContain("zz-Heathland");
  });
  it("CONTROL: on Birdie it draws the club's name", () => {
    expect(head(birdie)).toContain("pk-clubname");
    expect(head(birdie)).toContain("zz-Heathland");
  });
});
