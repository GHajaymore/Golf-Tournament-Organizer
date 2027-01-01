import { test, expect, type Browser, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signInWith, dayIn, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * A PLAYER WRITES TO THE OTHERS PLAYING (Golf Product Lead, 1 Jan 2027).
 *
 * In Messages a player with a confirmed entry is offered the other confirmed players, and writes to one. Somebody whose
 * entry is waiting for approval is offered nobody, and the page says when they can, once.
 *
 * Pressed as the two people who would, on a phone each:
 *
 *   the player   opens Messages, presses New message, is offered the other player and not the one who is waiting,
 *                and writes to him (the control: the list and the press still work)
 *   the one waiting   opens Messages, reads the sentence once, and is drawn no New message, no line to the organizer
 *                and no list of people, in the player's app and in the console; a request for a player made from
 *                this phone is refused in words; then his entry is withdrawn, and he reads the sentence somebody
 *                who has left the field is given everywhere else, with his line to the organizer
 *
 * Read back from the database at each step. Actions pressed: startDirectThread (as the player, and as the one
 * waiting).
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
const SENTENCE = "You can write to other players once you have a confirmed entry in this event.";
const LEFT = "You're not playing in this event now, so you can read this but not post. Ask the organizer if that is wrong.";
const ORGANIZER_LINE = /^Message the organi[sz]er$/;
const STAMP = Date.now().toString(36);
const TO_A_PLAYER = `zz Nine holes on Friday? (${STAMP})`;

async function phone(browser: Browser, testInfo: TestInfo, baseURL: string, session: string, eventId: string) {
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  await signInWith(context, baseURL, session, eventId);
  return context;
}

/** Messages in the player's app, drawn (`ready` is a button this person is drawn), with the one-time notice about data rates put away if it is up. */
async function inbox(page: Page, ready = "New message") {
  await page.goto(`/me/messages?bust=${Date.now()}`);
  const main = page.locator("main");
  await expect(main.getByRole("button", { name: ready }), `Messages has not drawn ${ready}`).toBeEnabled({ timeout: 30_000 });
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

  test("a confirmed player writes to another; somebody waiting for approval is told when, is drawn nothing to press, and a request of their own is refused in words", async ({ browser, baseURL }, testInfo) => {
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

      /** What her phone asked when she wrote to the other player: his phone asks the same below. */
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

      await test.step("the one waiting reads the sentence once, and is drawn no New message, no line to the organizer and no list", async () => {
        // Message settings is drawn for everybody: once it can be pressed the page is live, and what is absent is absent.
        const main = await inbox(he, "Message settings");
        await expect(main.getByText(SENTENCE, { exact: true }), "the page does not say when he can write to players, once").toHaveCount(1);
        await expect(main.getByRole("button", { name: "New message" }), "New message is drawn with nothing to choose").toHaveCount(0);
        await expect(main.getByRole("button", { name: ORGANIZER_LINE }), "an entry that waits has a line to the organizer").toHaveCount(0);
        await expect(main.getByRole("combobox"), "a list to pick from is drawn").toHaveCount(0);
        await expect(main.getByText("start one above"), "he is told to start a conversation he cannot start").toHaveCount(0);
        await expect(main.getByText(other.name), "a player's name is on his screen").toHaveCount(0);
      });

      await test.step("the console's Messages says the same to him, once", async () => {
        await he.goto(`/messages?bust=${Date.now()}`);
        await expect(he.getByRole("button", { name: "Message settings" }), "the console's Messages has not drawn").toBeEnabled({ timeout: 30_000 });
        expect(new URL(he.url()).pathname, "the console's Messages was not opened").toBe("/messages");
        await expect(he.getByText(SENTENCE, { exact: true }), "the console does not say when he can write to players, once").toHaveCount(1);
        await expect(he.getByText("anyone in the field"), "the console tells him he can write to anyone in the field").toHaveCount(0);
        await expect(he.getByRole("button", { name: "New message" }), "New message is drawn with nothing to choose").toHaveCount(0);
        await expect(he.getByText(other.name), "a player's name is on his screen").toHaveCount(0);
      });

      await test.step("a request for a player made from this phone is refused in words and nothing is made", async () => {
        expect(request.headers["next-action"], "the control did not keep the request her phone sent").toBeTruthy();
        expect(request.body, "her request did not name the other player").toContain(other.id);
        await inbox(he, "Message settings");
        const answer = await he.evaluate(async ({ headers, body }) => {
          const res = await fetch(window.location.pathname, { method: "POST", headers, body });
          return { status: res.status, text: await res.text() };
        }, request);
        expect(answer.status, "the request was not answered").toBe(200);
        // The two counts are the proof that nothing was made. The words alone are not: his page holds the same sentence.
        expect(await prisma.threadParticipant.count({ where: { whoKey: WAITING_EMAIL, thread: { scopeKey: { startsWith: "direct:" } } } }), "a conversation was begun for somebody whose entry is not confirmed").toBe(0);
        expect(await prisma.message.count({ where: { authorKey: WAITING_EMAIL } }), "a message of his was stored").toBe(0);
        expect(answer.text, "the refusal does not say when he can write to players").toContain(SENTENCE);
      });

      await test.step("his entry is withdrawn: he reads the sentence given to somebody who has left the field, and has his line to the organizer", async () => {
        await prisma.player.update({ where: { id: waitingId }, data: { status: "withdrawn" } });
        const main = await inbox(he);
        await expect(main.getByText(LEFT, { exact: true }), "somebody withdrawn is not told what they can do, once").toHaveCount(1);
        await expect(main.getByText("anyone in the field"), "somebody withdrawn is told he can write to anyone in the field").toHaveCount(0);
        await expect(main.getByText(SENTENCE, { exact: true }), "somebody withdrawn is given the sentence for an entry that waits").toHaveCount(0);
        await expect(main.getByRole("button", { name: ORGANIZER_LINE }), "somebody withdrawn has no line to the organizer").toBeVisible();
        await main.getByRole("button", { name: "New message" }).click();
        await expect(main.getByLabel("Send to a group"), "New message did not open its card").toBeVisible({ timeout: 20_000 });
        await expect(main.getByRole("combobox", { name: "…or send to one person" }), "somebody withdrawn is drawn a list of people").toHaveCount(0);
      });

      expect(errors, "a page logged an error").toEqual([]);
    } finally {
      await hers.close();
      await his.close();
    }
  });
});
