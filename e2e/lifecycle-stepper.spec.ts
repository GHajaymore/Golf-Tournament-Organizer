import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { addDays } from "../src/lib/domain/round-dates";
import { statusCard } from "./end-early";
import { END_EARLY } from "../src/lib/domain/lifecycle-track";

/**
 * THE LIFECYCLE STEPPER, WALKED AS AN ORGANIZER WALKS A TWO-DAY MEDAL (B03; the panel's ruling, 9 Nov).
 *
 * Behind its switch (`?stepper=1` while it is off). A two-round medal is taken from setting up to play
 * over, and at each step the organizer opens the dashboard and reads three things that must be ONE
 * answer — the stepper's current stop (`aria-current="step"`), the status card's button, and the
 * stepper's line on another screen:
 *
 *   setting up        Launch tournament; the stepper on Launch
 *   launched          Publish the tee sheet (a link to the tee sheet); then, the sheet out, NO button —
 *                     "Round 1 tees off …"
 *   day 1             Open score entry, "Round 1 · 4 of 6 cards in" — and never Make results final,
 *                     which the machine offers from the first card
 *   every card in     Close Round 1, which opens that round on Rounds & formats
 *   between rounds    Round 2's tee sheet, on Round 2's stop
 *   day 2 → over      Make results final, on Results. Before it there is never a Complete button: ending
 *                     early is "End this event early…" behind the card's More (the PM, 10 Nov), and
 *                     between rounds — the Saturday night — opening it shows that, and nothing else
 *
 * On another screen the stepper is folded to one line (48px at most), with a quiet link to where the
 * job is done — and none on the screen where it is done. At every step the page never scrolls sideways.
 *
 * ON THE CLUB'S CLOCK: the club takes `E2E_TZ` when a run sets it (Pacific/Auckland puts the club a day
 * ahead of the server for half the day), and every day here is `clubToday(zone)` — a stepper that asked
 * the server for "today" would say "tees off" on the club's day 1.
 *
 * WHAT IT CANNOT SEE: the cards are written as rows (approved), not typed — `organizer-medal.spec.ts`
 * types them; every family and stage is held to one answer by `lifecycle-track.test.ts`. Memory: one
 * context, one page, light.
 */

const ZONE = process.env.E2E_TZ || "America/New_York";

async function noSidewaysScroll(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${where} scrolls sideways`).toBeLessThanOrEqual(0);
}

/** While golf remains to be played: no Complete button anywhere, and the card's More holds ending early. */
async function noCompleteButMore(page: Page) {
  await expect(page.getByRole("button", { name: "Make results final" }), "a Complete button while golf remains to be played").toHaveCount(0);
  await expect(statusCard(page).getByRole("button", { name: "More actions", exact: true })).toBeVisible();
}

/** The dashboard, previewing the stepper: its current stop and the status card's button. */
async function dashboard(page: Page) {
  await page.goto("/dashboard?stepper=1");
  const stepper = page.getByRole("region", { name: "Where this tournament is" });
  await expect(stepper).toBeVisible();
  await noSidewaysScroll(page, "the dashboard");
  return { stepper, current: stepper.locator('[aria-current="step"]') };
}

test("the stepper, the dashboard's button and the folded line agree at every step of a two-day medal", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "stepper",
    event: { dates: "A two-day medal", startOn: addDays(today, 1), endOn: addDays(today, 2) },
    rounds: [
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 1) },
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 2) },
    ],
  });
  const [r1, r2] = f.stageIds;
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    // SETTING UP: Launch, on the Launch stop.
    let d = await dashboard(page);
    // S2: the Now is the first stop not done (the tee sheet); Launch is offered beside it, below.
    await expect(d.current).toContainText("Tee times & draw");
    await expect(d.stepper).toContainText(/Set up · \d+ of \d+ done/);
    await expect(page.getByRole("button", { name: "Launch tournament" })).toBeVisible();

    // LAUNCHED, BEFORE THE FIRST TEE: publish the tee sheet — a link, on the Tee times stop.
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    d = await dashboard(page);
    // S2 (docs/navigation.md, "Upcoming"): the owed sheet is the ROUND's job, and Tee times & draw reads Not used once published.
    await expect(d.current).toContainText("Round 1");
    await expect(page.getByRole("link", { name: /Publish the tee sheet/ }).first()).toHaveAttribute("href", "/foursomes?stepper=1");
    await noCompleteButMore(page);

    // The sheet out: no button at all, only when it tees off.
    await prisma.stage.update({ where: { id: r1 }, data: { teeSheetPublished: true } });
    d = await dashboard(page);
    await expect(d.current).toContainText("Round 1");
    await expect(d.stepper).toContainText("Round 1 tees off");
    await noCompleteButMore(page);

    // DAY 1: four of six cards in — Open score entry, never Complete.
    await prisma.stage.update({ where: { id: r1 }, data: { playedOn: today } });
    for (const playerId of f.playerIds.slice(0, 4)) {
      await prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: r1, playerId, strokes: JSON.stringify(new Array(18).fill(4)),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    }
    d = await dashboard(page);
    await expect(d.current).toContainText("Round 1");
    await expect(d.stepper).toContainText("Round 1 · 4 of 6 cards in");
    await expect(page.getByRole("link", { name: /Open score entry/ }).first()).toBeVisible();
    await noCompleteButMore(page);

    // THE SAME WITH THE SWITCH OFF (the PM, 10 Nov): the dashboard's button follows the job for everyone.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.getByRole("link", { name: /Open score entry/ }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Where this tournament is" }), "the stepper is drawn without its switch").toHaveCount(0);
    await noCompleteButMore(page);

    // Folded on another screen: one line, and a quiet link to where the job is done.
    await page.goto("/registration?stepper=1");
    const folded = page.getByRole("region", { name: "Where this tournament is" });
    await expect(folded).toContainText("Round 1 · 4 of 6 cards in");
    expect((await folded.boundingBox())!.height, "the folded stepper is taller than one line").toBeLessThanOrEqual(48);
    await expect(folded.getByRole("link", { name: /Open score entry/ })).toHaveAttribute("href", /\/entry\?stepper=1$/);
    await noSidewaysScroll(page, "Entries");
    // And on Score entry itself, where the job is done, no action.
    await page.goto("/entry?stepper=1");
    await expect(page.getByRole("heading", { level: 1, name: "Score entry" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Where this tournament is" }).getByRole("link")).toHaveCount(0);

    // THE SAME COUNT, NAMED (B08): the home's "4 of 6 cards in" opens on a list of who has returned a card and who has
    // not. Of the two without a signed card one has nine holes typed (from paper or a phone, the list does not say which)
    // and one has nothing; the typed one is "being written", never "late".
    const [typed, silent] = await prisma.player.findMany({
      where: { id: { in: f.playerIds.slice(4) } },
      select: { id: true, name: true },
      orderBy: { id: "asc" },
    });
    await prisma.scorecard.create({
      data: { eventId: f.eventId, stageId: r1, playerId: typed.id, strokes: JSON.stringify([...new Array(9).fill(5), ...new Array(9).fill(null)]), status: "entered" },
    });
    await page.goto("/entry?stepper=1");
    const lists = page.locator("[data-cards-returned]");
    await expect(lists).toContainText("4 of 6 cards returned");
    await expect(lists.locator("[data-cards-not-returned] li")).toHaveCount(2);
    await expect(lists.locator("[data-cards-not-returned] li").filter({ hasText: typed.name })).toContainText("9 holes in, not signed yet");
    await expect(lists.locator("[data-cards-not-returned] li").filter({ hasText: silent.name })).toContainText("No card yet");
    await prisma.scorecard.deleteMany({ where: { stageId: r1, playerId: typed.id } });

    // EVERY CARD IN, ROUND OPEN: Close Round 1, which opens that round.
    for (const playerId of f.playerIds.slice(4)) {
      await prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: r1, playerId, strokes: JSON.stringify(new Array(18).fill(4)),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    }
    d = await dashboard(page);
    await expect(d.current).toContainText("Round 1");
    await expect(page.getByRole("link", { name: /Close Round 1/ }).first()).toHaveAttribute("href", `/stages?round=${r1}&stepper=1`);

    // BETWEEN ROUNDS: Round 1 closed; Round 2's tee sheet, on Round 2's stop.
    await prisma.stage.update({ where: { id: r1 }, data: { closedAt: new Date() } });
    d = await dashboard(page);
    await expect(d.current).toContainText("Round 2");
    await expect(page.getByRole("link", { name: /Publish the tee sheet/ }).first()).toBeVisible();
    await noCompleteButMore(page);
    // The Saturday night the panel named: ending early is there, named for what it does, only when asked
    // for. Opened, not pressed — its question names Round 2 (`completing-asks-about-unplayed-rounds.spec.ts`).
    const more = statusCard(page).getByRole("button", { name: "More actions", exact: true });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await expect(statusCard(page).getByRole("button", { name: END_EARLY })).toHaveCount(0);
    await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(statusCard(page).getByRole("button", { name: END_EARLY })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Make results final" })).toHaveCount(0);

    // DAY 2, THEN PLAY OVER: every card in and closed — now, and only now, Make results final.
    await prisma.stage.update({ where: { id: r2 }, data: { playedOn: today, teeSheetPublished: true } });
    for (const playerId of f.playerIds) {
      await prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: r2, playerId, strokes: JSON.stringify(new Array(18).fill(4)),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    }
    await prisma.stage.update({ where: { id: r2 }, data: { closedAt: new Date() } });
    d = await dashboard(page);
    // The Finish group's first stop is named for its act (docs/navigation.md: "Finish: Make results final, then Winners & money").
    await expect(d.current).toContainText("Make results final");
    await expect(d.stepper).toContainText("Every round closed · results not released");
    await expect(page.getByRole("button", { name: "Make results final" })).toBeVisible();

    // Reading never changed the tournament.
    expect(await f.status()).toBe("live");
    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});

/**
 * A KNOCKOUT ROUND UNDER WAY WAITS FOR ITS LAST MATCH, NOT A CARD (B139, B143).
 *
 * `lifecycle-track.test.ts` holds the sentence for a round's kind; no browser read it. A knockout has no scorecard, so
 * "Close Round 2 when the last card is in" under it is a promise nobody can keep. Two bracket rounds and one recorded
 * winner (`BracketWinner` is keyed by slot, not stage, and any one puts every knockout round under way, so no bracket
 * need be drawn): Round 1 holds the current stop, Round 2 is an under-way stop the track words itself, and "Every step,
 * with its reason" lists it. Read as the organizer reads it: open that list, find Round 2's row.
 */
test("a knockout round under way says it closes when the last match is finished, never a card", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "stepper-ko",
    event: { dates: "A knockout", startOn: today, endOn: addDays(today, 1) },
    rounds: [
      { type: "Bracket Stage", format: "Match Play", playedOn: today },
      { type: "Bracket Stage", format: "Match Play", playedOn: addDays(today, 1) },
    ],
  });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await prisma.bracketWinner.create({ data: { eventId: f.eventId, key: "winners-0-0", winnerId: f.playerIds[0], result: "2&1" } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    const d = await dashboard(page);
    await expect(d.current, "Round 2 is not the current stop, so its row holds the track's own words").not.toContainText("Round 2");
    await d.stepper.getByText("Every step, with its reason").click();
    const row = d.stepper.locator(".ls-row").filter({ hasText: "Round 2" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Under way. Close Round 2 when the last match is finished.");
    await expect(row, "a knockout has no card to wait for").not.toContainText("card");
    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});

/**
 * `build=1` STAYS ON THE ADDRESS ACROSS THE PRESSES AN ORGANIZER WALKS (F1 of the #1542 gate; SAT-1).
 *
 * The preview's two words are `?stepper=1&build=1`. A press that carries only the first drops the walker into the screens still live,
 * and `stepper=1` alone still draws a console, so the fault is silent. The walk opens the dashboard in the build preview and presses,
 * as the organizer does: the track's own link to score entry, then the menu's Winners & money and Prizes doors, then the old
 * `/money` address (which redirects to Prizes). After every press BOTH words are on the address. Read off the address the browser
 * is at, not off the link, so a redirect that drops a word is seen.
 *
 * WHAT IT CANNOT SEE: other rooms' links (`a-press-in-the-build-preview-stays-in-it.test.tsx` holds them by drawing); the redirect
 * step needs the WA-36 tail (#1542), so on a main without it that step is the red one.
 */
test("a walk through score entry, money and prizes in the build preview keeps build=1 on the address", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "stepper-build",
    event: { dates: "A one-day medal", startOn: today, endOn: today },
    rounds: [{ type: "Stroke Play Round", format: "Stroke Play", playedOn: today }],
  });
  const [r1] = f.stageIds;
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await prisma.stage.update({ where: { id: r1 }, data: { teeSheetPublished: true } });
    // One card in, as on day 1 of the walk above, so the Now is Round 1 and its job is "Open score entry".
    await prisma.scorecard.create({
      data: {
        eventId: f.eventId, stageId: r1, playerId: f.playerIds[0], strokes: JSON.stringify(new Array(18).fill(4)),
        status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
      },
    });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const bothWords = async (where: string) => {
      const q = new URL(page.url()).searchParams;
      expect(q.get("stepper"), `${where}: stepper=1 left the address (${page.url()})`).toBe("1");
      expect(q.get("build"), `${where}: build=1 left the address (${page.url()})`).toBe("1");
    };
    const sidebar = page.locator("aside.app-sidebar nav");

    await page.goto("/dashboard?stepper=1&build=1");
    await expect(page.getByRole("region", { name: "Where this tournament is" })).toBeVisible();
    await bothWords("the dashboard");

    // From the track into score entry.
    await page.getByRole("region", { name: "Where this tournament is" }).getByRole("link", { name: /Open score entry/ }).first().click();
    await expect(page).toHaveURL(/\/entry\?/);
    await bothWords("the track's press into score entry");

    // From the menu to money's door and to prizes.
    await expect(sidebar).toBeVisible();
    await sidebar.locator('a.side-link[href^="/prizes"]').first().click();
    await expect(page).toHaveURL(/\/prizes\?/);
    await bothWords("the menu's press to prizes");

    // The old address of money redirects to Prizes when money has no room of its own; either way the walker stays in the preview.
    await page.goto("/money?stepper=1&build=1");
    await expect(sidebar.locator('a.side-link[href^="/entry"]').first()).toBeEnabled();
    await bothWords("the redirect from /money");
    expect(new URL(page.url()).pathname, "/money bounced out of the console").toMatch(/^\/(money|prizes)$/);

    // And on to score entry again from the menu: the press after the redirect is still in the preview.
    await sidebar.locator('a.side-link[href^="/entry"]').first().click();
    await expect(page).toHaveURL(/\/entry\?/);
    await bothWords("the menu's press back to score entry");

    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
