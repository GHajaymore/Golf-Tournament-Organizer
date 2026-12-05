import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";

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
