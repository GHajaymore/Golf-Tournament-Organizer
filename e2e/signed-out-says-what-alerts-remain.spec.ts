import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seed, teardown } from "../scripts/seed-club.mjs";

/**
 * SIGNED OUT, AND TOLD WHEN ALERTS MAY STILL REACH A PHONE (B47 finding F1).
 *
 * When Sign out or Sign out everywhere cannot forget the person's phones twice over, the action
 * lands them on `/signed-out?alerts=left&from=...` (the unit and audit tests hold the action
 * itself, with both forgets forced to fail). A browser cannot make the server's database refuse,
 * so this walks the screen that press ends on: it says they ARE signed out, that alerts could not
 * be stopped on every phone, and what to do; and a plain landing on it says nothing alarming.
 * Nothing is stubbed and nothing is seeded: the page reads two words from the address.
 */

for (const from of ["everywhere", "here"] as const) {
  test(`the notice after a sign-out (${from}) says signed out, and what remains`, async ({ page }) => {
    const errors: string[] = [];
    watchPageErrors(page, errors);
    await page.goto(`/signed-out?alerts=left&from=${from}`);
    const notice = page.locator('section[role="status"]');
    await expect(notice.getByRole("heading", { level: 1 })).toHaveText(from === "everywhere" ? "You are signed out everywhere" : "You are signed out");
    await expect(notice).toContainText("could not stop alerts on every phone");
    await expect(notice).toContainText("turn alerts off on that phone");
    await expect(notice.getByRole("link", { name: "Sign in" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("CONTROL: a landing on the page with no failure says nothing about alerts", async ({ page }) => {
  await page.goto("/signed-out");
  const notice = page.locator('section[role="status"]');
  await expect(notice.getByRole("heading", { level: 1 })).toHaveText("You are signed out");
  await expect(notice).not.toContainText("alerts");
});

/**
 * A crafted link must not tell a signed-in person they are signed out (gate 1418, R1). Signed in
 * as the seeded club's player, open the notice's address: they are sent on to their own home and
 * nothing on the page says they are signed out. One project: a rule about sessions, not widths.
 */
test("a signed-in person who opens /signed-out is not told they are signed out", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "one project: a rule about sessions, not about widths");
  const club = await seed();
  try {
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
    try {
      await context.addCookies([{ name: "ng_session", value: club.player.session, url: baseURL! }]);
      const page = await context.newPage();
      await page.goto("/signed-out?alerts=left&from=everywhere");
      await expect(page).toHaveURL(/\/me(\/|\?|$)/);
      // The same line e2e/dialog.spec.ts asserts on the player's /me (the "Today" screen).
      await expect(page.getByRole("button", { name: /sign out/i }).first(), "Today has not drawn the sign-out button").toBeVisible();
      await expect(page.locator("body")).not.toContainText("signed out");
    } finally {
      await context.close();
    }
  } finally {
    await teardown();
  }
});
