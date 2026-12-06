import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * WHAT OF THE CLUB SHOWS HAS ONE READER: `clubLook` (`domain/club-look.ts`),
 * asked through `services/club-look.ts`. Ajay, 6 Dec 2026: Par shows nothing of
 * the club. That is only true while no screen fetches the club's logo, colour or
 * name around the resolver, so a SECOND reader is refused here, whatever it
 * looks like. Each allow-list entry carries its reason, and an entry that no
 * longer matches anything fails: an allowance nobody uses is how a list rots.
 */

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      walk(full, out);
    } else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const ROOT = process.cwd();
const FILES = walk(join(ROOT, "src")).map((f) => relative(ROOT, f).split("\\").join("/"));
const BODIES = new Map(FILES.map((f) => [f, readSource(f)]));

/** The brand columns selected from the database, or read off a loaded organization. */
export const BRAND_COLUMN_SELECT = /\b(logoUrl|themeKey|themeHex|themeSecondaryKey|themeSecondaryHex|brandDisplay|shortName)\s*:\s*true/;
export const BRAND_COLUMN_READ = /\.(organization|org)\??\.(logoUrl|themeKey|themeHex|themeSecondaryKey|themeSecondaryHex)\b/;
export const PLAN_FLAG_READ = /\.features\.(whiteLabel|clubBranding)\b/;
export const NAME_LINES = /\b(brandLines|brandMonogram)\(/;
export const NAME_BESIDE_LOOK = /organization:\s*\{\s*select:\s*\{[^}]*\bname:\s*true/;

const ALLOW_COLUMNS: Record<string, string> = {
  "src/lib/services/club-look.ts": "the one select",
  "src/app/actions/organization.ts": "the doors read the current stored values to tell an addition from a rename",
  "src/app/api/logo/[org]/route.ts": "serves the stored bytes, but only after asking clubLookForOrganization",
  "src/app/(app)/dashboard/page.tsx": "the setup checklist nudge, asked only when look.branding",
  "src/app/(app)/event/page.tsx": "the setup checklist nudge, asked only when look.branding",
  "src/app/(app)/money/page.tsx": "staff copy about the club's own record: shortName",
  "src/app/(app)/prizes/page.tsx": "staff copy about the club's own record: shortName",
  "src/app/(app)/roster/page.tsx": "staff copy about the club's own record: shortName",
};

const ALLOW_PLAN_FLAGS: Record<string, string> = {
  "src/lib/plans.ts": "where the tiers are written",
};

const ALLOW_NAME_LINES: Record<string, string> = {
  "src/lib/brand.ts": "defines them",
  "src/lib/domain/club-look.ts": "the resolver",
  "src/components/OrganizationClient.tsx": "the settings card's own preview of the header",
};

/** The player and public files that must never fetch the club's name beside the look. */
const PLAYER_AND_PUBLIC = (f: string) =>
  /^src\/app\/(\(player\)|live|play|register|choose)\//.test(f) ||
  /^src\/components\/(PublicBoard|PlayClient|ScorecardTable|PlayerCard)\.tsx$/.test(f) ||
  f.startsWith("src/components/print/") ||
  /^src\/lib\/services\/(registration|my-season|live-board|print-kit|event-report|final-report|email-brand)\.ts$/.test(f);

const outside = (pattern: RegExp, allowed: Record<string, string>, only = (_f: string) => true) =>
  FILES.filter((f) => only(f) && pattern.test(BODIES.get(f)!) && !(f in allowed) && !f.startsWith("src/lib/landing/"));

describe("the club's look has one reader", () => {
  it("has files to search at all", () => {
    // The control: a sweep over an empty list passes everything.
    expect(FILES.length).toBeGreaterThan(200);
  });

  it("a. the brand columns are read only by the resolver's select, the doors and the settings", () => {
    const strays = FILES.filter(
      (f) => (BRAND_COLUMN_SELECT.test(BODIES.get(f)!) || BRAND_COLUMN_READ.test(BODIES.get(f)!)) && !(f in ALLOW_COLUMNS),
    ).filter((f) => !f.startsWith("src/lib/landing/"));
    expect(strays, `${strays.join(", ")} read the club's logo, colour or name around clubLook. Ask clubLookForEvent / clubLookForOrganization instead, or add the file to ALLOW_COLUMNS with the reason it is not a display.`).toEqual([]);
  });

  it("a. the logo's own address asks the resolver first", () => {
    expect(BODIES.get("src/app/api/logo/[org]/route.ts")).toMatch(/clubLookForOrganization/);
  });

  it("b. the plan flags are read nowhere but plans.ts and the landing offer", () => {
    expect(outside(PLAN_FLAG_READ, ALLOW_PLAN_FLAGS)).toEqual([]);
  });

  it("c. the name lines have one caller", () => {
    expect(outside(NAME_LINES, ALLOW_NAME_LINES)).toEqual([]);
  });

  it("d. a player or public file never fetches the club's name around the resolver", () => {
    const strays = FILES.filter((f) => PLAYER_AND_PUBLIC(f) && NAME_BESIDE_LOOK.test(BODIES.get(f)!));
    expect(strays, `${strays.join(", ")} select the organization's name. Use clubLook(...).displayName: Par shows nothing of the club.`).toEqual([]);
  });

  it("no allow-list entry is stale", () => {
    for (const f of Object.keys(ALLOW_COLUMNS)) {
      const body = BODIES.get(f);
      expect(body, `${f} is on ALLOW_COLUMNS but is not a source file`).toBeTruthy();
      expect(BRAND_COLUMN_SELECT.test(body!) || BRAND_COLUMN_READ.test(body!) || /clubLookForOrganization/.test(body!), `${f} no longer reads a brand column: take it off ALLOW_COLUMNS`).toBe(true);
    }
    for (const f of Object.keys(ALLOW_NAME_LINES)) {
      expect(NAME_LINES.test(BODIES.get(f) ?? ""), `${f} no longer calls the name lines`).toBe(true);
    }
  });

  describe("controls: each pattern matches its planted string and not its near miss", () => {
    it("brand column select and read", () => {
      expect(BRAND_COLUMN_SELECT.test("select: { logoUrl: true }")).toBe(true);
      expect(BRAND_COLUMN_SELECT.test("select: { logoUrls: true }")).toBe(false);
      expect(BRAND_COLUMN_READ.test("const x = event.organization.logoUrl")).toBe(true);
      expect(BRAND_COLUMN_READ.test("const x = event.organization.name")).toBe(false);
    });
    it("plan flags", () => {
      expect(PLAN_FLAG_READ.test("planFor(k).features.whiteLabel")).toBe(true);
      expect(PLAN_FLAG_READ.test("planFor(k).features.honours")).toBe(false);
    });
    it("name lines", () => {
      expect(NAME_LINES.test("brandLines(a, b, c)")).toBe(true);
      expect(NAME_LINES.test("const brandLinesOf = 1")).toBe(false);
    });
    it("name beside the look", () => {
      expect(NAME_BESIDE_LOOK.test("organization: { select: { name: true, locale: true } }")).toBe(true);
      expect(NAME_BESIDE_LOOK.test("organization: { select: { locale: true } }, name: true")).toBe(false);
    });
  });
});
