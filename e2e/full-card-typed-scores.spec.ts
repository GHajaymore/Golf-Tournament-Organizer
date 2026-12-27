import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seedScoreEntryDay, dropScoreEntryDay, ScoreEntryPage, type ScoreEntryDay } from "./console/scoreEntry";
import { CARD_PARS, prisma, returnCard, signIn } from "./rounds-fixture";
import { live } from "./live";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * A SCORE TYPED ON THE FULL CARD IS THE SCORE SAVED (C0, 12 Dec 2026). Wrong score: the secretary tapped a held 2, typed
 * 3, and 23 was saved. The card's box selected nothing on a tap and kept no memory of what had been typed.
 *
 *   a 2 held, 3 typed ........ 3, and the card is on the next hole
 *   a 1 held, 4 typed ........ 4
 *   a 10 held, deleted ....... blank, never a 1, and still on that hole; then 1, 0 is a 10
 *   a 6 held, a letter typed . still the 6, and still on that hole
 *
 * The caret is PUT after the figure held, because WebKit leaves it there in some runs and not in others. Real keys, on
 * the phone and the desktop, because a filled-in box never goes wrong. The round, the player and the pars are the
 * fixture's. Service worker blocked (a save spec's rule). Memory: one context, one page, about 150 MB.
 */

const MARK = "zz-full-card-typed";
let day: ScoreEntryDay;

test.beforeAll(async () => {
  day = await seedScoreEntryDay(MARK, "UTC", { windowShut: false });
});
test.afterAll(async () => {
  await dropScoreEntryDay(MARK);
});

const key = () => ({ stageId: day.round2, playerId: day.missing.id });
const rowNow = async () => JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: key() })).strokes) as (number | null)[];

/** Holes 1, 2, 3 and 5 hold a 2, a 1, a 10 and a 6. Every other hole is the fixture's. */
async function cardHolds(): Promise<(number | null)[]> {
  await prisma.scorecard.deleteMany({ where: key() });
  await returnCard(day.eventId, day.round2, day.missing.id);
  const card = await rowNow();
  card[0] = 2;
  card[1] = 1;
  card[2] = 10;
  card[4] = 6;
  await prisma.scorecard.updateMany({ where: key(), data: { strokes: JSON.stringify(card) } });
  return card;
}

async function openFullCard(page: Page, read: (number | null)[]) {
  await new ScoreEntryPage(page).open(day.round2);
  const picker = page.getByLabel("Player", { exact: true });
  const value = await picker.locator("option", { hasText: day.missing.name }).first().getAttribute("value");
  await live(picker);
  await picker.selectOption(value!);
  const full = page.getByRole("button", { name: "Full card" });
  if (await full.count()) await full.click();
  const hole = (n: number) => page.getByLabel(`Hole ${n}, par ${CARD_PARS[n - 1]}`, { exact: true });
  await expect(hole(1)).toHaveValue(String(read[0]));
  await expect(hole(18)).toHaveValue(String(read[17]));
  return hole;
}

test.describe("Score entry's full card", () => {
  test.use({ serviceWorkers: "block" });

  test("a figure typed replaces the score held: never a 23, and a 10 can be typed and deleted whole", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const read = await cardHolds();
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, day.club, day.eventId);
      const page = await context.newPage();
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const hole = await openFullCard(page, read);
      const tap = async (n: number) => {
        await hole(n).click();
        await hole(n).evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
      };

      await tap(1);
      await page.keyboard.type("3");
      await expect(hole(1), "a 3 typed over a held 2").toHaveValue("3");
      await expect(hole(2), "one score, then the next hole").toBeFocused();

      await tap(2);
      await page.keyboard.type("4");
      await expect(hole(2), "a 4 typed over a held 1").toHaveValue("4");

      await tap(3);
      await page.keyboard.press("Backspace");
      await expect(hole(3), "a 10 with its 0 deleted is not a 1").toHaveValue("");
      await expect(hole(3)).toBeFocused();
      await page.keyboard.type("1");
      await expect(hole(3), "a 1 waits: it may be a 10").toBeFocused();
      await page.keyboard.type("0");
      await expect(hole(3)).toHaveValue("10");
      await expect(hole(4), "a 10 is a whole score").toBeFocused();

      await tap(5);
      await page.keyboard.type("b");
      await expect(hole(5)).toHaveValue("6");
      await expect(hole(5), "a letter is no score, so the card stays on the hole").toBeFocused();

      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect(page.getByText("Saved.").first()).toBeVisible({ timeout: 20_000 });
      const want = [...read];
      want[0] = 3;
      want[1] = 4;
      await expect.poll(rowNow, { timeout: 20_000, message: "the row holds what was typed" }).toEqual(want);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  /**
   * THE TOTAL IS ON THE SCREEN AT A DESK (UI/UX review, 23 Dec 2026). Eighteen holes and three totals were 960px in the 938 there
   * are at 1280, and 924 where the window has a scroll bar, so TOT was cut off. A phone still scrolls the card inside its frame.
   */
  test("at a desk eighteen holes and the total are on the screen together", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(90_000);
    const read = await cardHolds();
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, day.club, day.eventId);
      const page = await context.newPage();
      const hole = await openFullCard(page, read);
      const card = page.locator(".sc-wrap", { has: hole(1) });
      const total = card.locator("thead th").last();
      await expect(total, "the card's last column is not its total").toHaveText("Tot");
      const pictures = join("test-results", "standard-setup-under-ten-names");
      mkdirSync(pictures, { recursive: true });
      const { width, height } = page.viewportSize()!;
      // 1265 is a window of 1280 with a scroll bar of its own.
      for (const wide of width >= 1280 ? [width, 1265] : [width]) {
        await page.setViewportSize({ width: wide, height });
        const frame = (await card.boundingBox())!;
        expect(frame.x + frame.width, `the card's frame runs past the edge at ${wide}px`).toBeLessThanOrEqual(wide + 1);
        const tot = (await total.boundingBox())!;
        if (wide >= 1265) expect(tot.x + tot.width, `the total is cut off at ${wide}px`).toBeLessThanOrEqual(frame.x + frame.width + 1);
        await page.screenshot({ path: join(pictures, `score-entry-${wide}.png`), fullPage: true, animations: "disabled" });
      }
    } finally {
      await context.close();
    }
  });
});
