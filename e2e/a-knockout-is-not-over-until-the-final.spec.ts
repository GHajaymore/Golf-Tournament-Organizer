import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, dayFromNow, prisma } from "./status-fixture";
import { memberSession, signInWith } from "./rounds-fixture";
import { pressComplete, pressReopen } from "./end-early";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { KNOCKOUT_PLACES_FROM_THE_DRAW_FROM } from "../src/lib/domain/rule-dates";

/**
 * THE SECRETARY RUNS A KNOCKOUT WITH A PLATE, AND THINGS GO WRONG (fix group 4, K1, K3, K4 and K6; 12 Dec 2026).
 *
 * Four qualify from a medal, so by hand the draw is 1 v 4 and 2 v 3, and the plate is one tie: the loser of the first against
 * the loser of the second. The bottom seed beats the medal's winner, so a board that fell back to the medal names the wrong man.
 *
 *   the plate      no plate tie is offered until both its players are known; the draw says whose places they are, and the
 *                  medal's winner is told on his own phone how he came to be in the plate and whom he waits for, then plays
 *   too early      completing before the Finals asks first and says what it gives; "Keep playing" changes nothing;
 *                  the yes to it leaves a report with no champion on it, and the tournament is reopened
 *   a finalist     disqualified: the secretary is told his tie is a walkover, records it, and the other finalist is champion
 *   the champion   disqualified after that: the title is the Committee's, and the draw gives it to nobody
 *
 * Read off the fixture, never assumed: names, ids and seeds. Its own throwaway club (`zz-status-ko-plate-*`), deleted in
 * `finally`. Saves through the app, so the service worker is blocked. Memory: two contexts, one page each, about 250 MB.
 */
test("a knockout with a plate: completed too early, a finalist disqualified, and nobody champion before the Final", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const day = dayFromNow(0);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-plate",
    players: 4,
    saves: true,
    event: {
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "plate", status: "live",
      leaderboardVisibility: "public", dates: "Club knockout", startOn: day, endOn: day,
    },
    rounds: [
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
      { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
    ],
  });
  const phoneCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  let memberId = "";
  try {
    const players = await prisma.player.findMany({ where: { eventId: f.eventId }, orderBy: { seed: "asc" } });
    const [s1, s2, s3, s4] = players;
    // The medal: 72, 73, 74 and 75, in and approved, and the round closed. That is what publishes the draw.
    for (const [i, p] of players.entries()) {
      await prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: f.stageIds[0], playerId: p.id, strokes: JSON.stringify(Array.from({ length: 18 }, (_, h) => (h < i ? 5 : 4))),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    }
    await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
    const { shareToken } = await prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { shareToken: true } });
    await prisma.user.deleteMany({ where: { email: s1.email } });
    const member = await memberSession(f.eventId, s1.email, s1.name);
    memberId = member.userId;
    await signInWith(phoneCtx, baseURL!, member.session, f.eventId);

    const page = await f.ctx.newPage();
    const phone = await phoneCtx.newPage();
    watchPageErrors(page, errors, "secretary");
    watchPageErrors(phone, errors, "player");

    const row = (key: string) => page.locator(`[data-tie-row="${key}"]`);
    const toPlay = async () => {
      await page.goto(`/bracket?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 2, name: "To play" })).toBeVisible({ timeout: 30_000 });
    };
    /** One tie recorded from "To play", as the secretary does it: who won, how, Record result. */
    const record = async (key: string, winner: { id: string; name: string }, how: "played" | "walkover", margin = "") => {
      const won = row(key).getByRole("radio", { name: `${winner.name} won` });
      await live(won);
      await pressRadio(won);
      if (how === "played") await row(key).getByRole("textbox", { name: /^Margin, / }).fill(margin);
      else await row(key).getByRole("combobox", { name: /^How it was settled, / }).selectOption({ label: "Walkover" });
      await row(key).getByRole("button", { name: "Record result" }).click();
      await expect
        .poll(async () => (await prisma.bracketWinner.findFirst({ where: { eventId: f.eventId, key }, select: { winnerId: true } }))?.winnerId ?? "", {
          timeout: 20_000,
          message: `${key} was not recorded`,
        })
        .toBe(winner.id);
    };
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
    // A tournament completed before the corrected rules begin keeps the places it was published on, so the day is said
    // here: read as completed on the day they begin, whatever day this runs.
    const completedOnTheDay = () => prisma.event.update({ where: { id: f.eventId }, data: { completedAt: KNOCKOUT_PLACES_FROM_THE_DRAW_FROM } });
    const report = async (p: Page) => {
      await p.goto(`/live/${shareToken}/report?bust=${Date.now()}`);
      await expect(p.locator(".fr-crest").filter({ hasText: "Final report" }), "the completed tournament has no final report").toBeVisible({ timeout: 30_000 });
    };
    const mine = async (line: string) => {
      await phone.goto(`/me?bust=${Date.now()}`);
      await expect(phone.getByText(line).first(), `his own screen does not say: ${line}`).toBeVisible({ timeout: 30_000 });
    };

    await test.step("the semi-finals are offered; the plate's places say whose they are, and its tie is not offered", async () => {
      await toPlay();
      await expect(row("winners-0-0")).toContainText(`${s1.name} v ${s4.name}`);
      await expect(row("winners-0-1")).toContainText(`${s2.name} v ${s3.name}`);
      await expect(row("consolation-0-0"), "a plate tie was offered before anybody had lost").toHaveCount(0);
      await page.goto(`/bracket?view=draw&bust=${Date.now()}`);
      const plate = page.locator("label.seg-opt", { hasText: /^\s*Plate\s*$/ });
      await live(plate.locator("input"));
      await plate.click();
      const tie = page.locator('[data-tie="consolation-0-0"]');
      await expect(tie).toContainText(`Loser of ${s1.name} v ${s4.name}`);
      await expect(tie).toContainText(`Loser of ${s2.name} v ${s3.name}`);
    });

    await test.step("the medal's winner loses, and his phone tells him his plate tie", async () => {
      await toPlay();
      await record("winners-0-0", s4, "played", "2&1");
      await mine(`Final (Plate) v the loser of ${s2.name} v ${s3.name}`);
      await expect(phone.getByText(`You lost to ${s4.name} 2&1 in the semi-final of the main draw, so you play in the plate.`)).toBeVisible();
      await toPlay();
      await expect(row("winners-0-1")).toBeVisible();
      await expect(row("consolation-0-0"), "a plate tie with one player in it was offered").toHaveCount(0);
      await record("winners-0-1", s2, "played", "1 up");
      await toPlay();
      await expect(row("consolation-0-0"), "both its players are known and it is not offered").toContainText(`${s1.name} v ${s3.name}`);
      await mine(`Final (Plate) v ${s3.name}`);
    });

    await test.step("completing before the Finals asks first, and keeping on playing changes nothing", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await pressComplete(page);
      const asked = page.getByRole("alertdialog");
      await expect(asked).toContainText("The knockout is not finished: the Main draw and Plate Finals have no result. Completing now names no champion and gives nobody a place.");
      await asked.getByRole("button", { name: "Keep playing" }).click();
      await expect(asked).toHaveCount(0);
      expect(await f.status(), "keeping on playing completed it").toBe("live");
    });

    await test.step("completed anyway, the report names no champion; then it is reopened", async () => {
      await pressComplete(page);
      await page.getByRole("alertdialog").getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
      await expect.poll(f.status, { timeout: 20_000, message: "the yes did not complete it" }).toBe("completed");
      await completedOnTheDay();
      await report(page);
      await expect(page.getByRole("heading", { level: 1, name: `${f.mark} event` })).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(".fr-ribbon"), "somebody is champion of a knockout whose Final was not played").toHaveCount(0);
      await expect(page.locator(".fr-champ"), "the report names a winner").toHaveCount(0);
      await pressReopen(page);
      await expect.poll(f.status, { timeout: 20_000, message: "Reopen did not reopen it" }).toBe("live");
    });

    await test.step("a finalist is disqualified: the walkover is said, recorded by the secretary, and decides the Final", async () => {
      const panel = await disqualify(s4.name);
      await expect(
        panel.getByRole("status").filter({ hasText: `${s4.name} is still in the draw. A tie has been played, so the draw stands and ${s2.name} has a walkover. Record it on the Bracket.` }),
      ).toBeVisible({ timeout: 20_000 });
      expect(await prisma.bracketWinner.count({ where: { eventId: f.eventId, key: "winners-1-0" } }), "the app gave the Final by itself").toBe(0);
      await toPlay();
      await expect(row("winners-1-0"), "his place in the Final went with him").toContainText(s4.name);
      await record("winners-1-0", s2, "walkover");
      await toPlay();
      await record("consolation-0-0", s1, "played", "3&2");
    });

    await test.step("with both Finals in, completing asks nothing about the knockout and the report names the champion", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await pressComplete(page);
      await page.getByRole("alertdialog").getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
      await expect.poll(f.status, { timeout: 20_000, message: "Complete did not complete it" }).toBe("completed");
      await completedOnTheDay();
      await report(page);
      await expect(page.locator(".fr-ribbon")).toHaveText("Champion");
      await expect(page.locator(".fr-champ-name")).toHaveText(s2.name);
    });

    await test.step("the champion is disqualified: the title is the Committee's, and the draw gives it to nobody", async () => {
      await pressReopen(page);
      await expect.poll(f.status, { timeout: 20_000, message: "Reopen did not reopen it" }).toBe("live");
      const panel = await disqualify(s2.name);
      await expect(panel.getByRole("status").filter({ hasText: `${s2.name} had won the Final. The title is the Committee's to give.` })).toBeVisible({ timeout: 20_000 });
      await page.goto(`/bracket?view=draw&bust=${Date.now()}`);
      await expect(page.locator(".bracket-drawing").first()).toContainText("For the Committee to decide", { timeout: 30_000 });
    });
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await phoneCtx.close().catch(() => {});
    if (memberId) await prisma.user.deleteMany({ where: { id: memberId } });
    await f.done();
    await prisma.$disconnect();
  }
});
