import { test, expect, type Page } from "./coverage";
import { seedCasual, teardownCasual } from "./casual-fixture.mjs";
import { ANN, BEA, play, startNassau } from "./nassau-on-a-phone";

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

// Eighteen holes tapped and saved one by one, with five page loads, take 22 to 29.6 seconds on GitHub's phones (main and three other
// runs, 13-14 Dec 2026), and the default budget is 30: run 49237700761 reached it on the last page load, with every save answered and
// nothing waiting. So the limit is twice what the card takes, and a press that hangs still fails.
test.describe.configure({ timeout: 60_000 });

test.beforeAll(async () => {
  const { session } = await seedCasual();
  process.env.NASSAU_SESSION = session;
});
test.afterAll(async () => {
  await teardownCasual();
});

test.beforeEach(async ({ context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "scored on a phone, hole by hole");
  context.on("requestfinished", (r) => {
    const u = new URL(r.url());
    if (r.resourceType() !== "document" && r.method() !== "POST" && !u.searchParams.has("_rsc")) return;
    const t = r.timing();
    console.log("RR " + r.method() + " " + r.resourceType() + " " + u.pathname + " first " + Math.round(t.responseStart) + " end " + Math.round(t.responseEnd));
  });
  await context.addCookies([{ name: "ng_session", value: process.env.NASSAU_SESSION!, url: baseURL! }]);
});

async function roundScreen(page: Page) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await page.waitForURL(/\/entry/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "The round" })).toBeVisible();
  return page.locator("main").innerText();
}

const WAITS = "Who pays whom shows here when the front, back and overall are all decided.";
const A_PAYS_B = /\S+ Zed pays \S+ Zed \$\d/;

test("overall closed early, back nine still played and lost: three bets, one handover", async ({ page }) => {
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
  // ON THE SCREEN THE LAST TAP LEFT, with no page loaded: a save draws the round again from rows read after it, never
  // from what an earlier drawing of the screen read.
  const main = page.locator("main");
  await expect(main, "the 18th decided the last bet, and the screen it was tapped on does not say who pays").toContainText(`${ANN} pays ${BEA} $20.00`, { timeout: 20_000 });
  // The 18th was Bea's, not Ann's. Back nine: Bea 4 (10-12, 18), Ann 4 (13-16), 17 halved -> halved, $0.
  // Net: Bea 20 + 20 = +$40. The figure follows the correction, where it was made.
  await play(page, { 18: BEA }, 18, 18);
  await expect(main, "the 18th was corrected and the money on the same screen did not follow").toContainText(`${ANN} pays ${BEA} $40.00`, { timeout: 20_000 });
  await expect(main).not.toContainText(`${ANN} pays ${BEA} $20.00`);
  // And back, as it was played.
  await play(page, won, 18, 18);
  await expect(main).toContainText(`${ANN} pays ${BEA} $20.00`, { timeout: 20_000 });
  const done = await roundScreen(page);
  expect(done).toContain(`${ANN} pays ${BEA} $20.00`);
  expect(done.match(/ pays [^\n]*\$\d/g)?.length, "more handovers than the bets need").toBe(1);
});

test("a halved front nine moves no money; the back and the overall do", async ({ page }) => {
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
