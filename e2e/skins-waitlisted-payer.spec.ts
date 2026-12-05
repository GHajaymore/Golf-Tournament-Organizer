import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";

/**
 * B59 N3 (QA money gate on #1461, 5 Dec 2026): A PLAYER WHO PAID INTO THE SKINS
 * AND WAS THEN MOVED TO THE WAITLIST.
 *
 * Moving a player to the waitlist is not a refund, so their stake stays in the
 * pot and is shown as waitlisted; but they are not in the field, so their card
 * wins nothing, on the pot and on the board alike. "Save who paid in" used to
 * delete their stake, a refund nobody recorded. Pressed as staff, worked from
 * the Rules (3.3b: no score in a competition for somebody outside its field):
 *
 *   four paid $10, all gross, every card par plus one on every hole
 *     except: the waitlisted player birdies hole 1, a field player birdies hole 5
 *   the fourth is moved to the waitlist
 *   the pot card        -> "In the pot - 4 players", their name "(waitlisted)",
 *                          and their row wins NO skin (counted, they would win
 *                          hole 1)
 *   CONTROL             -> the field player wins every skin, five of them: holes
 *                          1 to 4 are halved and carry into their birdie on 5;
 *                          $40 pot, so +$30.00 net, and the waitlisted payer is
 *                          at -$10.00
 *   Change              -> the waitlisted payer is listed, ticked, "(waitlisted)"
 *   Save who paid in    -> still four stakes, theirs among them
 *   untick them, Save   -> the stake goes (the record of money handed back) and
 *                          the pot is three players
 *
 * The move to the waitlist is a row write (the trim of the field is not what is
 * under test; Save who paid in is). Its own club (`rounds-fixture`).
 * Service workers blocked. Desktop only: the card's words at every width are held
 * by `skins-pot-says-who-left.test.tsx`.
 */
test("a skins payer moved to the waitlist keeps their stake and wins nothing and Save who paid in keeps it", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the pot card is pressed at desk width");
  test.setTimeout(180_000);
  const errors: string[] = [];
  const mark = `zz-skins-wait-${testInfo.project.name}`;
  const club = await rf.makeClub(mark);
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const { event, stages, players } = await rf.makeEvent(club, "Saturday Medal", { status: "live", stages: [{ scoringBasis: "gross" }], players: 4 });
    const round = stages[0];
    // Read from the fixture, never assumed: the fourth is the one moved, the first is the field player who birdies 5.
    const waiting = players[3];
    const winner = players[0];
    const par = rf.CARD_PARS;
    // Everybody par plus one; the waitlisted payer birdies hole 1 (would win it if counted), the winner birdies hole 5.
    const card = (birdie: number | null) => JSON.stringify(par.map((p, h) => (h === birdie ? p - 1 : p + 1)));
    for (const p of players) {
      await rf.prisma.scorecard.create({
        data: { eventId: event.id, stageId: round.id, playerId: p.id, strokes: card(p.id === waiting.id ? 0 : p.id === winner.id ? 4 : null), status: "entered" },
      });
    }
    // All four paid $10 before anybody moved. Rows, not presses: collecting the money is skins-pot.spec.ts's to walk.
    await rf.prisma.skinsPot.create({
      data: {
        eventId: event.id,
        stageId: round.id,
        net: false,
        scope: "full",
        groupKey: "",
        buyInCents: 1000,
        entrants: { create: players.map((p) => ({ playerId: p.id, confirmed: true })) },
      },
    });
    const stakes = async () =>
      (await rf.prisma.skinsEntry.findMany({ where: { confirmed: true, pot: { stageId: round.id, groupKey: "" } }, select: { playerId: true } })).map((e) => e.playerId);
    const everyone = players.map((p) => p.id).sort();

    // ── staff move the fourth to the waitlist ───────────────────────────────
    await rf.prisma.player.update({ where: { id: waiting.id }, data: { status: "waitlisted" } });

    await rf.signIn(context, baseURL!, club, event.id);
    const desk = await context.newPage();
    watchPageErrors(desk, errors);

    const open = async () => {
      await desk.goto(`/prizes?round=${round.id}&bust=${Date.now()}`);
      const c = desk.locator(".card", { has: desk.getByLabel(/^Buy-in \(/) }).first();
      await expect(c, "the prizes screen has no skins pot").toBeVisible();
      return c;
    };
    /** One row of the pot's table: [name, skins, won, net]. */
    const rowOf = async (pot: ReturnType<typeof desk.locator>, name: string) => {
      const row = pot.locator("tr", { hasText: name });
      await expect(row, `the table has no row for ${name}`).toHaveCount(1);
      return row.locator("td");
    };

    // ── the pot card: stake kept and named, card not counted ────────────────
    let pot = await open();
    await expect(pot, "the waitlisted payer's stake is not counted").toContainText(/In the pot — 4 players/i);
    await expect(pot, "the names line does not say who is waitlisted").toContainText(`${waiting.name} (waitlisted)`);
    await expect(pot.locator("tr", { hasText: waiting.name }), "the table does not say who is waitlisted").toContainText("(waitlisted)");
    const theirs = await rowOf(pot, waiting.name);
    await expect(theirs.nth(1), "a waitlisted player's card won a skin").toHaveText("0");
    await expect(theirs.nth(3), "the waitlisted payer's stake is not shown as lost").toHaveText(/^[-−]10\.00$/); // the cell carries no symbol: it is in the column's heading
    // CONTROL: a field player's card still counts, and wins the carried skins off their birdie on 5.
    const ours = await rowOf(pot, winner.name);
    await expect(ours.nth(1), "CONTROL: the field player's skins are not counted").toHaveText("5");
    await expect(ours.nth(3), "CONTROL: the field player's net is not the whole $40 pot less their $10").toHaveText("+30.00");
    expect((await stakes()).sort()).toEqual(everyone);

    // ── Change: the waitlisted payer is listed, ticked ──────────────────────
    await pot.getByRole("button", { name: "Change", exact: true }).click();
    await expect(pot.getByRole("button", { name: "Save who paid in" }), "Change did not open the picker").toBeVisible();
    const label = pot.locator("label.radio", { hasText: waiting.name });
    await expect(label, "the picker does not list the waitlisted payer").toHaveCount(1);
    await expect(label).toContainText("(waitlisted)");
    await expect(label.getByRole("checkbox"), "the waitlisted payer is not shown as paid").toBeChecked();

    // ── Save who paid in keeps the stake ────────────────────────────────────
    const saved = () => rf.prisma.auditLog.count({ where: { eventId: event.id, action: "skins.entrants" } });
    const savesBefore = await saved();
    await pot.getByRole("button", { name: "Save who paid in" }).click();
    await expect.poll(saved, { timeout: 20_000, message: "Save who paid in did not save" }).toBe(savesBefore + 1);
    expect((await stakes()).sort(), "Save who paid in deleted the waitlisted payer's stake").toEqual(everyone);
    pot = await open();
    await expect(pot, "the saved pot lost the waitlisted stake").toContainText(/In the pot — 4 players/i);
    await expect(pot).toContainText(`${waiting.name} (waitlisted)`);
    await expect(await rowOf(pot, waiting.name).then((c) => c.nth(1)), "the saved pot counts a waitlisted card").toHaveText("0");
    await expect(await rowOf(pot, winner.name).then((c) => c.nth(1)), "CONTROL: the field player's skins changed on save").toHaveText("5");

    // ── unticking them is the record of handing the money back ──────────────
    await pot.getByRole("button", { name: "Change", exact: true }).click();
    const again = pot.locator("label.radio", { hasText: waiting.name });
    await again.click();
    await expect(again.getByRole("checkbox")).not.toBeChecked();
    await pot.getByRole("button", { name: "Save who paid in" }).click();
    await expect
      .poll(async () => (await stakes()).sort(), { timeout: 20_000, message: "unticking the waitlisted payer did not take their stake out" })
      .toEqual(everyone.filter((id) => id !== waiting.id));
    pot = await open();
    await expect(pot).toContainText(/In the pot — 3 players/i);

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(context);
    await rf.dropClub(mark);
  }
});
