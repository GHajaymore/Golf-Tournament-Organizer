import { test, expect, closeAll, type Browser, type BrowserContext, type Locator, type Page } from "./coverage";
import { prisma, dropClub, signIn } from "./rounds-fixture";
import { live } from "./live";
import { leaveWithNoSignal } from "./score-pad";
import { DOORS, aDevice, box, hole, noSignalForTheCard, nothingWaiting, otherErrors, ownCard, score, type Door, type OwnCard } from "./own-card";
import { watchPageErrors } from "./page-errors";
import { E2E_FORCE_ERROR_KEY } from "./force-error-fixture.mjs";

/**
 * A SCORE KEPT ON A PHONE WITH NO SIGNAL, AND A FILE THE SECRETARY IMPORTS MEANWHILE (27 Dec 2026), on both doors of a player's own card.
 *
 *   1  Ann's card has fours on it. With no signal she puts a 6 on the 7th;
 *   2  the secretary imports a file with one row, Ann's, and one figure in it: the 7th;
 *   3  there is signal again.
 *
 *   the file says 5, and she left the page and opens it again   she is asked, and nothing goes over the club's 5 until she answers. To keep hers
 *                              puts the 6 in, once, and it is there after a reload; to leave it leaves the 5
 *   the file says 5, the next one 4, and her page is still open   she is asked: that 4 is a newer score than her 6
 *   the file says 4, and her page is still open                 the card said 4 already, so it is no new score: she is asked nothing, and her 6 goes in
 *
 * A card opened again asks about any score on the phone that is not the club's, whoever put the club's there and whenever: a copy does not say
 * what it had read. So the first is about the phone's own question, and only the second about the order the club keeps of its writes: her page
 * read a 4 and the club holds a 4. The rule by itself is `save-order.test.ts`, and its rows are the audits of an import; only a browser has the
 * real store, the page left and opened again, and the import screen a secretary uses.
 *
 * Nine holes, the 9th still to come: a file that finishes a card returns it, and that is another question. Each test has its own club,
 * dropped in a `finally`; invented names, `@example.invalid`.
 */

// The saves are held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });
// Held for later (29 Dec 2026): this spec uses a file of scores, so its requests ask for that door to be open (`src/lib/held-doors.ts`).
test.use({ extraHTTPHeaders: { "x-e2e-open-held-doors": E2E_FORCE_ERROR_KEY } });

const PHONES = ["phone", "small-phone"];
const SEVENTH = 7;

/** Ann's card with the last hole still to come, and what the club holds of it: the 7th, and how many times the card has been written. */
async function allButTheLast(mark: string, door: Door) {
  const card = await ownCard(mark, door);
  const where = { stageId_playerId: { stageId: card.stageId, playerId: card.ann.id } };
  await prisma.scorecard.update({ where, data: { strokes: JSON.stringify([...new Array<number>(8).fill(4), null]) } });
  return {
    ...card,
    club: async () => {
      const { strokes, writeNo } = await prisma.scorecard.findUniqueOrThrow({ where, select: { strokes: true, writeNo: true } });
      return { seventh: (JSON.parse(strokes) as (number | null)[])[SEVENTH - 1], writeNo };
    },
  };
}
type Card = Awaited<ReturnType<typeof allButTheLast>>;

/** The secretary at a desk: Score entry, Import scores, a file chosen, and Import pressed. The file has Ann's name and her 7th, and no other figure. */
async function theSecretaryImports(browser: Browser, baseURL: string, open: BrowserContext[], errors: string[], card: Card, seventh: number) {
  const ctx = await aDevice(browser, baseURL, { viewport: { width: 1280, height: 900 } }, open);
  await signIn(ctx, baseURL, card.society, card.eventId);
  const page = await ctx.newPage();
  watchPageErrors(page, errors, "the secretary's screen");
  await page.goto("/entry");
  const opens = page.getByRole("button", { name: "Import scores", exact: true });
  await expect(opens, "Score entry has no Import scores").toBeVisible({ timeout: 30_000 });
  await live(page.locator("main button"), "Score entry");
  await opens.click();
  const nine = Array.from({ length: 9 }, (_, i) => i + 1);
  const file = [`Player,${nine.join(",")}`, `${card.ann.name},${nine.map((n) => (n === SEVENTH ? seventh : "")).join(",")}`].join("\n");
  await page.locator('input[type="file"]').setInputFiles({ name: "zz-scores.csv", mimeType: "text/csv", buffer: Buffer.from(file) });
  await expect(page.getByText("1 of 1 row ready to import", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Import 1 row", exact: true }).click();
  await expect(page.getByText(/Imported 1 row\./), "the import screen does not say the row is in").toBeVisible({ timeout: 30_000 });
}

/** Every save of Ann's card this page sends from now on. */
function savesOf(page: Page, isSave: OwnCard["isSave"]): () => number {
  let sent = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && isSave(req.postData() ?? "")) sent += 1;
  });
  return () => sent;
}

/** The question on a card opened again, in the words of each door, and its two answers. */
const ASKS = {
  /** The club's answer to a save asks this on both doors; by round code a card opened again does too. */
  code: { name: "This card was changed somewhere else", mine: "Mine", theirs: "Theirs", keep: "Keep mine", leave: "Use theirs", unsent: "Your holes are still here and nothing has been sent." },
  mine: { name: "Holes on this phone were never sent", mine: "On this phone", theirs: "Sent so far", keep: "Send these holes", leave: "Discard them", unsent: "Nothing has been sent yet." },
} as const;
type Words = (typeof ASKS)[keyof typeof ASKS];
const question = (page: Page, words: Words): Locator => page.getByRole("alertdialog", { name: words.name, exact: true });
/** The 7th in the row of holes, with nothing of this phone's still to go for it. */
const sentOnTheCard = (page: Page): Locator => page.getByRole("button", { name: `Hole ${SEVENTH}, complete, sent`, exact: true });
/** No question at all, in either door's words. */
const askedNothing = (page: Page, why: string) => expect(page.getByRole("alertdialog"), why).toHaveCount(0);
/** The card opened again, read off the screen: the figure on the 7th, with nothing asked and nothing still to go. */
async function afterAReload(page: Page, seventh: number) {
  await page.reload();
  await expect(hole(page, SEVENTH), "after a reload the card is not drawn").toBeVisible({ timeout: 30_000 });
  await live(page.locator(".hole-nav-btn"), "the card after a reload");
  await hole(page, SEVENTH).click();
  await expect(box(page, SEVENTH), "after a reload the phone shows another score than was chosen").toHaveValue(String(seventh));
  await nothingWaiting(page);
  await askedNothing(page, "after a reload the player is asked again");
}

type Walk = { card: Card; page: Page; saves: () => number };
/**
 * One test: a phone's two widths. Ann has a 6 on the 7th, put there with no signal; `files` is the figure of each file the club has imported since;
 * and there is signal again, on her card opened `again` or on the page she never left.
 */
function walk(name: string, door: Door, title: string, { files, again }: { files: number[]; again: boolean }, body: (w: Walk) => Promise<void>) {
  test(`${door.name}: ${title}`, async ({ browser, baseURL }: { browser: Browser; baseURL?: string }, info) => {
    test.skip(!PHONES.includes(info.project.name), "a player's own card on a phone, at 393 and at 320");
    test.setTimeout(180_000);
    const mark = `zz-importasks-${name}-${door.key}-${info.project.name}`;
    const errors: string[] = [];
    const open: BrowserContext[] = [];
    try {
      const card = await allButTheLast(mark, door);
      const { page } = await card.phone(browser, baseURL!, info.project.use, errors, "Ann's phone", open);
      await live(page.locator(".hole-nav-btn"), "Ann's phone");

      // 1. A 6 on the 7th with no signal, and the page left or not.
      const signal = await noSignalForTheCard(page, door.path, card.isSave);
      await score(page, SEVENTH, 6);
      await signal.first();
      if (again) await leaveWithNoSignal(page);
      if (again) await signal.returns();
      expect((await card.club()).seventh, "CONTROL: the 6 is at the club already").toBe(4);

      // 2. The file, or one and then another.
      for (const file of files) {
        await theSecretaryImports(browser, baseURL!, open, errors, card, file);
        expect((await card.club()).seventh, "CONTROL: the file's figure is not on the card").toBe(file);
      }

      // 3. Her card again, with signal.
      const saves = savesOf(page, card.isSave);
      if (again) await page.goto(door.path);
      else await signal.returns();
      await body({ card, page, saves });
      expect(otherErrors(errors)).toEqual([]);
    } finally {
      await closeAll(...open);
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}

/** She is asked, in the page's own words, with both figures; and the club's figure is as the file left it, now and once every save of the phone's has had its time. */
async function isAsked({ card, page }: Walk, words: Words, theirs = 5): Promise<number> {
  const asks = question(page, words);
  await expect(asks, "the player is not asked about the 6 on this phone").toBeVisible({ timeout: 45_000 });
  await expect(asks).toContainText(words.unsent);
  await expect(asks.locator("thead th"), "the question is about another hole, or more than one").toHaveText(["Hole", /^7\s*par 4$/]);
  await expect(asks.getByRole("row", { name: `${words.mine} 6`, exact: true }), "the question does not show the player's own 6").toBeVisible();
  await expect(asks.getByRole("row", { name: `${words.theirs} ${theirs}`, exact: true }), "the question does not show the club's figure").toBeVisible();
  const { writeNo } = await card.club();
  // A card is sent 0.6 seconds after it is drawn, so one that asks and sends as well has sent it by then.
  const longAfter = Date.now() + 3_000;
  await expect.poll(() => Date.now() > longAfter, { timeout: 15_000 }).toBe(true);
  expect(await card.club(), "something went over the file's figure while the player was being asked").toEqual({ seventh: theirs, writeNo });
  return writeNo;
}

/** Keep mine: her 6 is at the club, written once and sent once, and it is on the card after a reload. */
async function keepsHers(w: Walk, words: Words, theirs = 5) {
  const { card, page, saves } = w;
  const writeNo = await isAsked(w, words, theirs);
  const before = saves();
  await question(page, words).getByRole("button", { name: words.keep, exact: true }).click();
  await expect(sentOnTheCard(page), "she kept hers, and the card does not say the 7th is sent").toBeVisible({ timeout: 30_000 });
  await askedNothing(page, "she has answered, and is asked still");
  await expect.poll(async () => (await card.club()).seventh, { timeout: 45_000, message: "she kept hers, and her 6 is not at the club" }).toBe(6);
  await nothingWaiting(page);
  await afterAReload(page, 6);
  expect(await card.club(), "her 6 was written more than once, or something went over it").toEqual({ seventh: 6, writeNo: writeNo + 1 });
  expect(saves() - before, "the 6 was sent more than once").toBe(1);
}

for (const door of DOORS) {
  const words = ASKS[door.key];
  walk("keep", door, `a file says 5 where her phone holds a 6: she is asked, and ${words.keep} puts the 6 in, once`, { files: [5], again: true }, (w) => keepsHers(w, words));

  walk("theirs", door, `a file says 5 where her phone holds a 6: she is asked, and ${words.leave} leaves the 5`, { files: [5], again: true }, async (w) => {
    const { card, page } = w;
    await isAsked(w, words);
    await question(page, words).getByRole("button", { name: words.leave, exact: true }).click();
    await expect(sentOnTheCard(page), "she left it, and the card does not say the 7th is sent").toBeVisible({ timeout: 30_000 });
    await askedNothing(page, "she has answered, and is asked still");
    await nothingWaiting(page);
    await afterAReload(page, 5);
    expect((await card.club()).seventh, "her 6 went over the figure she chose").toBe(5);
  });

  // Her page read a 4 and the club holds a 4, so the two cards agree: only the order the club keeps of its writes says that this 4 is newer than her 6.
  walk("back", door, "a file says 5, the next one puts the 4 back, and her page is still open: the 4 is the newer score, and she is asked", { files: [5, 4], again: false }, (w) => keepsHers(w, ASKS.code, 4));

  walk("same", door, "a file repeats the 4 that is on the card, and her page is still open: she is asked nothing, and her 6 goes in", { files: [4], again: false }, async ({ card, page }) => {
    await expect.poll(async () => (await card.club()).seventh, { timeout: 45_000, message: "the file changed nothing, and her 6 did not go in" }).toBe(6);
    await nothingWaiting(page);
    await askedNothing(page, "she is asked about a file that changed nothing");
    await afterAReload(page, 6);
    expect((await card.club()).seventh).toBe(6);
  });
}
