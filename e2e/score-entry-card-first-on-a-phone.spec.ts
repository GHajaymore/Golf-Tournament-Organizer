import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * S5b (WA-28 part 2) — SCORE ENTRY SHOWS THE CARD FIRST ON A PHONE.
 *
 * Journey: score on the course. The person is the secretary (organizer), standing at the tee with a
 * phone. Just before: they launched the round (Rounds). Just after: they press Save scorecard (the
 * save path is untouched by this change).
 *
 * UX delight bar E4: at 393x851 the ENTRY first hole box's top is under 771px (851 less the 80px tab
 * bar) with the Player picker above it. The tools (How to enter, Import scores, Clear scores) come
 * AFTER the card on a phone and stay on the screen (nothing is hidden, so every press is still there).
 * At 1280 they stay above the card, as before. At 320 nothing scrolls sideways.
 *
 * This project's phone is 393x727, not 851 tall, so EVERY test sets its own viewport and the E4 test
 * counts the measurements it took (`measured`), failing if none ran.
 *
 * Fixture: `zz-s5b` club, invented names, `@example.invalid`, dropped in a `finally`.
 */

const FIRST_HOLE_BOX = '[role="img"][aria-label*=", hole "]';

async function build(mark: string) {
  const club = await makeClub(mark);
  const made = await makeEvent(club, "Card First", { status: "live", stages: [{}], players: 4 });
  return { club, eventId: made.event.id };
}

async function open(page: Page) {
  await page.goto(`/entry?bust=${Date.now()}`);
  await expect(page.locator('select[id$="-entry-player"]'), "Score entry has not drawn the Player picker").toBeVisible({ timeout: 30_000 });
  await expect(page.locator(FIRST_HOLE_BOX).first(), "Score entry has not drawn the first hole box").toBeVisible({ timeout: 30_000 });
}

const markFor = (projectName: string, tag: string) =>
  `zz-s5b-${projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${tag}`;

test("at 393x851 the first hole box is on the first screen, under the Player picker, and the tools follow the card", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "e4");
  let measured = 0;
  try {
    const { club, eventId } = await build(mark);
    await signIn(context, baseURL!, club, eventId);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    await page.setViewportSize({ width: 393, height: 851 });
    await open(page);

    const picker = await page.locator('select[id$="-entry-player"]').boundingBox();
    const box = await page.locator(FIRST_HOLE_BOX).first().boundingBox();
    expect(picker && box, "could not measure the picker and the first hole box").toBeTruthy();
    measured++;
    expect(picker!.y, "the Player picker is above the first hole box").toBeLessThan(box!.y);
    expect(box!.y, `the first hole box top (${box!.y}px) must be under 771px at 393x851`).toBeLessThan(771);

    // Nothing is hidden: the tools are still on the page, below the card.
    const importBtn = page.getByRole("button", { name: /Import scores/ });
    await expect(importBtn).toBeVisible();
    const imp = await importBtn.boundingBox();
    expect(imp!.y, "Import scores follows the card on a phone").toBeGreaterThan(box!.y);
    expect(errors, "the screen threw").toEqual([]);

    // The check really ran: a skipped measurement is a failure, not a pass.
    expect(measured, "the E4 measurement did not run").toBe(1);
  } finally {
    await prisma.$disconnect().catch(() => {});
    await dropClub(mark);
  }
});

test("at 1280 the tools stay above the card, as before", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "wide");
  try {
    const { club, eventId } = await build(mark);
    await signIn(context, baseURL!, club, eventId);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    const imp = await page.getByRole("button", { name: /Import scores/ }).boundingBox();
    const box = await page.locator(FIRST_HOLE_BOX).first().boundingBox();
    expect(imp!.y, "Import scores is above the card on a wide screen").toBeLessThan(box!.y);
  } finally {
    await dropClub(mark);
  }
});

test("at 320 Score entry does not scroll sideways", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "narrow");
  try {
    const { club, eventId } = await build(mark);
    await signIn(context, baseURL!, club, eventId);
    await page.setViewportSize({ width: 320, height: 568 });
    await open(page);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, "Score entry scrolls sideways at 320").toBeLessThanOrEqual(0);
  } finally {
    await dropClub(mark);
  }
});
