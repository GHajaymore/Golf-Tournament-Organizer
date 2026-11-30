import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * HOME'S TWO SMALL GUARANTEES (R10a), on the dashboard's source: the page is a server component that needs a database, so
 * what it MOUNTS is pinned here by reading it, each with its control.
 *
 *   the stepper is the only progress   while `home` is shown the page mounts no `SetupChecklist` (the "Getting started" /
 *                                      "Still to set up" card). `OrgSetupChecklist` is the club's setup, not the event's.
 *   the tiles follow their rooms       every shortcut's address goes through `relocate` (B154 K2), and the preview is kept.
 */

const page = readSource("src/app/(app)/dashboard/page.tsx");

/** The JSX condition that guards the mount of `<name`: from the `{settingUp` that opens it to the mount itself. */
function guardBefore(source: string, name: string): string {
  const at = source.indexOf(`<${name}`);
  expect(at, `<${name} is not mounted`).toBeGreaterThan(-1);
  const from = source.lastIndexOf("{settingUp", at);
  expect(from, `<${name} has no settingUp guard`).toBeGreaterThan(-1);
  return source.slice(from, at);
}

describe("with Home shown the dashboard mounts no event checklist", () => {
  it("SetupChecklist is mounted once, behind `!shown.has(\"home\")`", () => {
    expect(page.split("<SetupChecklist").length - 1).toBe(1);
    expect(guardBefore(page, "SetupChecklist").replace(/\s+/g, " ")).toMatch(/!shown\.has\("home"\)/);
  });

  it("CONTROL: the check can fail (the same slice without the condition is refused)", () => {
    const without = page.replace('!shown.has("home") && ', "");
    expect(without).not.toBe(page);
    expect(guardBefore(without, "SetupChecklist").replace(/\s+/g, " ")).not.toMatch(/!shown\.has\("home"\)/);
  });

  it("the club's own setup card stays", () => {
    expect(page).toContain("<OrgSetupChecklist");
  });
});

describe("Home's guide words are ready for the day the registry takes them", () => {
  it("the written variant is well shaped, names Home, and replaces nothing", async () => {
    const { HOME_GUIDE_WRITTEN } = await import("@/lib/guide/redesign/home");
    const { guideShapeProblems } = await import("./guide-word-checks");
    expect(guideShapeProblems(HOME_GUIDE_WRITTEN.sections)).toEqual([]);
    expect(HOME_GUIDE_WRITTEN.screen).toBe("home");
    expect(HOME_GUIDE_WRITTEN.replaces).toEqual([]);
  });
});

describe("the shortcut tiles follow their rooms", () => {
  it("each tile's href goes through the one rule, and no tile is a bare `a.href`", () => {
    expect(page).toMatch(/relocate\(\{ href, role: session\.viewRole, screens: navScreens \}, shown\)/);
    expect(page).toContain("href={tileHref(a.href)}");
    expect(page).not.toMatch(/href=\{a\.href\}/);
  });

  it("the tile's label is still the sidebar's, from the tile's own address", () => {
    expect(page).toContain("{screenName(a.href)}");
  });
});
