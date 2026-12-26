import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { live } from "./live";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expectFitsAt320 } from "./overflow";
import { expectAtLeastPx } from "./at-least-px";

/**
 * A PRIZE IS AWARDED ONCE PLAY IS OVER, AND A COMPLETED EVENT SAYS WHY ITS OFFER CONTROLS ARE SHUT (walk A, WA-1 and WA-37).
 *
 * (Start a side game is drawn on the group-games and player money screens, not on Prizes: its shut state is `a-shut-side-game-start-says-why.test.tsx`.)
 * Journey: results and money. The secretary (organizer) opens Prizes while a round is still open and the winner list is shut with
 * the reason beside it, then (the same event, every round closed) the list opens and an award is recorded, then (completed) the
 * offer controls are drawn disabled with a lock mark and the banner's words, while awarding stays open.
 *
 * Their own club and event, launched, one round, invented names. Memory: light, one page.
 */
test.use({ storageState: { cookies: [], origins: [] } });

const WAITS = "Award prizes once play is over: close every round first.";

test("an award waits for play to be over; completed shuts the offer controls and says why", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-wa1-${testInfo.project.name}`;
  const club = await rf.makeClub(mark);
  try {
    const { event, stages, players } = await rf.makeEvent(club, "Spring Medal", { status: "live", stages: [{}], players: 4, event: { launchedAt: new Date() } });
    const cat = `${mark} Nearest the pin`;
    const prize = await rf.prisma.prize.create({ data: { eventId: event.id, category: cat, position: 1, amount: 20, countsForOnePrize: false } });
    await rf.signIn(context, baseURL!, club, event.id);
    const winnerOf = () => page.getByLabel(`Winner of ${cat}`).locator("visible=true");
    const winnerId = async () => (await rf.prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).winnerId;

    // ── live: the picker is shut, and the sentence is beside it ─────────────────────────────────────────
    await page.goto(`/prizes?bust=${Date.now()}`);
    await expect(winnerOf(), "the winner list is not drawn").toBeVisible({ timeout: 20_000 });
    await expect(winnerOf(), "a skill prize can be awarded while the round is open").toBeDisabled();
    await expect(page.getByText(WAITS).locator("visible=true").first(), "the reason is not said beside the picker").toBeVisible();
    expect(await winnerId(), "an award was recorded while the round was open").toBeNull();

    // ── on a phone the picker has its width and the reason a line of its own (UI/UX review, 23 Dec 2026) ─
    // It was a blank box about 42px wide: the reason sat beside it, over three lines. Each project is one width: 320, 393, 1280.
    const width = page.viewportSize()!.width;
    if (width <= 640) {
      const picker = (await winnerOf().boundingBox())!;
      const reason = (await page.getByText(WAITS).locator("visible=true").first().boundingBox())!;
      expectAtLeastPx(picker.width, width < 360 ? 220 : 150, "the winner picker, across");
      expectAtLeastPx(picker.height, 48, "the winner picker, down");
      expect(reason.y, "the reason is beside the picker, not under it").toBeGreaterThanOrEqual(picker.y + picker.height - 1);
      const bin = (await page.getByRole("button", { name: "Remove prize" }).locator("visible=true").first().boundingBox())!;
      expectAtLeastPx(bin.width, 48, "Remove prize, across");
      expect(bin.x + bin.width, "Remove prize runs past the edge").toBeLessThanOrEqual(width + 1);
    }
    const pictures = join("test-results", "standard-setup-under-ten-names");
    mkdirSync(pictures, { recursive: true });
    await page.screenshot({ path: join(pictures, `prizes-${width}.png`), fullPage: true, animations: "disabled" });
    if (width === 320) await expectFitsAt320(page, page.locator("main").first(), "Prizes, waiting for play to be over", [winnerOf()]);

    // ── every round closed: play is over, and the award is accepted ─────────────────────────────────────
    await rf.prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } });
    await page.goto(`/prizes?bust=${Date.now()}`);
    await expect(winnerOf()).toBeEnabled({ timeout: 20_000 });
    await live(winnerOf());
    await winnerOf().selectOption(players[1].id);
    await expect.poll(winnerId, { timeout: 20_000, message: "the award was not recorded once play was over" }).toBe(players[1].id);

    // ── completed: the offer controls are disabled with the lock mark; awarding is still open ──────────
    await rf.prisma.event.update({ where: { id: event.id }, data: { status: "completed" } });
    await page.goto(`/prizes?bust=${Date.now()}`);
    await expect(page.getByRole("button", { name: "Add", exact: true }), "Add is live on a completed event").toBeDisabled({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Locked — see above" }).first(), "no lock mark beside the shut controls").toBeVisible();
    await expect(page.getByText("Locked because the tournament is completed.").first(), "the banner does not say why").toBeVisible();
    await expect(page.getByText("Who has paid, settling up and awarding prizes stay open.").first(), "the banner does not say the ledger stays open").toBeVisible();
    await expect(winnerOf(), "awarding is shut on a completed event").toBeEnabled();
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
