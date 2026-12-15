import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../../src/lib/console-url";
import { SCREENS_BUILT } from "./index";
import { expectFitsAt320 as fitsAt320 } from "../overflow";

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

/** The console's menu as a person reaches it: one copy, `menu.ts`. */
export { openMenu } from "./menu";

/**
 * NOTHING SIDEWAYS AT 320px (R11's gate-3 condition, for a view the console sweep does not walk). The check is the one copy
 * in `e2e/overflow.ts`; this names the Messages region for it.
 */
export function expectFitsAt320(page: Page, where: string, controls: readonly Locator[]): Promise<void> {
  return fitsAt320(page, region(page), where, controls);
}
