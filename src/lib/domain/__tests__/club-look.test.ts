import { describe, it, expect } from "vitest";
import { clubLook, type ClubLookRow, type ClubPlanRow } from "@/lib/domain/club-look";
import { DEFAULT_CLUB_THEME } from "@/lib/themes";
import { clubLeads } from "@/components/OrgBrand";

/**
 * WHAT OF THE CLUB SHOWS, by plan (Ajay, 6 Dec 2026): Par shows NOTHING of the
 * club; Birdie and Eagle show its look with TourneyHQ alongside; Albatross with
 * a logo shows the club alone. One row, run across every plan.
 */
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const row: ClubLookRow = {
  id: "zz-org-heathland",
  name: "zz-Heathland",
  shortName: "",
  brandDisplay: "short",
  logoUrl: PIXEL,
  themeKey: "custom",
  themeHex: "#3a6ea5",
  themeSecondaryKey: "fairway",
  themeSecondaryHex: "",
  themeAppearance: "light",
};
const on = (plan: string, over: Partial<ClubPlanRow> = {}): ClubPlanRow => ({ plan, featureOverrides: "", planTermsApply: true, ...over });

describe("clubLook: Par shows nothing of the club", () => {
  const par = clubLook(row, on("free"));

  it("has no brand, no name, TourneyHQ's colours, and the club's light or dark kept", () => {
    expect(par.branding).toBe(false);
    expect(par.mode).toBe("tourneyhq");
    expect(par.brand).toBeNull();
    expect(par.displayName).toBe("");
    expect(par.attribution).toBe(true);
    expect({ ...par.theme, appearance: undefined }).toEqual({ ...DEFAULT_CLUB_THEME, appearance: undefined });
    expect(par.theme.appearance).toBe("light");
  });

  it("says what is kept but not shown, so the settings card can say so", () => {
    expect(par.held).toEqual({ logo: true, colour: true });
  });

  it("holds nothing when nothing is stored", () => {
    const bare = clubLook({ ...row, logoUrl: "", themeKey: DEFAULT_CLUB_THEME.accentKey, themeHex: "" , themeSecondaryKey: DEFAULT_CLUB_THEME.secondaryKey }, on("free"));
    expect(bare.held).toEqual({ logo: false, colour: false });
  });

  it("is not changed by a white-label override: a look that may not show cannot be white-labelled", () => {
    const l = clubLook(row, on("free", { featureOverrides: '{"whiteLabel":true}' }));
    expect(l.mode).toBe("tourneyhq");
    expect(l.brand).toBeNull();
  });
});

describe("clubLook: the paid plans", () => {
  it("Birdie and Eagle show the club with TourneyHQ alongside", () => {
    for (const plan of ["society", "club"]) {
      const l = clubLook(row, on(plan));
      expect(l.branding, plan).toBe(true);
      expect(l.mode, plan).toBe("signed");
      expect(l.brand?.name, plan).toBe("zz-Heathland");
      expect(l.brand?.logoUrl, plan).toMatch(/^\/api\/logo\/zz-org-heathland\?v=/);
      expect(l.theme.accentKey, plan).toBe("custom");
      expect(l.theme.accentHex, plan).toBe("#3a6ea5");
      expect(l.displayName, plan).toBe("zz-Heathland");
      expect(l.attribution, plan).toBe(true);
      expect(clubLeads(l.brand), plan).toBe(false);
    }
  });

  it("Albatross with a logo shows the club alone; without one it is still signed", () => {
    const alone = clubLook(row, on("enterprise"));
    expect(alone.mode).toBe("club");
    expect(alone.attribution).toBe(false);
    expect(clubLeads(alone.brand)).toBe(true);
    const noLogo = clubLook({ ...row, logoUrl: "" }, on("enterprise"));
    expect(noLogo.mode).toBe("signed");
    expect(noLogo.attribution).toBe(true);
  });

  it("a paid club that set neither a name nor a logo is TourneyHQ alone, but keeps its colours", () => {
    const l = clubLook({ ...row, name: "", logoUrl: "" }, on("society"));
    expect(l.brand).toBeNull();
    expect(l.mode).toBe("tourneyhq");
    expect(l.theme.accentHex).toBe("#3a6ea5");
  });
});

describe("clubLook: exceptions and grandfathering", () => {
  it("an override gives Par its look, and takes it from Birdie", () => {
    expect(clubLook(row, on("free", { featureOverrides: '{"clubBranding":true}' })).brand?.name).toBe("zz-Heathland");
    expect(clubLook(row, on("society", { featureOverrides: '{"clubBranding":false}' })).brand).toBeNull();
  });

  it("a club that predates the terms keeps its look", () => {
    expect(clubLook(row, on("free", { planTermsApply: false })).brand?.name).toBe("zz-Heathland");
  });

  it("a club with no subscription row is grandfathered, exactly as organizationAllows treats it", () => {
    const l = clubLook(row, null);
    expect(l.branding).toBe(true);
    expect(l.brand?.name).toBe("zz-Heathland");
  });

  it("no organization at all is TourneyHQ's default", () => {
    const l = clubLook(null, null);
    expect(l.brand).toBeNull();
    expect(l.theme).toEqual(DEFAULT_CLUB_THEME);
    expect(l.displayName).toBe("");
  });

  it("the plan is a required argument", () => {
    // @ts-expect-error a look is always asked of a plan: leaving it out is a type error, never a default
    expect(() => clubLook(row)).not.toThrow();
  });
});
