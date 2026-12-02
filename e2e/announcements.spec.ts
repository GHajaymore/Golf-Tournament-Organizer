import { test, expect, closeAll, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { consoleUrl } from "../src/lib/console-url";
import * as messages from "./console/messages";

/**
 * A NOTICE: POSTED, PINNED ABOVE THE ROUND, UNPINNED, AND TAKEN DOWN.
 *
 * "Frost delay — first tee moved to 9:30" is the message a committee most
 * needs every player to see, and pinning is how it says so: the Announcements
 * screen promises that a pinned post sits at the top of every player's Today.
 * `messages.spec` walks posting and reading. Pinning and deleting —
 * `toggleAnnouncementPin`, `removeAnnouncement` — were performed by no browser
 * test (round 1 on the frozen app, 2026-10-13), so nothing had ever checked
 * the promise from the player's side.
 *
 * WHERE a notice sits is the whole of what pinning means, so that is what is
 * read: on a player's Today, is the notice above their card or below it.
 *
 *   a notice with no title           → refused in words, nothing posted (control)
 *   posted, not pinned               → on the player's Today, BELOW their card
 *   pinned                           → ABOVE their card
 *   unpinned                         → below it again
 *   deleted                          → asked first; then gone from the player's Today
 *
 * WHAT IT CANNOT SEE: a push notification about it. That needs a real phone.
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const PLAYER = join(process.cwd(), ".e2e", "player.json");
const MARK = "zz-notice";
const TITLE = `${MARK} Frost delay`;
const prisma = new PrismaClient();
const sweep = () => prisma.announcement.deleteMany({ where: { eventId: data.eventId, title: { startsWith: MARK } } });
test.afterAll(async () => {
  await sweep();
  await prisma.$disconnect();
});
const notice = () => prisma.announcement.findFirst({ where: { eventId: data.eventId, title: TITLE } });

/** Where the notice is on a player's Today, against their card: "above", "below", or "absent". */
async function onToday(page: Page): Promise<"above" | "below" | "absent"> {
  await page.goto(`/me?bust=${Date.now()}`);
  await expect(page.locator("main").getByText(/your card/i).first(), "the player's Today has not drawn its card").toBeVisible({ timeout: 20_000 });
  const more = page.locator("summary", { hasText: /^More:/ });
  if (await more.count()) await more.first().click();
  // A notice this player has already read is folded into "N earlier messages": still there, one tap away.
  const earlier = page.locator("summary", { hasText: /earlier messages?$/ });
  if (await earlier.count()) await earlier.first().click();
  const text = await page.locator("main").innerText();
  const at = text.indexOf(TITLE);
  if (at < 0) return "absent";
  const card = text.search(/your card/i);
  expect(card, `the player's Today has no card to be above or below:\n${text.slice(0, 400)}`).toBeGreaterThanOrEqual(0);
  return at < card ? "above" : "below";
}

test("a notice is posted, pinned above a player's round, unpinned and deleted — and the player's Today follows", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  const device = testInfo.project.use;
  await sweep();
  const organizer = await browser.newContext({ ...device, baseURL, storageState: ORGANIZER });
  const member = await browser.newContext({ ...device, baseURL, storageState: PLAYER });
  try {
    const desk = await organizer.newPage();
    const phone = await member.newPage();
    watchPageErrors(desk, errors);
    watchPageErrors(phone, errors);
    const board = async (ready: ReturnType<typeof desk.locator>) => {
      await desk.goto(`/announcements?bust=${Date.now()}`);
      await expect(ready, "Announcements has not drawn the control the next step uses").toBeVisible({ timeout: 20_000 });
    };

    // ── no title: nothing is posted ─────────────────────────────────────────
    await board(desk.getByLabel("Message (optional)"));
    const before = await prisma.announcement.count({ where: { eventId: data.eventId } });
    await desk.getByLabel("Message (optional)").fill("First tee moved to 9:30.");
    await desk.getByRole("button", { name: "Post", exact: true }).click();
    await expect(desk.locator("#announcement-refusal"), "a notice with no title is not refused in words").toBeVisible();
    expect(await prisma.announcement.count({ where: { eventId: data.eventId } }), "CONTROL: a notice with no title was posted").toBe(before);

    // ── a title past 120 characters: refused in words, the words kept, nothing posted (B153) ──
    // Written without a local Playwright run (none on the desktop); the round's CI is its first run.
    const longTitle = `${MARK} ${"x".repeat(121 - MARK.length - 1)}`;
    expect(longTitle).toHaveLength(121);
    await desk.getByLabel("Title").fill(longTitle);
    await desk.getByRole("button", { name: "Post", exact: true }).click();
    await expect(
      desk.locator("#announcement-refusal"),
      "a title of 121 characters is not refused in words",
    ).toHaveText("The title is at most 120 characters; this one is 121. Move the detail into the message.");
    await expect(desk.getByLabel("Title"), "the refused title was wiped").toHaveValue(longTitle);
    await expect(desk.getByText("Posted", { exact: true }), "Posted is said beside a refusal").toHaveCount(0);
    await expect(desk.getByText(longTitle, { exact: true }), "the refused notice is in the list").toHaveCount(0);
    expect(await prisma.announcement.count({ where: { eventId: data.eventId } }), "CONTROL: a 121-character title was posted").toBe(before);

    // ── posted, not pinned: below the card ──────────────────────────────────
    await desk.getByLabel("Title").fill(TITLE);
    await desk.getByRole("button", { name: "Post", exact: true }).click();
    await expect.poll(notice, { timeout: 20_000, message: "the notice was not stored" }).not.toBeNull();
    expect(await notice()).toMatchObject({ title: TITLE, body: "First tee moved to 9:30.", pinned: false });
    expect(await onToday(phone), "a notice that is not pinned is not under the player's round").toBe("below");

    // ── pinned: above it ────────────────────────────────────────────────────
    await board(desk.getByRole("button", { name: `Pin “${TITLE}”` }));
    await desk.getByRole("button", { name: `Pin “${TITLE}”` }).click();
    await expect.poll(async () => (await notice())?.pinned, { timeout: 20_000, message: "the pin was not stored" }).toBe(true);
    expect(await onToday(phone), "a pinned notice is not above the player's round, which is what pinning promises").toBe("above");

    // ── unpinned: below again ───────────────────────────────────────────────
    await board(desk.getByRole("button", { name: `Unpin “${TITLE}”` }));
    await desk.getByRole("button", { name: `Unpin “${TITLE}”` }).click();
    await expect.poll(async () => (await notice())?.pinned, { timeout: 20_000, message: "the unpin was not stored" }).toBe(false);
    expect(await onToday(phone), "an unpinned notice stayed above the round").toBe("below");

    // ── deleted: asked first ────────────────────────────────────────────────
    await board(desk.getByRole("button", { name: `Delete “${TITLE}”` }));
    await desk.getByRole("button", { name: `Delete “${TITLE}”` }).click();
    expect(await notice(), "one press deleted a notice without asking").not.toBeNull();
    await desk.getByRole("button", { name: "Delete it" }).click();
    await expect.poll(notice, { timeout: 20_000, message: "the notice was not deleted" }).toBeNull();
    expect(await onToday(phone), "a deleted notice is still on a player's Today").toBe("absent");

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(organizer, member);
  }
});

/**
 * THE SAME NOTICES ON MESSAGES' ANNOUNCEMENTS TAB (R13), while the redesign is only previewed (`?stepper=1&build=1`).
 *
 * Announcements stop being a screen of their own: staff post, pin and take a notice down on a tab of Messages, and the old
 * address still opens and says where they are. Every step PRESSES something and then looks again after a load, and the
 * ADDRESS is asserted after each tab press: R11's gate caught a press that kept the screen but dropped the view and the preview.
 *
 *   Announcements tab pressed   the address holds tab=announcements AND stepper=1&build=1; the tab is the current one
 *   Post, no title              refused beside Post, and no "Saved"/"Posted" beside the refusal (control)
 *   Post, with a title          listed after a reload; the address still holds the tab
 *   Pin                         Unpin after a reload; the player's Today has it above their card
 *   Delete, asked first         gone after a reload, and gone from the player's Today
 *   Conversations pressed       /messages with the preview kept, and the thread list drawn; Announcements again
 *   the old door                /announcements answers 200, says where, and its link lands on the tab with the preview
 *   the menu                    Messages is in it, and Announcements is not
 *   a player's OWN session      no Announcements tab and no Post (the staff side asserts both VISIBLE above)
 *   at 320px                    the tab, Title, Post and a notice's Unpin and Delete fit
 */
test.describe("@redesign messages: a notice on the Messages tab", () => {
  test("a notice is posted, pinned and taken down on the Announcements tab, and a player is never offered the tab", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const device = testInfo.project.use;
    await sweep();
    const organizer = await browser.newContext({ ...device, baseURL, storageState: ORGANIZER });
    const member = await browser.newContext({ ...device, baseURL, storageState: PLAYER });
    try {
      const desk = await organizer.newPage();
      const phone = await member.newPage();
      watchPageErrors(desk, errors);
      watchPageErrors(phone, errors);

      // ── the tab is pressed, and the address keeps the tab AND the preview ──────────────────────────
      let screen = await messages.open(desk);
      const announcements = messages.tab(desk, "Announcements");
      await expect(announcements, "STAFF SIDE of the control: the staff's Messages has no Announcements tab").toBeVisible();
      await expect(messages.tab(desk, "Conversations")).toHaveAttribute("aria-current", "page");
      await announcements.click();
      await messages.expectAt(desk, "announcements", "pressing Announcements");
      await expect(messages.tab(desk, "Announcements"), "the Announcements tab is not marked as the current one").toHaveAttribute("aria-current", "page");
      const post = screen.getByRole("button", { name: "Post", exact: true });
      await expect(post, "STAFF SIDE of the control: the staff's Announcements tab has no Post button").toBeVisible();

      // ── no title: refused beside Post, and never "Saved" beside the refusal (#1270) ─────────────────
      const before = await prisma.announcement.count({ where: { eventId: data.eventId } });
      await screen.getByLabel("Message (optional)").fill("First tee moved to 9:30.");
      await post.click();
      await expect(screen.locator("#announcement-refusal"), "a notice with no title is not refused in words").toBeVisible();
      await expect(screen.getByText(/^(Saved|Posted)/), "'Saved' is said beside a refusal").toHaveCount(0);
      expect(await prisma.announcement.count({ where: { eventId: data.eventId } }), "CONTROL: a notice with no title was posted").toBe(before);

      // ── a title: posted, and listed after a reload, on the same tab ───────────────────────────────
      await screen.getByLabel("Title").fill(TITLE);
      await post.click();
      await expect.poll(notice, { timeout: 20_000, message: "the notice was not stored" }).not.toBeNull();
      await expect(screen.getByText(TITLE, { exact: true }), "the notice is not listed at once, before any reload").toBeVisible();
      await desk.reload();
      screen = messages.region(desk);
      await expect(screen.getByText(TITLE, { exact: true }), "the notice is not listed after a reload").toBeVisible();
      await messages.expectAt(desk, "announcements", "after posting and reloading");

      // ── pinned: Unpin after a reload, and above the player's card ──────────────────────────────────
      await screen.getByRole("button", { name: `Pin “${TITLE}”` }).click();
      await expect.poll(async () => (await notice())?.pinned, { timeout: 20_000, message: "the pin was not stored" }).toBe(true);
      await desk.reload();
      await expect(messages.region(desk).getByRole("button", { name: `Unpin “${TITLE}”` }), "the notice is not shown as pinned after a reload").toBeVisible();
      expect(await onToday(phone), "a pinned notice is not above the player's round").toBe("above");

      // ── 320px: the tab, Title, Post, and a notice's Unpin and Delete ───────────────────────────────
      screen = messages.region(desk);
      await messages.expectFitsAt320(desk, "the Messages Announcements tab", [
        messages.tab(desk, "Announcements"),
        screen.getByLabel("Title"),
        screen.getByRole("button", { name: "Post", exact: true }),
        screen.getByRole("button", { name: `Unpin “${TITLE}”` }),
        screen.getByRole("button", { name: `Delete “${TITLE}”` }),
      ]);

      // ── taken down: asked first, then gone after a reload and from the player's Today ───────────────
      screen = messages.region(desk);
      await screen.getByRole("button", { name: `Delete “${TITLE}”` }).click();
      expect(await notice(), "one press deleted a notice without asking").not.toBeNull();
      await screen.getByRole("button", { name: "Delete it" }).click();
      await expect.poll(notice, { timeout: 20_000, message: "the notice was not deleted" }).toBeNull();
      await desk.reload();
      await expect(messages.region(desk).getByLabel("Title"), "the Announcements tab has not drawn its compose form after the reload").toBeVisible();
      await expect(messages.region(desk).getByText(TITLE, { exact: true }), "a deleted notice is still listed after a reload").toHaveCount(0);
      expect(await onToday(phone), "a deleted notice is still on a player's Today").toBe("absent");

      // ── Conversations is pressed and the preview is kept; Announcements again ───────────────────────
      await messages.tab(desk, "Conversations").click();
      await messages.expectAt(desk, null, "pressing Conversations");
      await expect(messages.tab(desk, "Conversations")).toHaveAttribute("aria-current", "page");
      await expect(messages.region(desk).getByRole("button", { name: "New message" }), "the thread list is not drawn on Conversations").toBeVisible();
      await messages.tab(desk, "Announcements").click();
      await messages.expectAt(desk, "announcements", "pressing Announcements again");

      // ── the old door answers 200, says where the notices are, and its link lands on the tab ────────
      const door = await desk.goto(consoleUrl("/announcements", "build"));
      expect(door?.status(), "the old Announcements address stopped opening").toBe(200);
      await expect(desk.getByRole("heading", { level: 1, name: "Announcements" })).toBeVisible();
      await desk.getByRole("link", { name: "Messages, on the Announcements tab" }).click();
      await messages.expectAt(desk, "announcements", "following the old door's link");
      await messages.region(desk).waitFor({ state: "visible" });

      // ── the menu has Messages and no Announcements entry ───────────────────────────────────────────
      const menu = await messages.openMenu(desk);
      await expect(menu.getByRole("link", { name: "Messages", exact: true }), "the menu has no Messages").toBeVisible();
      await expect(menu.getByRole("link", { name: "Announcements", exact: true }), "the build-mode menu still lists Announcements").toHaveCount(0);

      // ── a player's OWN session: no tab, no Post, and the player's own view is drawn ─────────────────
      await phone.goto(consoleUrl("/messages?tab=announcements", "build"));
      await messages.region(phone).waitFor({ state: "visible" });
      expect(new URL(phone.url()).pathname, "a player asking for the Announcements tab was not left on Messages").toBe("/messages");
      await expect(phone.getByRole("heading", { level: 1, name: "Messages" }), "the player's own Messages is not drawn").toBeVisible();
      await expect(messages.tab(phone, "Announcements"), "a player was offered the Announcements tab").toHaveCount(0);
      await expect(messages.region(phone).getByRole("button", { name: "Post", exact: true }), "a player was offered Post").toHaveCount(0);
      await expect(messages.region(phone).getByLabel("Title"), "a player was offered the notice form").toHaveCount(0);

      expect(errors, "a screen threw").toEqual([]);
    } finally {
      await closeAll(organizer, member);
    }
  });
});
