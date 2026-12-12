import { expect, type Locator, type Page } from "@playwright/test";

/**
 * PRESS A SAVE AND WAIT FOR THE SAVE ITSELF (F-GRP-1, 11 Dec 2026).
 *
 * A settings card's button leaves the page while nothing is unsaved. Waiting only for it to leave
 * is the wrong wait: it can read "gone" before the server action has answered, and a spec that
 * then navigates away may cancel a save that was never sent. So the server action's own POST is
 * listened for BEFORE the press (as casual-round.spec.ts does for a score) and waited for AFTER
 * it, and only then is the button's leaving read as the page's own word for done.
 */
export async function pressSaveAndWaitForIt(page: Page, button: Locator, timeout = 20_000) {
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout });
  await button.click();
  await answered;
  await expect(button).toHaveCount(0, { timeout });
}
