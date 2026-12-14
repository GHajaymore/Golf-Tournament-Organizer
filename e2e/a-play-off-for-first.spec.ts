import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { pressComplete } from "./end-early";

/**
 * A PLAY-OFF DECIDED IT: the secretary says so in the box that makes the results final, and the board follows.
 *
 * Journey: results and money. Just before: the last round is closed, play is over, and two players are level for first.
 * Here: Make results final says who leads on countback; "Settled by a play-off?", the other name, Save; the same box then
 * says who won the play-off and makes the results final. Just after: the leaderboard names the play-off's winner, and the
 * winner is first on it. The rule and every other screen are the unit tests' (`a-play-off-decides-first-place.test.tsx`).
 *
 * The cards, worked by hand (handicap 0, par 72): the first player has one more than par on the 1st, the second one more on
 * the 18th, so both are 73 and the last nine puts the first player ahead; the other two are 90.
 *
 * Their own club and event per size, invented names, dropped in the finally. Memory: light, one page. Desktop and the
 * phone: the two sizes whose box is a different shape. The results box is the same component on every engine.
 */
test.use({ storageState: { cookies: [], origins: [] } });

test("two level for first: the play-off is said in the Make results final box, and the board names its winner", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the box has two shapes, a desktop's and a phone's");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-playoff-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  try {
    const { event, stages, players } = await rf.makeEvent(club, "Club Championship", {
      status: "live",
      stages: [{ playedOn: rf.dayIn("UTC") }],
      players: 4,
      event: { launchedAt: new Date() },
    });
    await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
    const [led, won] = players;
    for (const [i, p] of players.entries()) {
      const over = (hole: number) => (i === 0 ? (hole === 0 ? 1 : 0) : i === 1 ? (hole === 17 ? 1 : 0) : 1);
      await rf.prisma.scorecard.create({
        data: { eventId: event.id, stageId: stages[0].id, playerId: p.id, strokes: JSON.stringify(rf.CARD_PARS.map((par, h) => par + over(h))), status: "approved" },
      });
    }
    await rf.prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } });
    await rf.signIn(context, baseURL!, club, event.id);

    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    const box = page.getByRole("alertdialog");
    const line = box.locator("[data-first-place-line]");
    await expect(line, "the box does not say who leads on countback").toHaveText(`First place: ${led.name}, on countback.`, { timeout: 20_000 });

    await box.getByRole("button", { name: "Settled by a play-off?" }).click();
    await expect(box.getByRole("group", { name: "Who won the play-off?" })).toBeVisible();
    // One thing at a time: nothing makes the results final over an answer that was chosen and not saved.
    await expect(box.getByRole("button", { name: "Make results final" }), "the box can be finished over an unsaved answer").toHaveCount(0);
    await expect(box.getByRole("radio", { checked: true }), "a winner was chosen for the committee").toHaveCount(0);
    const winner = page.getByRole("radio", { name: new RegExp(`^${won.name},`) });
    await box.locator("label").filter({ has: winner }).click();
    await expect(winner).toBeChecked();
    await box.getByLabel("Where it ended (optional)").fill("2nd extra hole");
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(line, "the box does not say who won the play-off").toHaveText(`First place: ${won.name}, who won the play-off.`, { timeout: 30_000 });

    await box.getByRole("button", { name: "Make results final" }).click();
    await expect
      .poll(async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status, { timeout: 30_000, message: "the results were not made final" })
      .toBe("completed");

    await page.goto(`/leaderboard?bust=${Date.now()}`);
    await expect(page.getByText(`${won.name} won the play-off for first.`).locator("visible=true").first(), "the board does not say what decided first place").toBeVisible({ timeout: 30_000 });
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
