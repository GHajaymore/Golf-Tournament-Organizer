import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { savedBeforeReload, prizesCard } from "./save-settled";

/**
 * TWO PRIZE AMOUNTS TYPED ONE AFTER THE OTHER ARE BOTH KEPT (walk A, WA-4).
 *
 * Journey: set up an event (the prize list). The secretary types 50 in Winner, Tabs on to Runner-up and types 30 at once, without
 * waiting for the first to save. The first box's save used to switch the second box off while it was being typed in, and what was
 * typed was dropped. Both are stored, and both are on the page after a reload.
 *
 * Their own club and event, invented names. Memory: light, one page.
 */
test.use({ storageState: { cookies: [], origins: [] } });

test("an amount typed while another saves is not lost", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-wa4-${testInfo.project.name}`;
  const club = await rf.makeClub(mark);
  try {
    const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}] });
    const first = `${mark} Winner`;
    const second = `${mark} Runner-up`;
    await rf.prisma.prize.create({ data: { eventId: event.id, category: first, position: 1, amount: 0 } });
    await rf.prisma.prize.create({ data: { eventId: event.id, category: second, position: 2, amount: 0 } });
    await rf.signIn(context, baseURL!, club, event.id);
    await page.goto(`/prizes?bust=${Date.now()}`);
    const box = (cat: string) => page.getByLabel(`Amount for ${cat}`).locator("visible=true");
    await expect(box(first), "the prize list is not drawn").toBeVisible({ timeout: 20_000 });

    await box(first).click();
    await page.keyboard.type("50");
    await page.keyboard.press("Tab"); // leaving the first box starts its save
    // The second box takes the keys at once: it must not have been shut by the save that just started.
    await expect(box(second), "the next box was shut while the first saved").toBeEnabled();
    await box(second).click();
    await page.keyboard.type("30");
    await page.keyboard.press("Tab");

    const amountOf = async (cat: string) => (await rf.prisma.prize.findFirstOrThrow({ where: { eventId: event.id, category: cat } })).amount;
    await expect.poll(() => amountOf(first), { timeout: 20_000, message: "the first amount was not stored" }).toBe(50);
    await expect.poll(() => amountOf(second), { timeout: 20_000, message: "the amount typed while the first saved was lost" }).toBe(30);
    await savedBeforeReload(prizesCard(page));
    await page.reload();
    await expect(box(first)).toHaveValue("50", { timeout: 20_000 });
    await expect(box(second), "the second amount is not on the page after a reload").toHaveValue("30");

    // The old value typed straight back while 50 may still be landing: what is stored is what the box shows.
    await box(first).click();
    await page.keyboard.type("60");
    await page.keyboard.press("Tab");
    await box(first).click();
    await box(first).fill("50");
    await page.keyboard.press("Tab");
    await expect.poll(() => amountOf(first), { timeout: 20_000, message: "the last amount typed was not the one stored" }).toBe(50);
    await savedBeforeReload(prizesCard(page));
    await page.reload();
    await expect(box(first), "the box shows an amount that is not the stored one").toHaveValue("50", { timeout: 20_000 });
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * AN AMOUNT SELECTED WHILE THE LAST ONE IS STILL SAVING IS REPLACED, NOT ADDED TO.
 *
 * On 19 Dec 2026 a nightly on WebKit stored 6050: 60 was saving, the box was selected for 50, and the 50 landed behind the 60.
 * The save is held here until the box is selected, then let go, so its answer lands between the selecting and the typing every
 * time. What a person selected must still be selected, and the typing must replace it.
 */
test.describe("with the save held", () => {
  // WebKit: a save the service worker sends never meets `page.route`, so nothing would be held (G411-3).
  test.use({ serviceWorkers: "block" });

  test("an amount selected while the last one saves is replaced, not added to", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-wa4s-${testInfo.project.name}`;
    const club = await rf.makeClub(mark);
    try {
      const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}] });
      const category = `${mark} Winner`;
      const prize = await rf.prisma.prize.create({ data: { eventId: event.id, category, position: 1, amount: 0 } });
      await rf.signIn(context, baseURL!, club, event.id);
      await page.goto(`/prizes?bust=${Date.now()}`);
      const box = page.getByLabel(`Amount for ${category}`).locator("visible=true");
      await expect(box, "the prize list is not drawn").toBeVisible({ timeout: 20_000 });
      const stored = async () => (await rf.prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).amount;

      let letGo = () => {};
      const held = new Promise<void>((done) => (letGo = done));
      let holding = 0;
      await page.route("**/prizes**", async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        holding += 1;
        await held;
        await route.fallback();
      });

      await box.click();
      await page.keyboard.type("60");
      await page.keyboard.press("Tab");
      await expect.poll(() => holding, { message: "the save of 60 was never sent, so nothing was held" }).toBe(1);
      await box.click();
      await box.selectText();
      letGo();
      await expect.poll(stored, { timeout: 20_000, message: "60 was not stored" }).toBe(60);
      await savedBeforeReload(prizesCard(page));
      await page.keyboard.type("50");
      await expect(box, "what was typed was added to the old amount").toHaveValue("50");
      await page.keyboard.press("Tab");
      await expect.poll(stored, { timeout: 20_000, message: "the amount typed last was not the one stored" }).toBe(50);
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
