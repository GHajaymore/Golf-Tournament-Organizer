import { test, expect, type Page } from "./coverage";
import { live } from "./live";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8"));

test.use({ storageState: join(process.cwd(), ".e2e", "player.json") });

/**
 * Put the card back afterwards.
 *
 * These tests enter a hole, and the whole point of the feature is that the
 * hole eventually reaches the server — so this spec MUTATES the shared
 * fixture, once per test per viewport. `player.spec` asserts that card's exact
 * shape ("nine of eighteen holes in"), and nine runs of this file quietly took
 * it to eighteen and turned three of its tests red.
 *
 * Restoring here rather than making the other spec tolerate a moving fixture:
 * a test suite where every assertion has to be written around the damage some
 * other file does is one nobody can reason about.
 */
test.afterAll(async () => {
  const prisma = new PrismaClient();
  try {
    const { stageId, playerId, strokes } = data.partialCard;
    await prisma.scorecard.updateMany({
      where: { stageId, playerId },
      data: { strokes: JSON.stringify(strokes), status: "entered" },
    });
  } finally {
    await prisma.$disconnect();
  }
});

/**
 * A hole entered with no signal must not be lost.
 *
 * The scoring screen wrote on a debounce and kept the strokes nowhere but
 * React state. A scorer behind the 12th with no signal, who then locked their
 * phone or let the tab be evicted, LOST the holes they had entered — and the
 * screen went on showing them, so they had no reason to re-enter anything.
 *
 * That is the worst failure this app can have. A wrong number is correctable
 * by anybody who was there; a hole nobody recorded is gone, and the player
 * finds out at the scorer's table.
 *
 * These run with the network genuinely cut at the browser, not with a mocked
 * fetch — because the thing under test is what the DEVICE keeps when a request
 * cannot leave it, and a stubbed failure would not exercise that at all.
 */

test("a hole entered with no signal is kept on the phone", async ({ page, context }) => {
  await page.goto("/me/card");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Hole", { exact: true })).toBeVisible();

  await context.setOffline(true);

  const before = await page.locator('[aria-label*=", complete"]').count();
  await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();
  await expect(page.locator('[aria-label*=", complete"]')).toHaveCount(before + 1);

  // THE ASSERTION THAT MATTERS: the strokes are on the device, not merely in
  // memory. Reading localStorage is the point — a hole that exists only in a
  // React ref dies with the tab.
  const stored = await page.evaluate(() => {
    const key = Object.keys(window.localStorage).find((k) =>
      k.startsWith("tourneyhq:pending-card:"),
    );
    return key ? window.localStorage.getItem(key) : null;
  });
  expect(stored, "the card was not written to the device").not.toBeNull();
  expect(JSON.parse(stored!).some((n: number | null) => n != null)).toBe(true);

  /**
   * Back online, and WAIT for the hole to land before this test is over.
   *
   * This used to stop at `setOffline(false)`, which starts the replay and does
   * not wait for it. The write was still in flight when the NEXT test loaded
   * the card: that test read the revision as it stood, this one's write landed
   * a moment later, and the next queued card was refused — "This card also
   * changed elsewhere — choose which to keep."
   *
   * Which was true. A queued card is written whole and the server is right to
   * refuse one built on a revision that has moved; the fault was this line
   * leaving a write in flight across a test boundary. It showed up as a
   * timeout on `/saved/i` in the test after this one, on whichever of the three
   * viewports lost the race, so it read as flake rather than as this.
   *
   * The `online` event is dispatched rather than assumed: the drain is what is
   * being waited for, so it has to be provoked deterministically and not left
   * to whether the browser happened to fire one.
   */
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect
    .poll(
      async () =>
        page.evaluate(() =>
          Object.keys(window.localStorage).filter((k) =>
            k.startsWith("tourneyhq:pending-card:"),
          ).length,
        ),
      { timeout: 20_000 },
    )
    .toBe(0);
});

test("it tells the scorer the truth: kept, not failed", async ({ page, context }) => {
  await page.goto("/me/card");
  await page.waitForLoadState("networkidle");

  await context.setOffline(true);
  await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();

  /**
   * The old wording was "Not saved… check your signal and tap a hole again",
   * which is now false in the case that matters most. A scorer told that
   * stands on a tee hunting for a bar of signal instead of playing their shot.
   */
  const status = page.locator('[role="status"]');
  await expect(status).toContainText(/no signal/i, { timeout: 10_000 });
  await expect(status).toContainText(/saved on this phone/i);
  await expect(status).not.toContainText(/not saved/i);

  /**
   * DRAIN BEFORE ENDING — the same reason spelled out on the test above, which
   * got this treatment and left this one without it.
   *
   * `setOffline(false)` starts the replay and does not wait for it, so the
   * write was still in flight when the NEXT test loaded the card. That test
   * read the revision as it stood, this one's write landed a moment later, and
   * the queued card was refused: "This card also changed elsewhere — choose
   * which to keep."
   *
   * Which is correct behaviour. A queued card is written whole and the server
   * is right to refuse one built on a revision that has moved; the fault was
   * this test leaving a write in flight across a test boundary.
   *
   * It surfaced on 2026-09-08 as a `/saved/i` timeout in the test below, on
   * the phone leg only — so it read as flake, twice, which is exactly what the
   * comment above predicted it would read as.
   */
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect
    .poll(
      async () =>
        page.evaluate(() =>
          Object.keys(window.localStorage).filter((k) =>
            k.startsWith("tourneyhq:pending-card:"),
          ).length,
        ),
      { timeout: 20_000 },
    )
    .toBe(0);
});

test("and sends it by itself when the signal comes back", async ({ page, context }) => {
  await page.goto("/me/card");
  await page.waitForLoadState("networkidle");

  await context.setOffline(true);
  await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();
  await expect(page.locator('[role="status"]')).toContainText(/no signal/i, { timeout: 10_000 });

  // Coming back into coverage must not need a tap. A scorer who has walked to
  // the next tee is not looking at the phone, and a queue that waits for
  // attention is a queue that never drains.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  // "Sent", the word for the server having it (2026-10-25). This read /saved/i, which "No signal — your
  // holes are saved on this phone" satisfies before anything has gone anywhere.
  await expect(page.locator('[role="status"]')).toContainText(/Sent — \d+ of \d+ holes in/, { timeout: 20_000 });

  // And the device copy is released only once the server has it — until then
  // there would be a moment where neither side holds the scorer's holes.
  await expect
    .poll(
      async () =>
        page.evaluate(() =>
          Object.keys(window.localStorage).filter((k) =>
            k.startsWith("tourneyhq:pending-card:"),
          ).length,
        ),
      { timeout: 20_000 },
    )
    .toBe(0);
});

/**
 * The other half of scoring offline: the card can have MOVED while you were gone.
 *
 * Only the holes this phone changed are its own to send (13 Dec 2026). A hole only
 * the committee changed is taken in and said; a hole BOTH changed is put to the
 * person, and nothing is written over until they choose. The rule itself is
 * asserted against real rows in `card-conflict.audit.test.ts`; what these prove
 * is that it reaches the person holding the phone, which is the only place the
 * choice can be made.
 */

/** The hole the pad is on, 0 for the 1st: the one the next press scores. */
async function holeOnThePad(page: Page): Promise<number> {
  const at = page.locator('.hole-nav-btn[aria-current="true"]');
  await expect(at, "no hole is open on the card").toHaveCount(1);
  return Number(/^Hole (\d+)/.exec((await at.getAttribute("aria-label")) ?? "")?.[1]) - 1;
}

/** Edit the stored card behind the browser, the way an organizer would. Answers with the score it wrote. */
async function committeeEdits(index: number, wanted: number): Promise<number> {
  const prisma = new PrismaClient();
  try {
    const { stageId, playerId } = data.partialCard;
    const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId }, select: { strokes: true } });
    const card = JSON.parse(row.strokes) as (number | null)[];
    /**
     * AN EDIT THAT CHANGES NOTHING IS NOT AN EDIT: the score asked for, unless the card already says it, then one fewer.
     *
     * The second test below used to make the same correction as the first, over a card the first had already left saying
     * exactly that, so there was nothing to conflict with, and it passed most nights on an accident (the phone sent its
     * card twice at once and conflicted with itself). Found 2026-10-13 by running the pair twenty-five times.
     */
    card[index] = card[index] === wanted ? wanted - 1 : wanted;
    await prisma.scorecard.updateMany({ where: { stageId, playerId }, data: { strokes: JSON.stringify(card) } });
    return card[index]!;
  } finally {
    await prisma.$disconnect();
  }
}

/** One hole as the club's row holds it. */
async function storedHole(index: number): Promise<number | null> {
  const prisma = new PrismaClient();
  try {
    const { stageId, playerId } = data.partialCard;
    const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId }, select: { strokes: true } });
    return (JSON.parse(row.strokes) as (number | null)[])[index] ?? null;
  } finally {
    await prisma.$disconnect();
  }
}

test("a card changed while you were offline asks instead of overwriting", async ({ page, context }) => {
  await page.goto("/me/card");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Hole", { exact: true })).toBeVisible();
  const hole = await holeOnThePad(page);

  await context.setOffline(true);
  await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();
  await expect(page.locator('[role="status"]')).toContainText(/no signal/i, { timeout: 10_000 });

  // While the phone is out of coverage, the committee enters 9 for the hole just scored here at par.
  const corrected = await committeeEdits(hole, 9);

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  // The queued write must NOT land. A person is asked which card is right.
  const chooser = page.getByRole("alertdialog");
  await expect(chooser).toBeVisible({ timeout: 20_000 });
  await expect(chooser).toContainText(/changed while you were out of signal/i);
  await expect(chooser.getByRole("button", { name: /use theirs/i })).toBeVisible();
  await expect(chooser.getByRole("button", { name: /keep mine/i })).toBeVisible();

  // And it shows the hole in dispute rather than all eighteen — a decision
  // nobody can make by scanning two full rows on a phone.
  await expect(chooser).toContainText(String(corrected));
  await expect(chooser.locator("thead th"), "the question is about one hole, and lists others").toHaveCount(2);
  expect(await storedHole(hole), "the phone wrote over the committee's figure before anybody chose").toBe(corrected);
});

test("a hole only the committee changed is taken in and said, and yours goes too", async ({ page, context }) => {
  await page.goto("/me/card");
  await live(page.getByRole("button", { name: /Par$/ }), "the score pad");
  const hole = await holeOnThePad(page);
  expect(hole, "the hole scored here must not be the one the committee corrects").toBeGreaterThan(0);

  await context.setOffline(true);
  await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();
  await expect(page.locator('[role="status"]')).toContainText(/no signal/i, { timeout: 10_000 });

  // While the phone is out of coverage, the committee corrects the 1st.
  const corrected = await committeeEdits(0, 9);

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect(page.getByText(`Your card was changed at the club or on another phone. Hole 1 is now ${corrected}.`)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => storedHole(hole), { message: "the hole scored with no signal never reached the club", timeout: 20_000 }).not.toBeNull();
  expect(await storedHole(0), "the committee's correction was written over").toBe(corrected);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("taking their card clears the queue without sending anything", async ({ page, context }) => {
  await page.goto("/me/card");
  await page.waitForLoadState("networkidle");
  const hole = await holeOnThePad(page);

  await context.setOffline(true);
  await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();
  await expect(page.locator('[role="status"]')).toContainText(/no signal/i, { timeout: 10_000 });

  const theirs = await committeeEdits(hole, 9);

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  const chooser = page.getByRole("alertdialog");
  await expect(chooser).toBeVisible({ timeout: 20_000 });

  /**
   * ITS GEOMETRY, MEASURED HERE BECAUSE THIS IS WHERE IT IS ALREADY OPEN.
   *
   * `e2e/dialog.spec.ts` measures the app's other two dialogs, and cannot
   * measure this one: reaching it means going offline, entering a hole, being
   * overwritten and coming back online, which is the whole of this test. So
   * the assertion lives with the setup rather than the setup being written
   * twice.
   *
   * WHY IT IS WORTH ASSERTING AT ALL. This is the intermittent CLAUDE.md has
   * an entry about, and every failing log shares `element is not stable` →
   * `outside of the viewport` → `element was detached from the DOM`. The
   * middle one is a geometry claim, and until now nothing in this suite had
   * ever measured the geometry of the thing making it.
   *
   * It is also NOT A MODAL, which is the part that makes "outside of the
   * viewport" possible at all: a centred overlay cannot be outside the
   * viewport, and this is a `<section className="card">` sitting inline in the
   * scorecard's page flow, so Playwright must scroll to it before it can
   * click. That is a fact about the shape, not a diagnosis — the
   * `usePendingCard` timer fix has its own evidence — but if this assertion
   * ever fails, the geometry theory stops being speculation.
   */
  {
    const width = page.viewportSize()?.width ?? 0;
    const box = await chooser.boundingBox();
    expect(box, "the card chooser has no box").not.toBeNull();
    expect(
      Math.round(box!.width),
      `the card chooser is ${Math.round(box!.width)}px in a ${width}px viewport`,
    ).toBeLessThanOrEqual(width);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth, `the chooser pushed the page to ${scrollWidth}px`).toBeLessThanOrEqual(width);
  }

  await chooser.getByRole("button", { name: /use theirs/i }).click();

  // The disagreement is over, so the chooser goes.
  await expect(chooser).toBeHidden();

  // The device copy is released. Leaving it would resurrect the discarded card
  // on the next reload — the scorer would be asked the same question forever.
  await expect
    .poll(
      async () =>
        page.evaluate(() =>
          Object.keys(window.localStorage).filter((k) =>
            k.startsWith("tourneyhq:pending-card:"),
          ).length,
        ),
      { timeout: 20_000 },
    )
    .toBe(0);
  expect(await storedHole(hole), "taking their card sent something over it").toBe(theirs);
});
