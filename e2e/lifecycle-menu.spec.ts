import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { addDays } from "../src/lib/domain/round-dates";
import { mergesShown, relocate } from "../src/lib/domain/console-merges";

/**
 * THE MENU FOLLOWS THE LIFECYCLE, OPENED AS AN ORGANIZER OPENS IT (the console structure review,
 * 9 Nov; step 2). Behind the stepper's switch: `?stepper=1` while it is off.
 *
 * The organizer of a two-day medal opens the console twice — as it is today, and with the preview —
 * and the two menus are read off the screen:
 *
 *   switch off      the menu as it was: no stops, no "Event", every link plain
 *   switch on       four stops in the stepper's order and words — Set up · Tee times · Play · Results —
 *                   under "Event"; the stop it marks is the one the stepper marks
 *   nothing lost    every address the old menu offered is offered by the new one, and every one of
 *                   them OPENS (200, no bounce) — asked of the server for each, pressed for the ones
 *                   that moved beneath another entry
 *   it stays on     a press in the menu keeps the preview: the next screen has the same menu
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

const plain = (href: string) => href.replace(/&build=1/, "").replace(/[?&]stepper=1/, "");

async function noSidewaysScroll(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${where} scrolls sideways`).toBeLessThanOrEqual(0);
}

test("with the switch on the menu is the stepper's four stops, and every old destination is still there and opens", async ({ browser, baseURL }, testInfo) => {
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

    // SWITCH OFF: the menu as it was.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.locator(".card-kicker", { hasText: "Tournament status" }), "the dashboard did not draw its Tournament status card").toBeVisible();
    let menu = await menuOf(page);
    await expect(menu.locator("[data-nav-stop]"), "the old menu has no stops").toHaveCount(0);
    await expect(menu.locator("[data-nav-scope]")).toHaveCount(0);
    const before = await linksOf(menu);
    expect(before.length, "the old menu was not read").toBeGreaterThan(15);
    expect(before.filter((h) => h.includes("stepper")), "the old menu's links are plain").toEqual([]);
    for (const old of ["Dashboard", "Tournament details", "Entries", "Tee sheet", "Reports & export"]) {
      await expect(menu.getByRole("link", { name: old, exact: true }), `the old menu lost "${old}"`).toBeVisible();
    }

    // SWITCH ON: four stops, the stepper's, in its order — under "Event".
    await page.goto("/dashboard?stepper=1");
    const stepper = page.getByRole("region", { name: "Where this tournament is" });
    await expect(stepper).toBeVisible();
    menu = await menuOf(page);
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
    // Setting up, nothing drawn yet: the Now is the first stop not done, the tee sheet, which the menu files under Tee times.
    await expect(stepper.locator('[aria-current="step"]')).toContainText("Tee times & draw");
    await expect(menu.locator('[data-nav-stop] > [aria-current="step"]')).toHaveCount(1);
    await expect(menu.locator('[data-nav-stop="draw"] > [aria-current="step"]')).toContainText(/tee times/i);

    // The decided entries, and what is grouped beneath them.
    for (const entry of ["Home", "Messages", "Event details", "Rounds & formats", "Entries", "Prizes & side games", "Tee times & draw", "Score entry", "Leaderboard", "Results", "Winners & money", "Events", "Members", "Courses", "Seasons & honours", "Club settings", "Guide & rules"]) {
      await expect(menu.getByRole("link", { name: entry, exact: true }), `the menu has no "${entry}"`).toBeVisible();
    }
    for (const beneath of ["Announcements", "Flights", "Print kit", "Side games", "Member history", "Staff & helpers", "How TourneyHQ works", "Rules reference"]) {
      await expect(menu.getByRole("link", { name: beneath, exact: true }), `"${beneath}" is not in the menu`).toBeVisible();
    }

    // NOTHING LOST: every address the old menu offered is offered now, every link keeps the preview…
    const after = await linksOf(menu);
    expect(after.filter((h) => !h.includes("stepper=1")), "a link that drops the preview").toEqual([]);
    const offered = new Set(after.map(plain));
    expect(before.filter((h) => !offered.has(h)), "screens the old menu reached and this one does not").toEqual([]);
    // …and fewer doors do it: the grouped screens sit beneath an entry (marked so by the drawing itself,
    // not inferred from an icon), and the two kinds add up to every link drawn.
    const topLevel = await menu.locator("a.side-link:not([data-nav-beneath])").count();
    const beneathCount = await menu.locator("a.side-link[data-nav-beneath]").count();
    expect(beneathCount, "nothing was grouped beneath an entry").toBeGreaterThan(0);
    expect(topLevel + beneathCount).toBe(after.length);
    expect(topLevel, "the menu did not get shorter").toBeLessThan(before.length);
    expect(topLevel).toBeLessThanOrEqual(18);
    // On a phone the three tabs keep the preview on too.
    const tabs = page.locator("nav.m-tabbar a.m-tab");
    if (await tabs.first().isVisible().catch(() => false)) {
      const tabHrefs = await tabs.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
      expect(tabHrefs.length, "the phone has no tabs").toBeGreaterThan(0);
      expect(tabHrefs.filter((h) => !h.includes("stepper=1")), "a tab that drops the preview").toEqual([]);
    }
    await noSidewaysScroll(page, "the dashboard, menu open");

    // …and every one of them OPENS for this organizer, on the screen it opened before: asked of the
    // server with the switch off and on (a bounce to another screen would answer 200 too, so the
    // address it lands on is read as well). R0 builds no redirect, so with the redesign's screens
    // shown (`&build=1` while they are building) an old address still opens its own screen.
    for (const href of before) {
      const off = await page.request.get(href);
      for (const query of ["stepper=1", "stepper=1&build=1"]) {
        const on = await page.request.get(`${href}?${query}`);
        const landed = new URL(on.url()).pathname;
        expect(on.status(), `${href}?${query} did not open`).toBe(200);
        expect(landed, `${href} lands somewhere else with ?${query}`).toBe(new URL(off.url()).pathname);
        expect(landed, `${href} bounced to the sign-in or the chooser`).not.toMatch(/^\/(sign-in|login|choose)/);
      }
    }
    // As shipped the preview's query alone shows no new screen, so no door moves.
    expect(mergesShown("?stepper=1", { owner: false }).size, "a redesigned screen shows without &build=1").toBe(0);

    // THE REDESIGN'S MENU (`&build=1`): every old door is still one press away, where `relocate()` sends it.
    const building = mergesShown("?stepper=1&build=1", { owner: false });
    await page.goto("/dashboard?stepper=1&build=1");
    menu = await menuOf(page);
    const buildPaths = new Set((await linksOf(menu)).map((h) => new URL(h, "http://zz.invalid").pathname));
    const unreached = before.filter((h) => !buildPaths.has(new URL(relocate({ href: h, role: "admin" }, building), "http://zz.invalid").pathname));
    expect(unreached, "old doors the redesign's menu does not reach").toEqual([]);
    // The event's helpers are "Helpers" beneath Club settings, one press, opening Club settings' Staff & access.
    const helpers = menu.getByRole("link", { name: "Helpers", exact: true });
    await expect(helpers).toBeVisible();
    await expect(menu.getByRole("link", { name: "Staff & helpers", exact: true })).toHaveCount(0);
    await expect(helpers).toHaveAttribute("data-nav-beneath", "");
    expect(plain((await helpers.getAttribute("href")) ?? "")).toBe(relocate({ href: "/access", role: "admin" }, building));
    expect(relocate({ href: "/access", role: "admin" }, building)).toBe("/organization#access");
    await helpers.click();
    await expect(page).toHaveURL(/\/organization\?stepper=1&build=1#access$/);
    // Back to the step 2 preview, drawn afresh: the console's layout is not drawn again on a client
    // press, so the menu above (`&build=1`, where Print kit is retired into Tee times & draw) would
    // otherwise still be the one on screen.
    await page.goto("/dashboard?stepper=1");
    menu = await menuOf(page);

    // PRESSED: a screen that moved beneath another entry opens, is marked as here, and the preview stays on.
    await menu.getByRole("link", { name: "Flights", exact: true }).click();
    await expect(page).toHaveURL(/\/grouping\?stepper=1$/);
    await expect(page.getByRole("region", { name: "Where this tournament is" })).toBeVisible();
    menu = await menuOf(page);
    await expect(menu.locator("[data-nav-stop]")).toHaveCount(4);
    await expect(menu.locator('a.side-link[aria-current="page"]')).toHaveText("Flights");
    await menu.getByRole("link", { name: "Print kit", exact: true }).click();
    await expect(page).toHaveURL(/\/print\?stepper=1$/);
    menu = await menuOf(page);
    // The money room's door carries its ruled name and opens today's room, the payout.
    await menu.getByRole("link", { name: "Winners & money", exact: true }).click();
    await expect(page).toHaveURL(/\/prizes\?stepper=1$/);
    menu = await menuOf(page);
    // One door to the field (S6a): Entries, with Flights beneath it, carries the one mark.
    await menu.getByRole("link", { name: "Entries", exact: true }).click();
    await expect(page).toHaveURL(/\/registration\?stepper=1$/);
    menu = await menuOf(page);
    await expect(menu.locator('a.side-link[aria-current="page"]')).toHaveText("Entries");

    // LAUNCHED, the tee sheet not out: the owed sheet is Round 1's job (docs/navigation.md, "Upcoming"), so the stepper's Now is
    // Round 1 and the menu's one mark moves to the Play stop; Tee times & draw reads Not used once published.
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await page.goto("/dashboard?stepper=1");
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
    let menu = await menuOf(page);
    const before = await linksOf(menu);
    expect(before, "a knockout's old menu has its Bracket").toContain("/bracket");

    await page.goto("/dashboard?stepper=1");
    const stepper = page.getByRole("region", { name: "Where this tournament is" });
    await expect(stepper.locator(".ls-phase-title")).toHaveText(["Set up", "Play", "Finish"]); // the menu keeps four stops (below); the stepper draws three groups
    menu = await menuOf(page);
    await expect(menu.locator('[data-nav-stop="draw"] [data-nav-heading]')).toContainText(/^draw/i);
    const offered = new Set((await linksOf(menu)).map(plain));
    expect(before.filter((h) => !offered.has(h)), "screens the old menu reached and this one does not").toEqual([]);
    await menu.getByRole("link", { name: "Bracket", exact: true }).click();
    await expect(page).toHaveURL(/\/bracket\?stepper=1$/);

    // THE REDESIGN'S MENU (`&build=1`): the Bracket is beneath Leaderboard in the Play stop, not beneath
    // Tee times & draw — one press, as today, opening the board's Bracket view (`relocate()`).
    const building = mergesShown("?stepper=1&build=1", { owner: false });
    await page.goto("/dashboard?stepper=1&build=1");
    menu = await menuOf(page);
    const bracket = menu.locator('[data-nav-stop="day"]').getByRole("link", { name: "Bracket", exact: true });
    await expect(bracket).toBeVisible();
    await expect(menu.locator('[data-nav-stop="draw"]').getByRole("link", { name: "Bracket", exact: true })).toHaveCount(0);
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

/**
 * THE PHONE'S FIRST TAB SAYS WHAT THE MENU BESIDE IT SAYS (F2 of the #1545 gate). At 393 px, under `?stepper=1` the menu's first
 * door is "Home" and the first tab must be too; with no preview it is "Dashboard", as it always was. Nothing else read the tab in a
 * browser: the unit test draws `primaryTabs`, not the bar the server and the phone put on screen with the preview passed down.
 * Both tabs are the same door (`/dashboard`).
 */
test("at 393 px the first tab reads Home under the preview and Dashboard without it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "menu-tab", rounds: [{ type: "Stroke Play Round", format: "Stroke Play" }] });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    await page.setViewportSize({ width: 393, height: 852 });
    const tabs = page.locator("nav.m-tabbar a.m-tab");

    await page.goto(`/dashboard?stepper=1&bust=${Date.now()}`);
    await expect(page.getByRole("region", { name: "Where this tournament is" })).toBeVisible();
    await expect(tabs.first(), "the phone's tab bar is not drawn at 393 px").toBeVisible();
    await expect(tabs.first()).toHaveText("Home");
    await expect(tabs.first()).toHaveAttribute("href", /^\/dashboard\?stepper=1/);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.locator(".card-kicker", { hasText: "Tournament status" })).toBeVisible();
    await expect(tabs.first()).toBeVisible();
    await expect(tabs.first()).toHaveText("Dashboard");
    await expect(tabs.first()).toHaveAttribute("href", "/dashboard");

    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});
