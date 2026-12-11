import { test, expect } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expectAtLeastPx } from "./at-least-px";

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8"));

test.use({ storageState: join(process.cwd(), ".e2e", "player.json") });

/**
 * The player shell, which until now had never been opened.
 *
 * It was built, typechecked, unit-tested and committed without a single one
 * of its four screens being displayed — and it shipped carrying a bug that
 * would have written a blank card over a round already played. These are the
 * checks that would have caught it, and they are cheap to keep.
 */

test("a player lands in their own app, not the console", async ({ page }) => {
  await page.goto("/");
  // landingScreenFor sends a player to /me; the console's sidebar must not
  // be what a player sees first.
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.locator("nav[aria-label='Sections']")).toBeVisible();
});

test("Today answers the three questions a player actually has", async ({ page }) => {
  await page.goto("/me");

  // Who I am out with, from the drawn tee sheet. This player is mid-round
  // (thru 9), so since 2026-10-06 their group is under More — a player on the
  // course is standing with them; before the round it leads the screen.
  await openMore(page);
  await expect(page.getByText("08:10")).toBeVisible();
  await expect(page.getByText(/With .*Marcus Webb/)).toBeVisible();

  // What my card still needs. The fixture leaves nine holes in. Read off the
  // panel's headline — the footer that also said "9 of 18 holes in" was the
  // same fact a third time and went on 2026-09-19.
  await expect(page.getByText(`YOUR CARD · THRU ${data.partialHolesFilled}`)).toBeVisible();
});

test("My card opens on the holes already returned", async ({ page }) => {
  // The regression: it opened blank, and Save would then have erased the
  // nine holes this player had entered at the turn.
  await page.goto("/me/card");

  const scored = page.locator('[aria-label*=", complete"]');
  await expect(scored).toHaveCount(data.partialHolesFilled);
  await expect(page.getByText(`${data.partialHolesFilled} of 18 holes in`)).toBeVisible();

  // And it will not let a half-finished card be certified: since 2026-10-05
  // the button is not there until the last hole is in.
  await expect(page.getByRole("button", { name: /Certify/ })).toHaveCount(0);
});

test("entering a hole advances and updates the running score", async ({ page }) => {
  await page.goto("/me/card");

  // Hole 10 is the first unscored one, so the card opens there.
  await expect(page.getByText("Hole", { exact: true })).toBeVisible();
  const before = await page.locator('[aria-label*=", complete"]').count();

  await page.getByRole("button", { name: /^4Par$|Par$/ }).first().click();
  await expect(page.locator('[aria-label*=", complete"]')).toHaveCount(before + 1);
});

/**
 * A DOUBLE-TAP KEEPS THE SCORE (2026-10-09). The pad toggled: tapping the
 * chosen value cleared it, and the card moves on 160ms after a tap — so a
 * double-tap set the hole, cleared it, then advanced past a blank hole with
 * nothing said. Walked on a member's phone: her first two holes, gone.
 */
test("a double-tap on a score keeps it", async ({ page }) => {
  // The page's own clock is held (B117), so "a second tap 80ms later, before the card moves" is
  // exact and not the runner's speed: the card moves on at 160ms, a plain second click could
  // otherwise wait out the pad and score the NEXT hole.
  await page.clock.install();
  await page.goto("/me/card");
  await page.clock.pauseAt(new Date(Date.now() + 5_000));
  const scored = page.locator('[aria-label*=", complete"]');
  const before = await scored.count();

  const hole = await page.getByRole("textbox", { name: /^Strokes on hole \d+$/ }).getAttribute("aria-label");
  const n = hole!.replace(/\D+/g, "");
  const chip = page.getByRole("button", { name: new RegExp(`^Hole ${n},`) });
  const par = page.getByRole("button", { name: /^\d+\s*Par$/ }).first();
  try {
    await par.click();
    await page.clock.runFor(80);
    await par.click({ force: true }); // the same hole: the card has not moved yet
    // Past the advance and the save's debounce.
    await page.clock.runFor(1500);
    await page.clock.resume();
    await expect(scored, "the second tap cleared the hole the first one set").toHaveCount(before + 1);
    await expect(chip).toHaveAttribute("data-sync", "sent");
  } finally {
    // Put the shared fixture back — the other projects read "thru 9" off it.
    // Let the card settle (every hole this test scored has been sent, or is not scored), then
    // clear EVERY scored hole from n on, not only the one this test meant to score: a tap that got
    // through the pad scores a hole nobody played. Cleared the deliberate way: back to the hole,
    // empty "Other".
    await page.clock.resume();
    await page.goto("/me/card");
    await expect(page.getByRole("button", { name: /^Hole \d+,/ }).first(), "the card has not drawn its holes").toBeVisible();
    await expect(page.locator('[data-sync="phone"]'), "the card is still sending").toHaveCount(0);
    const extra = await scored.evaluateAll((els, from) => els
      .map((el) => Number(/^Hole (\d+),/.exec(el.getAttribute("aria-label") ?? "")?.[1]))
      .filter((h) => h >= from), Number(n));
    for (const h of extra.sort((a, b) => b - a)) {
      await page.getByRole("button", { name: new RegExp(`^Hole ${h},`) }).click();
      await page.getByRole("textbox", { name: `Strokes on hole ${h}` }).fill("");
    }
    await expect(scored).toHaveCount(before);
    // The clears must reach the server too: a cleared, saved hole reads "none" (holeSyncs).
    for (const h of extra) await expect(page.getByRole("button", { name: new RegExp(`^Hole ${h},`) })).toHaveAttribute("data-sync", "none");
    await page.reload();
    await expect(scored, "the fixture kept the hole this test scored").toHaveCount(before);
  }
});

/**
 * A QUICK SECOND TAP DOES NOT SCORE THE NEXT HOLE (B117, 2026-11-23). The card
 * moves on 160ms after a tap; a second tap just after landed on the NEXT
 * hole's pad and scored a hole nobody played. The page's own clock is held
 * (`page.clock`, as honest-card.spec.ts does), so the gaps are exact and not
 * the runner's speed. The window runs 400ms from the TAP: a tap 260ms after it
 * (100ms into the new hole) finds the pad aria-disabled and is dropped, with
 * its note; a tap 460ms after it scores; then reload and look at the server.
 */
test("a second tap just after the card moves on leaves the next hole unscored", async ({ page }) => {
  await page.clock.install();
  await page.goto("/me/card");
  await page.clock.pauseAt(new Date(Date.now() + 5_000));
  const scored = page.locator('[aria-label*=", complete"]');
  const before = await scored.count();

  const first = await page.getByRole("textbox", { name: /^Strokes on hole \d+$/ }).getAttribute("aria-label");
  const n = Number(first!.replace(/\D+/g, ""));
  const chip = (h: number) => page.getByRole("button", { name: new RegExp(`^Hole ${h},`) });
  const par = () => page.getByRole("button", { name: /^\d+\s*Par$/ }).first();
  try {
    await par().click();
    await page.clock.runFor(160); // the card's own advance
    await expect(page.getByRole("textbox", { name: `Strokes on hole ${n + 1}` })).toBeVisible();

    await page.clock.runFor(100); // 260ms after the tap: inside the 400ms window
    await expect(par(), "the pad did not say it was holding").toHaveAttribute("aria-disabled", "true");
    const padBefore = await par().boundingBox();
    // A person does not wait for the pad, and a plain click would wait for it under the held clock.
    // The click event goes to the button itself, not to a coordinate (a short phone's fixed tab bar
    // can sit over the pad's position), so it lands inside the window without actionability.
    await par().dispatchEvent("click");
    await expect(page.getByTestId("tap-not-taken"), "a dropped tap said nothing").toContainText(`Hole ${n + 1}`);
    const padAfter = await par().boundingBox();
    expect(padAfter?.y, "the note pushed the pad down under the player's thumb").toBe(padBefore?.y);
    await expect(chip(n + 1), "the second tap scored the next hole").toHaveAttribute("aria-label", /not scored/);

    await page.clock.runFor(200); // 460ms after the tap: past the window, a deliberate tap scores
    await expect(par()).toBeEnabled();
    await par().click();
    await expect(chip(n + 1)).toHaveAttribute("aria-label", /complete/);

    // Let the saves go out, wait on hole n+1's own "sent", then look at the server's copy.
    await page.clock.resume();
    await expect(chip(n + 1)).toHaveAttribute("data-sync", "sent");
    await expect(chip(n)).toHaveAttribute("data-sync", "sent");
    await page.reload();
    await expect(scored, "holes n and n+1 scored, nothing else").toHaveCount(before + 2);
    await expect(chip(n + 2)).toHaveAttribute("aria-label", /not scored/);
  } finally {
    // Put the shared fixture back: clear both holes the deliberate way. Start from the card
    // itself, whatever page a failed step left the browser on.
    await page.clock.resume();
    await page.goto("/me/card");
    for (const h of [n + 1, n]) {
      await chip(h).click();
      await page.getByRole("textbox", { name: `Strokes on hole ${h}` }).fill("");
    }
    await expect(scored).toHaveCount(before);
    // The clears must reach the server too, or the shared fixture keeps the holes.
    // A cleared, saved hole reads "none" (holeSyncs, pending-card.ts), never "sent".
    for (const h of [n + 1, n]) await expect(chip(h)).toHaveAttribute("data-sync", "none");
    await page.reload();
    await expect(scored, "the fixture kept a hole this test scored").toHaveCount(before);
  }
});

/**
 * A TWO-DIGIT SCORE TYPED AT A HUMAN PACE IS THAT SCORE (2026-10-09). "Other"
 * moved the card on at every keystroke, so a 10 typed as "1" … "0" recorded
 * an ACE on a par 4 and threw the "0" at the next hole — walked on a member's
 * phone: GROSS 1, TO PAR -3.
 */
test("a 10 typed slowly into Other is a 10, on the hole it was typed on", async ({ page }) => {
  await page.goto("/me/card");
  await expect(page.locator('input[id^="hbh-other"]')).toBeEnabled();
  const other = page.locator('input[id^="hbh-other"]');
  const label = (await other.getAttribute("aria-label"))!;
  const n = label.replace(/\D+/g, "");
  await other.click();
  await page.keyboard.type("1");
  await page.waitForTimeout(400);
  await page.keyboard.type("0");
  try {
    await page.waitForTimeout(800);
    await expect(page.locator('input[id^="hbh-other"]'), "the card moved on mid-number").toHaveAttribute("aria-label", label);
    await expect(page.locator('input[id^="hbh-other"]')).toHaveValue("10");
  } finally {
    // Back as it was, for the projects that read the fixture after this one.
    await page.getByRole("button", { name: new RegExp(`^Hole ${n},`) }).click();
    await page.getByRole("textbox", { name: label }).fill("");
    // Wait for the clear to reach the server (a cleared, saved hole reads "none"), not for the clock.
    await expect(page.getByRole("button", { name: new RegExp(`^Hole ${n},`) })).toHaveAttribute("data-sync", "none");
  }
});

test("the board a player sees matches the one the share link shows", async ({ page, context }) => {
  // Both render PlayerLeaderboard from the same standings. If these ever
  // differ, meFor and standingRows have drifted apart — which is the failure
  // that ends with two screens disagreeing about who is winning.
  //
  // The fixture is shared: another test in this file scores and clears holes on it. Two reads
  // taken a moment apart can straddle such a change (F-1462-1: "thru 10 +4" then "thru 9 -2").
  // So the pair is read back to back, and retried until a pair agrees. A disagreement that
  // lasts (the drift this test is for) never agrees, so it still fails when the time runs out,
  // with the last pair's full row-by-row difference. The comparison itself is unchanged.
  const anon = await context.browser()!.newContext();
  try {
    const anonPage = await anon.newPage();
    await page.goto("/me/board");
    const base = page.url().split("/me")[0];
    await anonPage.goto(`${base}/live/${data.shareToken}`);
    await expect(async () => {
      await page.reload();
      await anonPage.reload();
      await expect(page.locator("ol li").first()).toBeVisible();
      await expect(anonPage.locator("ol li").first()).toBeVisible();
      const inApp = await page.locator("ol li").allInnerTexts();
      const publicBoard = await anonPage.locator("ol li").allInnerTexts();
      expect(inApp.length, "the board should list the field").toBeGreaterThan(0);
      expect(inApp).toEqual(publicBoard);
    }).toPass({ timeout: 30_000, intervals: [500, 1_000, 2_000] });
  } finally {
    await anon.close();
  }
});

test("the rules a player sees lead with this tournament, not the rule book", async ({ page }) => {
  await page.goto("/me/rules");
  await expect(page.getByText("This tournament", { exact: true }).first()).toBeVisible();

  const headings = await page.locator("h2").allInnerTexts();
  expect(headings[0], "a player asks what THIS event decided first").toBe("This tournament");

  // Derived from the round's own configuration.
  await expect(page.getByText("95% of course handicap")).toBeVisible();
  // The club's local rules, and the governing rules underneath.
  await expect(page.getByText(/Internal out of bounds/)).toBeVisible();
  expect(headings).toContain("The Rules of Golf");
});

test("a blind tournament hides the board from its players", async ({ page }) => {
  /**
   * A privacy rule, not a layout one, and the reason it is tested here rather
   * than asserted about the sidebar: hiding a link stops nobody from typing
   * the URL. The screen itself has to refuse.
   *
   * The tournament is flipped to staff-only for the length of this test and
   * put back afterwards, so the rest of the suite still sees a published one.
   */
  const setVisibility = async (value: string) => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    try {
      await prisma.event.update({ where: { id: data.eventId }, data: { leaderboardVisibility: value } });
    } finally {
      await prisma.$disconnect();
    }
  };

  await setVisibility("staff");
  try {
    await page.goto("/me/board");
    await expect(page.getByText(/hasn.t published standings/i)).toBeVisible();
    // And no standings leaked underneath the message.
    await expect(page.locator("ol li")).toHaveCount(0);
  } finally {
    await setVisibility("public");
  }
});

test("the score pad is a keypad, not a scrolling list", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the stacking rule only applies on phones");

  /**
   * globals.css stacks every inline grid inside <main> on phones — an
   * !important attribute selector — because most two-column layouts have no
   * business staying side by side at 375px. The par-relative pad does, and it
   * had not opted in to `keep-grid`, so six picks shipped as six stacked
   * full-width buttons: a scrolling list where a keypad was designed.
   *
   * Every other test passed throughout, because they counted scored holes and
   * checked the certify button. None of them looked at where anything WAS.
   */
  await page.goto("/me/card");
  await expect(page.getByRole("button", { name: /Birdie/ }).first()).toBeVisible();

  const tops = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => /Birdie/.test(b.textContent ?? ""));
    const grid = btn?.parentElement;
    if (!grid) return null;
    return [...grid.children].map((k) => Math.round(k.getBoundingClientRect().top));
  });

  expect(tops, "no score pad found").not.toBeNull();
  // Three picks share the first row; a single-column stack would give six
  // distinct tops.
  const rows = new Set(tops!);
  expect(rows.size, `pad rendered in ${rows.size} rows — expected 2`).toBe(2);
});

test("availability is on the player's own screen, grouped and dated", async ({ page }) => {
  /**
   * The weekly sign-up question used to live only on /dashboard — the console
   * screen players are routed away from by landingScreenFor. It was a feature
   * whose entire audience could not reach it, and no test noticed because
   * every test that touched it was signed in as the organizer.
   */
  await page.goto("/me");

  /**
   * The list view, chosen explicitly.
   *
   * `RoundAvailability` defaults to a CALENDAR whenever the rounds carry real
   * dates, and the grouped headings this test is about — Next round, Future
   * rounds, Earlier rounds — belong to the list. The calendar arrived after
   * these assertions were written, so they had been failing ever since,
   * describing a layout the screen no longer opens on.
   *
   * Driving the toggle rather than weakening the assertions: the grouping is
   * still a real promise of the list view, and it is still worth holding to.
   */
  // Since 2026-10-06 the card is Today's "Are you playing?" — on the screen
  // before the round, under More once it is under way (this player is thru 9).
  // The rest of the season folds under "Your other rounds" — opened, then the
  // list.
  const availability = await openAvailability(page);
  await availability.getByText(/Your other rounds/).click();
  await availability.getByText("List", { exact: false }).click();

  const card = availability;

  // Grouped: the imminent round is lifted out of the list, as the question
  // (or its one-line answer) at the top of the card.
  await expect(card.getByText(/Are you playing\?|You're (not )?playing/).first()).toBeVisible();
  await expect(card.getByText(/Future rounds/)).toBeVisible();

  /**
   * Dated — in words, and NOT the exact number of them.
   *
   * This asserted the literal "in 3 days", because the fixture plays its next
   * round three days out. But that offset is computed when global-setup SEEDS
   * the database, and this assertion runs minutes later — so a run crossing
   * MIDNIGHT between the two renders "in 2 days" and fails.
   *
   * Not a flake: deterministic for a window every night. It turned `main` red
   * on 2026-09-05 at 00:02 on all three viewports while the run twenty minutes
   * earlier was green, and on one PR the phone project passed at 23:59 while
   * the two that ran after midnight failed — same commit, decided by the clock.
   *
   * The app's promise is that an imminent round is dated in relative words.
   * WHICH number appears is the fixture's arithmetic and the clock's, not the
   * app's. `relativeDay` returns "Today", "Tomorrow" or "in N days" inside a
   * fortnight and "" beyond it, so this still fails if the phrase disappears,
   * stops being relative, or falls out of that window.
   *
   * `.first()` because every round inside the fortnight carries one of these
   * tags — the fixture's next two are "in 3 days" and "in 10 days" — and the
   * first is the next round's, whose primacy the very next test asserts.
   */
  await expect(card.getByText(/Today|Tomorrow|in \d+ days/).first()).toBeVisible();

  // Played rounds are kept but collapsed, not deleted and not in the way.
  await expect(card.getByText(/Earlier rounds \(1\)/)).toBeVisible();
});

test("the next round comes before the future ones on screen", async ({ page }) => {
  // Not merely first in the data — first where the eye lands. A flat list is
  // what this replaced.
  await page.goto("/me");

  // Same reason as the test above: the grouped headings live in the list view,
  // and the screen opens on the calendar.
  const card = await openAvailability(page);
  await card.getByText(/Your other rounds/).click();
  await card.getByText("List", { exact: false }).click();
  const next = await card.getByText(/Are you playing\?|You're (not )?playing/).first().boundingBox();
  const future = await card.getByText(/Future rounds/).boundingBox();
  expect(next, "no next-round question").not.toBeNull();
  expect(future, "no Future rounds heading").not.toBeNull();
  expect(next!.y).toBeLessThan(future!.y);
});

test("the answer is big enough to hit with a thumb", async ({ page }) => {
  // The control a league player taps most. It shipped as a 34px segmented
  // control; since 2026-10-06 it is two 48px buttons with a verb on each, on
  // every screen — a button that size is as right on a desktop as on a phone.
  const card = await openAvailability(page);
  const change = card.getByRole("button", { name: "Change" });
  if (await change.count()) await change.click();
  for (const name of [/I.m playing/, /Can't make it/]) {
    const box = await card.getByRole("button", { name }).boundingBox();
    expect(box, `no ${name} button`).not.toBeNull();
    expectAtLeastPx(box!.height, 44, `${name} was ${box!.height}px`);
  }
});

/**
 * Today's availability card, wherever Today has put it: on the screen before
 * the round, under "More" once the card has holes in.
 */
async function openAvailability(page: import("@playwright/test").Page) {
  await page.goto(`/me?bust=${Date.now()}`);
  await expect(page.getByRole("region", { name: "Your availability" }).or(page.locator("summary", { hasText: /^More:/ })).first()).toBeVisible();
  const card = page.getByRole("region", { name: "Your availability" });
  if (!(await card.isVisible())) await page.locator("summary", { hasText: /^More:/ }).click();
  await expect(card).toBeVisible();
  return card;
}

test("a multi-week league opens on the round played, not the last on the calendar", async ({ page }) => {
  /**
   * With no Round Robin stages the current round used to be "the last playing
   * round", which for a league is the final week of the season. The fixture
   * plays Round 1 a week ago and has three weeks still to come, so under the
   * old rule this screen opened on Round 4: no tee sheet, no card, nothing.
   *
   * Every card test above passes only because this is right — but none of them
   * says so, and a rule nobody states is a rule that gets changed back.
   */
  await page.goto("/me");
  await expect(page.getByText("Round 1", { exact: true }).first()).toBeVisible();
  // Round 1's group, under More mid-round (see the first test in this file).
  await openMore(page);
  await expect(page.getByText("08:10")).toBeVisible();
});

/** Open Today's extender — the one labelled "More: …". */
async function openMore(page: import("@playwright/test").Page) {
  const more = page.locator("main summary", { hasText: /^More:/ });
  await expect(more).toHaveCount(1);
  await more.click();
}
