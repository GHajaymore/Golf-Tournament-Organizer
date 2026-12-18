import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { readSource } from "./source";

/**
 * "NO TOURNAMENTS YET" MUST LEAD SOMEWHERE (delight bar E5, no dead end).
 *
 * `/me/events` is a tab, so every new player lands on it, and a player whose
 * club has published nothing (or who has no club) used to read one sentence
 * and have nowhere to go. The empty card now says what lives here, what fills
 * it, and gives two secondary buttons: a casual round (the free tier) and how
 * this works. Neither is a sign-up door, so the sign-in hold has nothing to
 * hold; and no word here says "free" or names a plan.
 *
 * The page is an async server component with a database behind it, so this
 * reads its source (comments out, via `readSource`) rather than rendering it.
 */
const PAGE = "src/app/(player)/me/events/page.tsx";
const src = readSource(PAGE);
const empty = src.slice(src.indexOf("events.length === 0"), src.indexOf("<ClubEventsList"));

describe("the empty My events card", () => {
  it("is reading the empty branch — the control", () => {
    expect(empty).toContain("No tournaments yet");
    expect(empty).not.toContain("<ClubEventsList");
  });

  it("says what lives here and what fills it, for a club and for no club", () => {
    expect(empty).toMatch(/\$\{club\.name\}'s tournaments appear here once they are published/);
    expect(empty).toContain("A club's tournaments appear here once it adds you.");
  });

  it("offers a casual round and How this works, as secondary buttons that exist", () => {
    for (const [href, label, route] of [
      ["/match/new", "Play a casual round", "src/app/match/new/page.tsx"],
      ["/me/help", "How this works", "src/app/(player)/me/help/page.tsx"],
    ]) {
      expect(empty, `${href} link`).toContain(`href="${href}"`);
      expect(empty, `${label} label`).toContain(label);
      expect(existsSync(route), `${route} is on disk`).toBe(true);
    }
    expect(empty).not.toContain("btn-primary");
  });

  it("has ONE secondary button; How this works is a link with a 44px tap area", () => {
    expect(empty.match(/btn btn-secondary/g)).toHaveLength(1);
    const help = empty.slice(empty.indexOf('href="/me/help"'));
    expect(help.slice(0, help.indexOf("How this works"))).toMatch(/minHeight:\s*44/);
  });

  it("the header cluster wraps and the unread badge fits its type (320px)", () => {
    const layout = readSource("src/app/(player)/layout.tsx");
    // The HEADER wraps (320px); the control cluster never shrinks into its own
    // wrap, or the header grows a row at 375px and pushes the card under the tab bar.
    expect(layout).toMatch(/gap:\s*12,\s*flexWrap:\s*"wrap",\s*padding:/);
    expect(layout).toMatch(/flexShrink:\s*0,\s*marginLeft:\s*"auto"/);
    // Basis 0, never auto: a wrapping line is cut by each item's BASIS (clamped by its min-width), not by what
    // it could shrink to. "1 1 auto" took the club name's full length as the basis, so the controls wrapped to
    // a second row at 375 (+48px: a 36px button and the 12px gap) and "Finish my card" went under the tab bar.
    expect(layout).toMatch(/data-player-brand style=\{\{[^}]*flex:\s*"1 1 0"\s*\}\}/);
    // 216 only where the Back link is drawn; a tab root asks for the wordmark alone.
    expect(layout).toContain("[data-player-brand]{min-width:150px}[data-player-brand]:has(>a){min-width:216px}");
    expect(layout).toMatch(/minWidth:\s*20,\s*height:\s*20,\s*lineHeight:\s*"20px"/);
  });

  it("keeps each button 44px tall and lets the row wrap", () => {
    expect(empty).toMatch(/minHeight:\s*44/);
    expect(empty).toMatch(/flexWrap:\s*"wrap"/);
  });

  it("never names a plan or a price while sign-ins are held", () => {
    expect(empty).not.toMatch(/\bfree\b|\bplan\b|\bAI\b|\bclosed\b/i);
  });
});
