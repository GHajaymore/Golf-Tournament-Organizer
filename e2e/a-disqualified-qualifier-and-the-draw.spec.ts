import { test, expect, type Locator } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, dayFromNow, prisma } from "./status-fixture";
import { live } from "./live";
import { expectButtonInsideTheEdge } from "./overflow";
import { STAGE_DESCRIPTIONS } from "../src/lib/stage-types";

/**
 * SUNDAY NIGHT: A QUALIFIER IS DISQUALIFIED FOR HIS SATURDAY CARD (G1 addendum; Golf Product Lead, 13 Dec 2026).
 *
 * Six in a medal, 72 to 77 in the order they are seeded, and the first four go through. By hand: 1 v 4 and 2 v 3. The third
 * goes, and for his medal card he has no score in it, so the four are 1, 2, 4 and 5, drawn 1 v 5 and 2 v 4.
 *
 *   on Entries      the secretary disqualifies him: the draw has not moved, both answers are said, the next player is named;
 *                   Reopen, then Close, beside it, and the screen says who is in for him
 *   on the Bracket  the new ties; then the one who came in goes too, and the same two presses on this screen bring the sixth in
 *
 * Read off the fixture: names, ids and seeds. Its own throwaway club (`zz-status-dq-draw-*`), deleted in `finally`. Saves
 * through the app, so the service worker is blocked. Memory: one context, one page, about 150 MB.
 */
test("a qualifier disqualified for his card: the draw waits for the round to be closed again, and the next player is in", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const day = dayFromNow(0);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "dq-draw",
    players: 6,
    saves: true,
    event: {
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live", dates: "Club knockout", startOn: day, endOn: day,
    },
    rounds: [
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
      { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
    ],
  });
  try {
    const players = await prisma.player.findMany({ where: { eventId: f.eventId }, orderBy: { seed: "asc" } });
    const [s1, s2, s3, s4, s5, s6] = players;
    for (const [i, p] of players.entries()) {
      await prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: f.stageIds[0], playerId: p.id, strokes: JSON.stringify(Array.from({ length: 18 }, (_, h) => (h < i ? 5 : 4))),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    }
    await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });

    const page = await f.ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const drawn = async () => JSON.parse((await prisma.event.findUniqueOrThrow({ where: { id: f.eventId } })).bracketDraw || "null");
    const row = (key: string) => page.locator(`[data-tie-row="${key}"]`);
    const disqualify = async (name: string) => {
      await page.goto(`/registration?bust=${Date.now()}`);
      const panel = page.locator("section", { has: page.locator(".card-title", { hasText: /^\s*Disqualification\s*$/ }) }).first();
      await expect(panel, "the committee has nowhere to rule somebody out").toBeVisible({ timeout: 30_000 });
      await live(panel.getByLabel("Player"));
      await panel.getByLabel("Player").selectOption({ label: name });
      await panel.getByLabel("Reason (goes on the record)").fill("zz Returned a score lower than actually taken (Rule 3.3b)");
      // The first press asks, the second does it.
      await panel.getByRole("button", { name: "Disqualify", exact: true }).click();
      await panel.getByRole("button", { name: "Disqualify", exact: true }).click();
      return panel;
    };
    /** Re-open the round and close it, where the advice is, and read what the close says. */
    const closeAgain = async (where: Locator, said: string) => {
      const reopen = where.getByRole("button", { name: "Reopen Round 1" });
      await expect(reopen).toBeVisible({ timeout: 20_000 });
      await live(reopen);
      await reopen.click();
      const close = where.getByRole("button", { name: "Close Round 1" });
      await expect(close, "the same place closes it again").toBeVisible({ timeout: 20_000 });
      await close.click();
      await expect(where.getByRole("status").filter({ hasText: said })).toBeVisible({ timeout: 20_000 });
    };

    await test.step("on Entries: he is out of the field, still in the draw, and both answers are said", async () => {
      const panel = await disqualify(s3.name);
      await expect(
        panel.getByRole("status").filter({
          hasText:
            `${s3.name} is still in the draw, and the draw has not changed. If he was disqualified for his card in Round 1, reopen Round 1 and close it again: ` +
            `${s5.name} comes in and the draw is made again. If it was for anything else, leave it: ${s2.name} has a walkover.`,
        }),
      ).toBeVisible({ timeout: 20_000 });
      expect(await drawn(), "disqualifying him moved the draw by itself").toEqual([s1.id, s2.id, s3.id, s4.id]);
      await closeAgain(panel, `The draw has changed: ${s5.name} is in for ${s3.name}. Look at the Bracket and tell the players.`);
      expect(await drawn()).toEqual([s1.id, s2.id, s4.id, s5.id]);
    });

    await test.step("on the Bracket: the new ties, and the same two presses there when the next one goes too", async () => {
      await page.goto(`/bracket?bust=${Date.now()}`);
      await expect(row("winners-0-0")).toContainText(s5.name, { timeout: 30_000 });
      await expect(row("winners-0-1")).toContainText(s4.name);
      await expect(page.getByRole("heading", { name: "Disqualified, and in the draw" }), "he is in no draw now").toHaveCount(0);

      await disqualify(s5.name);
      await expect.poll(async () => (await prisma.player.findUniqueOrThrow({ where: { id: s5.id } })).status, { timeout: 20_000 }).toBe("disqualified");
      await page.goto(`/bracket?bust=${Date.now()}`);
      const advice = page.locator("section", { has: page.getByRole("heading", { name: "Disqualified, and in the draw" }) }).first();
      await expect(advice).toContainText(`${s6.name} comes in and the draw is made again`, { timeout: 30_000 });
      await closeAgain(advice, `The draw has changed: ${s6.name} is in for ${s5.name}. Look at the Bracket and tell the players.`);
      await page.goto(`/bracket?bust=${Date.now()}`);
      await expect(row("winners-0-0")).toContainText(s6.name, { timeout: 30_000 });
      expect(await drawn()).toEqual([s1.id, s2.id, s4.id, s6.id]);
    });
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await f.done();
  }
});

/**
 * "REOPEN <ROUND>" ON A SCREEN 320 WIDE (QA, 23 Dec 2026). The same state as above, the draw made from the medal and the third in it
 * disqualified since, with the round named the two ways a club has it: as the app adds one, holding its type's sentence
 * (`STAGE_DESCRIPTIONS`), which is read as "Round 1"; and by the organizer's own words, which are said whole however long they are
 * (`roundInWords` has no limit). Measured, not pressed. Its own club (`zz-status-dq-wide-*`).
 */
test("the button that reopens the round for a disqualified qualifier stays on a screen 320 wide", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "small-phone", "one width is the question: 320");
  test.setTimeout(120_000);
  const day = dayFromNow(0);
  const medal = "Stroke Play Round";
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "dq-wide",
    players: 6,
    event: {
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live", dates: "Club knockout", startOn: day, endOn: day,
    },
    rounds: [
      { type: medal, format: "Stroke Play", scoringBasis: "gross" },
      { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
    ],
  });
  try {
    expect(STAGE_DESCRIPTIONS[medal], "CONTROL: a medal added by the app has no words of its own now, so there is nothing long to measure").toBeTruthy();
    const players = await prisma.player.findMany({ where: { eventId: f.eventId }, orderBy: { seed: "asc" } });
    for (const [i, p] of players.entries()) {
      await prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: f.stageIds[0], playerId: p.id, strokes: JSON.stringify(Array.from({ length: 18 }, (_, h) => (h < i ? 5 : 4))),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    }
    await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { description: STAGE_DESCRIPTIONS[medal], closedAt: new Date() } });
    await prisma.event.update({ where: { id: f.eventId }, data: { bracketDraw: JSON.stringify(players.slice(0, 4).map((p) => p.id)) } });
    await prisma.player.update({ where: { id: players[2].id }, data: { status: "disqualified" } });

    const page = await f.ctx.newPage();
    await page.setViewportSize({ width: 320, height: 568 });
    const advice = page.locator("section[aria-labelledby='disqualified-in-draw']");
    const own = "The Captain's Charity Shield, first round";
    for (const [name, description] of [["Round 1", STAGE_DESCRIPTIONS[medal]], [own, own]]) {
      await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { description } });
      await page.goto(`/bracket?bust=${Date.now()}`);
      await expect(advice.locator("button.btn", { hasText: `Reopen ${name}` }), `the Bracket does not offer to reopen ${name}`).toBeVisible({ timeout: 30_000 });
      await expectButtonInsideTheEdge(page, `Reopen ${name}`, "Bracket, a disqualified player still in the draw");
    }
  } finally {
    await f.done();
  }
});
