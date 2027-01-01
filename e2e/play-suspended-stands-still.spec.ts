import { test, expect, closeAll, type BrowserContext, type Locator, type Page } from "./coverage";
import { prisma, dropClub, signInWith } from "./rounds-fixture";
import { live } from "./live";
import { DOORS, aDevice, hole, otherErrors, ownCard } from "./own-card";

/**
 * PLAY IS SUSPENDED WHILE A SCORE IS BEING PRESSED (page 83, row 1; QA 80.2 d; 1 Jan 2027).
 *
 * A member has the 7th open on her own card, her thumb on its way to the 5. The committee suspends play from the desk, and her
 * screen is told by itself. Three things are owed to her at once:
 *
 *   the pad's top does not move    the notice may not come in over the pad and push the keys down under the thumb
 *   the words are on the screen    "Play is suspended", where she is looking, wherever the page is scrolled
 *   a tap on 5 counts              the tap comes down on the PIXEL where the 5 stood before, and the club holds a 5 on the 7th
 *
 * At 393 and at 320. The tap is `page.mouse` on a remembered spot, as a finger is; the figure is read from the club's row.
 * CONTROL: with nothing suspended the same tap puts the 5 in, so a red row above is the notice's doing and not the tap's.
 *
 * SCROLL ANCHORING IS OFF HERE. A browser that has it holds the pad still at some places of the page and not at others; a phone
 * without it (Safari) shows every one.
 */

// Two devices, and the club's rows read between them: nothing may be answered by a worker.
test.use({ serviceWorkers: "block" });

const PHONES = ["phone", "small-phone"];
const SEVENTH = 7;

const pad = (page: Page): Locator => page.getByRole("group", { name: `Score for hole ${SEVENTH}`, exact: true });
const five = (page: Page): Locator => pad(page).getByRole("button", { name: /^5\D/ });
const told = (page: Page): Locator => page.getByRole("alert").filter({ hasText: "Play is suspended" });
const middleOf = async (control: Locator) => {
  const r = (await control.boundingBox())!;
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
};
/** Where the pad's top is on the SCREEN: what a thumb over it sees. */
const padTop = async (page: Page) => Math.round((await pad(page).boundingBox())!.y);
/** The button at a spot of the screen, by its name. */
const at = (page: Page, spot: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const b = document.elementFromPoint(x, y)?.closest("button");
    return b ? `"${(b.getAttribute("aria-label") ?? b.textContent ?? "").trim()}"` : "no button";
  }, spot);

type Walk = { card: Awaited<ReturnType<typeof ownCard>>; phone: Page; desk: () => Promise<Page>; spot: { x: number; y: number }; top: number };

/** Her card with the 7th open and the 5 a little under the middle of the screen; the desk is another device. */
function walk(name: string, title: string, body: (w: Walk, note: (said: string) => void) => Promise<void>) {
  test(title, async ({ browser, baseURL }, info) => {
    test.skip(!PHONES.includes(info.project.name), "a player's own card on a phone, at 393 and at 320");
    test.setTimeout(180_000);
    const mark = `zz-siren-${name}-${info.project.name}-${info.workerIndex}`;
    const errors: string[] = [];
    const open: BrowserContext[] = [];
    try {
      const card = await ownCard(mark, DOORS[1]);
      const { page: phone } = await card.phone(browser, baseURL!, info.project.use, errors, "her phone", open);
      await phone.addStyleTag({ content: "* { overflow-anchor: none !important }" });
      // By its class and not its name: this is read in the page's own script world (e2e/firefox-two-worlds.ts).
      await live(phone.locator(".hole-nav-btn"), "her phone");
      await hole(phone, SEVENTH).click();
      await expect(five(phone), "CONTROL: the 7th's pad did not open with a 5 on it").toBeVisible();
      await five(phone).scrollIntoViewIfNeeded();
      const { y } = await middleOf(five(phone));
      await phone.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), y);
      await phone.waitForTimeout(400);
      expect((await card.club()).seventh, "CONTROL: the club's 7th is not the 4 this walk starts from").toBe(4);
      const desk = async () => {
        const ctx = await aDevice(browser, baseURL!, info.project.use, open);
        await signInWith(ctx, baseURL!, card.society.session, card.eventId);
        return ctx.newPage();
      };
      await body({ card, phone, desk, spot: await middleOf(five(phone)), top: await padTop(phone) }, (said) => info.annotations.push({ type: "seen", description: said }));
      expect(otherErrors(errors)).toEqual([]);
    } finally {
      await closeAll(...open);
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}

/** The tap, and the club's 7th once the card has sent it (the 4 it was, where nothing came of the tap). */
async function tapAndRead(w: Walk): Promise<{ cameDownOn: string; seventh: number | null }> {
  const cameDownOn = await at(w.phone, w.spot);
  await w.phone.mouse.click(w.spot.x, w.spot.y);
  await expect
    .poll(async () => (await w.card.club()).seventh, { timeout: 15_000 })
    .not.toBe(4)
    .catch(() => undefined);
  return { cameDownOn, seventh: (await w.card.club()).seventh };
}

walk("told", "the 7th is open and play is suspended from the desk: the pad's top does not move, the words are on the screen, and a tap on 5 counts", async (w, note) => {
  const desk = await w.desk();
  await desk.goto(`/dashboard?bust=${Date.now()}`);
  const suspend = desk.getByRole("button", { name: "Suspend play" });
  await expect(suspend, "CONTROL: the desk is not offered Suspend play on a day of play").toBeEnabled({ timeout: 30_000 });
  await live(suspend, "the desk");
  await suspend.click();
  await desk.getByRole("button", { name: "Suspend play now" }).click();
  await expect
    .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: w.card.eventId }, select: { playSuspendedAt: true } })).playSuspendedAt !== null, {
      timeout: 20_000,
      message: "CONTROL: the desk's press did not suspend play",
    })
    .toBe(true);

  // Her screen asks every twenty seconds. Nothing here reloads it or touches it.
  await expect(told(w.phone), "CONTROL: her open screen was never told that play is suspended").toBeAttached({ timeout: 45_000 });
  await w.phone.waitForTimeout(600);
  const movedPx = (await padTop(w.phone)) - w.top;
  const words = await told(w.phone).boundingBox();
  const height = w.phone.viewportSize()!.height;
  const wordsOnScreen = !!words && words.y + words.height > 0 && words.y < height;
  const { cameDownOn, seventh } = await tapAndRead(w);
  note(`the pad's top moved ${movedPx} px as the notice came; the words stand ${words ? `${Math.round(words.y)} px down a screen of ${height}` : "nowhere"}; the tap where the 5 stood came down on ${cameDownOn}; the club's 7th is ${seventh}`);
  expect(
    { "the pad's top moved, px": movedPx, "the words are on the screen": wordsOnScreen, "the club's 7th after a tap on 5": seventh },
    `play suspended under a thumb: the tap where the 5 stood came down on ${cameDownOn}`,
  ).toEqual({ "the pad's top moved, px": 0, "the words are on the screen": true, "the club's 7th after a tap on 5": 5 });
});

walk("control", "CONTROL: nothing is suspended, the 7th is open: a tap where the 5 stands puts a 5 on the 7th", async (w, note) => {
  await w.phone.waitForTimeout(600);
  const movedPx = (await padTop(w.phone)) - w.top;
  const { cameDownOn, seventh } = await tapAndRead(w);
  note(`the pad's top moved ${movedPx} px; the tap came down on ${cameDownOn}; the club's 7th is ${seventh}`);
  expect({ movedPx, seventh }, `CONTROL: with nothing suspended the tap came down on ${cameDownOn}`).toEqual({ movedPx: 0, seventh: 5 });
});
