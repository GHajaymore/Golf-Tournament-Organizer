import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { makeClub, makeEvent, dropClub, memberSession, signInWith, prisma } from "./rounds-fixture";

/**
 * "READ THE FINAL REPORT" ON A PLAYER'S BOARD, AND WHERE IT IS NOT OFFERED (backlog P07).
 *
 * `/me/board` offers a player the finished tournament's report only when all three hold: the tournament is
 * completed, it is not a casual match, and its board is public (the report is the page the public board links
 * to, so a club that has not published its board has not published its report). One member of one club, four
 * tournaments, each opened on their own Board:
 *
 *   completed, ordinary, public board   -> "Read the final report", pointing at that board's /report
 *   still live (public board)           -> no link   (control: not completed)
 *   completed, board for participants   -> no link   (control: board not public)
 *   completed, public, a match          -> no link   (control: a match)
 *
 * Every screen is asserted drawn (the Board heading) before the link's absence is read, so an absent link is
 * not a screen that failed to load. Throwaway club under `zz-me-report-<project>`, invented names,
 * `@example.invalid`, dropped in `finally`. No request is stubbed; the service worker is blocked all the same.
 */

test("a finished public board offers the final report to its player", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const mark = `zz-me-report-${testInfo.project.name.replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  const club = await makeClub(mark);
  const phone = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const stage = [{}];
    const finished = await makeEvent(club, "Finished Public", { status: "completed", stages: stage, event: { leaderboardVisibility: "public", completedAt: new Date() } });
    const live = await makeEvent(club, "Still Live", { status: "live", stages: stage, event: { leaderboardVisibility: "public" } });
    const closed = await makeEvent(club, "Finished Private", { status: "completed", stages: stage, event: { leaderboardVisibility: "participants", completedAt: new Date() } });
    const casual = await makeEvent(club, "Finished Match", { status: "completed", stages: stage, event: { shape: "match", leaderboardVisibility: "public", completedAt: new Date() } });

    // One member, the first golfer of each field, entered in all four.
    const email = `${mark}-p0@example.invalid`;
    const { session } = await memberSession(finished.event.id, email, finished.players[0].name);
    for (const e of [live, closed, casual]) {
      await prisma.account.create({ data: { eventId: e.event.id, name: finished.players[0].name, email, role: "player" } });
    }

    const page = await phone.newPage();
    watchPageErrors(page, errors);
    const link = page.getByRole("link", { name: "Read the final report", exact: true });
    const open = async (eventId: string) => {
      await signInWith(phone, baseURL!, session, eventId);
      await page.goto(`/me/board?bust=${Date.now()}`);
    };
    const drawn = page.getByRole("heading", { level: 1, name: "Board", exact: true });

    // The offer: completed, not a match, public.
    await open(finished.event.id);
    await expect(drawn, "the player's Board did not draw").toBeVisible({ timeout: 30_000 });
    await expect(link, "a finished public board does not offer its report").toBeVisible();
    await expect(link).toHaveAttribute("href", `/live/${finished.event.shareToken}/report`);

    // Controls: each one condition short. The Board is shown drawn before its link is asked to be absent.
    await open(live.event.id);
    await expect(drawn, "the player's Board did not draw").toBeVisible({ timeout: 30_000 });
    await expect(link, "CONTROL not completed: a live tournament offers a final report").toHaveCount(0);
    await open(closed.event.id);
    await expect(drawn, "the player's Board did not draw").toBeVisible({ timeout: 30_000 });
    await expect(link, "CONTROL board not public: a board for participants offers the report").toHaveCount(0);
    await open(casual.event.id);
    await expect(drawn, "the player's Board did not draw").toBeVisible({ timeout: 30_000 });
    await expect(link, "CONTROL a match: a casual match offers a final report").toHaveCount(0);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await phone.close().catch(() => {});
    await dropClub(mark);
  }
});
