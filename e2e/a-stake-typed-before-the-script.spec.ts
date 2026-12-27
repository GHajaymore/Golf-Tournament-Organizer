import { test, expect, closeAll, type BrowserContext, type Page } from "./coverage";
import { prisma, dropClub, makeClub, makeEvent, signIn } from "./rounds-fixture";
import { aDevice } from "./own-card";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";

/**
 * A STAKE TYPED BEFORE THE PAGE'S SCRIPT HAS ARRIVED IS KEPT (27 Dec 2026).
 *
 * Prizes on a phone with a weak signal: the stake boxes are drawn, and the script behind them is still on its way. The secretary taps the
 * Birdie pot's box, types 5, and the page comes to life with the keyboard still there. Then Enter. The figure is stored, in one press, and
 * a game played for a ball until then is played for money after it, with nothing said of another screen: there is none.
 *
 * The other way it can go, the typing itself waking that part of the page, is a matter of a moment and is the unit file's
 * (`a-figure-typed-before-the-page-is-live.test.tsx`). Its own club, dropped in a `finally`; invented names, `@example.invalid`.
 */

// The scripts are held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });

const isLive = (page: Page, box: string) =>
  page.evaluate((named) => Object.keys(document.querySelector(named)!).some((k) => k.startsWith("__reactFiber$")), box);

for (const row of [
  { name: "nogame", had: "there is no such game yet", note: null },
  { name: "aball", had: "the game is played for a ball", note: "a ball" },
]) {
  test(`a stake typed before the page's script is there is stored with one Enter: ${row.had}`, async ({ browser, baseURL }, info) => {
    test.skip(info.project.name !== "phone", "one phone is enough: this is about the script, not the width");
    test.setTimeout(120_000);
    const mark = `zz-earlystake-${row.name}`;
    const errors: string[] = [];
    const open: BrowserContext[] = [];
    try {
      const club = await makeClub(mark);
      const { event, stages } = await makeEvent(club, "Autumn Medal", { status: "live", stages: [{}] });
      const stageId = stages[0].id;
      if (row.note) await prisma.sideGame.create({ data: { eventId: event.id, stageId, kind: "birdies", buyInCents: 0, stakeNote: row.note } });
      const games = () => prisma.sideGame.findMany({ where: { eventId: event.id }, select: { kind: true, buyInCents: true, stakeNote: true } });

      const ctx = await aDevice(browser, baseURL!, info.project.use, open);
      await signIn(ctx, baseURL!, club, event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "the secretary's phone");
      let comes!: () => void;
      const script = new Promise<void>((r) => (comes = r));
      await page.route("**/_next/static/**/*.js", async (route) => {
        await script;
        await route.continue().catch(() => undefined);
      });
      await page.goto(`/prizes?round=${stageId}`, { waitUntil: "commit" });
      const named = 'input[aria-label="Stake for Birdie pot"]';
      const box = page.locator(named);
      await expect(box, "Prizes does not draw the Birdie pot's stake before its script is there").toBeVisible({ timeout: 30_000 });
      await box.click();
      await page.keyboard.type("5");
      await expect(box, "CONTROL: the 5 is not in the box").toHaveValue("5");
      expect(await isLive(page, named), "CONTROL: the page was live already when the 5 was typed").toBe(false);

      comes();
      await live(box, "the Birdie pot's stake");
      await expect(box, "the 5 went as the page came to life").toHaveValue("5");
      await box.press("Enter");
      await expect.poll(games, { timeout: 20_000, message: "the stake typed before the script was not stored" }).toEqual([{ kind: "birdies", buyInCents: 500, stakeNote: "" }]);
      await expect(page.getByText(/another screen/), "the page speaks of another screen, and there is none").toHaveCount(0);

      await page.reload();
      await expect(box, "after a reload the box does not show the stake").toHaveValue("5.00", { timeout: 30_000 });
      expect(errors).toEqual([]);
    } finally {
      await closeAll(...open);
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}
