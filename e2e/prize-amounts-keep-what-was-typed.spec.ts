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

    // 60 in place of the 50, and the 50 straight back, with the save of 60 anywhere between sent and answered: what is stored is
    // what the box shows. `fill` replaces the amount; typing into a box holding 50 adds to it (6050, the nightly of 19 Dec 2026).
    await box(first).fill("60");
    await page.keyboard.press("Tab");
    await box(first).fill("50");
    await page.keyboard.press("Tab");
    await savedBeforeReload(prizesCard(page)); // first: 50 is also what was stored before, so asked sooner it would prove nothing
    await expect.poll(() => amountOf(first), { timeout: 20_000, message: "the last amount typed was not the one stored" }).toBe(50);
    await page.reload();
    await expect(box(first), "the box shows an amount that is not the stored one").toHaveValue("50", { timeout: 20_000 });
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * AN AMOUNT PUT BACK TO WHAT IT WAS, WHILE THE CHANGE IS STILL SAVING, IS STORED.
 *
 * Found by a nightly on WebKit (19 Dec 2026): the box showed 50, the amount it had before, and the club held the one typed in
 * between. The save of 60 is held here until the 50 is typed and the box is left, so the second save always waits behind the first.
 *
 * The nightly's own moment is later and a few hundredths of a second wide: the answer is in, and the new screen is drawn but not
 * put up. No route can hold that open in a browser; `src/lib/__tests__/a-prize-amount-put-back-is-sent.test.tsx` does, with
 * React itself.
 */
test.describe("with the save held", () => {
  // WebKit: a save the service worker sends never meets `page.route`, so nothing would be held (G411-3).
  test.use({ serviceWorkers: "block" });

  test("an amount put back while the change saves is the one stored", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-wa4s-${testInfo.project.name}`;
    const club = await rf.makeClub(mark);
    try {
      const { event } = await rf.makeEvent(club, "Spring Medal", { stages: [{}] });
      const category = `${mark} Winner`;
      const prize = await rf.prisma.prize.create({ data: { eventId: event.id, category, position: 1, amount: 50 } });
      await rf.signIn(context, baseURL!, club, event.id);
      await page.goto(`/prizes?bust=${Date.now()}`);
      const box = page.getByLabel(`Amount for ${category}`).locator("visible=true");
      await expect(box, "the prize list does not open on the stored amount").toHaveValue("50", { timeout: 20_000 });

      let letGo = () => {};
      const held = new Promise<void>((done) => (letGo = done));
      const saves: string[] = [];
      await page.route("**/prizes**", async (route) => {
        const said = route.request().method() === "POST" ? (route.request().postData() ?? "") : "";
        if (!said.includes(prize.id)) return route.fallback();
        saves.push(said);
        await held;
        await route.fallback();
      });

      await box.fill("60");
      await page.keyboard.press("Tab");
      await expect.poll(() => saves.length, { timeout: 20_000, message: "the save of 60 was never sent, so nothing was held" }).toBe(1);
      await box.fill("50");
      await page.keyboard.press("Tab");
      letGo();
      await expect.poll(() => saves.length, { timeout: 20_000, message: "the 50 was never sent: the box shows it and the club holds 60" }).toBe(2);
      await savedBeforeReload(prizesCard(page));
      await expect(box).toHaveValue("50");
      const stored = async () => (await rf.prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).amount;
      await expect.poll(stored, { timeout: 20_000, message: "the box shows 50 and that is not what is stored" }).toBe(50);
      await page.reload();
      await expect(box, "the amount put back is not on the page after a reload").toHaveValue("50", { timeout: 20_000 });
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
