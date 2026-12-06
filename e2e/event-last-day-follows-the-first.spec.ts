import { test, expect } from "./coverage";
import type { Locator, Page } from "@playwright/test";
import { EventScreen } from "./console/event";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * THE LAST DAY FOLLOWS THE FIRST, NOT THE FIRST KEYSTROKE OF IT (WA-8, 6 Dec 2026).
 *
 * Walked as the secretary does: an event with no days yet, the first day typed into its date box one key at a time, in the
 * order this browser draws month, day and year. While the year is still "2" the box reports year 0002; the old screens copied
 * that into the empty last day and left it there. Here the last day ends at the day typed, the sentence beside it has no year
 * 2, and the half-typed year is refused in words beside the field while it is wrong. Both screens (the old Event and the
 * redesigned one at its building address).
 *
 * One club per project, `zz-event-days-<project>`, invented names, dropped in the `finally`. Nothing is saved.
 * Light: one page, no scoring.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
test.describe.configure({ timeout: 120_000 });

const YEAR = 2031;

/** The digits of 5 December <YEAR>, in this browser's order of month, day and year. */
async function digitsOf(page: Page): Promise<{ before: string; year: string }> {
  return page.evaluate((y) => {
    const parts = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(Date.UTC(y, 11, 5, 12)));
    const order = parts.filter((p) => p.type === "month" || p.type === "day" || p.type === "year").map((p) => p.type);
    const value = (t: string) => (t === "month" ? "12" : t === "day" ? "05" : String(y));
    const yearAt = order.indexOf("year");
    return {
      before: order.slice(0, yearAt).map(value).join(""),
      year: String(y),
    };
  }, YEAR);
}

async function typeIt(page: Page, first: Locator, last: Locator, refusal: Locator) {
  await expect(first).toBeVisible();
  await expect(last).toHaveValue("");
  const { before, year } = await digitsOf(page);
  await first.click();
  // Everything before the year, then the year a digit at a time.
  await first.pressSequentially(before);
  await first.pressSequentially(year.slice(0, 1));
  // The year so far is 0002 and the person is told so, in words, beside the field.
  await expect(refusal).toContainText(/year 2\b/);
  // The browser's year segment starts afresh once the first digit has been read back (CI, 6 Dec: the rest
  // typed after the pause landed as 0031, not 2031), so the whole year is typed again, in one burst.
  await first.pressSequentially(year);
  await expect(first).toHaveValue(`${YEAR}-12-05`);
  // The last day went with it, and nothing says year 2 any more.
  await expect(last).toHaveValue(`${YEAR}-12-05`);
  await expect(refusal).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/0002|year 2\b/);
}

for (const screen of ["old", "redesigned"] as const) {
  test(`the ${screen} Event: typing the year a digit at a time leaves the last day at the day typed`, async ({ page, context, baseURL }, testInfo) => {
    const mark = `zz-event-days-${screen === "old" ? "o" : "r"}-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", {
        stages: [{}],
        event: { startOn: "", endOn: "", dates: "" },
      });
      await signIn(context, baseURL!, club, event.id);
      if (screen === "old") {
        await page.goto(`/event?bust=${Date.now()}`);
        await page.locator("h1").first().waitFor({ state: "visible" });
        const when = page.locator("main");
        await typeIt(
          page,
          when.getByLabel("Tournament dates, first day"),
          when.getByLabel("Tournament dates, last day"),
          when.locator('p[role="alert"]').filter({ hasText: /year 2\b/ }),
        );
      } else {
        const ev = new EventScreen(page);
        await ev.open();
        const when = ev.section("when");
        await typeIt(
          page,
          when.getByLabel("Tournament dates, first day"),
          ev.lastDay(),
          ev.refusal(/year 2\b/),
        );
      }
    } finally {
      await prisma.event.deleteMany({ where: { organizationId: club.orgId } });
      await dropClub(mark);
    }
  });
}
