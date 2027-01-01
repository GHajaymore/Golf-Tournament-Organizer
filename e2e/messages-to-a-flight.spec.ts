import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, centre, saidBeside } from "./rounds-fixture";
import * as messages from "./console/messages";
import { live } from "./live";
import { overflowing } from "./overflow";

/**
 * THE SECRETARY WRITES TO ONE FLIGHT SHE IS NOT IN — once in the app, once
 * "also as a text" — and the flight is told, and the other flight is not.
 *
 * `broadcastToScope` and `broadcastWithText` were performed by no browser test
 * (the reach baseline, 2026-10-21). A secretary who does not play is in no
 * flight, so the ordinary send is refused her and the screen sends it as a
 * broadcast — which is the path every non-playing secretary takes:
 *
 *   to Flight A      kept as a conversation of Flight A, under her name; a member
 *                    of Flight A is shown it, a member of Flight B is not
 *   too long         a message past the limit is refused beside Send, and
 *                    nothing is kept
 *   to Flight B,     the estimate is shown BEFORE the send; nobody in this club
 *   also as a text   has agreed to texts, so Send + text texts NOBODY (no
 *                    delivery is queued or sent — a test must never send a real
 *                    text) and the message is still kept for Flight B in the app
 *
 * WHAT IT CANNOT SEE: a text actually going out. That needs the provider, which
 * costs money per message; `messaging.audit.test.ts` holds the fan-out with the
 * provider stubbed.
 */

const WALKED = ["desktop", "phone"];
const markFor = (project: string) => `zz-maf-${project}`;

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-maf-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function inbox(page: Page, path: string) {
  await page.goto(`${path}?bust=${Date.now()}`);
  await expect(page).toHaveURL((u) => u.pathname === path);
  await expect(page.locator("main, h1, h2").first()).toBeVisible();
  expect(new URL(page.url()).pathname, `${path} was not opened — not signed in?`).toBe(path);
  const gotIt = page.getByRole("button", { name: "Got it" });
  if (await gotIt.count()) await gotIt.click();
}

const bubble = (page: Page, text: string) => page.locator("[data-authored]").filter({ hasText: text });
const row = (page: Page, text: string) => page.getByRole("button").filter({ hasText: text });

test("the secretary writes to a flight she is not in, in the app and as a text; only that flight is told", async ({ page, context, baseURL, browser }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor(testInfo.project.name);
  const club = await makeClub(mark);
  const stamp = Date.now().toString(36);
  const TO_A = `Flight A tees off from the 10th tomorrow (${stamp})`;
  const TO_B = `Flight B: buggies are on the main car park (${stamp})`;
  const ctxA = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  const ctxB = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  try {
    const { event, players, flights } = await makeEvent(club, "Autumn Fourball", { status: "live", stages: [{}], players: 4, flights: 2 });
    const [inA, inB] = [players[0], players[2]];
    const sessA = await memberSession(event.id, inA.email, inA.name);
    const sessB = await memberSession(event.id, inB.email, inB.name);
    await signIn(context, baseURL!, club, event.id);
    await signInWith(ctxA, baseURL!, sessA.session, event.id);
    await signInWith(ctxB, baseURL!, sessB.session, event.id);
    const memberA = await ctxA.newPage();
    const memberB = await ctxB.newPage();
    watchPageErrors(memberA, errors, "Flight A member");
    watchPageErrors(memberB, errors, "Flight B member");
    const threads = (groupId: string) =>
      prisma.thread.findMany({ where: { eventId: event.id, scopeKey: `flight:${groupId}` }, include: { messages: true } });

    const compose = async (flightName: string) => {
      await inbox(page, "/messages");
      await page.getByRole("button", { name: "New message" }).click();
      const group = page.getByLabel("Send to a group");
      const value = await group.locator("option", { hasText: flightName }).first().getAttribute("value");
      expect(value, `${flightName} is not somewhere the secretary can write to`).toBeTruthy();
      await group.selectOption(value!);
      return page.getByPlaceholder("Message…");
    };

    // ── too long: refused beside Send, nothing kept ──
    let body = await compose("Flight A");
    await body.fill("A".repeat(4001));
    const send = page.getByRole("button", { name: "Send", exact: true });
    await centre(send);
    await send.click();
    const refused = page.getByText("Keep it under 4000 characters.", { exact: true });
    await expect(refused, "a message past the limit was not refused in words").toBeVisible();
    await saidBeside(refused, send, "a message past the limit");
    expect(await threads(flights[0].id), "a refused message was kept").toHaveLength(0);

    // ── to Flight A, in the app ──
    await body.fill(TO_A);
    await send.click();
    await expect(bubble(page, TO_A), "the secretary is not put in the conversation she started").toBeVisible({ timeout: 20_000 });
    const keptA = await threads(flights[0].id);
    expect(keptA, "the message is not kept as Flight A's conversation").toHaveLength(1);
    expect(keptA[0].messages.map((m) => [m.body, m.authorName]), "the message is not under the secretary's name").toEqual([[TO_A, "Rowan Secretary"]]);

    await inbox(memberA, "/me/messages");
    await expect(row(memberA, TO_A), "a member of Flight A was not shown the message to Flight A").toHaveCount(1, { timeout: 20_000 });
    await inbox(memberB, "/me/messages");
    await expect(memberB.getByRole("heading", { level: 1, name: "Messages", exact: true }), "Flight B's member's inbox has not drawn").toBeVisible();
    await expect(row(memberB, TO_A), "a member of Flight B was shown the message to Flight A").toHaveCount(0);

    // ── to Flight B, also as a text: the estimate first, and nobody texted ──
    expect(
      await prisma.member.count({ where: { organizationId: club.orgId, smsOptIn: true } }),
      "somebody in this club has agreed to texts — this test must not send one",
    ).toBe(0);
    body = await compose("Flight B");
    await body.fill(TO_B);
    const alsoText = page.getByRole("checkbox", { name: /Also send this as a text/ });
    await expect(alsoText, "a flight is not offered as somewhere a text can go").toBeVisible();
    await alsoText.check();
    await expect(
      page.getByText(/Nobody has agreed to texts yet|Text messages aren.t set up|Text alerts aren.t switched on yet/).first(),
      "ticking the box said nothing about what a text would do",
    ).toBeVisible({ timeout: 20_000 });
    const sendText = page.getByRole("button", { name: "Send + text", exact: true });
    await centre(sendText);
    await sendText.click();
    await expect(bubble(page, TO_B)).toBeVisible({ timeout: 20_000 });
    const keptB = await threads(flights[1].id);
    expect(keptB.flatMap((t) => t.messages.map((m) => m.body)), "the message to Flight B is not kept for Flight B").toEqual([TO_B]);
    expect(
      await prisma.smsDelivery.count({ where: { organizationId: club.orgId, status: { in: ["queued", "sent", "failed"] } } }),
      "a text was queued or sent to somebody who never agreed to texts",
    ).toBe(0);

    await inbox(memberB, "/me/messages");
    await expect(row(memberB, TO_B), "a member of Flight B was not shown the message to Flight B").toHaveCount(1, { timeout: 20_000 });
    await inbox(memberA, "/me/messages");
    await expect(row(memberA, TO_A), "Flight A's own inbox did not draw the message it was sent first").toHaveCount(1, { timeout: 20_000 });
    await expect(row(memberA, TO_B), "a member of Flight A was shown the message to Flight B").toHaveCount(0);
  } finally {
    await ctxA.close();
    await ctxB.close();
    await prisma.smsDelivery.deleteMany({ where: { organizationId: club.orgId } }).catch(() => {});
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * CONVERSATIONS, UNDER THE TAB STRIP (R13), while the redesign is only previewed (`?stepper=1&build=1`).
 *
 * The default tab of the new Messages must still WRITE once the screen is shown: the secretary opens it on its address,
 * presses New message, chooses Flight A, fills the body and presses Send; after a reload the thread is there; a member
 * of Flight A is shown it on /me/messages and a member of Flight B is not (this file's own checks). The tab strip is
 * pressed too, and the address is asserted where the press was; and at 320px the strip and New message fit.
 */
test.describe("@redesign messages: Conversations with the tab strip", () => {
  test("the secretary writes to Flight A from Messages' Conversations tab; only that flight is told; the strip fits at 320px", async ({ page, context, baseURL, browser }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    test.setTimeout(240_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-maf-r13-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const stamp = Date.now().toString(36);
    const TO_A = `Flight A: range opens at 7 (${stamp})`;
    const ctxA = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    const ctxB = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      const { event, players, flights } = await makeEvent(club, "Autumn Fourball", { status: "live", stages: [{}], players: 4, flights: 2 });
      const [inA, inB] = [players[0], players[2]];
      const sessA = await memberSession(event.id, inA.email, inA.name);
      const sessB = await memberSession(event.id, inB.email, inB.name);
      await signIn(context, baseURL!, club, event.id);
      await signInWith(ctxA, baseURL!, sessA.session, event.id);
      await signInWith(ctxB, baseURL!, sessB.session, event.id);
      const memberA = await ctxA.newPage();
      const memberB = await ctxB.newPage();
      watchPageErrors(memberA, errors, "Flight A member");
      watchPageErrors(memberB, errors, "Flight B member");

      // ── the strip: Conversations is the open tab, and pressing Announcements and back keeps the preview ──
      let screen = await messages.open(page);
      await expect(messages.tab(page, "Conversations")).toHaveAttribute("aria-current", "page");
      await messages.tab(page, "Announcements").click();
      await messages.expectAt(page, "announcements", "pressing Announcements");
      await messages.tab(page, "Conversations").click();
      await messages.expectAt(page, null, "pressing Conversations");
      screen = messages.region(page);

      // ── New message, Flight A, the body, Send ─────────────────────────────────────────────────────
      await screen.getByRole("button", { name: "New message" }).click();
      const group = screen.getByLabel("Send to a group");
      const value = await group.locator("option", { hasText: "Flight A" }).first().getAttribute("value");
      expect(value, "Flight A is not somewhere the secretary can write to").toBeTruthy();
      await group.selectOption(value!);
      await screen.getByPlaceholder("Message…").fill(TO_A);
      await screen.getByRole("button", { name: "Send", exact: true }).click();
      await expect(screen.locator("[data-authored]").filter({ hasText: TO_A }), "the secretary is not put in the conversation she started").toBeVisible({ timeout: 20_000 });

      // ── after a reload the thread is kept, and the preview with it ────────────────────────────────
      await page.reload();
      await messages.region(page).waitFor({ state: "visible" });
      await messages.expectAt(page, null, "after sending and reloading");
      const kept = await prisma.thread.findMany({ where: { eventId: event.id, scopeKey: `flight:${flights[0].id}` }, include: { messages: true } });
      expect(kept.flatMap((t) => t.messages.map((m) => m.body)), "the message is not kept as Flight A's conversation").toEqual([TO_A]);
      await expect(messages.region(page).getByText(TO_A).first(), "the thread is not listed after a reload").toBeVisible();

      // ── a member of Flight A is shown it; a member of Flight B is not ─────────────────────────────
      const inbox = async (who: Page) => {
        await who.goto(`/me/messages?bust=${Date.now()}`);
        expect(new URL(who.url()).pathname, "/me/messages was not opened — not signed in?").toBe("/me/messages");
        const gotIt = who.getByRole("button", { name: "Got it" });
        if (await gotIt.count()) await gotIt.click();
      };
      await inbox(memberA);
      await expect(row(memberA, TO_A), "a member of Flight A was not shown the message to Flight A").toHaveCount(1, { timeout: 20_000 });
      await inbox(memberB);
      await expect(memberB.getByRole("heading", { level: 1, name: "Messages", exact: true }), "Flight B's member's inbox has not drawn").toBeVisible();
      await expect(row(memberB, TO_A), "a member of Flight B was shown the message to Flight A").toHaveCount(0);

      // ── 320px: both tabs and New message fit ──────────────────────────────────────────────────────
      screen = messages.region(page);
      await messages.expectFitsAt320(page, "the Messages Conversations tab", [
        messages.tab(page, "Conversations"),
        messages.tab(page, "Announcements"),
        screen.getByRole("button", { name: "New message" }),
      ]);
    } finally {
      await ctxA.close();
      await ctxB.close();
      await prisma.smsDelivery.deleteMany({ where: { organizationId: club.orgId } }).catch(() => {});
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * NOTHING MOVES UNDER THE THUMB (the Messages room, page 77; the UI/UX Lead's decisions of 1 Jan 2027), while the redesign is only
 * previewed. One Dock holds the room's one filled button, and it stays where it is when a send is refused, when it answers and when
 * there is no signal; the text box of a conversation stays where it is when its message arrives. Then the two the page found by
 * reading: Enter pressed twice sends one message, and words typed for Flight A are not in Flight B's box. Written without a local
 * Playwright run (none on the desktop).
 */
test.describe("@redesign messages: the room's Dock", () => {
  test.use({ serviceWorkers: "block" });
  test("Send stays under the thumb through a refusal, an answer and a lost signal; two Enters send once; each flight has its own words", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-maf-dock-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const { event, flights } = await makeEvent(club, "Winter Foursomes", { status: "live", stages: [{}], players: 4, flights: 2 });
      await signIn(context, baseURL!, club, event.id);
      const kept = async (flight: number) =>
        (await prisma.message.findMany({ where: { thread: { eventId: event.id, scopeKey: `flight:${flights[flight].id}` } }, orderBy: { createdAt: "asc" } })).map((m) => m.body);

      const screen = await messages.open(page);
      const newMessage = screen.getByRole("button", { name: "New message", exact: true });
      const send = screen.getByRole("button", { name: "Send", exact: true });
      const box = screen.getByPlaceholder("Message…");
      const bubbles = (text: string) => screen.locator("[data-authored]").filter({ hasText: text });
      // From the foot of the window, where the thumb is: the iPhone's engine here draws its scrollbars beside the page, which lifts all of it, tabs
      // and all, by 10px (1 Jan 2027, the picture of the run); a phone lays them over it.
      const top = async (of: typeof send) => Math.round((await of.boundingBox())!.y - (await page.evaluate(() => document.documentElement.clientHeight)));
      const staysAt = (of: typeof send, was: number, what: string) =>
        expect.poll(async () => Math.abs((await top(of)) - was), { message: `${what}: it moved from ${-was}px over the foot of the window` }).toBeLessThanOrEqual(1);
      const writeTo = async (flight: string, words: string) => {
        await newMessage.click();
        const group = screen.getByLabel("Send to a group");
        const value = await group.locator("option", { hasText: flight }).first().getAttribute("value");
        expect(value, `${flight} is not somewhere the secretary can write to`).toBeTruthy();
        await group.selectOption(value!);
        await box.fill(words);
      };

      // ── refused: said over Send, and Send has not moved ──
      await live(newMessage);
      await writeTo("Flight A", "A".repeat(4001));
      const inComposer = await top(send);
      await send.click();
      await expect(screen.getByText("Keep it under 4000 characters.", { exact: true })).toBeVisible({ timeout: 20_000 });
      await staysAt(send, inComposer, "Send, under a refusal");
      expect(await kept(0), "a refused message was kept").toEqual([]);

      // ── sent: its conversation is open, and the press there is Send, drawn off until there are words ──
      await box.fill("zz first tee at 8");
      await send.click();
      await expect(bubbles("zz first tee at 8")).toBeVisible({ timeout: 20_000 });
      await expect(newMessage).toHaveCount(0);
      await expect(send).toHaveAttribute("aria-disabled", "true");
      await expect(screen.locator(".c-primary"), "more than one filled button in the room").toHaveCount(1);

      // ── Enter twice: one message, and neither the box nor Send has moved ──
      await box.fill("zz tee moved");
      const [boxAt, sendAt] = [await top(box), await top(send)];
      await box.press("Enter");
      await box.press("Enter");
      await expect(bubbles("zz tee moved")).toBeVisible({ timeout: 20_000 });
      await expect(box).toHaveValue("");
      await staysAt(box, boxAt, "the text box, when its message arrives");
      await staysAt(send, sendAt, "Send, when its message arrives");
      expect(await kept(0)).toEqual(["zz first tee at 8", "zz tee moved"]);

      // ── no signal: Not sent, the words kept; the same press sends them once it is back ──
      await box.fill("zz bring an umbrella");
      await context.setOffline(true);
      await send.click();
      await expect(
        screen.getByText("Not sent, because there is no signal. What you entered is still on this screen. Press it again when the signal is back.", { exact: true }),
      ).toBeVisible({ timeout: 20_000 });
      await expect(box, "the words were lost with the signal").toHaveValue("zz bring an umbrella");
      await staysAt(send, sendAt, "Send, with no signal");
      await context.setOffline(false);
      await send.click();
      await expect(bubbles("zz bring an umbrella")).toBeVisible({ timeout: 20_000 });
      expect(await kept(0)).toEqual(["zz first tee at 8", "zz tee moved", "zz bring an umbrella"]);

      // ── the smallest phone, with the conversation open ──
      const size = page.viewportSize();
      await page.setViewportSize({ width: 320, height: 568 });
      await expect(send).toBeInViewport();
      expect(await overflowing(page), "something runs past the edge at 320px").toEqual([]);
      if (size) await page.setViewportSize(size);

      // ── words for Flight A, then Flight B's conversation: its box is empty, and A's words are still A's ──
      await box.fill("zz for A");
      await screen.getByRole("button", { name: "Back" }).click();
      await writeTo("Flight B", "zz B tees at 9");
      await send.click();
      await expect(bubbles("zz B tees at 9")).toBeVisible({ timeout: 20_000 });
      await expect(box, "Flight A's words stand in Flight B's box").toHaveValue("");
      await screen.getByRole("button", { name: "Back" }).click();
      await screen.getByRole("button", { name: /^Flight A/ }).click();
      await expect(bubbles("zz bring an umbrella")).toBeVisible({ timeout: 20_000 });
      await expect(box).toHaveValue("zz for A");
      expect(await kept(1)).toEqual(["zz B tees at 9"]);

      // ── loaded again: what was sent is in the list, and words never sent are gone with the page they were typed on ──
      await page.reload();
      const flightA = screen.getByRole("button", { name: /^Flight A/ });
      await expect(flightA).toContainText("zz bring an umbrella");
      await live(flightA);
      await flightA.click();
      await expect(bubbles("zz bring an umbrella")).toBeVisible({ timeout: 20_000 });
      await expect(box).toHaveValue("");
    } finally {
      await context.setOffline(false);
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
