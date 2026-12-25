import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn, type Club } from "./rounds-fixture";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { expectAtLeastPx } from "./at-least-px";
import { innerTextsOf } from "./firefox-two-worlds"; // a Firefox 159 workaround; tripwire at Playwright 1.66

/**
 * A COPY ASKS WHETHER IT COUNTS FOR THE CLUB'S SEASON (journey decision 10a, 19 Dec 2026).
 *
 * Journey: a season. A secretary repeats the monthly medal from last month's. The copy used to drop the season and say nothing, so a
 * medal counted for nothing and nobody was told. Walked at 393, 320 and 1280 px, at three of the four doors to a copy:
 *
 *   Home, Copy last event    the question once a first day is picked, the original's own answer chosen; Yes, then No; nothing chosen
 *                            for a day in another year than the original's season, at a club that never saved its season dates and
 *                            at one that did; an answer dropped when another tournament is picked to copy from; two seasons of one
 *                            name told apart; no question once the season is finished; Home's line
 *   The picker, Start from   the same question, on the form a first tournament is made with
 *   Tournaments, Start from  the same question; the answer lost on the way back, and the copy made once
 *
 * WHAT IT CANNOT SEE: the refusals of an answer sent by hand, and the points table (`copy-asks-its-season.audit.test.ts`); the fourth
 * door, Copy on a row (`copy-asks-its-season.test.tsx` holds all four to the one question); which season of one name is stored (the audit test).
 *
 * Each test makes its own club `zz-copyseason-*`, dropped in a `finally`.
 */

// A save on WebKit is not always seen through the service worker (docs/claude/e2e-traps.md), and one test here loses an answer on purpose.
test.use({ serviceWorkers: "block", actionTimeout: 20_000 });
test.describe.configure({ timeout: 180_000 });

const ZONE = "Europe/London";
const SEASON = "Order of Merit";
const OLD_SEASON = "Founders Table";
const OLD_DAY = "2019-06-08";

const markFor = (what: string, info: TestInfo) => `zz-copyseason-${what}-${info.project.name.replace(/[^a-z]/gi, "").toLowerCase()}x`;

/** A running season with last month's medal in it and another a day after the copy, so it holds the copy's day even over a new year. */
async function clubWithASeason(mark: string) {
  const club = await makeClub(mark, { timeZone: ZONE });
  const day = addDays(dayIn(ZONE), 7);
  const season = await prisma.series.create({ data: { organizationId: club.orgId, name: SEASON } });
  const medal = await makeEvent(club, "Monthly Medal", {
    status: "completed",
    stages: [{ playedOn: addDays(day, -28) }],
    event: { startOn: addDays(day, -28), endOn: addDays(day, -28), seriesId: season.id },
  });
  await makeEvent(club, "Stableford Day", { status: "draft", stages: [{ playedOn: addDays(day, 1) }], event: { startOn: addDays(day, 1), endOn: addDays(day, 1), seriesId: season.id } });
  return { club, day, season, medal: medal.event };
}

const countsFor = async (club: Club, name: string) =>
  (await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId, name }, select: { seriesId: true } })).seriesId;

const question = (where: Locator | Page) => where.getByRole("radiogroup", { name: `Counts for ${SEASON}?`, exact: true });
const says = (where: Locator | Page) => where.locator('[data-copy-season] [role="status"]');
const homeLine = (page: Page) => page.locator("main [data-counts-for]");

/** Every answer is inside the screen and a thumb high, and the page does not scroll sideways. */
async function fits(page: Page, asked: Locator) {
  const wide = page.viewportSize()!.width;
  for (const answer of await asked.locator("label").all()) {
    const box = (await answer.boundingBox())!;
    expectAtLeastPx(box.height, 44, "an answer to the season question");
    expect(box.x, "an answer starts off the screen").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "an answer runs off the screen").toBeLessThanOrEqual(wide);
  }
  expect(await pageSidewaysPx(page), "the page scrolls sideways").toBe(0);
}

/** Home's Copy last event, filled in as far as the day. */
async function fillTheCard(page: Page, from: string, name: string, day: string): Promise<Locator> {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  const card = page.getByRole("region", { name: "Copy last event" });
  await live(card.getByLabel("Copy from"));
  await card.getByLabel("Copy from").selectOption({ label: from });
  await card.getByLabel("Name of the copy").fill(name);
  await expect(card.getByText("Pick the day it is played."), "the card does not say what is still to answer").toBeVisible();
  await expect(card.getByRole("radiogroup"), "a season was asked about before there was a day").toHaveCount(0);
  await card.getByLabel("First day", { exact: true }).fill(day);
  return card;
}

async function create(page: Page, card: Locator, name: string) {
  await card.getByRole("button", { name: "Create the copy" }).click();
  await expect(page.getByText(name).first(), "the secretary was not taken into the copy").toBeVisible({ timeout: 30_000 });
}

test("Copy last event asks whether the copy counts for the season, and Home says what it counts for", async ({ page, context, baseURL }, info) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("home", info);
  try {
    const { club, day, season, medal } = await clubWithASeason(mark);
    await signIn(context, baseURL!, club, medal.id);

    await test.step("what the original did is already chosen: no press more, and the copy counts", async () => {
      const name = `${mark} Medal, counted`;
      const card = await fillTheCard(page, medal.name, name, day);
      await expect(question(card).getByRole("radio", { name: "Yes", exact: true })).toBeChecked();
      await expect(says(card)).toHaveText(`The copy will count for ${SEASON}, as the original does.`);
      await fits(page, question(card));
      await create(page, card, name);
      expect(await countsFor(club, name), "the copy counts for nothing").toBe(season.id);
      await expect(homeLine(page)).toContainText(`Counts for ${SEASON}.`);
    });

    await test.step("No: the copy counts for no season, said before the press and on Home after it", async () => {
      const name = `${mark} Medal, friendly`;
      const card = await fillTheCard(page, medal.name, name, day);
      // The words, never the radio (docs/claude/e2e-traps.md).
      await question(card).getByText("No", { exact: true }).click();
      await expect(question(card).getByRole("radio", { name: "No", exact: true })).toBeChecked();
      await expect(says(card)).toHaveText(`The copy will count for no season. The original counts for ${SEASON}.`);
      await create(page, card, name);
      expect(await countsFor(club, name), "No was answered and the copy counts").toBeNull();
      await expect(homeLine(page)).toContainText("Counts for no season.");
      await expect(homeLine(page).getByRole("link", { name: "Seasons & honours" })).toHaveAttribute("href", "/series");
    });

    const oldSeason = await prisma.series.create({ data: { organizationId: club.orgId, name: OLD_SEASON } });
    const old = (await makeEvent(club, "Founders Medal", { status: "completed", stages: [{ playedOn: OLD_DAY }], event: { startOn: OLD_DAY, endOn: OLD_DAY, seriesId: oldSeason.id } })).event;
    const years = `The original counts for ${OLD_SEASON}, whose tournaments are in 2019. This day is in ${day.slice(0, 4)}.`;

    await test.step("another year, and the club never saved its season dates: the original's season is offered and nothing is chosen", async () => {
      const name = `${mark} Founders Medal, counted`;
      const card = await fillTheCard(page, old.name, name, day);
      const asked = card.getByRole("radiogroup", { name: "Which season does the copy count for?", exact: true });
      await expect(says(card)).toHaveText(`${years} If your season runs over the new year, set Season under Money in Club settings.`);
      await expect(asked.getByRole("radio")).toHaveCount(3);
      await expect(asked.getByRole("radio", { checked: true }), "an answer was chosen that nobody gave").toHaveCount(0);
      await expect(card.getByText("Say which season the copy counts for.")).toBeVisible();
      await expect(card.getByRole("button", { name: "Create the copy" })).toBeDisabled();
      await fits(page, asked);

      // Answered for this one, then another is picked to copy from: that one's own answer is chosen, not the one just given.
      await asked.getByText("No season", { exact: true }).click();
      await expect(asked.getByRole("radio", { name: "No season", exact: true })).toBeChecked();
      await card.getByLabel("Copy from").selectOption({ label: medal.name });
      await expect(asked.getByRole("radio", { name: SEASON, exact: true }), "the answer given for another tournament was kept").toBeChecked();
      await expect(says(card)).toHaveText(`The copy will count for ${SEASON}, as the original does.`);

      await card.getByLabel("Copy from").selectOption({ label: old.name });
      await card.getByLabel("Name of the copy").fill(name);
      await asked.getByText(OLD_SEASON, { exact: true }).click();
      await expect(says(card)).toHaveText(`The copy will count for ${OLD_SEASON}, as the original does.`);
      await create(page, card, name);
      expect(await countsFor(club, name), "the season offered and pressed was not stored").toBe(oldSeason.id);
      // Out again, so the old season is all in 2019 for the steps below.
      await prisma.event.updateMany({ where: { organizationId: club.orgId, name }, data: { seriesId: null } });
    });

    await test.step("two seasons of one name: each answer says its own days, and both fit", async () => {
      await prisma.series.update({ where: { id: oldSeason.id }, data: { name: SEASON } });
      const card = await fillTheCard(page, old.name, `${mark} Founders Medal, two of one name`, day);
      const asked = card.getByRole("radiogroup", { name: "Which season does the copy count for?", exact: true });
      await expect(asked.getByRole("radio")).toHaveCount(3);
      const names = (await innerTextsOf(asked.locator("label"))).map((t) => t.trim()).filter((t) => t !== "No season");
      expect(names).toHaveLength(2);
      for (const name of names) expect(name.startsWith(`${SEASON} (`), `"${name}" does not say which one it is`).toBe(true);
      expect(new Set(names).size, "two seasons read the same").toBe(2);
      await fits(page, asked);
      const older = names.find((name) => name.includes("2019")) ?? "";
      expect(older, "neither answer says it is the season of 2019").not.toBe("");
      await asked.getByText(older, { exact: true }).click();
      await expect(says(card)).toHaveText(`The copy will count for ${older}, as the original does.`);
      // Its own name again, and the season dates saved, for the step below.
      await prisma.series.update({ where: { id: oldSeason.id }, data: { name: OLD_SEASON } });
      await prisma.organization.update({ where: { id: club.orgId }, data: { seasonStartsOn: "01-01", seasonEndsOn: "12-31" } });
    });

    await test.step("the same with the season dates saved: only the season of this year is offered, and nothing is chosen", async () => {
      const card = await fillTheCard(page, old.name, `${mark} Founders Medal again`, day);
      await expect(says(card)).toHaveText(years);
      await expect(question(card).getByRole("radio", { checked: true }), "an answer was chosen that the original never gave").toHaveCount(0);
      await expect(card.getByText(`Say whether the copy counts for ${SEASON}.`)).toBeVisible();
      await expect(card.getByRole("button", { name: "Create the copy" })).toBeDisabled();
      await question(card).getByText("Yes", { exact: true }).click();
      await expect(question(card).getByRole("radio", { name: "Yes", exact: true })).toBeChecked();
      await expect(card.getByRole("button", { name: "Create the copy" })).toBeEnabled();
    });

    await test.step("the season is finished: no question, and the card says the copy counts for none", async () => {
      await prisma.series.update({ where: { id: season.id }, data: { status: "complete" } });
      const name = `${mark} Medal, after the season`;
      const card = await fillTheCard(page, medal.name, name, day);
      await expect(says(card)).toHaveText(`The copy will count for no season. The original counts for ${SEASON}, which is finished.`);
      await expect(card.getByRole("radiogroup"), "a finished season was offered").toHaveCount(0);
      expect(await pageSidewaysPx(page), "the page scrolls sideways").toBe(0);
      await create(page, card, name);
      expect(await countsFor(club, name), "the copy joined a finished season").toBeNull();
    });
    expect(errors).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

test("Start from on Tournaments asks the same, and a lost answer keeps the form and makes one copy", async ({ page, context, baseURL }, info) => {
  const mark = markFor("lost", info);
  try {
    const { club, day, medal } = await clubWithASeason(mark);
    await signIn(context, baseURL!, club, medal.id);
    const name = `${mark} Medal, copied once`;
    const copies = () => prisma.event.count({ where: { organizationId: club.orgId, name } });

    await test.step("the picker's form, the one a first tournament is made with: asked, and what the original did is chosen", async () => {
      await page.goto(`/choose?stay=1&bust=${Date.now()}`);
      const another = page.getByRole("button", { name: "Create another tournament" });
      await live(another);
      await another.click();
      await page.getByLabel("Start from", { exact: true }).selectOption({ label: medal.name });
      await page.getByLabel("First day", { exact: true }).fill(day);
      await expect(question(page).getByRole("radio", { name: "Yes", exact: true })).toBeChecked();
      await expect(says(page)).toHaveText(`The copy will count for ${SEASON}, as the original does.`);
      await fits(page, question(page));
    });

    await page.goto(`/tournaments?bust=${Date.now()}`);
    const from = page.getByLabel("Start from", { exact: true });
    await live(from);
    await page.getByLabel("Create a new tournament", { exact: true }).fill(name);
    await from.selectOption({ label: medal.name });
    await page.getByLabel("First day", { exact: true }).fill(day);
    await expect(question(page).getByRole("radio", { name: "Yes", exact: true })).toBeChecked();
    await fits(page, question(page));
    const no = question(page).getByRole("radio", { name: "No", exact: true });
    await question(page).getByText("No", { exact: true }).click();
    await expect(no).toBeChecked();
    await expect(says(page)).toHaveText(`The copy will count for no season. The original counts for ${SEASON}.`);

    // The club stores the copy and answers; the connection drops before the answer arrives. Once.
    let lost = 0;
    await page.route(/\/tournaments(?:\?.*)?$/, async (route) => {
      if (route.request().method() !== "POST" || lost > 0) return route.fallback();
      lost += 1;
      await route.fetch();
      await route.abort("connectionreset");
    });
    const press = page.getByRole("button", { name: "Create tournament", exact: true });
    await press.click();
    const answered = page.locator('main [role="alert"]');
    await expect(answered.filter({ hasText: "this may already have gone through" })).toBeVisible({ timeout: 30_000 });
    expect(lost, "CONTROL: no answer was lost").toBe(1);
    expect(await copies(), "CONTROL: the club did not store it, so nothing here was lost").toBe(1);
    await expect(page.getByLabel("Create a new tournament", { exact: true }), "the name typed was lost").toHaveValue(name);
    await expect(no, "the answer given was lost").toBeChecked();

    await press.click();
    await expect(answered.filter({ hasText: "already uses that name" })).toBeVisible({ timeout: 30_000 });
    expect(await copies(), "pressing it again made a second copy").toBe(1);
    expect(await countsFor(club, name), "No was answered and the copy counts").toBeNull();
  } finally {
    await dropClub(mark);
  }
});

test.afterAll(async () => {
  await prisma.$disconnect();
});
