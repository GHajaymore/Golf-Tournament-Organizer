import { test, expect } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import { LAUNCH_WORDS } from "../src/lib/domain/launch-words";
import { live } from "./live";
import { textContentsOf } from "./firefox-two-worlds";
import type { Page } from "@playwright/test";
import { homeDock, homeJob, homeJobSays, homeKicker } from "./console/home";
import { makeClub, dropClub, makeEvent, signIn, dayIn, prisma } from "./rounds-fixture";

/**
 * THE NEW HOME HAS ONE FILLED PRESS, AND IT IS THE DOCK'S (K7 piece H2, steps 5 and 7; the design of 28 Dec 2026).
 *
 * As the secretary meets it on a phone, in the engineer's preview (`home` is "building", so nobody else is shown it): a draft
 * with a round six club days ahead and four players entered.
 *
 *   the job           is said once, in the card (`#home-job`); the stepper above the page has no Now box and the status card
 *                     below has no "Tournament status" kicker and no filled button
 *   the Dock          is in the card, and inside `main` there is at most ONE filled press
 *   Publish           is a LIVE press in the Dock, outlined beside the job. Pressed, the Publish box opens in the card's look.
 *                     The machine refuses this draft (it has no dates), so the box says why first, has no Publish button and
 *                     its one way out is a link. "Not yet" shuts it, and Home still has one filled press at most
 *
 * WHICH JOB THE FIXTURE IS IN IS PINNED AS A CONTROL (`data-home-job="setup"`, no `data-home-refused`), so the walk cannot leave
 * early under a title it did not prove (review 3, M2). A box that MAY publish is walked from the Dock by
 * `launch-reads-setup.spec.ts`; publishing refused AS THE JOB is held by `home-dock.test.ts`. Journey: set up an event. Just before, she finishes a room and comes
 * Home; just after, she publishes from the box, which `publish-to-players.spec.ts` walks.
 *
 * FOUR MORE ARRIVALS, on the same phone and in the same preview:
 *
 *   play suspended    on the round's own day: Resume play, above the page, is the one filled press and the Dock's way in to scoring
 *                     is outlined. Resume play asks first (one filled press still, the confirm's), and Cancel puts it back. Just before,
 *                     she stopped play; just after, she resumes it, which `play-suspended.spec.ts` walks
 *   `?job=publish`    she pressed Publish on another event's line: one Publish box is open, the Dock's own, with its lines and its
 *                     Publish button; the word is off the address and stays off it after a save, and neither Back nor a reload opens it again
 *
 *   a finished event  that was suspended when it ended (Golf's ruling 4): no Resume play and no "suspended" in the card, and Reopen is
 *                     under More at the card's foot (piece H4), outlined, never on the status card. Journey: results and money. Just
 *                     before, she made the results final; just after, she reopens to correct a card, which `status-actions-refuse.spec.ts` walks on the status card
 *
 *   a published cup   before its day, with no lineup: the new Home waits for Session 1 and says its day alone, with "no lineup yet" on a
 *                     line under it; today's Home, at the plain address, still says "nothing to do until then". Journey: the teams are
 *                     made just before; the pairs are picked on Team cup just after, which `organizer-cup.spec.ts` walks
 *
 * NOT WALKED HERE (the unit rows hold them: `home-dock.test.ts`, `home-dock.test.tsx`, `the-status-card-on-the-new-home.test.tsx`):
 * "Make results final" from the Dock, a computer's width, 320px, an assistant.
 *
 * One club, `zz-home-one-press`, five events, invented names, dropped afterwards. The club's zone is UTC and its day is asked of it (`dayIn`).
 * Service workers blocked. Memory: one context, one page, about 150 MB.
 */

const MARK = "zz-home-one-press";
const ZONE = "UTC";
const DAY_MS = 86_400_000;
const FILLED = ".c-primary:visible, .btn-primary:visible";

/** Every filled press drawn inside `main`, by its words. Asked once the Share card has folded, as she meets the page (see the first walk). */
const filledIn = async (page: Page) => {
  await expect(page.locator('main [data-section="home-share"] > button'), "the Share card never settled its fold").toHaveAttribute("data-fold-ready", "true", { timeout: 30_000 });
  return (await textContentsOf(page.locator("main").locator(FILLED))).map((said) => said.replace(/\s+/g, " ").trim());
};

test.describe("the new Home has one filled press, in its Dock", () => {
  let club: Awaited<ReturnType<typeof makeClub>>;
  let eventId: string;
  let suspendedId: string;
  let readyId: string;
  let finishedId: string;
  let cupId: string;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const ahead = dayIn(ZONE, new Date(Date.now() + 6 * DAY_MS));
    const made = await makeEvent(club, "Winter Medal", { status: "draft", stages: [{ playedOn: ahead }], players: 4, event: { startOn: ahead, endOn: ahead } });
    eventId = made.event.id;
    // Published, its one round played today, and play suspended: nobody has a card in.
    const today = dayIn(ZONE);
    const stopped = await makeEvent(club, "Stopped Medal", { status: "live", stages: [{ playedOn: today }], players: 4, event: { dates: "Today", startOn: today, endOn: today, moneyMode: "none", playSuspendedAt: new Date() } });
    suspendedId = stopped.event.id;
    // A draft the machine lets her publish: dated, entered, a course of its own, a tee sheet saved (as `launch-reads-setup.spec.ts` makes one).
    const ready = await makeEvent(club, "Ready Medal", { status: "draft", stages: [{ playedOn: ahead }], players: 4, event: { dates: "Soon", startOn: ahead, endOn: ahead, moneyMode: "none" } });
    await prisma.stage.updateMany({ where: { eventId: ready.event.id }, data: { teeSheet: JSON.stringify({ groups: [] }) } });
    readyId = ready.event.id;
    // Completed, with a suspension still stored from the day it ended (as one completed before Golf's ruling 4 of 28 Dec 2026 holds it).
    const finished = await makeEvent(club, "Finished Medal", { status: "completed", stages: [{ playedOn: today }], players: 4, event: { dates: "Today", startOn: today, endOn: today, moneyMode: "none", completedAt: new Date(), playSuspendedAt: new Date() } });
    finishedId = finished.event.id;
    // Published, two teams of two, two singles sessions to come, and no lineup.
    const session = (playedOn: string) => ({ type: "Team Session", format: "Match Play", playedOn });
    const after = dayIn(ZONE, new Date(Date.now() + 7 * DAY_MS));
    const cup = await makeEvent(club, "Autumn Cup", { status: "live", stages: [session(ahead), session(after)], players: 4, flights: 2, event: { format: "match", dates: "Soon", startOn: ahead, endOn: after, moneyMode: "none" } });
    cupId = cup.event.id;
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("a draft that owes its dates: the job once in the card, one filled press, and the Dock's outlined Publish opens a stopped box", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "the Dock above the tabs is a phone's; the other widths are held by unit rows");
    test.setTimeout(120_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, eventId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      const main = page.locator("main");

      // The job, once, in the card. Every "none" below is asked only after it is drawn.
      const job = main.locator("section.h-job");
      await expect(job, "the new Home drew no job card").toBeVisible({ timeout: 30_000 });
      await expect(main.locator("#home-job")).toHaveCount(1);
      await expect(page.locator(".ls-now"), "the stepper still says the Now on the new Home").toHaveCount(0);
      await expect(page.locator(".card-kicker").filter({ hasText: "Tournament status" }), "the status card still says the status").toHaveCount(0);

      // The Dock is in the card, and Home has one filled press at most. Counted on the page as she meets it: the Share card is sent
      // open and folds itself on a phone once the page is live (`SectionFold`), and until then its own Save, a filled button that is
      // off, is on the screen (the first run counted two: this one and the Dock's). So the fold is waited for, and read shut.
      const dock = main.locator("[data-home-dock] .r-dock");
      await expect(dock, "Home has no Dock").toBeVisible();
      const shareFold = main.locator('[data-section="home-share"] > button');
      await expect(shareFold, "the Share card never settled its fold").toHaveAttribute("data-fold-ready", "true", { timeout: 30_000 });
      await expect(shareFold, "the Share card is open on a phone").toHaveAttribute("aria-expanded", "false");
      const filledNow = async () => {
        const all = main.locator(FILLED);
        const names: string[] = [];
        for (let i = 0; i < (await all.count()); i += 1) names.push(((await all.nth(i).textContent()) ?? "").replace(/\s+/g, " ").trim());
        return names;
      };
      expect(await filledNow(), "two filled presses on Home").toHaveLength((await dock.locator(".c-primary").count()) > 0 ? 1 : 0);

      // CONTROL: WHICH JOB THIS FIXTURE IS IN, said and not chosen (review 3, M2). Worked from the machine by hand: the fixture has a
      // round with a day and four confirmed players and its `dates` are empty, so the launch gate refuses "no dates"
      // (`launchRefusal`), the Event details step holds, and the first stop not done is Event details. The job is therefore the ROOM
      // ("setup", "Open Event details", not refused), and Publish is offered beside it, outlined; pressed, its box is stopped.
      await expect(job, "the fixture is not in the state this walk is written for").toHaveAttribute("data-home-job", "setup");
      expect(await job.getAttribute("data-home-refused"), "the fixture's job is refused: this walk is of a job that is not").toBeNull();
      await expect(dock.locator("a.c-primary"), "the job's room is not the Dock's filled press").toHaveText(/Open Event details/);

      // A live press, outlined beside the job, never off.
      const publish = dock.getByRole("button", { name: LAUNCH_WORDS.act, exact: true });
      await expect(publish, "the Dock offers no Publish to an Organizer on a draft").toHaveCount(1);
      await expect(publish, "Publish is filled beside a filled job").toHaveClass(/r-second/);
      await expect(publish).toBeEnabled();
      await expect(publish).not.toHaveAttribute("aria-disabled", "true");
      await live(publish, "Publish to players in Home's Dock");
      await publish.click();

      const box = page.getByRole("dialog");
      await expect(box.locator("#launch-dialog-title"), "the press opened no Publish box").toBeVisible({ timeout: 20_000 });
      const notYet = box.getByRole("button", { name: "Not yet", exact: true });
      await expect(notYet, "the box is not in the card's look").toBeVisible({ timeout: 20_000 });
      // Refused by the machine (no dates): the reason first, one way out that is a link, and no Publish button. The "none" is
      // asked only after the reason and the way out are drawn.
      await expect(box.locator("[data-box-stopped]"), "the box does not say why publishing is stopped").toBeVisible();
      await expect(box.locator("a[data-box-way-out]"), "a stopped box has not exactly one way out").toHaveCount(1);
      await expect(box.getByRole("button", { name: LAUNCH_WORDS.act, exact: true }), "a refused box offers Publish").toHaveCount(0);

      // "Not yet" shuts it, and Home is as it was: the Dock, and one filled press at most.
      await notYet.click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(dock).toBeVisible();
      expect((await filledNow()).length, `two filled presses on Home after the box: ${(await filledNow()).join(" | ")}`).toBeLessThanOrEqual(1);
    } finally {
      await context.close();
    }
  });

  test("play suspended: Resume play is the one filled press, the Dock's way in is outlined, and Resume play asks first", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "the Dock above the tabs is a phone's; a computer's width is walked by one-answer-every-state");
    test.setTimeout(120_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, suspendedId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      const main = page.locator("main");

      // CONTROL: the state this walk is written for. The card says play is suspended, as a wait, and the Dock is drawn.
      await expect(main.locator("#home-job"), "the card does not say play is suspended").toContainText("Play is suspended in Round 1", { timeout: 30_000 });
      await expect(main.locator("section.h-job")).toHaveAttribute("data-home-job", "waiting");
      const dock = main.locator("[data-home-dock] .r-dock");
      const way = dock.getByRole("link", { name: "Open score entry" });
      await expect(way, "the Dock lost the way in to scoring").toBeVisible();
      await expect(way, "the Dock urges score entry while play is suspended").toHaveClass(/r-second/);
      const resume = main.getByRole("button", { name: "Resume play", exact: true });
      await expect(resume).toBeVisible();
      expect(await filledIn(page), "Resume play is not the one filled press").toEqual(["Resume play"]);

      // It asks first, with one filled press still; Cancel changes nothing.
      await live(resume, "Resume play");
      await resume.click();
      await expect(main.getByRole("button", { name: "Resume play now", exact: true }), "Resume play did not ask first").toBeVisible();
      expect(await filledIn(page), "the question is not the one filled press").toEqual(["Resume play now"]);
      await main.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(resume).toBeVisible();
      expect(await filledIn(page)).toEqual(["Resume play"]);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: suspendedId }, select: { playSuspendedAt: true } })).playSuspendedAt, "Cancel resumed play").not.toBeNull();
    } finally {
      await context.close();
    }
  });

  test("a finished event that was suspended when it ended: no Resume play, and Reopen is under More at the card's foot, outlined", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "the card's foot is the same at every width; unit rows hold the rest");
    test.setTimeout(120_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, finishedId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      const main = page.locator("main");

      // CONTROL: the new Home's card is drawn for this event, and the row still holds the suspension. Every "none" is asked after it.
      await expect(main.locator("section.h-job"), "the new Home drew no job card").toBeVisible({ timeout: 30_000 });
      expect((await prisma.event.findUniqueOrThrow({ where: { id: finishedId }, select: { playSuspendedAt: true } })).playSuspendedAt, "CONTROL: the fixture holds no suspension").not.toBeNull();

      // Golf's ruling 4: a completed tournament is not suspended. Nothing says so and nothing offers to resume.
      const more = main.locator("[data-home-more]").getByRole("button", { name: "More actions", exact: true });
      await expect(more, "the card's foot has no More on a finished event").toBeVisible();
      await expect(page.getByRole("button", { name: "Resume play", exact: true }), "Resume play is offered on a finished event").toHaveCount(0);
      await expect(main.locator("#home-job"), "the card says play is suspended on a finished event").not.toContainText("suspended");

      // More is outlined and shut; the status card below presses nothing. Opened, it holds Reopen, and nothing in it is filled.
      await expect(more).toHaveClass(/r-second/);
      await expect(more).toHaveAttribute("aria-expanded", "false");
      await expect(main.locator("[data-status-card]").getByRole("button", { name: /Reopen/ }), "the status card still offers Reopen on the new Home").toHaveCount(0);
      await live(more, "More at the foot of Home's card");
      await more.click();
      const sheet = main.locator("[data-home-more] ul.h-more-sheet");
      await expect(sheet.locator('[data-home-more-item="reopen"]'), "More holds no Reopen on a finished event").toBeVisible();
      await expect(sheet.locator(FILLED), "a press under More is filled").toHaveCount(0);
      expect((await filledIn(page)).length, "two filled presses on a finished Home").toBeLessThanOrEqual(1);
    } finally {
      await context.close();
    }
  });

  test("a published cup with no lineup: the wait on the new Home says its day alone over the line that waits; today's Home says what it said", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "the words are the same at every width; unit rows hold the rest");
    test.setTimeout(120_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, cupId);
      const page = await context.newPage();
      const main = page.locator("main");
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(homeKicker(page)).toHaveText("Waiting", { timeout: 30_000 });
      await expect(homeJobSays(page)).toContainText("Session 1 tees off");
      await expect(page.locator("main [data-home-also]")).toContainText("Session 1 has no lineup yet");
      for (const part of [homeJob(page), page.locator("main [data-home-also]")]) await expect(part, "the wait says there is nothing to do over a line that waits").not.toContainText("nothing to do until then");
      await expect(homeDock(page).locator(FILLED), "a wait has a filled press").toHaveCount(0);

      // Today's Home, at the plain address: the whole line, as it has always read.
      await page.goto("/dashboard");
      await expect(main).toContainText("Session 1 has no lineup yet", { timeout: 30_000 });
      await expect(homeJobSays(page), "CONTROL: the plain address draws the new Home").toHaveCount(0);
      await expect(main).toContainText(/Session 1 tees off .+ · nothing to do until then/);
    } finally {
      await context.close();
    }
  });

  test("sent here to publish from another event: one Publish box, the Dock's own with its lines, and neither Back nor a reload opens it again", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "the box is the same one at every width; unit rows hold the rest");
    test.setTimeout(120_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, readyId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard?job=publish", "build"));

      const box = page.getByRole("dialog");
      await expect(box.locator("[data-box-lines]"), "no Publish box with its lines opened on arrival").toBeVisible({ timeout: 30_000 });
      await expect(box, "two boxes are open").toHaveCount(1);
      await expect(box.locator('[data-box-line="players"]')).toContainText("4 confirmed");
      await expect(box.locator("[data-box-stopped]"), "the fixture's draft may not be published: this walk is of one that may").toHaveCount(0);
      await expect(box.getByRole("button", { name: LAUNCH_WORDS.act, exact: true })).toHaveCount(1);
      await expect(page, "the job is still on the address").not.toHaveURL(/[?&]job=/);
      await expect(page, "the preview was lost with it").toHaveURL(/[?&]build=1/);

      await box.getByRole("button", { name: "Not yet", exact: true }).click();
      await expect(page.getByRole("dialog"), "a second box stood under the first").toHaveCount(0);

      // A save on Home asks the server for the page again (here, the router is asked as a save asks it): the word does not come back.
      const publish = page.locator("main [data-home-dock] .r-dock").getByRole("button", { name: LAUNCH_WORDS.act, exact: true });
      const again = page.waitForResponse((r) => "rsc" in r.request().headers() && new URL(r.url()).pathname === "/dashboard", { timeout: 30_000 });
      await page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());
      await (await again).finished();
      await page.waitForTimeout(1_000); // the answer is drawn after it has come, and only a wait can show that nothing was put back
      await expect(page, "a save on Home put the job back on the address").not.toHaveURL(/[?&]job=/);
      await expect(publish).toBeVisible();

      // She opens another room and comes Back: the page is drawn as it was first asked for, and the box stays shut.
      const room = page.locator('a[href^="/event?"]:visible, a[href="/event"]:visible').first();
      await live(room, "the way into Event details");
      await room.click();
      await expect(page).toHaveURL(/\/event\b/, { timeout: 30_000 });
      await expect(page.locator("main").getByRole("heading", { level: 1, name: "Event details", exact: true }), "the other room did not open").toBeVisible({ timeout: 30_000 });
      await expect(publish, "Home is still drawn in the other room").toHaveCount(0);
      await page.goBack();
      await expect(publish, "Home's Dock offers no Publish when she comes Back").toBeVisible({ timeout: 30_000 });
      await live(publish, "Publish to players in Home's Dock");
      await expect(page.getByRole("dialog"), "coming Back opened the box again").toHaveCount(0);

      // A reload opens none: asked once the Dock is live, so its arrival is over.
      await page.reload();
      await expect(publish, "Home's Dock offers no Publish on a draft that may be published").toBeVisible({ timeout: 30_000 });
      await live(publish, "Publish to players in Home's Dock");
      await expect(page.getByRole("dialog"), "a reload opened the box again").toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
