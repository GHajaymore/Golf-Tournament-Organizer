import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { SCREENS_BUILT } from "./index";
import { overflowing } from "../overflow";

/**
 * MESSAGES (R13), as a person uses it: `/messages`, reached while the redesign is only previewed. Conversations is the
 * default tab; Announcements is a second tab for the people who may post a notice, at `?tab=announcements`.
 * Every locator is scoped to `[data-messages-screen]` or to the tab strip's `nav`, never to the whole page: Post and
 * Delete repeat between the panel and its confirm dialog.
 */
export const MESSAGES_PATH = SCREENS_BUILT.messages ?? "/messages";

/** The screen's root. Everything a spec finds is found inside it. */
export const region = (page: Page): Locator => page.locator("[data-messages-screen]");

/** Opens Messages as a building screen, on a tab (the default is Conversations), and waits for the screen's marker. */
export async function open(page: Page, tab?: "announcements"): Promise<Locator> {
  await page.goto(consoleUrl(tab ? `${MESSAGES_PATH}?tab=${tab}` : MESSAGES_PATH, "build"));
  await region(page).waitFor({ state: "visible" });
  return region(page);
}

/** A tab link inside the strip (the strip's `nav` is named "Messages"). */
export const tab = (page: Page, name: "Conversations" | "Announcements"): Locator =>
  region(page).getByRole("navigation", { name: "Messages" }).getByRole("link", { name, exact: true });

/**
 * The address holds the tab asked for AND the preview's own two parameters: a press that drops either is the fault R11's gate
 * caught on the board's week strip. `want` null means the default tab (no `tab=`).
 */
export async function expectAt(page: Page, want: "announcements" | null, what: string): Promise<void> {
  await expect
    .poll(
      () => {
        const u = new URL(page.url());
        return JSON.stringify([u.pathname, u.searchParams.get("tab"), u.searchParams.get("stepper"), u.searchParams.get("build")]);
      },
      { message: `${what}: the address does not hold ${want ? `tab=${want}` : "no tab"} with stepper=1&build=1 (${page.url()})`, timeout: 20_000 },
    )
    .toBe(JSON.stringify(["/messages", want, "1", "1"]));
}

/** The menu on this screen size: the sidebar, or the phone's drawer (opened, and settled). */
export async function openMenu(page: Page): Promise<Locator> {
  // "Open menu", exactly: the drawer's own "Close menu" would match a looser name.
  const opener = page.getByRole("button", { name: "Open menu" });
  if (await opener.isVisible().catch(() => false)) {
    await opener.click();
    const drawer = page.locator(".m-drawer");
    await expect(drawer).toBeVisible();
    // The drawer slides in over 220ms; a press inside that window lands on the backdrop.
    await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
    return drawer;
  }
  const side = page.locator("aside.app-sidebar nav");
  await expect(side).toBeVisible();
  return side;
}

/**
 * NOTHING SIDEWAYS AT 320px (R11's gate-3 condition, for a view the console sweep does not walk). Sets the viewport to
 * 320x568, reloads, and asserts that the region does not scroll sideways, nothing on the page is past the edge
 * (`overflowing`), and every control named is visible and inside 0..321. The viewport is put back after.
 * (R11 writes the same check in `leaderboard.ts`; lifting both into `e2e/overflow.ts` is owed once that merges.)
 */
export async function expectFitsAt320(page: Page, where: string, controls: readonly Locator[]): Promise<void> {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 568 });
  try {
    await page.reload();
    const screen = region(page);
    await screen.waitFor({ state: "visible" });
    const sideways = await screen.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways, `${where}: the screen scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    expect(await overflowing(page), `${where}: something runs past the edge at 320px`).toEqual([]);
    for (const control of controls) {
      await expect(control, `${where}: a control is not visible at 320px`).toBeVisible();
      const box = await control.boundingBox();
      expect(box, `${where}: a control has no box at 320px`).not.toBeNull();
      expect(box!.x, `${where}: a control starts left of the screen`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${where}: a control ends past the right edge`).toBeLessThanOrEqual(321);
    }
  } finally {
    if (before) await page.setViewportSize(before);
  }
}
