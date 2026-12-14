import { join } from "node:path";
import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays } from "./rounds-fixture";
import { statusCard } from "./end-early";
import { pressRadio } from "./press-radio";
import { pressSaveAndWaitForIt } from "./save-lands";
import { CARD_PARS, CARD_SI, COMPETITION_TEE, saturdayAfter } from "./standard-setup-proof";
import { clubToday } from "../src/lib/domain/club-clock";
import { GROUNDS } from "./the-bar";

/**
 * THE PREVIEW WALK, ON A PHONE (12 Dec 2026): an organizer makes one tournament, sets it up, launches it a week early, publishes its
 * tee sheet, reads the menu and deletes it, pressing the words written on the walk page and reading what it says they should see. Steps
 * 2 to 10 of that page, each with a full-page picture at 393 x 852, so the walk can be looked at as well as passed.
 *
 * WHERE THE APP SAYS SOMETHING THE PAGE DOES NOT, THE APP'S TRUE WORDS ARE ASSERTED HERE, marked "THE APP:", never bent to the page.
 *
 * THE PICTURES: `testInfo.attach` (walk-02 to walk-10, and eight of the Rounds timeline and the public board a week before play, `fourPictures`), from files under `test-results/standard-setup-under-ten-preview-walk/`. CI keeps
 * a failed shard's test-results only; the one folder it keeps green or red is `test-results/standard-setup-under-ten-*`, so they are
 * written there and come out in the artifact `standard-setup-proof-phone-<n>of3`.
 *
 * Phone only: the page is written for a phone's bottom bar. Fixture: the club `zz-previewwalk-*` with a home course, one rated tee and
 * one finished event, invented names, `@example.invalid`, deleted in a `finally`. The day is read from the club's clock. Memory: one
 * context, one page. Not run where it was written (no browsers on that desktop); CI runs it.
 */

const MARK = "zz-previewwalk";
const EVENT = "zz Preview 12 Dec";
const PLAYERS = ["Zz Test One", "Zz Test Two"];
/** A "Stroke Play" event starts net, so a guest with no handicap would leave the organizer strokes to give before publishing. */
const HANDICAPS = ["9.4", "17.2"];

test.use({ viewport: { width: 393, height: 852 }, serviceWorkers: "block", actionTimeout: 20_000, navigationTimeout: 60_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const visible = (l: Locator) => l.locator("visible=true").first();

/** The page is live: React has taken over its controls, so a press or a typed word is not lost (e2e-traps.md, "typed before load"). */
async function live(page: Page) {
  await page.waitForFunction(() => {
    const el = document.querySelector("main button, main select, main input:not([type='hidden'])") ?? document.querySelector("nav.m-tabbar button");
    return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps$"));
  });
}

/** One full-page picture of a step, where CI keeps it and on the test's own record. */
async function picture(page: Page, testInfo: TestInfo, name: string) {
  const path = join(testInfo.project.outputDir, "standard-setup-under-ten-preview-walk", `${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/**
 * One screen at 393 and at 320 wide, on both grounds: four pictures, `<name>-393-light` to `<name>-320-dark`. `ready` is asked again
 * before each, so no picture is of a half-drawn screen. The phone is put back as the walk holds it.
 */
async function fourPictures(page: Page, testInfo: TestInfo, name: string, ready: () => Promise<void>) {
  for (const width of [393, 320]) {
    await page.setViewportSize({ width, height: 852 });
    for (const ground of GROUNDS) {
      await page.emulateMedia({ colorScheme: ground });
      await ready();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await picture(page, testInfo, `${name}-${width}-${ground}`);
    }
  }
  await page.setViewportSize({ width: 393, height: 852 });
  await page.emulateMedia({ colorScheme: testInfo.project.use.colorScheme ?? null });
}

/** "Menu" on the bottom bar: the drawer, once it has finished sliding in. */
async function openMenu(page: Page): Promise<Locator> {
  const opener = page.getByRole("button", { name: "Open menu", exact: true });
  await expect(opener, "the bottom bar's last button does not read Menu").toContainText("Menu");
  await opener.click();
  const drawer = page.locator(".m-drawer");
  await expect(drawer.locator("a.side-link").first()).toBeVisible({ timeout: 15_000 });
  await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
  return drawer;
}

async function fromTheMenu(page: Page, words: string, path: string) {
  const menu = await openMenu(page);
  await menu.locator("a.side-link").filter({ hasText: new RegExp(`^\\s*${words}\\s*$`) }).first().click();
  await page.waitForURL((u) => u.pathname === path, { timeout: 30_000 });
  await live(page);
}

/** "Home" on the bottom bar, arrived at: its title is the event's. */
async function home(page: Page, title: string) {
  await page.locator("nav.m-tabbar").getByRole("link", { name: "Home", exact: true }).click();
  await page.waitForURL((u) => u.pathname === "/dashboard", { timeout: 30_000 });
  await expect(page.locator("main h1").first(), "Home's title").toHaveText(title, { timeout: 30_000 });
  await live(page);
}

test("the preview walk, steps 2 to 10: make it, set it up, publish it early, read the menu, delete it", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the walk page is written for a phone's bottom bar");
  test.setTimeout(300_000);
  const mark = `${MARK}-${testInfo.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "organizer");
  try {
    /* ---- the club as it stands before the walk: a home course with rated tees, one finished event ---- */
    const club = await makeClub(mark);
    await prisma.user.update({ where: { id: club.userId }, data: { emailVerifiedAt: new Date() } });
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId, name: `${mark} Larchmere Links`, city: "Quillhaven", source: "manual",
        pars: JSON.stringify(CARD_PARS), yards: JSON.stringify(CARD_PARS.map((p) => p * 95)), strokeIndex: JSON.stringify(CARD_SI),
      },
    });
    const tee = await prisma.tee.create({
      data: { courseId: course.id, name: COMPETITION_TEE.name, gender: "any", courseRating: COMPETITION_TEE.courseRating, slopeRating: COMPETITION_TEE.slopeRating, par: COMPETITION_TEE.par, position: 0 },
    });
    await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: course.id } });
    const past = await makeEvent(club, "Spring Medal", {
      status: "completed",
      stages: [{ playedOn: "2026-06-13" }],
      players: 0,
      event: { startOn: "2026-06-13", endOn: "2026-06-13", dates: "13 Jun 2026", courseId: course.id, course: course.name, defaultTeeId: tee.id },
    });
    const zone = (await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } })).timeZone;
    // The Saturday after the walk: never tomorrow, so the club's midnight cannot make the event live under the walk.
    const day = saturdayAfter(addDays(clubToday(zone), 2));
    const dayNumber = String(Number(day.slice(8)));
    await signIn(context, baseURL!, club, past.event.id);

    const made = () => prisma.event.findFirst({ where: { organizationId: club.orgId, name: EVENT }, select: { id: true, status: true, startOn: true, defaultTeeId: true } });
    const eventId = async () => (await made())!.id;
    const sheet = async () => prisma.stage.findFirstOrThrow({ where: { eventId: await eventId() }, select: { teeSheet: true, teeSheetPublished: true } });
    /** The one line under the event bar, on every screen but Home. */
    const line = page.locator("section.ls.ls-folded");
    const card = statusCard(page);
    const track = page.locator("section.ls:not(.ls-folded)");

    await page.goto("/dashboard");
    await expect(page.locator("main h1").first()).toBeVisible({ timeout: 30_000 });
    await live(page);

    await test.step("step 2: Create a new tournament, and land on Entries", async () => {
      await fromTheMenu(page, "Events", "/tournaments");
      const name = page.getByLabel("Create a new tournament", { exact: true });
      await name.fill(EVENT);
      await page.getByLabel("Start from", { exact: true }).selectOption({ label: "Stroke Play" });
      await page.getByLabel("How is it played?", { exact: true }).selectOption({ label: "A single round" });
      await page.getByRole("button", { name: "Create tournament", exact: true }).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      await expect(line.locator(".ls-chip").first(), "the line does not say Setting up").toHaveText("Setting up", { timeout: 30_000 });
      await expect(line, "the line does not say what is missing").toContainText("It needs its dates");
      await expect(line.getByRole("link", { name: "Open Event details" }).first()).toBeVisible();
      // THE APP: the line holds a second button, a grey "Publish to players" with its reason, beside "Open Event details".
      const launch = line.getByRole("button", { name: "Publish to players" });
      await expect(launch).toBeVisible();
      await expect(launch, "Launch is not refused with nothing set up").toHaveAttribute("aria-disabled", "true");
      await picture(page, testInfo, "walk-02");
    });

    await test.step("step 3: two invented guests, typed under Add someone new", async () => {
      await live(page);
      await expect(page.getByText("Add someone new", { exact: true })).toBeVisible();
      const name = page.getByLabel("Player name", { exact: true });
      for (const [i, who] of PLAYERS.entries()) {
        await name.fill(who);
        await page.getByLabel("Handicap", { exact: true }).fill(HANDICAPS[i]);
        await pressRadio(page.getByRole("radio", { name: "Guest (not a club member)" }));
        await page.getByRole("button", { name: "Add to field" }).click();
        const id = await eventId();
        await expect.poll(() => prisma.player.count({ where: { eventId: id, status: "confirmed" } }), { timeout: 20_000, message: `${who} was not added` }).toBe(i + 1);
        // The screen's own answer before the next word is typed: the box empties when the add is back.
        await expect(name).toHaveValue("", { timeout: 20_000 });
        await expect(visible(page.locator("main").getByText(who)), `${who} is not in the field on the screen`).toBeVisible({ timeout: 20_000 });
      }
      await picture(page, testInfo, "walk-03");
    });

    await test.step("step 4: the day and the tees, on Event details, and the line moves on", async () => {
      await line.getByRole("link", { name: "Open Event details" }).first().click();
      await page.waitForURL(/\/event(\?|#|$)/, { timeout: 30_000 });
      const first = page.getByLabel("Tournament dates, first day", { exact: true });
      await expect(first).toBeVisible({ timeout: 30_000 });
      await live(page);
      await first.fill(day);
      await page.getByRole("button", { name: "Save event" }).click();
      await expect(page.getByRole("button", { name: "Saved", exact: true }).first()).toBeVisible({ timeout: 20_000 });
      // THE APP: the top line moves on as soon as the DAY is saved. It does not wait for the tees, nor ask for them: this course has ONE
      // set, which is the answer. Where there is a choice publishing waits for it (RD-39, `publish-needs-tees.spec.ts`).
      await expect(line.locator(".ls-chip").first(), "the line did not move on when the day was saved").toHaveText("Ready to publish", { timeout: 20_000 });
      await page.locator("#default-tee").selectOption(tee.id);
      const unsaved = page.getByText("Unsaved changes to players & scoring", { exact: true });
      await expect(unsaved, "choosing the tees left nothing to save").toBeVisible();
      // The helper waits for the save's answer and for "Saving…" to go (the tees go in a SECOND call after the settings).
      // Then the stored row, then the screen's own answer (its "unsaved" note goes when the redraw brings the stored tees back).
      await pressSaveAndWaitForIt(page, page.getByRole("button", { name: "Save settings" }));
      await expect.poll(made, { timeout: 20_000, message: "the day or the tees were not stored" }).toMatchObject({ startOn: day, defaultTeeId: tee.id });
      await expect(unsaved, "the screen still calls the stored tees unsaved").toHaveCount(0, { timeout: 20_000 });
      await expect(line.locator(".ls-chip").first(), "the line went back once the tees were saved").toHaveText("Ready to publish", { timeout: 20_000 });
      await expect(line).not.toContainText("Event details");
      await picture(page, testInfo, "walk-04");
    });

    await test.step("step 5: Home, the whole event in three parts", async () => {
      await home(page, `${EVENT} · Ready to publish`);
      await expect(track.locator(".ls-phase-title")).toHaveText(["Set up", "Play", "Finish"]);
      await expect(track.locator(".ls-title")).toHaveText("Set up · 4 of 5 done · 2 optional");
      await expect(track.locator(".ls-now-kick")).toContainText("Now · Publish to players");
      await track.locator(".ls-every summary").click();
      const row = (label: string) => track.locator(".ls-row").filter({ has: page.locator(".ls-row-label", { hasText: new RegExp(`^\\s*${label}\\s*$`) }) });
      await expect(row("Flights").locator(".ls-row-word")).toHaveText("Optional");
      await expect(row("Flights").locator(".ls-row-word")).toBeVisible();
      await expect(row("Prizes & side games").locator(".ls-row-word")).toHaveText("Optional");
      await expect(row("Publish to players").locator(".ls-row-word")).toHaveText("Now");
      // THE APP: the status card's tag says "Setting up" here, under a title that says "Ready to publish" (nothing is launched, so it is true).
      await expect(card.locator("[data-card-tag]")).toHaveText("Setting up");
      await picture(page, testInfo, "walk-05");
    });

    await test.step("step 6: Tee times & draw, Save sheet: a draft nobody is told of", async () => {
      await fromTheMenu(page, "Tee times & draw", "/foursomes");
      const save = page.getByRole("button", { name: "Save sheet" });
      await expect(save).toBeEnabled({ timeout: 30_000 });
      await save.click();
      await expect(page.getByText("Saved as a draft — this is the sheet you saved.")).toBeVisible({ timeout: 20_000 });
      // Again once the page has been read afresh ("Saving…" is over): the right words stood for a moment before another draw took their place.
      await expect(save).toBeEnabled({ timeout: 30_000 });
      await expect(page.getByText(/is new and not saved/), "the screen shows a draw that is not the one saved").toHaveCount(0);
      await expect(page.getByText("Saved as a draft — this is the sheet you saved.")).toBeVisible();
      const kept = await sheet();
      expect(kept.teeSheetPublished, "saving told the players").toBe(false);
      expect(JSON.parse(kept.teeSheet ?? "{}").groups?.length ?? 0, "no draw was kept").toBeGreaterThan(0);
      await picture(page, testInfo, "walk-06");
    });

    await test.step("step 7: Publish to players, a week early: Upcoming everywhere, never Live, and the sheet saved in step 6 is out", async () => {
      await home(page, `${EVENT} · Ready to publish`);
      await card.getByRole("button", { name: "Publish to players" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.locator("#launch-dialog-title")).toHaveText(`Publish “${EVENT}” to players?`, { timeout: 20_000 });
      // THE APP: Home's own box lists what is being launched. The three lists (what becomes fixed, what players see, what is not done)
      // are the box opened from the line in the other rooms, until the new Home is on (`LaunchConfirm`, `lists`).
      const facts = dialog.locator(".dialog-body");
      for (const fact of [new RegExp(`Dates\\s*.*\\b${dayNumber}\\b`), /Course\s*.*Larchmere Links/, /Registered players\s*2/, /Rounds\s*1/]) await expect(facts, "the box does not say what is being launched").toContainText(fact);
      await dialog.getByRole("button", { name: "Publish to players" }).click();
      await expect(dialog, "the box stayed open: publishing was refused").toHaveCount(0, { timeout: 30_000 });
      await expect(page.locator("main h1").first()).toHaveText(`${EVENT} · Upcoming`, { timeout: 30_000 });
      expect((await made())?.status).toBe("live");
      // The card's tag is the title's word, with no dot: it said "Live" until 12 Dec 2026.
      await expect(card.locator("[data-card-tag]"), "the status card's tag is not the title's word").toHaveText("Upcoming");
      await expect(card.locator("[data-card-tag] svg"), "the tag keeps the live dot before the day").toHaveCount(0);
      await expect(track.locator(".ls-chip").first()).toHaveText("Upcoming");
      await expect(page.getByRole("button", { name: /Suspend play/ }), "Suspend play is offered before the day").toHaveCount(0);
      await expect(card, "the card does not say what is fixed and what is open").toContainText(/Fixed: details, .* · Open: /);
      await expect(track.locator(".ls-now-kick")).toContainText("Now · Round 1");
      // S4: the one press sends the saved sheet too, says so where the press was, and leaves no second job to publish it.
      await expect(page.locator("[data-published-line]")).toContainText("Tee times are out", { timeout: 20_000 });
      expect((await sheet()).teeSheetPublished, "the press left the saved sheet a draft").toBe(true);
      await expect(page.getByRole("link", { name: /^Publish .*tee times$/ })).toHaveCount(0);
      await picture(page, testInfo, "walk-07");
    });

    await test.step("step 8: the tee sheet says players have it; Home has nothing to do until the day", async () => {
      await fromTheMenu(page, "Tee times & draw", "/foursomes");
      await expect(page.getByText(/Published to players — this is the sheet they have/).first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Publish this sheet", exact: true })).toHaveCount(0);
      await picture(page, testInfo, "walk-08-sheet");
      await home(page, `${EVENT} · Upcoming`);
      const wait = new RegExp(`Round 1 tees off .*\\b${dayNumber}\\b.* · nothing to do until then`);
      await expect(track.locator(".ls-now-text")).toContainText(wait, { timeout: 20_000 });
      await expect(card).toContainText(wait);
      await expect(card.locator("[data-card-tag]")).toHaveText("Upcoming");
      await expect(card.locator(".btn-primary"), "Home still offers a job while nothing is to do").toHaveCount(0);
      await expect(track.locator(".ls-now-act")).toHaveCount(0);
      // THE APP: one quiet button stays on the card, "More" (it holds "End this event early…").
      await expect(card.getByRole("button", { name: "More actions", exact: true })).toBeVisible();
      await picture(page, testInfo, "walk-08");

      // Two screens the walk does not press its way to, as they stand a week before play: UI/UX signs them from these eight pictures.
      await page.goto("/stages?view=timeline");
      await live(page);
      // THE APP: an event of one round opens that round's panel as the screen loads, over the chip these pictures are of.
      const panel = page.getByRole("dialog", { name: /Round 1/ });
      await expect(panel).toBeVisible({ timeout: 20_000 });
      await page.keyboard.press("Escape");
      await fourPictures(page, testInfo, "walk-08-rounds", async () => {
        await expect(panel, "the round's panel still covers the screen").toBeHidden();
        const chip = page.locator(".rt-hero-step .tag");
        await expect(chip, "the timeline's chip is not the title's word").toHaveText(/^\s*Upcoming\s*$/, { timeout: 30_000 });
        await expect(chip.locator("svg"), "the chip keeps the live dot before the day").toHaveCount(0);
        const onTop = () => chip.evaluate((el) => {
          el.scrollIntoView({ block: "center" });
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        });
        await expect.poll(onTop, { message: "something is drawn over the chip, so the picture would not show it" }).toBe(true);
        await page.evaluate(() => window.scrollTo(0, 0));
      });
      // A new event's board is for its players until the club opens it to everybody: opened on the row for these four, and put back.
      const was = await prisma.event.findUniqueOrThrow({ where: { id: await eventId() }, select: { id: true, shareToken: true, leaderboardVisibility: true } });
      await prisma.event.update({ where: { id: was.id }, data: { leaderboardVisibility: "public" } });
      await page.goto(`/live/${was.shareToken}`);
      await fourPictures(page, testInfo, "walk-08-board", async () => {
        const head = page.locator("main header").filter({ has: page.locator("h1") });
        await expect(head.locator("h1"), "the public board is not open").toHaveText(EVENT, { timeout: 30_000 });
        await expect(head.locator("div").first(), "the board's word a week before play").toHaveText(/^\s*Upcoming\s*$/);
        // The board's last line a week before play says it is waiting (S7); "Live · updated …" is for a day of play.
        await expect(page.locator("main").getByText("Waiting for play to start"), "the board's last line is not drawn").toBeVisible({ timeout: 20_000 });
        await expect(page.locator("main").getByText(/Live · updated/)).toHaveCount(0);
      });
      await prisma.event.update({ where: { id: was.id }, data: { leaderboardVisibility: was.leaderboardVisibility } });
      await page.goto("/dashboard");
      await expect(page.locator("main h1").first()).toHaveText(`${EVENT} · Upcoming`, { timeout: 30_000 });
      await live(page);
    });

    await test.step("step 9: the menu, top to bottom, in the order an event runs", async () => {
      const menu = await openMenu(page);
      const headings = menu.locator("[data-nav-stop] [data-nav-heading]");
      for (const [i, word] of ["Set up", "Tee times", "Play", "Results"].entries()) await expect(headings.nth(i)).toContainText(new RegExp(`^\\s*${word}`));
      const expected = [
        "Home", "Messages",
        "Event details", "Rounds & formats", "Entries", "Prizes & side games",
        // THE APP: these three are headings, and the rooms stand beneath them under their own names.
        "Tee times & draw", "Score entry", "Leaderboard", "Results", "Winners & money",
        "Events", "Members", "Courses", "Seasons & honours", "Club settings",
        // THE APP: under the heading Help the entry is "Guide & rules".
        "Guide & rules",
      ];
      const entries = await menu.locator("a.side-link:not([data-nav-beneath])").evaluateAll((as) => as.map((a) => (a.textContent ?? "").replace(/\s+/g, " ").trim()));
      expect(entries.filter((e) => expected.includes(e)), `the menu reads: ${entries.join(" | ")}`).toEqual(expected);
      await picture(page, testInfo, "walk-09");
      // The drawer is taller than the phone: its lower half, as a thumb brings it up.
      await menu.locator("a.side-link").last().scrollIntoViewIfNeeded();
      await picture(page, testInfo, "walk-09-lower");
      await menu.getByRole("button", { name: "Close menu" }).click();
      await expect(page.locator(".m-drawer")).toHaveCount(0);
    });

    await test.step("step 10: delete it, from its own row under Events", async () => {
      await fromTheMenu(page, "Events", "/tournaments");
      const row = page.locator("tbody tr").filter({ hasText: EVENT });
      await expect(row).toHaveCount(1, { timeout: 30_000 });
      await row.getByRole("button", { name: `Delete ${EVENT}`, exact: true }).click();
      await expect(row).toContainText("Delete with its 2 players and every score? This is permanent and cannot be undone.");
      await picture(page, testInfo, "walk-10");
      await row.getByRole("button", { name: `Delete ${EVENT} for good`, exact: true }).click();
      // THE APP (GPL ruling, 11 Dec 2026): the tick leaves the secretary ON THE LIST, one row fewer, with a line saying what went and which event
      // they are in now. Never another event's Home: no press, screen or return is added (2 presses, 1 screen, 0 returns; it was 2 screens).
      await expect(page.locator("[data-deleted-notice]")).toContainText(`${EVENT}\u201D was deleted, with its 2 players and every score. You are now in \u201C`, { timeout: 30_000 });
      await expect(page.locator("[data-deleted-notice]")).toContainText("Spring Medal");
      expect(new URL(page.url()).pathname, "the delete left the Events list").toBe("/tournaments");
      await live(page);
      await expect(page.locator("tbody tr").filter({ hasText: "Spring Medal" })).toHaveCount(1, { timeout: 30_000 });
      await expect(page.locator("tbody tr").filter({ hasText: EVENT }), "the deleted event is still listed").toHaveCount(0);
      expect(await made(), "the event is still stored").toBeNull();
      // What the page says stays behind: the two typed names, on the club's Members.
      expect(await prisma.member.count({ where: { organizationId: club.orgId, name: { in: PLAYERS } } })).toBe(PLAYERS.length);
      await picture(page, testInfo, "walk-10-after");
    });
  } finally {
    await prisma.event.deleteMany({ where: { organization: { name: { startsWith: mark } } } });
    await prisma.organization.updateMany({ where: { name: { startsWith: mark } }, data: { defaultCourseId: null } });
    const courses = await prisma.course.findMany({ where: { name: { startsWith: mark } }, select: { id: true } });
    await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
    await prisma.course.deleteMany({ where: { id: { in: courses.map((c) => c.id) } } });
    await prisma.member.deleteMany({ where: { organization: { name: { startsWith: mark } } } });
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
