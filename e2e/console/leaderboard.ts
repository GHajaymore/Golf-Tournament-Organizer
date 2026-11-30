import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { SCREENS_BUILT } from "./index";

/**
 * THE CONSOLE'S MENU as a person reaches it: the sidebar on a wide screen, the drawer behind "Open menu" on a phone. A spec presses
 * a menu door through it (`getByRole("link", { name })` on what this returns), never by writing the address.
 */
export async function openMenu(page: Page): Promise<Locator> {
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
 * THE REDESIGNED LEADERBOARD, AS A PERSON READS IT (R11): one place to read who is winning, with a view for each board the
 * event has (the table, the bracket, the cup, the week). Opened at its building address (`?stepper=1&build=1`) and found by
 * its marker, `[data-leaderboard-screen]`, never by a position. A spec that ports to the new screen asks this object, so the
 * screen's markup changes in one place.
 *
 * The board is never folded on a phone, so nothing here needs `openFold`; a spec that presses a control elsewhere that IS
 * folded (Tee times & draw's sections) uses that screen's own page object.
 */
export class LeaderboardPage {
  constructor(readonly page: Page) {}

  /** The screen's path while it is built (`SCREENS_BUILT.leaderboard`), for one view and one round. */
  static path(view?: string, round?: string): string {
    const q = new URLSearchParams();
    if (view) q.set("view", view);
    if (round) q.set("round", round);
    const query = q.toString();
    return `${SCREENS_BUILT.leaderboard ?? "/leaderboard"}${query ? `?${query}` : ""}`;
  }

  /** Opens the screen (a fresh load, so what it shows is what the server holds) and waits for its marker. */
  async open(view?: string, round?: string): Promise<void> {
    await this.page.goto(consoleUrl(LeaderboardPage.path(view, round), "build"));
    await this.region().waitFor({ state: "visible" });
  }

  /** Everything the screen draws, and the only place a spec looks. */
  region(): Locator {
    return this.page.locator("[data-leaderboard-screen]");
  }

  /** The row of tabs, present only when the event has more than one board. */
  tabs(): Locator {
    return this.region().getByRole("navigation", { name: "Boards" });
  }

  /** One tab, by the words on it. */
  tab(name: "Board" | "Bracket" | "Team cup" | "This week"): Locator {
    return this.tabs().getByRole("link", { name, exact: true });
  }

  /**
   * THE VIEW AT 320 PIXELS, the width the console sweep holds every screen to: reloads at that width, then asserts the page does not
   * scroll sideways and that every control named lies inside the viewport (a control cut off at the edge cannot be pressed).
   * `controls` are found by the caller, by role, inside this screen's region.
   */
  async expectFitsAt320(where: string, controls: Locator[]): Promise<void> {
    await this.page.setViewportSize({ width: 320, height: 568 });
    await this.page.reload();
    await this.region().waitFor({ state: "visible" });
    const over = await this.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, `${where}: the page scrolls sideways by ${over}px at 320px`).toBeLessThanOrEqual(0);
    for (const [i, control] of controls.entries()) {
      await expect(control, `${where}: control ${i + 1} is not drawn at 320px`).toBeVisible();
      const box = await control.boundingBox();
      expect(box, `${where}: control ${i + 1} has no box`).not.toBeNull();
      expect(box!.x, `${where}: control ${i + 1} starts left of the viewport`).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, `${where}: control ${i + 1} runs past the right edge (320px)`).toBeLessThanOrEqual(321);
    }
  }

  /** One tie of the bracket drawn here, by its key (`winners-<round>-<n>`). */
  tie(key: string): Locator {
    return this.region().locator(`[data-tie="${key}"]`);
  }
}
