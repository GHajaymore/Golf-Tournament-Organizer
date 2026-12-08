import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { test, expect } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import {
  BAR_SCREENS,
  GROUNDS,
  animationsUnderReducedMotion,
  axeSeriousFaults,
  axeVerdict,
  firstScreenLimit,
  firstScreenVerdict,
  knownAxeRules,
  layoutShift,
  noPageScrollX,
  noPrimaryAllowance,
  notYet,
  offlineStatusVerdict,
  primariesInFirstScreen,
  primariesVerdict,
  scrollXVerdict,
  shiftVerdict,
  stillMovingVerdict,
  watchLayoutShift,
  whileOffline,
} from "./the-bar";

/**
 * THE DELIGHT BAR ON THE SCREENS MAIN ALREADY HAS (UX-1, 8 Dec 2026).
 *
 * Home, score entry, the board and Winners & money, opened on the redesign shell (`?stepper=1&build=1`) as the
 * e2e organizer, at the project's own width (320, 393, 1280). Each is held to the checks main already meets:
 *
 *   O6  the page never scrolls sideways
 *   D2  nothing is still moving under reduced motion
 *   A5  no serious or critical axe fault beyond the ones the console sweep already lists, on BOTH grounds
 *
 * and MEASURED, with the figure printed as `[bar] ...`, where main has not been held to the bar yet: the number
 * of filled primaries (E3), where the first one ends (E4) and the layout shift (F7). Those are the lines of
 * `NOT_YET` in `the-bar.ts`; the slice that owns one deletes it, and from then on this spec ASSERTS it.
 *
 * Then F3 on the player's own card: a hole entered with no signal never reads Saved or Sent.
 *
 * WHAT IT CANNOT SEE: the card look and pad of C2 and the track of C1, which do not exist; their slices call the
 * same helpers. `the-bar-controls.spec.ts` proves each helper fails on a planted fault.
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8"));
const axeSource = readFileSync(join(process.cwd(), "node_modules", "axe-core", "axe.min.js"), "utf8");
const knownLines = JSON.parse(readFileSync(join(process.cwd(), "e2e", "built-screen-checks-known.json"), "utf8")) as string[];

test.describe("the redesign's first screens", () => {
  test("keep the bar's checks, on both grounds", async ({ page, browserName }, testInfo) => {
    test.setTimeout(300_000);
    expect(BAR_SCREENS.length, "the bar names no screen").toBeGreaterThanOrEqual(4);
    const project = testInfo.project.name;
    await watchLayoutShift(page);
    const faults: string[] = [];
    let opened = 0;

    for (const ground of GROUNDS) {
      await page.emulateMedia({ colorScheme: ground });
      for (const path of BAR_SCREENS) {
        const where = `${path} (${project}, ${ground})`;
        await page.goto(`${consoleUrl(path, "build")}&bust=${Date.now()}`);
        await page.locator("h1").first().waitFor({ timeout: 20_000 });
        expect(new URL(page.url()).pathname, `${where}: sent somewhere else`).toBe(path);
        opened += 1;

        const sideways = scrollXVerdict(await noPageScrollX(page), where);
        if (sideways) faults.push(sideways);

        const moving = stillMovingVerdict(await animationsUnderReducedMotion(page), where);
        if (moving) faults.push(moving);

        const axe = axeVerdict(await axeSeriousFaults(page, axeSource), knownAxeRules(knownLines, path), where);
        if (axe) faults.push(axe);

        // Measured everywhere; asserted where the owning slice has emptied its line.
        const primaries = await primariesInFirstScreen(page);
        console.log(`[bar] primaries ${where}: ${primaries.count} in the first screen, ends at ${primaries.bottoms.map(Math.round).join(", ") || "-"}`);
        const primaryFault = primariesVerdict(primaries, where, noPrimaryAllowance(path));
        if (primaryFault && !notYet("primaries", path)) faults.push(primaryFault);

        // E4 is the bar's figure for 393x851 only, and only where the bar names a limit for the screen.
        const limit = firstScreenLimit(path);
        const size = page.viewportSize();
        if (limit !== null && size?.width === 393 && size.height === 851) {
          const placed = firstScreenVerdict(primaries, limit, where);
          if (placed && !notYet("first-screen", path)) faults.push(placed);
        }

        // The shift is read on the first load only (the page is then at its first paint, not a repeat visit).
        if (ground === GROUNDS[0]) {
          const shift = await layoutShift(page);
          if (shift.supported) {
            console.log(`[bar] layout shift ${where}: ${shift.score.toFixed(3)}`);
            const shiftFault = shiftVerdict(shift.score, where);
            if (shiftFault && !notYet("layout-shift", path)) faults.push(shiftFault);
          } else console.log(`[bar] layout shift ${where}: not recorded by ${browserName}`);
        }
      }
    }
    expect(opened, "CONTROL: no screen was opened").toBe(BAR_SCREENS.length * GROUNDS.length);
    expect(faults, `the bar is not met on a screen main was already meeting it on:\n${faults.join("\n")}`).toEqual([]);
  });
});

test.describe("the player's card, with no signal", () => {
  test.use({ storageState: join(process.cwd(), ".e2e", "player.json") });

  /** Entering a hole writes the shared fixture's card: put it back, as `offline.spec` does. */
  test.afterAll(async () => {
    const prisma = new PrismaClient();
    try {
      const { stageId, playerId, strokes } = data.partialCard;
      await prisma.scorecard.updateMany({ where: { stageId, playerId }, data: { strokes: JSON.stringify(strokes), status: "entered" } });
    } finally {
      await prisma.$disconnect();
    }
  });

  test("a hole entered offline is never called Saved or Sent (F3)", async ({ page, context }) => {
    await page.goto("/me/card");
    await expect(page.getByText("Hole", { exact: true })).toBeVisible();

    const drained = () =>
      expect
        .poll(() => page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:")).length), { timeout: 20_000 })
        .toBe(0);
    const before = await page.locator('[aria-label*=", complete"]').count();
    const said = await whileOffline(
      page,
      context,
      async () => {
        await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();
        // The typed value stays in its cell: the card counts one more hole than it did.
        await expect(page.locator('[aria-label*=", complete"]')).toHaveCount(before + 1);
      },
      async () => {
        // Back online: provoke the drain deterministically and wait for it before the test ends.
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        await drained();
      },
    );
    expect(offlineStatusVerdict(said, "the player's card"), `status lines read: ${JSON.stringify(said)}`).toBeNull();
  });
});
