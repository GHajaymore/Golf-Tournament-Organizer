import { test, expect } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import { dockFilled, homeJob, homeJobSays, homeKicker, otherEvents } from "./console/home";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn } from "./rounds-fixture";

/**
 * @redesign: THE HOME'S HEAD AND ITS WAITING LINES (navigation S3; Ajay's one-answer faults, 6 Dec 2026).
 *
 * Two published tournaments whose first round is six club days ahead ("Spring Medal" is open, "Autumn Medal" is the club's other),
 * and a third still being set up ("Winter Medal", no rounds yet):
 *
 *   the head          reads "<event name> · Upcoming", and "Tournament dashboard" is gone
 *   the job card      (Home's card, where the new Home is shown: K7, H2; it was the status card) says "Waiting" and that the
 *                     round tees off on its day, with no filled press anywhere (a wait), and holds no "Setup locked"
 *   What's next       lists ONLY the other event, as a QUIET line (no button) that says the same: tees off, on the same day
 *   the open event    has no line there (no line links to the page it is drawn on)
 *   a job's press     on the set-up event's line ENTERS that event; its home's head then reads "Winter Medal · Setting up"
 *
 * Journey: a season, a member of staff on the day before. Just before: the secretary publishes (the tee sheet is out). Just after:
 * on the day, the same two places say Live and offer the cards. Not walked here: Suspend play, which the layout draws (S2).
 *
 * One club, `zz-rd-home-head`, invented names, dropped afterwards. The club's zone is UTC and its day is asked of it (`dayIn`). The
 * rows are made with the tee sheet already published, so the job is the quiet wait and not the sheet. Service workers blocked.
 * Memory: one context, one page, about 150 MB.
 */

const MARK = "zz-rd-home-head";
const ZONE = "UTC";
const DAY_MS = 86_400_000;

test.describe("@redesign the home's head and its waiting lines", () => {
  let club: Awaited<ReturnType<typeof makeClub>>;
  let openId: string;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const ahead = dayIn(ZONE, new Date(Date.now() + 6 * DAY_MS));
    for (const name of ["Spring Medal", "Autumn Medal"]) {
      const made = await makeEvent(club, name, { status: "live", stages: [{ playedOn: ahead }], players: 4, event: { startOn: ahead, endOn: ahead } });
      await prisma.stage.update({ where: { id: made.stages[0].id }, data: { teeSheetPublished: true } });
      if (name === "Spring Medal") openId = made.event.id;
    }
    await makeEvent(club, "Winter Medal", { stages: [] });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("an upcoming event's head says so, and its card and the other event's line both say when it tees off", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, openId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      const main = page.locator("main");
      const head = main.getByRole("heading", { level: 1 });
      await expect(head).toHaveText(/Spring Medal · Upcoming$/);
      // The card is drawn before anything is said absent from the page.
      const card = homeJob(page);
      await expect(card).toBeVisible();
      await expect(main.getByRole("heading", { level: 1, name: "Tournament dashboard" }), "the old heading is back").toHaveCount(0);
      await expect(page.getByText("Setup locked"), "the old lock words are back").toHaveCount(0);

      // The card's own line: a wait, said as one, with the day it tees off, and no press: nothing filled, and none of the acts by name.
      await expect(homeKicker(page)).toHaveText("Waiting");
      await expect(homeJobSays(page)).toContainText(/tees off/i);
      await expect(dockFilled(page), "an upcoming event has a filled press").toHaveCount(0);
      for (const role of ["button", "link"] as const) {
        await expect(main.getByRole(role, { name: /Close|Open score entry|Launch|Publish to players|Make results final/ }), "an upcoming event offers a press").toHaveCount(0);
      }

      // Your other events (the aside's list; it was "What's next"): the OTHER event, quiet, with the same words; never the open one.
      const next = await otherEvents(page);
      const line = next.locator('[data-job="waiting"]');
      await expect(line, "one waiting line: the Autumn event's").toHaveCount(1);
      await expect(line).toContainText("Autumn Medal");
      await expect(line).toContainText("Upcoming");
      await expect(line).toContainText(/tees off .* · nothing to do until then/);
      await expect(line.getByRole("button"), "a waiting line has a button").toHaveCount(0);
      await expect(line).toHaveAttribute("data-quiet", "true");
      await expect(next.getByText("Spring Medal"), "What's next listed the event that is open").toHaveCount(0);

      // The two say the SAME day.
      const dayOf = (text: string | null) => /tees off (.+?) ·/.exec(text ?? "")?.[1] ?? "";
      const onCard = dayOf(await homeJobSays(page).textContent());
      const onLine = dayOf(await line.textContent());
      expect(onCard, "the card did not name a day").not.toBe("");
      expect(onLine, "the card and What's next name different days").toBe(onCard);

      // The set-up event's line has a job and one button; the press ENTERS that event, and its head says where it is.
      const setup = next.locator('[data-job="setup"]').filter({ hasText: "Winter Medal" });
      await expect(setup).toContainText("Setting up");
      await setup.getByRole("button", { name: /^Open / }).click();
      await expect(page.locator(".event-context-bar"), "the press did not open the Winter Medal").toContainText("Winter Medal", { timeout: 30_000 });
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(page.locator("main").getByRole("heading", { level: 1 })).toHaveText(/Winter Medal · Setting up$/);
    } finally {
      await context.close();
    }
  });
});
