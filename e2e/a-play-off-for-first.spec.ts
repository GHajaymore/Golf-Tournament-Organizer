import type { BrowserContext, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { pressComplete } from "./end-early";

/**
 * A PLAY-OFF DECIDED IT: the secretary says so in the box that makes the results final, and the board follows.
 *
 * Journey: results and money. Just before: the last round is closed, play is over, and two players (or two pairs of a
 * foursomes) are level for first.
 * Here: Make results final says who leads on countback; "Settled by a play-off?", the other name, Save; the same box then
 * says who won the play-off and makes the results final. Just after: the leaderboard names the play-off's winner, and the
 * winner is first on it. The rule and every other screen are the unit tests' (`a-play-off-decides-first-place.test.tsx`, and
 * `a-pairs-event-names-its-winners.test.tsx` for pairs).
 *
 * The cards, worked by hand (handicap 0, par 72): the first player has one more than par on the 1st, the second one more on
 * the 18th, so both are 73 and the last nine puts the first player ahead; the other two are 90. The pairs' two cards are the
 * same two: 73 each, and the first pair ahead on the last nine.
 *
 * Their own club and event per size, invented names, dropped in the finally. Memory: light, one page. Desktop and the
 * phone: the two sizes whose box is a different shape. The results box is the same component on every engine.
 */
test.use({ storageState: { cookies: [], origins: [] } });

/** From the dashboard to the board: the one box, pressed as the secretary presses it, whoever was level for first. */
async function sayWhoWonThePlayoff(page: Page, eventId: string, led: string, won: string) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await pressComplete(page);
  const box = page.getByRole("alertdialog");
  const line = box.locator("[data-first-place-line]");
  await expect(line, "the box does not say who leads on countback").toHaveText(`First place: ${led}, on countback.`, { timeout: 20_000 });

  await box.getByRole("button", { name: "Settled by a play-off?" }).click();
  await expect(box.getByRole("group", { name: "Who won the play-off?" })).toBeVisible();
  // One thing at a time: nothing makes the results final over an answer that was chosen and not saved.
  await expect(box.getByRole("button", { name: "Make results final" }), "the box can be finished over an unsaved answer").toHaveCount(0);
  await expect(box.getByRole("radio", { checked: true }), "a winner was chosen for the committee").toHaveCount(0);
  const winner = page.getByRole("radio", { name: new RegExp(`^${won},`) });
  await box.locator("label").filter({ has: winner }).click();
  await expect(winner).toBeChecked();
  await box.getByLabel("Where it ended (optional)").fill("2nd extra hole");
  await box.getByRole("button", { name: "Save", exact: true }).click();
  await expect(line, "the box does not say who won the play-off").toHaveText(`First place: ${won}, who won the play-off.`, { timeout: 30_000 });

  await box.getByRole("button", { name: "Make results final" }).click();
  await expect
    .poll(async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, { timeout: 30_000, message: "the results were not made final" })
    .toBe("completed");

  await page.goto(`/leaderboard?bust=${Date.now()}`);
  await expect(page.getByText(`${won} won the play-off for first.`).locator("visible=true").first(), "the board does not say what decided first place").toBeVisible({ timeout: 30_000 });
}

/** One over on the 1st, one over on the 18th, or one over on every hole. */
const card = (i: number) => {
  const over = (hole: number) => (i === 0 ? (hole === 0 ? 1 : 0) : i === 1 ? (hole === 17 ? 1 : 0) : 1);
  return JSON.stringify(rf.CARD_PARS.map((par, h) => par + over(h)));
};

/** Four scratch players and one round, closed by the caller once its cards are in; signed in as the club's secretary. */
async function oneRound(club: rf.Club, context: BrowserContext, baseURL: string, round: { format?: string; scoringBasis?: string }) {
  const { event, stages, players } = await rf.makeEvent(club, "Club Championship", {
    status: "live",
    stages: [{ ...round, playedOn: rf.dayIn("UTC") }],
    players: 4,
    event: { launchedAt: new Date() },
  });
  await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
  await rf.signIn(context, baseURL, club, event.id);
  return { eventId: event.id, stageId: stages[0].id, players, close: () => rf.prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } }) };
}

test("two level for first: the play-off is said in the Make results final box, and the board names its winner", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the box has two shapes, a desktop's and a phone's");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-playoff-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  try {
    const { eventId, stageId, players, close } = await oneRound(club, context, baseURL!, {});
    for (const [i, p] of players.entries()) await rf.prisma.scorecard.create({ data: { eventId, stageId, playerId: p.id, strokes: card(i), status: "approved" } });
    await close();
    await sayWhoWonThePlayoff(page, eventId, players[0].name, players[1].name);
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("two pairs level for first in a foursomes: the same box asks, and the board names the pair who won", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the box has two shapes, a desktop's and a phone's");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-pairs-playoff-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  try {
    const { eventId, stageId, players, close } = await oneRound(club, context, baseURL!, { format: "Foursomes", scoringBasis: "gross" });
    const pairs = [players.slice(0, 2), players.slice(2)];
    for (const [i, pair] of pairs.entries()) {
      const team = await rf.prisma.team.create({ data: { eventId, stageId, name: pair.map((p) => p.name).join(" / "), seed: i + 1 } });
      for (const [position, p] of pair.entries()) await rf.prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position } });
      await rf.prisma.teamScorecard.create({ data: { eventId, stageId, teamId: team.id, playerId: "", strokes: card(i) } });
    }
    await close();
    const named = pairs.map((pair) => pair.map((p) => p.name).join(" & "));
    await sayWhoWonThePlayoff(page, eventId, named[0], named[1]);
    const kept = await rf.prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { firstPlacePlayoffs: true } });
    expect(kept.firstPlacePlayoffs, "a pair is kept by its players, never by its row").toContain(pairs[1].map((p) => p.id).sort().join("|"));
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
