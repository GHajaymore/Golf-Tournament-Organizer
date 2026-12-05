import { test, expect } from "./coverage";
import { seedScoreEntryDay, dropScoreEntryDay, withScoreEntry, finishPlay, lapseTheClub, type ScoreEntryDay } from "./console/scoreEntry";
import { ResultsPage } from "./console/results";
import { statusCard } from "./end-early";
import { prisma } from "./rounds-fixture";

/**
 * @redesign: TWO OF THE GATE-1 FINDINGS OF R12 (#1226) THAT NO BROWSER TEST CLOSED.
 *
 *   F3  THE ARCHIVE'S WORDS ON SCORE ENTRY. `a-lapsed-club-cannot-close-a-round.spec.ts` proves the tick is disabled and nothing is
 *       written in an archive, but not that the screen SAYS why. Here the lapsed club's secretary opens Score entry and reads the
 *       archive banner's own sentence, in view; presses the shut tick anyway; and after a RELOAD the sentence is still said and the
 *       round is still open.
 *   F4  NO CURRENCY FIGURE ON RESULTS BEFORE COMPLETION. Money is final only, never live (`money-layout.ts`). Play is over and the
 *       results are not yet made final, so Results is in its `ready` state; the tournament has a skins pot with paid entrants
 *       (so there IS money for the screen to leak), and the screen draws no currency figure anywhere in the page, before or after a
 *       reload, while it says in words that the money is final only once the results are.
 *
 * F2 (the club's day) is `score-entry-window-is-told-the-clubs-day.test.tsx`; F5 (the moved door) is walked by
 * `closing-from-the-status-card.spec.ts`, with `lifecycle-stepper.spec.ts` as its control.
 *
 * Fixtures are `zz-rd-*`, invented names, dropped in `afterAll`. Service workers blocked. Memory: one context, one page, about 150 MB.
 */

const CURRENCY_FIGURE = /[$£€¥]\s?\d|\d\s?(?:USD|GBP|EUR)\b|\b\d{1,3}(?:,\d{3})*\.\d{2}\b/;

test.describe("@redesign Score entry in an archive says why", () => {
  const MARK = "zz-rd-archive-words";
  let day: ScoreEntryDay;
  test.beforeAll(async () => {
    day = await seedScoreEntryDay(MARK, "UTC", { windowShut: false });
    await lapseTheClub(day);
  });
  test.afterAll(async () => {
    await dropScoreEntryDay(MARK);
  });

  test("the banner gives the archive's reason in view, a press on the shut tick changes nothing, and the words and the open round are there after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen, page) => {
      const banner = page.locator("[data-archive-banner]");
      // CONTROL: the screen drew the section and the card of the fixture before the press: the round is open and the tick is there.
      const section = await screen.openClose();
      const tick = screen.finishedTick(section);
      await expect(tick).toBeVisible();
      await expect(tick).not.toBeChecked();

      await expect(banner, "the archived Score entry does not say the tournament is read-only").toBeVisible({ timeout: 30_000 });
      await expect(banner).toContainText(/This club.s subscription ended on .+, so this tournament is paused where it stands\./);
      await expect(banner, "the archive's reason is not on the screen of the person who opened Score entry").toBeInViewport();

      await expect(tick).toBeDisabled();
      await tick.click({ force: true });
      await expect(tick, "a disabled press ticked the round closed").not.toBeChecked();
      await expect(page.getByText("This screen didn't load"), "the error screen came up").toHaveCount(0);

      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
      await expect(page.locator("[data-archive-banner]")).toContainText(/subscription ended on .+, so this tournament is paused where it stands\./);
      await expect(screen.closeLine()).not.toContainText("is closed");
      const stage = await prisma.stage.findUniqueOrThrow({ where: { id: day.round1 }, select: { closedAt: true } });
      expect(stage.closedAt, "the round was closed in an archive").toBeNull();
    });
  });
});

test.describe("@redesign Results before completion holds no currency figure", () => {
  const MARK = "zz-rd-no-figure";
  let day: ScoreEntryDay;
  test.beforeAll(async () => {
    day = await seedScoreEntryDay(MARK, "UTC");
    await finishPlay(day);
    // Money exists: a skins pot of 5.00 a head with every player paid in, so a leak would have a figure to show.
    const pot = await prisma.skinsPot.create({ data: { eventId: day.eventId, stageId: day.round1, buyInCents: 500 } });
    for (const p of [...day.returned, day.missing]) await prisma.skinsEntry.create({ data: { potId: pot.id, playerId: p.id } });
  });
  test.afterAll(async () => {
    await dropScoreEntryDay(MARK);
  });

  test("with play over and the results not final, Results draws the release card and no currency figure, before and after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withScoreEntry(browser, baseURL!, testInfo, day, async (_screen, page) => {
      const results = new ResultsPage(page);
      await results.open();
      const card = results.releaseCard();
      // CONTROL: the screen is the one the test means: ready, not final, the event not completed, and the pot is in the database.
      await expect(card).toHaveAttribute("data-release-results", "ready");
      await expect(card).toContainText("the money are then final");
      expect((await prisma.event.findUniqueOrThrow({ where: { id: day.eventId }, select: { status: true } })).status).not.toBe("completed");
      expect(await prisma.skinsEntry.count({ where: { pot: { eventId: day.eventId } } })).toBe(4);

      // CONTROL for the figure check: the pattern matches every form a figure is drawn in (so "no match" cannot be the pattern
      // matching nothing), and the region it is read from holds the screen's text (so "no match" cannot be an empty region).
      for (const drawn of ["$5.00", "$20", "£12.50", "€7", "5.00 USD", "1,250.00"]) expect(drawn, `the pattern misses "${drawn}"`).toMatch(CURRENCY_FIGURE);
      for (const notMoney of ["Round 1", "4 cards in", "18 holes", "Par 72"]) expect(notMoney, `the pattern matches "${notMoney}"`).not.toMatch(CURRENCY_FIGURE);
      const body = page.getByRole("main");
      await expect(body).toContainText("Reports & export");
      await expect(body).toContainText("The results so far");
      await expect(body).not.toContainText(CURRENCY_FIGURE);

      await page.reload();
      await results.releaseCard().waitFor({ state: "visible" });
      await expect(results.releaseCard()).toHaveAttribute("data-release-results", "ready");
      await expect(page.getByRole("main"), "a currency figure is drawn on Results before the results are final").not.toContainText(CURRENCY_FIGURE);

      // THEN the results are made final, as the secretary does it (the card's verb leads to the machine's own press), and
      // Results reads final after a reload: the state the first half was the "before" of.
      await results.releaseVerb().click();
      await page.waitForURL(/\/dashboard/);
      await statusCard(page).getByRole("button", { name: "Make results final" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Make results final" }).click();
      await expect
        .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: day.eventId }, select: { status: true } })).status, { timeout: 30_000, message: "the press did not complete the tournament" })
        .toBe("completed");
      await results.open();
      await page.reload();
      await expect(results.releaseCard()).toHaveAttribute("data-release-results", "final");
    });
  });
});
