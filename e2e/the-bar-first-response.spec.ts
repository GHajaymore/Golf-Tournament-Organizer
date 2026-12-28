import { test, expect, type Page } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import { clubToday } from "../src/lib/domain/club-clock";
import { statusFixture, cardsIn, dayFromNow, prisma, type StatusFixture } from "./status-fixture";
import { statusCard } from "./end-early";
import { otherEvents } from "./console/home";
import { prisma as roundsPrisma, makeClub, dropClub, makeEvent, signIn, dayIn } from "./rounds-fixture";
import { F1_PRESSES, firstResponseMs, firstResponseVerdict, notYet } from "./the-bar";
import { live } from "./live";

/**
 * F1, THE FIRST ANSWER TO A PRESS, MEASURED ON THE PRESSES MAIN HAS (UX-1, 11 Dec 2026; the delight bar's "every press
 * answers within 100 ms"). Each press below is made as the person who would make it, on a fixture that has the state
 * that press is for, and read with `firstResponseMs` from `the-bar.ts`:
 *
 *   Save scorecard                          Score entry, a paper card typed in
 *   Close Round, and its confirm            the dashboard's "ready to close" card, every card in
 *   Make results final, and its confirm     the status card, every round closed
 *   Award prizes, and choosing the winner   the home's job after the results are final; the prize's winner list
 *   Publish to players, and its confirm     the status card of a set-up tournament, then its dialog
 *   a What's next row                       "Share the results" on a tournament completed lately
 *
 * The clock starts at the page's own `click` and stops at the first change to the document (or the page leaving); the
 * network is not in it. WHAT IS ASSERTED: that each press DID its job (the row it should have written, read back from the
 * database), and the F1 verdict for any press that is NOT on `NOT_YET` as `first-response`. EVERY press starts on it: no
 * figure has been measured, so the first CI run's `[bar] F1 ...` lines are the measurement, and a press that missed is
 * a finding for the slice named in `F1_PRESSES`, which deletes its line when it meets the bar. Nothing here fixes a press.
 *
 * Fixtures: `zz-status-bar*` (one club per project) and `zz-bar-whatsnext`, invented names, `@example.invalid`, dropped in a
 * `finally`. Service workers blocked (these press saves). Every press first waits for the control it presses to
 * be live (`live()`, React has taken it over): a press before hydration answers late for a reason that is not the app's design.
 * Never `networkidle`: it hangs on the service worker (`no-networkidle.test.ts`).
 */

test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
  await roundsPrisma.$disconnect();
});

const ZONE = "America/New_York";
const HEADING = { level: 1 as const };

/** Measure `press`, print the figure, and fail only a miss the list has not already admitted. */
async function measured(page: Page, name: string, projectName: string, press: () => Promise<unknown>, scope?: Parameters<typeof firstResponseMs>[2]): Promise<void> {
  expect(
    F1_PRESSES.map((p) => p.press),
    `"${name}" is not a press the list knows`,
  ).toContain(name);
  const ms = await firstResponseMs(page, press, scope);
  console.log(`[bar] F1 ${name} (${projectName}): ${ms === null ? "no change within 2 s" : `${Math.round(ms)} ms`}`);
  const verdict = firstResponseVerdict(ms, name);
  if (verdict && !notYet("first-response", name)) throw new Error(verdict);
}

test.describe("F1 on the presses main has", () => {
  test("Save scorecard", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const f: StatusFixture = await statusFixture(browser, baseURL, testInfo, {
      family: "barsave",
      event: { status: "live", launchedAt: new Date() },
      rounds: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", playedOn: clubToday(ZONE) }],
      players: 4,
      saves: true,
    });
    try {
      const who = await prisma.player.findUniqueOrThrow({ where: { id: f.playerIds[0] }, select: { name: true } });
      const page = await f.ctx.newPage();
      await page.goto(`/entry?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { ...HEADING, name: "Score entry" })).toBeVisible({ timeout: 30_000 });
      const picker = page.getByLabel("Player", { exact: true });
      await expect(picker).toBeVisible({ timeout: 20_000 });
      const value = await picker.locator("option", { hasText: who.name }).first().getAttribute("value");
      expect(value, `${who.name} is not in Score entry's list`).toBeTruthy();
      await live(picker);
      await picker.selectOption(value!);
      const full = page.getByRole("button", { name: "Full card" });
      if ((await full.count()) > 0) await full.click();
      for (let hole = 1; hole <= 18; hole += 1) await page.getByLabel(`Hole ${hole}, par 4`).fill("5");
      const save = page.getByRole("button", { name: /^Save scorecard/ });
      await live(save);
      await measured(page, "Save scorecard", testInfo.project.name, () => save.click());
      await expect(page.getByText(/Saved/).first(), "the card was not saved").toBeVisible({ timeout: 20_000 });
      const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId: f.stageIds[0], playerId: f.playerIds[0] }, select: { strokes: true } });
      expect(JSON.parse(row.strokes), "the stored card is not the card typed").toEqual(new Array(18).fill(5));
    } finally {
      await f.done();
    }
  });

  test("Close Round, and its confirm", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const f: StatusFixture = await statusFixture(browser, baseURL, testInfo, {
      family: "barclose",
      event: { status: "live", launchedAt: new Date() },
      rounds: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", playedOn: clubToday(ZONE) }],
      players: 4,
      saves: true,
    });
    try {
      await cardsIn(f, f.stageIds[0]);
      const page = await f.ctx.newPage();
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await expect(page.getByRole("heading", HEADING).first()).toBeVisible({ timeout: 30_000 });
      const ready = page.getByRole("region", { name: "The round is ready to close" });
      await expect(ready, "with every card in, the dashboard does not offer to close the round").toBeVisible({ timeout: 30_000 });
      const closeRound = ready.getByRole("button", { name: "Close Round 1" });
      await live(closeRound);
      await measured(page, "Close Round", testInfo.project.name, () => closeRound.click());
      await measured(page, "Close Round (confirm)", testInfo.project.name, () => ready.getByRole("button", { name: "Close the round" }).click());
      await expect
        .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: f.stageIds[0] }, select: { closedAt: true } })).closedAt, { message: "Close the round did not close Round 1", timeout: 30_000 })
        .not.toBeNull();
    } finally {
      await f.done();
    }
  });

  test("Make results final and Award, with their confirm and winner list", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const f: StatusFixture = await statusFixture(browser, baseURL, testInfo, {
      family: "barfinish",
      event: { status: "live", launchedAt: new Date() },
      rounds: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", playedOn: clubToday(ZONE) }],
      players: 4,
      saves: true,
    });
    try {
      await cardsIn(f, f.stageIds[0]);
      await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
      const category = `${f.mark} Winner`;
      const prize = await prisma.prize.create({ data: { eventId: f.eventId, category, position: 1, amount: 40, countsForOnePrize: true } });

      const page = await f.ctx.newPage();
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await expect(page.getByRole("heading", HEADING).first()).toBeVisible({ timeout: 30_000 });
      const finalize = statusCard(page).getByRole("button", { name: "Make results final" });
      await expect(finalize, "with every round closed the status card does not offer Make results final").toBeVisible({ timeout: 30_000 });
      await live(finalize);
      await measured(page, "Make results final", testInfo.project.name, () => finalize.click());
      const asked = page.getByRole("alertdialog");
      await expect(asked, "Make results final did not ask first").toBeVisible({ timeout: 15_000 });
      await measured(page, "Make results final (confirm)", testInfo.project.name, () => asked.getByRole("button", { name: "Make results final" }).click());
      await expect.poll(() => f.status(), { message: "the confirm did not complete the event", timeout: 30_000 }).toBe("completed");

      await expect(asked).toBeHidden({ timeout: 15_000 });
      const award = page.getByRole("link", { name: "Award prizes" }).locator("visible=true").first();
      await expect(award, "the home offers no Award prizes once the results are final").toBeVisible({ timeout: 20_000 });
      await live(award);
      await measured(page, "Award prizes", testInfo.project.name, () => award.click());
      await page.waitForURL((u) => u.pathname === "/prizes" || u.pathname === "/money", { timeout: 30_000 });

      const winner = await prisma.player.findFirstOrThrow({ where: { eventId: f.eventId }, orderBy: { seed: "asc" }, select: { id: true } });
      const list = page.getByLabel(`Winner of ${category}`).locator("visible=true").first();
      await expect(list, `Award prizes arrived at ${new URL(page.url()).pathname}, which has no winner list for the prize`).toBeVisible({ timeout: 30_000 });
      await expect(list).toBeEnabled();
      await live(list);
      await measured(page, "Award (choose the winner)", testInfo.project.name, () => list.selectOption(winner.id));
      await expect
        .poll(async () => (await prisma.prize.findUniqueOrThrow({ where: { id: prize.id }, select: { winnerId: true } })).winnerId, { message: "the award was not recorded", timeout: 30_000 })
        .toBe(winner.id);
    } finally {
      await f.done();
    }
  });

  test("Publish to players, and its confirm", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const f: StatusFixture = await statusFixture(browser, baseURL, testInfo, {
      family: "barlaunch",
      // Launch refuses an event with no dates ("It needs its dates", the Event details step); the fixture gave it none.
      event: { dates: "Saturday medal", startOn: dayFromNow(10), endOn: dayFromNow(10) },
      rounds: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" }],
      players: 4,
      saves: true,
    });
    try {
      const page = await f.ctx.newPage();
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await expect(page.getByRole("heading", HEADING).first()).toBeVisible({ timeout: 30_000 });
      const launch = page.getByRole("button", { name: "Publish to players" }).first();
      await expect(launch, "Publish to players is not offered").toBeVisible({ timeout: 30_000 });
      await expect(launch, "the set-up fixture is refused: this press cannot be measured").toBeEnabled({ timeout: 30_000 });
      await live(launch);
      await measured(page, "Publish to players", testInfo.project.name, () => launch.click());
      const dialog = page.getByRole("dialog");
      await expect(dialog, "Launch did not open its dialog").toBeVisible({ timeout: 15_000 });
      await measured(page, "Publish to players (confirm)", testInfo.project.name, () => dialog.getByRole("button", { name: "Publish to players" }).click());
      await expect.poll(() => f.status(), { message: "the confirm did not launch it", timeout: 20_000 }).toBe("live");
    } finally {
      await f.done();
    }
  });
});

test.describe("F1 on a What's next row", () => {
  const MARK = "zz-bar-whatsnext";
  const DAY_MS = 86_400_000;
  let club: Awaited<ReturnType<typeof makeClub>>;
  let openId: string;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: "UTC" });
    const day = dayIn("UTC");
    // The open event is an old one; a lately completed one is the row's line (as results-ready-on-whats-next does).
    await makeEvent(club, "Spring Medal", { status: "completed", stages: [{ playedOn: day }], players: 4, event: { completedAt: new Date(Date.now() - 2 * DAY_MS) } });
    const old = await makeEvent(club, "Winter Medal", { status: "completed", stages: [{ playedOn: day }], players: 4, event: { completedAt: new Date(Date.now() - 10 * DAY_MS) } });
    openId = old.event.id;
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  test("the row's press", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, openId);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      // The row is in the aside's "Your other events" where the new Home is shown (K7); it was the card named "What's next".
      const next = await otherEvents(page);
      const press = next.locator('[data-job="share"]').getByRole("button", { name: /Share the results/ });
      await expect(press, "What's next offers no row to press").toBeVisible({ timeout: 20_000 });
      await live(press);
      await measured(page, "What's next row", testInfo.project.name, () => press.click());
      await expect(page.locator(".event-context-bar"), "the press did not open the tournament the row is about").toContainText("Spring Medal", { timeout: 30_000 });
    } finally {
      await context.close();
    }
  });
});
