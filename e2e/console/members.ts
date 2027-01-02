import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { expect } from "@playwright/test";
import { SCREENS_BUILT } from "./index";

/**
 * THE CLUB'S MEMBERS (R7), as a person uses it: `/roster`, reached while the redesign is only previewed. A
 * member's history opens under the name pressed (`?member=`), and above the list for somebody the list does not show.
 */
export const MEMBERS_PATH = SCREENS_BUILT.members ?? "/roster";

/** Opens Members as a building screen, optionally on one member's history. */
export async function openMembers(page: Page, memberId?: string): Promise<void> {
  const path = memberId ? `${MEMBERS_PATH}?member=${encodeURIComponent(memberId)}` : MEMBERS_PATH;
  await page.goto(consoleUrl(path, "build"));
  // No networkidle: a page can draw whole and never go quiet (menu prefetches), and a wait on quiet hid the line that hung.
  // Bounded, and it names where the page is when the heading never comes (a test timeout says only "closed").
  await page
    .getByRole("heading", { level: 1, name: "Members" })
    .waitFor({ state: "visible", timeout: 30_000 })
    .catch(async (e) => {
      throw new Error(`Members did not draw its heading: at ${page.url()}, h1 "${(await page.locator("h1").first().textContent().catch(() => null)) ?? "none"}". ${String(e)}`);
    });
}

/** The history that is open; find controls INSIDE it. One member's at a time. */
export async function historyOf(page: Page): Promise<Locator> {
  const history = page.locator("#history");
  await expect(history, "no member's history is open").toBeVisible();
  return history;
}

/** The one press of the room, and the line beside it. */
export const membersDock = (page: Page): Locator => page.locator("[data-members-screen] [data-dock]");
