import { test, expect } from "./coverage";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { consoleUrl } from "../src/lib/console-url";
import { HomeScreen } from "./console/home";
import * as messages from "./console/messages";
import { prisma, makeClub, dropClub, makeEvent, signInWith } from "./rounds-fixture";
import { assistantFor } from "./state-fixtures";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";

/**
 * THE DASHBOARD ON TOURNAMENT DAY — Ajay, 2026-10-05: "I just want a clean
 * user experience". Read at 393px before the change: the whole tee sheet above
 * the heading, the tournament's name and dates twice, seven shortcut tiles one
 * per row, and what needed the organizer in three different places.
 *
 * The shared fixture holds exactly the day this is about: Round 1's sheet
 * published (Group 1 at 08:10, the whole field), one card certified and
 * waiting for the committee, one card disputed.
 */

test.describe("the organizer's dashboard", () => {
  test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

  test("puts what needs them first, each with the button that does it", async ({ page }) => {
    await page.goto(`/dashboard?bust=${Date.now()}`);

    const needs = page.getByRole("region", { name: "Needs you now" });
    await expect(needs).toBeVisible();
    await expect(needs).toContainText("1 disputed result to settle");
    await expect(needs).toContainText("1 card to approve");
    await expect(needs.getByRole("link", { name: /Settle it/ })).toHaveAttribute("href", "/entry");
    await expect(needs.getByRole("link", { name: /^Review/ })).toHaveAttribute("href", "/entry");

    // First thing under the heading: above the leaderboard and the shortcuts.
    const y = async (l: ReturnType<typeof page.locator>) => (await l.boundingBox())!.y;
    // In `main`: "Leaderboard" is also a menu entry.
    const main = page.locator("main");
    expect(await y(needs)).toBeLessThan(await y(main.getByText("Quick actions", { exact: true })));
    // The leaderboard CARD: Quick actions has a "Leaderboard" button too.
    expect(await y(needs)).toBeLessThan(await y(main.locator(".card-title", { hasText: /^Leaderboard$/ })));
    // Said once: the "Awaiting review" tile that repeated "1 card" is gone.
    await expect(main.getByText("Awaiting review", { exact: true })).toHaveCount(0);
    // And the heading comes first, the tee sheet's line after the to-do list.
    expect(await y(main.getByRole("heading", { level: 1 }))).toBeLessThan(await y(needs));
    expect(await y(needs)).toBeLessThan(await y(main.getByText(/^Round 1 tee sheet ·/)));
  });

  test("shows the tee sheet in one line, not every group and name", async ({ page }) => {
    await page.goto(`/dashboard?bust=${Date.now()}`);

    const main = page.locator("main");
    await expect(main.getByText("Round 1 tee sheet · 1 group · first group 08:10")).toBeVisible();
    await expect(main.getByRole("link", { name: /See the tee sheet/ })).toHaveAttribute("href", "/foursomes");
    // The control: the full sheet card — "Tee sheet — Round 1" with its names —
    // is not drawn for the organizer.
    await expect(main.getByText("Tee sheet — Round 1", { exact: true })).toHaveCount(0);
  });

  test("names the tournament once, in the bar above, and keeps its one heading", async ({ page }) => {
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(/ · (Setting up|Ready to publish|Upcoming|Live|Between rounds|Play over|Results final|Complete)$/);
    await expect(main.locator(".page-kicker")).toHaveCount(0);
  });

  test("lays the shortcuts side by side, on a phone too", async ({ page }) => {
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.locator("main").getByText("Quick actions", { exact: true }), "the dashboard has not drawn Quick actions").toBeVisible();
    const tiles = page.locator("main").getByText("Quick actions", { exact: true }).locator("..").getByRole("link");
    expect(await tiles.count()).toBeGreaterThan(2);
    const [a, b] = [await tiles.nth(0).boundingBox(), await tiles.nth(1).boundingBox()];
    expect(Math.abs(a!.y - b!.y), "the first two shortcuts are not on one row").toBeLessThan(2);
  });
});

test.describe("a member's dashboard", () => {
  test.use({ storageState: join(process.cwd(), ".e2e", "player.json") });

  test("still shows them the whole sheet, with their own group first", async ({ page }) => {
    // The organizer's one-line sheet must not take the member's answer away:
    // "when do I go, and with whom" is the reason they open this screen.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const main = page.locator("main");
    await expect(main.getByText("Tee sheet — Round 1", { exact: true })).toBeVisible();
    await expect(main).toContainText("You're in Group 1 — hole 1 at 08:10.");
    await expect(main).toContainText("Marcus Webb");
    // And none of the organizer's to-do list.
    await expect(page.getByRole("region", { name: "Needs you now" })).toHaveCount(0);
  });
});

/**
 * @redesign home: THE SHARE CARD (R10a). Who can see the leaderboard moved from the Event card to Home. The organizer
 * changes it on Home's Share card, presses Save, and after a RELOAD the choice is kept; the Event card, in the same build
 * preview, no longer draws the block (one home for it, never two); and an assistant sees the card with its control
 * disabled and a press changes nothing (`saveTournamentSettings` is `requireOrganizer`, and the card does not offer the
 * press). The fixture's own visibility is read first and put back after (shared fixture); the assistant is in a club of
 * its own (`zz-r10a-…`, `@example.invalid`), dropped in a `finally`. Every locator is inside `[data-share-card]`.
 * Memory: one page for the organizer; one context and one page for the assistant, about 150 MB.
 */
test.describe("@redesign home the Share card", () => {
  test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });
  const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
  let was: string | null = null;
  test.beforeAll(async () => {
    was = (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { leaderboardVisibility: true } })).leaderboardVisibility;
    // Where the walk starts: the board is public, so its links are drawn.
    await prisma.event.update({ where: { id: data.eventId }, data: { leaderboardVisibility: "public" } });
  });
  test.afterAll(async () => {
    if (was) await prisma.event.update({ where: { id: data.eventId }, data: { leaderboardVisibility: was } });
  });

  test("the organizer changes who can see the leaderboard on Home, it is kept after a reload, and the Event card no longer draws it", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "organizer");
    const home = new HomeScreen(page);
    await home.open();
    let card = await home.openShare();
    await expect(home.visibility(card, /^Anyone with the link$/), "CONTROL: the fixture's board is not public").toBeChecked();

    await live(home.visibility(card, /^Organizers and players$/));
    await home.visibility(card, /^Organizers and players$/).check();
    await home.saveAndWait(card);
    // Kept on the server, not only in the card.
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { leaderboardVisibility: true } })).leaderboardVisibility, { timeout: 20_000 })
      .toBe("participants");

    await page.reload();
    await page.locator("[data-home-screen]").waitFor({ state: "attached" });
    card = await home.openShare();
    await expect(home.visibility(card, /^Organizers and players$/), "the choice was not kept after a reload").toBeChecked();

    // One home for the block: the Event card, in the same preview, does not draw it.
    await page.goto(consoleUrl("/event", "build"));
    await page.locator("h1").first().waitFor({ state: "visible" });
    await expect(page.getByRole("heading", { level: 1, name: "Event details" })).toBeVisible();
    await expect(page.getByText("Who can see the leaderboard"), "the Event card still draws the share block").toHaveCount(0);
    await expect(page.locator(".card-title", { hasText: /^Round Codes$/ }), "the Event card still draws the round codes").toHaveCount(0);

    // The staff Announcements tile follows its room (B154 K2): with Messages shown it opens the Messages room on its
    // Announcements tab, inside the preview, not the old /announcements page.
    await home.open();
    const tile = page.locator('.keep-grid a[href*="/messages"]');
    await expect(tile, "Home has no shortcut into the Messages room (the Announcements tile did not follow its room)").toHaveCount(1);
    await tile.click();
    await messages.expectAt(page, "announcements", "pressing the Announcements tile");
    await expect(messages.region(page), "the tile did not open the Messages room").toBeVisible();
    await page.reload();
    await messages.region(page).waitFor({ state: "visible" });
    await expect(messages.tab(page, "Announcements"), "the tile did not land on the Announcements tab").toHaveAttribute("aria-current", "page");
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("an assistant sees the card, its choice is disabled, and a press changes nothing", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    const mark = `zz-r10a-asst-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
      // Read from the fixture, never assumed: the event's own visibility, and a different choice to press.
      const before = (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { leaderboardVisibility: true } })).leaderboardVisibility;
      const asst = await assistantFor(club, event.id);
      await signInWith(ctx, baseURL!, asst.session, event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "assistant");
      const home = new HomeScreen(page);
      await home.open();
      let card = await home.openShare();
      const pressed = before === "staff" ? /^Organizers and players$/ : /^Organizers only$/;
      await expect(home.visibility(card, pressed), "an assistant can change who sees the board").toBeDisabled();
      await expect(card.getByText("Only the organizer can change this."), "the reason is not said beside the control").toBeVisible();
      await expect(home.save(card), "an assistant is offered Save").toHaveCount(0);
      // Pressed anyway: a disabled control takes no click.
      await home.visibility(card, pressed).click({ force: true });
      await expect(home.visibility(card, pressed), "a disabled choice took the press").not.toBeChecked();

      await page.reload();
      await page.locator("[data-home-screen]").waitFor({ state: "attached" });
      card = await home.openShare();
      await expect(home.visibility(card, pressed), "the press was kept after a reload").not.toBeChecked();
      const after = (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { leaderboardVisibility: true } })).leaderboardVisibility;
      expect(after, "the assistant's press changed the board's visibility").toBe(before);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await ctx.close().catch(() => {});
      await dropClub(mark);
    }
  });
});
