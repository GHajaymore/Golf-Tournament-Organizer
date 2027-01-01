import { test, expect } from "./coverage";

/** ON A CHECK BRANCH ONLY: a page that stops, so the look after a failed test is seen to work. */
test("a page that stops is named", async ({ page }) => {
  test.setTimeout(40_000);
  await page.goto("/login");
  await expect(page.locator("body")).toBeVisible();
  void page.evaluate(() => {
    for (;;) performance.now();
  }).catch(() => undefined);
  await page.locator("body").click();
});
