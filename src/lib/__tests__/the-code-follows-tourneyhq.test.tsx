import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OrgBrand, codeShows, type Brand } from "@/components/OrgBrand";
import { TourneyHQCodeButton } from "@/components/TourneyHQCodeButton";
import { readSource } from "./source";

/**
 * TOURNEYHQ'S CODE FOLLOWS TOURNEYHQ'S NAME (2026-12-06).
 *
 * The button after the lockup opens the code, and it is there exactly where "TourneyHQ" is: never where a white-label
 * club has put its own logo in TourneyHQ's place (Albatross with a logo), where there is no "Powered by" to follow.
 */
const BUTTON = "Show TourneyHQ&#x27;s code";
const html = (brand: Brand | null | undefined, code?: boolean) =>
  renderToStaticMarkup(createElement(OrgBrand, { brand, ...(code === undefined ? {} : { code }) }));

const club = (over: Partial<Brand> = {}): Brand => ({ name: "zz-Heathland Golf Society", logoUrl: "", showAttribution: true, ...over });

describe("the code button", () => {
  it("is drawn for a free (Par) club that shows nothing of its own", () => {
    expect(html(null)).toContain(BUTTON);
    expect(html(undefined)).toContain(BUTTON);
  });

  it("is drawn for a signed club (its look with TourneyHQ alongside), with a logo or without", () => {
    expect(html(club())).toContain(BUTTON);
    expect(html(club({ logoUrl: "/api/logo/zz?v=1" }))).toContain(BUTTON);
  });

  it("is drawn for a white-label club WITHOUT a logo: TourneyHQ still leads there", () => {
    expect(html(club({ showAttribution: false }))).toContain(BUTTON);
  });

  it("is NEVER drawn where the club's own logo leads (white-label with a logo)", () => {
    const own = club({ showAttribution: false, logoUrl: "/api/logo/zz?v=1" });
    expect(codeShows(own)).toBe(false);
    expect(html(own)).not.toContain(BUTTON);
    expect(html(own)).not.toContain("data-tourneyhq-code-button");
  });

  it("is left off where asked (the clubhouse TV: nobody taps it)", () => {
    expect(html(null, false)).not.toContain(BUTTON);
    expect(html(club(), false)).not.toContain(BUTTON);
  });

  it("CONTROL: the button is a button with its label, found by the same check that finds its absence", () => {
    const markup = html(null);
    expect(markup).toMatch(/<button[^>]*aria-label="Show TourneyHQ&#x27;s code"/);
    expect(markup).toContain("data-tourneyhq-code-button");
  });

  it("opens nothing until pressed: no code is drawn into the page, and the encoder is loaded on open", () => {
    expect(html(null)).not.toContain("data-tourneyhq-code=");
    const src = readSource("src/components/TourneyHQCodeButton.tsx");
    expect(src).toMatch(/import\(\s*["']qrcode-generator["']\s*\)/);
    expect(src).not.toMatch(/from\s+["']qrcode-generator["']/);
  });

  it("the organizer's console never draws it: Sidebar and MobileTabBar switch it off, on every plan", () => {
    for (const f of ["src/components/Sidebar.tsx", "src/components/MobileTabBar.tsx"]) {
      expect(readSource(f), f).toMatch(/<OrgBrand[^>]*code={false}/);
    }
    // CONTROL: the player layout and the public board do not switch it off.
    expect(readSource("src/app/(player)/layout.tsx")).not.toMatch(/<OrgBrand[^>]*code={false}/);
  });

  it("the console's foot says Powered by TourneyHQ in quiet words, and only where TourneyHQ's name stands", () => {
    const side = readSource("src/components/Sidebar.tsx");
    expect(side).toContain("codeShows(brand) && <TourneyHQCodeButton line />");
    const markup = renderToStaticMarkup(createElement(TourneyHQCodeButton, { line: true }));
    expect(markup).toContain("Powered by TourneyHQ");
    // Not named like the glyph's button: the organizer's console has no element called "Show TourneyHQ's code".
    expect(markup).not.toContain(BUTTON);
    expect(markup).not.toContain("<svg");
  });

  it("the public board hides it on the clubhouse screen only", () => {
    const board = readSource("src/components/PublicBoard.tsx");
    expect(board).toMatch(/<OrgBrand[^>]*code=\{!clubhouse\}/);
  });
});

describe("the player header keeps the code button clear of the controls", () => {
  const layout = readSource("src/app/(player)/layout.tsx");
  it("wraps the controls under the brand instead of letting them slide over the button", () => {
    expect(layout).toMatch(/flexWrap: "wrap"/);
    // The brand side holds at least the lockup and the 48 px button, and does not shrink below it.
    expect(layout).toMatch(/data-player-header-brand=""[^>]*minWidth: 184/);
    expect(layout).toMatch(/data-player-header-controls=""[^>]*marginLeft: "auto"/);
  });
});
