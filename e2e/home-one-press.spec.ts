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
 *   Publish           is a LIVE press in the Dock while the job is not a refused publishing: filled when publishing is the
 *                     job, outlined beside the job otherwise. Pressed, the Publish box opens in the card's look. Where the
 *                     machine refuses, the box says why first, has no Publish button and its way out is a link; where it
 *                     does not, the box offers Publish. "Not yet" shuts it, and Home still has one filled press at most
 *   refused publishing as the job   has no Publish press at all: the Dock's filled press is the way out, a link
 *
 * WHICH of those the fixture's machine answers is read off the job card the server drew (`data-home-job`, `data-home-refused`),
 * never assumed: the spec was written without a run. Journey: set up an event. Just before, she finishes a room and comes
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

  test("a draft: the job once in the card, one filled press at most, and Publish opens its box from the Dock", async ({ browser, baseURL }, testInfo) => {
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

      const refusedJob = (await job.getAttribute("data-home-refused")) !== null;
      const publishing = (await job.getAttribute("data-home-job")) === "publish";
      const publish = dock.getByRole("button", { name: LAUNCH_WORDS.act, exact: true });

      if (refusedJob && publishing) {
        // Publishing is the job and the machine refuses it: no Publish press anywhere, and the filled press is the way out.
        await expect(publish, "a refused act is drawn as a button").toHaveCount(0);
        await expect(dock.locator("a.c-primary"), "the way out is not the Dock's filled press").toHaveCount(1);
        return;
      }

      // A live press, filled or outlined, never off.
      await expect(publish, "the Dock offers no Publish to an Organizer on a draft").toHaveCount(1);
      await expect(publish).toBeEnabled();
      await expect(publish).not.toHaveAttribute("aria-disabled", "true");
      await live(publish, "Publish to players in Home's Dock");
      await publish.click();

      const box = page.getByRole("dialog");
      await expect(box.locator("#launch-dialog-title"), "the press opened no Publish box").toBeVisible({ timeout: 20_000 });
      const notYet = box.getByRole("button", { name: "Not yet", exact: true });
      await expect(notYet, "the box is not in the card's look").toBeVisible({ timeout: 20_000 });
      if ((await box.locator("[data-box-stopped]").count()) > 0) {
        // Refused: the reason first, no Publish button, and one way out that is a link.
        await expect(box.locator("[data-box-stopped]")).toBeVisible();
        await expect(box.getByRole("button", { name: LAUNCH_WORDS.act, exact: true }), "a refused box offers Publish").toHaveCount(0);
        // Its filled press is the machine's way out, a link, where the machine gave one: never a second.
        expect(await box.locator("a[data-box-way-out]").count(), "a refused box has two ways out").toBeLessThanOrEqual(1);
      } else {
        await expect(box.getByRole("button", { name: LAUNCH_WORDS.act, exact: true })).toBeVisible();
      }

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
