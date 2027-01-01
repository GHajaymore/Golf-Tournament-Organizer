import { test, expect } from "./coverage";
import { seedTeeTimesDay, dropTeeTimesDay, withTeeTimes, type TeeTimesDay } from "./console/teeTimes";
import { prisma } from "./rounds-fixture";
import { live } from "./live";

/**
 * @redesign: THE NEW TEE TIMES & DRAW SCREEN ON A COMPLETED TOURNAMENT (R9a gate 1, F1). Completed is the one state where the
 * tee-sheet scope locks (`teeSheetChangeAllowed`), and no browser test had walked the new screen there: the live fixtures assert
 * `data-locked-once="open"`, and the locked banner and its single "Locked" were pinned only by a render test.
 *
 * Walked as the secretary does. A live, published sheet: the screen offers Move and says nothing is locked (the CONTROL). She
 * drafts a move; the tournament is made final in another tab; she presses Save changes on the screen she still has open. The
 * press is refused in the app's own sentence, said inside the draw section where she pressed and in view, and the saved sheet
 * is unchanged. On a fresh load the screen draws EXACTLY ONE banner, and it says Locked because the tournament is completed;
 * the Move lists and Save changes are gone; the sheet in the database is still what it was.
 *
 * Fixture facts (who is in which group) are read from the fixture. Service workers blocked. Memory: one browser context and one
 * page, about 150 MB.
 */
const COMPLETED_SAYS = /The tournament is completed, so its tee sheets are final\./;

type Sheet = { groups: { playerIds: string[] }[] };
const rawSheet = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true } })).teeSheet;

test.describe("@redesign tee times on a completed tournament", () => {
  const MARK = "zz-rd-teetimes-done";
  let day: TeeTimesDay;
  test.beforeAll(async () => {
    day = await seedTeeTimesDay(MARK);
  });
  test.afterAll(async () => {
    await dropTeeTimesDay(MARK);
    await prisma.$disconnect();
  });

  test("a stale Save is refused where it was pressed, and the reloaded screen holds one Locked banner and no way to move", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen, page) => {
      await screen.open(day.round1);
      const draw = await screen.openSection("draw");
      const before = await rawSheet(day.round1);
      const mover = day.placed[3];

      // CONTROL: live, nothing is locked. The section is open, the move list is drawn, no banner says Locked, nothing is refused.
      await expect(draw.locator("[data-locked-once]")).toHaveAttribute("data-locked-once", "open");
      await expect(page.locator("#scope-lock-banner"), "a live tournament drew a lock banner").toHaveCount(0);
      await screen.openGroup("Group 1");
      const moveList = draw.getByLabel(`Move ${mover.name} to`, { exact: true });
      await expect(moveList).toBeVisible();

      // A move is drafted on the screen that stays open.
      await live(moveList);
      await moveList.selectOption({ label: "Group 2 · 8:10 AM · 2 players" });
      await expect(page.getByText("1 change not saved yet.")).toBeVisible();

      // Made final in another tab.
      await prisma.event.update({ where: { id: day.eventId }, data: { status: "completed" } });

      // PRESSED as the secretary would: Save changes, on the stale screen.
      await page.getByRole("button", { name: "Save changes" }).click();
      const refusal = screen.foot().getByText(COMPLETED_SAYS).first();
      await expect(refusal, "the refusal was not said in the card's foot").toBeVisible({ timeout: 20_000 });
      await expect(refusal, "the refusal is printed where the person who pressed cannot see it").toBeInViewport();
      expect(await rawSheet(day.round1), "a refused Save wrote the sheet").toBe(before);

      // Seen again on a fresh load: ONE banner, and it says why.
      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Tee times & draw" }).waitFor({ state: "visible" });
      const shut = await screen.openSection("draw");
      await expect(page.locator("#scope-lock-banner"), "the lock is said once, not once a section").toHaveCount(1);
      await expect(page.locator("#scope-lock-banner")).toHaveAttribute("aria-label", "Locked");
      await expect(page.locator("#scope-lock-banner")).toContainText(/Locked because the tournament is completed/);
      await expect(shut.locator("[data-locked-once]")).toHaveAttribute("data-locked-once", "locked");
      await expect(shut.getByLabel(`Move ${mover.name} to`, { exact: true }), "a completed sheet still offers a move").toHaveCount(0);
      await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
      await expect(page.getByText("not saved yet.")).toHaveCount(0);

      const after = await rawSheet(day.round1);
      expect(after, "the sheet changed under the lock").toBe(before);
      const groups = (JSON.parse(after || "{}") as Sheet).groups;
      expect(groups[1].playerIds, "the drafted move was kept").not.toContain(mover.id);
    });
  });
});
