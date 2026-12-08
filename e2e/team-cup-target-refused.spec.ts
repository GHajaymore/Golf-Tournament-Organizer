import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";

/**
 * POINTS TO WIN IS MORE THAN HALF, REFUSED WHERE IT IS TYPED (the cup-target finding after #1601, and the Golf Pro's
 * ruling of 8 Dec 2026). The organizer of a cup not yet launched types points to win on the cup's own settings and
 * presses Save, as `team-cup.spec.ts` does; here every lineup is out, so the only figure that stands is more than half.
 *
 * THE FIGURES, BY HAND. Two teams of two, two singles sessions of two matches each, both announced: 4 points, every
 * lineup out. Half of 4 is 2; more than half, in half points, is 2½, and only 2½ (3 would leave a side ahead with
 * nothing to play that had neither won nor tied). So 3 is refused in the rule's words and nothing is saved; 2½ is saved.
 *
 * Its own throwaway club (`zz-status-cup-target-*`), invented names, deleted in `finally`. Saves through the app, so
 * the service worker is blocked (`saves: true`, the WebKit save rule in `docs/claude/e2e-traps.md`). Light: one page.
 * Written without a local run (no Playwright on the desktop): CI runs it first.
 */
const REFUSAL = "Points to win for 4 points is 2½, more than half. Type 2½, or leave it empty.";

test("points to win above more than half is refused in words, and more than half is saved", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "cup-target",
    players: 4,
    saves: true,
    event: { dates: "Winter cup", format: "match" },
    rounds: [
      { type: "Team Session", format: "Match Play" },
      { type: "Team Session", format: "Match Play" },
    ],
  });
  try {
    // The two teams are the cup's two flights; two singles a session, both sessions announced.
    const blues = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Blues", position: 0 } });
    const whites = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Whites", position: 1 } });
    const [a1, a2, b1, b2] = f.playerIds;
    await prisma.player.updateMany({ where: { id: { in: [a1, a2] } }, data: { groupId: blues.id } });
    await prisma.player.updateMany({ where: { id: { in: [b1, b2] } }, data: { groupId: whites.id } });
    for (const [i, stageId] of f.stageIds.entries()) {
      // A match's carrier, as `matchCarrierGroup` makes one: after the two teams' flights.
      const carrier = await prisma.group.create({ data: { eventId: f.eventId, stageId, name: `${f.mark} carrier`, isCarrier: true, position: 2 + i } });
      const holes = JSON.stringify(new Array(18).fill(null));
      await prisma.match.create({ data: { eventId: f.eventId, stageId, groupId: carrier.id, round: 1, playerAId: a1, playerBId: b1, holes } });
      await prisma.match.create({ data: { eventId: f.eventId, stageId, groupId: carrier.id, round: 2, playerAId: a2, playerBId: b2, holes } });
      await prisma.stage.update({ where: { id: stageId }, data: { lineupPublished: true } });
    }
    const stored = async () => (await prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { cupPointsToWin: true } })).cupPointsToWin;

    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    await page.goto(`/cup?bust=${Date.now()}`);
    const settings = page.locator("form").filter({ has: page.getByLabel("Points to win") });
    const save = settings.getByRole("button", { name: "Save", exact: true });
    await expect(save, "a cup not yet launched has its Save open").toBeEnabled({ timeout: 30_000 });
    const refusal = page.getByText(REFUSAL, { exact: true });

    // 3 of 4: refused beside the settings, in the rule's words, and nothing saved. Typed and pressed again until the
    // page is live: a press before the script arrives is the browser's own form post, which says nothing.
    await expect(async () => {
      await page.getByLabel("Points to win").fill("3");
      await save.click();
      await expect(refusal).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 45_000 });
    expect(await stored(), "a refused figure is never saved").toBe(0);

    // 2½ of 4: saved, and no refusal said.
    await page.getByLabel("Points to win").fill("2½");
    await save.click();
    await expect.poll(stored, { timeout: 20_000 }).toBe(2.5);
    await expect(refusal).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
