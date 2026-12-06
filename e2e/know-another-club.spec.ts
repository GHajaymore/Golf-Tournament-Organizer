import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { makeClub, makeEvent, dropClub, signIn, prisma } from "./rounds-fixture";

/**
 * "KNOW ANOTHER CLUB?" (2026-12-06): ONE CALM CARD, ONCE, AFTER AN EVENT IS COMPLETED.
 *
 * Done as the secretary would:
 *
 *   a Birdie club, an event completed       her home shows the card, with the code button beside it
 *   she presses Dismiss                     it goes, at once, and the person's own row is stamped
 *   a SECOND completed event, same club      her home for that one does not bring it back (it is hers, not the event's)
 *   an Albatross (white-label) club, completed  its secretary is never shown it (the control for the first step: the
 *                                           card is there when it should be, and absent on the one plan that hides it)
 *
 * What it cannot see: that a player's screen never draws it (unit test, `know-another-club.test.ts`, holds the
 * staff gate), and the dismissal on another DEVICE (the audit test reads the row a second session would read).
 * Throwaway clubs under `zz-know-club-<project>`, invented names, dropped in `finally`. Service worker blocked.
 */

test("a completed event offers the card once; Dismiss keeps it away on every event; Albatross never gets it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const project = testInfo.project.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const birdie = await makeClub(`zz-know-club-a-${project}`, { plan: "society" });
  const albatross = await makeClub(`zz-know-club-b-${project}`, { plan: "enterprise" });
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    // The secretary's own events: completed "in another tab" (the database), as a finished weekend is.
    const first = await makeEvent(birdie, "Spring Medal", { status: "completed", stages: [{}], players: 4 });
    const second = await makeEvent(birdie, "Autumn Medal", { status: "completed", stages: [{}], players: 4 });
    const white = await makeEvent(albatross, "White Label Cup", { status: "completed", stages: [{}], players: 4 });

    const page = await context.newPage();
    watchPageErrors(page, errors);
    const card = page.locator("[data-know-another-club]");

    await test.step("a completed event: her home shows the card and the code button", async () => {
      await signIn(context, baseURL!, birdie, first.event.id);
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await expect(page.getByText(`${birdie.mark} Spring Medal`).first(), "the home has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(card.getByText("Know another club?"), "the card is not offered after completion").toBeVisible();
      await expect(card).toContainText("Show them this code.");
      await expect(card.getByRole("button", { name: "Show TourneyHQ's code" })).toBeVisible();
    });

    await test.step("Dismiss takes it away, and the person's row says so", async () => {
      await card.getByRole("button", { name: "Dismiss" }).click();
      await expect(card).toHaveCount(0, { timeout: 20_000 });
      await expect
        .poll(async () => (await prisma.user.findUnique({ where: { id: birdie.userId } }))?.knowAnotherClubDismissedAt != null, { timeout: 20_000 })
        .toBe(true);
    });

    await test.step("on her other completed event it does not come back", async () => {
      await context.clearCookies();
      await signIn(context, baseURL!, birdie, second.event.id);
      await page.goto(`/dashboard?bust=${Date.now()}`);
      // The page's own content first, so an empty half-loaded page cannot pass the absence check.
      await expect(page.getByText(`${birdie.mark} Autumn Medal`).first(), "the second home has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(card, "a dismissed card came back on another event").toHaveCount(0);
    });

    await test.step("Albatross: a white-label club's secretary is never shown it", async () => {
      await context.clearCookies();
      await signIn(context, baseURL!, albatross, white.event.id);
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await expect(page.getByText(`${albatross.mark} White Label Cup`).first(), "the Albatross home has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(card, "Albatross was shown the card").toHaveCount(0);
    });

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
    await dropClub(birdie.mark);
    await dropClub(albatross.mark);
  }
});
