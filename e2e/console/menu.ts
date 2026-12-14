import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { openDisclosure } from "./index";

/** The phone's foot in the new frame (RD-16): the tabs, and the sheet behind More. */
export const phoneFoot = (page: Page): Locator => page.locator(".sp-foot");

/** The room's own tab at the foot of a phone, where it has one; a tab is one press, and needs no sheet. */
export const tabTo = (page: Page, path: string): Locator => phoneFoot(page).locator(`a.sp-tab[href="${path}"], a.sp-tab[href^="${path}?"]`);

/** More, opened: the sheet from the foot of the phone. */
export async function openMore(page: Page): Promise<Locator> {
  await openDisclosure(phoneFoot(page).getByRole("button", { name: "More", exact: true }));
  const sheet = page.getByRole("dialog", { name: "More", exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
}

/**
 * THE CONSOLE'S MENU as a person reaches it, opened, whichever is drawn:
 *
 *   a wide screen          the sidebar, or the new frame's rail
 *   a phone, as shipped    the drawer behind "Open menu"
 *   a phone, new frame     the foot: its tabs, and every other room in the sheet behind More
 *
 * A spec reads or presses a menu door through it (`getByRole("link", { name })` on what this returns), never by writing the address.
 * On the new phone a room that is a TAB is read from here like any other, and is pressed with the sheet shut (`tabTo`).
 */
export async function openMenu(page: Page): Promise<Locator> {
  // "Open menu", exactly: the drawer's own "Close menu" would match a looser name.
  const opener = page.getByRole("button", { name: "Open menu", exact: true });
  const side = page.locator("aside.app-sidebar nav");
  const foot = phoneFoot(page);
  // One of the three is drawn before any is asked for: which frame this is, is a fact of the page and not of how fast it came.
  await expect(opener.or(side).or(foot).filter({ visible: true }).first(), "no menu of any kind is drawn").toBeVisible({ timeout: 30_000 });
  if (await foot.isVisible()) {
    await openMore(page);
    return foot;
  }
  if (await opener.isVisible()) {
    await opener.click();
    const drawer = page.locator(".m-drawer");
    await expect(drawer).toBeVisible();
    // The drawer slides in over 220ms; a press inside that window lands on the backdrop.
    await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
    return drawer;
  }
  return side;
}
