import { test, expect, type Page } from "./coverage";
import { ScoreEntryPage } from "./console/scoreEntry";
import { statusCard } from "./end-early";
import { consoleUrl } from "../src/lib/console-url";
import { prisma, makeClub, dropClub, makeEvent, signIn, type Club } from "./rounds-fixture";

/**
 * CLOSING A MATCH-PLAY ROUND WITH ONE MATCH STILL OUT, ON A PHONE (the Golf Product Lead's ruling of 18 Dec 2026, cases 8 and
 * 12). An undated league waits on Round 1 for a match nobody will play, and a Match Play round had no "This round is finished"
 * tick, so it waited for ever. Walked as the secretary does: the event home says what opens Round 2 and its button opens Round
 * 1's scores, the same sentence stands over the tick, the tick asks about the match out, "Keep it open" writes nothing, "Close
 * anyway" closes the round, and the event home is on Round 2. At 320 and at 393 px, and nothing scrolls sideways.
 *
 * Which round every other reader is on is asked of real rows in `a-league-is-on-one-round.audit.test.ts`.
 *
 * One club, `zz-rr-one-out`, with invented names and `@example.invalid` addresses, dropped afterwards. Service workers blocked.
 * Memory: one browser context and one page at a time, about 150 MB.
 */

const MARK = "zz-rr-one-out";

const closedAt = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id }, select: { closedAt: true } })).closedAt;

/** An undated league of two match-play rounds, both drawn: four matches a round, three of Round 1's over and one at one hole. */
async function leagueWithOneOut(club: Club, name: string) {
  const { event, stages, players, flights } = await makeEvent(club, name, {
    status: "live",
    stages: [
      { type: "Round Robin", format: "Match Play", scoringBasis: "gross" },
      { type: "Round Robin", format: "Match Play", scoringBasis: "gross" },
    ],
    players: 8,
    flights: 1,
    event: { format: "match", launchedAt: new Date() },
  });
  const won = new Array(18).fill("A");
  const begun = ["A", ...new Array(17).fill(null)];
  const untouched = new Array(18).fill(null);
  const draw = async (stageId: string, pairs: [number, number][], cards: (string | null)[][]) => {
    for (const [i, [a, b]] of pairs.entries()) {
      await prisma.match.create({
        data: { eventId: event.id, stageId, groupId: flights[0].id, round: 1, playerAId: players[a].id, playerBId: players[b].id, holes: JSON.stringify(cards[i]) },
      });
    }
  };
  await draw(stages[0].id, [[0, 1], [2, 3], [4, 5], [6, 7]], [won, won, won, begun]);
  await draw(stages[1].id, [[0, 2], [1, 3], [4, 6], [5, 7]], [untouched, untouched, untouched, untouched]);
  return { eventId: event.id, round1: stages[0].id };
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const HELD = "Round 1: 3 of 4 matches finished. Round 2 opens when the last one is in, or when you close Round 1.";
const QUESTION = "1 of 4 matches in Round 1 is not finished. It keeps the holes it has, and the committee decides it. Close Round 1 anyway?";

test.describe("@redesign a match-play round closes with one match still out", () => {
  let club: Club;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: "UTC" });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  for (const width of [320, 393]) {
    test(`at ${width} px: the home says what opens Round 2, the tick asks, and closing Round 1 opens it`, async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(150_000);
      const { eventId, round1 } = await leagueWithOneOut(club, `Winter League ${width}`);
      const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", viewport: { width, height: 780 } });
      try {
        await signIn(context, baseURL!, club, eventId);
        const page = await context.newPage();
        await page.goto(consoleUrl("/dashboard", "build"));
        await expect(statusCard(page)).toContainText(HELD);
        const press = statusCard(page).getByRole("link", { name: /Open Round 1 scores/ });
        await expect(press).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${round1}`));
        expect(await sideways(page), "the event home scrolls sideways").toBeLessThanOrEqual(0);

        await press.click();
        await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
        expect(new URL(page.url()).searchParams.get("round"), "the press opened another round").toBe(round1);
        const screen = new ScoreEntryPage(page);
        const section = await screen.openClose();
        await expect(section.locator("[data-round-held]")).toHaveText(HELD);

        const tick = screen.finishedTick(section);
        const ask = section.getByRole("group", { name: "Close the round anyway?" });
        await expect(tick).not.toBeChecked();
        // A press, not `check()`: the tick asks first, so it stays as it was.
        await tick.click();
        await expect(ask).toContainText(QUESTION);
        expect(await sideways(page), "the question scrolls Score entry sideways").toBeLessThanOrEqual(0);
        await ask.getByRole("button", { name: "Keep it open" }).click();
        await expect(tick).toBeEnabled();
        await expect(ask).toHaveCount(0);
        await expect(tick).not.toBeChecked();
        expect(await closedAt(round1), "Keep it open closed the round").toBeNull();

        await tick.click();
        await ask.getByRole("button", { name: "Close anyway" }).click();
        await expect(tick).toBeChecked();
        await expect.poll(() => closedAt(round1), { message: "Close anyway did not close the round" }).not.toBeNull();

        // Seen again on fresh loads: Round 1 reads closed, and the event home is on Round 2.
        await page.reload();
        await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
        await expect(screen.closeLine()).toContainText("is closed");
        await page.goto(consoleUrl("/dashboard", "build"));
        await expect(statusCard(page).getByRole("link", { name: /Round 2/ })).toBeVisible();
        await expect(statusCard(page)).not.toContainText("opens when");
      } finally {
        await context.close();
      }
    });
  }
});
