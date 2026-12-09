import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page, type TestInfo } from "./coverage";
import { seedUi1652, teardownUi1652, setGround, setUnread } from "./ui-1652-fixture.mjs";

/**
 * SCREENSHOTS FOR THE UI SIGN, PR 1652 (player: My events leads on, casual exit at body size, type floor).
 *
 * A rendered sign cannot be given from code, so this spec SAVES the pictures and CI hands them in with
 * the shard's proof (`shard-proof/ui-1652/`, the folder `ci.yml` already uploads; `UI_1652_CAPTURE=<dir>`
 * puts them elsewhere). It is not a regression test of the screens' words: it is the camera, and the
 * assertions are only what makes a picture honest.
 *
 * THE GROUND is set the way the app sets it. The player shell paints the CLUB's ground
 * (`Organization.themeAppearance`, light | dark, read by `themeForEvent` into `#player-theme`), so the
 * fixture's club is switched in the database before each picture, never with `emulateMedia`; every picture
 * then asserts the ground that was painted (the shell's computed background and `color-scheme`), so a
 * picture labelled light that is dark fails.
 *
 * `/match/new` sits outside the club's shell and has no ground of its own: it paints the dark tokens
 * whatever the club or the device says, so it is saved dark only (and asserted to stay dark under a
 * light club). There is no "light" picture of it to take.
 *
 * Every picture asserts the page does not scroll sideways. Chromium at the spec's own two sizes: phone project only.
 * Serial: one club, whose ground and unread count the tests change in turn.
 */

const SIZES = [
  { name: "393", width: 393, height: 852 },
  { name: "320", width: 320, height: 640 },
] as const;
const GROUNDS = ["light", "dark"] as const;
type Ground = (typeof GROUNDS)[number];

const CAPTURE = process.env.UI_1652_CAPTURE || join("shard-proof", "ui-1652");

const cookies: { member: string; staff: string } = { member: "", staff: "" };

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const seeded = await seedUi1652();
  cookies.member = seeded.member;
  cookies.staff = seeded.staff;
});
test.afterAll(async () => {
  await teardownUi1652();
});

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Chromium at two phone sizes set by the spec");
});

async function signIn(page: Page, who: "member" | "staff", baseURL: string | undefined) {
  await page.context().addCookies([{ name: "ng_session", value: cookies[who], url: baseURL! }]);
}

async function shot(page: Page, testInfo: TestInfo, name: string, fullPage: boolean) {
  mkdirSync(CAPTURE, { recursive: true });
  const path = join(CAPTURE, `${name}.png`);
  await page.screenshot({ path, fullPage });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** 0 (black) to 1 (white), from a computed `rgb(...)` / `rgba(...)`. */
function luminance(rgb: string): number {
  const m = rgb.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!m || m.length < 3) throw new Error(`not a colour: ${rgb}`);
  const [r, g, b] = m.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The ground that is actually painted, not the one the file name claims. */
async function expectGround(page: Page, selector: string, want: Ground) {
  const painted = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, scheme: cs.colorScheme };
  }, selector);
  expect(painted, `${selector} is not on the page`).not.toBeNull();
  const lum = luminance(painted!.bg);
  if (want === "light") {
    expect(lum, `labelled light but ${selector} paints ${painted!.bg}`).toBeGreaterThan(0.6);
    if (selector === "#player-theme") expect(painted!.scheme).toBe("light");
  } else {
    expect(lum, `labelled dark but ${selector} paints ${painted!.bg}`).toBeLessThan(0.1);
    if (selector === "#player-theme") expect(painted!.scheme).toBe("dark");
  }
}

async function expectNoSidewaysScroll(page: Page, what: string) {
  const w = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(w.scroll, `${what} scrolls sideways (${w.scroll} > ${w.inner})`).toBeLessThanOrEqual(w.inner);
}

for (const size of SIZES) {
  test.describe(`at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const ground of GROUNDS) {
      test(`My events, empty, ${ground}`, async ({ page, baseURL }, testInfo) => {
        await setGround(ground);
        await signIn(page, "member", baseURL);
        await page.goto("/me/events");
        await expect(page.getByRole("heading", { level: 1, name: "Events" })).toBeVisible();
        await expect(page.getByText("No tournaments yet")).toBeVisible();
        await expect(page.getByRole("link", { name: "Play a casual round" }).last()).toBeVisible();
        await expect(page.getByRole("link", { name: "How this works" })).toBeVisible();
        await expectGround(page, "#player-theme", ground);
        await expectNoSidewaysScroll(page, "My events");
        await shot(page, testInfo, `ui-1652-me-events-empty-${size.name}-${ground}`, true);
      });

      test(`the player header with 1 unread, ${ground}`, async ({ page, baseURL }, testInfo) => {
        await setGround(ground);
        await setUnread(1);
        await signIn(page, "member", baseURL);
        await page.goto("/me/events");
        const messages = page.getByRole("link", { name: "Messages, 1 unread" });
        await expect(messages).toBeVisible();
        await expectGround(page, "#player-theme", ground);
        await expectNoSidewaysScroll(page, "the player header");
        await shot(page, testInfo, `ui-1652-header-unread-${size.name}-${ground}`, false);
      });

      test(`the player header with 12 unread, ${ground}`, async ({ page, baseURL }, testInfo) => {
        await setGround(ground);
        await setUnread(12);
        await signIn(page, "member", baseURL);
        await page.goto("/me/events");
        const messages = page.getByRole("link", { name: "Messages, 12 unread" });
        await expect(messages).toBeVisible();
        // The badge says "9+" for two digits; it must sit inside the screen, not clip at the right edge.
        const badge = await messages.locator("span[aria-hidden]").last().boundingBox();
        expect(badge, "the unread badge is not drawn").not.toBeNull();
        expect(badge!.x + badge!.width, "the badge runs past the right edge").toBeLessThanOrEqual(size.width);
        await expectGround(page, "#player-theme", ground);
        await expectNoSidewaysScroll(page, "the player header");
        await shot(page, testInfo, `ui-1652-header-unread-12-${size.name}-${ground}`, false);
      });
    }
  });
}

/** The worst case for the header's wrap: Messages, the organizer button and the brand, at 320 only. */
test.describe("a staff member who also plays, at 320", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  for (const ground of GROUNDS) {
    test(`the header, ${ground}`, async ({ page, baseURL }, testInfo) => {
      await setGround(ground);
      await setUnread(12);
      await signIn(page, "staff", baseURL);
      await page.goto("/me/events");
      const messages = page.getByRole("link", { name: "Messages, 12 unread" });
      await expect(messages).toBeVisible();
      const admin = page.locator("header").first().getByRole("link", { name: /organi[sz]er|admin/i });
      await expect(admin).toBeVisible();
      await expect(admin).toHaveAttribute("href", "/dashboard");
      const badge = await messages.locator("span[aria-hidden]").last().boundingBox();
      expect(badge, "the unread badge is not drawn").not.toBeNull();
      expect(badge!.x + badge!.width, "the badge runs past the right edge").toBeLessThanOrEqual(320);
      await expectGround(page, "#player-theme", ground);
      await expectNoSidewaysScroll(page, "the staff header");
      await shot(page, testInfo, `ui-1652-header-staff-320-${ground}`, false);
    });
  }
});

/** The casual exit, scrolled into view. The page has one ground (dark) whatever the club's is. */
for (const size of SIZES) {
  test.describe(`the casual set-up page at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("its exit to a tournament, scrolled into view", async ({ page, baseURL }, testInfo) => {
      // A club on the LIGHT ground: this page must still be the dark one, or the picture's name would lie.
      await setGround("light");
      await signIn(page, "member", baseURL);
      await page.goto("/match/new");
      const exit = page.getByRole("link", { name: "Create a tournament instead" });
      await expect(exit).toBeVisible();
      await exit.scrollIntoViewIfNeeded();
      const box = await exit.boundingBox();
      expect(box, "the exit has no box").not.toBeNull();
      expect(box!.height, "the exit is under 44px tall").toBeGreaterThanOrEqual(44);
      expect(box!.y + box!.height, "the exit is not in view").toBeLessThanOrEqual(size.height);
      await expectGround(page, "body", "dark");
      await expectNoSidewaysScroll(page, "the casual set-up page");
      await shot(page, testInfo, `ui-1652-match-new-exit-${size.name}-dark`, true);
    });
  });
}
