import { test, expect, type Page } from "./coverage";
import { join } from "node:path";
import { SHELL_ROOMS, shellBreaches, type BackFigure, type ShellFigures, type ShellShell, type ShellWidth } from "./shell-budgets";

/**
 * N0: TODAY'S CONSOLE SHELL, MEASURED (navigation plan of 8 Dec 2026; tests only).
 *
 * The organizer's console as the secretary sees it, on the standing fixture, at a phone (393) and a desk
 * (1280), in today's shell (`production`) and under the preview (`?stepper=1&build=1`), on six rooms. For
 * each it reads facts off the page (never the code) and logs one machine-readable line, as the journeys do:
 *
 *   SHELL {"width":393,"shell":"production","room":"/dashboard","h1Top":…,"bottomChrome":…,…}
 *
 * then judges them against `shell-budgets.ts` (SHELL-BREACH lines, and the test fails). It also presses
 * the phone's Menu, counts the links in the drawer, and presses the browser's Back with it open.
 *
 * WHAT IT CANNOT SEE: the other phases of an event (the fixture is one tournament in one state), a live
 * day's play-status row, and the 320 floor. BEFORE N2, N4 AND N7 OPEN THEIR GATES an "N0b" must add what
 * is missing here: a live-day phase (the play-status row N7 moves), the count of elements carrying the Now's
 * words (N2, N4) and the drawings of the event's progress at 1280 (N2); without them those slices have
 * nothing to ratchet. Every ceiling is DESK-COUNTED until CI's first SHELL lines
 * confirm it. Runs on the `phone` project only; it makes its own contexts at the two widths.
 */

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "phone", "it sets its own two widths; one project runs it");
});

const STORAGE = join(process.cwd(), ".e2e", "organizer.json");
const WIDTHS: { width: ShellWidth; height: number }[] = [
  { width: 393, height: 851 },
  { width: 1280, height: 800 },
];
const SHELLS: ShellShell[] = ["production", "preview"];

const urlFor = (room: string, shell: ShellShell) => (shell === "preview" ? `${room}?stepper=1&build=1` : room);

async function measure(page: Page, width: ShellWidth, shell: ShellShell, room: string): Promise<ShellFigures> {
  await page.goto(urlFor(room, shell));
  await expect(page.locator("h1").first(), `${room}: the room never drew its heading`).toBeVisible();
  const facts = await page.evaluate(() => {
    const px = (v: string) => parseFloat(v) || 0;
    const h1 = document.querySelector("h1");
    const name = document.querySelector(".ecb-name");
    const tabs = document.querySelector(".m-tabbar") as HTMLElement | null;
    const tabsShown = !!tabs && getComputedStyle(tabs).display !== "none";
    const backLinks = [...document.querySelectorAll("a")].filter((a) => {
      const r = a.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const words = `${a.textContent ?? ""} ${a.getAttribute("aria-label") ?? ""}`.trim();
      return /^(←\s*)?(back|up)\b/i.test(words) || /\b(back to|up to)\b/i.test(words);
    }).length;
    return {
      h1Top: h1 ? h1.getBoundingClientRect().top + window.scrollY : -1,
      h1Count: document.querySelectorAll("h1").length,
      pageHeader: document.querySelector(".page-kicker") ? 1 : 0,
      bottomChrome: tabsShown ? tabs!.getBoundingClientRect().height : 0,
      eventNamePx: name ? px(getComputedStyle(name).fontSize) : 0,
      sidebarLinks: [...document.querySelectorAll(".app-sidebar nav a")].filter((a) => (a as HTMLElement).offsetParent !== null).length,
      backLinks,
    };
  });
  let navLinks = facts.sidebarLinks;
  if (width === 393) {
    await page.getByRole("button", { name: "Open menu" }).click();
    const drawer = page.locator(".m-drawer");
    await expect(drawer).toBeVisible();
    navLinks = await drawer.locator("a").count();
    await page.getByRole("button", { name: "Close menu" }).click();
    await expect(drawer).toHaveCount(0);
  }
  const f: ShellFigures = {
    width, shell, room,
    h1Top: facts.h1Top,
    bottomChrome: facts.bottomChrome,
    eventNamePx: facts.eventNamePx,
    h1Count: facts.h1Count,
    pageHeader: facts.pageHeader,
    navLinks,
    backLinks: facts.backLinks,
  };
  console.log(`SHELL ${JSON.stringify(f)}`);
  return f;
}

test("the console's chrome is measured at a phone and a desk, in both shells, and held to its ceilings", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const figures: ShellFigures[] = [];
  const backs: BackFigure[] = [];

  for (const { width, height } of WIDTHS) {
    const context = await browser.newContext({ baseURL, storageState: STORAGE, viewport: { width, height }, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      for (const shell of SHELLS) {
        for (const room of SHELL_ROOMS) figures.push(await measure(page, width, shell, room));
      }
      if (width === 393) {
        // Back with the menu open: arrive from the dashboard, open the menu on a room, press the browser's Back.
        for (const shell of SHELLS) {
          const room = "/event";
          await page.goto(urlFor("/dashboard", shell));
          await expect(page.locator("h1").first()).toBeVisible();
          await page.goto(urlFor(room, shell));
          await expect(page.locator("h1").first()).toBeVisible();
          await page.getByRole("button", { name: "Open menu" }).click();
          await expect(page.locator(".m-drawer")).toBeVisible();
          await page.goBack();
          await expect(page.locator("h1").first(), "the page Back landed on never drew").toBeVisible();
          const stayed = new URL(page.url()).pathname === room;
          const closesMenu = stayed && (await page.locator(".m-drawer").count()) === 0;
          const b: BackFigure = { shell, room, closesMenu };
          console.log(`SHELL-BACK ${JSON.stringify(b)}`);
          backs.push(b);
        }
      }
    } finally {
      await context.close();
    }
  }

  const breaches = shellBreaches(figures, backs);
  for (const b of breaches) console.log(`SHELL-BREACH ${b}`);
  expect(breaches, "the shell moved against its ceilings (e2e/shell-budgets.ts)").toEqual([]);
});
