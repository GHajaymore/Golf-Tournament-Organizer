import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";

/**
 * A STORED POINTS-TO-WIN THAT NO LONGER STANDS SAYS WHY (QA gate on the cup train, 8 Dec 2026). The organizer saved 2½
 * while the cup was still empty (any figure is accepted then: the planned total is theirs to know). Then the one session
 * was announced with a single match: 1 point in play and every lineup out, so the only figure that stands is more than
 * half, 1. The board decides on 1; the settings box still holds 2½, and without a word the two read as a disagreement.
 *
 * THE FIGURES, BY HAND. One singles session, one match, announced: 1 point, `totalKnown`. More than half of 1 is 1. 2½ is
 * above it, so it does not stand, and the card says so beside the box, in `cupTargetNote`'s words. A figure that stands
 * (1) says nothing: the control proves the note is not drawn for every cup.
 *
 * Its own throwaway club (`zz-status-cup-note-*`), invented names, deleted in `finally`. The figure is stored by the
 * fixture (the state a cup reaches by saving before the lineup), and the page is only read; the one press (Save of 1)
 * goes through the app, so the service worker is blocked (`saves: true`, `docs/claude/e2e-traps.md`). Light: one page.
 * Written without a local run (no Playwright on the desktop): CI runs it first.
 */
const NOTE = "2½ no longer stands: with 1 in play, more than half is 1, so 1 is what decides the cup. Save 1, or empty the box.";

test("a stored points to win that no longer stands says why on the cup's settings", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "cup-note",
    players: 2,
    saves: true,
    event: { dates: "Winter cup", format: "match" },
    rounds: [{ type: "Team Session", format: "Match Play" }],
  });
  try {
    const blues = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Blues", position: 0 } });
    const whites = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Whites", position: 1 } });
    const [a1, b1] = f.playerIds;
    await prisma.player.update({ where: { id: a1 }, data: { groupId: blues.id } });
    await prisma.player.update({ where: { id: b1 }, data: { groupId: whites.id } });
    const stageId = f.stageIds[0];
    const carrier = await prisma.group.create({ data: { eventId: f.eventId, stageId, name: `${f.mark} carrier`, isCarrier: true, position: 2 } });
    const holes = JSON.stringify(new Array(18).fill(null));
    await prisma.match.create({ data: { eventId: f.eventId, stageId, groupId: carrier.id, round: 1, playerAId: a1, playerBId: b1, holes } });
    await prisma.stage.update({ where: { id: stageId }, data: { lineupPublished: true } });
    // The state the cup reached by saving 2½ while it was empty.
    await prisma.event.update({ where: { id: f.eventId }, data: { cupPointsToWin: 2.5 } });
    const stored = async () => (await prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { cupPointsToWin: true } })).cupPointsToWin;

    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    await page.goto(`/cup?bust=${Date.now()}`);
    const settings = page.locator("form").filter({ has: page.getByLabel("Points to win") });
    const save = settings.getByRole("button", { name: "Save", exact: true });
    await expect(save, "the settings have loaded").toBeEnabled({ timeout: 30_000 });
    await expect(page.getByLabel("Points to win"), "the box still holds the stored figure").toHaveValue("2.5");

    // The card says why 2½ does not stand, and what does.
    const note = settings.locator("[data-cup-target-note]");
    await expect(note).toHaveText(NOTE, { timeout: 15_000 });

    // Control: save the figure that stands and the note goes.
    await expect(async () => {
      await page.getByLabel("Points to win").fill("1");
      await save.click();
      await expect.poll(stored, { timeout: 5_000 }).toBe(1);
    }).toPass({ timeout: 45_000 });
    await page.goto(`/cup?bust=${Date.now()}`);
    await expect(page.getByLabel("Points to win")).toHaveValue("1", { timeout: 30_000 });
    await expect(settings.locator("[data-cup-target-note]"), "a figure that stands says nothing").toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
