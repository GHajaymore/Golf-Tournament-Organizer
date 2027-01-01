import { test, expect } from "./coverage";
import { ScoreEntryPage } from "./console/scoreEntry";
import { consoleUrl } from "../src/lib/console-url";
import { homeDock, homeJobSays, otherEvents } from "./console/home";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, dayIn } from "./rounds-fixture";

/**
 * @redesign: "CLOSE ROUND 1", IN THE TWO PLACES THE SAME JOB IS OFFERED (the moved door `/stages@close`; gate 1 of R12, F5; S3 of
 * the navigation build). Since S3 What's next lists the club's OTHER events and the open event's own job is its status card's press, so:
 *
 *   the OPEN event ("Monthly Medal")   its card says "Close Round 1" as a link into Score entry at that round, inside the preview;
 *                                      What's next has NO line for it (no line links to the page it is drawn on); the tick there
 *                                      closes the round and the card stops offering it on a fresh load
 *   ANOTHER event ("Twilight Medal")    What's next has one line for it, with a "Close Round 1" press that ENTERS that event on its
 *                                      round (Rounds & formats, `/stages?round=`), and the open event's own tournament is untouched
 *
 * Both events have every card in and approved. One club, `zz-rd-next-close`, invented names, `@example.invalid` addresses, dropped
 * afterwards. The club's own zone is UTC and its day is asked of it (`dayIn`). Service workers blocked. Memory: one context, one
 * page, about 150 MB.
 */

const MARK = "zz-rd-next-close";
const ZONE = "UTC";

const closedAt = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id }, select: { closedAt: true } })).closedAt;

test.describe("@redesign Close Round 1 on the card and on What's next", () => {
  let eventId: string;
  let stageId: string;
  let otherEventId: string;
  let otherStageId: string;
  let club: Awaited<ReturnType<typeof makeClub>>;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    for (const [name, keep] of [["Monthly Medal", "open"], ["Twilight Medal", "other"]] as const) {
      const made = await makeEvent(club, name, { status: "live", stages: [{ playedOn: dayIn(ZONE) }], players: 4 });
      for (const p of made.players) await returnCard(made.event.id, made.stages[0].id, p.id);
      await prisma.scorecard.updateMany({ where: { stageId: made.stages[0].id }, data: { status: "approved", approvedBy: "zz", approvedAt: new Date() } });
      if (keep === "open") {
        eventId = made.event.id;
        stageId = made.stages[0].id;
      } else {
        otherEventId = made.event.id;
        otherStageId = made.stages[0].id;
      }
    }
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("the card's Close Round 1 opens Score entry at that round and the tick closes it; the other event's line enters that event on its round", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, eventId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      // Where the new Home is shown (K7, H2) the club's other events are the aside's "Your other events" (it was the card named
      // "What's next") and the open event's own press is the Dock's filled link in Home's card (it was the status card's).
      await expect(homeJobSays(page)).toBeVisible({ timeout: 30_000 });
      const next = await otherEvents(page);

      // Your other events: ONE close line, for the OTHER event; none for the open one.
      const line = next.locator('[data-job="close"]');
      await expect(line, "exactly one close line: the other event's").toHaveCount(1);
      await expect(line).toContainText("Twilight Medal");
      await expect(line).toContainText("all 4 cards in");
      await expect(next.getByText("Monthly Medal"), "What's next listed the event that is open").toHaveCount(0);
      await expect(next.getByRole("link"), "a line on What's next links to a page").toHaveCount(0);

      // The open event's own job: the card's press, a link into Score entry at this round, inside the preview.
      const press = homeDock(page).getByRole("link", { name: /Close Round 1/ });
      await expect(press).toBeVisible();
      await expect(press, "Close Round 1 is not Home's one filled press").toHaveClass(/c-primary/);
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

      // Seen again on a fresh load of the home: the round is closed and the card no longer offers to close it.
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(homeJobSays(page)).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("main").getByRole("link", { name: /Close Round 1/ })).toHaveCount(0);
      expect(await closedAt(otherStageId), "the other event's round was closed by the open event's tick").toBeNull();

      // The other event's line: its press ENTERS that event, on the round it is about.
      await (await otherEvents(page)).locator('[data-job="close"]').getByRole("button", { name: /Close Round 1/ }).click();
      await page.waitForURL(/\/stages/, { timeout: 30_000 });
      expect(new URL(page.url()).searchParams.get("round"), "the press opened another round").toBe(otherStageId);
      await expect(page.locator(".event-context-bar"), "the press did not open the other event").toContainText("Twilight Medal");
      expect(otherEventId).toBeTruthy();
    } finally {
      await context.close();
    }
  });
});
