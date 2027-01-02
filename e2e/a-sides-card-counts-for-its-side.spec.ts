import type { Locator } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { withScoreEntry, type ScoreEntryDay } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn, CARD_PARS } from "./rounds-fixture";

/**
 * A SIDE'S CARD COUNTS FOR EVERYBODY ON THE SIDE (30 Dec 2026), pressed as the secretary does on a gross Shamble kept on one
 * card per side: sixteen people in four sides, three of the sides with a card, the fourth with none.
 *
 *   Prizes & side games   Add a game, a closest to the pin at $5.00; Everyone in the field; the winner named: sixteen in, $80.00
 *   Score entry           the round is closed with its tick
 *   Prizes & side games   the twelve whose side has a score are in, and $60.00 goes to the winner; the other four are not in
 *
 * Seeded: the people, the sides and the cards. Everything else is pressed. One browser context at a time.
 */
const PIN = "Zz Nearest on the 7th";

test("a closest to the pin on a round kept on one card per side pays the stakes of every side that played", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "walked at desktop size");
  test.setTimeout(180_000);
  const mark = "zz-sidecard";
  const errors: string[] = [];
  try {
    const zone = "UTC";
    const club = await makeClub(mark, { timeZone: zone });
    const today = dayIn(zone);
    const made = await makeEvent(club, "Shamble", {
      status: "live",
      stages: [{ format: "Shamble", scoringBasis: "gross", playedOn: today }],
      players: 16,
    });
    const eventId = made.event.id;
    const stageId = made.stages[0].id;
    await prisma.stage.update({ where: { id: stageId }, data: { scoreInput: "side-only" } });
    for (let s = 0; s < 4; s += 1) {
      const team = await prisma.team.create({
        data: {
          eventId, stageId, name: `Zz Side ${s + 1}`, seed: s + 1,
          members: { create: made.players.slice(s * 4, s * 4 + 4).map((p, position) => ({ playerId: p.id, position })) },
        },
      });
      if (s < 3) await prisma.teamScorecard.create({ data: { eventId, stageId, teamId: team.id, playerId: "", strokes: JSON.stringify(CARD_PARS) } });
    }
    const winner = made.players[5];
    const idle = made.players.slice(12).map((p) => p.name);

    const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(desk, baseURL!, club, eventId);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "the secretary");
    /** The game's own block on the round's card, on a screen opened again. */
    const opened = async (): Promise<{ card: Locator; game: Locator; inThePot: Locator }> => {
      await page.goto(`/prizes?round=${stageId}&bust=${Date.now()}`);
      const card = page.locator("section.card", { has: page.locator(".card-kicker", { hasText: "You name the winner" }) }).first();
      await expect(card, "Prizes has no card for the games somebody names the winner of").toBeVisible({ timeout: 30_000 });
      const game = card.locator("div", { hasText: PIN }).filter({ has: page.getByRole("button", { name: "Remove this game" }) }).last();
      const inThePot = game.locator("div", { has: page.locator(":scope > .card-kicker", { hasText: /^In the pot/ }) }).last();
      return { card, game, inThePot };
    };

    // ── the game: started, everybody in, a winner named ──────────────────────
    const { card, game } = await opened();
    await live(card.getByRole("button", { name: "Add a game" }), "Add a game");
    await card.getByRole("button", { name: "Add a game" }).click();
    await card.getByLabel("Game", { exact: true }).selectOption({ label: "Closest to the pin" });
    await card.getByLabel("Hole (optional)").fill("7");
    await card.getByLabel("Name", { exact: true }).fill(PIN);
    await card.getByLabel("Stake per player").fill("5");
    await card.getByRole("button", { name: "Start this game" }).click();
    await expect(game, "the game was not started").toContainText("In the pot (0)", { timeout: 20_000 });
    await game.getByRole("button", { name: "Everyone in the field", exact: true }).click();
    await expect(game, "the game was not opened to the field").toContainText("In the pot (16)", { timeout: 20_000 });
    await expect(game).toContainText("$80.00 pot");
    await game.locator("div", { has: page.locator(":scope > .card-kicker", { hasText: /^Winner/ }) }).last().getByRole("button", { name: winner.name, exact: true }).click();
    await expect(game, "the winner was not named").toContainText("Leading. It is final when you close this round", { timeout: 20_000 });

    // ── the round is closed on Score entry ───────────────────────────────────
    const day: ScoreEntryDay = {
      club, eventId, round1: stageId, round2: stageId, returned: [], missing: { id: made.players[15].id, name: made.players[15].name }, zone, today, yesterday: addDays(today, -1),
    };
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen) => {
      const section = await screen.openClose();
      // The fourth side never handed a card in, so the close asks about it once, by name.
      await screen.closePress(section).click();
      await expect(screen.question(section)).toContainText("Zz Side 4 has no card for Round 1");
      await screen.closeAnyway(section).click();
      await screen.expectClosed(section);
    });

    // ── and the stakes are those of the twelve who played ────────────────────
    const after = await opened();
    await expect(after.game, "the pot does not hold the stakes of the three sides that played").toContainText("In the pot (12)");
    await expect(after.game).toContainText("$60.00 pot");
    await expect(after.game).toContainText("$60.00 to the winner.");
    await expect(after.inThePot.locator('button[aria-pressed="true"]')).toHaveCount(12);
    await expect(after.inThePot.locator('button[aria-pressed="false"]'), "who is not in").toHaveText(idle);
    await desk.close();
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
