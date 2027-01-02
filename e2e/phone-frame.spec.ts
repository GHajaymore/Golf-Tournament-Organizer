import type { BrowserContext, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { sessionOf, signInWith } from "./rounds-fixture";
import { openMore, phoneFoot } from "./console/menu";
import { live } from "./live";
import { homeJobSays } from "./console/home";
import { expectFitsAt320, overflowing, pageSidewaysPx } from "./overflow";
import { clubToday } from "../src/lib/domain/club-clock";
import { isLaunched } from "../src/lib/domain/lifecycle-state";
import { addDays } from "../src/lib/domain/round-dates";
import { faceDrawn } from "./console/which";

/**
 * THE ORGANIZER'S PHONE FRAME (RD-16), WALKED AS A SECRETARY WALKS IT WITH A THUMB: one bar at the top, the tabs at the foot, the one Now
 * line over them, and every other room behind More.
 *
 *   More       opens; the phone's Back shuts it and she is where she was; so do Escape, the cross and a press outside; a room opened from
 *              it is left by one Back; a double press opens it and does not sign her out
 *   the tabs   the two rooms for where the event is, and the one she is in is marked
 *   said once  no old strip, no event bar; no Now line on Home or over a room's own dock, which stands on the tabs
 *   publishes  from a set-up room by the Now line; the tabs turn to Play, and to Finish once the event is complete
 *   an assistant  is offered no Event details, Events or Club settings, and every door More does offer answers them
 *   the day    Suspend play stands clear of the event's name, is pressed, and its band sits under the bar, scrolled or not
 *   fits       320px wide, the sheet open and shut, with nothing sideways
 *
 * The rooms are still "building", so the frame is asked for with `?stepper=1&build=1`, which never answers in production; the plain
 * address is opened too and has the old bars until a room is on for everybody (`faceDrawn`). Phone and small phone only: the desktop's frame is `console-frame.spec.ts`.
 *
 * Two saves (Publish, Suspend play), so the service worker is blocked there. Memory: one context and one page a test (the assistant's has a
 * second, empty context), light.
 */

const ZONE = process.env.E2E_TZ || "America/New_York";
const NEW = "?stepper=1&build=1";
/** The bar (52) and the page's own air (14), and a little for a font. */
const ABOVE_A_ROOM = 76;

const isWide = (page: Page) => (page.viewportSize()?.width ?? 0) > 820;

const twoDays = (today: string, first: number) => ({
  event: { dates: "Two days", startOn: addDays(today, first), endOn: addDays(today, first + 1) },
  rounds: [
    { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, first) },
    { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, first + 1) },
  ],
});

/** A room in the frame, drawn. */
async function open(page: Page, path: string) {
  await page.goto(`${path}${NEW}`);
  await expect(page.locator(".sp-top"), `${path} has no top bar`).toBeVisible({ timeout: 30_000 });
  await expect(phoneFoot(page), `${path} has no tabs`).toBeVisible();
}

const tabs = (page: Page) => phoneFoot(page).getByRole("navigation", { name: "Main" });
const moreButton = (page: Page) => phoneFoot(page).getByRole("button", { name: "More", exact: true });
const nowLine = (page: Page) => phoneFoot(page).getByRole("group", { name: "Next" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "More", exact: true });
/** The open sheet's own entry is not in the history any more. */
const entryIsGone = (page: Page) =>
  expect.poll(() => page.evaluate(() => Boolean((window.history.state as { moreSheet?: boolean } | null)?.moreSheet)), { message: "a shut sheet is still in the history" }).toBe(false);

test("she opens More, Back shuts it, goes to a room from it and by a tab, and comes back up", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the phone's frame: the desktop's is console-frame.spec.ts");
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "pframe", ...twoDays(clubToday(ZONE), 3) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    expect(isWide(page), "CONTROL: this is a phone").toBe(false);

    // AS EVERYBODY HAS IT. While every room is only a preview: the old bars and the strip, and no part of this frame. The day a room is on
    // for everybody (`CONSOLE_SCREENS`) this address has the frame and no strip, and there is no "before" left to measure.
    await page.goto(`/registration?bust=${Date.now()}`);
    const strip = page.locator("section.ls.ls-folded");
    const face = await faceDrawn(page, "frame", "Entries' frame", { old: strip, new: page.locator(".sp-top") });
    let before: number | null = null;
    if (face === "new") {
      await expect(page.locator(".sp-foot"), "the plain address has half a frame").toBeVisible();
      await expect(strip, "the plain address draws the strip under the frame").toBeHidden();
    } else {
      await expect(page.locator(".m-tabbar")).toBeVisible();
      await expect(page.locator(".sp-top, .sp-foot"), "the new frame is drawn for everybody").toHaveCount(0);
      before = await strip.evaluate((el) => Math.round(el.getBoundingClientRect().bottom + window.scrollY));
    }

    await open(page, "/registration");
    const where = page.getByRole("region", { name: "Where this tournament is" });
    await expect(where, "the bar does not name the event").toContainText(`${f.mark} event`);
    await expect(where).toHaveCount(1);
    await expect(strip, "the old strip is drawn over the room as well").toBeHidden();
    await expect(page.locator(".event-context-bar"), "the old event bar is drawn as well").toBeHidden();
    const after = await page.evaluate(() => {
      const main = document.querySelector("main.app-main") as HTMLElement;
      return Math.round(main.getBoundingClientRect().top + parseFloat(getComputedStyle(main).paddingTop) + window.scrollY);
    });
    console.log(`SHELL ${JSON.stringify({ project: testInfo.project.name, width: page.viewportSize()?.width, path: "/registration", before, after })}`);
    expect(after, `the room starts ${after}px down`).toBeLessThanOrEqual(ABOVE_A_ROOM);
    if (before !== null) expect(after, `the room starts no higher than it did (${before}px)`).toBeLessThan(before);

    // THE TABS are a set-up event's, and the room she is in is the marked one. Entries says what is next in its own foot.
    await expect(tabs(page).getByRole("link")).toHaveText(["Home", "Entries", "Tee times"]);
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Entries");
    await expect(page.locator("[data-dock]")).toBeVisible({ timeout: 30_000 });
    await expect(nowLine(page), "two things say what is next").toHaveCount(0);

    // MORE, AND BACK. She is where she was, and the keyboard is on More.
    await live(moreButton(page));
    await openMore(page);
    await expect(sheet(page).getByRole("link", { name: "Event details", exact: true })).toBeVisible();
    await expect(sheet(page).getByRole("link", { name: "Entries", exact: true }), "a tab is in the sheet as well").toHaveCount(0);
    await expect(sheet(page).getByRole("button", { name: "Sign out" })).toHaveCount(1);
    await page.goBack();
    await expect(page, "Back left the room instead of shutting More").toHaveURL(/\/registration\?stepper=1&build=1/);
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Entries");
    await expect(sheet(page), "Back did not shut More").toBeHidden();
    await expect(moreButton(page)).toBeFocused();

    // ESCAPE shuts it too, and leaves nothing to go Back through: the next Back is the page before.
    await openMore(page);
    await page.keyboard.press("Escape");
    await expect(sheet(page), "Escape did not shut More").toBeHidden();
    await entryIsGone(page);
    await page.goBack();
    await expect(page, "a shut sheet took a Back").toHaveURL(/\/registration\?bust=/);

    // SO DO THE CROSS AND A PRESS OUTSIDE. And Back twice after More: the first shuts it, the second is the page before.
    await open(page, "/registration");
    await live(moreButton(page));
    await openMore(page);
    await sheet(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect(sheet(page), "the cross did not shut More").toBeHidden();
    await entryIsGone(page);
    await openMore(page);
    await page.mouse.click(10, 20);
    await expect(sheet(page), "a press outside did not shut More").toBeHidden();
    await entryIsGone(page);
    await openMore(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/registration\?stepper=1&build=1/);
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Entries");
    await expect(sheet(page), "Back did not shut More").toBeHidden();
    await page.goBack();
    await expect(page, "the second Back did not leave the room").toHaveURL(/\/registration\?bust=/);

    // A ROOM FROM MORE: it opens, the sheet is gone, and ONE Back is the room she came from.
    await open(page, "/registration");
    await live(moreButton(page));
    await openMore(page);
    await sheet(page).getByRole("link", { name: "Event details", exact: true }).click();
    await expect(page, "Event details did not open").toHaveURL(/\/event\?stepper=1&build=1/, { timeout: 30_000 });
    // ITS OWN DOCK says what is next, standing on the tabs: no Now line and no strip beside it.
    const dock = page.locator("[data-dock]");
    await expect(dock).toBeVisible({ timeout: 30_000 });
    await expect(sheet(page), "the sheet is still over the room it opened").toBeHidden();
    await expect(nowLine(page), "two things say what is next").toHaveCount(0);
    await expect(strip).toBeHidden();
    const [d, t] = [await dock.boundingBox(), await tabs(page).boundingBox()];
    expect(d, "CONTROL: no dock").not.toBeNull();
    expect(t, "CONTROL: no tabs").not.toBeNull();
    expect(d!.y + d!.height, "the dock lies under the tabs").toBeLessThanOrEqual(t!.y + 1);
    // AND WHILE THE CARD RUNS ON BELOW IT, where the dock is held in sight and not merely last on a short page.
    const whole = page.viewportSize()!;
    await page.setViewportSize({ width: whole.width, height: 480 });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), "CONTROL: the room does not run on below the window").toBeGreaterThan(120);
    await expect
      .poll(async () => Math.round((await dock.boundingBox())!.y + (await dock.boundingBox())!.height - (await tabs(page).boundingBox())!.y), { message: "over a long card the dock does not stand on the tabs" })
      .toBeLessThanOrEqual(1);
    expect((await dock.boundingBox())!.y, "the dock is out of sight above").toBeGreaterThan(0);
    await page.setViewportSize(whole);
    await page.goBack();
    await expect(page, "one Back did not return her to the room").toHaveURL(/\/registration\?stepper=1&build=1/, { timeout: 30_000 });
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Entries");
    await expect(sheet(page)).toBeHidden();
    // And the room took the sheet's place in the history: the next Back is not a press that does nothing.
    await entryIsGone(page);

    // A DOUBLE PRESS ON MORE: the sheet opens under the thumb, with Sign out there. The window is tall enough that the whole sheet shows, and
    // the sheet does not rise, so what is under the second press is the same every time.
    const size = page.viewportSize()!;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 393, height: 1400 });
    await open(page, "/registration");
    await live(moreButton(page));
    const b = await moreButton(page).boundingBox();
    expect(b, "CONTROL: no More").not.toBeNull();
    const [x, y] = [b!.x + b!.width / 2, b!.y + b!.height / 2];
    // Signing out ends on another page. Five seconds is many times what it takes, so staying here is the proof that nothing was pressed.
    const left = page.waitForURL((to) => to.pathname !== "/registration", { timeout: 5_000 }).then(() => true, () => false);
    await page.mouse.dblclick(x, y);
    await expect(sheet(page), "a double press did not leave More open").toBeVisible();
    const out = await sheet(page).getByRole("button", { name: "Sign out" }).boundingBox();
    expect(out, "CONTROL: no Sign out").not.toBeNull();
    expect(x > out!.x && x < out!.x + out!.width && y > out!.y && y < out!.y + out!.height, "CONTROL: Sign out is not under the second press").toBe(true);
    expect(await left, "the second press signed her out").toBe(false);
    await expect(sheet(page), "the second press pressed something in the sheet").toBeVisible();
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: null });
    await open(page, "/registration");

    // BY A TAB, one press; then up to Home, where the page itself says what is next.
    await tabs(page).getByRole("link", { name: "Tee times", exact: true }).click();
    await expect(page).toHaveURL(/\/foursomes\?stepper=1&build=1/, { timeout: 30_000 });
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Tee times");
    // Tee times has a foot of its own, which says what is next, so no Now line stands over the tabs.
    await expect(page.locator("[data-dock]"), "Tee times does not say what is next").toBeVisible({ timeout: 30_000 });
    await expect(nowLine(page), "two things say what is next").toHaveCount(0);
    await page.locator(".sp-top").getByRole("link", { name: "Up to Home", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\?stepper=1&build=1/, { timeout: 30_000 });
    // Said once, in Home's card (K7, H2; it was the stepper's Now box, which is not drawn on the new Home), and not again at the foot.
    await expect(homeJobSays(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".ls-now"), "the stepper says the Now a second time on Home").toHaveCount(0);
    await expect(nowLine(page)).toHaveCount(0);
    await page.locator(".sp-top").getByRole("link", { name: "Up to Events", exact: true }).click();
    await expect(page).toHaveURL(/\/tournaments\?stepper=1&build=1/, { timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("she publishes by the Now line, and the tabs follow the event: set up, play, finish", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the phone's frame: the desktop's is console-frame.spec.ts");
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "pframepub", saves: true, ...twoDays(clubToday(ZONE), 3) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    expect(isLaunched(await f.status()), "CONTROL: the fixture's event is already published").toBe(false);
    // Money: a room with no foot of its own yet, so the Now line says what is next.
    await open(page, "/money");
    await expect(tabs(page).getByRole("link")).toHaveText(["Home", "Entries", "Tee times"]);
    const publish = nowLine(page).getByRole("button", { name: "Publish to players" });
    await expect(publish, "the Now line offers no Publish").toBeVisible({ timeout: 30_000 });
    await expect(nowLine(page)).toHaveCount(1);
    await live(publish);
    await publish.click();
    const dialog = page.getByRole("dialog", { name: /^Publish/ });
    await expect(dialog, "the press opened no dialog").toBeVisible({ timeout: 20_000 });
    // On the bare body it would be drawn in the app's own dark colours over a light club's page.
    expect(await dialog.evaluate((el) => el.closest("#club-theme") !== null), "the box is outside the club's colours").toBe(true);
    await dialog.getByRole("button", { name: "Publish to players" }).click();
    await expect.poll(() => f.status().then(isLaunched), { timeout: 30_000, message: "the press did not publish the event" }).toBe(true);
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(tabs(page).getByRole("link"), "the tabs did not turn to Play").toHaveText(["Home", "Score entry", "Leaderboard"], { timeout: 30_000 });
    await expect(nowLine(page).getByRole("button", { name: "Publish to players" })).toHaveCount(0);

    // OVER: the results and the winners are at the thumb, and nothing is asked for.
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "completed", completedAt: new Date() } });
    await open(page, "/reports");
    await expect(tabs(page).getByRole("link")).toHaveText(["Home", "Results", "Winners"]);
    await expect(tabs(page).locator('[aria-current="page"]')).toHaveText("Results");
    await expect(nowLine(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("an assistant is offered no door that refuses them, by the tabs or behind More", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the phone's frame: the desktop's is console-frame.spec.ts");
  test.setTimeout(180_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "pframehelp", ...twoDays(clubToday(ZONE), 3) });
  const email = `${f.mark}-helper@example.invalid`;
  let ctx: BrowserContext | undefined;
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    await prisma.user.deleteMany({ where: { email } });
    const helper = await prisma.user.create({ data: { email, name: "Ines Corrow", password: "x:unusable", emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId: f.eventId, email, name: "Ines Corrow", role: "assistant" } });
    ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
    await signInWith(ctx, baseURL!, sessionOf(helper.id), f.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors);

    await open(page, "/registration");
    await expect(page.locator(".sp-top"), "the bar does not name the event").toContainText(`${f.mark} event`);
    await expect(page.locator(".sp-top"), "the bar offers the list of events, which refuses them").not.toContainText("Switch event");
    await expect(phoneFoot(page).locator('a[href^="/event"]'), "the foot sends them to Event details").toHaveCount(0);
    await live(moreButton(page));
    await openMore(page);
    for (const name of ["Event details", "Events", "Club settings"]) {
      await expect(sheet(page).getByRole("link", { name, exact: true }), `${name} is offered, and refuses them`).toHaveCount(0);
    }

    // EVERY DOOR THE PHONE DOES OFFER ANSWERS THEM: a refused one is sent to Home with the screen's name on the address (`denied=`), and
    // somebody signed out to the front door (`next=`).
    const doors = await page.locator(".sp-foot a[href]").evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
    expect(doors.length, "CONTROL: the doors were read").toBeGreaterThan(10);
    const refused: string[] = [];
    for (const href of doors) {
      const answer = await ctx.request.get(href);
      if (!answer.ok() || answer.url().includes("denied=") || answer.url().includes("next=")) refused.push(`${href} -> ${answer.status()} ${answer.url()}`);
    }
    expect(refused, "doors that refuse the assistant they are offered to").toEqual([]);
    expect((await ctx.request.get(`/event${NEW}`)).url(), "CONTROL: Event details does not refuse an assistant").toContain("denied=event");
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await prisma.user.deleteMany({ where: { email } });
    await f.done();
  }
});

test("on the day of play Suspend play stands clear of the event's name, and its band sits under the bar", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the phone's frame: the desktop's is console-frame.spec.ts");
  test.setTimeout(180_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "pframeday", saves: true, ...twoDays(clubToday(ZONE), 0) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const suspend = page.getByRole("button", { name: "Suspend play", exact: true });
    const top = page.locator(".sp-top");
    for (const [width, height] of [[393, 852], [320, 568]]) {
      await page.setViewportSize({ width, height });
      await open(page, "/registration");
      await expect(suspend, `at ${width}px there is no Suspend play`).toBeEnabled({ timeout: 30_000 });
      const [name, press] = [await top.locator(".sp-name-text").boundingBox(), await suspend.boundingBox()];
      expect(name, "CONTROL: the bar names no event").not.toBeNull();
      expect(press, "CONTROL: Suspend play is not drawn").not.toBeNull();
      expect(name!.width, `at ${width}px nothing is left of the event's name`).toBeGreaterThan(24);
      expect(name!.x + name!.width, `at ${width}px Suspend play lies over the event's name`).toBeLessThanOrEqual(press!.x);
      expect(press!.x + press!.width, `at ${width}px Suspend play runs off the window`).toBeLessThanOrEqual(width);
    }

    const reason = page.getByLabel("Reason (optional)");
    await expect(async () => {
      if (!(await reason.isVisible())) await suspend.click();
      await expect(reason).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await reason.fill("zz lightning");
    await page.getByRole("button", { name: "Suspend play now" }).click();
    const band = page.locator(".console-play-status");
    await expect(band).toContainText("Play is suspended", { timeout: 20_000 });
    const under = async () => {
      const [bar, says] = [await top.boundingBox(), await band.boundingBox()];
      expect(bar, "CONTROL: no bar").not.toBeNull();
      expect(says, "CONTROL: no band").not.toBeNull();
      return says!.y - (bar!.y + bar!.height);
    };
    await expect.poll(under, { message: "the band is behind the bar" }).toBeGreaterThanOrEqual(-1);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY), { message: "CONTROL: the room is too short to scroll" }).toBeGreaterThan(120);
    await expect.poll(under, { message: "scrolled, the band is behind the bar" }).toBeGreaterThanOrEqual(-1);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { playSuspendedNote: true } })).playSuspendedNote).toBe("zz lightning");
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("the foot of Home and of Rounds & formats meets the tabs, at the top of its card and at its end", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the phone's frame: the desktop's is console-frame.spec.ts");
  test.setTimeout(120_000);
  const f = await statusFixture(browser, baseURL, testInfo, { family: "pframefoot", ...twoDays(clubToday(ZONE), 3) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    for (const path of ["/dashboard", "/stages"]) {
      await open(page, path);
      const dock = page.locator("main .r-dock").first();
      await expect(dock, `${path} has no foot`).toBeVisible();
      const gap = async () => {
        const [its, tabsAt] = [await dock.boundingBox(), await phoneFoot(page).boundingBox()];
        return its && tabsAt ? Math.round(Math.abs(its.y + its.height - tabsAt.y)) : 9999;
      };
      const meets = (where: string) =>
        expect.poll(gap, { message: `${path}, ${where}: the foot does not stand on the tabs` }).toBeLessThanOrEqual(1);
      await meets("at the top");
      // THE CARD'S END on Home, not the page's: until the old Home is taken down it stands under the card, and the foot leaves with its
      // card. Rounds & formats has nothing under its card, so there it is the page's own end: a strip left under the room shows only there.
      await page.evaluate((pageEnd) => {
        if (pageEnd) return window.scrollTo(0, document.documentElement.scrollHeight);
        const foot = document.querySelector("main .r-dock")!;
        let card = foot.parentElement!;
        while (getComputedStyle(card).display === "contents") card = card.parentElement!;
        window.scrollTo(0, card.getBoundingClientRect().bottom + window.scrollY - window.innerHeight);
      }, path === "/stages");
      await meets("at the end");
    }
  } finally {
    await f.done();
  }
});

test("at 320px, with a long event name, the bar, the tabs and the open sheet fit", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the phone's frame: the desktop's is console-frame.spec.ts");
  test.setTimeout(180_000);
  const f = await statusFixture(browser, baseURL, testInfo, { family: "pframefit", ...twoDays(clubToday(ZONE), 3) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    await prisma.event.update({ where: { id: f.eventId }, data: { name: `${f.mark} Quillstone and Upper Merrowdown Invitational Foursomes Championship` } });
    const page = await f.ctx.newPage();
    await open(page, "/registration");
    const bar = page.locator(".sp-top");
    await expectFitsAt320(page, phoneFoot(page), "the phone's foot", [
      bar.getByRole("link", { name: "Up to Home", exact: true }),
      bar.getByRole("link", { name: /^Switch event/ }),
      ...["Home", "Entries", "Tee times"].map((name) => tabs(page).getByRole("link", { name, exact: true })),
      moreButton(page),
    ]);

    await page.setViewportSize({ width: 320, height: 568 });
    await live(moreButton(page));
    await openMore(page);
    expect(await pageSidewaysPx(page), "the open sheet scrolls the page sideways").toBeLessThanOrEqual(0);
    expect(await overflowing(page), "something runs past the edge with the sheet open").toEqual([]);
    // Every row is a thumb's target, and the last thing in the sheet can be reached.
    // Read one element at a time with the utility-world calls (count, nth, innerText, boundingBox), never evaluateAll: the sheet is found by
    // its name, and Firefox 159 crashes the page when a named element is read from both script worlds (e2e/firefox-two-worlds.ts).
    const targets = sheet(page).locator(".sp-row, .sp-close, .sp-account-row");
    const small: { says: string; tall: number }[] = [];
    for (let i = 0, n = await targets.count(); i < n; i++) {
      const box = await targets.nth(i).boundingBox();
      small.push({ says: (await targets.nth(i).innerText()).trim(), tall: box ? box.height : 0 });
    }
    expect(small.length, "CONTROL: the sheet's rows were read").toBeGreaterThan(8);
    expect(small.filter((s) => s.tall < 43.5), "targets under 44px").toEqual([]);
    const out = sheet(page).getByRole("button", { name: "Sign out" });
    await out.scrollIntoViewIfNeeded();
    await expect(out).toBeInViewport();
  } finally {
    await f.done();
  }
});
