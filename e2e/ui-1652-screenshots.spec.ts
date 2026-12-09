import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page, type TestInfo } from "./coverage";
import { overflowing } from "./overflow";
import { themeFor, themeScale, groundFor } from "../src/lib/themes";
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
 * `/match/new` sits outside the player shell but asks the same question (`themeForEvent`, the default when there
 * is no event) and paints it on `#match-theme`; it is saved light and dark like the rest, and each picture asserts
 * the ground that was painted, so a light club whose casual set-up is still dark fails.
 *
 * Every picture asserts the page does not scroll sideways. Chromium at the spec's own two sizes: phone project only.
 * Serial: one club, whose ground and unread count the tests change in turn.
 */

const SIZES = [
  { name: "393", width: 393, height: 852 },
  { name: "320", width: 320, height: 640 },
] as const;
/** /match/new is also shown at a desktop width (the desktop project runs these; the phone project the rest). */
const MATCH_SIZES = [...SIZES, { name: "1280", width: 1280, height: 800 }] as const;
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
  const desktopPicture = testInfo.titlePath.some((t) => t.includes("at 1280"));
  const want = desktopPicture ? "desktop" : "phone";
  test.skip(testInfo.project.name !== want, `Chromium: the 1280 picture runs on desktop, the phone sizes on phone (this is ${testInfo.project.name})`);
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
    if (selector !== "body") expect(painted!.scheme).toBe("light");
  } else {
    expect(lum, `labelled dark but ${selector} paints ${painted!.bg}`).toBeLessThan(0.1);
    if (selector !== "body") expect(painted!.scheme).toBe("dark");
  }
}

/** The wordmark never runs under the controls: its box holds its content, and it sits left of them or on another row. */
async function expectBrandClearOfControls(page: Page) {
  const m = await page.evaluate(() => {
    const brand = document.querySelector("header [data-player-brand]") as HTMLElement | null;
    const controls = document.querySelector("header [data-player-controls]") as HTMLElement | null;
    if (!brand || !controls) return null;
    const b = brand.getBoundingClientRect();
    const c = controls.getBoundingClientRect();
    return { spill: Math.max(...Array.from(brand.querySelectorAll("*"), (n) => n.getBoundingClientRect().right)) - b.right, brandRight: b.right, brandBottom: b.bottom, controlsLeft: c.left, controlsTop: c.top };
  });
  expect(m, "the header has no brand or controls block").not.toBeNull();
  expect(m!.spill, "the wordmark spills out of its own box").toBeLessThanOrEqual(1);
  const sameRow = m!.controlsTop < m!.brandBottom - 1;
  if (sameRow) expect(m!.brandRight, "the wordmark runs under the controls").toBeLessThanOrEqual(m!.controlsLeft + 0.5);
}

/** Nothing drawn past the right edge: the one shared measure (`e2e/overflow.ts`), not a copy of it. */
async function expectNoSidewaysScroll(page: Page, what: string) {
  expect(await overflowing(page), `${what} runs past the edge`).toEqual([]);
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
        await expectBrandClearOfControls(page);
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
        await expectBrandClearOfControls(page);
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

/** The casual exit, scrolled into view. Its ground is the club's, as the player shell's is. */
for (const size of MATCH_SIZES) {
  test.describe(`the casual set-up page at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const ground of GROUNDS) {
    test(`its exit to a tournament, scrolled into view, ${ground}`, async ({ page, baseURL }, testInfo) => {
      await setGround(ground);
      await signIn(page, "member", baseURL);
      await page.goto("/match/new");
      const exit = page.getByRole("link", { name: "Create a tournament instead" });
      await expect(exit).toBeVisible();
      await exit.scrollIntoViewIfNeeded();
      const box = await exit.boundingBox();
      expect(box, "the exit has no box").not.toBeNull();
      expect(box!.height, "the exit is under 44px tall").toBeGreaterThanOrEqual(44);
      expect(box!.y + box!.height, "the exit is not in view").toBeLessThanOrEqual(size.height);
      await expectGround(page, "#match-theme", ground);
      // The club's PALETTE, not only its ground: the fixture club is claret, so a page that ignored the
      // club's accent would paint the default (verdigris) accent here.
      const accent = await page.evaluate(() => getComputedStyle(document.querySelector("#match-theme")!).getPropertyValue("--color-accent-500").trim().toLowerCase());
      const defaultAccent = themeScale(themeFor(undefined), groundFor(ground))[500].toLowerCase();
      expect(accent, "#match-theme carries no accent").not.toBe("");
      expect(accent, "the casual set-up page painted the default palette, not the club's").not.toBe(defaultAccent);
      await expectNoSidewaysScroll(page, "the casual set-up page");
      await shot(page, testInfo, `ui-1652-match-new-exit-${size.name}-${ground}`, true);
    });
    }
  });
}
