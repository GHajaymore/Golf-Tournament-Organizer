import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { makeClub, makeEvent, dropClub, signInWith, prisma } from "./rounds-fixture";

/**
 * TOURNEYHQ'S CODE, BESIDE TOURNEYHQ'S NAME (2026-12-06; Ajay: "can we add barcode right after powered by TourneyHQ?").
 *
 * The public board's head says whose product it is; a small glyph sits right after the name, and pressing it opens
 * a dialog with the real code at 240 px, the lockup under it, and Done. Where a white-label club has put its own
 * logo in TourneyHQ's place there is no "Powered by" and so no button.
 *
 *   a society-plan club, a public board  -> the button, the dialog, the code's svg about 240 px, Done closes it
 *   an enterprise (white-label) club with a logo -> the board draws, and there is no button  (control: the one
 *                                            condition that takes it away; the first half proves the button is
 *                                            there when it should be)
 *
 * The code's address is asserted in the unit test (`tourneyhq-code.test.ts`, decoded with a real reader); here it is
 * the press, the dialog and its size. Throwaway clubs under `zz-hq-code-<project>`, invented names, dropped in
 * `finally`. Anonymous visitor, service worker blocked.
 */

// One white pixel: a real image, so the club's logo is "uploaded" without a file of ours.
const LOGO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("the board's TourneyHQ name has a code button that opens the real code, and a club's own mark has none", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const project = testInfo.project.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const birdie = await makeClub(`zz-hq-code-a-${project}`, { plan: "society" });
  const white = await makeClub(`zz-hq-code-b-${project}`, { plan: "enterprise" });
  const visitor = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    await prisma.organization.update({ where: { id: white.orgId }, data: { logoUrl: LOGO } });
    const a = await makeEvent(birdie, "Code Cup", { status: "live", stages: [{}], event: { leaderboardVisibility: "public" } });
    const b = await makeEvent(white, "Own Mark Cup", { status: "live", stages: [{}], event: { leaderboardVisibility: "public" } });

    const page = await visitor.newPage();
    watchPageErrors(page, errors);

    await page.goto(`/live/${a.event.shareToken}`);
    await expect(page.getByRole("heading", { name: "Code Cup" }).first(), "the board did not draw").toBeVisible({ timeout: 30_000 });
    const button = page.getByRole("button", { name: "Show TourneyHQ's code" });
    await expect(button, "a society club's board has no TourneyHQ code button").toBeVisible();
    await button.click();
    const dialog = page.getByRole("dialog", { name: /powered by tourneyhq/i });
    await expect(dialog).toBeVisible();
    const code = dialog.locator("svg[data-tourneyhq-code]");
    await expect(code, "the encoder did not draw the code").toBeVisible({ timeout: 15_000 });
    const box = await code.boundingBox();
    expect(Math.round(box!.width), "the code is not drawn at 240 px").toBeGreaterThanOrEqual(200);
    expect(Math.round(box!.width)).toBeLessThanOrEqual(240);
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();

    // CONTROL: a club whose own logo leads. The board is drawn (its title is there) before the button is asked to be absent.
    await page.goto(`/live/${b.event.shareToken}`);
    await expect(page.getByRole("heading", { name: "Own Mark Cup" }).first(), "the white-label board did not draw").toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Show TourneyHQ's code" }), "a club whose own logo leads shows TourneyHQ's code").toHaveCount(0);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await visitor.close().catch(() => {});
    await dropClub(`zz-hq-code-a-${project}`);
    await dropClub(`zz-hq-code-b-${project}`);
  }
});

/**
 * THE ORGANIZER'S CONSOLE HAS NO CODE BUTTON, ON ANY PLAN (Ajay, 2026-12-06: "Yes, go ahead"): the code is for people who do not
 * use TourneyHQ yet. Its foot says "Powered by TourneyHQ" in quiet words instead, and pressing them opens the same sheet.
 *
 * The CONTROL is the same club's public board in the first test above (the glyph is there for the same club); take the
 * organizer switch off `Sidebar` and `MobileTabBar` and this test goes red on the console.
 */
test("the organizer's console shows no code button, and its foot's quiet words open the code", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const project = testInfo.project.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const mark = `zz-hq-code-c-${project}`;
  const club = await makeClub(mark, { plan: "society" });
  const staff = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const e = await makeEvent(club, "Console Cup", { status: "live", stages: [{}], event: { leaderboardVisibility: "public" } });
    await signInWith(staff, baseURL!, club.session, e.event.id);
    const page = await staff.newPage();
    watchPageErrors(page, errors);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.getByRole("main").getByRole("heading", { level: 1, name: "Tournament dashboard" }), "the console did not draw").toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Show TourneyHQ's code" }), "the organizer's console shows the code button").toHaveCount(0);

    // The sidebar, and so its foot, is drawn above 820 px; below it the tab bar has no foot.
    if ((page.viewportSize()?.width ?? 0) > 820) {
      const words = page.getByRole("button", { name: "Powered by TourneyHQ" });
      await expect(words, "the console's foot has no Powered by TourneyHQ").toBeVisible();
      await words.click();
      const dialog = page.getByRole("dialog", { name: /powered by tourneyhq/i });
      await expect(dialog.locator("svg[data-tourneyhq-code]")).toBeVisible({ timeout: 15_000 });
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(dialog).toBeHidden();
    }
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await staff.close().catch(() => {});
    await dropClub(mark);
  }
});
