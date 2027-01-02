import { expect, type Locator, type Page } from "@playwright/test";
import { HomeScreen } from "./console/home";

/**
 * PUBLISH TO PLAYERS, FROM TEE TIMES & DRAW (S4, 12 Dec 2026), as the measured set-up walks press it: with the draw on the screen
 * and nothing saved, the press at the end of the bar and its confirm save that draw, take the tournament live and show the sheet
 * to players. Two presses, where launching, "Save & publish" and "Publish the tee sheet" were four. Its own checks: the box says
 * beforehand that the draw is saved first and that the times go out; the screen says afterwards that they did.
 *
 * `press` is the walk's own (so both presses are counted); the caller has opened Tee times & draw and checks the database.
 */
export async function publishFromTeeTimes(walk: { press: (l: Locator, what: string) => Promise<unknown> }, page: Page): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible({ timeout: 30_000 });
  const home = new HomeScreen(page);
  const publish = home.launchButton().locator("visible=true").first();
  await expect(publish, "Tee times & draw draws no Publish to players").toBeVisible({ timeout: 30_000 });
  // The foot's press has just become Publish as the draw came up, so it takes nothing for a second (`NEW_ACT_MS`). A refusal has its reason beside it and does not pass.
  const refusal = async () => {
    if ((await publish.getAttribute("aria-disabled")) !== "true") return null;
    const by = await publish.getAttribute("aria-describedby");
    return by === null ? "the press takes nothing, and no reason is given" : page.locator(`[id="${by}"]`).innerText();
  };
  await expect.poll(refusal, { timeout: 5_000, message: "Publishing is refused on Tee times & draw" }).toBeNull();
  await walk.press(publish, "“Publish to players”");
  const dialog = home.launchDialog();
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.locator("[data-draw-saved-first]"), "the box does not say the draw on the screen is saved first").toContainText("The draw on your screen is saved first");
  await expect(home.launchList(dialog, "players"), "the box does not say Round 1's times go out").toContainText("Tee times go out");
  await walk.press(dialog.getByRole("button", { name: "Publish to players" }), "“Publish to players”, in the dialog");
  await expect(dialog, "the publish dialog stayed open").toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("[data-published-line]"), "the screen does not say what went out").toContainText("Published to players. Tee times are out", { timeout: 20_000 });
}
