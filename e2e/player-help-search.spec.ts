import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession, NAMES } from "./rounds-fixture";

/**
 * A PLAYER CAN SEARCH HELP (help audit fix 7, second half) — as the member who stands on a tee with one question.
 *
 * `/me/help` is 26 questions. The box at the top finds one by typing: no Search press, one answer per topic
 * (the question, the matching line, its "Open ..." button), the club's own words ("organiser" at a British
 * club), and it works with no signal because nothing is asked of the server per key. Two throwaway clubs,
 * `zz-helpsearch-us` and `zz-helpsearch-uk`, dropped in a `finally`. The phone project only: the box is a phone
 * box, measured at 393 and again at 320.
 *
 * Journey: a member opens Help (as before), types, reads the answer in place (0 presses after typing) and
 * opens the screen with 1. No press is added to any path in `journey-budgets.ts`.
 */

async function go(page: Page, path: string) {
  await page.goto(`${path}?bust=${Date.now()}`);
  expect(new URL(page.url()).pathname, `sent away from ${path} - not signed in?`).toBe(path);
  await expect(page.locator("main h1").first()).toBeVisible();
}

const WANT = {
  us: { country: "US", organizer: "organizer", other: "organiser" },
  uk: { country: "GB", organizer: "organiser", other: "organizer" },
} as const;

for (const register of ["us", "uk"] as const) {
  test(`a ${register.toUpperCase()} member finds an answer by typing, offline too`, async ({ page, context, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "a phone box, measured at 393 and 320");
    const want = WANT[register];
    const mark = `zz-helpsearch-${register}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "member");
    const club = await makeClub(mark);
    try {
      await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "community", country: want.country } });
      const { event, players } = await makeEvent(club, "Autumn Stableford", { stages: [{ format: "Stableford" }] });
      const member = await memberSession(event.id, `${mark}-member@example.invalid`, NAMES[1]);
      await signInWith(context, baseURL!, member.session, event.id);
      void players;

      const box = page.getByRole("searchbox", { name: "Search Help" });
      const hits = page.getByTestId("help-hits");
      const said = page.locator('main [role="status"]');

      await test.step("the box is 44 px tall with 16 px text, and an empty box draws no answers", async () => {
        await go(page, "/me/help");
        await expect(box).toBeVisible();
        const size = await box.evaluate((el) => ({ h: el.getBoundingClientRect().height, px: parseFloat(getComputedStyle(el).fontSize) }));
        expect(size.h).toBeGreaterThanOrEqual(44);
        expect(size.px).toBeGreaterThanOrEqual(16);
        await expect(hits).toHaveCount(0);
        await expect(page.locator("#start-here")).toBeVisible();
      });

      await test.step("typing is the search: one answer per topic, with the line and its Open button", async () => {
        await box.fill("waiting list");
        await expect(hits).toBeVisible();
        const enter = hits.locator("li").filter({ hasText: "How do I enter a tournament?" });
        await expect(enter).toHaveCount(1);
        await expect(enter).toContainText("waiting list");
        await expect(enter.getByRole("link", { name: /^Open / })).toBeVisible();
        await expect(said).toContainText(/\d answers?\./);
      });

      await test.step("the club's own word finds it, the other country's does not", async () => {
        await box.fill(want.organizer);
        await expect(hits).toBeVisible();
        await box.fill(want.other);
        await expect(said).toContainText("Nothing matches");
        await expect(hits).toHaveCount(0);
      });

      await test.step("nothing found teaches in one sentence and Start here stays", async () => {
        await box.fill("zzqxj");
        await expect(said).toContainText("Try one word");
        await expect(page.locator("#start-here")).toBeVisible();
      });

      await test.step("with no signal it still answers", async () => {
        await context.setOffline(true);
        try {
          await box.fill("card");
          await expect(hits).toBeVisible();
          await expect(said).toContainText(/\d answers?\./);
        } finally {
          await context.setOffline(false);
        }
      });

      await test.step("at 320 wide nothing scrolls sideways", async () => {
        await page.setViewportSize({ width: 320, height: 700 });
        await box.fill("tee");
        await expect(hits).toBeVisible();
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(wide).toBeLessThanOrEqual(0);
      });

      await test.step("one press opens the screen the answer is about", async () => {
        await box.fill("waiting list");
        await hits.locator("li").filter({ hasText: "How do I enter a tournament?" }).getByRole("link", { name: /^Open / }).click();
        await expect(page).toHaveURL(/\/me\/events/);
      });
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}
