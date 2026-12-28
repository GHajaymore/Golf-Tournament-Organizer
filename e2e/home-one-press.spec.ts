import { test, expect } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import { LAUNCH_WORDS } from "../src/lib/domain/launch-words";
import { live } from "./live";
import { makeClub, dropClub, makeEvent, signIn, dayIn } from "./rounds-fixture";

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
 * NOT WALKED HERE (the unit rows hold them: `home-dock.test.ts`, `home-dock.test.tsx`, `the-status-card-on-the-new-home.test.tsx`):
 * "Make results final" from the Dock, a computer's width, 320px, an assistant.
 *
 * One club, `zz-home-one-press`, invented names, dropped afterwards. The club's zone is UTC and its day is asked of it (`dayIn`).
 * Service workers blocked. Memory: one context, one page, about 150 MB.
 */

const MARK = "zz-home-one-press";
const ZONE = "UTC";
const DAY_MS = 86_400_000;
const FILLED = ".c-primary:visible, .btn-primary:visible";

test.describe("the new Home has one filled press, in its Dock", () => {
  let club: Awaited<ReturnType<typeof makeClub>>;
  let eventId: string;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const ahead = dayIn(ZONE, new Date(Date.now() + 6 * DAY_MS));
    const made = await makeEvent(club, "Winter Medal", { status: "draft", stages: [{ playedOn: ahead }], players: 4, event: { startOn: ahead, endOn: ahead } });
    eventId = made.event.id;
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
});
