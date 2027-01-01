import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { journey, ceilingBreaches, type Journey } from "./journey";
import { ceilingOf } from "./journey-budgets";
import { statusFixture, cardsIn, prisma, type StatusFixture } from "./status-fixture";
import { statusCard } from "./end-early";
import { live } from "./live";
import { rowOf } from "./short-cards";
import { clubToday } from "../src/lib/domain/club-clock";

/**
 * J8 THE RUN DAY AND J9 THE FINISH, FIRST MEASURE, ON TODAY'S SCREENS (the Golf Product Lead's item 2, 9 Dec 2026).
 * How many presses does a secretary need on the day to get two paper cards in and close Round 1, and afterwards to make the
 * results final and award the prizes? Nobody had counted; the 6 Dec walk met 15 presses and a dead end.
 *
 *   secretary-run-day   `/dashboard` of a launched club medal (8 invented players, six cards already in and approved): Open
 *                       score entry, the last two PAPER cards typed in from the sheet on the full card and each approved
 *                       there ("Approve anyway": a saved card is only "entered"), back to the dashboard, Close Round 1 and its confirm. Counted by `e2e/journey.ts`.
 *   secretary-finish    `/dashboard` with every round closed: Make results final and its confirm, Award prizes, the winner
 *                       and the runner-up chosen. Counted the same way; the event is then read as finished from the
 *                       database, and the two awards from the rows.
 *
 * HOLE FIGURES ARE COUNTED APART. A card's 18 figures are typed into boxes the walk does not count (they are data from a
 * paper card, not choices about the app); the walk's presses are the buttons, links, choices and confirms, as in every
 * journey. The figures typed are printed as `JOURNEY-HOLES` and checked against what was stored.
 *
 * THE CEILINGS ARE THE FIRST CI MEASURE, NEVER A GUESS: `secretary-run-day` and `secretary-finish` are `ceilingByProject`
 * `null` in `e2e/journey-budgets.ts` (unmeasured) until CI's first run prints a `JOURNEY` line per project, which are written
 * there with the run id and sha. The targets (J8: 7 presses and 2 screens; J9: 4 presses, 2 screens, 0 returns) are the GPL's,
 * printed beside every run and never asserted.
 *
 * A DEAD END IS NOT SKIPPED. If a step has nowhere to go (the finish's "Award prizes" arriving at no winner list), the walk
 * stops there and fails in a sentence that names the screen: the finding for NAV-3, to be pinned known-red by the QA Director
 * with an end date of 20 Dec, never passed by leaving the step out.
 *
 * TODAY'S SCREENS: no `build=1` (Score entry drops it until #1542 merges); the dashboard's own "Close Round 1" card closes in
 * place, so the walk presses it there. Staff signed in with `signedInNow` (`statusFixture`). Fixtures: `zz-status-runday-*`
 * and `zz-status-finish-*`, one club per project, invented names, `@example.invalid`, dropped in a `finally`. Service workers
 * blocked (the walk saves). Memory: one browser context and one page at a time.
 */

test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const ZONE = "America/New_York";
const READ_HEADING = { level: 1 as const };

/** A card of fives on the first `over` holes, par (4) after: a paper card as a secretary types it. */
const card = (over: number): number[] => Array.from({ length: 18 }, (_, i) => 4 + (i < over ? 1 : 0));

/** A press on the menu's link: the sidebar on a desk; on a phone "Open menu" first, which is a press of its own. */
async function fromTheMenu(walk: Journey, page: Page, path: string): Promise<void> {
  await walk.settle();
  const opener = page.getByRole("button", { name: "Open menu", exact: true });
  const css = `a[href="${path}"], a[href^="${path}?"]`;
  let link: Locator;
  if (await opener.isVisible().catch(() => false)) {
    await walk.press(opener, "“Open menu”");
    const drawer = page.locator(".m-drawer");
    await expect(drawer, "the menu did not open").toBeVisible({ timeout: 15_000 });
    // The drawer slides in over 220ms; a press inside that window lands on the backdrop.
    await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
    link = drawer.locator(css).locator("visible=true").first();
  } else {
    link = page.locator(".app-sidebar").locator(css).locator("visible=true").first();
  }
  await expect(link, `the menu has no link to ${path}`).toBeVisible({ timeout: 20_000 });
  const words = (await link.innerText()).replace(/\s+/g, " ").trim();
  await walk.press(link, `“${words}” in the menu`);
  await page.waitForURL((u) => u.pathname === path, { timeout: 30_000 });
  await walk.settle();
}

/** The figures, printed beside the walk's own, then held to the ceiling CI has measured (none yet: said, not failed). */
async function reported(walk: Journey, testInfo: TestInfo, name: string) {
  const f = await walk.report(testInfo);
  const held = ceilingOf(name, f.project);
  if (held === null) {
    console.log(`JOURNEY-UNMEASURED ${name} (${f.project}): write { presses: ${f.presses}, screens: ${f.screens}, visits: ${f.visits}, returns: ${f.returns}, boxes: ${f.boxes}, chars: ${f.chars} } in ceilingByProject, with this run's id and sha`);
  } else {
    expect(ceilingBreaches(f, held), `${name} left its ceiling`).toEqual([]);
  }
  return f;
}

const closedAt = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt;

test("J8 secretary-run-day: two paper cards in, Round 1 closed", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const f: StatusFixture = await statusFixture(browser, baseURL, testInfo, {
    family: "runday",
    event: { status: "live", launchedAt: new Date() },
    rounds: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", playedOn: clubToday(ZONE) }],
    players: 8,
    saves: true,
  });
  try {
    // Six cards are already in and approved; the last two are on paper in the secretary's hand.
    await cardsIn(f, f.stageIds[0], f.playerIds.slice(0, 6));
    const paper = f.playerIds.slice(6).map((id, i) => ({ id, over: 3 + i * 4 }));
    const names = new Map((await prisma.player.findMany({ where: { id: { in: paper.map((p) => p.id) } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));

    const page = await f.ctx.newPage();
    const errors: string[] = [];
    watchPageErrors(page, errors);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.getByRole("heading", READ_HEADING).first()).toBeVisible({ timeout: 30_000 });
    await expect(statusCard(page).locator(".tag").first(), "the fixture's event is not live").toHaveText(/^Live/, { timeout: 30_000 });
    expect(await closedAt(f.stageIds[0]), "Round 1 was closed before the walk").toBeNull();

    const walk = journey(page, "secretary-run-day");
    let holeFigures = 0;
    await walk.settle();
    walk.start();

    // 1. Score entry, from the home's own button for the job.
    const open = page.getByRole("link", { name: "Open score entry" }).locator("visible=true").first();
    await expect(open, "the dashboard offers no Open score entry while two cards are out").toBeVisible({ timeout: 20_000 });
    await walk.press(open, "“Open score entry”");
    await page.waitForURL((u) => u.pathname === "/entry", { timeout: 30_000 });
    await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });

    // 2. The two paper cards, each typed in on the full card and saved.
    for (const p of paper) {
      const picker = page.getByLabel("Player", { exact: true });
      await expect(picker).toBeVisible({ timeout: 20_000 });
      const value = await picker.locator("option", { hasText: names.get(p.id)! }).first().getAttribute("value");
      expect(value, `${names.get(p.id)} is not in Score entry's list`).toBeTruthy();
      await walk.choose(picker, value!, "the player whose paper card this is");
      const full = page.getByRole("button", { name: "Full card" });
      if ((await full.count()) > 0) await walk.press(full, "“Full card”");
      for (const [i, strokes] of card(p.over).entries()) {
        await page.getByLabel(`Hole ${i + 1}, par 4`).fill(String(strokes));
        holeFigures += 1;
      }
      await walk.press(page.getByRole("button", { name: /^Save scorecard/ }), "“Save scorecard”");
      await expect(page.getByText(/Saved/).first(), "the card was not saved").toBeVisible({ timeout: 20_000 });
      // A saved card is "entered", not yet a result: the home counts a card in only once it is certified or approved
      // (`cardsReturned`), and the round asks to close only when every card is approved. The secretary accepts the card
      // she has just typed, on the same screen, named, from "Approve this round" (`RoundApproval`).
      const row = page.getByRole("button", { name: "Approve anyway" }).locator("xpath=..").filter({ hasText: names.get(p.id)! });
      await expect(row, `${names.get(p.id)}'s saved card is not offered for approval`).toBeVisible({ timeout: 20_000 });
      await walk.press(row.getByRole("button", { name: "Approve anyway" }), `“Approve anyway” (${names.get(p.id)}'s typed card)`);
      // Said in the row that was pressed, under the name.
      const panel = page.locator(".card").filter({ has: page.locator(".card-title", { hasText: /^Approve this round$/ }) }).last();
      await expect(rowOf(panel, names.get(p.id)!).getByText("Approved", { exact: true }), "the card was not approved").toBeVisible({ timeout: 20_000 });
    }

    // 3. Back to the home, where every card in asks for the round to be closed; the press and its confirm.
    await fromTheMenu(walk, page, "/dashboard");
    const ready = page.getByRole("region", { name: "The round is ready to close" });
    await expect(ready, "with every card in, the dashboard does not offer to close the round").toBeVisible({ timeout: 30_000 });
    await walk.press(ready.getByRole("button", { name: "Close Round 1" }), "“Close Round 1”");
    await walk.press(ready.getByRole("button", { name: "Close the round" }), "“Close the round” (the confirm)");
    await expect.poll(() => closedAt(f.stageIds[0]), { message: "Close the round did not close Round 1", timeout: 30_000 }).not.toBeNull();
    walk.stop();
    console.log(`JOURNEY-HOLES secretary-run-day {"holeFigures":${holeFigures}}`);

    // What the person did is what was stored: each typed card is the stored card, in the stored round.
    for (const p of paper) {
      const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId: f.stageIds[0], playerId: p.id }, select: { strokes: true } });
      expect(JSON.parse(row.strokes), `${names.get(p.id)}'s stored card is not the card typed`).toEqual(card(p.over));
    }
    expect(holeFigures, "the walk typed the wrong number of hole figures").toBe(36);
    await reported(walk, testInfo, "secretary-run-day");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await f.done();
  }
});

test("J9 secretary-finish: results final, two prizes awarded, the event finished", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const f: StatusFixture = await statusFixture(browser, baseURL, testInfo, {
    family: "finish",
    event: { status: "live", launchedAt: new Date() },
    rounds: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", playedOn: clubToday(ZONE) }],
    players: 8,
    saves: true,
  });
  try {
    // Play is over: every card in and approved, Round 1 closed. Two placing prizes are on offer (set-up, not the walk).
    await cardsIn(f, f.stageIds[0]);
    await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
    const winnerCat = `${f.mark} Winner`;
    const runnerCat = `${f.mark} Runner-up`;
    const winner = await prisma.prize.create({ data: { eventId: f.eventId, category: winnerCat, position: 1, amount: 40, countsForOnePrize: true } });
    const runner = await prisma.prize.create({ data: { eventId: f.eventId, category: runnerCat, position: 2, amount: 20, countsForOnePrize: true } });

    const page = await f.ctx.newPage();
    const errors: string[] = [];
    watchPageErrors(page, errors);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.getByRole("heading", READ_HEADING).first()).toBeVisible({ timeout: 30_000 });
    expect(await f.status(), "the event was not live before the walk").toBe("live");

    const walk = journey(page, "secretary-finish");
    await walk.settle();
    await live(statusCard(page).getByRole("button", { name: "Make results final" }), "Make results final");
    walk.start();

    // 1. Make results final, and its confirm.
    const finalize = statusCard(page).getByRole("button", { name: "Make results final" });
    await expect(finalize, "with every round closed the status card does not offer Make results final").toBeVisible({ timeout: 30_000 });
    await walk.press(finalize, "“Make results final”");
    const asked = page.getByRole("alertdialog");
    await expect(asked, "Make results final did not ask first").toBeVisible({ timeout: 15_000 });
    await walk.press(asked.getByRole("button", { name: "Make results final" }), "“Make results final” (the confirm)");
    await expect.poll(() => f.status(), { message: "the confirm did not complete the event", timeout: 30_000 }).toBe("completed");

    // 2. Award prizes: the job the home offers once the results are final.
    await expect(asked).toBeHidden({ timeout: 15_000 });
    const award = page.getByRole("link", { name: "Award prizes" }).locator("visible=true").first();
    await expect(award, "DEAD END after Make results final: the home offers no Award prizes (NAV-3). The walk stops on /dashboard.").toBeVisible({ timeout: 20_000 });
    await walk.press(award, "“Award prizes”");
    await page.waitForURL((u) => u.pathname === "/prizes" || u.pathname === "/money", { timeout: 30_000 });

    /**
     * 3. The winner and the runner-up, awarded to the people each prize's list OFFERS, who must be the net leaders (F2, 27 Dec
     * 2026). This awarded the first two players by seed, which stays green when the list opens on the wrong person.
     *
     * BY HAND, from the fixture and the Rules, never from the app. Every card is eighteen fours, 72 gross (`cardsIn`). The eight
     * indexes are 10.0 to 17.0 in seed order, all on one set of tees (Blue, 71.5 / 125 / par 72). On one set of tees a higher
     * index is given more strokes (Rules of Handicapping 6.1, 6.2a), so on equal gross the NET order is the seed order backwards:
     * the eighth seed first, the seventh second. One row in full: index 17.0 is 17 × 125 / 113 + (71.5 − 72) = 18.3053, at 95%
     * 17.39, 17 strokes, net 55; index 16.0 is 17.1991, 16.34, 16 strokes, net 56; index 10.0, the first seed, is 10.5619, 10.03,
     * 10 strokes, net 62, last. So a list in seed order, in name order or in gross order (all level) puts somebody else on top.
     */
    const players = await prisma.player.findMany({ where: { eventId: f.eventId }, orderBy: { seed: "asc" }, select: { id: true, name: true } });
    expect(players, "CONTROL: the fixture's field is not its eight").toHaveLength(8);
    const netFirst = players[7];
    const netSecond = players[6];
    /** What a prize's list offers: each option's own words and the player it would award, in the list's order. */
    const offeredBy = async (category: string) => {
      const list = page.getByLabel(`Winner of ${category}`).locator("visible=true").first();
      await expect(list, `DEAD END: Award prizes arrived at ${new URL(page.url()).pathname}, which has no winner list for “${category}” (NAV-3)`).toBeVisible({ timeout: 30_000 });
      await expect(list, `“${category}” cannot be awarded on a finished event`).toBeEnabled();
      const options = list.locator("option");
      const offered: Array<{ words: string; id: string }> = [];
      for (let i = 0, n = await options.count(); i < n; i++) {
        offered.push({ words: ((await options.nth(i).textContent()) ?? "").trim(), id: (await options.nth(i).getAttribute("value")) ?? "" });
      }
      return { list, offered };
    };
    const pick = async (category: string, place: number, leader: { id: string; name: string }) => {
      const { list, offered } = await offeredBy(category);
      // The places the list gives, in its own order: the first two it names are the net leaders, by name.
      const placed = offered.filter((o) => /^\d+\. /.test(o.words)).map((o) => o.words.split(" · ")[0]);
      expect(placed.slice(0, 2), `“${category}” does not list the net leaders first`).toEqual([`1. ${netFirst.name}`, `2. ${netSecond.name}`]);
      // The list opens on the leader: under "Not awarded", its first name is the one in first place (one prize per player is off here).
      expect(offered[1]?.words.split(" · ")[0], `“${category}” opens on somebody other than the net leader`).toBe(`1. ${netFirst.name}`);
      // The person the list offers for THIS place, and the player that option would award.
      const offer = offered.find((o) => o.words.startsWith(`${place}. `));
      expect(offer?.id, `the option “${category}” gives place ${place} would not award ${leader.name}`).toBe(leader.id);
      await walk.choose(list, offer!.id, `the winner of ${category}, as its list offers`);
    };
    await pick(winnerCat, 1, netFirst);
    await pick(runnerCat, 2, netSecond);
    await expect
      .poll(async () => (await prisma.prize.findMany({ where: { id: { in: [winner.id, runner.id] } }, orderBy: { position: "asc" }, select: { winnerId: true } })).map((p) => p.winnerId), {
        message: "the two awards were not recorded",
        timeout: 30_000,
      })
      .toEqual([netFirst.id, netSecond.id]);
    walk.stop();

    // The event reads finished, on a fresh load of the dashboard.
    expect(await f.status()).toBe("completed");
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.getByRole("heading", READ_HEADING).first()).toBeVisible({ timeout: 30_000 });
    await expect(statusCard(page).locator(".tag").first(), "the dashboard still reads live").not.toHaveText(/^Live/, { timeout: 30_000 });
    await expect(statusCard(page).getByRole("button", { name: "Make results final" }), "the dashboard still offers Make results final").toHaveCount(0);

    await reported(walk, testInfo, "secretary-finish");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await f.done();
  }
});
