import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, returnCard, NAMES, gotoStages, type Club } from "./rounds-fixture";
import { openCorrectionFor } from "./committee-correction";
import { watchPageErrors } from "./page-errors";

/**
 * ONE COMPETITION OR A SEASON, AS THE SECRETARY (B152-c, QA ruling of 30 Nov 2026) — written from the ruling, not from the code.
 *
 * Whether three rounds are ONE competition or a SEASON is the Committee's Terms of the Competition, and the app asks it where the
 * rounds are made. The secretary of a series adds two Stableford rounds on consecutive days and finds "Overall result" already
 * answered "One competition" (prefilled from the cadence at no extra press: change "Then" to every week and it reads "A season").
 * He presses Add. Then, on the day, a player who never had a card for Round 1 turns up for Round 2, the Committee closes Round 1,
 * and the board shows that player beneath the ranked rows: no place, NO overall total, the words "Not ranked — didn't play Round 1".
 * The screen is locked once the tournament is live, so he opens a committee correction on the rounds, changes the answer to
 * "A season", and the same player is ranked on the weeks he played.
 *
 *   before   Rounds → Add a round (the form that asks)         after   the board (one competition, then a season)
 *
 * The cards are written as rows (`returnCard`): they stand for a scorer's cards, and scoring is other specs' to walk. The players
 * are the fixture's invented names, read from the fixture. Service workers blocked (a save spec's rule on WebKit; nothing here
 * is offline). Memory: one browser context and one page, about 150 MB.
 */

const MARK = "zz-standings";
let club: Club;
let eventId = "";
let stageIds: string[] = [];
let lateId = "";

test.beforeAll(async () => {
  await dropClub(MARK);
  club = await makeClub(MARK);
  // A series with no rounds yet and three entrants: two who will play both rounds and one who will miss Round 1.
  const made = await makeEvent(club, "Spring Stableford Series", { status: "draft", stages: [], players: 3, event: { shape: "series" } });
  eventId = made.event.id;
  lateId = made.players[2].id;
});

test.afterAll(async () => {
  try {
    await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
});

const answerOf = async () => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { standingsOver: true } })).standingsOver;
async function board(page: Page) {
  await page.goto(`/leaderboard?bust=${Date.now()}`);
  await expect(page.locator("main h1")).toBeVisible();
}

/** A medal and a night of matches in one tournament: the answer says which of them wins, so Rounds shows it (14 Dec 2026). */
test("a medal and matches together: Rounds shows the question, says what it decides, and keeps the answer", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const mixed = await makeEvent(club, "Medal and Matches", { status: "draft", stages: [{}, { type: "Round Robin", format: "Match Play" }], players: 4 });
  const medals = await makeEvent(club, "Two Medals", { status: "draft", stages: [{}, {}], players: 4 });
  const open = async (id: string) => {
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, id);
    const page = await context.newPage();
    watchPageErrors(page, errors, "secretary");
    await gotoStages(page);
    return { context, page };
  };
  const shown = await open(mixed.event.id);
  try {
    const card = shown.page.locator('[data-standings-over="unasked"]');
    await expect(card, "a medal and matches are not asked about").toBeVisible();
    await expect(card).toContainText("In one competition, the last of them to be played decides who wins.");
    await card.locator("label").filter({ has: shown.page.getByText("A season", { exact: true }) }).click();
    const saved = async () => (await prisma.event.findUniqueOrThrow({ where: { id: mixed.event.id }, select: { standingsOver: true } })).standingsOver;
    await expect.poll(saved, { timeout: 30_000, message: "the answer was not saved" }).toBe("season");
  } finally {
    await shown.context.close();
  }
  const control = await open(medals.event.id);
  try {
    await expect(control.page.locator("[data-standings-over]"), "CONTROL: two medals add up either way").toHaveCount(0);
  } finally {
    await control.context.close();
  }
  expect(errors, "a screen threw").toEqual([]);
});

test("the secretary is asked, the answer is saved, and the board follows it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  await signIn(context, baseURL!, club, eventId);
  try {
    const page = await context.newPage();
    watchPageErrors(page, errors, "secretary");

    await test.step("the add-rounds form asks, and has already answered from the cadence", async () => {
      await gotoStages(page);
      await page.getByRole("button", { name: /^Stroke play round/ }).click();
      await page.getByLabel("Format for every round added").selectOption("Stableford");
      await page.getByLabel("How many rounds to add").fill("2");
      await page.getByLabel("Date the first round is played").fill("2031-05-06");
      const group = page.getByRole("group", { name: "Overall result" });
      await expect(group, "the question is not asked for two Stableford rounds").toBeVisible();
      // Every week is a season; consecutive days are one competition: the same function the server uses (`standingsOverFor`).
      await page.getByLabel("How often the rounds repeat").selectOption({ label: "Every week" });
      await expect(group.getByRole("radio", { name: /^A season/ }), "every week should read as a season").toBeChecked();
      await page.getByLabel("How often the rounds repeat").selectOption({ label: "Consecutive days" });
      await expect(group.getByRole("radio", { name: /^One competition/ }), "consecutive days should read as one competition").toBeChecked();
      await expect(group).toContainText("A player who misses a round has no overall place.");
      await expect(group).toContainText("A player who misses a round stays in the table.");
      // No extra press: the prefilled answer is what Add sends.
      await page.getByRole("button", { name: /^Add 2 stroke play rounds/ }).click();
      await expect
        .poll(async () => (await prisma.stage.count({ where: { eventId } })), { timeout: 30_000, message: "the two rounds were not made" })
        .toBe(2);
      await expect.poll(answerOf, { timeout: 30_000, message: "the answer shown was not the answer stored" }).toBe("competition");
    });

    await test.step("Rounds shows the saved answer, which is read from the row", async () => {
      stageIds = (await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true } })).map((s) => s.id);
      expect(stageIds, "two rounds were made").toHaveLength(2);
      await gotoStages(page);
      const saved = page.locator('[data-standings-over="competition"]');
      await expect(saved).toBeVisible();
      await expect(saved.getByRole("radio", { name: /^One competition/ })).toBeChecked();
    });

    await test.step("on the day: two cards in Round 1, three in Round 2, then Round 1 is closed", async () => {
      const players = await prisma.player.findMany({ where: { eventId }, orderBy: { seed: "asc" }, select: { id: true, name: true } });
      expect(players.map((p) => p.name), "the fixture's names").toEqual(NAMES.slice(0, 3));
      for (const p of players) {
        if (p.id !== lateId) await returnCard(eventId, stageIds[0], p.id);
        await returnCard(eventId, stageIds[1], p.id);
      }
      await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
      await prisma.stage.update({ where: { id: stageIds[0] }, data: { closedAt: new Date() } });
    });

    await test.step("one competition: he has no place and no total, beneath the ranked rows", async () => {
      await board(page);
      const rows = page.locator("table tbody tr");
      const late = rows.filter({ hasText: NAMES[2] });
      await expect(late).toContainText("Not ranked — didn't play Round 1");
      await expect(late.locator("td").first(), "an unranked player holds no place").toHaveText("—");
      await expect(late.locator("td").last(), "an unranked player prints no overall total").toHaveText("—");
      await expect(rows.last(), "he sits beneath the ranked rows").toContainText(NAMES[2]);
      for (const n of NAMES.slice(0, 2)) {
        const row = rows.filter({ hasText: n });
        await expect(row.locator("td").first(), `${n} holds a place`).toHaveText(/^T?\d+$/);
        await expect(row.locator("td").last(), `${n} has a total`).toHaveText(/^\d+$/);
      }
    });

    await test.step("the screen is locked while live; a committee correction opens the rounds; he changes it to a season", async () => {
      await gotoStages(page);
      const saved = page.locator('[data-standings-over="competition"]');
      await expect(saved.getByRole("radio", { name: /^A season/ }), "a live tournament's answer is not changed without a correction").toBeDisabled();
      await expect(saved).toContainText("changing this re-ranks the board");
      await openCorrectionFor(prisma, eventId, "rounds");
      await gotoStages(page);
      // Press what a person presses: the option's words (its label), then read the radio.
      const choice = page.getByRole("group", { name: "Overall result" });
      await choice.locator("label").filter({ has: page.getByText("A season", { exact: true }) }).click();
      await expect(choice.getByRole("radio", { name: /^A season/ })).toBeChecked();
      await expect.poll(answerOf, { timeout: 30_000, message: "the change to a season was not saved" }).toBe("season");
    });

    await test.step("a season: the same player is ranked on the weeks he played", async () => {
      await board(page);
      const late = page.locator("table tbody tr").filter({ hasText: NAMES[2] });
      await expect(late.locator("td").first(), "a season ranks him").toHaveText(/^T?\d+$/);
      await expect(late).not.toContainText("Not ranked");
      await expect(late.locator("td").last(), "his total is the sum of the round he played").toHaveText(/^\d+$/);
    });
  } finally {
    await context.close();
  }
  expect(errors, "a screen threw").toEqual([]);
});
