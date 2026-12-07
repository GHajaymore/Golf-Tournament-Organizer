import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seedCasual, teardownCasual } from "./casual-fixture.mjs";

/**
 * A NASSAU'S FIGURES, AGAINST A TABLE WORKED BY HAND FROM THE RULES.
 *
 * A Nassau is three matches on one card: the front nine (holes 1-9), the back
 * nine (10-18) and the overall (1-18). Each is its own match play match, won
 * when one side is up by more than the holes left in THAT match, so:
 *
 *   - the overall can close out (7&6) while the back nine is still being
 *     played, and the back stays live until it is decided or hole 18 is played;
 *   - a nine that ends all square is halved: each side keeps its own stake,
 *     so it moves no money (a half to each, which nets to nothing);
 *   - the round screen (/entry) shows NO handover until all three bets are decided
 *     (PR #821, `moneyWaitsFor`): the waiting line meanwhile. A settled segment
 *     is shown live only as "settled so far" on /me/money, for a player linked
 *     to the signed-in user: a follow-up, this spec's players are not.
 *
 * Each expectation below was counted on paper before the spec was written; none
 * was copied from the app or from casual-round.spec.ts. Every game is Ann Zed
 * (side A) against Bea Zed (side B), entered hole by hole as the scorer taps
 * "Hole N to <name>" / "Hole N halved". Stake is per player per bet.
 * One handover pays the net of the three bets: sum of (+stake won, -stake lost).
 */

test.beforeAll(async () => {
  const { session } = await seedCasual();
  process.env.NASSAU_SESSION = session;
});
test.afterAll(async () => {
  await teardownCasual();
});

test.beforeEach(async ({ context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "scored on a phone, hole by hole");
  await context.addCookies([{ name: "ng_session", value: process.env.NASSAU_SESSION!, url: baseURL! }]);
});

const ANN = "Ann Zed";
const BEA = "Bea Zed";

async function startNassau(page: Page, stake: string) {
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await page.goto("/match/new");
  await page.getByRole("button", { name: /^Match Play\b/ }).click();
  await page.getByRole("button", { name: /play level \(gross\)/ }).click();
  await page.getByRole("button", { name: "Nassau", exact: true }).click();
  await page.getByLabel("Stake per player").fill(stake);
  for (const [i, name] of [ANN, BEA].entries()) {
    const box = page.getByRole("combobox", { name: `Player ${i + 1} name` });
    if (!(await box.count())) await page.getByRole("button", { name: /Add a player/ }).click();
    await box.fill(name);
  }
  const course = page.getByRole("combobox", { name: "Where are you playing?" });
  await course.click();
  await course.fill("Fairway Meadows");
  const option = page.locator('#course-picker-list [role="option"]', { hasText: "Fairway Meadows" }).first();
  await expect(option, "the course search found nothing").toBeVisible({ timeout: 20_000 });
  await option.click();
  const start = page.getByRole("button", { name: /Start the (round|match)/ });
  await expect(start).toBeEnabled();
  await start.click();
  await page.waitForURL((u) => !u.pathname.startsWith("/match/new"), { timeout: 30_000 });
  expect(errors, "the setup screen threw").toEqual([]);
  await page.goto(`/entry?bust=${Date.now()}`);
}

/** Holes in `winners` go to that name; any other hole in range is halved. */
async function play(page: Page, winners: Record<number, string>, from: number, to: number) {
  for (let h = from; h <= to; h += 1) {
    const w = winners[h];
    const answer = page.getByRole("button", { name: w ? `Hole ${h} to ${w}` : `Hole ${h} halved` });
    await expect(answer).toBeVisible();
    // Wait until the button is ENABLED (it is aria-disabled while the previous hole saves), THEN centre it, and
    // instantly: globals.css has `html { scroll-behavior: smooth }`, which animates a plain scrollIntoView, and a
    // centring done while the save was still landing ended up back under the sticky `.m-topbar` at 320 px, so
    // Playwright backed off 100 ms then 500 ms, twice a tap (traces of run 47807229208).
    await expect(answer).toBeEnabled();
    await answer.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await answer.click();
    await expect(page.getByRole("button", { name: `Hole ${h}, ${w ? `won by ${w}` : "halved"}` })).toBeVisible();
  }
  await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
}

async function roundScreen(page: Page) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await page.waitForURL(/\/entry/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "The round" })).toBeVisible();
  return page.locator("main").innerText();
}

const WAITS = "Who pays whom shows here when the front, back and overall are all decided.";
const A_PAYS_B = /\S+ Zed pays \S+ Zed \$\d/;

/**
 * Budget for an 18-hole card. MEASURED: trace of run 47793145142 (small-phone, 320 px) showed this test at
 * about 30.1 s of steady work against the 30 s default, of which about 10.4 s was Playwright retrying taps the
 * top bar covered (now scrolled clear, above) and the rest about 0.86 s a tap (0.2 s waiting for the previous
 * save, the save itself) plus about 6 s of setup and 4 page loads. With the retries gone the expected work is
 * 30.1 - 10.4 = 19.7 s; 40 s is twice that, headroom for a slow runner and still under the 60 s cap. If repeat
 * traces confirm about 20 s with no intercepts, this can come down toward the 30 s default.
 */
const EIGHTEEN_HOLES_MS = 40_000;

test("overall closed early, back nine still played and lost: three bets, one handover", async ({ page }) => {
  test.setTimeout(EIGHTEEN_HOLES_MS);
  await startNassau(page, "20");
  // Bea wins 1,2,3,6,10,11,12; Ann wins 13,14,15,16,18; 4,5,7,8,9,17 halved.
  const won: Record<number, string> = {};
  for (const h of [1, 2, 3, 6, 10, 11, 12]) won[h] = BEA;
  for (const h of [13, 14, 15, 16, 18]) won[h] = ANN;

  //  Front 1-9 : Bea 4 holes, Ann 0 -> Bea 4 up with 3 left at the 6th: closed, Bea.        Bea +$20
  //  Overall   : after 12 Bea has 7 holes, Ann 0 -> 7 up with 6 left: Bea 7&6.              Bea +$20
  //  Back 10-18: Bea 3 (10-12), Ann 5 (13-16, 18), 17 halved -> Ann 2 up at the 18th.       Ann +$20
  //  Net: Bea 20 + 20 - 20 = +$20, Ann -$20 -> "Ann Zed pays Bea Zed $20.00", one handover.
  await play(page, won, 1, 12);
  const atTwelve = await roundScreen(page);
  await expect(page.locator("[data-match-line]")).toHaveText(new RegExp(`^${BEA} won 7&6$`, "i"));
  // Overall decided, back nine only 3 holes old: pending, so no money.
  expect(atTwelve, "money shown with the back nine still live").not.toMatch(A_PAYS_B);
  expect(atTwelve).toContain(WAITS);

  await play(page, won, 13, 18);
  const done = await roundScreen(page);
  expect(done).toContain(`${ANN} pays ${BEA} $20.00`);
  expect(done.match(/ pays [^\n]*\$\d/g)?.length, "more handovers than the bets need").toBe(1);
});

test("a halved front nine moves no money; the back and the overall do", async ({ page }) => {
  test.setTimeout(EIGHTEEN_HOLES_MS); // same 18 taps and 4 page loads, same measured basis as above
  await startNassau(page, "5");
  // Ann wins 2, 11, 15; Bea wins 5, 13; everything else halved.
  const won: Record<number, string> = { 2: ANN, 5: BEA, 11: ANN, 13: BEA, 15: ANN };

  //  Front 1-9 : Ann 1 (2nd), Bea 1 (5th), 6-9 halved -> all square after 9: halved, a half each = $0.
  //  Overall   : at the 9th Ann 1, Bea 1 -> all square.
  //  Back 10-18: Ann 2 (11, 15), Bea 1 (13) -> Ann 1 up; 1 up with 1 left at 17 is not closed, played to 18. Ann +$5
  //  Overall   : front level, back Ann 1 up -> Ann 1 up at the 18th.                                          Ann +$5
  //  Net: Ann +$10, Bea -$10 -> "Bea Zed pays Ann Zed $10.00", one handover (the front adds none).
  await play(page, won, 1, 9);
  const atNine = await roundScreen(page);
  await expect(page.locator("[data-match-line]")).toHaveText(/^All square through 9$/i);
  expect(atNine, "money shown after nine holes of eighteen").not.toMatch(A_PAYS_B);
  expect(atNine).toContain(WAITS);

  await play(page, won, 10, 18);
  const done = await roundScreen(page);
  expect(done).toContain(`${BEA} pays ${ANN} $10.00`);
  expect(done.match(/ pays [^\n]*\$\d/g)?.length, "more handovers than the bets need").toBe(1);
});

test("abandoned after 12 holes: the front is decided, the back and overall are pending, no money", async ({ page }) => {
  await startNassau(page, "10");
  // Ann wins 3 and 7; Bea wins 10, 11, 12; everything else halved. Holes 13-18 never played.
  const won: Record<number, string> = { 3: ANN, 7: ANN, 10: BEA, 11: BEA, 12: BEA };

  // OPEN QUESTION (product ruling pending): whether a front nine won but never followed by a finish is ever shown as money on /entry.
  // So this asserts ONLY the state after hole 12, never what an abandoned round finally shows.
  //  Front 1-9 : Ann 2 (3rd, 7th), Bea 0 -> Ann 2 up after 9, decided for Ann (the one match line below is not the front's).
  //  Overall   : the match line "Bea Zed 1 up through 12" IS THE OVERALL (holes 1-12). Working: Ann wins 3, 7 = 2;
  //              Bea wins 10, 11, 12 = 3; the rest halved. Bea 3 - Ann 2 = Bea 1 up, 6 holes left: pending.
  //  Back 10-18: Bea 3 up with 6 left: pending.
  //  /entry (PR #821) holds every handover until front, back and overall are ALL decided, so: the waiting line, no handover, no position.
  await play(page, won, 1, 12);
  const text = await roundScreen(page);
  await expect(page.locator("[data-match-line]")).toHaveText(new RegExp(`^${BEA} 1 up through 12$`, "i"));
  expect(text, "money shown on a round with six holes unplayed").not.toMatch(A_PAYS_B);
  expect(text).not.toMatch(/[+−-]\$\d/);
  expect(text).toContain(WAITS);
});
