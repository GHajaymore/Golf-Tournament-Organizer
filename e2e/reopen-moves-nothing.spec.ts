import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { ABE, BEA, CY, DEE, onto, openApproval, openApproved, over, rowOf, shortDay, type ShortDay } from "./short-cards";
import { dropClub, makeClub, prisma } from "./rounds-fixture";

/**
 * REOPENING A CARD MOVES NO OTHER PLAYER'S PRESS UNDER THE SAME HAND (Score entry, "Approve this round", 1 Jan 2027).
 *
 * A card reopened left its list: every row under it moved up, and the second tap of the same finger reopened the next player's.
 *
 *   1. TWO TAPS WHERE REOPEN STANDS reopen nobody: the first asks by name, and Keep stands in its place. Two taps on the yes
 *      reopen that one card and ask about nobody else.
 *   2. THE OTHERS STAND STILL: with the question answered, every other Reopen is within a pixel of where it was on the page, and
 *      takes a press. Clear scores, which the phone draws under the list, never stands where a Reopen has stood.
 *   3. A PRIZE ALREADY GIVEN is named before the yes: Keep leaves it with its winner, and the yes takes it back.
 *
 * Every place is measured on the PAGE and not on the screen, so a browser that scrolls to hide a move hides nothing here.
 */
test.use({ serviceWorkers: "block", actionTimeout: 20_000 });
test.beforeEach(async ({}, info) => {
  test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const FOUR = [ABE, BEA, CY, DEE];
const ENTRIES = FOUR.map((name, i) => ({ name, strokes: over(i) }));
const PRIZES_WORDS = /Prizes already given on these scores are taken back, and so is the champion\./;

const reopenOf = (group: Locator, name: string) => rowOf(group, name).getByRole("button", { name: "Reopen", exact: true });
const statuses = async (day: ShortDay) => {
  const cards = await prisma.scorecard.findMany({ where: { stageId: day.round1 }, select: { playerId: true, status: true } });
  return Object.fromEntries(FOUR.map((name) => [name, cards.find((c) => c.playerId === day.id[name])?.status]));
};
const allApprovedBut = (...names: string[]) => Object.fromEntries(FOUR.map((name) => [name, names.includes(name) ? "entered" : "approved"]));
type Box = { x: number; y: number; width: number; height: number };
/** Where a press stands on the page, whatever the page has scrolled to. */
const placeOf = async (press: Locator): Promise<Box> => {
  await expect(press).toBeVisible();
  const r = (await press.boundingBox())!;
  const scrolled = await press.page().evaluate(() => ({ x: scrollX, y: scrollY }));
  return { x: r.x + scrolled.x, y: r.y + scrolled.y, width: r.width, height: r.height };
};
const share = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** Two taps of one finger on one pixel, `ms` apart: the button is not looked for again. */
async function twoTaps(page: Page, press: Locator, touch: boolean, ms: number): Promise<void> {
  // To the middle of the window, clear of the bars at its edges.
  const first = (await press.boundingBox())!;
  await page.evaluate((middle) => scrollBy({ top: middle - innerHeight / 2, behavior: "instant" }), first.y + first.height / 2);
  await page.waitForTimeout(250);
  const r = (await press.boundingBox())!;
  const at = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const tap = () => (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
  await tap();
  await page.waitForTimeout(ms);
  await tap();
}
/** The approved cards of the round, listed, and the page live. */
async function approvedCards(page: Page, day: ShortDay): Promise<Locator> {
  const panel = await openApproval(page, day.round1);
  await live(panel.getByRole("button", { name: /clean cards?$/ }), "Approve this round");
  return openApproved(panel, 4);
}

test("two taps where Reopen stands reopen nobody, and two taps on the yes reopen one card", async ({ page, context, baseURL, hasTouch }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-reopen-taps-${testInfo.project.name}`;
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Reopened Medal", { entries: ENTRIES });
    await onto(context, baseURL!, club, day);
    const group = await approvedCards(page, day);

    await test.step("two taps where his Reopen stands: he is asked about by name, and nothing is reopened", async () => {
      await twoTaps(page, reopenOf(group, ABE), !!hasTouch, 300);
      // A tap that did reopen a card has to have the time to be stored.
      await page.waitForTimeout(2000);
      expect(await statuses(day), "a tap where Reopen stands reopened a card").toEqual(allApprovedBut());
      await expect(rowOf(group, ABE).getByText(`Reopen ${ABE}'s card?`, { exact: false })).toBeVisible();
      await expect(rowOf(group, ABE).getByRole("button", { name: "Keep", exact: true })).toBeVisible();
    });

    await test.step("two taps on the yes: his card is reopened, and nobody else is asked about or reopened", async () => {
      await twoTaps(page, rowOf(group, ABE).getByRole("button", { name: "Reopen the card", exact: true }), !!hasTouch, 300);
      await expect(rowOf(group, ABE).getByRole("button", { name: "Approve again", exact: true })).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(1500);
      expect(await statuses(day)).toEqual(allApprovedBut(ABE));
      await expect(group.getByRole("button", { name: "Keep", exact: true }), "the second tap asked about another player").toHaveCount(0);
    });
  } finally {
    await dropClub(mark);
  }
});

test("with one card reopened every other Reopen stands where it stood and takes a press, and Clear scores stands where none has", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-reopen-still-${testInfo.project.name}`;
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Still Medal", { entries: ENTRIES });
    await onto(context, baseURL!, club, day);
    const group = await approvedCards(page, day);
    const others = [BEA, CY, DEE];
    const clearScores = page.getByRole("button", { name: /Clear scores/ });
    const places = async () => {
      const found: Box[] = [];
      for (const name of others) found.push(await placeOf(reopenOf(group, name)));
      return found;
    };
    const before = await places();
    const reopens = [await placeOf(reopenOf(group, ABE)), ...before];
    const clears = [await placeOf(clearScores)];
    const stillThere = async (when: string) => {
      const now = await places();
      const moved = now.map((r, i) => Math.max(Math.abs(r.x - before[i].x), Math.abs(r.y - before[i].y)));
      testInfo.annotations.push({ type: "moved", description: `${when}: ${moved.map((px) => px.toFixed(1)).join(", ")} px` });
      expect(Math.max(...moved), `${when}, another player's Reopen moved`).toBeLessThanOrEqual(1);
      reopens.push(...now);
      clears.push(await placeOf(clearScores));
    };

    await test.step("asked and kept: all where they were", async () => {
      await reopenOf(group, ABE).click();
      await rowOf(group, ABE).getByRole("button", { name: "Keep", exact: true }).click();
      await expect(reopenOf(group, ABE)).toBeVisible();
      await stillThere("after Keep");
      expect(await statuses(day)).toEqual(allApprovedBut());
    });

    await test.step("his card reopened: the others where they were", async () => {
      await reopenOf(group, ABE).click();
      await rowOf(group, ABE).getByRole("button", { name: "Reopen the card", exact: true }).click();
      await expect.poll(() => statuses(day), { timeout: 20_000, message: "his card was not reopened" }).toEqual(allApprovedBut(ABE));
      await expect(page.locator("summary").filter({ hasText: "Approved (3)" }), "the screen has not been drawn again").toBeVisible({ timeout: 20_000 });
      await stillThere("after Reopen");
    });

    await test.step("and each of them takes a press: the next player's card is asked about, and reopened", async () => {
      await reopenOf(group, BEA).click();
      await expect(rowOf(group, BEA).getByText(`Reopen ${BEA}'s card?`, { exact: false })).toBeVisible();
      await rowOf(group, BEA).getByRole("button", { name: "Reopen the card", exact: true }).click();
      await expect.poll(() => statuses(day), { timeout: 20_000, message: "her card was not reopened" }).toEqual(allApprovedBut(ABE, BEA));
    });

    await test.step("reopened by mistake: approved again from its own row", async () => {
      const again = rowOf(group, BEA).getByRole("button", { name: "Approve again", exact: true });
      await expect(again).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
      await again.click();
      await expect.poll(() => statuses(day), { timeout: 20_000, message: "her card was not approved again" }).toEqual(allApprovedBut(ABE));
      await expect(reopenOf(group, BEA)).toBeVisible({ timeout: 20_000 });
      await stillThere("after Approve again");
    });

    const met = clears.flatMap((c) => reopens.filter((r) => share(c, r)));
    expect(met, "Clear scores stands where a Reopen has stood").toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

test("a prize given on the scores is named before a card is reopened: Keep leaves it, the yes takes it back", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-reopen-prize-${testInfo.project.name}`;
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Prize Medal", { entries: ENTRIES });
    const prize = await prisma.prize.create({ data: { eventId: day.eventId, category: "Medal winner", position: 1, amount: 20, winnerId: day.id[ABE] } });
    const winner = async () => (await prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).winnerId;
    await onto(context, baseURL!, club, day);
    const group = await approvedCards(page, day);
    const row = rowOf(group, DEE);

    await reopenOf(group, DEE).click();
    await expect(row.getByText(PRIZES_WORDS), "a prize already given is not spoken of").toBeVisible();
    await row.getByRole("button", { name: "Keep", exact: true }).click();
    await expect(row.getByText(PRIZES_WORDS)).toHaveCount(0);
    expect(await statuses(day)).toEqual(allApprovedBut());
    expect(await winner(), "Keep took the prize back").toBe(day.id[ABE]);

    await reopenOf(group, DEE).click();
    await expect(row.getByText(PRIZES_WORDS)).toBeVisible();
    expect(await winner(), "the prize was taken back before the yes").toBe(day.id[ABE]);
    await row.getByRole("button", { name: "Reopen the card", exact: true }).click();
    await expect.poll(winner, { timeout: 20_000, message: "the prize still has its winner" }).toBeNull();
    expect(await statuses(day)).toEqual(allApprovedBut(DEE));
  } finally {
    await dropClub(mark);
  }
});
