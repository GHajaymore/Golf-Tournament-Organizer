import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Locator, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, CARD_PARS } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { expectFitsAt320 } from "./overflow";
import { E2E_FORCE_ERROR_KEY } from "./force-error-fixture.mjs";

// Held for later (29 Dec 2026): this spec uses a file of scores, so its requests ask for that door to be open (`src/lib/held-doors.ts`).
test.use({ extraHTTPHeaders: { "x-e2e-open-held-doors": E2E_FORCE_ERROR_KEY } });

/**
 * S5b (WA-28 part 2) — SCORE ENTRY SHOWS THE CARD FIRST ON A PHONE.
 *
 * Journey: score on the course. The person is the secretary (organizer), standing at the tee with a
 * phone. Just before: they launched the round (Rounds). Just after: they press Save scorecard (the
 * save path is untouched by this change).
 *
 * UX delight bar E4: at 393x852 hole 1's score pad starts above 771px (852 less the 80px tab bar)
 * with the Player picker above it. The tools (How to enter, Import scores, Clear scores) come AFTER
 * the card on a phone, on screen AND in the DOM, so Tab and a screen reader meet them in the order
 * they are shown; nothing is hidden, so every press is still there. At 1280 they stay above the
 * card, as before, in both orders. At 320 nothing scrolls sideways (the shared `expectFitsAt320`).
 *
 * WHICH BOX. The fixture draws no tee sheet, so the card is ONE player's: on a phone (the hole view,
 * `max-width: 767px`) hole 1 is a pad of par-relative buttons with its typed box "Strokes on hole 1"
 * under it; at 1280 (the full card) it is the grid's "Hole 1, par N" input. The group view's
 * `role="img"` score boxes are drawn only for a tee group, which this fixture does not have — the
 * first version of this spec waited for those, and they never came.
 *
 * This project's phone is 393x727, not 852 tall, so EVERY test sets its own viewport and the E4 test
 * counts the measurements it took (`measured`), failing if none ran.
 *
 * Fixture: `zz-s5b` club, invented names, `@example.invalid`, dropped in a `finally`.
 */

/** The pictures UI/UX signs from (#1753): the folder CI keeps on a green run too (ci.yml, round.yml). */
const PICTURES = join("test-results", "standard-setup-under-ten-train40-card-first");
async function shoot(page: Page, name: string, fullPage = false): Promise<void> {
  mkdirSync(PICTURES, { recursive: true });
  await page.screenshot({ path: join(PICTURES, `${name}.png`), fullPage });
}

/** The par on hole 1, read from the fixture's card, never assumed. */
const PAR_ONE = CARD_PARS[0];

/** Where hole 1's score is typed: the hole view's box on a phone, the full card's grid box on a wide screen. */
const holeOneBox = (page: Page): Locator =>
  page
    .getByLabel("Strokes on hole 1", { exact: true })
    .or(page.getByLabel(`Hole 1, par ${PAR_ONE}`, { exact: true }))
    .first();

/** The hole view's "Par" button for hole 1: the pad's first row, the first thing a phone presses. */
const parButton = (page: Page): Locator => page.getByRole("button", { name: new RegExp(`^${PAR_ONE}\\s*Par$`) }).first();

const picker = (page: Page): Locator => page.locator('select[id$="-entry-player"]');

/**
 * THE ROUND IS ORDINARY AND READY: a library course with its card, a stroke index and ONE tee set (as
 * `entries-flight-tees.spec.ts` builds it), so Score entry has nothing to warn about and the E4 bar measures
 * the screen a secretary meets on a round that is set up. `noCourse: true` leaves the round with no course
 * at all, which is the other case: its warning stays ABOVE the card, by design.
 */
async function build(mark: string, opts: { noCourse?: boolean } = {}) {
  const club = await makeClub(mark);
  const made = await makeEvent(club, "Card First", { status: "live", stages: [{}], players: 4 });
  const eventId = made.event.id;
  if (!opts.noCourse) {
    const par = CARD_PARS.reduce((a, b) => a + b, 0);
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} Hollins Moss`,
        pars: JSON.stringify(CARD_PARS),
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        yards: JSON.stringify(new Array(18).fill(380)),
      },
    });
    await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 69.8, slopeRating: 120, par } });
    await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
    await prisma.event.update({ where: { id: eventId }, data: { courseId: course.id, course: course.name } });
  }
  return { club, eventId };
}

/** The course rows are the club's, so they go with it; the club's drop does not reach them. */
async function drop(mark: string) {
  await prisma.tee.deleteMany({ where: { course: { name: { startsWith: mark } } } }).catch(() => {});
  await dropClub(mark);
  await prisma.course.deleteMany({ where: { name: { startsWith: mark } } }).catch(() => {});
}

async function open(page: Page) {
  await page.goto(`/entry?bust=${Date.now()}`);
  await expect(picker(page), "Score entry has not drawn the Player picker").toBeVisible({ timeout: 30_000 });
  await expect(holeOneBox(page), "Score entry has not drawn hole 1's score box").toBeVisible({ timeout: 30_000 });
}

/** True when `Import scores` comes after the Player picker in the DOM, which is the order Tab and a screen reader take. */
const importFollowsPicker = (page: Page) =>
  page.evaluate(() => {
    const sel = document.querySelector('select[id$="-entry-player"]');
    const btn = Array.from(document.querySelectorAll("button")).find((b) => /Import scores/.test(b.textContent ?? ""));
    if (!sel || !btn) return null;
    return Boolean(sel.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING);
  });

const markFor = (projectName: string, tag: string) =>
  `zz-s5b-${projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${tag}`;

test("at 393x852 hole 1's pad is on the first screen, under the Player picker, and the tools follow the card", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "e4");
  let measured = 0;
  try {
    const { club, eventId } = await build(mark);
    await signIn(context, baseURL!, club, eventId);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    await page.setViewportSize({ width: 393, height: 852 });
    await open(page);

    // The phone's hole view: the pad is drawn (the view switches once the page runs).
    await expect(parButton(page), "the phone did not open on hole 1's pad").toBeVisible({ timeout: 30_000 });
    const pick = await picker(page).boundingBox();
    const pad = await parButton(page).boundingBox();
    expect(pick && pad, "could not measure the picker and hole 1's pad").toBeTruthy();
    measured++;
    await shoot(page, "first-view-393");
    expect(pick!.y, "the Player picker is above hole 1's pad").toBeLessThan(pad!.y);
    expect(pad!.y, `hole 1's pad top (${pad!.y}px) must be under 771px at 393x852`).toBeLessThan(771);
    // The voice row is not gone: on a phone it follows the pad, and every press is still there.
    const voice = await page.getByRole("button", { name: /Voice entry/ }).boundingBox();
    expect(voice, "Voice entry is not on the page").toBeTruthy();
    expect(voice!.y, "on a phone Voice entry follows hole 1's pad").toBeGreaterThan(pad!.y);

    // Nothing is hidden: the tools are still on the page, below the card.
    const importBtn = page.getByRole("button", { name: /Import scores/ });
    await expect(importBtn).toBeVisible();
    const imp = await importBtn.boundingBox();
    expect(imp!.y, "Import scores follows the card on a phone").toBeGreaterThan(pad!.y);
    await shoot(page, "tools-closed-393", true);

    // And in the order a keyboard and a screen reader take: the DOM follows what is shown.
    await expect
      .poll(() => importFollowsPicker(page), { message: "on a phone Import scores is drawn after the card but still comes before it in the DOM (Tab order)", timeout: 10_000 })
      .toBe(true);
    expect(errors, "the screen threw").toEqual([]);

    // The check really ran: a skipped measurement is a failure, not a pass.
    expect(measured, "the E4 measurement did not run").toBe(1);
  } finally {
    await prisma.$disconnect().catch(() => {});
    await drop(mark);
  }
});

test("turning the phone keeps a pasted import and draws the tools above the card", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "turn");
  try {
    const { club, eventId } = await build(mark);
    await signIn(context, baseURL!, club, eventId);
    await page.setViewportSize({ width: 393, height: 852 });
    await open(page);
    // The DOM order is chosen once, when the page first runs on a phone.
    await expect
      .poll(() => importFollowsPicker(page), { message: "on a phone Import scores follows the picker in the DOM", timeout: 10_000 })
      .toBe(true);
    await page.getByRole("button", { name: /Import scores/ }).click();
    const file = page.locator('textarea[id^="score-import-"]');
    await expect(file, "the import did not open").toBeVisible({ timeout: 30_000 });
    await shoot(page, "tools-open-393", true);
    await file.fill("Player,1\nzz pasted row,4");
    let measured = 0;
    for (const size of [{ width: 852, height: 393 }, { width: 393, height: 852 }]) {
      await page.setViewportSize(size);
      await expect(file, `the pasted file was lost at ${size.width}px`).toHaveValue(/zz pasted row/);
      await shoot(page, `import-pasted-after-turn-${size.width}x${size.height}`, true);
      const tools = await page.getByRole("button", { name: /Close import/ }).boundingBox();
      const card = await picker(page).boundingBox();
      expect(tools && card, "could not measure the tools and the picker").toBeTruthy();
      measured++;
      if (size.width > 599) expect(tools!.y, "turned wide, the tools are above the card").toBeLessThan(card!.y);
      else expect(tools!.y, "back on a phone, the tools are below the card").toBeGreaterThan(card!.y);
    }
    expect(measured, "the turn measurements did not run").toBe(2);
  } finally {
    await prisma.$disconnect().catch(() => {});
    await drop(mark);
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
    const box = await holeOneBox(page).boundingBox();
    expect(imp && box, "could not measure Import scores and hole 1's box").toBeTruthy();
    expect(imp!.y, "Import scores is above the card on a wide screen").toBeLessThan(box!.y);
    expect(await importFollowsPicker(page), "on a wide screen Import scores comes before the card in the DOM too").toBe(false);
  } finally {
    await drop(mark);
  }
});

test("a round with no course keeps its warning above the card on a phone", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "nocourse");
  try {
    const { club, eventId } = await build(mark, { noCourse: true });
    await signIn(context, baseURL!, club, eventId);
    await page.setViewportSize({ width: 393, height: 852 });
    await open(page);
    const warning = page.getByText("No course set for this round");
    await expect(warning, "the no-course warning is not drawn").toBeVisible({ timeout: 30_000 });
    const warn = await warning.boundingBox();
    const card = await picker(page).boundingBox();
    expect(warn && card, "could not measure the warning and the Player picker").toBeTruthy();
    expect(warn!.y, "the no-course warning stays above the card on a phone").toBeLessThan(card!.y);
  } finally {
    await prisma.$disconnect().catch(() => {});
    await drop(mark);
  }
});

test("at 320 Score entry does not scroll sideways", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "narrow");
  try {
    const { club, eventId } = await build(mark);
    await signIn(context, baseURL!, club, eventId);
    await open(page);
    // The shared check: it sets 320x568, reloads, and asserts the page, the screen and the named controls fit.
    await expectFitsAt320(page, page.locator("main"), "Score entry", [picker(page), parButton(page)]);
  } finally {
    await drop(mark);
  }
});
