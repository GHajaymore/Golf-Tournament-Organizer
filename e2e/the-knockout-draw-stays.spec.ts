import type { Page, TestInfo } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { defaultClubZone } from "./club-zone";
import { ScoreEntryPage } from "./console/scoreEntry";
import { CARD_PARS, NAMES, addDays, dayIn, dropClub, makeClub, makeEvent, memberSession, prisma, signIn, signInWith } from "./rounds-fixture";
import { live } from "./live";

/**
 * THE KNOCKOUT'S DAY, SEEN BY THE SECRETARY, BY A PLAYER IN IT AND BY ANYBODY WITH THE PUBLIC LINK (20 Dec 2026).
 *
 * Six play a medal yesterday, it is closed, and four go through to a knockout played today. Over par, in order of entry:
 * 5, 1, 4, 2, 3, 0. So the best four are the 6th entered (0), the 2nd (1), the 4th (2) and the 5th (3), and best plays
 * worst: the 6th v the 5th, and the 2nd v the 4th. By order of entry the 2nd would play the 3rd, so the right names are
 * not there by luck.
 *
 *   the day arrives   no draw was written down: the secretary's Bracket lists the two ties to play, and the 2nd entered
 *                     reads the 4th's name under "Your tie" on the Board; the public board, not signed in, has the two
 *                     ties under "Still to play"
 *   a late correction the draw was written down. The secretary gives the player who came last one more stroke on Score
 *                     entry, so nobody's place changes: all three show the pairings they showed before
 *
 * The player's screen is the Board: My match is for matches with a card of their own, and an ordinary knockout tie is not
 * one of those. The same cases on real rows, with the rest of the family: `the-knockout-draw-stays.audit.test.ts`.
 *
 * Each test has its own club (`zz-draw-screens-*`), invented names, deleted in `finally`. One save through the app, so the
 * service worker is blocked. Memory: three contexts, one page each, about 350 MB.
 */
const MEDAL = [5, 1, 4, 2, 3, 0];
/** Places in `NAMES` (and so in the order of entry), best first. */
const QUALIFIED = [5, 1, 3, 4];
const PAIRS = [`${NAMES[5]} v ${NAMES[4]}`, `${NAMES[1]} v ${NAMES[3]}`];
/** The player whose phone is looked at, and who they play. */
const ME = 1;
const OPPONENT = NAMES[3];
/** The player who came last, whose card is corrected. */
const LAST = 0;

const cardOver = (strokes: number) => CARD_PARS.map((par, hole) => par + (hole < strokes ? 1 : 0));

async function knockoutDay(mark: string, written: boolean) {
  const club = await makeClub(mark);
  const today = dayIn(defaultClubZone());
  const { event, stages, players } = await makeEvent(club, "Medal and Knockout", {
    status: "live",
    stages: [
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: addDays(today, -1) },
      { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: today },
    ],
    players: MEDAL.length,
    event: { shape: "series", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
  });
  for (const [i, strokes] of MEDAL.entries()) {
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stages[0].id, playerId: players[i].id, strokes: JSON.stringify(cardOver(strokes)), status: "entered" },
    });
  }
  await prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) } });
  if (written) {
    await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: JSON.stringify(QUALIFIED.map((i) => players[i].id)) } });
  }
  const member = await memberSession(event.id, players[ME].email, players[ME].name);
  await prisma.user.updateMany({ where: { email: { startsWith: mark } }, data: { emailVerifiedAt: new Date() } });
  return { club, eventId: event.id, shareToken: event.shareToken, medal: stages[0].id, players, member: member.session };
}

/** The picture of the screen, kept with the run, so somebody sees what the two of them see. */
async function keepPicture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** The secretary's Bracket opens on To play, one form a tie, named for its two players. Soft, so the player's screen is read too. */
async function secretarySeesThePairs(page: Page, testInfo: TestInfo, when: string) {
  await page.goto(`/bracket?bust=${Date.now()}`);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "To play", level: 2 })).toBeVisible({ timeout: 30_000 });
  for (const pair of PAIRS) {
    await expect.soft(main.getByRole("form", { name: `Result, ${pair}`, exact: true }), `${when}: the Bracket has ${pair} to play`).toBeVisible();
  }
  await expect.soft(main.getByRole("form", { name: /^Result, / }), `${when}: two ties to play and no more`).toHaveCount(PAIRS.length);
  await keepPicture(page, testInfo, `bracket ${when}`);
}

async function playerSeesTheirTie(phone: Page, testInfo: TestInfo, when: string) {
  await phone.goto(`/me/board?bust=${Date.now()}`);
  const main = phone.getByRole("main");
  await expect(main.getByRole("heading", { name: "Board", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect.soft(main.getByRole("region", { name: "Your tie" }), `${when}: the player reads who they play`).toContainText(`v ${OPPONENT}`);
  await keepPicture(phone, testInfo, `player ${when}`);
}

/** The club's public board, not signed in. Its last answer may be kept, so the correction is read only after the app's own save. */
async function thePublicSeesThePairs(visitor: Page, testInfo: TestInfo, shareToken: string, when: string) {
  await visitor.goto(`/live/${shareToken}?bust=${Date.now()}`);
  await expect(visitor.getByRole("heading", { name: "Medal and Knockout", level: 1 })).toBeVisible({ timeout: 30_000 });
  const still = visitor.getByRole("region", { name: "Still to play" });
  await expect.soft(still.getByRole("listitem"), `${when}: the public board has the two ties to play`).toHaveText(PAIRS);
  await keepPicture(visitor, testInfo, `public ${when}`);
}

test("the knockout's day arrives and no draw was written down: all three screens name who plays whom", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-draw-screens-day-${testInfo.project.name}`;
  const errors: string[] = [];
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const player = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const anybody = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const t = await knockoutDay(mark, false);
    await signIn(secretary, baseURL!, t.club, t.eventId);
    await signInWith(player, baseURL!, t.member, t.eventId);
    const desk = await secretary.newPage();
    watchPageErrors(desk, errors, "secretary");
    const phone = await player.newPage();
    watchPageErrors(phone, errors, "player");
    const visitor = await anybody.newPage();
    watchPageErrors(visitor, errors, "public board");
    await secretarySeesThePairs(desk, testInfo, "on the day");
    await playerSeesTheirTie(phone, testInfo, "on the day");
    await thePublicSeesThePairs(visitor, testInfo, t.shareToken, "on the day");
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(secretary, player, anybody);
    await dropClub(mark);
  }
});

test("a medal card corrected on the knockout's day, and no place changed: all three screens show the pairings they showed before", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-draw-screens-card-${testInfo.project.name}`;
  const errors: string[] = [];
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const player = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const anybody = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const t = await knockoutDay(mark, true);
    await signIn(secretary, baseURL!, t.club, t.eventId);
    await signInWith(player, baseURL!, t.member, t.eventId);
    const desk = await secretary.newPage();
    watchPageErrors(desk, errors, "secretary");
    const phone = await player.newPage();
    watchPageErrors(phone, errors, "player");
    const visitor = await anybody.newPage();
    watchPageErrors(visitor, errors, "public board");

    await secretarySeesThePairs(desk, testInfo, "before the correction");
    await playerSeesTheirTie(phone, testInfo, "before the correction");
    await thePublicSeesThePairs(visitor, testInfo, t.shareToken, "before the correction");

    await test.step("the secretary gives the player who came last one more stroke on the 6th", async () => {
      const stored = cardOver(MEDAL[LAST]);
      const hole = MEDAL[LAST];
      await new ScoreEntryPage(desk).open(t.medal);
      const picker = desk.getByLabel("Player", { exact: true });
      const value = await picker.locator("option", { hasText: NAMES[LAST] }).first().getAttribute("value");
      await live(picker);
      await picker.selectOption(value!);
      const full = desk.getByRole("button", { name: "Full card" });
      if (await full.count()) await full.click();
      const box = (i: number) => desk.getByLabel(`Hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });
      await expect(box(0), "the card on the screen is the one that came in").toHaveValue(String(stored[0]));
      await expect(box(hole)).toHaveValue(String(stored[hole]));
      await box(hole).fill(String(stored[hole] + 1));
      // The save's own answer, all of it, before the next screen is asked for.
      const answered = desk.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 20_000 });
      await desk.getByRole("button", { name: /^Save scorecard/ }).click();
      await (await answered).finished();
      await expect(desk.getByText("Saved.").first()).toBeVisible({ timeout: 20_000 });
      const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId: t.medal, playerId: t.players[LAST].id } });
      expect(JSON.parse(row.strokes), "the corrected card is stored").toEqual(cardOver(MEDAL[LAST] + 1));
    });

    await secretarySeesThePairs(desk, testInfo, "after the correction");
    await playerSeesTheirTie(phone, testInfo, "after the correction");
    await thePublicSeesThePairs(visitor, testInfo, t.shareToken, "after the correction");
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(secretary, player, anybody);
    await dropClub(mark);
  }
});
