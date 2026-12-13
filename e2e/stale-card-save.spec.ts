import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seedScoreEntryDay, dropScoreEntryDay, ScoreEntryPage, type ScoreEntryDay } from "./console/scoreEntry";
import { CARD_PARS, prisma, returnCard, signIn } from "./rounds-fixture";
import { live } from "./live";

/**
 * STAFF SAVE A CARD THEY OPENED BEFORE A PHONE SAVED A HOLE (6 Dec 2026, the data audit's item 2).
 *
 * Score entry loads a card once. The secretary opens a player's card, the player's phone then saves a hole, and the
 * secretary corrects another hole and presses Save scorecard. The console used to write its whole copy of the card, so the
 * phone's hole was gone and nobody was told. Now the screen says which card it read and the server writes only the holes
 * the secretary changed, only where the stored hole is still the one read (`writeWhatChanged`).
 *
 *   survives    a phone saves hole 10 after the card is open; staff change hole 14 and Save: "Saved.", the row holds BOTH,
 *               and hole 10 now shows the phone's number on the secretary's screen
 *   Use theirs  a phone changes hole 4 and staff change hole 4 as well: nothing is written, the screen says "This card
 *               changed while you had it open" and shows Mine and Theirs for hole 4; Use theirs leaves the phone's number
 *   Keep mine   the same, and Keep mine writes the secretary's number over it, on purpose
 *   no signal   (12 Dec 2026) the secretary types hole 14 and presses Save with no signal, then the page is reloaded: the
 *               hole is still on the card, the screen says it is not saved, a phone's hole 10 is there too, and one Save
 *               writes the hole once
 *
 * "The phone" is a write to the scorecard row, which is all another door is to this screen. The round, the player and
 * every number come from the fixture the spec reads, never assumed. Service worker blocked (a save spec's rule). Memory:
 * one context, one page, about 150 MB.
 */

const MARK = "zz-stale-card";
let day: ScoreEntryDay;

test.beforeAll(async () => {
  day = await seedScoreEntryDay(MARK, "UTC", { windowShut: false });
});
test.afterAll(async () => {
  await dropScoreEntryDay(MARK);
});

/** One typed-in card, par plus one on every hole, for the player who has none in Round 2. */
async function cardIsIn(): Promise<number[]> {
  await prisma.scorecard.deleteMany({ where: { stageId: day.round2, playerId: day.missing.id } });
  await returnCard(day.eventId, day.round2, day.missing.id);
  return CARD_PARS.map((p) => p + 1);
}
const rowNow = async () =>
  JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId: day.round2, playerId: day.missing.id } })).strokes) as (number | null)[];
/** The phone's save: the same row, one hole different. */
async function phoneSaves(index: number, value: number) {
  const card = await rowNow();
  card[index] = value;
  await prisma.scorecard.updateMany({ where: { stageId: day.round2, playerId: day.missing.id }, data: { strokes: JSON.stringify(card) } });
}

/** The secretary opens Round 2 and picks the player, on the full card, and waits until the card on screen is the stored one. */
async function openCard(page: Page, read: number[]) {
  const screen = new ScoreEntryPage(page);
  await screen.open(day.round2);
  const picker = page.getByLabel("Player", { exact: true });
  const value = await picker.locator("option", { hasText: day.missing.name }).first().getAttribute("value");
  await live(picker);
  await picker.selectOption(value!);
  const full = page.getByRole("button", { name: "Full card" });
  if (await full.count()) await full.click();
  const hole = (i: number) => page.getByLabel(`Hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });
  // Loaded: the card on screen is the one the fixture stored, hole 1 and hole 18 alike.
  await expect(hole(0)).toHaveValue(String(read[0]));
  await expect(hole(17)).toHaveValue(String(read[17]));
  return hole;
}

test.describe("Score entry: a card read before a phone saved", () => {
  test.use({ serviceWorkers: "block" });

  test("the phone's hole survives, and appears on the secretary's screen", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const read = await cardIsIn();
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, day.club, day.eventId);
      const page = await context.newPage();
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const hole = await openCard(page, read);

      // The phone saves hole 10 AFTER the card is open here.
      await phoneSaves(9, CARD_PARS[9] + 2);
      // The secretary corrects hole 14 from the card they have, and saves.
      await hole(13).fill(String(CARD_PARS[13] + 3));
      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect(page.getByText("Saved.").first()).toBeVisible({ timeout: 20_000 });

      const row = await rowNow();
      expect(row[9], "the phone's hole 10 is still in the row").toBe(CARD_PARS[9] + 2);
      expect(row[13], "the secretary's hole 14 landed").toBe(CARD_PARS[13] + 3);
      // And the secretary's screen now shows the phone's number, so the next save cannot undo it.
      await expect(hole(9)).toHaveValue(String(CARD_PARS[9] + 2));
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("typed with no signal and reloaded: still on the card, said to be unsaved, and saved by one press", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const read = await cardIsIn();
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, day.club, day.eventId);
      const page = await context.newPage();
      let hole = await openCard(page, read);
      const typed = CARD_PARS[13] + 3;
      const unsaved = page.locator("[data-not-saved]");

      await context.setOffline(true);
      await hole(13).fill(String(typed));
      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect(unsaved).toContainText(`Not saved yet: ${day.missing.name} (1 hole)`, { timeout: 20_000 });
      expect((await rowNow())[13], "nothing reached the club").toBe(read[13]);

      // The signal is back, a phone saves hole 10, and the page is opened again without another Save.
      await context.setOffline(false);
      await phoneSaves(9, CARD_PARS[9] + 2);
      hole = await openCard(page, read);
      await expect(hole(13), "the typed hole was lost by the reload").toHaveValue(String(typed));
      await expect(hole(9)).toHaveValue(String(CARD_PARS[9] + 2));
      await expect(unsaved).toContainText("Not saved yet");
      expect((await rowNow())[13], "a kept hole is never sent by itself").toBe(read[13]);

      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect.poll(async () => (await rowNow())[13], { timeout: 20_000 }).toBe(typed);
      await expect(unsaved).toHaveCount(0);
      expect((await rowNow())[9], "the phone's hole 10 stands").toBe(CARD_PARS[9] + 2);
    } finally {
      await context.close();
    }
  });

  for (const choice of ["Use theirs", "Keep mine"] as const) {
    test(`the same hole changed on both: nothing is written, both numbers are shown, ${choice}`, async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(150_000);
      const read = await cardIsIn();
      const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
      try {
        await signIn(context, baseURL!, day.club, day.eventId);
        const page = await context.newPage();
        const hole = await openCard(page, read);
        const theirs = CARD_PARS[3] + 2;
        const mine = CARD_PARS[3] + 4;

        await phoneSaves(3, theirs);
        await hole(3).fill(String(mine));
        await page.getByRole("button", { name: /^Save scorecard/ }).click();

        // Said where the press was, with the newer value, and the row is the phone's.
        const chooser = page.getByRole("alertdialog", { name: "This card was changed somewhere else" });
        await expect(chooser).toBeVisible({ timeout: 20_000 });
        await expect(chooser).toContainText("This card changed while you had it open");
        await expect(chooser.getByRole("row", { name: /^Mine/ })).toContainText(String(mine));
        await expect(chooser.getByRole("row", { name: /^Theirs/ })).toContainText(String(theirs));
        expect((await rowNow())[3], "nothing was written over the phone's hole").toBe(theirs);

        await chooser.getByRole("button", { name: choice }).click();
        await expect(chooser).toBeHidden();
        if (choice === "Use theirs") {
          await expect(hole(3)).toHaveValue(String(theirs));
          expect((await rowNow())[3]).toBe(theirs);
        } else {
          await expect.poll(async () => (await rowNow())[3], { timeout: 20_000 }).toBe(mine);
        }
      } finally {
        await context.close();
      }
    });
  }
});
