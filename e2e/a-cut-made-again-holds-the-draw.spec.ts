import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, dayFromNow, prisma } from "./status-fixture";
import { live } from "./live";

/**
 * THE CUT MADE AGAIN AFTER THE FIELD WAS DIVIDED, AS THE SECRETARY MEETS IT (the Golf Professional's ruling G4, 22 Dec 2026).
 *
 * Six in two flights of three, a medal cut to five into a second medal, then a knockout in flights divided by the tournament's
 * flights. The medal was corrected after the division: the fifth player of flight B is now last, so the cut as it now stands
 * leaves HER out and lets in the sixth. The app has already taken her out of flight B (`divisionFollowsTheCut`, stored with
 * the mark it leaves, `cutOut`); he is in no flight. The second medal is in, every card approved. As the secretary:
 *
 *   on the dashboard   "Close Round 2", which would publish the draw, is REFUSED in words naming him, and nothing is closed
 *   on the flights     who the cut took out and who it let in are both said; "Divide again" puts him in flight B
 *   on the dashboard   the same press closes the round, and the draw is out with him in it and her in no flight
 *
 * Read off the fixture: names and ids by seed. Its own throwaway club (`zz-status-cut-again-*`), deleted in `finally`. It saves
 * through the app, so the service worker is blocked. Memory: one context, one page, about 150 MB. The same refusal on real
 * rows, and the published case, are in `a-cut-player-is-never-drawn-more.audit.test.ts`.
 */
const PAR = new Array(18).fill(4);
/** A whole card `n` over a par of 72, one a hole from the 1st. */
const over = (n: number) => PAR.map((par, hole) => par + (hole < n ? 1 : 0));
/** Over par in the medal, by seed: flight A 0, 2, 3; flight B 6, 10 (the corrected card), 9. */
const MEDAL = [0, 2, 3, 6, 10, 9];

/** The flights panel: the card whose kicker is "Flights", on the Bracket or, where the set-up has moved, on Tee times & draw. */
async function flightsPanel(page: Page) {
  await page.goto(`/bracket?bust=${Date.now()}`);
  const moved = page.locator("[data-knockout-setup-moved]");
  const panel = page.locator(".card").filter({ has: page.locator(".card-kicker", { hasText: /^Flights$/ }) });
  await expect(moved.or(panel).first(), "the Bracket drew neither the flights nor where they moved").toBeVisible({ timeout: 30_000 });
  if (await moved.isVisible()) {
    await moved.getByRole("link", { name: /Tee times/ }).click();
    await expect(panel, "Tee times & draw has no flights panel").toBeVisible({ timeout: 30_000 });
  }
  return panel;
}

test("a cut made again after the field was divided: the close that would publish the draw waits for the player it let in", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const day = dayFromNow(0);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "cut-again",
    players: 6,
    saves: true,
    event: {
      format: "stroke", qualifyMode: "perFlight", qualifyPerGroup: 3, bracketMode: "flights", status: "live", launchedAt: new Date(),
      dates: "Club knockout", startOn: day, endOn: day,
    },
    rounds: [
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: day },
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: day },
      { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
    ],
  });
  try {
    const players = await prisma.player.findMany({ where: { eventId: f.eventId }, orderBy: { seed: "asc" }, select: { id: true, name: true } });
    expect(players, "SET-UP: six in the field").toHaveLength(6);
    const [a1, a2, a3, b1, cut, letIn] = players;
    const [medal, second] = f.stageIds;
    const approved = { status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date() };
    // Two flights, as the Flights screen makes them.
    for (const [position, [name, who]] of ([["A", [a1, a2, a3]], ["B", [b1, cut, letIn]]] as const).entries()) {
      const g = await prisma.group.create({ data: { eventId: f.eventId, name, position } });
      await prisma.player.updateMany({ where: { id: { in: who.map((p) => p.id) } }, data: { groupId: g.id } });
    }
    // The medal, corrected and closed; the cut to five into the second medal made on it, so she holds no card for it.
    for (const [i, p] of players.entries()) {
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: medal, playerId: p.id, strokes: JSON.stringify(over(MEDAL[i])), ...approved } });
    }
    await prisma.stage.update({ where: { id: medal }, data: { closedAt: new Date() } });
    await prisma.stage.update({ where: { id: second }, data: { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 5, cutMadeAt: new Date() } });
    for (const p of [a1, a2, a3, b1, letIn]) {
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: second, playerId: p.id, strokes: JSON.stringify(PAR), ...approved } });
    }
    // The division as the app leaves it once the cut is made again: she is out of flight B, with the mark that says so.
    await prisma.event.update({
      where: { id: f.eventId },
      data: {
        bracketDraw: JSON.stringify({
          v: 2,
          criterion: "flights",
          flights: [
            // Named as divide-by-flights names them (`flightLabel`: the group "A" is "Flight A").
            { name: "Flight A", playerIds: [a1.id, a2.id, a3.id] },
            { name: "Flight B", playerIds: [b1.id], cutShort: true, cutOut: [cut.id] },
          ],
        }),
      },
    });
    const closedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: second }, select: { closedAt: true } })).closedAt;

    const page = await f.ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const readyCard = page.getByRole("region", { name: "The round is ready to close" });
    const openDashboard = async () => {
      expect((await page.goto(`/dashboard?bust=${Date.now()}`))?.status(), "the secretary is signed in").toBe(200);
    };
    // Pressed only once the dashboard has been seen to draw the card (the wait sits at each call, after `openDashboard`).
    const pressClose = async () => {
      const close = readyCard.getByRole("button", { name: "Close Round 2" });
      await expect(close).toBeEnabled();
      await live(close);
      // ConfirmButton: the resting "Close Round 2" arms an inline "Close the round".
      await close.click();
      await readyCard.getByRole("button", { name: "Close the round" }).click();
    };

    await test.step("the close that would publish the draw is refused, naming the player in no flight", async () => {
      await openDashboard();
      await expect(readyCard, "the dashboard does not offer to close Round 2").toBeVisible({ timeout: 30_000 });
      await pressClose();
      await expect(
        readyCard.locator(".form-error").filter({
          hasText: `${letIn.name} made the cut and is in no flight. Put ${letIn.name} in one, or divide the field again, before the draw is published.`,
        }),
      ).toBeVisible({ timeout: 20_000 });
      expect(await closedAt(), "the round was closed over the refusal").toBeNull();
    });

    await test.step("the flights say who the cut took out and who it let in, and Divide again puts him in flight B", async () => {
      const panel = await flightsPanel(page);
      await expect(panel.locator("[data-cut-made-again]").filter({ hasText: `${cut.name} missed the cut as it now stands, so ${cut.name} is no longer in Flight B's draw.` })).toBeVisible();
      await expect(panel.getByRole("status").filter({ hasText: `${letIn.name} made the cut as it now stands and is in no flight yet.` })).toBeVisible();
      const again = panel.getByRole("button", { name: "Divide again" });
      await expect(again).toBeEnabled();
      await live(again);
      await again.click();
      await panel.getByRole("button", { name: "Divide the field again" }).click();
      // The screen's answer: both sentences gone, and flight B holds the two who made the cut.
      await expect(panel.locator("[data-cut-made-again]")).toHaveCount(0, { timeout: 20_000 });
      await expect(panel.getByRole("status").filter({ hasText: "is in no flight yet" })).toHaveCount(0);
      const flights = JSON.parse((await prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { bracketDraw: true } })).bracketDraw ?? "{}");
      expect(
        (flights.flights ?? []).map((x: { name: string; playerIds: string[] }) => [x.name, [...x.playerIds].sort()]),
        "the division follows the cut as it now stands",
      ).toEqual([
        ["Flight A", [a1.id, a2.id, a3.id].sort()],
        ["Flight B", [b1.id, letIn.id].sort()],
      ]);
      expect(await closedAt(), "dividing again closed the round").toBeNull();
    });

    await test.step("with everybody who made the cut in a flight, the same press closes the round", async () => {
      await openDashboard();
      await expect(readyCard, "the dashboard does not offer to close Round 2 once everybody is in a flight").toBeVisible({ timeout: 30_000 });
      await pressClose();
      await expect.poll(closedAt, { message: "the round did not close", timeout: 20_000 }).not.toBeNull();
      await expect(readyCard.locator(".form-error"), "the close said a refusal after it was taken").toHaveCount(0);
    });
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await f.done();
  }
});
