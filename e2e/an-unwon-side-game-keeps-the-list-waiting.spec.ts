import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { casualMoneyWaitsOnSideGames, contestLabelForTheList, noWinnerYetLine } from "../src/lib/domain/who-pays-whom";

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

/**
 * THE SAME RULING ON A CASUAL ROUND'S OWN SCREEN (Fable's DISAGREE on #1629, Golf Pro ruling b, 8 Dec 2026).
 *
 * The journey: four friends play a casual round (no Close, no committee) with two side games, five dollars each from all four:
 * a closest to the pin on the 3rd, the first player named on the tee, and a long drive on the 9th nobody has been named for
 * yet. Every card is in. The host opens the round's own screen (`/entry`, which on a casual round draws `CasualRoundScreen`, headed "The round")
 * and reads "The money".
 * With a staked side game nobody has won, no figure on it is final: naming the drive's winner moves every one of them.
 * So the card shows no handover and not "Everyone's square.", and says who pays whom is still to show.
 *
 * Before the fix it printed three handovers of 5 to the pin's winner (the pin alone), which changed the moment the drive
 * was named.
 *
 * CONTROL: the host names the same player on the long drive; on reload the handovers appear.
 * THE FIGURE, BY HAND: each side game is four in at 5, a pot of 20, to one player. Both to the same player: they take 40
 * having put in 10, +30; each of the other three is down 10. Settled: three handovers of 10, each to the winner (sum 0).
 *
 * Absence checks each follow a positive check that the card has drawn. Fixture: one `zz-` club, four invented players,
 * `@example.invalid`; removed in the `finally`.
 */
test("a casual round's screen shows no final handover while a side game has nobody named; naming the winner shows them", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-unwoncas-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const club = await rf.makeClub(mark);
  try {
    const { event, stages, players } = await rf.makeEvent(club, "Sunday fourball", {
      status: "live",
      stages: [{ scoringBasis: "gross" }],
      players: 4,
      event: { shape: "match", moneyMode: "split" },
    });
    const stage = stages[0];
    const winner = players[0];
    const others = players.filter((p) => p.id !== winner.id);
    const sideGame = async (kind: string, name: string, hole: number, named: boolean) => {
      const c = await rf.prisma.contest.create({
        data: { eventId: event.id, stageId: stage.id, kind, name: `${mark} ${name}`, hole, buyInCents: 500, entryMode: "opt-in" },
        select: { id: true },
      });
      for (const p of players) {
        await rf.prisma.contestEntry.create({ data: { contestId: c.id, playerId: p.id, confirmed: true, won: named && p.id === winner.id } });
      }
      return c.id;
    };
    await sideGame("closest-pin", "closest to the pin", 3, true);
    const drive = await sideGame("long-drive", "long drive", 9, false);
    for (const p of players) {
      await rf.prisma.scorecard.create({
        data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(rf.CARD_PARS), status: "approved" },
      });
    }
    await rf.signIn(context, baseURL!, club, event.id);

    const money = page.getByRole("region", { name: "The money", exact: true });
    const open = async () => {
      await page.goto(`/entry?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: "The round", exact: true }), "the casual round's screen has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(money, "the round's money card has not drawn").toBeVisible({ timeout: 30_000 });
    };

    // ── Every card in, the drive unnamed: the money waits ────────────────────────────────────────────────────────
    await open();
    // The TRUE reason (Fable C-words): not "when every card is in" (they are), but the side game still to be decided, named.
    const waitsOn = casualMoneyWaitsOnSideGames([contestLabelForTheList(`${mark} long drive`, 9)]);
    expect(waitsOn, "the code's own waiting words changed").toBe(
      `Who pays whom shows here once every side game has its winner. No winner named yet for ${mark} long drive (hole 9).`,
    );
    await expect(money, "the money card does not name the side game it is waiting on").toContainText(waitsOn);
    await expect(money, "the money card says it waits for the cards, which are all in").not.toContainText("when every card is in");
    await expect(money.locator("li"), "a handover is listed while a side game has nobody named").toHaveCount(0);
    // A handover line reads "<player> pays <player> <amount>". Not a bare " pays ": the waiting sentence itself says
    // "Who pays whom shows here", which is the card working, not a handover (CI run 48211991125 read it as one).
    for (const p of players) {
      await expect(money, `a handover from ${p.name} is printed while a side game has nobody named`).not.toContainText(`${p.name} pays `);
    }
    await expect(money, "'Everyone's square' is said while a side game can still move the money").not.toContainText("square");

    // ── CONTROL: the drive's winner is named; the handovers appear ───────────────────────────────────────────────
    await rf.prisma.contestEntry.updateMany({ where: { contestId: drive, playerId: winner.id }, data: { won: true } });
    await open();
    const lines = money.locator("li");
    await expect(lines, "the three losers' handovers are not listed").toHaveCount(3, { timeout: 30_000 });
    const texts = await lines.allInnerTexts();
    // The amount is read in whatever currency the fixture's club writes; only the figure is the hand-worked one.
    for (const t of texts) {
      expect(t, "a handover is not one loser paying the winner").toContain(` pays ${winner.name} `);
      expect(t, "a handover is not 10.00, two stakes of 5").toMatch(/\D10\.00$/);
    }
    expect(
      texts.map((t) => others.find((p) => t.startsWith(p.name))?.name ?? t).sort(),
      "the three who hand over are not the three who did not win",
    ).toEqual(others.map((p) => p.name).sort());
    await expect(money, "the waiting sentence is still drawn once every side game is final").not.toContainText("Who pays whom shows here");

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await rf.dropClub(mark);
  }
});

/**
 * THE SAME RULING FOR A SIDE GAME ACROSS THE WHOLE EVENT (QA C3, 8 Dec 2026: `stageId` "", no round to close).
 *
 * The journey: a club's secretary runs a one-round outing with a long drive that counts across the whole tournament, five
 * dollars in from each of four players. The round is closed, every card is in, the event is Completed and nobody has been named.
 * The secretary opens Prizes. The list must name the side game, show no handover and never say a round "is still to come".
 * The first test holds a side game on the ROUND; reverting `outingContestsOpen` to "the tournament is Completed" alone would not
 * turn that one red, because the round's own side game holds the list. Here the whole-event side game is the only one.
 *
 * CONTROL: the secretary names the winner on the side game's card; on reload the handovers appear and the waiting line is gone.
 * THE FIGURE, BY HAND: four in at 5 is a pot of 20; the winner is +15 and the other three are each down 5: three handovers of 5.
 *
 * Fixture: one `zz-` club, four invented players, `@example.invalid`; removed in the `finally`.
 */
test("an unwon side game across the whole event keeps the settle-up waiting; naming the winner opens the handovers", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-unwonevt-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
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
    const contestName = `${mark} long drive`;
    const contest = await rf.prisma.contest.create({
      data: { eventId: event.id, stageId: "", kind: "long-drive", name: contestName, hole: 0, buyInCents: 500, entryMode: "opt-in" },
      select: { id: true },
    });
    for (const p of players) {
      await rf.prisma.scorecard.create({
        data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(rf.CARD_PARS), status: "approved" },
      });
      await rf.prisma.contestEntry.create({ data: { contestId: contest.id, playerId: p.id, confirmed: true, won: false } });
    }
    const winner = players[2];
    await rf.signIn(context, baseURL!, club, event.id);

    const waiting = page.locator("[data-still-to-come]");
    const ledger = page.locator("section.card", { has: page.getByText("The ledger", { exact: true }) });
    const open = async () => {
      await page.goto(`/prizes?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: /^Prizes/ }), "Prizes has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(ledger, "the ledger has not drawn").toBeVisible({ timeout: 30_000 });
    };

    // ── Completed, every card in, the whole-event side game unnamed: the list waits and names it ─────────────────
    await open();
    const line = noWinnerYetLine([contestLabelForTheList(contestName, 0)]);
    expect(line, "the code's own waiting words changed").toBe(`No winner named yet for ${contestName}.`);
    await expect(waiting, "the list does not say which side game it is waiting on").toHaveText(line);
    await expect(page.getByText("is still to come").first(), "a whole-event side game reads as a round 'still to come'").toHaveCount(0);
    await expect(ledger.getByText("To collect and pay out", { exact: true }), "a handover is listed for a side game nobody has won").toHaveCount(0);
    await expect(ledger.getByRole("button", { name: "Mark settled" }), "a handover can be marked settled for a side game nobody has won").toHaveCount(0);
    await expect(ledger.getByText("over 0 handovers"), "the ledger does not say there is nothing to hand over").toBeVisible();

    // ── CONTROL: the secretary names the winner; the handovers appear and the waiting line goes ──────────────────
    // The whole-event side game belongs to no round, so the round's Side games card lists it marked "whole tournament"
    // (`roundContests`): without it there is nowhere to name the winner the list is waiting on.
    await expect(
      page.locator("span", { hasText: contestName }).filter({ hasText: "· whole tournament" }).first(),
      "the whole-event side game is not on the round's Side games card, marked as the whole tournament's",
    ).toBeVisible({ timeout: 30_000 });
    const winnerChip = page.locator('span.card-kicker:text-is("Winner") + div').getByRole("button", { name: winner.name });
    await expect(winnerChip, "the side game's winner chip has not drawn").toBeVisible({ timeout: 30_000 });
    await expect(winnerChip).toHaveAttribute("aria-pressed", "false");
    await winnerChip.click();
    await expect(winnerChip, "the winner was not ticked").toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await expect
      .poll(async () => (await rf.prisma.contestEntry.findMany({ where: { contestId: contest.id, won: true } })).map((e) => e.playerId), {
        timeout: 20_000,
        message: "the winner was not recorded",
      })
      .toEqual([winner.id]);

    await open();
    await expect(ledger.getByRole("button", { name: "Mark settled" }), "the three losers' handovers are not listed").toHaveCount(3, { timeout: 30_000 });
    await expect(ledger.getByText("over 3 handovers"), "the ledger does not count three handovers").toBeVisible();
    await expect(waiting, "the waiting line is still drawn after a winner was named").toHaveCount(0);
    await expect(page.getByText("No winner named yet"), "'No winner named yet' is still said after a winner was named").toHaveCount(0);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await rf.dropClub(mark);
  }
});
