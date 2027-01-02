import { randomBytes } from "node:crypto";
import { test, expect, closeAll, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { SHOWN_EVENT_ATTRIBUTE } from "../src/lib/domain/shown-event";
import { directKeyFor } from "../src/lib/domain/messaging";
import { FORGET_ME_ON_THIS_PHONE } from "../src/lib/domain/guest-waiting-words";
import { textContentsOf } from "./firefox-two-worlds";
import { live } from "./live";
import { overflowing, pageSidewaysPx } from "./overflow";
import { watchPageErrors } from "./page-errors";
import { dayIn, dropClub, guestPass, makeClub, makeEvent, memberSession, prisma, signInWith } from "./rounds-fixture";

/**
 * THE PLAYER'S NEW FRAME (page 83, build A), behind its one switch, at the rooms' preview address.
 *
 * One bar where the header and the strip under it were: the mark (or Back), the event's name, Messages. The name opens with no
 * script onto the other events, the organizer's side (staff) and, last, the way out. Play suspended stands last on the page, held
 * over the tabs. The rows of the design's section 7 that only a browser can answer:
 *
 *   1   Play suspended arrives while a hole is open: no key of the pad moves, and the page is not scrolled
 *   4   the name opens with script held back; another event, the organizer's side and Sign out are each reached
 *   5   a guest: no other events, "Forget me on this phone" there
 *   6   a name of over 80 letters at 320 with 9+ unread: nothing over anything
 *   7   Back, one level down (Messages, Season), in the mark's place
 *   8   print: no bar, no tabs, no suspended line
 *   11  a phone on its side: the bar and the tabs leave the screen its room
 *   and an open menu is shut by a tap beside it, which presses nothing under it
 *
 * What the server's markup can prove
 * is `the-players-frame.test.tsx`. Each test makes its own throwaway club: invented names, `@example.invalid`, dropped in a `finally`.
 */

const FRAME = "?stepper=1&build=1";
/** With the club's mark in front it is over 80 letters: the name a bar 320 wide must hold in two lines. */
const LONG = "Heath Park Autumn Medal and Greensomes Weekend for Members and Their Guests";
const OTHER = "Spring Cup";

type Ev = { id: string; name: string; playerId: string };

async function club(browser: Browser, baseURL: string, testInfo: TestInfo, use: { javaScriptEnabled?: boolean; serviceWorkers?: "block" } = {}) {
  const mark = `zz-pframe-${randomBytes(3).toString("hex")}`;
  const contexts: BrowserContext[] = [];
  const phone = async () => {
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, ...use });
    contexts.push(ctx);
    return ctx;
  };
  const done = async () => {
    await closeAll(...contexts);
    await dropClub(mark);
  };
  try {
    const made = await makeClub(mark, { timeZone: "UTC" });
    const event = async (name: string): Promise<Ev> => {
      const e = await makeEvent(made, name, {
        status: "live",
        stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
        players: 2,
        event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
      });
      return { id: e.event.id, name: e.event.name, playerId: e.players[0].id };
    };
    const a = await event(LONG);
    const b = await event(OTHER);
    expect(a.name.length, "CONTROL: the long name is over 80 letters").toBeGreaterThan(80);
    return { mark, made, a, b, phone, done };
  } catch (e) {
    await done();
    throw e;
  }
}

/** The same person in both events, signed in with the long-named one open. */
async function member(c: Awaited<ReturnType<typeof club>>, baseURL: string, errors: string[]) {
  const me = await prisma.player.findUniqueOrThrow({ where: { id: c.a.playerId } });
  const { session } = await memberSession(c.a.id, me.email!, me.name);
  await prisma.account.create({ data: { eventId: c.b.id, name: me.name, email: me.email!, role: "player" } });
  const ctx = await c.phone();
  await signInWith(ctx, baseURL, session, c.a.id);
  const page = await ctx.newPage();
  watchPageErrors(page, errors, "the member");
  return { page, email: me.email! };
}

const app = (page: Page) => page.locator("#player-theme");
const bar = (page: Page) => page.locator("header.pf-bar");
const name = (page: Page) => bar(page).getByRole("navigation", { name: "Tournament" }).locator("summary");
const tabs = (page: Page) => page.locator('nav[aria-label="Sections"]');
const messages = (page: Page) => bar(page).getByRole("link", { name: /^Messages/ });

/** The new frame at an address: the switch's class is on it and its bar is drawn. All a phone with script held back is asked for. */
async function openBar(page: Page, path: string) {
  await page.goto(`${path}${FRAME}`);
  await expect(page.locator("#player-theme.pf"), `${path}: the frame's switch did not open at the preview address`).toBeVisible({ timeout: 30_000 });
  await expect(bar(page), `${path}: the frame has no bar`).toBeVisible();
}

/** A player screen in the new frame, drawn: the bar, and the screen's own heading under it. */
async function openInFrame(page: Page, path: string) {
  await openBar(page, path);
  await expect(page.getByRole("heading", { level: 1 }).first(), `${path}: the screen under the frame has not drawn`).toBeVisible({ timeout: 30_000 });
  // Drawn is not alive: the presses that follow start from the frame.
  await live(tabs(page).getByRole("link").first(), "the frame's tabs");
}

const boxOf = async (what: Locator, said: string) => {
  const box = await what.boundingBox();
  expect(box, `${said} has no box`).not.toBeNull();
  return { left: box!.x, right: box!.x + box!.width, top: box!.y, bottom: box!.y + box!.height, height: box!.height };
};

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the frame is one column at every width; the widths it must hold (320, and a phone on its side) are set by the tests themselves");
  test.setTimeout(150_000);
});

test.describe("@redesign the player's frame", () => {
  test("the name opens onto the other events and, last, Sign out; another event is one press, and is still open on a fresh load", async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const c = await club(browser, baseURL!, testInfo);
    try {
      const { page } = await member(c, baseURL!, errors);
      await openInFrame(page, "/me");
      await expect(name(page), "the bar does not name the event on screen").toContainText(c.a.name);
      await expect(app(page)).toHaveAttribute(SHOWN_EVENT_ATTRIBUTE, c.a.id);
      // Today's strip is not drawn as well: one place names the event.
      await expect(page.getByRole("navigation", { name: "Tournament" }), "the old strip is drawn under the new bar").toHaveCount(1);

      await name(page).click();
      const menu = bar(page).locator(".pf-menu");
      await expect(menu.getByText("Your other events"), "the menu does not say what the list is").toBeVisible();
      const other = menu.getByRole("button", { name: c.b.name });
      await expect(other, "the other event is not offered").toBeVisible();
      await expect(menu.getByRole("link", { name: /organi[sz]er/i }), "a player is offered the organizer's side").toHaveCount(0);

      // Sign out is the last press in the menu, and asks first, as today.
      const signOut = menu.getByRole("button", { name: "Sign out", exact: true });
      await expect(signOut, "Sign out is not in the menu").toBeVisible();
      await expect(menu.getByRole("button").last(), "Sign out is not the last press in the menu").toHaveAccessibleName("Sign out");
      await live(signOut, "Sign out");
      await signOut.click();
      const asked = page.getByRole("dialog", { name: /^Sign out/ });
      await expect(asked, "Sign out did not ask first").toBeVisible();
      await asked.getByRole("button", { name: "Stay signed in" }).click();
      await expect(asked).toHaveCount(0);

      // The other event: one press from the open menu.
      await other.click();
      await expect(app(page), "the other event did not open").toHaveAttribute(SHOWN_EVENT_ATTRIBUTE, c.b.id, { timeout: 30_000 });
      // And it is still the open event on a fresh load, in the frame.
      await page.goto(`/me${FRAME}`);
      await expect(page.locator("#player-theme.pf"), "the frame's switch did not open at the preview address").toBeVisible({ timeout: 30_000 });
      await expect(name(page), "on a fresh load the bar names the event left behind").toContainText(c.b.name);
      await name(page).click();
      await expect(bar(page).locator(".pf-menu").getByRole("button", { name: c.a.name }), "the event left is not offered back").toBeVisible();
      expect(errors, "a screen threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });

  test("row 4: with script held back the name still opens; another event and Sign out are reached, and staff reach the organizer's side", async ({ browser, baseURL }, testInfo) => {
    const c = await club(browser, baseURL!, testInfo, { javaScriptEnabled: false });
    try {
      const { page } = await member(c, baseURL!, []);
      await openBar(page, "/me");
      await name(page).click();
      const menu = bar(page).locator(".pf-menu");
      await expect(menu.getByRole("button", { name: "Sign out", exact: true }), "Sign out is not reached with no script").toBeVisible();
      const other = menu.getByRole("button", { name: c.b.name });
      await expect(other, "the other event is not reached with no script").toBeVisible();
      await other.click();
      await expect(app(page), "a plain form did not open the other event").toHaveAttribute(SHOWN_EVENT_ATTRIBUTE, c.b.id, { timeout: 30_000 });
      await openBar(page, "/me");
      await expect(name(page), "on a fresh load the bar names the event left behind").toContainText(c.b.name);

      // The secretary, looking at the player's side of their own event.
      const desk = await c.phone();
      await signInWith(desk, baseURL!, c.made.session, c.a.id);
      const staff = await desk.newPage();
      await openBar(staff, "/me");
      await name(staff).click();
      const side = bar(staff).locator(".pf-menu").getByRole("link", { name: /^\s*Go to the organi[sz]er’s side$/ });
      await expect(side, "staff are not offered the organizer's side").toBeVisible();
      await side.click();
      await expect(staff, "the organizer's side did not open").toHaveURL(/\/dashboard/, { timeout: 30_000 });
    } finally {
      await c.done();
    }
  });

  test("row 5: a guest has no other events, and Forget me on this phone is in the menu", async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const c = await club(browser, baseURL!, testInfo);
    try {
      const link = await guestPass(c.b.id, c.b.playerId);
      const ctx = await c.phone();
      await ctx.addCookies([{ name: "ng_guest", value: link.cookie, url: baseURL! }]);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "the guest");
      await openInFrame(page, "/me");
      await expect(name(page), "the bar does not name the guest's event").toContainText(c.b.name);
      await name(page).click();
      const menu = bar(page).locator(".pf-menu");
      const forget = menu.getByRole("button", { name: FORGET_ME_ON_THIS_PHONE });
      await expect(forget, "a guest has no way to be forgotten on this phone").toBeVisible();
      await expect(menu.getByText("Your other events"), "a guest is shown a list of other events").toHaveCount(0);
      await expect(menu.locator("form"), "a guest is offered another event").toHaveCount(0);
      await expect(menu.getByRole("button", { name: "Sign out", exact: true }), "a guest is offered Sign out").toHaveCount(0);
      // It asks first, and Keep puts it back: nothing is forgotten here.
      await live(forget, FORGET_ME_ON_THIS_PHONE);
      await forget.click();
      await menu.getByRole("button", { name: "Keep", exact: true }).click();
      await expect(forget, "Keep did not put the press back").toBeVisible();
      expect(errors, "a screen threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });

  test("row 6: a name of over 80 letters and 9+ unread at 320: nothing lies over anything, and Sign out is clear of the tabs", async ({ browser, baseURL }, testInfo) => {
    const c = await club(browser, baseURL!, testInfo);
    try {
      const { page, email } = await member(c, baseURL!, []);
      const secretary = `${c.mark}-secretary@example.invalid`;
      const thread = await prisma.thread.create({
        data: {
          organizationId: c.made.orgId,
          eventId: c.a.id,
          scopeKey: `direct:${directKeyFor([email.toLowerCase(), secretary])}`,
          createdByKey: secretary,
          createdByName: "Rowan Secretary",
          participants: { create: [{ whoKey: email.toLowerCase() }, { whoKey: secretary }] },
        },
      });
      for (let i = 0; i < 10; i++) await prisma.message.create({ data: { threadId: thread.id, authorKey: secretary, authorName: "Rowan Secretary", body: `zz note ${i + 1}` } });
      await prisma.thread.update({ where: { id: thread.id }, data: { lastMessageAt: new Date() } });

      await page.setViewportSize({ width: 320, height: 568 });
      await openInFrame(page, "/me");
      await expect(messages(page), "the bar does not say how many are unread").toHaveAccessibleName(/^Messages, \d+ unread$/);
      await expect(messages(page), "ten unread are not written 9+").toContainText("9+");
      await expect(name(page)).toContainText(c.a.name);

      const mark = await boxOf(bar(page).locator(".pf-mark"), "the mark");
      const words = await boxOf(name(page), "the event's name");
      const letters = await boxOf(name(page).locator("strong"), "the name's own words");
      const inbox = await boxOf(messages(page), "Messages");
      const whole = await boxOf(bar(page), "the bar");
      const heading = await boxOf(page.getByRole("heading", { level: 1 }).first(), "the screen's heading");
      expect(mark.right, "the mark lies over the event's name").toBeLessThanOrEqual(words.left + 1);
      expect(words.right, "the event's name lies over Messages").toBeLessThanOrEqual(inbox.left + 1);
      expect(inbox.right, "Messages runs past the edge").toBeLessThanOrEqual(321);
      expect(letters.height, "the name takes more than two lines").toBeLessThanOrEqual(42);
      expect(whole.bottom, "the bar lies over the screen's heading").toBeLessThanOrEqual(heading.top + 1);
      expect(await pageSidewaysPx(page), "the page scrolls sideways at 320").toBeLessThanOrEqual(0);
      expect(await overflowing(page), "something runs past the edge at 320").toEqual([]);

      // Open, the menu stops short of the tabs, so its last press is never under them.
      await name(page).click();
      const signOut = bar(page).locator(".pf-menu").getByRole("button", { name: "Sign out", exact: true });
      await expect(signOut).toBeVisible();
      const menu = await boxOf(bar(page).locator(".pf-menu"), "the menu");
      const foot = await boxOf(tabs(page), "the tabs");
      expect(menu.bottom, "the open menu runs under the tabs").toBeLessThanOrEqual(foot.top + 1);
      expect(await pageSidewaysPx(page), "the open menu makes the page scroll sideways").toBeLessThanOrEqual(0);
    } finally {
      await c.done();
    }
  });

  test("row 7: one level down Back stands in the mark's place, and leads back to Today", async ({ browser, baseURL }, testInfo) => {
    const c = await club(browser, baseURL!, testInfo);
    try {
      const { page } = await member(c, baseURL!, []);
      await openInFrame(page, "/me");
      const spot = bar(page).locator(".pf-mark");
      await expect(spot.locator("svg").first(), "a tab's own screen has no mark").toBeVisible();
      await expect(spot.getByRole("link", { name: "Back" }), "a tab's own screen offers Back").toHaveCount(0);
      for (const path of ["/me/messages", "/me/season"]) {
        await openInFrame(page, path);
        await expect(spot.getByRole("link", { name: "Back" }), `${path}: no Back in the bar`).toBeVisible();
        await expect(spot.locator(":scope > svg, :scope > img"), `${path}: the mark is drawn beside Back`).toBeHidden();
      }
      // Back is the phone's own back: Season, then Messages, then Today, where the mark stands again.
      const back = spot.getByRole("link", { name: "Back" });
      await live(back, "Back");
      await back.click();
      await expect(page, "Back did not go to the screen before Season").toHaveURL(/\/me\/messages/, { timeout: 30_000 });
      await expect(back, "Messages has no Back after coming back to it").toBeVisible();
      await live(back, "Back");
      await back.click();
      await expect(page, "Back did not go to Today").toHaveURL(/\/me(\?|$)/, { timeout: 30_000 });
      await expect(spot.locator(":scope > svg, :scope > img"), "back on Today the mark is not drawn").toBeVisible();
    } finally {
      await c.done();
    }
  });

  test("row 8: Play suspended stands last, held over the tabs; on paper there is no bar, no tabs and no suspended line", async ({ browser, baseURL }, testInfo) => {
    const c = await club(browser, baseURL!, testInfo);
    try {
      await prisma.event.update({ where: { id: c.a.id }, data: { playSuspendedAt: new Date(), playSuspendedNote: "zz lightning" } });
      const { page } = await member(c, baseURL!, []);
      for (const path of ["/me", "/me/board", "/me/card", "/me/events"]) {
        await openInFrame(page, path);
        const line = page.locator('main > .pf-held:last-child [role="alert"]').filter({ hasText: "Play is suspended" });
        await expect(line, `${path}: play is suspended and the screen's last line does not say so`).toBeVisible();
        const said = await boxOf(line, "the suspended line");
        const foot = await boxOf(tabs(page), "the tabs");
        expect(said.bottom, `${path}: the suspended line is under the tabs`).toBeLessThanOrEqual(foot.top + 1);
        expect(said.top, `${path}: the suspended line is off the top of the screen`).toBeGreaterThanOrEqual(0);
      }
      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("heading", { level: 1 }).first(), "the printed page has lost its heading").toBeVisible();
      await expect(bar(page), "the bar is printed").toBeHidden();
      await expect(tabs(page), "the tabs are printed").toBeHidden();
      await expect(page.locator("main > .pf-held"), "the suspended line is printed").toBeHidden();
      await page.emulateMedia({ media: "screen" });
    } finally {
      await c.done();
    }
  });

  test("an open menu is shut by a tap beside it, and that tap presses nothing under it", async ({ browser, baseURL }, testInfo) => {
    const errors: string[] = [];
    const c = await club(browser, baseURL!, testInfo);
    try {
      const { page } = await member(c, baseURL!, errors);
      await openInFrame(page, "/me");
      // Another tab, at the foot: the open menu stops short of the tabs, so this is beside it.
      const tab = tabs(page).locator('a:not([aria-current="page"])').first();
      await live(tab, "a tab");
      const goes = new URL((await tab.getAttribute("href")) ?? "", baseURL!).pathname;
      expect(goes, "CONTROL: the tab leads off Today").not.toBe("/me");
      const at = await boxOf(tab, "the tab");
      const spot = { x: (at.left + at.right) / 2, y: (at.top + at.bottom) / 2 };

      await name(page).click();
      const menu = bar(page).locator(".pf-menu");
      await expect(menu.getByRole("button", { name: "Sign out", exact: true }), "the menu did not open").toBeVisible();
      expect((await boxOf(menu, "the open menu")).bottom, "CONTROL: the spot tapped is not beside the menu").toBeLessThan(spot.y);
      await page.mouse.click(spot.x, spot.y);
      await expect(menu, "a tap beside the open menu did not shut it").toBeHidden();
      await expect(tabs(page).locator('a[aria-current="page"]'), "the tap that shut the menu pressed the tab under it").toHaveAttribute("href", /^\/me(\?|$)/);
      expect(new URL(page.url()).pathname, "the tap that shut the menu pressed the tab under it").toBe("/me");

      // CONTROL: shut, the same spot is the tab's again.
      await page.mouse.click(spot.x, spot.y);
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000, message: "with the menu shut the tab takes no tap" }).toBe(goes);
      // And a press inside the open menu is still the menu's own.
      await name(page).click();
      const signOut = menu.getByRole("button", { name: "Sign out", exact: true });
      await live(signOut, "Sign out");
      await signOut.click();
      const asked = page.getByRole("dialog", { name: /^Sign out/ });
      await expect(asked, "a press in the open menu went to the cover under it").toBeVisible();
      await asked.getByRole("button", { name: "Stay signed in" }).click();
      await expect(asked).toHaveCount(0);
      expect(errors, "a screen threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });

  test("row 1: Play suspended arrives while a hole is open: no key of the pad moves under the thumb, and the page is not scrolled", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    // The card's page is the one a service worker keeps: here the club's own answer is what is waited for.
    const c = await club(browser, baseURL!, testInfo, { serviceWorkers: "block" });
    try {
      // Four in a medal who keep their own cards: the member's card opens on the 1st with its pad.
      const made = await makeEvent(c.made, "Medal Pad", {
        status: "live",
        stages: [{ playedOn: dayIn("UTC"), scoringBasis: "gross" }],
        players: 4,
        event: { playerAccess: "both", scoreEntryBy: "players" },
      });
      const me = made.players[0];
      const { session } = await memberSession(made.event.id, me.email, me.name);
      const ctx = await c.phone();
      await signInWith(ctx, baseURL!, session, made.event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "the member");
      await openInFrame(page, "/me/card");
      const keys = page.getByRole("group", { name: /^Score for (.+, )?hole 1$/ }).getByRole("button");
      await expect(keys.first(), "the card is not on the 1st with its pad drawn").toBeVisible({ timeout: 30_000 });
      await live(keys.first(), "the pad");
      const line = page.locator('main > .pf-held:last-child [role="alert"]').filter({ hasText: "Play is suspended" });
      await expect(line, "CONTROL: the card says play is suspended before anybody suspended it").toHaveCount(0);

      /** Each key of the pad, where it stands on the screen. */
      const places = async () => {
        const words = await textContentsOf(keys);
        const all: string[] = [];
        for (let i = 0; i < words.length; i++) {
          const r = await boxOf(keys.nth(i), `the key ${words[i]}`);
          all.push(`${words[i].trim()} at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.right - r.left)}x${Math.round(r.height)}`);
        }
        return all;
      };
      const scrolledTo = () => page.evaluate(() => Math.round(window.scrollY));
      const before = await places();
      const stood = await scrolledTo();
      expect(before.length, "CONTROL: the pad has its keys").toBeGreaterThan(3);

      await prisma.event.update({ where: { id: made.event.id }, data: { playSuspendedAt: new Date(), playSuspendedNote: "zz lightning" } });
      // The screen asks every twenty seconds. Nothing here reloads it.
      await expect(line, "an open card never heard that play was suspended").toBeVisible({ timeout: 45_000 });
      expect(await places(), "a key of the pad moved when the line arrived").toEqual(before);
      expect(await scrolledTo(), "the page was scrolled when the line arrived").toBe(stood);
      const said = await boxOf(line, "the suspended line");
      const foot = await boxOf(tabs(page), "the tabs");
      expect(said.bottom, "the suspended line is under the tabs").toBeLessThanOrEqual(foot.top + 1);
      testInfo.annotations.push({ type: "seen", description: `the line arrived at ${Math.round(said.top)} to ${Math.round(said.bottom)}; the pad's keys: ${before.join(" | ")}` });
      expect(errors, "a screen threw in the new frame").toEqual([]);
    } finally {
      await c.done();
    }
  });

  test("row 11: a phone on its side: the bar scrolls away with the page, the tabs are one short row, and the screen keeps its room", async ({ browser, baseURL }, testInfo) => {
    const c = await club(browser, baseURL!, testInfo);
    try {
      const { page } = await member(c, baseURL!, []);
      await openInFrame(page, "/me/card");
      await expect(bar(page), "CONTROL: upright, the bar is held to the top").toHaveCSS("position", "sticky");
      await page.setViewportSize({ width: 851, height: 393 });
      await expect(bar(page), "on its side the bar is still held over the card").toHaveCSS("position", "relative");
      const top = await boxOf(bar(page), "the bar");
      const foot = await boxOf(tabs(page), "the tabs");
      expect(foot.height, "on its side the tabs are still a tall row").toBeLessThanOrEqual(56);
      expect(foot.bottom, "the tabs are not at the foot of the screen").toBeLessThanOrEqual(394);
      expect(foot.top - top.bottom, "the bar and the tabs leave the card under 270 of a screen 393 high").toBeGreaterThanOrEqual(270);
      expect(await pageSidewaysPx(page), "on its side the page scrolls sideways").toBeLessThanOrEqual(0);
    } finally {
      await c.done();
    }
  });
});
