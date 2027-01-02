import { test, expect, type BrowserContext, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent } from "./rounds-fixture";
import * as events from "./console/events";
import { pageSidewaysPx } from "./overflow";
import { consoleUrl } from "../src/lib/console-url";
import { DELETED_COOKIE, deletedLine } from "../src/lib/domain/deleted-words";

/**
 * THE CLUB HOME IN THE NEW LOOK (page 87, `/choose`): a chooser in one column. My events, which one is mine to run, the way to a
 * new one. Rows 1 to 5, 7 and 9 of the design's list; what the server's markup alone can prove is `club-home.test.tsx`.
 *
 *   journey: set up an event, and every visit after it. Who: the secretary (and anybody signed in with no event open). Just
 *   before: they signed in, or left an event for the list. Just after: the event's Home, or the create's own first line.
 *
 * The screen is behind its "building" switch, so it is opened at the preview's address (`consoleUrl(.., "build")`).
 * Fixture: one zz-marked club per test, invented names, `@example.invalid`, dropped in a `finally`.
 * Memory: light (one page, one club, no second context).
 */

const LIST = consoleUrl("/choose?stay=1", "build");
// Over 80 letters with the club's mark before it: the longest name a row has to hold.
const LONG = "zz Heath and zz Moor Autumn Medal with Greensomes for Members and Their Guests 2027";

const signedIn = (context: BrowserContext, baseURL: string, session: string) => context.addCookies([{ name: "ng_session", value: session, url: baseURL }]);

/** The club home in the new look, drawn: its own <main>, with the greeting in it. */
async function openHome(page: Page, address = LIST): Promise<Locator> {
  await page.goto(address);
  const home = page.locator("main.ch");
  await expect(home.getByRole("heading", { level: 1 }), "the new look was not drawn").toBeVisible({ timeout: 30_000 });
  return home;
}

/** One event's row: the whole row is the press. */
const rowOf = (home: Locator, name: string): Locator => home.getByRole("button", { name });

/** Which event this browser has open, by the app's own record of it. */
const openEvent = async (context: BrowserContext) => (await context.cookies()).find((c) => c.name === "ng_active_event")?.value ?? "";

const box = async (of: Locator, what: string) => {
  const b = await of.boundingBox();
  expect(b, `${what} is not drawn`).not.toBeNull();
  return b!;
};

test.describe("@redesign the club home, calm", () => {
  test("four events: each row opens its own event", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-ch-four-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    try {
      const club = await makeClub(mark);
      const made = [];
      for (const name of ["Heath Medal", "Moor Stableford", "Heath Foursomes", "Moor Cup"]) made.push((await makeEvent(club, name, { stages: [{}], players: 2 })).event);
      await signedIn(context, baseURL!, club.session);

      for (const event of made) {
        const home = await openHome(page);
        await expect(home.getByRole("heading", { name: "Your events (4)", exact: true })).toBeVisible();
        for (const other of made) await expect(rowOf(home, other.name), `${other.name} has no row`).toHaveCount(1);
        // A chooser: with events there is no filled press, and the create is shut under its own row.
        await expect(home.locator(".btn-primary:visible, .c-primary:visible"), "a filled press on a chooser").toHaveCount(0);
        await rowOf(home, event.name).click();
        await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
        expect(await openEvent(context), `${event.name}'s row opened another event`).toContain(event.id);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("two quick taps on the second row: that event's Home opens, and nothing on Home is opened or changed", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-ch-taps-${testInfo.project.name}`;
    try {
      const club = await makeClub(mark);
      const made = [];
      for (const name of ["Heath Medal", "Moor Stableford", "Heath Foursomes"]) made.push((await makeEvent(club, name, { stages: [{}], players: 2 })).event);
      await signedIn(context, baseURL!, club.session);
      const home = await openHome(page);

      // Newest first, so the second row is the second one made last.
      const second = made[1];
      const rows = home.locator(":scope > div > form > button.card");
      await expect(rows).toHaveCount(3);
      await expect(rows.nth(1), "the list is not newest first").toContainText(second.name);
      const before = await prisma.event.findUniqueOrThrow({ where: { id: second.id }, select: { status: true, name: true, _count: { select: { players: true, stages: true } } } });

      // The second tap comes as Home takes the list's place: whatever stands there by then is under the finger.
      const spot = await rows.nth(1).boundingBox();
      if (!spot) throw new Error("the second row has no box");
      await rows.nth(1).click();
      await page.waitForURL(/\/dashboard/, { timeout: 60_000, waitUntil: "commit" });
      await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
      await expect(page.locator("main").getByRole("heading", { level: 1 }), "Home was not drawn").toContainText(second.name, { timeout: 30_000 });
      expect(await openEvent(context), "the second tap opened another event").toContain(second.id);
      expect(new URL(page.url()).pathname, "the second tap went on from Home").toBe("/dashboard");
      await expect(page.getByRole("dialog"), "the second tap opened something on Home").toHaveCount(0);
      const after = await prisma.event.findUniqueOrThrow({ where: { id: second.id }, select: { status: true, name: true, _count: { select: { players: true, stages: true } } } });
      expect(after, "the second tap changed the event").toEqual(before);
    } finally {
      await dropClub(mark);
    }
  });

  test("no events: the create is open and is the one filled press", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-ch-none-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    try {
      const club = await makeClub(mark);
      await signedIn(context, baseURL!, club.session);
      const home = await openHome(page, consoleUrl("/choose", "build"));
      const create = events.form(page, "gate");
      await expect(create, "the create is behind a press").toBeVisible();
      await page.locator('[data-create-event="gate"][data-create-live="true"]').waitFor({ state: "attached", timeout: 30_000 });

      // No list, so no heading over one and no row that opens the create: it is already open.
      await expect(home.getByRole("heading", { name: /^Your events/ })).toHaveCount(0);
      await expect(home.locator("details.ch-new")).toHaveCount(0);
      await expect(home.locator(":scope > div > form > button.card")).toHaveCount(0);

      // The one filled press of the screen is the create's own.
      const filled = home.locator(".btn-primary:visible, .c-primary:visible");
      await expect(filled).toHaveCount(1);
      await expect(create.locator("[data-dock] .c-primary")).toHaveCount(1);

      // The quiet rows stand under it, the round code among them.
      const createBox = await box(create, "the create");
      for (const name of ["Events you play in", "Just playing a round?", "Enter a round code"]) {
        const row = home.getByRole("link", { name, exact: true });
        await expect(row).toBeVisible();
        expect((await box(row, name)).y, `${name} stands over the create`).toBeGreaterThanOrEqual(createBox.y + createBox.height - 1);
        expect((await box(row, name)).height, `${name} is under 56 high`).toBeGreaterThanOrEqual(55);
      }
      expect(await pageSidewaysPx(page), "the screen scrolls sideways").toBeLessThanOrEqual(0);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("one event: sent straight in; with stay, the list, and New event opens the create beneath itself", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-ch-one-${testInfo.project.name}`;
    try {
      const club = await makeClub(mark);
      const { event } = await makeEvent(club, "Heath Medal", { stages: [{}], players: 2 });
      await signedIn(context, baseURL!, club.session);

      // Nothing to choose between: most people never see this screen.
      await page.goto(consoleUrl("/choose", "build"));
      await page.waitForURL(/\/dashboard/, { timeout: 60_000 });

      const home = await openHome(page);
      await expect(home.getByRole("heading", { name: "Your events (1)", exact: true })).toBeVisible();
      const row = rowOf(home, event.name);
      await expect(row).toBeVisible();

      // The create is shut under its own row, and opening it moves nothing above it.
      const create = events.form(page, "gate");
      await expect(create).toBeHidden();
      const opener = home.locator("details.ch-new > summary");
      await expect(opener).toHaveText("New event");
      await opener.scrollIntoViewIfNeeded();
      const [rowWas, openerWas] = [await box(row, "the row"), await box(opener, "New event")];
      await opener.click();
      await expect(create).toBeVisible();
      expect((await box(row, "the row")).y, "the row moved when the create opened").toBe(rowWas.y);
      expect((await box(opener, "New event")).y, "New event moved when it opened").toBe(openerWas.y);
      expect((await box(create, "the create")).y, "the create opened over its own row").toBeGreaterThanOrEqual(openerWas.y + openerWas.height - 1);

      // "Not you?" is the same way out as Sign out: one press, 48 high, alone on its line.
      const you = home.locator(".ch-you");
      const secretary = await prisma.user.findUniqueOrThrow({ where: { id: club.userId }, select: { name: true } });
      await expect(you).toContainText(`Signed in as ${secretary.name}. Not you?`);
      await expect(you.locator("a, button, summary")).toHaveCount(1);
      const out = you.getByRole("button", { name: "Sign out", exact: true });
      expect((await box(out, "Sign out after Not you?")).height).toBeGreaterThanOrEqual(48);
      await out.click();
      await page.waitForURL((url) => url.pathname !== "/choose", { timeout: 60_000 });
      await page.goto(LIST);
      expect(new URL(page.url()).pathname, "still signed in after Not you? Sign out").not.toBe("/choose");
    } finally {
      await dropClub(mark);
    }
  });

  test("Sign out takes two presses, is last in its list, and Tab reaches it", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-ch-out-${testInfo.project.name}`;
    try {
      const club = await makeClub(mark);
      for (const name of ["Heath Medal", "Moor Stableford"]) await makeEvent(club, name, { stages: [{}], players: 2 });
      await signedIn(context, baseURL!, club.session);
      const home = await openHome(page);
      await expect(home.getByRole("heading", { name: "Your events (2)", exact: true })).toBeVisible();

      const bar = home.locator("header.ch-bar");
      const caret = bar.locator("summary");
      const menu = bar.locator(".ch-menu");
      const account = menu.getByRole("link", { name: "Your account", exact: true });
      const out = menu.getByRole("button", { name: "Sign out", exact: true });
      // One press is not enough: until the caret is pressed, the bar has no Sign out to hit in passing.
      await expect(out).toBeHidden();
      expect((await box(caret, "the caret")).height).toBeGreaterThanOrEqual(48);
      const heading = home.getByRole("heading", { level: 1 });
      const headingWas = await box(heading, "the greeting");

      await caret.click();
      await expect(account).toBeVisible();
      await expect(out).toBeVisible();
      await expect(menu.locator("a, button")).toHaveCount(2);
      await expect(menu.locator("a, button").last(), "Sign out is not last in its list").toHaveText(/Sign out/);
      const [accountBox, outBox] = [await box(account, "Your account"), await box(out, "Sign out")];
      expect(outBox.y - (accountBox.y + accountBox.height), "Sign out is not 24 clear of Your account").toBeGreaterThanOrEqual(24);
      expect(outBox.height).toBeGreaterThanOrEqual(48);
      expect(outBox.x + outBox.width, "the menu runs off the screen").toBeLessThanOrEqual(page.viewportSize()!.width);
      // The menu lies over the page: opening it moved nothing.
      expect((await box(heading, "the greeting")).y, "the page moved when the menu opened").toBe(headingWas.y);

      // A tap anywhere else shuts it, and presses nothing.
      await page.mouse.click(headingWas.x + 4, headingWas.y + 4);
      await expect(out).toBeHidden();
      expect(new URL(page.url()).pathname).toBe("/choose");

      // By keyboard: the caret opens it, and Tab reaches Sign out (one or two, as the engine counts a link).
      await caret.focus();
      await page.keyboard.press("Enter");
      await expect(out).toBeVisible();
      await page.keyboard.press("Tab");
      if ((await page.evaluate(() => document.activeElement?.tagName)) !== "BUTTON") await page.keyboard.press("Tab");
      await expect(out, "Tab does not reach Sign out").toBeFocused();

      // The write press, and it holds over a reload: the session is gone.
      await out.click();
      await page.waitForURL((url) => url.pathname !== "/choose", { timeout: 60_000 });
      await expect(page.locator("body"), "nothing was drawn after signing out").toBeVisible();
      await page.reload();
      await page.goto(LIST);
      expect(new URL(page.url()).pathname, "signed in again after a reload").not.toBe("/choose");
    } finally {
      await dropClub(mark);
    }
  });

  test("a deleted event: its line once, in the notices, gone on reload", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-ch-gone-${testInfo.project.name}`;
    try {
      const club = await makeClub(mark);
      for (const name of ["Heath Medal", "Moor Stableford"]) await makeEvent(club, name, { stages: [{}], players: 2 });
      await signedIn(context, baseURL!, club.session);
      // The line a delete leaves for the next screen, written by the app's own writer and carried as the delete carries it.
      const line = deletedLine({ name: `${mark} Moor Cup`, players: 0, movedTo: "", noneLeft: false });
      await context.addCookies([{ name: DELETED_COOKIE, value: encodeURIComponent(line), url: baseURL! }]);

      const home = await openHome(page);
      const said = page.locator("[data-deleted-notice]");
      await expect(said).toHaveCount(1);
      await expect(said).toHaveText(line);
      await expect(home.locator(".ch-notices [data-deleted-notice]"), "the line is not in the notices").toHaveCount(1);
      // The notices' one place: under "Not you?", over the heading and every row.
      const saidBox = await box(said, "the line");
      const you = await box(home.locator(".ch-you"), "Not you?");
      expect(saidBox.y, "the line stands over the greeting").toBeGreaterThanOrEqual(you.y + you.height - 1);
      expect(saidBox.y + saidBox.height, "the line stands under the list").toBeLessThanOrEqual((await box(home.getByRole("heading", { name: "Your events (2)", exact: true }), "the heading")).y + 1);

      // Said once: the screen takes the line away itself, and a reload does not say it again.
      await expect.poll(async () => (await context.cookies()).some((c) => c.name === DELETED_COOKIE), { message: "the line was kept for a second telling" }).toBe(false);
      await page.reload();
      await expect(home.getByRole("heading", { name: "Your events (2)", exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("[data-deleted-notice]"), "a reload said it again").toHaveCount(0);
    } finally {
      await dropClub(mark);
    }
  });

  test("320: a name of 80 letters, a role and the via tag on one row", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-ch-320-${testInfo.project.name}`;
    try {
      const club = await makeClub(mark);
      const { event } = await makeEvent(club, LONG, { stages: [{}], players: 2 });
      await makeEvent(club, "Moor Cup", { stages: [{}], players: 2 });
      expect(event.name.length, "CONTROL: the name is 80 letters or more").toBeGreaterThanOrEqual(80);
      await signedIn(context, baseURL!, club.session);
      await page.setViewportSize({ width: 320, height: 568 });
      const home = await openHome(page);

      const row = rowOf(home, event.name);
      await expect(row).toBeVisible();
      const name = row.getByText(event.name, { exact: true });
      const tags = row.locator(".tag");
      // The secretary reaches it through the club, so the row carries both: what they are there, and why they see it.
      await expect(tags, "the row does not carry a role and a via tag").toHaveCount(2);
      const via = tags.filter({ hasText: /^\s*via\s+\S/ });
      const role = tags.filter({ hasNotText: /^\s*via\s/ });
      await expect(via).toHaveCount(1);
      await expect(role).toHaveCount(1);
      await expect(role).toHaveText(/\S/);

      const [rowBox, nameBox, roleBox, viaBox] = [await box(row, "the row"), await box(name, "the name"), await box(role, "the role"), await box(via, "the via tag")];
      expect(rowBox.height, "the row is under 64 high").toBeGreaterThanOrEqual(64);
      // Two lines at most, and it did need the second (CONTROL): a line of 16 is about 20 to 26 high.
      expect(nameBox.height, "CONTROL: the long name fits one line, so nothing was tried").toBeGreaterThan(30);
      expect(nameBox.height, "the name takes more than two lines").toBeLessThanOrEqual(54);
      for (const [what, b] of [["the role", roleBox], ["the via tag", viaBox]] as const) {
        expect(b.x, `${what} dropped under the name`).toBeGreaterThanOrEqual(nameBox.x + nameBox.width - 1);
        expect(b.x + b.width, `${what} runs past the row`).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
        expect(b.y, `${what} is outside the row`).toBeGreaterThanOrEqual(rowBox.y);
        expect(b.y + b.height, `${what} is outside the row`).toBeLessThanOrEqual(rowBox.y + rowBox.height + 1);
      }
      expect(viaBox.y, "via is not under the role").toBeGreaterThanOrEqual(roleBox.y + roleBox.height - 1);
      expect(rowBox.x + rowBox.width, "the row runs off the phone").toBeLessThanOrEqual(321);
      expect(await pageSidewaysPx(page), "the screen scrolls sideways").toBeLessThanOrEqual(0);

      // The row still opens its event at this width.
      await row.click();
      await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
      expect(await openEvent(context)).toContain(event.id);
    } finally {
      await dropClub(mark);
    }
  });
});
