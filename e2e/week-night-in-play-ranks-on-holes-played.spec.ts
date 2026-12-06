import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, addDays, dayIn, signIn, CARD_PARS } from "./rounds-fixture";

/**
 * A LEAGUE NIGHT STILL BEING PLAYED, ON THE WEEK SHEET: THE BOARD'S ORDER, NOT THE RAW TOTALS' (6 Dec 2026).
 *
 * The week sheet's "The night · Results" ranked a night on the raw total, so while it was being played the card
 * with the fewest holes on it led: a member thru 6 at one over sat above a member thru 15 at two under. The
 * leaderboard has ranked relative to par for the holes each player has played since 2026-09-18; `compareNight`
 * now asks the same rule (`scoreOnBasis`).
 *
 * The night is part-played as a scorer leaves it: three members' cards stored hole by hole, as entered, on a GROSS
 * night so no handicap enters it. Every figure is worked from the fixture's own pars (`CARD_PARS`), never assumed:
 *
 *   "thru 6"   par over the first six holes, plus one on the 1st      → +1, the lowest total on the sheet
 *   "thru 15"  par over the first fifteen, less one on the 1st and 2nd → −2
 *   "thru 18"  par on every hole                                      → level
 *
 * The secretary reads the week (`/week?round=…`, busted). The rows must run −2, level, +1, the thru-15 card first
 * and the thru-6 card last, with the places 1st, 2nd, 3rd. CONTROL: the thru-6 card's total IS the lowest, so a
 * sheet ranked on raw totals would put it first and this spec would go red.
 *
 * Reads only, so no save and no service worker to block; one context and one page, about 150 MB. Two sizes.
 */

const WALKED = ["desktop", "phone"];

test("a league night part-played: the week sheet ranks on par for the holes each card has played", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "two sizes: the order is the server's, the same at every width");
  test.setTimeout(120_000);
  const errors: string[] = [];
  const mark = `zz-week-inplay-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const today = dayIn("");
    const made = await makeEvent(club, "Thursday League", {
      status: "live",
      // Two weekly rounds make it a league (`navFlagsOf`); tonight is the first, on gross.
      stages: [
        { playedOn: today, format: "Stroke Play", scoringBasis: "gross" },
        { playedOn: addDays(today, 7), format: "Stroke Play", scoringBasis: "gross" },
      ],
      players: 3,
    });
    const night = made.stages[0].id;
    const [six, fifteen, eighteen] = made.players;
    const card = (thru: number, over: Record<number, number>) =>
      CARD_PARS.map((par, j) => (j < thru ? par + (over[j + 1] ?? 0) : null));
    const cards = [
      { player: six, thru: 6, strokes: card(6, { 1: 1 }) },
      { player: fifteen, thru: 15, strokes: card(15, { 1: -1, 2: -1 }) },
      { player: eighteen, thru: 18, strokes: card(18, {}) },
    ];
    for (const c of cards) {
      await prisma.scorecard.create({
        data: { eventId: made.event.id, stageId: night, playerId: c.player.id, strokes: JSON.stringify(c.strokes), status: "entered" },
      });
    }
    const total = (s: (number | null)[]) => s.reduce<number>((a, b) => a + (b ?? 0), 0);
    const parFor = (thru: number) => CARD_PARS.slice(0, thru).reduce((a, b) => a + b, 0);
    const toPar = cards.map((c) => total(c.strokes) - parFor(c.thru));
    expect(toPar, "the fixture's figures, worked from its pars").toEqual([1, -2, 0]);
    expect(Math.min(...cards.map((c) => total(c.strokes))), "CONTROL: the thru-6 card is not the lowest total, so raw order could not be told apart").toBe(total(cards[0].strokes));

    await signIn(context, baseURL!, club, made.event.id);
    const page = await context.newPage();
    watchPageErrors(page, errors, "secretary");
    const response = await page.goto(`/week?round=${night}&bust=${Date.now()}`);
    expect(response?.status(), "the week sheet did not answer 200").toBe(200);
    expect(new URL(page.url()).pathname, "the week sheet sent the secretary elsewhere").toBe("/week");

    const results = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Results$/ }) });
    await expect(results, "the week sheet has no Results for the night").toBeVisible();
    const rows = results.locator("table tbody tr");
    await expect(rows).toHaveCount(3);
    const read = await rows.evaluateAll((trs) =>
      trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => (td.textContent ?? "").trim())),
    );
    // [place, name with "thru N", gross]: a gross night has one strokes column.
    expect(read.map((r) => r[0]), "the places do not run 1st, 2nd, 3rd").toEqual(["1st", "2nd", "3rd"]);
    expect(read[0][1], "the thru-15 card at two under is not first").toContain(fifteen.name);
    expect(read[0][1]).toContain("thru 15");
    expect(read[1][1], "the card of eighteen at level is not second").toContain(eighteen.name);
    expect(read[2][1], "the thru-6 card at one over is not last: the sheet ranks on raw totals").toContain(six.name);
    expect(read[2][1]).toContain("thru 6");
    expect(read.map((r) => Number.parseInt(r[r.length - 1], 10)), "the totals are not the cards' own").toEqual([
      total(cards[1].strokes),
      total(cards[2].strokes),
      total(cards[0].strokes),
    ]);
    expect(errors, "the page threw").toEqual([]);
  } finally {
    await context.close();
    await dropClub(mark);
  }
});
