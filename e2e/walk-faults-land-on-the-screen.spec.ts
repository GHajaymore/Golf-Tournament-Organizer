import { test, expect, type Page } from "./coverage";
import { expectAtLeastPx } from "./at-least-px";
import { landingSettled } from "./landing-settled";
import { pageSidewaysPx } from "./overflow";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * TWO THINGS A WALK FOUND, EACH PROVED BY WHERE THE BOX ENDS UP ON THE SCREEN.
 *
 * F-WALK-2. On a phone the Tournaments table is wider than the screen, so the bin, the tick and the
 * delete question were off the edge (or squeezed into a 220px span). At 320, 375 and 393 the bin is
 * pressed, and the question, the tick and the cross must all be inside the viewport, 44px to press,
 * with the page not scrolling sideways. Nothing is deleted: the walk ends on "Keep".
 *
 * F-WALK-3. Pressing "Sign in" on the landing page went past the form (the email box ended 210px
 * ABOVE the screen at 1280x800, 1006px down on a phone). After a real press the email box must be
 * inside the viewport and under the sticky header at 320, 375, 393, 1139 and 1280.
 *
 * F-WALK-2 makes its own club, with two tournaments, and signs in as its secretary: no project is signed in
 * by itself, and a list nobody owns draws no bin (the first run stood on the front door and found none).
 *
 * WHAT IT CANNOT SEE: the held (before launch) page, where the owners' box is folded behind a link. CI and previews
 * are not held TODAY, but they can be (`holdRule`, sign-in-gate.ts, when SIGNIN_ALLOW_EMAILS names somebody), so only
 * the open page is walked here; the held page is checked on production after the deploy.
 */

const PHONES = [320, 375, 393] as const;
const DESKTOPS = [1139, 1280] as const;
/**
 * HOW MUCH OF THE PAGE A PHONE REALLY SHOWS: its browser's bars take the rest. At 800px tall the open page's email
 * box was inside the "screen" with the fault put back whole (breaks/1784-2, B2 and B4 not caught).
 */
const SEEN: Record<number, number> = { 320: 454, 375: 553, 393: 659 };
const tall = (width: number) => SEEN[width] ?? 800;

async function insideTheScreen(page: Page, selector: string, what: string, top = 0) {
  await expect
    .poll(
      async () =>
        page.evaluate(
          ({ selector, top }) => {
            const el = [...document.querySelectorAll(selector)].find((e) => (e as HTMLElement).offsetParent !== null || e.getClientRects().length > 0);
            if (!el) return "not found";
            const r = el.getBoundingClientRect();
            const w = window.innerWidth;
            const h = window.innerHeight;
            const ok = r.left >= -0.5 && r.right <= w + 0.5 && r.top >= top - 0.5 && r.bottom <= h + 0.5 && r.width > 0 && r.height > 0;
            return ok ? "inside" : `outside: left ${Math.round(r.left)} right ${Math.round(r.right)} top ${Math.round(r.top)} bottom ${Math.round(r.bottom)} (screen ${w}x${h}, floor ${top})`;
          },
          { selector, top },
        ),
      { message: `${what} is on the screen`, timeout: 10_000 },
    )
    .toBe("inside");
}

test.describe("F-WALK-2: the Tournaments list's delete question is on the screen", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });
  for (const width of [...PHONES, ...DESKTOPS]) {
    test(`at ${width}px wide`, async ({ page, context, baseURL }, testInfo) => {
      const phone = (PHONES as readonly number[]).includes(width);
      test.skip(testInfo.project.name === "small-phone" && width !== 320, "one phone project per width set");
      test.skip(phone ? testInfo.project.name === "desktop" : testInfo.project.name !== "desktop", "phone widths on the phone projects, desktop widths on desktop");
      const mark = `zz-walk-${testInfo.project.name}-${width}`;
      const club = await makeClub(mark);
      try {
        const keep = await makeEvent(club, "Club Championship", { status: "live", stages: [{ format: "Stroke Play", holes: 18 }], players: 2 });
        await makeEvent(club, "Practice Day", { status: "draft", stages: [{ format: "Stroke Play", holes: 18 }], players: 2 });
        await signIn(context, baseURL!, club, keep.event.id);
        await page.setViewportSize({ width, height: 800 });
        const res = await page.goto("/tournaments");
        expect(res?.status(), "/tournaments did not render").toBeLessThan(400);
        expect(new URL(page.url()).pathname, "sent away from the list: not signed in?").toBe("/tournaments");
        const bin = page.locator('[data-row-actions] button[aria-label^="Delete "]').first();
        await expect(bin, "the fixture's organizer has a tournament they may delete").toBeVisible();
        if (phone) await expectAtLeastPx((await bin.boundingBox())!.height, 44, "the bin's height");
        // Scrolled DOWN to it, never across: `scrollIntoView` would also pull a too-wide table sideways and hide the fault.
        await bin.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().top - window.innerHeight / 2, left: 0, behavior: "instant" }));
        await insideTheScreen(page, '[data-row-actions] button[aria-label^="Delete "]', "the bin");

        await bin.click();
        const question = page.locator(".ev-question").first();
        await expect(question).toContainText("permanent");
        await insideTheScreen(page, ".ev-question", "the delete question");
        await insideTheScreen(page, '[data-row-actions] button[aria-label$="for good"]', "the tick");
        await insideTheScreen(page, '[data-row-actions] button[aria-label^="Keep "]', "the cross");
        if (phone) {
          for (const label of ['button[aria-label$="for good"]', 'button[aria-label^="Keep "]']) {
            const box = (await page.locator(`[data-row-actions] ${label}`).first().boundingBox())!;
            expectAtLeastPx(box.width, 44, `${label} width`);
            expectAtLeastPx(box.height, 44, `${label} height`);
          }
        }
        // No sideways scrolling of the page, and the question is as wide as it is read (not squeezed to 220px on a phone).
        const wide = await pageSidewaysPx(page);
        expect(wide, "the page scrolls sideways").toBeLessThanOrEqual(0);
        await page.locator('[data-row-actions] button[aria-label^="Keep "]').first().click();
        await expect(question).toBeHidden();
        expect(await prisma.event.count({ where: { organizationId: club.orgId } }), "Keep deleted a tournament").toBe(2);
      } finally {
        await dropClub(mark);
      }
    });
  }
});

test.describe("F-WALK-3: Sign in on the landing page lands on the form", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const width of [...PHONES, ...DESKTOPS]) {
    test(`at ${width}px wide`, async ({ page }, testInfo) => {
      const phone = (PHONES as readonly number[]).includes(width);
      test.skip(testInfo.project.name === "small-phone" && width !== 320, "one phone project per width set");
      test.skip(phone ? testInfo.project.name === "desktop" : testInfo.project.name !== "desktop", "phone widths on the phone projects, desktop widths on desktop");
      await page.setViewportSize({ width, height: tall(width) });
      const res = await page.goto("/");
      expect(res?.status(), "/ did not render").toBeLessThan(400);
      await landingSettled(page);

      // A real press, the way the person does it: the header's link, or the menu's on a phone.
      const headerLink = page.locator("header a.si");
      if (await headerLink.isVisible()) {
        await headerLink.click();
      } else {
        await page.locator('header summary[aria-label="Menu"]').click();
        await page.locator('header .menu-panel a[href$="#signin"]').click();
      }
      await expect(page).toHaveURL(/#signin$/);

      const header = await page.locator("header").first().boundingBox();
      const under = header ? Math.round(header.y + header.height) : 0;
      await insideTheScreen(page, '.m-auth input[name="email"]', "the email box", under);
    });
  }
});

// A phone on its side leaves about 340px. The menu is longer than that, so it has to scroll to its last link.
test.describe("F-WALK-3: the front page menu reaches Sign in on a short screen", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const [width, height] of [[320, 454], [852, 340]] as const) {
    test(`at ${width}x${height}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "phone", "the sizes are set here, so one phone project is enough");
      await page.setViewportSize({ width, height });
      const res = await page.goto("/");
      expect(res?.status(), "/ did not render").toBeLessThan(400);
      await landingSettled(page);
      await page.locator('header summary[aria-label="Menu"]').click();
      const link = page.locator('header .menu-panel a[href$="#signin"]');
      await link.scrollIntoViewIfNeeded();
      await insideTheScreen(page, 'header .menu-panel a[href$="#signin"]', "Sign in, in the menu");
      await link.click();
      await expect(page).toHaveURL(/#signin$/);
    });
  }
});

test.describe("F-WALK-3: a fresh load of the sign-in address lands on the form", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const path of ["/#signin", "/login"]) {
    for (const width of [320, 1280]) {
      test(`${path} at ${width}px wide`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name === "small-phone", "one phone project is enough");
        test.skip(width === 320 ? testInfo.project.name === "desktop" : testInfo.project.name !== "desktop", "phone width on the phone project, desktop width on desktop");
        await page.setViewportSize({ width, height: tall(width) });
        const res = await page.goto(path);
        expect(res?.status(), `${path} did not render`).toBeLessThan(400);
        await landingSettled(page);
        const header = await page.locator("header").first().boundingBox();
        await insideTheScreen(page, '.m-auth input[name="email"]', "the email box", header ? Math.round(header.y + header.height) : 0);
      });
    }
  }
});
