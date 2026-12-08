import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { contestLabelForTheList, noWinnerYetLine } from "../src/lib/domain/who-pays-whom";

/**
 * A SIDE GAME NOBODY HAS WON KEEPS THE SETTLE-UP WAITING, EVEN ONCE THE EVENT IS COMPLETED (QA FU-F1a, Golf Pro ruling b, 8 Dec 2026).
 *
 * The journey: a club's secretary runs a one-round outing with a closest-to-the-pin side game on the 3rd, five dollars in from
 * each of four players. Every card is in, the round is closed and the event is Completed, but nobody has been named the winner.
 * The secretary opens Prizes (where the Split settle-up is drawn for staff). "Nobody won" is a result the committee DECLARES;
 * "nobody named yet" is all the screen can know, so the list must say which side game it waits on and must show NO handover.
 * It must never say the round "is still to come": the golf is over.
 *
 * CONTROL: the secretary ticks the winner on the side game's own card (the screen's control for it; naming a winner stays open on
 * a Completed event, because the ledger never locks). The list then shows the handovers and the waiting line is gone.
 *
 * THE FIGURE, BY HAND from the rules of the side game, not from the code: four in at 5 each is a pot of 20; the winner takes it, so
 * is +15 and each of the other three is down their own stake of 5. Settled, the three of them each hand the winner 5
 * (three handovers of 5, 15 still to change hands, the nets sum to 0).
 *
 * Absence checks each follow a positive check that the page has drawn (the h1, the ledger, the waiting line or a handover).
 * Fixture: one `zz-` club, four invented players, `@example.invalid`; removed in the `finally`.
 */
test.use({ storageState: { cookies: [], origins: [] } });

test("an unwon side game on a completed event keeps the settle-up waiting; naming the winner opens the handovers", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-unwon-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const club = await rf.makeClub(mark);
  try {
    const { event, stages, players } = await rf.makeEvent(club, "Outing", {
      status: "completed",
      stages: [{ scoringBasis: "gross" }],
      players: 4,
      event: { launchedAt: new Date(), completedAt: new Date(), moneyMode: "split" },
    });
    const stage = stages[0];
    await rf.prisma.stage.update({ where: { id: stage.id }, data: { closedAt: new Date() } });
    const contestName = `${mark} closest to the pin`;
    const contest = await rf.prisma.contest.create({
      data: { eventId: event.id, stageId: stage.id, kind: "closest", name: contestName, hole: 3, buyInCents: 500, entryMode: "opt-in" },
      select: { id: true },
    });
    for (const p of players) {
      await rf.prisma.scorecard.create({
        data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(rf.CARD_PARS), status: "approved" },
      });
      await rf.prisma.contestEntry.create({ data: { contestId: contest.id, playerId: p.id, confirmed: true, won: false } });
    }
    const winner = players[1];
    const others = players.filter((p) => p.id !== winner.id);
    await rf.signIn(context, baseURL!, club, event.id);

    const waiting = page.locator("[data-still-to-come]");
    const ledger = page.locator("section.card", { has: page.getByText("The ledger", { exact: true }) });
    const open = async () => {
      await page.goto(`/prizes?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: /^Prizes/ }), "Prizes has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(ledger, "the ledger has not drawn").toBeVisible({ timeout: 30_000 });
    };

    // ── Completed, every card in, nobody named: the list waits and names the side game ───────────────────────────
    await open();
    const line = noWinnerYetLine([contestLabelForTheList(contestName, 3)]);
    expect(line, "the code's own waiting words changed").toBe(`No winner named yet for ${contestName} (hole 3).`);
    await expect(waiting, "the list does not say which side game it is waiting on").toHaveText(line);
    await expect(page.getByText("is still to come").first(), "an unwon side game on a finished round reads as 'still to come'").toHaveCount(0);
    await expect(ledger.getByText("To collect and pay out", { exact: true }), "a handover is listed for a side game nobody has won").toHaveCount(0);
    await expect(ledger.getByRole("button", { name: "Mark settled" }), "a handover can be marked settled for a side game nobody has won").toHaveCount(0);
    await expect(ledger.getByText("over 0 handovers"), "the ledger does not say there is nothing to hand over").toBeVisible();
    await expect(ledger, "money is shown against a side game nobody has won").not.toContainText(/\$15\.00/);

    // ── CONTROL: the secretary names the winner on the side game's card; the handovers appear, the waiting line goes ──
    const winnerChip = page.locator('span.card-kicker:text-is("Winner") + div').getByRole("button", { name: winner.name });
    await expect(winnerChip, "the side game's winner chip has not drawn").toBeVisible({ timeout: 30_000 });
    await expect(winnerChip).toHaveAttribute("aria-pressed", "false");
    await winnerChip.click();
    await expect(winnerChip, "the winner was not ticked").toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await expect
      .poll(async () => (await rf.prisma.contestEntry.findMany({ where: { contestId: contest.id, won: true } })).map((e) => e.playerId), {
        timeout: 20_000,
        message: "the winner was not recorded on a completed event",
      })
      .toEqual([winner.id]);

    await open();
    const handovers = ledger.getByRole("button", { name: "Mark settled" });
    await expect(handovers, "the three losers' handovers are not listed").toHaveCount(3, { timeout: 30_000 });
    await expect(ledger.getByText("over 3 handovers"), "the ledger does not count three handovers").toBeVisible();
    await expect(ledger.getByText("Still to change hands").locator("xpath=..")).toContainText(/\$15\.00/);
    const from: string[] = [];
    for (let i = 0; i < 3; i++) {
      const row = handovers.nth(i).locator("xpath=..");
      await expect(row, "a handover is not to the winner").toContainText(winner.name);
      await expect(row, "a handover is not one stake, $5.00").toContainText(/\$5\.00/);
      const text = await row.innerText();
      from.push(...others.filter((p) => text.includes(p.name)).map((p) => p.name));
    }
    expect(from.sort(), "the three who hand over are not the three who did not win").toEqual(others.map((p) => p.name).sort());
    await expect(ledger.getByText(winner.name, { exact: true }).locator("xpath=.."), "the winner is not +$15.00").toContainText(/\$15\.00/);
    await expect(waiting, "the waiting line is still drawn after a winner was named").toHaveCount(0);
    await expect(page.getByText("No winner named yet"), "'No winner named yet' is still said after a winner was named").toHaveCount(0);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await rf.dropClub(mark);
  }
});
