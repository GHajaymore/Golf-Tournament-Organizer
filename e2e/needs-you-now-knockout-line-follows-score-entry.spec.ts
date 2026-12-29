import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { homeJob } from "./console/home";
import { faceDrawn } from "./console/which";
import { statusCard } from "./end-early";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { consoleUrl } from "../src/lib/console-url";

/**
 * @redesign: THE KNOCKOUT LINE ON THE DASHBOARD FOLLOWS SCORE ENTRY (B186). "Needs you now" says "1 knockout result reported" with
 * a Review button. That button opened /bracket whatever was shown, so with the redesigned Score entry on it still sent the
 * secretary to the old screen, where a reported result is approved no more (`/bracket@knockouts` in `console-merges.ts`). While
 * Score entry is shown the line opens Score entry at the knockout's round, in the same preview; with it not shown it still opens
 * the bracket. Walked as the secretary does:
 *
 *   control   without the preview the line's link is the bracket, exactly as before;
 *   press     in the preview the line's link is Score entry at the round, pressed, and the page that opens is Score entry
 *             showing the tie a player reported, with its reporter named;
 *   again     reloaded, and the dashboard looked at on a fresh load, the line still says one result is waiting and still leads there.
 *
 * WHERE THE LINE STANDS depends on the Home that is drawn (K7 piece H4): on today's Home it is in the "Needs you now" card, its words
 * with a link beside them; on the new Home it is a row under the job, in "Also waiting", and the whole row is the link, named "<its
 * words>: <its link word>". The words, the link word and where it leads are the same rule's, so they are asked the same on both.
 *
 * Read off the fixture, never assumed: the draw is seeds 1 v 4 and 2 v 3, so the reported tie is the second semi-final and the
 * round is the fixture's one Bracket Stage. Its own throwaway club (`zz-status-ko-line-*`, invented names, `@example.invalid`),
 * deleted in `finally`. Service workers blocked (a save spec's rule). Memory: one browser context, one page, about 150 MB.
 */

/** The link of one line that waits on the organizer, on the Home that is drawn, once the line is seen to say its words. */
async function waitingLink(page: Page, says: string, action: string): Promise<Locator> {
  const face = await faceDrawn(page, "home", `Home, where "${says}" waits`, { old: statusCard(page), new: homeJob(page) });
  const part = page.getByRole("region", { name: face === "new" ? "Also waiting" : "Needs you now", exact: true });
  await expect(part.getByText(says), `Home does not say "${says}"`).toBeVisible({ timeout: 30_000 });
  return part.getByRole("link", face === "new" ? { name: `${says}: ${action}`, exact: true } : { name: new RegExp(`^${action}`) });
}

test.describe("@redesign the knockout line follows Score entry", () => {
test("the knockout line on the dashboard opens Score entry at the round while it is shown, and the bracket otherwise", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "ko-line",
    players: 4,
    saves: true,
    event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", status: "live" },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const stageId = f.stageIds[0];
    const players = await prisma.player.findMany({ where: { eventId: f.eventId }, select: { id: true, name: true, seed: true }, orderBy: { seed: "asc" } });
    const [, s2, s3] = players;
    // As the player's phone files it (`reportBracketResult`): the second semi-final, reported by the player who won it.
    await prisma.bracketReport.create({ data: { eventId: f.eventId, key: "winners-0-1", winnerId: s3.id, result: "2&1", reportedById: s3.id, reportedBy: s3.name } });

    const review = () => waitingLink(page, "1 knockout result reported", "Review");

    await test.step("CONTROL: without the preview the line still opens the bracket", async () => {
      await page.goto("/dashboard");
      await expect(await review()).toHaveAttribute("href", "/bracket");
    });

    await test.step("in the preview the line leads to Score entry at the knockout's round, and the press lands there", async () => {
      await page.goto(consoleUrl("/dashboard", "build"));
      // Where it leads is read from the page: Score entry at this round, inside the preview, never the bracket.
      await expect(await review()).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${stageId}`));
      await expect(await review()).toHaveAttribute("href", /build=1/);
      await (await review()).click();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible", timeout: 30_000 });
      expect(new URL(page.url()).pathname, "the press opened the bracket").toBe("/entry");
      expect(new URL(page.url()).searchParams.get("round"), "the press opened another round").toBe(stageId);
      await expect(page.getByText(`Reported by ${s3.name}`).first(), `${s2.name} v ${s3.name} is not shown with its report`).toBeVisible({ timeout: 20_000 });
    });

    await test.step("seen again on a fresh load: the screen holds, and so does the line on the dashboard", async () => {
      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Score entry" }).waitFor({ state: "visible", timeout: 30_000 });
      await expect(page.getByText(`Reported by ${s3.name}`).first()).toBeVisible({ timeout: 20_000 });
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(await review()).toHaveAttribute("href", new RegExp(`^/entry\\?.*round=${stageId}`));
    });
  } finally {
    await f.done();
  }
  expect(errors, "a screen threw").toEqual([]);
});

/**
 * THE SAME LINE FOR A CUP'S LINEUP (gate 1 on B186). "Set the lineup" names a session; while Tee times & draw is shown its link
 * opens that session there, not the screen's default round. The fixture's first session is announced already, so the session the
 * line names is the SECOND, which the default round (the first) is not: a door without the round lands on the wrong session.
 * The round is read off the fixture. Control first (the preview off: the link is the cup's own page), then the press, then a reload.
 */
test("the lineup line opens Tee times & draw at the session it names while it is shown, and the cup's page otherwise", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "cup-line",
    players: 4,
    saves: true,
    event: { format: "match", status: "live" },
    rounds: [
      { type: "Team Session", format: "Match Play", scoringBasis: "gross" },
      { type: "Team Session", format: "Match Play", scoringBasis: "gross" },
    ],
  });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const [first, second] = f.stageIds;
    await prisma.stage.update({ where: { id: first }, data: { lineupPublished: true } });
    // The dashboard draws a cup only with exactly two teams (`cupBoard`: "teams"); without them there is no lineup line at all.
    const [blues, whites] = [await prisma.group.create({ data: { eventId: f.eventId, name: "zz Blues", position: 0 } }), await prisma.group.create({ data: { eventId: f.eventId, name: "zz Whites", position: 1 } })];
    await prisma.player.updateMany({ where: { id: { in: f.playerIds.slice(0, 2) } }, data: { groupId: blues.id } });
    await prisma.player.updateMany({ where: { id: { in: f.playerIds.slice(2) } }, data: { groupId: whites.id } });
    // The line names its session, the second one: the first is announced.
    const set = () => waitingLink(page, "Session 2 has no lineup yet", "Set the lineup");

    await test.step("CONTROL: without the preview the line opens the cup's page", async () => {
      await page.goto("/dashboard");
      await expect(await set()).toBeVisible({ timeout: 30_000 });
      await expect(await set()).toHaveAttribute("href", "/cup");
    });

    await test.step("in the preview the line opens Tee times & draw at the second session", async () => {
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(await set()).toBeVisible({ timeout: 30_000 });
      await expect(await set()).toHaveAttribute("href", new RegExp(`^/foursomes\\?.*round=${second}`));
      await expect(await set()).toHaveAttribute("href", /build=1/);
      await (await set()).click();
      await page.getByRole("heading", { level: 1, name: "Tee times & draw" }).waitFor({ state: "visible", timeout: 30_000 });
      expect(new URL(page.url()).searchParams.get("round"), "the press opened another session").toBe(second);
    });

    await test.step("seen again on a fresh load: the same session, and the line still leads there", async () => {
      await page.reload();
      await page.getByRole("heading", { level: 1, name: "Tee times & draw" }).waitFor({ state: "visible", timeout: 30_000 });
      expect(new URL(page.url()).searchParams.get("round")).toBe(second);
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(await set()).toHaveAttribute("href", new RegExp(`^/foursomes\\?.*round=${second}`));
    });
  } finally {
    await f.done();
  }
  expect(errors, "a screen threw").toEqual([]);
});
});
