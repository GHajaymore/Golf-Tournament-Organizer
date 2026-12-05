import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre, dayIn } from "./rounds-fixture";

/**
 * H43: the panel's half of "a dialog over me takes Escape first", against a REAL dialog: the console
 * shell's "Suspend play for the whole field?" confirm (an alertdialog) with the docked Rounds panel open
 * beside it. Escape must close the dialog and leave the panel. (Its own file, not rounds-panel.spec.ts,
 * so it cannot collide with the edits to that spec.)
 */

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-rpdesc-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const head = (page: Page, stageId: string) => page.locator(`[id="round-${stageId}"] button[aria-expanded]`).first();
const visibleDialogs = (page: Page) => page.locator(".side-panel:visible");
const isDocked = (page: Page) => page.viewportSize()!.width >= 1280;

test("a real dialog's Escape closes the dialog and leaves the docked panel open", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!isDocked(page), "walked docked (1280): below that the modal panel's backdrop covers the shell's Suspend play");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-rpdesc-${testInfo.project.name}`;
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const { event, stages } = await makeEvent(club, "Summer Open", { status: "live", stages: [{ playedOn: dayIn("UTC") }, {}, {}], players: 4 });
    const [r1] = stages;
    await signIn(context, baseURL!, club, event.id);

    await page.goto(`/stages?view=timeline&bust=${Date.now()}`);
    await expect(head(page, r1.id), "Rounds has not drawn the round the next step presses").toBeEnabled({ timeout: 20_000 });
    const suspend = page.getByRole("button", { name: "Suspend play", exact: true });
    await expect(suspend, "the console shell has not drawn Suspend play").toBeEnabled({ timeout: 20_000 });
    await suspend.click();
    const confirm = page.getByRole("alertdialog", { name: "Suspend play for the whole field?" });
    await expect(confirm).toBeVisible();

    // The panel opens beside it (docked, the list takes the press), then the dialog has the keyboard again.
    await centre(head(page, r1.id));
    await head(page, r1.id).click();
    const panel = page.getByRole("region", { name: "Round 1" });
    await expect(panel).toBeVisible();
    await confirm.focus();
    await page.keyboard.press("Escape");
    await expect(confirm, "Escape did not close the dialog it was pressed in").toHaveCount(0);
    await expect(panel, "Escape on a real dialog closed the panel as well").toBeVisible();
    expect(await prisma.event.count({ where: { id: event.id, playSuspendedAt: { not: null } } }), "play was suspended by an Escape").toBe(0);

    // And with no dialog open, the same key closes the panel: the control for the line above.
    await panel.focus();
    await page.keyboard.press("Escape");
    await expect(visibleDialogs(page)).toHaveCount(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
