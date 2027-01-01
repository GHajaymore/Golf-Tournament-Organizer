import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { ABE, BEA, CY, DEE, onto, openApproval, over, rowOf, shortDay } from "./short-cards";
import { dropClub, makeClub, prisma } from "./rounds-fixture";

/**
 * A CARD IS TYPED FOR THE PLAYER THAT WAS CHOSEN (Score entry, 1 Jan 2027).
 *
 *   1. THE PAGE IS DRAWN AND ITS SCRIPT IS FIVE SECONDS AWAY, one bar of signal, and the fourth player is chosen. His card opens
 *      once the page is live, and eighteen scores are stored for HIM. The page used to go back to the first player without a word.
 *   2. The same where the first player's card is already approved: nothing of it moves.
 *   3. THE PLAYER CHOSEN IS WITHDRAWN AT ANOTHER DESK, and the page is read again: it says so by name, chooses nobody, and the
 *      scores typed for him are on nobody's card.
 *
 * Walked with a bare `page.goto` and a choice made BEFORE the page is live, which every other spec waits for: that is the fault.
 */
test.use({ serviceWorkers: "block", actionTimeout: 20_000 });
test.beforeEach(async ({}, info) => {
  test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const HOLES = Array.from({ length: 18 }, (_, i) => i + 1);
const box = (page: Page, hole: number): Locator => page.getByLabel(`Hole ${hole}, par 4`, { exact: true });
const thePicker = (page: Page): Locator => page.getByLabel("Player", { exact: true });
/** As a thumb does while the page's script is still on its way: no `live()` first, on purpose. */
const chooseEarly = async (picker: Locator, id: string): Promise<void> => {
  await picker.selectOption(id);
  const held = await picker.page().evaluate(() => Object.keys(document.querySelector('select[id$="-entry-player"]')!).some((k) => k.startsWith("__react")));
  expect(held, "CONTROL: the page was live before the player was chosen").toBe(false);
};
/** The full card: what a phone is not shown first. */
const fullCard = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Full card" }).click();
  await expect(box(page, 1)).toBeVisible();
};
const strokesOf = async (stageId: string, playerId: string): Promise<(number | null)[]> => {
  const card = await prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { strokes: true } });
  return card ? (JSON.parse(card.strokes) as (number | null)[]) : [];
};

for (const approved of [false, true]) {
  test(`chosen before the page was live, the fourth player's card is the one typed${approved ? ", with the first player's approved" : ""}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const mark = `zz-early-${approved ? "approved" : "blank"}-${testInfo.project.name}`;
    const club = await makeClub(mark, { timeZone: "UTC" });
    try {
      const day = await shortDay(club, "Early Medal", { entries: [ABE, BEA, CY, DEE].map((name) => ({ name })) });
      await onto(context, baseURL!, club, day);
      await page.goto(`/entry?round=${day.round1}`);
      const picker = thePicker(page);
      await live(picker, "the list of players");
      const option = async (n: number) => (await picker.locator("option").nth(n).getAttribute("value"))!;
      const [first, fourth] = [await option(0), await option(3)];
      if (approved) {
        await prisma.scorecard.create({
          data: { eventId: day.eventId, stageId: day.round1, playerId: first, strokes: JSON.stringify(over(0)), status: "approved", certifiedBy: "zz marker", certifiedAt: new Date(), approvedBy: "zz committee", approvedAt: new Date() },
        });
      }

      await page.route("**/_next/static/**/*.js", async (route) => {
        await new Promise((ok) => setTimeout(ok, 5000));
        await route.continue();
      });
      await page.goto(`/entry?round=${day.round1}&again=1`, { waitUntil: "commit" });
      await picker.waitFor({ timeout: 20_000 });
      await chooseEarly(picker, fourth);
      await live(picker, "the list of players");

      await fullCard(page);
      for (const hole of HOLES) await box(page, hole).fill("5");
      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect
        .poll(() => strokesOf(day.round1, fourth), { timeout: 20_000, message: "the eighteen scores are not on the card of the player who was chosen" })
        .toEqual(HOLES.map(() => 5));
      expect(await strokesOf(day.round1, first), "the first player's card was written").toEqual(approved ? over(0) : []);
      await expect(picker).toHaveValue(fourth);
    } finally {
      await dropClub(mark);
    }
  });
}

test("the player chosen is withdrawn at another desk: it is said, nobody is chosen, and his scores go to nobody", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = `zz-early-gone-${testInfo.project.name}`;
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Withdrawn Medal", { entries: [{ name: ABE, strokes: over(0), status: "entered" }, { name: BEA }, { name: CY }, { name: DEE }] });
    await onto(context, baseURL!, club, day);
    const panel = await openApproval(page, day.round1);
    const picker = thePicker(page);
    await live(picker, "the list of players");
    await picker.selectOption(day.id[CY]);
    await fullCard(page);
    for (const hole of [1, 2, 3]) await box(page, hole).fill("7");

    await prisma.player.update({ where: { id: day.id[CY] }, data: { status: "withdrawn" } });
    // The page is read again by a press of its own: another player's card accepted.
    await rowOf(panel, ABE).getByRole("button", { name: "Approve anyway" }).click();
    await expect(page.getByText(`${CY} is no longer in this round.`, { exact: true }), "nothing says where the player went").toBeVisible({ timeout: 20_000 });
    await expect(picker).toHaveValue("");
    await expect(box(page, 1), "a card stands open for nobody").toHaveCount(0);

    await picker.selectOption(day.id[DEE]);
    await expect(box(page, 1)).toHaveValue("");
    await box(page, 1).fill("4");
    await page.getByRole("button", { name: /^Save scorecard/ }).click();
    await expect.poll(() => strokesOf(day.round1, day.id[DEE]), { timeout: 20_000, message: "her card was not saved" }).toEqual(HOLES.map((h) => (h === 1 ? 4 : null)));
    for (const name of [BEA, CY]) expect((await strokesOf(day.round1, day.id[name])).filter((s) => s !== null), `${name}'s card was written`).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});
