import { describe, it, expect, vi } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";

/**
 * THE ERROR SCREEN LEADS SOMEWHERE (gpl row 9).
 *
 * Its second button was a link to `/`, the marketing page. A player on the 9th
 * whose card screen failed was one press from a sales page. The way back is now
 * chosen from the path alone; it needs no session and never builds a
 * destination from the failing URL, so it cannot name a tournament the viewer
 * cannot see.
 */
let currentPath = "/";
vi.mock("next/navigation", () => ({ usePathname: () => currentPath }));

import ErrorPage, { ErrorScreen, WAY_BACK_TABLE } from "@/app/error";

function render(path: string, digest: string | null = "zz-digest-4821") {
  currentPath = path;
  const error = Object.assign(new Error("relation zz_member does not exist (Ann Zzwalk)"), { digest: digest ?? undefined });
  return renderToStaticMarkup(createElement(ErrorPage, { error, reset: () => {} }));
}

/** The second button: the one link on the page. */
function link(html: string): { href: string; text: string } {
  const m = html.match(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/);
  if (!m) throw new Error("no way back on the screen");
  return { href: m[1], text: m[2].replace(/&#x27;|&rsquo;/g, "'") };
}

describe("the error screen's way back", () => {
  it("under /me it goes back to my golf, not the marketing page", () => {
    expect(link(render("/me/rounds/zz-round"))).toEqual({ href: "/me", text: "Back to my golf" });
  });

  it("in the console it goes back to the dashboard", () => {
    expect(link(render("/event/zz-event/money"))).toEqual({ href: "/dashboard", text: "Back to the dashboard" });
    expect(link(render("/dashboard"))).toEqual({ href: "/dashboard", text: "Back to the dashboard" });
  });

  it("on a round-code or public route it goes to that route's own root", () => {
    expect(link(render("/play/board")).href).toBe("/play");
    expect(link(render("/register/zz-token")).href).toBe("/register");
    expect(link(render("/p")).href).toBe("/p");
    expect(link(render("/live/zz-token")).href).toBe("/play");
  });

  it("the casual set-up and the other doors never lead to the marketing page", () => {
    expect(link(render("/match/new"))).toEqual({ href: "/me", text: "Back to my golf" });
    expect(link(render("/account")).href).toBe("/me");
    for (const p of ["/owner", "/new", "/start", "/choose"]) expect(link(render(p)).href).toBe("/dashboard");
    expect(link(render("/live/zz-token")).text).toBe("Enter a round code");
  });

  it("anywhere else it stays the home page, and /pricing is not claimed by /p", () => {
    expect(link(render("/pricing")).href).toBe("/");
    expect(link(render("/")).href).toBe("/");
  });

  it("leaks nothing from the failing address", () => {
    const html = render("/live/zz-secret-token-9");
    expect(html).not.toContain("zz-secret-token-9");
    expect(html).not.toContain("zz_member");
    expect(html).not.toContain("Zzwalk");
    expect(html).toContain("zz-digest-4821");
  });

  it("tells a player to tell their organizer, and gives an organizer a Copy button", () => {
    const player = render("/me");
    expect(player).toContain("tell your organizer");
    expect(player).not.toContain("Copy reference");
    const organizer = render("/dashboard");
    expect(organizer).toContain("Copy reference");
    expect(organizer).toContain('role="status"');
  });

  it("promises a reference only when one is drawn: a client-side error has no digest", () => {
    for (const path of ["/me", "/dashboard", "/live/zz-token"]) {
      const without = render(path, null);
      expect(without, path).not.toMatch(/reference/i);
      expect(without, path).not.toContain("Copy reference");
    }
    expect(render("/me", null)).toContain("If it keeps happening, tell your organizer.");
    expect(render("/dashboard", null)).toContain("If it keeps happening, tell us what you were doing.");
    // And with one, both the sentence and the reference are there.
    expect(render("/me")).toContain("the reference below");
    expect(render("/me")).toContain("Reference:");
    expect(render("/dashboard")).toContain("the reference below");
  });

  it("every prefix and destination in the table is a route on disk", () => {
    const app = join(process.cwd(), "src", "app");
    const roots = [app, join(app, "(app)"), join(app, "(player)")];
    const exists = (route: string) => {
      const first = route.split("/").filter(Boolean)[0] ?? "";
      return roots.some((r) => existsSync(join(r, first)) && readdirSync(join(r, first)).length > 0);
    };
    expect(WAY_BACK_TABLE.length).toBeGreaterThan(5);
    for (const row of WAY_BACK_TABLE) {
      expect(exists(row.prefix), `prefix ${row.prefix} is not a route`).toBe(true);
      expect(exists(row.href), `href ${row.href} is not a route`).toBe(true);
    }
  });
});

describe("the error screen's type and focus", () => {
  const src = readSource("src", "app", "error.tsx");
  it("no text under 13px, muted by the token never by opacity", () => {
    const sizes = [...src.matchAll(/fontSize:\s*([\d.]+)/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    for (const s of sizes) expect(s).toBeGreaterThanOrEqual(13);
    expect(src).not.toMatch(/opacity/);
  });
  it("focus lands on the heading, and each face has one filled primary: Try again, or Reload when another event is open", () => {
    expect(src).toContain("headingRef.current?.focus()");
    const at = src.indexOf("function OtherEventOpenNow(");
    expect(at).toBeGreaterThan(0);
    expect(src).toContain("{otherEvent ? <OtherEventOpenNow /> : (");
    expect(src.slice(0, at).match(/btn-primary/g)).toHaveLength(1);
    expect(src.slice(at).match(/btn-primary/g)).toHaveLength(1);
  });
  it("never uses the forbidden words", () => {
    expect(src).not.toMatch(/\bclosed\b/i);
    expect(src).not.toMatch(/\bAI\b/);
  });
});

describe("the error screen stands on the club's ground where the club's ground is known", () => {
  const root = readSource("src", "app", "error.tsx");
  const nested = [
    ["(app)", "club-theme"],
    ["(player)", "player-theme"],
  ] as const;

  it("the console and the player side each have a boundary of their own that draws the screen inside the layout", () => {
    for (const [group, wrapper] of nested) {
      const src = readSource("src", "app", group, "error.tsx");
      expect(src, `${group}/error.tsx must be a client component`).toMatch(/^\s*"use client"/);
      expect(src).toContain("<ErrorScreen");
      expect(src, "inside the layout, which already has its <main>").toMatch(/\binside\b/);
      const layout = readSource("src", "app", group, "layout.tsx");
      expect(layout, `${group}/layout.tsx must keep the wrapper ${wrapper}`).toContain(`id="${wrapper}"`);
    }
  });

  it("the error path reads nothing: no database, no theme lookup, no hard-coded colour", () => {
    for (const src of [root, ...nested.map(([g]) => readSource("src", "app", g, "error.tsx"))]) {
      expect(src).not.toMatch(/prisma|themeForEvent|brandForEvent|getSession|cookies\(|headers\(|@\/lib\/services/);
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src).not.toMatch(/\b(?:rgb|hsl)a?\(/);
    }
  });

  it("drawn inside a layout it is a div, so the page keeps the one <main>; at the root it is the <main>", () => {
    const err = Object.assign(new Error("x"), { digest: "zz-1" });
    currentPath = "/me";
    expect(renderToStaticMarkup(createElement(ErrorScreen, { error: err, reset: () => {}, inside: true }))).not.toContain("<main");
    expect(renderToStaticMarkup(createElement(ErrorScreen, { error: err, reset: () => {} }))).toContain("<main");
  });
});
