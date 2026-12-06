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
 * One club per project, `zz-event-days-<project>`, invented names, dropped in the `finally`. Nothing is saved until the year is corrected.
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

type Refusal = (text: RegExp) => Locator;
type Press = { refused: () => Promise<void>; commit: () => Promise<void> };

async function typeIt(page: Page, eventId: string, first: Locator, last: Locator, refusal: Refusal, press: Press, picker: boolean) {
  const stored = async () => (await prisma.event.findUnique({ where: { id: eventId }, select: { startOn: true } }))?.startOn ?? "";
  await expect(first).toBeVisible();
  await expect(last).toHaveValue("");
  const { before, year } = await digitsOf(page);
  await first.click();
  // Everything before the year, then the year as a person types it: one digit, a pause, the rest.
  // A phone has no segments to type into (its date box opens the system picker and keys do nothing), so there the two
  // values the segments report are set directly: year 2, then year 31. The app is asked the same thing either way.
  if (picker) await first.fill("0002-12-05");
  else {
    await first.pressSequentially(before);
    await first.pressSequentially(year.slice(0, 1));
  }
  // The year so far is 0002 and the person is told so, in words, beside the field.
  await expect(refusal(/year 2\b/)).toBeVisible();
  if (picker) await first.fill("0031-12-05");
  else await first.pressSequentially(year.slice(1));
  // CI, 6 Dec: Chromium restarts the year segment after the pause, so "031" is read as year 0031. That is what
  // a secretary gets, so it is pinned, and the app must refuse it in words and keep nothing.
  await expect(first).toHaveValue(`0031-12-05`);
  await expect(refusal(/year 31\b/)).toBeVisible();
  await press.refused();
  expect(await stored()).toBe("");
  // The secretary corrects the year; the words go, the last day follows, and it saves.
  await first.fill(`${YEAR}-12-05`);
  await expect(first).toHaveValue(`${YEAR}-12-05`);
  await expect(last).toHaveValue(`${YEAR}-12-05`);
  await expect(refusal(/year \d+\b/)).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/0002|0031|year 2\b|year 31\b/);
  await press.commit();
  await expect.poll(stored).toBe(`${YEAR}-12-05`);
}

for (const screen of ["old", "redesigned"] as const) {
  test(`the ${screen} Event: typing the year a digit at a time leaves the last day at the day typed`, async ({ page, context, baseURL }, testInfo) => {
    const mark = `zz-event-days-${screen === "old" ? "o" : "r"}-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    const picker = !!testInfo.project.use.isMobile;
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
        const saveDates = page.getByRole("button", { name: /Save dates/ });
        await typeIt(
          page,
          event.id,
          when.getByLabel("Tournament dates, first day"),
          when.getByLabel("Tournament dates, last day"),
          (text) => when.locator('p[role="alert"]').filter({ hasText: text }),
          { refused: () => expect(saveDates).toBeDisabled(), commit: () => saveDates.click() },
          picker,
        );
      } else {
        const ev = new EventScreen(page);
        await ev.open();
        const when = ev.section("when");
        await typeIt(
          page,
          event.id,
          when.getByLabel("Tournament dates, first day"),
          ev.lastDay(),
          (text) => ev.refusal(text),
          {
            refused: async () => {
              await ev.save().click();
              // Said twice on purpose: beside the field (the test id) and beside Save.
              await expect(page.getByTestId("event-days-refusal").filter({ hasText: /year 31\b/ })).toBeVisible();
              await expect(page.locator('[data-event-screen] p[role="alert"]:not([data-testid])').filter({ hasText: /year 31\b/ })).toBeVisible();
            },
            commit: () => ev.saveAndWait(),
          },
          picker,
        );
      }
    } finally {
      await prisma.event.deleteMany({ where: { organizationId: club.orgId } });
      await dropClub(mark);
    }
  });
}
