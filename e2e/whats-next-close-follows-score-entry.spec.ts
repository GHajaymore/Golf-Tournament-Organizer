import { test, expect } from "./coverage";
import { ScoreEntryPage } from "./console/scoreEntry";
import { consoleUrl } from "../src/lib/console-url";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, dayIn } from "./rounds-fixture";

/**
 * @redesign: WHAT'S NEXT'S "CLOSE ROUND 1" FOLLOWS ITS ROOM TO SCORE ENTRY (the moved door `/stages@close`; gate 1 of R12, F5, and the
 * plan's batch-1 condition). `closing-from-the-status-card.spec.ts` walks the dashboard's status card and its "every card is in"
 * card; this walks the third place the same job is offered, the secretary's home list "What's next". Walked as the secretary does:
 * every card is in and approved, so the list holds one line for the round with a "Close Round 1" press; the press is a link into
 * Score entry at that round, inside the preview; the tick there closes the round; and on a fresh load of the home the line is gone.
 *
 * One club, `zz-rd-next-close`, invented names, `@example.invalid` addresses, dropped afterwards. The club's own zone is UTC and
 * its day is asked of it (`dayIn`). Service workers blocked. Memory: one context, one page, about 150 MB.
 */

const MARK = "zz-rd-next-close";
const ZONE = "UTC";

const closedAt = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id }, select: { closedAt: true } })).closedAt;

test.describe("@redesign What's next closes a round on Score entry", () => {
  let eventId: string;
  let stageId: string;
  let club: Awaited<ReturnType<typeof makeClub>>;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Monthly Medal", { status: "live", stages: [{ playedOn: dayIn(ZONE) }], players: 4 });
    eventId = made.event.id;
    stageId = made.stages[0].id;
    for (const p of made.players) await returnCard(eventId, stageId, p.id);
    await prisma.scorecard.updateMany({ where: { stageId }, data: { status: "approved", approvedBy: "zz", approvedAt: new Date() } });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("the list's Close Round 1 opens Score entry at that round, the tick closes it, and the line is gone after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, eventId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      const next = page.getByRole("region", { name: "What's next" });
      // CONTROL: the list drew this round's close line, with its press, before anything is pressed; the round is open.
      const line = next.locator('[data-job="close"]');
      await expect(line).toHaveCount(1);
      await expect(line).toContainText("all 4 cards in");
      const press = line.getByRole("link", { name: /Close Round 1/ });
      await expect(press).toBeVisible();
      // Where the press leads is read from the page: Score entry at this round, inside the preview.
      await expect(press).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${stageId}`));
      await expect(press).toHaveAttribute("href", /build=1/);
      expect(await closedAt(stageId)).toBeNull();

      await press.click();
      const screen = new ScoreEntryPage(page);
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      expect(new URL(page.url()).searchParams.get("round"), "the press opened another round").toBe(stageId);
      const section = await screen.openClose();
      await expect(screen.finishedTick(section)).not.toBeChecked();
      await screen.finishedTick(section).click();
      await expect(screen.finishedTick(section)).toBeChecked();
      await expect.poll(() => closedAt(stageId), { message: "the tick did not close the round" }).not.toBeNull();

      // Seen again on a fresh load of the home: the round is closed and the list no longer offers to close it.
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(page.getByRole("region", { name: "What's next" })).toBeVisible();
      await expect(page.getByRole("region", { name: "What's next" }).locator('[data-job="close"]')).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("region", { name: "What's next" })).toBeVisible();
      await expect(page.getByRole("region", { name: "What's next" }).locator('[data-job="close"]')).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
