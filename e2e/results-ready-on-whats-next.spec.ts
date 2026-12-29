import { test, expect } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn } from "./rounds-fixture";
import { pressReopen } from "./end-early";
import { otherEvents } from "./console/home";

/**
 * "RESULTS ARE READY" ON WHAT'S NEXT (B32, absorbed into the navigation build's S3): the secretary's home offers ANOTHER of the
 * club's tournaments completed within the last 7 club days, once, as the complete phase's one quiet job (`eventNext`'s `share`),
 * with a press that ENTERS that event at its Share card (`/dashboard#home-share`); a Reopen clears `completedAt` and the line
 * goes at once. The open event is "Winter Medal" (completed ten days ago, so outside the window); What's next never lists the open
 * event, so the line is read from there. The rule is unit-tested (`whats-next.test.ts`); this walks the SERVICE path
 * (`secretaryHomeFor`: the club's zone, `completedAt` read for every finished event) as the secretary does.
 *
 * Journey: results and money. Just before: the secretary presses "Make results final". Just after: she shares
 * the board from the Share card the press lands on, and Reopen (still offered on the status card) takes it back.
 *
 * One club, `zz-rd-results-ready`, invented names, `@example.invalid`, dropped in the finally. The club's zone
 * is UTC and its day is asked of it (`dayIn`). CONTROLS: a tournament completed 10 days ago sits in the same club
 * and gets no line (so the window is real), and the line is read as present BEFORE the Reopen (so its absence
 * afterwards is not the page failing to draw). Service workers blocked. Memory: one context, one page, ~150 MB.
 */

const MARK = "zz-rd-results-ready";
const ZONE = "UTC";
const DAY_MS = 86_400_000;

test.describe("@redesign What's next says results are ready", () => {
  let club: Awaited<ReturnType<typeof makeClub>>;
  let recentId: string;
  let oldId: string;
  const dashboard = () => consoleUrl("/dashboard", "build");

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const day = dayIn(ZONE);
    // Completed two club days ago, inside the window; and ten days ago, outside it.
    const recent = await makeEvent(club, "Spring Medal", { status: "completed", stages: [{ playedOn: day }], players: 4, event: { completedAt: new Date(Date.now() - 2 * DAY_MS) } });
    const old = await makeEvent(club, "Winter Medal", { status: "completed", stages: [{ playedOn: day }], players: 4, event: { completedAt: new Date(Date.now() - 10 * DAY_MS) } });
    recentId = recent.event.id;
    oldId = old.event.id;
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("a tournament completed lately is offered for sharing, the press lands on the Share card, and Reopen takes the line away", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      // The OPEN event is the old one: What's next lists the club's other events, and the recent one's line is read from it.
      await signIn(context, baseURL!, club, oldId);
      const page = await context.newPage();
      // Where the new Home is shown (K7) the list is the aside's "Your other events"; it was the card named "What's next".
      await page.goto(dashboard());
      const next = await otherEvents(page);

      // CONTROL: both tournaments really are completed, so the one line below is the window's doing, not a missing state.
      expect((await prisma.event.findUniqueOrThrow({ where: { id: recentId } })).status).toBe("completed");
      expect((await prisma.event.findUniqueOrThrow({ where: { id: oldId } })).status).toBe("completed");

      const line = next.locator('[data-job="share"]');
      await expect(line, "exactly one results-ready line: the lately completed tournament's").toHaveCount(1);
      await expect(line).toContainText("Spring Medal");
      await expect(line).toContainText("Results are ready");
      await expect(next.getByText("Winter Medal"), "a tournament completed ten days ago was offered").toHaveCount(0);

      // The press ENTERS the recent event (a press, not a link: no line links to the page it is drawn on) and lands on its Share card.
      const press = line.getByRole("button", { name: /Share the results/ });
      await expect(press).toBeVisible();
      await press.click();
      await expect(page.locator(".event-context-bar"), "the press did not open the tournament it is about").toContainText("Spring Medal", { timeout: 30_000 });
      // A press enters through a server action, whose redirect carries neither the #place nor the preview words (auth.ts is held: "the Share
      // card of an entered event shows once Home is on, not in ?build=1 previews"). So the press is claimed to land on the event's dashboard,
      // and the Share card the line points at is read on that event's Home, which this run previews with ?build=1.
      await expect(page).toHaveURL(/\/dashboard(\?.*)?(#home-share)?$/);
      await page.goto(dashboard());
      await expect(page.locator(".event-context-bar"), "the entered tournament is not the one the line named").toContainText("Spring Medal");
      await expect(page.locator("#home-share"), "the Share card is not on the entered event's Home").toBeAttached();

      // Reopen, as the organizer presses it, on the recent event now open; it is live again and the line is gone on a fresh load of the other's home.
      await pressReopen(page);
      await expect
        .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: recentId } })).status, { message: "Reopen did not make the tournament live" })
        .toBe("live");
      // The press's own answer keeps the reopened tournament open (`setActiveEvent`), and comes a moment after the row is written: the box
      // shuts when it is back. Only then is the other tournament opened, as she would, or that answer would open this one again.
      await expect(page.getByRole("alertdialog"), "Reopen was never answered on the screen").toHaveCount(0, { timeout: 30_000 });
      await signIn(context, baseURL!, club, oldId);
      await page.goto(dashboard());
      await expect(page.locator(".event-context-bar"), "the older tournament is not the one open").toContainText("Winter Medal", { timeout: 30_000 });
      const others = await otherEvents(page);
      await expect(others.locator('[data-job="share"]'), "the line stayed after Reopen").toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
