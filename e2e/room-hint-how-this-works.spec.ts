import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, addDays, dayIn } from "./rounds-fixture";
import { withTeeTimesAs } from "./console/teeTimes";
import { savedBeforeReload } from "./save-settled";
import { TEE_TIMES_GUIDE } from "../src/lib/guide/redesign/tee-times";

/**
 * THE ROOM'S HINT AND "HOW THIS WORKS", AS THE SECRETARY MEETS THEM (UX-2, H1).
 *
 * Journey: set up an event, then make the draw / tee sheet. Who walks it: the secretary. Just before: the
 * round is made and its field is in. Just after: the sheet is saved, and the room stops explaining itself.
 *
 * She opens Tee times & draw on a round with no sheet, and:
 *   1. the room's hint line is directly under the title, in the words the guide's variant gives it;
 *   2. she presses "How this works": the panel opens with the room's guide section;
 *   3. she closes it: the panel is gone and focus is back on the link she pressed;
 *   4. she saves the draw ("Save sheet"), and on looking again the hint and its link are gone (the stop is Done).
 *
 * It SAVES the pictures for the UI/UX Lead to sign from: `test-results/standard-setup-under-ten-train40-*` is the folder CI keeps green or red, as
 * the shard's `e2e-tests-*` artifact. Each project runs it at its own width (phone 393, small-phone 320, desktop
 * 1280) and each state is taken on both grounds: `hint-<project>-<ground>.png` (a: the hint showing),
 * `panel-<project>-<ground>.png` (b: the panel open) and `done-<project>-<ground>.png` (c: the draw saved, no hint).
 * What is ASSERTED is read off the page; the pictures are for an eye.
 *
 * The fixture is read, never assumed: one live stroke round three days on at a zz- club on UTC, six entries, no
 * sheet. Service workers blocked (a save spec's rule on WebKit). Memory: one browser context and one page, about
 * 150 MB.
 */

// CI keeps `test-results/standard-setup-under-ten-*` on a green run too (ci.yml, round.yml); `shard-proof/` was lost green.
const CAPTURES = join("test-results", "standard-setup-under-ten-train40-room-hint");
const GROUNDS = ["light", "dark"] as const;

/** One picture per ground of the state the page is in now; the page goes back to light after. */
async function capture(page: Page, testInfo: TestInfo, state: "hint" | "panel" | "done", fullPage: boolean) {
  mkdirSync(CAPTURES, { recursive: true });
  try {
    for (const ground of GROUNDS) {
      await page.emulateMedia({ colorScheme: ground });
      const name = `${state}-${testInfo.project.name}-${ground}`;
      const file = join(CAPTURES, `${name}.png`);
      await page.screenshot({ path: file, fullPage });
      await testInfo.attach(name, { path: file, contentType: "image/png" });
    }
  } finally {
    await page.emulateMedia({ colorScheme: "light" });
  }
}

test.describe("the room's hint and How this works", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("an event still being set up shows the hint on round 2 with no sheet (the hint follows this round's sheet, not the track)", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-roomhint-setup-${testInfo.project.name}`;
    await dropClub(mark);
    const club = await makeClub(mark, { timeZone: "UTC" });
    try {
      const made = await makeEvent(club, "Spring Medal", {
        status: "draft",
        stages: [{ playedOn: addDays(dayIn("UTC"), 3) }, { playedOn: addDays(dayIn("UTC"), 4) }],
        players: 6,
      });
      const round2 = made.stages[1].id;
      for (const s of made.stages) {
        const row = await prisma.stage.findUnique({ where: { id: s.id }, select: { teeSheet: true } });
        expect(JSON.parse(row?.teeSheet || "{}").groups ?? [], "the fixture's rounds have no sheet").toEqual([]);
      }
      await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId: made.event.id }, async (screen, page) => {
        await screen.open(round2);
        // Wait for what the loaded page draws before anything else.
        await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
        await expect(page.locator("[data-room-hint]")).toBeVisible();
        await expect(page.getByRole("button", { name: "How this works", exact: true })).toBeVisible();
      });
    } finally {
      await dropClub(mark);
    }
  });

  test("the hint shows, the panel opens and closes onto its link, and a saved draw takes the hint away", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const mark = `zz-roomhint-${testInfo.project.name}`;
    await dropClub(mark);
    const club = await makeClub(mark, { timeZone: "UTC" });
    try {
      const made = await makeEvent(club, "Monthly Medal", {
        status: "live",
        stages: [{ playedOn: addDays(dayIn("UTC"), 3) }],
        players: 6,
      });
      const round = made.stages[0].id;
      const noSheet = await prisma.stage.findUnique({ where: { id: round }, select: { teeSheet: true } });
      expect(JSON.parse(noSheet?.teeSheet || "{}").groups ?? [], "the fixture's round has no sheet yet").toEqual([]);

      await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId: made.event.id }, async (screen, page) => {
        await screen.open(round);
        const title = page.getByRole("heading", { level: 1, name: "Tee times & draw" });
        const hint = page.locator("[data-room-hint]");
        const link = page.getByRole("button", { name: "How this works", exact: true });
        const panel = page.getByRole("dialog", { name: TEE_TIMES_GUIDE.sections[0].title });

        await test.step("the hint line is under the title, in the guide's words, with its link", async () => {
          await expect(hint).toBeVisible();
          await expect(hint).toContainText(TEE_TIMES_GUIDE.hint!);
          await expect(link).toBeVisible();
          const t = await title.boundingBox();
          const h = await hint.boundingBox();
          const firstSection = await page.locator("[data-section]").first().boundingBox();
          expect(t && h && firstSection, "the title, hint and first section were all measured").toBeTruthy();
          expect(h!.y, "the hint is below the title").toBeGreaterThanOrEqual(t!.y + t!.height - 1);
          expect(h!.y, "the hint is above the sections").toBeLessThan(firstSection!.y);
          await capture(page, testInfo, "hint", true);
        });

        await test.step("pressing How this works opens the panel with the room's guide section", async () => {
          // A press before the page's script is live is lost (e2e-traps: typing into a page that loaded long ago).
          await expect(async () => {
            await link.click({ timeout: 3_000 });
            await expect(panel).toBeVisible({ timeout: 2_000 });
          }).toPass({ timeout: 30_000 });
          await expect(panel).toContainText("This round needs");
          await expect(panel.getByRole("button", { name: `Close ${TEE_TIMES_GUIDE.sections[0].title}` })).toBeVisible();
          await capture(page, testInfo, "panel", false);
        });

        await test.step("Escape closes it and puts focus back on the link; its Close button does the same", async () => {
          await page.keyboard.press("Escape");
          await expect(panel).toHaveCount(0);
          await expect(link).toBeFocused();
          await link.click();
          await expect(panel).toBeVisible();
          await panel.getByRole("button", { name: `Close ${TEE_TIMES_GUIDE.sections[0].title}` }).click();
          await expect(panel).toHaveCount(0);
          await expect(link).toBeFocused();
        });

        await test.step("saving the draw takes the hint away", async () => {
          const draw = await screen.openSection("draw");
          const save = draw.getByRole("button", { name: "Save sheet" });
          await expect(save).toBeEnabled();
          await save.click();
          await expect
            .poll(
              async () => {
                const row = await prisma.stage.findUnique({ where: { id: round }, select: { teeSheet: true } });
                return (JSON.parse(row?.teeSheet || "{}").groups ?? []).length;
              },
              { timeout: 30_000, message: "the sheet was not saved" },
            )
            .toBeGreaterThan(0);
          await savedBeforeReload(draw);
          await page.reload();
          // Wait for what the loaded page draws before asking for an absence, so a blank page cannot pass.
          await expect(title).toBeVisible();
          await expect(screen.section("draw")).toBeVisible();
          await expect(hint).toHaveCount(0);
          await expect(link).toHaveCount(0);
          await capture(page, testInfo, "done", true);
        });
      });
    } finally {
      await dropClub(mark);
    }
  });
});
