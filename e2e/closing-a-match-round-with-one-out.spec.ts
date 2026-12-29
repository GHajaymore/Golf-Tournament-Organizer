import { test, expect } from "./coverage";
import { ScoreEntryPage } from "./console/scoreEntry";
import { pageSidewaysPx } from "./overflow";
import { homeDock, homeJob, homeJobSays, homeKicker } from "./console/home";
import { consoleUrl } from "../src/lib/console-url";
import { shortDate } from "../src/lib/domain/round-dates";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn, type Club } from "./rounds-fixture";

/**
 * CLOSING A MATCH-PLAY ROUND WITH ONE MATCH STILL OUT, ON A PHONE (the Golf Product Lead's ruling of 18 Dec 2026, cases 8 and
 * 12). An undated league waits on Round 1 for a match nobody will play, and a Match Play round had no "This round is finished"
 * tick, so it waited for ever. Walked as the secretary does: the event home says what opens Round 2 (the job, said once in Home's
 * card) and its one filled press, in the card's Dock, opens Round 1's scores, the same sentence stands over the tick, the tick asks about the match out, "Keep it open" writes nothing, "Close
 * anyway" closes the round, and the event home is on Round 2. Match Play and Nassau, which had no tick either. At 320 and at 393 px,
 * and nothing scrolls sideways.
 *
 * THEN A DATED ONE, EVERY MATCH OVER (the second ruling of that day, cases 1, 2, 5 and 10). Round 1's night has gone by: with a match
 * out the home counts it, and once that match is in the league waits on Round 1 for Round 2's own day, with "Close Round 1" the press.
 * The step bar's count, the job in Home's card (its kicker and its line) and the Dock's filled press name one round, and on Round
 * 2's day they all name Round 2. (Where the new Home is shown the step bar has no Now box and the status card no job: K7, H2.)
 *
 * Which round every other reader is on is asked of real rows in `a-league-is-on-one-round.audit.test.ts`.
 *
 * One club, `zz-rr-one-out`, with invented names and `@example.invalid` addresses, dropped afterwards. Service workers blocked.
 * Memory: one browser context and one page at a time, about 150 MB.
 */

const MARK = "zz-rr-one-out";
const ZONE = "UTC";
/** A match played to its last hole, and one at one hole. */
const won = new Array(18).fill("A");
const begun = ["A", ...new Array(17).fill(null)];

const closedAt = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id }, select: { closedAt: true } })).closedAt;

/** A league of two rounds, both drawn, undated unless `days` dates them: four matches a round, three of Round 1's over and one at one hole. */
async function leagueWithOneOut(club: Club, name: string, format: "Match Play" | "Nassau" = "Match Play", days: [string, string] = ["", ""]) {
  const { event, stages, players, flights } = await makeEvent(club, name, {
    status: "live",
    stages: [
      { type: "Round Robin", format, scoringBasis: "gross", playedOn: days[0] },
      { type: "Round Robin", format, scoringBasis: "gross", playedOn: days[1] },
    ],
    players: 8,
    flights: 1,
    event: { format: "match", launchedAt: new Date() },
  });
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
  return { eventId: event.id, round1: stages[0].id, round2: stages[1].id };
}

const HELD = "Round 1: 3 of 4 matches finished. Round 2 opens when the last one is in, or when you close Round 1.";
const QUESTION = "1 of 4 matches in Round 1 is not finished. It keeps the holes it has, and the committee decides it. Close Round 1 anyway?";

test.describe("@redesign a match-play round closes with one match still out", () => {
  let club: Club;

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
  });
  test.afterAll(async () => {
    await dropClub(MARK);
  });

  for (const [format, width] of [["Match Play", 320], ["Match Play", 393], ["Nassau", 320], ["Nassau", 393]] as const) {
    test(`${format} at ${width} px: the home says what opens Round 2, the tick asks, and closing Round 1 opens it`, async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(150_000);
      const { eventId, round1 } = await leagueWithOneOut(club, `Winter ${format} ${width}`, format);
      const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", viewport: { width, height: 780 } });
      try {
        await signIn(context, baseURL!, club, eventId);
        const page = await context.newPage();
        await page.goto(consoleUrl("/dashboard", "build"));
        await expect(homeJobSays(page)).toContainText(HELD);
        const press = homeDock(page).getByRole("link", { name: /Open Round 1 scores/ });
        await expect(press, "the way to Round 1's scores is not the one filled press").toHaveClass(/c-primary/);
        await expect(press).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${round1}`));
        expect(await pageSidewaysPx(page), "the event home scrolls sideways").toBeLessThanOrEqual(0);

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
        expect(await pageSidewaysPx(page), "the question scrolls Score entry sideways").toBeLessThanOrEqual(0);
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
        await expect(homeJobSays(page)).toBeVisible();
        await expect(homeDock(page).getByRole("link", { name: /Round 2/ })).toBeVisible();
        await expect(homeJob(page)).not.toContainText("opens when");
      } finally {
        await context.close();
      }
    });
  }

  for (const width of [320, 393]) {
    test(`at ${width} px: every match over, Round 1 stays up until Round 2's day, and Close Round 1 is the one press`, async ({ browser, baseURL }, testInfo) => {
      test.setTimeout(180_000);
      const today = dayIn(ZONE);
      const { eventId, round1, round2 } = await leagueWithOneOut(club, `Spring League ${width}`, "Match Play", [addDays(today, -1), addDays(today, 6)]);
      /** The club has no country, so it writes a day as the app does by default. */
      const held = (state: string, day: string) => `Round 1: ${state}. Round 2 opens on ${shortDate(day, "en-US")}, or sooner if you close Round 1.`;
      const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", viewport: { width, height: 780 } });
      try {
        await signIn(context, baseURL!, club, eventId);
        const page = await context.newPage();
        const bar = page.locator("section.ls:not(.ls-folded)");
        /** The home, loaded afresh: the step bar's count, the job's kicker and its line, and the Dock's one filled press, all on one round. */
        const home = async (round: number, press: string, said: string) => {
          await page.goto(consoleUrl("/dashboard", "build"));
          await expect(homeKicker(page)).toContainText(`Now · Round ${round}`, { timeout: 30_000 });
          await expect(bar.locator(".ls-title")).toHaveText("Play · 0 of 2 done");
          await expect(homeJobSays(page)).toContainText(said);
          const link = homeDock(page).getByRole("link", { name: press });
          await expect(link).toBeVisible();
          // The one press: filled, and the only filled one in the Dock.
          await expect(link, `${press} is not the filled press`).toHaveClass(/c-primary/);
          await expect(homeDock(page).locator(".c-primary"), "the Dock holds two filled presses").toHaveCount(1);
          expect(await pageSidewaysPx(page), "the event home scrolls sideways").toBeLessThanOrEqual(0);
          return link;
        };

        // Round 1's night was yesterday, and one match is out: what is in, and the way to it (case 10).
        const open = await home(1, "Open Round 1 scores", held("3 of 4 matches finished", addDays(today, 6)));
        await expect(open).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${round1}`));

        // It comes in: the league waits on Round 1 for Round 2's day (case 1), and on the night itself it read the same (case 2).
        await prisma.match.updateMany({ where: { stageId: round1 }, data: { holes: JSON.stringify(won) } });
        await prisma.stage.update({ where: { id: round1 }, data: { playedOn: today } });
        await prisma.stage.update({ where: { id: round2 }, data: { playedOn: addDays(today, 7) } });
        await home(1, "Close Round 1", held("all 4 matches finished", addDays(today, 7)));
        await prisma.stage.update({ where: { id: round1 }, data: { playedOn: addDays(today, -1) } });
        await prisma.stage.update({ where: { id: round2 }, data: { playedOn: addDays(today, 6) } });
        const ALL_IN = held("all 4 matches finished", addDays(today, 6));
        await home(1, "Close Round 1", ALL_IN);

        // Round 2's own day: every one of them is on Round 2, and Round 1 was never closed (case 5).
        await prisma.stage.update({ where: { id: round2 }, data: { playedOn: today } });
        await home(2, "Open score entry", "Round 2 is being played");
        expect(await closedAt(round1), "Round 2's day closed Round 1").toBeNull();

        // Sooner, by closing it: the press, the sentence over the tick, and no question, for every match is over.
        await prisma.stage.update({ where: { id: round2 }, data: { playedOn: addDays(today, 6) } });
        const close = await home(1, "Close Round 1", ALL_IN);
        await expect(close).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${round1}`));
        await close.click();
        await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible" });
        const screen = new ScoreEntryPage(page);
        const section = await screen.openClose();
        await expect(section.locator("[data-round-held]")).toHaveText(ALL_IN);
        expect(await pageSidewaysPx(page), "the sentence scrolls Score entry sideways").toBeLessThanOrEqual(0);
        await screen.finishedTick(section).click();
        await expect(screen.finishedTick(section)).toBeChecked();
        await expect(section.getByRole("group", { name: "Close the round anyway?" })).toHaveCount(0);
        await expect.poll(() => closedAt(round1), { message: "the tick did not close the round" }).not.toBeNull();

        await page.goto(consoleUrl("/dashboard", "build"));
        // Round 2 is six days ahead, so the job is its wait: the card names Round 2 and no longer Round 1, and nothing offers to close it.
        await expect(homeJobSays(page)).toContainText("Round 2", { timeout: 30_000 });
        await expect(homeJob(page)).not.toContainText("Round 1");
        await expect(bar.locator(".ls-title")).toHaveText("Play · 1 of 2 done");
        await expect(page.locator("main").getByRole("link", { name: /Close Round 1/ })).toHaveCount(0);
        await expect(page.locator("main").getByRole("button", { name: /Close Round 1/ })).toHaveCount(0);
      } finally {
        await context.close();
      }
    });
  }
});
