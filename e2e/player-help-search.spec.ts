import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Locator } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession, NAMES } from "./rounds-fixture";

/**
 * A PLAYER ON THE FIRST TEE OPENS HELP AND FINDS THE ANSWER IN ONE PRESS, OR TYPE AND ONE PRESS.
 *
 * The page is "Start here" (four jobs), a search box, and four groups. This does what the player does: sees the search box and
 * Start here on the first screen, presses "Find your tee time", types "tee time" and "wrong score", types nonsense and takes the
 * offer of the whole list. Walked on the phone and the small phone, where the first screen is short.
 *
 * Memory: one browser context, one small fixture club (`zz-help-search-*`), dropped in a `finally`. Light.
 */

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** The control is live: React has taken it over, so a key typed now is not lost to a page still loading. */
async function live(control: Locator, what: string) {
  await expect
    .poll(() => control.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$"))), {
      timeout: 20_000,
      message: `${what} never went live (React did not take it over)`,
    })
    .toBe(true);
}

test("Help: Start here and the search box answer a player in their words", async ({ browser, baseURL }, testInfo) => {
  test.skip(!["phone", "small-phone"].includes(testInfo.project.name), "the first screen is the phone's");
  const mark = `zz-help-search-${testInfo.project.name}`;
  const errors: string[] = [];
  const club = await makeClub(mark);
  const ctx = await browser.newContext({ baseURL, serviceWorkers: "block" });
  try {
    const { event, players } = await makeEvent(club, "Autumn Stableford", { stages: [{ format: "Stableford" }] });
    const member = await memberSession(event.id, players[0].email, NAMES[0]);
    await signInWith(ctx, baseURL!, member.session, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "member");

    await page.goto(`/me/help?bust=${Date.now()}`);
    expect(new URL(page.url()).pathname, "sent away from Help: not signed in?").toBe("/me/help");
    const main = page.locator("main");
    await expect(main.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
    const box = main.getByLabel("Search help");
    await live(box, "the search box");

    await test.step("the search box and Start here are on the first screen", async () => {
      const height = page.viewportSize()!.height;
      const startHere = main.getByRole("heading", { name: "Start here" });
      for (const el of [box, startHere]) {
        const at = await el.boundingBox();
        expect(at, "drawn").not.toBeNull();
        expect(at!.y + at!.height, "inside the first screen").toBeLessThanOrEqual(height);
      }
      for (const job of ["Find your tee time", "Open your card", "Enter a score", "See the board"]) {
        await expect(main.getByRole("button", { name: job })).toBeVisible();
      }
    });

    await test.step("one press from Start here opens the answer", async () => {
      await main.getByRole("button", { name: "Find your tee time" }).click();
      await expect(main.locator("details#help-tee-time")).toHaveJSProperty("open", true);
      // For the UI/UX render pass: the live screen after the press, saved with the round's captures.
      const dir = join("test-results", "standard-setup-under-ten-train40-player-help");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `help-after-start-here-${testInfo.project.name}.png`);
      await page.screenshot({ path: file });
      await testInfo.attach(`help-after-start-here-${testInfo.project.name}`, { path: file, contentType: "image/png" });
    });

    await test.step('typing "tee time" and "wrong score" puts the right topic first', async () => {
      await box.fill("tee time");
      await expect(main.locator("details summary").first()).toContainText("Where is my tee time?");
      await box.fill("wrong score");
      await expect(main.locator("details summary").first()).toContainText("Something on my card is wrong.");
    });

    await test.step("nothing found says so and offers the full list", async () => {
      await box.fill("zzqx nothing");
      await expect(main.getByRole("status")).toContainText("Nothing matches");
      await expect(main.locator("details")).toHaveCount(0);
      await main.getByRole("button", { name: "see every question" }).click();
      await expect(box).toHaveValue("");
      await expect(main.getByRole("heading", { name: "Start here" })).toBeVisible();
      await expect(main.locator("details").first()).toBeVisible();
    });
  } finally {
    await ctx.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
