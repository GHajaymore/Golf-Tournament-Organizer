import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page, type TestInfo } from "./coverage";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signInWith, addDays, dayIn } from "./rounds-fixture";
import { directKeyFor } from "../src/lib/domain/messaging";

/**
 * THE TWO SCREENS #1742 CHANGED, SEEN: MESSAGES, AND A ROUND WHOSE ANSWERS ARE CLOSED.
 *
 * #1742 stopped fading text (no `opacity` on the author name, none on the In / Out buttons of a locked round) and the QA gate
 * found it had no spec: nothing put either screen in front of a person. This is the member's side, on the phone (393), in both
 * grounds: a conversation holding a message from another person and one of the member's own (the author's name and the
 * own bubble's time are legible), and the Today card of a week whose sign-up deadline has passed ("Answers closed").
 *
 * It asserts what a person reads (both bubbles, the author's name, the closed line, the buttons disabled) and SAVES the
 * pictures where CI keeps them green or red: `test-results/standard-setup-under-ten-train40-messages-availability/`.
 *
 * Memory: one context, one small fixture club (`zz-msg-avail-phone`), dropped in a `finally`. Light.
 */

const PICTURES = join("test-results", "standard-setup-under-ten-train40-messages-availability");
const GROUNDS = ["light", "dark"] as const;

test.use({ actionTimeout: 15_000 });
test.describe.configure({ timeout: 120_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** One picture per ground of the screen as it is now; the page goes back to light after. */
async function pictures(page: Page, testInfo: TestInfo, what: string) {
  mkdirSync(PICTURES, { recursive: true });
  try {
    for (const ground of GROUNDS) {
      await page.emulateMedia({ colorScheme: ground });
      const name = `${what}-${ground}`;
      const file = join(PICTURES, `${name}.png`);
      await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
      await testInfo.attach(name, { path: file, contentType: "image/png" });
    }
  } finally {
    await page.emulateMedia({ colorScheme: "light" });
  }
}

test("a member sees a conversation and a week whose answers are closed, in both grounds", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the pictures are the phone's (393)");
  const errors: string[] = [];
  const club = await makeClub("zz-msg-avail-phone");
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
  try {
    const today = dayIn("");
    const { event, stages, players } = await makeEvent(club, "Thursday League", {
      status: "live",
      stages: [
        { playedOn: addDays(today, 7), format: "Stroke Play" },
        { playedOn: addDays(today, 14), format: "Stroke Play" },
      ],
      players: 4,
      event: { attendanceMode: "opt-out" },
    });
    // Round 1's sign-up closed yesterday: the card reads "Answers closed" and its buttons are off.
    await prisma.stage.update({ where: { id: stages[0].id }, data: { optDeadline: addDays(today, -1) } });
    const member = players[0];
    const memberKey = member.email.toLowerCase();
    const secretaryKey = `${club.mark}-secretary@example.invalid`;
    const thread = await prisma.thread.create({
      data: {
        organizationId: club.orgId,
        eventId: event.id,
        scopeKey: `direct:${directKeyFor([memberKey, secretaryKey])}`,
        createdByKey: secretaryKey,
        createdByName: "Rowan Secretary",
        participants: { create: [{ whoKey: memberKey }, { whoKey: secretaryKey }] },
      },
    });
    const earlier = new Date(Date.now() - 60 * 60 * 1000);
    await prisma.message.create({ data: { threadId: thread.id, authorKey: secretaryKey, authorName: "Rowan Secretary", body: "Tee times move back ten minutes on Thursday.", createdAt: earlier } });
    await prisma.message.create({ data: { threadId: thread.id, authorKey: memberKey, authorName: member.name, body: "Thanks, 8:10 is fine for me." } });
    await prisma.thread.update({ where: { id: thread.id }, data: { lastMessageAt: new Date() } });

    const { session } = await memberSession(event.id, member.email, member.name);
    await signInWith(ctx, baseURL!, session, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "member");

    // ── Messages: another person's message and the member's own ──
    await page.goto(`/me/messages?bust=${Date.now()}`);
    expect(new URL(page.url()).pathname, "the member was sent away from Messages: not signed in?").toBe("/me/messages");
    const gotIt = page.getByRole("button", { name: "Got it" });
    if (await gotIt.count()) await gotIt.click();
    const row = page.getByRole("button").filter({ hasText: "Thanks, 8:10 is fine for me." }).first();
    await expect(row, "the conversation is not in the member's list").toBeVisible({ timeout: 20_000 });
    await live(row, "the conversation row");
    await row.click();
    const theirs = page.locator("[data-authored]").filter({ hasText: "Tee times move back ten minutes on Thursday." });
    const own = page.locator("[data-authored]").filter({ hasText: "Thanks, 8:10 is fine for me." });
    await expect(theirs, "the other person's message is not drawn").toBeVisible({ timeout: 20_000 });
    await expect(own, "the member's own message is not drawn").toBeVisible();
    await expect(page.getByText("Rowan Secretary").first(), "the author's name is not shown on the other person's message").toBeVisible();
    await pictures(page, testInfo, "messages");

    // ── Today: the week whose answers are closed ──
    await page.goto(`/me?bust=${Date.now()}`);
    expect(new URL(page.url()).pathname, "the member was sent away from Today").toBe("/me");
    const card = page.getByRole("region", { name: "Your availability" });
    await expect(card.getByText("Answers closed — ask the organizer"), "a closed week does not say so").toBeVisible({ timeout: 20_000 });
    for (const name of [/I.m playing/, /Can.t make it/]) {
      const button = card.getByRole("button", { name }).first();
      if ((await button.count()) > 0) await expect(button, `${String(name)} is pressable in a closed week`).toBeDisabled();
    }
    await card.scrollIntoViewIfNeeded();
    await pictures(page, testInfo, "round-availability-locked");

    expect(errors, "the page logged errors").toEqual([]);
  } finally {
    await ctx.close();
    await dropClub("zz-msg-avail-phone");
  }
});
