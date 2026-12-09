import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page, type TestInfo } from "./coverage";
import { overflowing } from "./overflow";
import { E2E_FORCE_ERROR_KEY } from "./force-error-fixture.mjs";
import { DARK_GROUND } from "../src/lib/themes";

/**
 * THE ERROR SCREEN SENDS A GOLFER BACK TO THEIR ROUND (gpl row 9), SEEN IN A BROWSER.
 *
 * Until now nothing reached `src/app/error.tsx`: a server cannot be made to fail on cue by anything a
 * visitor sends. The test server is started with `E2E_FORCE_ERROR_KEY` (playwright.config.ts, this
 * server only) and a request carrying the same value in `x-e2e-force-error` throws in the player
 * layout, the console layout and the public board (`src/lib/e2e-force-error.ts`). Without the key on
 * the server the header does nothing, so a spec run against a server not started by this config says
 * NOT REACHED and stops rather than pass on a page that never failed.
 *
 * What it asserts, at 393x851, 320x640 and 1280x800 (one project, resized with `setViewportSize`):
 *   - /me          the way back is "Back to my golf" to /me, there is no Copy button, the reference is
 *                  drawn (a server error has a digest) and the page does not scroll sideways
 *   - /dashboard   "Back to the dashboard" to /dashboard; Copy reference says "Reference copied."; every
 *                  button is at least 44px tall and at least 8px from the next
 *   - /live/<zz>   "Enter a round code" to /play
 * and it SAVES a picture of each, `error-<screen>-<width>-<ground>.png` (`shard-proof/error-screens/`,
 * handed in by CI as an artifact of the shard; `ERROR_SCREEN_CAPTURE=<dir>` puts them elsewhere).
 *
 * THE GROUND. The error screen is drawn by `src/app/error.tsx` under the root layout, OUTSIDE the club's
 * wrapper (`#club-theme[data-appearance]`, which is what carries the light ground), so it stands on the
 * foundation tokens in globals.css: the dark ground, whatever the club chose and whatever the device
 * prefers. `emulateMedia` does not change that and nothing a visitor can set does. So every picture is
 * named for the ground the page was MEASURED on (the body's computed background against `DARK_GROUND.bg`),
 * and a picture taken on a device set to light says so in its name. If the screen is ever given a light
 * ground the assertion goes red and the names must change with it.
 *
 * The digest rule — "the reference below" is said only when a reference is drawn — is held for a
 * client-side error (no digest) in `error-screen-leads-somewhere.test.ts`.
 *
 * The sizes are set here, so it runs in the phone project only.
 */

const SIZES = [
  { name: "393", width: 393, height: 851 },
  { name: "320", width: 320, height: 640 },
  { name: "1280", width: 1280, height: 800 },
] as const;
type Size = (typeof SIZES)[number];

const CAPTURE = process.env.ERROR_SCREEN_CAPTURE || join("shard-proof", "error-screens");

test.use({
  storageState: { cookies: [], origins: [] },
  extraHTTPHeaders: { "x-e2e-force-error": E2E_FORCE_ERROR_KEY },
});

async function shot(page: Page, testInfo: TestInfo, name: string) {
  mkdirSync(CAPTURE, { recursive: true });
  const path = join(CAPTURE, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

function rgbOf(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** The ground the page stands on, measured: the body's computed background. */
async function groundOf(page: Page): Promise<"dark" | "other"> {
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  return bg === rgbOf(DARK_GROUND.bg) ? "dark" : "other";
}

/**
 * Save the picture, named for the MEASURED ground. At 393 the same screen is also seen on a device that
 * asks for light, to show (and keep showing) that the error screen does not follow it.
 */
async function capture(page: Page, testInfo: TestInfo, screen: string, size: Size) {
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await groundOf(page), "the error screen is not on the dark ground: rename the pictures").toBe("dark");
  await shot(page, testInfo, `error-${screen}-${size.name}-dark`);
  if (size.name === "393") {
    await page.emulateMedia({ colorScheme: "light" });
    expect(await groundOf(page), "a device set to light changed the error screen's ground: name the picture for it").toBe("dark");
    await shot(page, testInfo, `error-${screen}-${size.name}-dark-on-a-light-device`);
  }
}

/** Open an address the test server has been told to fail, and wait for the error screen itself. */
async function openFailing(page: Page, path: string) {
  await page.goto(path);
  const heading = page.getByRole("heading", { name: /This screen didn.t load/ });
  await expect(
    heading,
    `${path} did not show the error screen: the server was not started with E2E_FORCE_ERROR_KEY (NOT REACHED)`,
  ).toBeVisible();
  await expect(heading).toBeFocused();
  return heading;
}

/** The room between two boxes along the axis that separates them (negative when they overlap). */
function room(a: { x: number; y: number; width: number; height: number }, b: typeof a) {
  const across = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const down = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  return Math.max(across, down);
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Chromium at the sizes set by the spec (two phones and a desktop width)");
});

for (const size of SIZES) {
  test.describe(`the error screen at ${size.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
    });

    test("a player on /me is sent back to their golf, and is shown a reference to read out", async ({ page }, testInfo) => {
      await openFailing(page, "/me");
      const back = page.getByRole("link", { name: "Back to my golf" });
      await expect(back).toHaveAttribute("href", "/me");
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Copy reference" })).toHaveCount(0);
      const main = page.locator("main");
      await expect(main.getByText("Reference:")).toBeVisible();
      await expect(main).toContainText("the reference below");
      await expect(main).toContainText("tell your organizer");
      expect(await overflowing(page), "the error screen scrolls sideways").toEqual([]);
      await capture(page, testInfo, "me", size);
    });

    test("an organizer on /dashboard is sent back to the dashboard and can copy the reference", async ({ page, context }, testInfo) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
      await openFailing(page, "/dashboard");
      const back = page.getByRole("link", { name: "Back to the dashboard" });
      await expect(back).toHaveAttribute("href", "/dashboard");
      const copy = page.getByRole("button", { name: "Copy reference" });
      await expect(copy).toBeVisible();
      await copy.click();
      await expect(page.getByRole("status").filter({ hasText: "Reference copied." })).toBeVisible();

      const boxes: { name: string; x: number; y: number; width: number; height: number }[] = [];
      for (const [name, loc] of [
        ["Try again", page.getByRole("button", { name: "Try again" })],
        ["Back to the dashboard", back],
        ["Copy reference", copy],
      ] as const) {
        const box = await loc.boundingBox();
        expect(box, `${name} has no box`).not.toBeNull();
        expect(box!.height, `${name} is under 44px tall`).toBeGreaterThanOrEqual(44);
        boxes.push({ name, ...box! });
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(room(boxes[i], boxes[j]), `${boxes[i].name} and ${boxes[j].name} are under 8px apart`).toBeGreaterThanOrEqual(8);
        }
      }
      expect(await overflowing(page), "the error screen scrolls sideways").toEqual([]);
      await capture(page, testInfo, "dashboard", size);
    });

    test("a spectator on /live is sent to enter a round code", async ({ page }, testInfo) => {
      await openFailing(page, "/live/zz-error-screen-token");
      await expect(page.getByRole("link", { name: "Enter a round code" })).toHaveAttribute("href", "/play");
      // Nothing of the failing address is shown.
      await expect(page.locator("main")).not.toContainText("zz-error-screen-token");
      expect(await overflowing(page), "the error screen scrolls sideways").toEqual([]);
      await capture(page, testInfo, "live", size);
    });
  });
}
