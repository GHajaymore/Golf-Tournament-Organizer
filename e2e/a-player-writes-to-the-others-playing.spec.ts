import { test, expect, type Browser, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signInWith, dayIn, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * A PLAYER WRITES TO THE OTHERS PLAYING (Golf Product Lead, 1 Jan 2027).
 *
 * In Messages a player with a confirmed entry is offered the other confirmed players, and writes to one. Somebody whose
 * entry is waiting for approval is offered nobody: they have their own line to the organizer, and the page says so once.
 *
 * Pressed as the two people who would, on a phone each:
 *
 *   the player   opens Messages, presses New message, is offered the other player and not the one who is waiting,
 *                and writes to him (the control: the list and the press still work)
 *   the one waiting   opens Messages, reads the sentence once, is drawn no list of people, presses Message the
 *                organizer and writes; and the player's own request, sent again from this phone, is refused in words
 *
 * Read back from the database at each step. Actions pressed: startDirectThread (as the player, and as the one
 * waiting), sendMessage (the one waiting, to the organizer).
 *
 * Fixture facts are read from the fixture. Service workers are blocked in both contexts. Memory: two browser
 * contexts, one page each, about 400 MB. One project: a conversation is not a layout.
 *
 * NOT RUN ON THE DESKTOP WHERE IT WAS WRITTEN (no browsers there): written against the markup in MessagesClient.tsx
 * and the two Messages pages; CI runs it.
 */

const ZONE = "UTC";
const MARK = "zz-writes-field-spec";
const WAITING = "Cal Thistlewick";
const WAITING_EMAIL = `${MARK}-waiting@example.invalid`;
const SENTENCE = "You can write to other players once your entry is confirmed. You can message the organizer now.";
const STAMP = Date.now().toString(36);
const TO_A_PLAYER = `zz Nine holes on Friday? (${STAMP})`;
const TO_THE_ORGANIZER = `zz Am I in for Saturday? (${STAMP})`;

async function phone(browser: Browser, testInfo: TestInfo, baseURL: string, session: string, eventId: string) {
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  await signInWith(context, baseURL, session, eventId);
  return context;
}

/** Messages in the player's app, drawn, with the one-time notice about data rates put away if it is up. */
async function inbox(page: Page) {
  await page.goto(`/me/messages?bust=${Date.now()}`);
  const main = page.locator("main");
  await expect(main.getByRole("button", { name: "New message" }), "Messages has not drawn New message").toBeEnabled({ timeout: 30_000 });
  expect(new URL(page.url()).pathname, "Messages was not opened").toBe("/me/messages");
  const gotIt = page.getByRole("button", { name: "Got it" });
  if (await gotIt.count()) await gotIt.click();
  return main;
}

test.describe("a player writes to the others playing", () => {
  let club: Club;
  let eventId = "";
  let player = { id: "", name: "", email: "" };
  let other = { id: "", name: "", email: "" };
  let waitingId = "";
  let playerSession = "";
  let waitingSession = "";

  test.beforeAll(async ({}, testInfo) => {
    if (testInfo.project.name !== "phone") return;
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Winter Medal", { status: "live", stages: [{ playedOn: dayIn(ZONE) }], players: 2 });
    eventId = made.event.id;
    [player, other] = made.players.map((p) => ({ id: p.id, name: p.name, email: p.email }));
    waitingId = (await prisma.player.create({ data: { eventId, name: WAITING, email: WAITING_EMAIL, handicap: 18.4, seed: 3, status: "pending" } })).id;
    playerSession = (await memberSession(eventId, player.email, player.name)).session;
    waitingSession = (await memberSession(eventId, WAITING_EMAIL, WAITING)).session;
  });
  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== "phone") return;
    try {
      await dropClub(MARK);
    } finally {
      await prisma.$disconnect();
    }
  });

  test("a confirmed player writes to another; somebody waiting for approval has the organizer, no list, and a request of their own is refused in words", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "one project: a conversation is not a layout");
    test.setTimeout(240_000);
    const errors: string[] = [];
    const hers = await phone(browser, testInfo, baseURL!, playerSession, eventId);
    const his = await phone(browser, testInfo, baseURL!, waitingSession, eventId);
    try {
      const she = await hers.newPage();
      const he = await his.newPage();
      watchPageErrors(she, errors, "player");
      watchPageErrors(he, errors, "waiting");

      /** What her phone sent when she wrote to the other player: sent again below, from his. */
      let request = { headers: {} as Record<string, string>, body: "" };

      await test.step("CONTROL: the player is offered the other player, not the one waiting, and writes to him", async () => {
        const main = await inbox(she);
        await main.getByRole("button", { name: "New message" }).click();
        const one = main.getByLabel("…or send to one person");
        await expect(one, "a player in the field is drawn no list of people").toBeVisible({ timeout: 20_000 });
        await expect(one.locator("option", { hasText: other.name }), "the other player is not somebody she can write to").toHaveCount(1);
        await expect(one.locator("option", { hasText: WAITING }), "somebody whose entry is not confirmed is on a player's list").toHaveCount(0);
        const value = await one.locator("option", { hasText: other.name }).getAttribute("value");
        expect(value, "the list does not name the other player by his entry").toBe(other.id);
        // New message was heard, so the page is live: the choice stays.
        await one.selectOption(other.id);
        await main.getByPlaceholder("Message…").fill(TO_A_PLAYER);
        const sent = she.waitForRequest((r) => r.method() === "POST" && "next-action" in r.headers() && (r.postData() ?? "").includes(other.id), { timeout: 30_000 });
        await main.getByRole("button", { name: "Send", exact: true }).click();
        const asked = await sent;
        const answer = await asked.response();
        expect(await answer?.finished(), "the club's answer to her message did not arrive whole").toBeNull();
        const all = asked.headers();
        request = {
          headers: Object.fromEntries(["next-action", "next-router-state-tree", "content-type", "accept"].filter((h) => all[h]).map((h) => [h, all[h]])),
          body: asked.postData() ?? "",
        };
        await expect(she.locator("[data-authored]").filter({ hasText: TO_A_PLAYER }), "she is not shown what she wrote").toBeVisible({ timeout: 20_000 });
        await expect
          .poll(async () => (await prisma.message.findFirst({ where: { body: TO_A_PLAYER }, select: { authorKey: true } }))?.authorKey ?? "", { timeout: 20_000 })
          .toBe(player.email);
      });

      await test.step("the one waiting reads the sentence once, and is drawn no list of people", async () => {
        const main = await inbox(he);
        await expect(main.getByText(SENTENCE, { exact: true }), "the page does not say who he can write to, once").toHaveCount(1);
        await expect(main.getByRole("button", { name: /^Message the organi[sz]er$/ }), "he has no line to the organizer").toBeVisible();
        await main.getByRole("button", { name: "New message" }).click();
        const group = main.getByLabel("Send to a group");
        await expect(group, "New message did not open its card").toBeVisible({ timeout: 20_000 });
        await expect(main.getByRole("combobox", { name: "…or send to one person" }), "an empty list of people is drawn").toHaveCount(0);
        await expect(group.locator("option"), "he can write somewhere other than to the organizer").toHaveCount(1);
        await expect(main.getByText(other.name), "a player's name is on his screen").toHaveCount(0);
        await expect(main.getByText(SENTENCE, { exact: true }), "the sentence is said twice").toHaveCount(1);
      });

      await test.step("he writes to the organizer on his own line", async () => {
        await he.locator("main").getByRole("button", { name: /^Message the organi[sz]er$/ }).click();
        await he.locator("main").getByPlaceholder("Message…").fill(TO_THE_ORGANIZER);
        await he.locator("main").getByRole("button", { name: "Send", exact: true }).click();
        await expect(he.locator("[data-authored]").filter({ hasText: TO_THE_ORGANIZER }), "he is not shown what he wrote").toBeVisible({ timeout: 20_000 });
        await expect
          .poll(async () => (await prisma.message.findFirst({ where: { body: TO_THE_ORGANIZER }, select: { thread: { select: { scopeKey: true } } } }))?.thread.scopeKey ?? "", { timeout: 20_000 })
          .toBe(`desk:${waitingId}`);
      });

      await test.step("her request, sent again from his phone, is refused in words and nothing is made", async () => {
        expect(request.headers["next-action"], "the control did not keep the request her phone sent").toBeTruthy();
        expect(request.body, "her request did not name the other player").toContain(other.id);
        await inbox(he);
        const answer = await he.evaluate(async ({ headers, body }) => {
          const res = await fetch(window.location.pathname, { method: "POST", headers, body });
          return { status: res.status, text: await res.text() };
        }, request);
        expect(answer.status, "the request was not answered").toBe(200);
        expect(answer.text, "a request naming a player, from somebody waiting, is not refused in the ruling's words").toContain(SENTENCE);
        expect(await prisma.threadParticipant.count({ where: { whoKey: WAITING_EMAIL, thread: { scopeKey: { startsWith: "direct:" } } } }), "a conversation was begun for somebody whose entry is not confirmed").toBe(0);
        expect(await prisma.message.count({ where: { authorKey: WAITING_EMAIL, body: TO_A_PLAYER } }), "his copy of her message was stored").toBe(0);
      });

      expect(errors, "a page logged an error").toEqual([]);
    } finally {
      await hers.close();
      await his.close();
    }
  });
});
