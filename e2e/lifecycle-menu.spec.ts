import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { addDays } from "../src/lib/domain/round-dates";
import { mergesShown, relocate } from "../src/lib/domain/console-merges";

/**
 * THE MENU FOLLOWS THE LIFECYCLE, OPENED AS AN ORGANIZER OPENS IT (the console structure review,
 * 9 Nov; step 2). On for good since 10 Dec 2026: there is no switch, and no other menu.
 *
 * The organizer of a two-day medal opens the console and the menu is read off the screen:
 *
 *   the stops       four stops in the stepper's order and words — Set up · Tee times · Play · Results —
 *                   under "Event"; the stop it marks is the one the stepper marks
 *   plain links     every link the menu and the phone's tabs draw is plain (no preview query)
 *   every door      every address the menu offers OPENS (200, no bounce) — asked of the server for each,
 *                   pressed for the ones that sit beneath another entry; with the rooms still "building"
 *                   shown (`?stepper=1&build=1`), every door is still one press away (`relocate()`)
 *
 * A knockout's second stop reads "Draw", with its Bracket beneath Tee times & draw.
 *
 * On a phone the menu is the drawer behind "Menu"; the same checks are made there. On the club's
 * clock (`clubToday(zone)`; the club takes `E2E_TZ` when a run sets it).
 *
 * WHAT IT CANNOT SEE: one shape at a time. Every role, shape, setting and family is held to "nothing
 * lost" by `nav-lifecycle.test.ts`. Nothing is saved here, so no service worker is in play.
 * Memory: one context, one page, light.
 */

const ZONE = process.env.E2E_TZ || "America/New_York";

/** The menu on this screen size: the sidebar, or the phone's drawer (opened). */
async function menuOf(page: Page): Promise<Locator> {
  // "Open menu", exactly: the drawer's own "Close menu" would match a looser name (money-nav.spec.ts).
  const opener = page.getByRole("button", { name: "Open menu" });
  if (await opener.isVisible().catch(() => false)) {
    await opener.click();
    const drawer = page.locator(".m-drawer");
    await expect(drawer).toBeVisible();
    // The drawer slides in over 220ms (`drawer-in`); a press inside that window lands on the backdrop.
    await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
    return drawer;
  }
  const side = page.locator("aside.app-sidebar nav");
  await expect(side).toBeVisible();
  return side;
}

/** Every address the menu's entries open, as written (the console's own screens only). */
async function linksOf(menu: Locator): Promise<string[]> {
  return menu.locator("a.side-link").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
}

/** The desktop frame of a new-look room (RD-15): its bar and its rail together hold what the menu holds. Not drawn on a phone. */
const FRAME = ".sh-frame";

const plain = (href: string) => href.replace(/&build=1/, "").replace(/[?&]stepper=1/, "");

async function noSidewaysScroll(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${where} scrolls sideways`).toBeLessThanOrEqual(0);
}

test("the menu is the stepper's four stops, every link plain, and every door it offers opens", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "menu",
    event: { dates: "A two-day medal", startOn: addDays(today, 1), endOn: addDays(today, 2) },
    rounds: [
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 1) },
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 2) },
    ],
  });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    // Four stops, the stepper's, in its order — under "Event".
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.locator(".card-kicker", { hasText: "Tournament status" }), "the dashboard did not draw its Tournament status card").toBeVisible();
    const stepper = page.getByRole("region", { name: "Where this tournament is" });
    await expect(stepper).toBeVisible();
    let menu = await menuOf(page);
    const stops = menu.locator("[data-nav-stop]");
    await expect(stops).toHaveCount(4);
    expect(await stops.evaluateAll((els) => els.map((e) => e.getAttribute("data-nav-stop")))).toEqual(["setup", "draw", "day", "after"]);
    for (const [i, word] of ["Set up", "Tee times", "Play", "Results"].entries()) {
      await expect(stops.nth(i).locator("[data-nav-heading]"), `stop ${i + 1}`).toContainText(new RegExp(`^${word}`, "i"));
    }
    await expect(menu.locator("[data-nav-scope]")).toHaveText(/^this event$/i);
    // S2 (docs/navigation.md, "the track in three groups"): the stepper draws Set up · Play · Finish; the menu's four stops are the
    // same stops regrouped (`menuPhaseOf`), so the stop the stepper marks is under the menu stop that holds it.
    await expect(stepper.locator(".ls-phase-title")).toHaveText(["Set up", "Play", "Finish"]);
    // Setting up, no tee times saved yet: they hold nothing (A4, the Golf Product Lead, 10 Dec 2026), so Tee times & draw reads Done
    // and the Now is Launch, the last Set up stop, which the menu files under Set up.
    await expect(stepper.locator('[aria-current="step"]')).toContainText("Publish to players");
    await expect(stepper.locator('[data-group="setup"] li.ls-stop').filter({ hasText: "Tee times & draw" })).toHaveAttribute("data-state", "done");
    await expect(menu.locator('[data-nav-stop] > [aria-current="step"]')).toHaveCount(1);
    await expect(menu.locator('[data-nav-stop="setup"] > [aria-current="step"]')).toContainText(/set up/i);

    // The decided entries, and what is grouped beneath them.
    for (const entry of ["Home", "Messages", "Event details", "Rounds & formats", "Entries", "Prizes & side games", "Tee times & draw", "Score entry", "Leaderboard", "Results", "Winners & money", "Events", "Members", "Courses", "Seasons & honours", "Club settings", "Guide & rules"]) {
      await expect(menu.getByRole("link", { name: entry, exact: true }), `the menu has no "${entry}"`).toBeVisible();
    }
    for (const beneath of ["Announcements", "Flights", "Print kit", "Side games", "Member history", "Staff & helpers", "How TourneyHQ works", "Rules reference"]) {
      await expect(menu.getByRole("link", { name: beneath, exact: true }), `"${beneath}" is not in the menu`).toBeVisible();
    }

    // PLAIN LINKS: one version, so no link carries a preview query…
    const after = await linksOf(menu);
    expect(after.length, "the menu was not read").toBeGreaterThan(15);
    expect(after.filter((h) => h.includes("stepper")), "a link carries the preview query").toEqual([]);
    // …and fewer doors do it: the grouped screens sit beneath an entry (marked so by the drawing itself,
    // not inferred from an icon), and the two kinds add up to every link drawn.
    const topLevel = await menu.locator("a.side-link:not([data-nav-beneath])").count();
    const beneathCount = await menu.locator("a.side-link[data-nav-beneath]").count();
    expect(beneathCount, "nothing was grouped beneath an entry").toBeGreaterThan(0);
    expect(topLevel + beneathCount).toBe(after.length);
    expect(topLevel).toBeLessThanOrEqual(18);
    // On a phone the tabs are plain too, and the first is Home (A5).
    const tabs = page.locator("nav.m-tabbar a.m-tab");
    if (await tabs.first().isVisible().catch(() => false)) {
      const tabHrefs = await tabs.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
      expect(tabHrefs.length, "the phone has no tabs").toBeGreaterThan(0);
      expect(tabHrefs.filter((h) => h.includes("stepper")), "a tab carries the preview query").toEqual([]);
      await expect(tabs.first()).toContainText("Home");
    }
    await noSidewaysScroll(page, "the dashboard, menu open");

    // EVERY DOOR OPENS for this organizer: asked of the server (a bounce to another screen would answer 200 too, so the
    // address it lands on is read as well). R0 builds no redirect, so with the redesign's screens shown (`&build=1` while
    // they are building) an address still opens its own screen.
    const doors = [...new Set(after.map((h) => h.split("#")[0]))];
    for (const href of doors) {
      const off = await page.request.get(href);
      expect(off.status(), `${href} did not open`).toBe(200);
      expect(new URL(off.url()).pathname, `${href} bounced to the sign-in or the chooser`).not.toMatch(/^\/(sign-in|login|choose)/);
      for (const query of ["stepper=1", "stepper=1&build=1"]) {
        const on = await page.request.get(`${href}${href.includes("?") ? "&" : "?"}${query}`);
        const landed = new URL(on.url()).pathname;
        expect(on.status(), `${href}?${query} did not open`).toBe(200);
        expect(landed, `${href} lands somewhere else with ?${query}`).toBe(new URL(off.url()).pathname);
        expect(landed, `${href} bounced to the sign-in or the chooser`).not.toMatch(/^\/(sign-in|login|choose)/);
      }
    }
    // The old preview's query alone shows no new screen, so no door moves.
    expect(mergesShown("?stepper=1", { owner: false }).size, "a redesigned screen shows without &build=1").toBe(0);

    // THE REDESIGN'S MENU (`&build=1`): every old door is still one press away, where `relocate()` sends it.
    const building = mergesShown("?stepper=1&build=1", { owner: false });
    await page.goto("/dashboard?stepper=1&build=1");
    menu = await menuOf(page);
    const inFrame = await page.locator(FRAME).first().isVisible();
    const doorsShown = inFrame ? await page.locator(`${FRAME} a`).evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")) : await linksOf(menu);
    expect(doorsShown.length, "the redesign's menu was not read").toBeGreaterThan(12);
    const buildPaths = new Set(doorsShown.map((h) => new URL(h, "http://zz.invalid").pathname));
    const unreached = doors.filter((h) => !buildPaths.has(new URL(relocate({ href: h, role: "admin" }, building), "http://zz.invalid").pathname));
    expect(unreached, "old doors the redesign's menu does not reach").toEqual([]);
    // The event's helpers are "Helpers" beneath Club settings, one press, opening Club settings' Staff & access.
    const helpers = menu.getByRole("link", { name: "Helpers", exact: true });
    await expect(helpers).toBeVisible();
    await expect(menu.getByRole("link", { name: "Staff & helpers", exact: true })).toHaveCount(0);
    // On a phone it sits beneath Club settings; in the desktop rail it is one of the event's own rooms.
    if (!inFrame) await expect(helpers).toHaveAttribute("data-nav-beneath", "");
    expect(plain((await helpers.getAttribute("href")) ?? "")).toBe(relocate({ href: "/access", role: "admin" }, building));
    expect(relocate({ href: "/access", role: "admin" }, building)).toBe("/organization#access");
    await helpers.click();
    await expect(page).toHaveURL(/\/organization\?stepper=1&build=1#access$/);
    // Back to the console as shipped, drawn afresh: the console's layout is not drawn again on a client press, so the menu
    // above (`&build=1`, where Print kit is retired into Tee times & draw) would otherwise still be the one on screen.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    menu = await menuOf(page);

    // PRESSED: a screen that sits beneath another entry opens, is marked as here, and its address is plain.
    await menu.getByRole("link", { name: "Flights", exact: true }).click();
    await expect(page).toHaveURL(/\/grouping$/);
    await expect(page.getByRole("region", { name: "Where this tournament is" })).toBeVisible();
    menu = await menuOf(page);
    await expect(menu.locator("[data-nav-stop]")).toHaveCount(4);
    await expect(menu.locator('a.side-link[aria-current="page"]')).toHaveText("Flights");
    await menu.getByRole("link", { name: "Print kit", exact: true }).click();
    await expect(page).toHaveURL(/\/print$/);
    menu = await menuOf(page);
    // The money room's door carries its ruled name and opens today's room, the payout.
    await menu.getByRole("link", { name: "Winners & money", exact: true }).click();
    await expect(page).toHaveURL(/\/prizes$/);
    menu = await menuOf(page);
    // One door to the field (S6a): Entries, with Flights beneath it, carries the one mark.
    await menu.getByRole("link", { name: "Entries", exact: true }).click();
    await expect(page).toHaveURL(/\/registration$/);
    menu = await menuOf(page);
    await expect(menu.locator('a.side-link[aria-current="page"]')).toHaveText("Entries");

    // LAUNCHED, the tee sheet not out: the owed sheet is Round 1's job (docs/navigation.md, "Upcoming"), so the stepper's Now is
    // Round 1 and the menu's one mark moves to the Play stop; Tee times & draw reads Not used once published.
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.getByRole("region", { name: "Where this tournament is" }).locator('[aria-current="step"]')).toContainText("Round 1");
    menu = await menuOf(page);
    await expect(menu.locator('[data-nav-stop] > [aria-current="step"]')).toHaveCount(1);
    await expect(menu.locator('[data-nav-stop="day"] > [aria-current="step"]')).toHaveCount(1);
    await expect(menu.locator('[data-nav-stop="draw"] > [aria-current="step"]')).toHaveCount(0);

    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("a knockout's second stop reads Draw, with its bracket beneath Tee times & draw", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "menu-ko",
    // A knockout as the app makes one (status-knockout.spec.ts): its shape and its one bracket, not only its round.
    event: { dates: "A knockout", startOn: addDays(today, 3), endOn: addDays(today, 3), shape: "knockout", qualifyMode: "overall", qualifyOverall: 8, bracketMode: "single" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: addDays(today, 3) }],
    players: 8,
  });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    const stepper = page.getByRole("region", { name: "Where this tournament is" });
    await expect(stepper.locator(".ls-phase-title")).toHaveText(["Set up", "Play", "Finish"]); // the menu keeps four stops (below); the stepper draws three groups
    let menu = await menuOf(page);
    await expect(menu.locator('[data-nav-stop="draw"] [data-nav-heading]')).toContainText(/^draw/i);
    expect(await linksOf(menu), "a knockout's menu has no Bracket").toContain("/bracket");
    await menu.getByRole("link", { name: "Bracket", exact: true }).click();
    await expect(page).toHaveURL(/\/bracket$/);

    // THE REDESIGN'S MENU (`&build=1`), one press, opening the board's Bracket view (`relocate()`). Where the desktop frame is drawn
    // (RD-15) the rail has ONE Bracket, and it is the knockout's own draw stop under Set up. Where it is not, the sidebar's menu keeps
    // the Bracket beneath Leaderboard in the Play stop, not beneath Tee times & draw.
    const building = mergesShown("?stepper=1&build=1", { owner: false });
    await page.goto("/dashboard?stepper=1&build=1");
    menu = await menuOf(page);
    const inFrame = await page.locator(FRAME).first().isVisible();
    const bracket = inFrame
      ? menu.locator('[data-group="setup"]').getByRole("link", { name: "Bracket", exact: true })
      : menu.locator('[data-nav-stop="day"]').getByRole("link", { name: "Bracket", exact: true });
    await expect(bracket).toBeVisible();
    if (inFrame) await expect(menu.getByRole("link", { name: "Bracket", exact: true }), "the rail draws more than one Bracket").toHaveCount(1);
    else await expect(menu.locator('[data-nav-stop="draw"]').getByRole("link", { name: "Bracket", exact: true })).toHaveCount(0);
    expect(plain((await bracket.getAttribute("href")) ?? "")).toBe(relocate({ href: "/bracket", role: "admin" }, building));
    expect(relocate({ href: "/bracket", role: "admin" }, building)).toBe("/leaderboard?view=bracket");
    await bracket.click();
    await expect(page).toHaveURL(/\/leaderboard\?view=bracket&stepper=1&build=1$/);

    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
