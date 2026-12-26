import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { test, expect, type Page, type TestInfo } from "./coverage";
import { overflowing } from "./overflow";
import { expectAtLeastPx } from "./at-least-px";
import { E2E_FORCE_ERROR_KEY } from "./force-error-fixture.mjs";
import { DARK_GROUND, LIGHT_GROUND } from "../src/lib/themes";

/**
 * THE ERROR SCREEN SENDS A GOLFER BACK TO THEIR ROUND (gpl row 9), ON THE CLUB'S OWN GROUND, SEEN IN A BROWSER.
 *
 * Until now nothing reached `src/app/error.tsx`: a server cannot be made to fail on cue by anything a
 * visitor sends. The test server is started with `E2E_FORCE_ERROR_KEY` (playwright.config.ts, this
 * server only) and a request carrying the same value in `x-e2e-force-error` throws (`src/lib/e2e-force-error.ts`).
 * Without the key on the server the header does nothing, so a spec run against a server not started by this
 * config says NOT REACHED and stops rather than pass on a page that never failed.
 *
 * WHERE IT THROWS decides which boundary draws the screen. With `x-e2e-force-error-at: inside` the segment
 * layout under the console (`dashboard/layout.tsx`) or the player side (`me/layout.tsx`) throws, so the club's
 * wrapper has rendered and `(app)/error.tsx` / `(player)/error.tsx` draw the screen inside it. Without it the
 * console or player layout itself throws and only the root `error.tsx` can answer.
 *
 * THE GROUND is set the way the app sets it: the club's `themeAppearance` in the database, which
 * `themeForEvent` reads and the layout turns into `#club-theme` / `#player-theme` tokens. Never `emulateMedia`.
 * Before each picture the PAINTED background (the first opaque ancestor of the heading) is measured against
 * the ground the picture is named for, so a mislabelled picture fails.
 *
 * What it asserts, at 393x851, 320x640 and 1280x800 (one project, resized with `setViewportSize`):
 *   - /me          on the club's dark AND light ground: "Back to my golf" to /me, no Copy button, the reference
 *                  is drawn and the page does not scroll sideways
 *   - /dashboard   on both grounds: "Back to the dashboard"; Copy reference says "Reference copied."; every
 *                  button at least 44px tall and 8px from the next
 *   - /live/<zz>   "Enter a round code" to /play (the public board has no club wrapper: the default ground)
 *   - /me when the LAYOUT fails (393): the default dark ground, though the club chose light
 *   - /dashboard with every LATE style sheet held back 8 s (393): the screen is drawn all the same, inside the 5 s
 * and it SAVES a picture of each, `error-<screen>-<width>-<ground>.png` (`shard-proof/error-screens/`, handed in
 * by CI as an artifact of the shard; `ERROR_SCREEN_CAPTURE=<dir>` puts them elsewhere).
 *
 * The digest rule is held for a client-side error (no digest) in `error-screen-leads-somewhere.test.ts`.
 * The sizes are set here, so it runs in the phone project only. It changes the fixture club's appearance and
 * puts it back, as `club-theme.spec.ts` does; its tests run one after another.
 */

const SIZES = [
  { name: "393", width: 393, height: 851 },
  { name: "320", width: 320, height: 640 },
  { name: "1280", width: 1280, height: 800 },
] as const;
type Ground = "dark" | "light";
const GROUND_BG: Record<Ground, string> = { dark: DARK_GROUND.bg, light: LIGHT_GROUND.bg };

const CAPTURE = process.env.ERROR_SCREEN_CAPTURE || join("shard-proof", "error-screens");
const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const PLAYER = join(process.cwd(), ".e2e", "player.json");
const prisma = new PrismaClient();

test.describe.configure({ mode: "serial" });

let clubId = "";
let was = "auto";
test.beforeAll(async () => {
  clubId = (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { organizationId: true } })).organizationId!;
  was = (await prisma.organization.findUniqueOrThrow({ where: { id: clubId }, select: { themeAppearance: true } })).themeAppearance;
});
/** The fixture's club is every later spec's: its ground goes back exactly as it was. */
test.afterAll(async () => {
  if (clubId) await prisma.organization.update({ where: { id: clubId }, data: { themeAppearance: was } });
  await prisma.$disconnect();
});

/** The club's ground, set where the app reads it. */
async function clubChooses(ground: Ground) {
  await prisma.organization.update({ where: { id: clubId }, data: { themeAppearance: ground } });
}

function rgbOf(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** The ground the heading is PAINTED on: the first opaque background going up from it. */
async function paintedBehind(page: Page): Promise<string> {
  return page.evaluate(() => {
    let el: Element | null = document.querySelector("h1");
    while (el) {
      const bg = getComputedStyle(el).backgroundColor;
      if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) return bg;
      el = el.parentElement;
    }
    return getComputedStyle(document.body).backgroundColor;
  });
}

async function shot(page: Page, testInfo: TestInfo, name: string, hasIcons = true) {
  mkdirSync(CAPTURE, { recursive: true });
  const path = join(CAPTURE, `${name}.png`);
  // Say whether the icons were there: a picture with empty boxes where Messages and sign-out should be is
  // a finding, and the picture alone does not say if it is the capture or the screen. Recorded, AND asserted:
  // the sprite's symbols come as a chunk of their own on an error screen, so wait for them (with a deadline).
  const count = () =>
    page.evaluate(() => {
      const uses = Array.from(document.querySelectorAll("svg use"));
      const symbols = document.getElementById("thq-icon-sprite")?.childElementCount ?? -1;
      const unresolved = uses.filter((u) => !document.getElementById((u.getAttribute("href") || "").replace(/^#/, ""))).length;
      return { uses: uses.length, unresolved, symbols };
    });
  await expect.poll(async () => (await count()).unresolved, { message: `${name}: icons with no symbol`, timeout: 10_000 }).toBe(0);
  const c = await count();
  // The public /live error screen is the root one and draws no icons by design; every screen that does keeps the control.
  if (hasIcons) expect(c.uses, `${name}: no icons at all, so "0 unresolved" proves nothing`).toBeGreaterThan(0);
  else expect(c.uses, `${name}: this screen is meant to draw no icons`).toBe(0);
  const icons = `${c.uses} icons, ${c.unresolved} unresolved, sprite holds ${c.symbols} symbols`;
  testInfo.annotations.push({ type: "icons", description: `${name}: ${icons}` });
  console.log(`[icons] ${name}: ${icons}`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** Assert the painted ground is the one the picture is named for, then save it. */
async function capture(page: Page, testInfo: TestInfo, name: string, ground: Ground, hasIcons = true) {
  expect(await paintedBehind(page), `the picture ${name} is not painted on the ${ground} ground`).toBe(rgbOf(GROUND_BG[ground]));
  await shot(page, testInfo, name, hasIcons);
}

/**
 * Why the error screen is not there. The server that was never told to fail and the screen that was never drawn look the same from
 * the heading alone, and a blank page once read as the first of them.
 */
async function whyNotDrawn(page: Page, path: string, status: number | undefined): Promise<string> {
  if (status !== 500) return `${path} answered ${status ?? "nothing"}, not 500: the server was not started with E2E_FORCE_ERROR_KEY (NOT REACHED)`;
  const held = await page.evaluate(() => ({ id: document.documentElement.id, body: document.body?.innerHTML.length ?? 0 }));
  return `${path} answered 500, so the server failed on cue, and the error screen was never drawn: <html id="${held.id}">, ${held.body} characters in the body`;
}

/**
 * Open an address the test server has been told to fail, and wait for the error screen itself.
 * `where` "inside" fails the segment under the layout (the club's ground); "outside" fails the layout.
 * `from` is the moment the 5 seconds start: the page's load, or its document alone when a test is holding files back.
 */
async function openFailing(page: Page, path: string, where: "inside" | "outside", from: "load" | "domcontentloaded" = "load") {
  await page.setExtraHTTPHeaders({
    "x-e2e-force-error": E2E_FORCE_ERROR_KEY,
    ...(where === "inside" ? { "x-e2e-force-error-at": "inside" } : {}),
  });
  const answer = await page.goto(path, { waitUntil: from });
  const heading = page.getByRole("heading", { name: /This screen didn.t load/ });
  await expect(heading).toBeVisible().catch(async (e: Error) => {
    throw new Error(`${await whyNotDrawn(page, path, answer?.status())}\n\n${e.message}`);
  });
  await expect(heading).toBeFocused();
  return page.locator("main").filter({ has: heading });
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

    test.describe("a player", () => {
      test.use({ storageState: PLAYER });
      test("on /me is sent back to their golf, is shown a reference to read out, and sees the club's ground", async ({ page }, testInfo) => {
        for (const ground of ["dark", "light"] as const) {
          await clubChooses(ground);
          const main = await openFailing(page, "/me", "inside");
          const back = page.getByRole("link", { name: "Back to my golf" });
          await expect(back).toHaveAttribute("href", "/me");
          await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
          await expect(page.getByRole("button", { name: "Copy reference" })).toHaveCount(0);
          await expect(main.getByText("Reference:")).toBeVisible();
          await expect(main).toContainText("the reference below");
          await expect(main).toContainText("tell your organizer");
          expect(await overflowing(page), "the error screen scrolls sideways").toEqual([]);
          await capture(page, testInfo, `error-me-${size.name}-${ground}`, ground);
        }
      });
    });

    test.describe("an organizer", () => {
      test.use({ storageState: ORGANIZER });
      test("on /dashboard is sent back to the dashboard, can copy the reference, and sees the club's ground", async ({ page, context }, testInfo) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
        for (const ground of ["dark", "light"] as const) {
          await clubChooses(ground);
          await openFailing(page, "/dashboard", "inside");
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
            expectAtLeastPx(box!.height, 44, `${name} is under 44px tall`);
            boxes.push({ name, ...box! });
          }
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              expect(room(boxes[i], boxes[j]), `${boxes[i].name} and ${boxes[j].name} are under 8px apart`).toBeGreaterThanOrEqual(8);
            }
          }
          expect(await overflowing(page), "the error screen scrolls sideways").toEqual([]);
          await capture(page, testInfo, `error-dashboard-${size.name}-${ground}`, ground);
        }
      });
    });

    test.describe("a spectator", () => {
      test.use({ storageState: { cookies: [], origins: [] } });
      test("on /live is sent to enter a round code (the public board has no club wrapper: the default ground)", async ({ page }, testInfo) => {
        await clubChooses("dark");
        const main = await openFailing(page, "/live/zz-error-screen-token", "outside");
        await expect(page.getByRole("link", { name: "Enter a round code" })).toHaveAttribute("href", "/play");
        // Nothing of the failing address is shown.
        await expect(main).not.toContainText("zz-error-screen-token");
        expect(await overflowing(page), "the error screen scrolls sideways").toEqual([]);
        await capture(page, testInfo, `error-live-${size.name}-dark`, "dark", false);
      });
    });

    /**
     * A FAILED SCREEN WAITS FOR NO STYLE SHEET THAT COMES LATE (26 Dec 2026). A failed page is drawn in the browser, and nothing of it
     * is shown until every style sheet it has asked for is in. One that came only with a part loaded late left the page white for a
     * minute in 50 of 1,200 openings. The order of files that did it cannot be set from here, so this holds what it stood on: a style
     * sheet the document does not name is kept back 8 s, and the screen has to be there in 5. The rule itself is
     * `late-parts-bring-no-style.test.ts`. The service worker is blocked, or a file it fetches would pass the hold by.
     */
    test.describe("with its late style sheets held back", () => {
      test.use({ storageState: ORGANIZER, serviceWorkers: "block" });
      test("the failed dashboard is drawn without waiting for them", async ({ page }, testInfo) => {
        test.skip(size.name !== "393", "one size is enough to show it");
        const LATE_BY = 8_000;
        const named = page
          .waitForResponse((r) => r.request().isNavigationRequest() && new URL(r.url()).pathname === "/dashboard")
          .then((r) => r.text())
          .catch(() => "");
        const withThePage: string[] = [];
        const late: string[] = [];
        await page.route(/\/_next\/static\/css\//, async (route) => {
          const file = new URL(route.request().url()).pathname.split("/").pop() ?? "";
          if ((await named).includes(file)) withThePage.push(file);
          else {
            late.push(file);
            await new Promise((r) => setTimeout(r, LATE_BY));
          }
          // The page may be gone by then: nobody is waiting for the file.
          await route.continue().catch(() => {});
        });
        await openFailing(page, "/dashboard", "inside", "domcontentloaded");
        await expect(page.getByRole("link", { name: "Back to the dashboard" })).toBeVisible();
        testInfo.annotations.push({ type: "style sheets", description: `${withThePage.length} named by the document, held back: ${late.join(", ") || "none"}` });
        expect(withThePage.length, "CONTROL: no style sheet of the page's own was seen, so nothing late could have been held").toBeGreaterThan(0);
      });
    });

    test.describe("when the layout itself fails", () => {
      test.use({ storageState: PLAYER });
      test("the default ground shows, though the club chose light", async ({ page }, testInfo) => {
        test.skip(size.name !== "393", "one size is enough to show it");
        await clubChooses("light");
        await openFailing(page, "/me", "outside");
        await capture(page, testInfo, `error-me-layout-failed-${size.name}-default-dark`, "dark", false);
      });
    });
  });
}
