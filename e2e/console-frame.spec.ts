import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { openDisclosure } from "./console";
import { faceDrawn, faceTold } from "./console/which";
import { newRoundsDrawn } from "./console/rounds";
import { pageSidewaysPx } from "./overflow";
import { eventNoLongerThere } from "./open-event-gone";
import { clubToday } from "../src/lib/domain/club-clock";
import { isLaunched } from "../src/lib/domain/lifecycle-state";
import { addDays } from "../src/lib/domain/round-dates";
import { live } from "./live";
import { homeJobSays } from "./console/home";

/**
 * THE ORGANIZER'S DESKTOP FRAME (RD-15), WALKED AS A SECRETARY WALKS IT: one bar, one rail, one place for notices.
 *
 *   moves      from room to room by the rail, which marks where she is and where the event is; Switch event; the bar's More
 *   the day    Suspend play is still on the screen of every room, pressed here, and its band sits under the bar and over nothing
 *   the height what stands above a room, before (the address as everybody has it) and after (the new-look rooms), measured and
 *              written to the log as `SHELL` lines: the ceiling below is for the frame, the old figure is only compared with
 *   widths     1024 to 1920 with a long event name and a long club name: nothing scrolls sideways, every row is a 44px target
 *
 * The rooms are still "building", so the frame is asked for with `?stepper=1&build=1`, which never answers in production. The
 * plain address is opened too, and has no frame. On a phone this frame is not drawn: the phone's own is `phone-frame.spec.ts`.
 *
 *   publishes  from a set-up room that is not Home, by the rail's green box, ending with the event published in the database
 *   no event   the event she had open is gone: there is no rail, and the club's own screens still fill the window under the bar
 *
 * Saves (Suspend play, Publish), so the service worker is blocked. Memory: one context and one page a test.
 */

const ZONE = process.env.E2E_TZ || "America/New_York";
const NEW = "?stepper=1&build=1";
/** The bar (56) and the page's own air (20), and a little for a font. The strip and the event bar it replaces took 127 by reading. */
const ABOVE_A_ROOM = 80;
/** A phone's: its own bar (52), the page's air (14), and a little for a font. */
const ABOVE_A_PHONES_ROOM = 76;

const isWide = (page: Page) => (page.viewportSize()?.width ?? 0) > 820;

/** How far down the window the room itself starts: under the page's padding, and under the strip where one is drawn. */
const aboveTheRoom = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main.app-main") as HTMLElement;
    const strip = main.querySelector<HTMLElement>(".ls-folded");
    const at = strip && strip.getClientRects().length > 0 ? strip.getBoundingClientRect().bottom + parseFloat(getComputedStyle(strip).marginBottom) : main.getBoundingClientRect().top + parseFloat(getComputedStyle(main).paddingTop);
    return Math.round(at + window.scrollY);
  });


/** A room in the frame, drawn. */
async function open(page: Page, path: string) {
  await page.goto(`${path}${NEW}`);
  await expect(page.locator(".sh-rail"), `${path} has no rail`).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".sh-bar"), `${path} has no top bar`).toBeVisible();
}

const twoDays = (today: string, first: number) => ({
  event: { dates: "Two days", startOn: addDays(today, first), endOn: addDays(today, first + 1) },
  rounds: [
    { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, first) },
    { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, first + 1) },
  ],
});

test("she moves by the rail, opens another event from it, and finds the rest behind More", async ({ browser, baseURL, browserName }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "frame", ...twoDays(clubToday(ZONE), 3) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    // AS EVERYBODY HAS IT. While every room is only a preview: no frame, at any size, and the strip is where it was. The day a room is on
    // for everybody (`CONSOLE_SCREENS`) this address must have the frame, whole, and there is no "before" left to measure.
    await page.goto(`/registration?bust=${Date.now()}`);
    const strip = page.locator("section.ls.ls-folded");
    const frame = page.locator(".sh-bar, .sh-rail, .sp-top, .sp-foot");
    const face = await faceDrawn(page, "frame", "Entries' frame", { old: strip, new: page.locator(isWide(page) ? ".sh-bar" : ".sp-top") });
    let before: number | null = null;
    if (face === "new") {
      await expect(page.locator(isWide(page) ? ".sh-rail" : ".sp-foot"), "the plain address has half a frame").toBeVisible();
      await expect(strip, "the plain address draws the strip under the frame").toBeHidden();
    } else {
      await expect(strip, "the plain address lost its strip").toBeVisible({ timeout: 30_000 });
      // Not only hidden: no part of either frame, a desk's or a phone's, is sent at all.
      await expect(frame, "a frame is drawn for everybody").toHaveCount(0);
      before = await aboveTheRoom(page);
    }

    if (!isWide(page)) {
      // A PHONE HAS A FRAME OF ITS OWN on a new-look room (RD-16, `phone-frame.spec.ts`), and none of the desktop's.
      await page.goto(`/registration${NEW}`);
      await expect(page.locator(".sp-top"), "the phone has no top bar").toBeVisible({ timeout: 30_000 });
      await expect(page.locator(".sp-foot"), "the phone has no tabs").toBeVisible();
      await expect(page.locator(".sh-bar")).toBeHidden();
      await expect(page.locator(".sh-rail")).toBeHidden();
      const after = await aboveTheRoom(page);
      console.log(`SHELL ${JSON.stringify({ project: testInfo.project.name, width: page.viewportSize()?.width, path: "/registration", before, after })}`);
      expect(after, `the phone's room starts ${after}px down`).toBeLessThanOrEqual(ABOVE_A_PHONES_ROOM);
      if (before !== null) expect(after, `the phone's room starts no lower than it did (${before}px)`).toBeLessThan(before);
      expect(errors).toEqual([]);
      return;
    }

    await open(page, "/registration");
    const rail = page.locator(".sh-rail");
    const where = page.getByRole("region", { name: "Where this tournament is" });
    await expect(where, "the rail does not name the event").toContainText(`${f.mark} event`);
    await expect(where).toHaveCount(1);
    const after = await aboveTheRoom(page);
    console.log(`SHELL ${JSON.stringify({ project: testInfo.project.name, width: page.viewportSize()?.width, path: "/registration", before, after })}`);
    expect(after, `the room starts ${after}px down`).toBeLessThanOrEqual(ABOVE_A_ROOM);
    if (before !== null) expect(after, `the frame stands no lower than the bands it replaced (${before}px)`).toBeLessThan(before);
    // What the frame says, nothing else says.
    await expect(page.locator(".event-context-bar")).toBeHidden();
    // The bar sets its own display on the element, which beats a plain rule in the sheet: it must be hidden by the sheet, and the room
    // must stand directly under the bar and its air (the ceiling above is only the outside limit; 14 Dec the room stood 115px down).
    await expect(page.locator(".event-context-bar"), "the old event bar is still drawn beside the rail").toHaveCSS("display", "none");
    const under = await page.evaluate(() => {
      const bar = document.querySelector(".sh-bar")!.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(document.querySelector("main.app-main")!).paddingTop);
      return Math.round(bar.bottom + pad);
    });
    expect(Math.abs(after - under), `the room starts ${after}px down, not ${under}px: something stands between the bar and the room`).toBeLessThanOrEqual(2);
    await expect(page.locator("section.ls")).toBeHidden();

    await expect(rail.locator('a[aria-current="page"]')).toHaveText("Entries");
    await expect(rail.locator('li[aria-current="step"]')).toHaveCount(1);

    // BY THE RAIL, room to room: the address moves, the preview is kept, the mark follows, the Now stays where the event is.
    const now = await rail.locator('li[aria-current="step"]').getAttribute("data-key");
    for (const [name, path] of [["Event details", "/event"], ["Rounds & formats", "/stages"], ["Score entry", "/entry"], ["Leaderboard", "/leaderboard"], ["Home", "/dashboard"]]) {
      await rail.getByRole("link", { name, exact: true }).click();
      await expect(page, `${name} did not open`).toHaveURL(new RegExp(`${path}(/[a-z]+)?\\?stepper=1&build=1`), { timeout: 30_000 });
      await expect(rail.locator('a[aria-current="page"]'), `${name} is not marked as here`).toHaveText(name);
      expect(await rail.locator('li[aria-current="step"]').getAttribute("data-key"), "the Now moved because she did").toBe(now);
    }
    // ON HOME what is next is the page's, said once in Home's card (K7, H2; it was the stepper's Now box, which is not drawn there
    // any more): the rail has none, and what it lists is not listed again.
    await expect(homeJobSays(page)).toBeVisible();
    await expect(page.locator(".ls-now"), "the stepper says the Now a second time on Home").toHaveCount(0);
    await expect(page.locator("section.ls .ls-track")).toBeHidden();
    await expect(rail.locator(".sh-now")).toHaveCount(0);

    // THE FRAME IS THE CONSOLE'S, NOT A ROOM'S: the screens outside every room have it too (one bar, one rail, and no sidebar of the
    // old kind), so no page swaps one whole frame for another on her way round.
    for (const path of ["/print", "/series", "/guide", "/tournaments"]) {
      await open(page, path);
      await expect(page.locator(".sh-bar"), `${path}: not one bar`).toHaveCount(1);
      await expect(page.locator(".sh-rail"), `${path}: not one rail`).toHaveCount(1);
      await expect(page.locator(".app-sidebar:not(.sh-frame)"), `${path}: the old sidebar is drawn beside the frame`).toHaveCount(0);
    }
    await open(page, "/registration");

    // MORE: open, Escape shuts it and gives the place back, and a press outside shuts it.
    const more = page.getByRole("button", { name: "More", exact: true });
    const panel = page.locator(".sh-panel");
    await openDisclosure(more);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(panel.getByLabel("Viewing as")).toBeVisible();
    await expect(panel.getByRole("link", { name: /^Your account/ })).toHaveAttribute("href", /^\/account/);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(more).toBeFocused();
    await more.click();
    await expect(panel).toBeVisible();
    await page.locator("main.app-main").click({ position: { x: 4, y: 4 } });
    await expect(panel).toBeHidden();

    // THE KEYBOARD goes bar, rail, room. (Safari's Tab passes links by unless its owner asks, so it is asked of the others.)
    if (browserName !== "webkit") {
      await more.focus();
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest(".sh-rail")), "Tab from the bar did not reach the rail").toBe(true);
      const last = rail.locator("a[href], summary").last();
      await last.focus();
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest("main.app-main")), "Tab from the rail did not reach the room").toBe(true);
    }

    // ANOTHER EVENT, one press, at the top of the rail.
    await rail.getByRole("link", { name: "Switch event" }).click();
    await expect(page).toHaveURL(/\/tournaments/, { timeout: 30_000 });
    await expect(page.locator('.sh-club a[aria-current="page"]')).toHaveText("Events");
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("on the day of play Suspend play is on every room, and its band sits under the bar with nothing between them", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "frameday", saves: true, ...twoDays(clubToday(ZONE), 0) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    for (const path of ["/registration", "/entry", "/event"]) {
      await page.goto(`${path}${NEW}`);
      await expect(page.getByRole("button", { name: "Suspend play" }), `${path} offers no Suspend play`).toBeEnabled({ timeout: 30_000 });
    }
    const reason = page.getByLabel("Reason (optional)");
    await expect(async () => {
      if (!(await reason.isVisible())) await page.getByRole("button", { name: "Suspend play" }).click();
      await expect(reason).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await reason.fill("zz lightning");
    await page.getByRole("button", { name: "Suspend play now" }).click();
    const band = page.locator(".console-play-status");
    await expect(band).toContainText("Play is suspended", { timeout: 20_000 });

    if (isWide(page)) {
      const gap = async () => {
        const [b, s] = [await page.locator(".sh-bar").boundingBox(), await band.boundingBox()];
        expect(b, "CONTROL: no bar").not.toBeNull();
        expect(s, "CONTROL: no band").not.toBeNull();
        return s!.y - (b!.y + b!.height);
      };
      const atTop = await gap();
      expect(atTop, "something stands between the bar and the notice").toBeLessThanOrEqual(24);
      expect(atTop, "the notice is behind the bar").toBeGreaterThanOrEqual(-1);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(gap, { message: "scrolled, the band is not under the bar" }).toBeGreaterThanOrEqual(-1);
      // And it moves with her: the next room has it too, still under the bar.
      await page.locator(".sh-rail").getByRole("link", { name: "Entries", exact: true }).click();
      await expect(page).toHaveURL(/\/registration/, { timeout: 30_000 });
      await expect(band).toContainText("Play is suspended");
      expect(await gap()).toBeGreaterThanOrEqual(-1);
    }
    expect((await prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { playSuspendedNote: true } })).playSuspendedNote).toBe("zz lightning");
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("from a set-up room that is not Home she publishes by the rail's green box, and stays where she was", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "framepub", saves: true, ...twoDays(clubToday(ZONE), 3) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    if (!isWide(page)) return; // the phone's Now line is walked by `phone-frame.spec.ts`; the rail is a desktop's
    expect(isLaunched(await f.status()), "CONTROL: the fixture's event is already published").toBe(false);
    // Money: a room with no foot of its own yet, so the rail says what is next.
    await open(page, "/money");
    const publish = page.locator(".sh-rail").getByRole("button", { name: "Publish to players" });
    await expect(publish, "the rail offers no Publish").toBeVisible({ timeout: 30_000 });
    await expect(publish, "the rail refuses an event the dialog would publish").not.toHaveAttribute("aria-disabled", "true");
    await live(publish, "Publish to players");
    const dialog = page.getByRole("dialog");
    // A press before the page has hydrated lands on nothing: press until the dialog is there.
    await expect(async () => {
      if (!(await dialog.isVisible())) await publish.click();
      await expect(dialog, "the press opened no dialog").toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Publish to players" }).click();
    await expect.poll(() => f.status().then(isLaunched), { timeout: 30_000, message: "the press did not publish the event" }).toBe(true);
    // She is where she pressed it, and the rail has no Publish left to offer.
    await expect(page).toHaveURL(/\/money/);
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(page.locator(".sh-rail").getByRole("button", { name: "Publish to players" })).toHaveCount(0, { timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("on Rounds & formats what is next is said once: by the room's Dock where the room is on, by the rail where it is off", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "framenow", ...twoDays(clubToday(ZONE), 3) });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    if (!isWide(page)) return; // the rail is a desktop's; the phone's line, drawn only where there is a press, is walked by the unit rows
    // The address as everybody has it, then with every room shown. Built with Rounds alone switched off (`CONSOLE_SCREENS`), the first
    // is its old screen inside the frame, which is the walk this row is for; it holds whichever rooms are on.
    for (const address of [`/stages?bust=${Date.now()}`, `/stages${NEW}`]) {
      await page.goto(address);
      const docked = (await newRoundsDrawn(page)) !== null;
      const framed = faceTold(page.url(), "frame") === "new";
      const strip = page.locator("section.ls.ls-folded");
      const nextIsSaidBy = framed ? page.locator(".sh-rail") : strip;
      await expect(nextIsSaidBy, `${address}: no rail, or the old screen lost its strip, and nothing says what is next`).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("main [data-dock]"), `${address}: the room's own Dock`).toHaveCount(docked ? 1 : 0);
      await expect(page.locator(".sh-rail .sh-now"), `${address}: the rail's Now`).toHaveCount(framed && !docked ? 1 : 0);
      if (framed) await expect(strip, `${address}: the strip says it a second time under the frame`).toBeHidden();
    }
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});

test("from 1024 to 1920, with long names, nothing scrolls sideways and every row is a target", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const f = await statusFixture(browser, baseURL, testInfo, { family: "framewide", ...twoDays(clubToday(ZONE), 3) });
  const club = await prisma.organization.findUniqueOrThrow({ where: { id: f.orgId }, select: { name: true } });
  try {
    await prisma.event.update({ where: { id: f.eventId }, data: { name: `${f.mark} Quillstone and Upper Merrowdown Invitational Foursomes Championship` } });
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE, name: `${f.mark} Quillstone and Upper Merrowdown Golf and Country Club` } });
    const page = await f.ctx.newPage();
    if (!isWide(page)) {
      await page.goto(`/registration${NEW}`);
      await expect(page.locator(".sp-foot")).toBeVisible({ timeout: 30_000 });
      expect(await pageSidewaysPx(page), "the phone scrolls sideways").toBeLessThanOrEqual(0);
      return;
    }
    for (const width of [821, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "/registration");
      expect(await pageSidewaysPx(page), `${width} scrolls sideways`).toBeLessThanOrEqual(0);
      const small = await page.locator(".sh-row, .sh-top-link, .sh-more, .sh-switch, .sh-press").evaluateAll((els) =>
        els.filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().height < 43.5).map((e) => `${e.textContent?.trim()} ${e.getBoundingClientRect().height}`),
      );
      expect(small, `${width}: targets under 44px`).toEqual([]);
      // Every door of the bar is inside the window and none lies over another: the club's name is what gives way.
      const doors = await page.locator(".sh-bar .sh-top-link, .sh-bar .sh-more").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]));
      expect(doors.length, "the bar's doors were not read").toBeGreaterThan(4);
      for (const [i, [left, right]] of doors.entries()) {
        expect(right, `${width}: door ${i + 1} runs off the window`).toBeLessThanOrEqual(width);
        if (i > 0) expect(left, `${width}: door ${i + 1} lies over the one before`).toBeGreaterThanOrEqual(doors[i - 1][1] - 0.5);
      }
      // The words' own width against the box they sit in (a Range, so it is not the page-sideways measure the 320 check owns).
      const name = await page.locator(".sh-name").evaluate((e) => {
        const words = document.createRange();
        words.selectNodeContents(e);
        return { over: Math.round(words.getBoundingClientRect().width - e.getBoundingClientRect().width), height: e.clientHeight };
      });
      expect(name.over, `${width}: the event's name is cut`).toBeLessThanOrEqual(0);
    }
  } finally {
    await prisma.organization.update({ where: { id: f.orgId }, data: { name: club.name } });
    await f.done();
  }
});

test("on a laptop the rail's head stays: the event, what is next and the marked room are all in view", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const f = await statusFixture(browser, baseURL, testInfo, { family: "framehead", ...twoDays(clubToday(ZONE), 3) });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    if (!isWide(page)) return;
    await page.setViewportSize({ width: 1024, height: 768 });
    // Money: a room with no foot of its own yet, so the rail says what is next.
    await open(page, "/money");
    const rail = page.locator(".sh-rail");
    const box = async (sel: string) => {
      const b = await page.locator(sel).first().boundingBox();
      expect(b, `CONTROL: ${sel} was not drawn`).not.toBeNull();
      return b!;
    };
    // Send the rail to its foot, as a person scrolling the list does: the head stays at its top.
    await rail.evaluate((e) => {
      e.scrollTop = e.scrollHeight;
    });
    const r = await box(".sh-rail");
    const name = await box(".sh-name");
    const now = await box(".sh-now");
    expect(name.y, "the event's name scrolled away").toBeGreaterThanOrEqual(r.y - 1);
    expect(now.y + now.height, "what is next is cut by the window").toBeLessThanOrEqual(768);
    expect(now.y, "what is next scrolled away").toBeGreaterThanOrEqual(r.y - 1);
    // And the marked row is brought into view below the head, not under it.
    await page.goto(`/money${NEW}`);
    await expect(rail).toBeVisible({ timeout: 30_000 });
    const head = await box(".sh-event");
    const here = await box('.sh-rail a[aria-current="page"]');
    expect(here.y, "the marked room is under the head").toBeGreaterThanOrEqual(head.y + head.height - 1);
    expect(here.y + here.height, "the marked room is below the window").toBeLessThanOrEqual(768);
  } finally {
    await f.done();
  }
});

test("with no event open the club's own screens fill the window under the bar, in light and in dark", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, { family: "frameclub", ...twoDays(clubToday(ZONE), 3) });
  try {
    // The event this browser had open was deleted on another device. The club has another, so its screens still open: with no rail,
    // because the rail is an event's.
    await eventNoLongerThere(f.ctx, baseURL!);
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const wide = isWide(page);
    // A phone project keeps its own window: 320 on the small one.
    for (const width of wide ? [834, 1280] : [page.viewportSize()!.width]) {
      if (wide) await page.setViewportSize({ width, height: 900 });
      for (const ground of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: ground });
        for (const path of ["/tournaments", "/roster", "/organization"]) {
          await page.goto(`${path}${NEW}`);
          const at = `${path} at ${width}, ${ground}`;
          if (wide) {
            await expect(page.locator(".sh-bar"), `CONTROL: ${at} has no top bar`).toBeVisible({ timeout: 30_000 });
            await expect(page.locator(".sh-rail"), `CONTROL: ${at} has a rail, so this is not the screen with no event open`).toHaveCount(0);
          }
          const main = page.locator("main.app-main");
          await expect(main.locator("h1").first(), `${at}: the screen under the bar is empty`).toHaveText(/\S/, { timeout: 30_000 });
          const box = await main.boundingBox();
          expect(box, `${at}: nothing is drawn under the bar`).not.toBeNull();
          // The page's own widest is 1220 (`app/(app)/layout.tsx`).
          expect(Math.round(box!.width), `${at}: the screen does not fill the window`).toBeGreaterThanOrEqual(Math.min(width, 1220) - 20);
          expect(box!.x, `${at}: the screen starts past the window's edge`).toBeLessThanOrEqual(1);
          await expect(main.locator("h1").first(), `${at}: the title is not in view`).toBeInViewport();
          expect(await pageSidewaysPx(page), `${at} scrolls sideways`).toBeLessThanOrEqual(0);
        }
      }
    }
    expect(errors).toEqual([]);
  } finally {
    await f.done();
  }
});
