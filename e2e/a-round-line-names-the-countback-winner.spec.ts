import { test, expect, type Locator } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { makeClub, makeEvent, dropClub, memberSession, signInWith, prisma, CARD_PARS, NAMES } from "./rounds-fixture";

/**
 * A ROUND THAT IS ITS OWN COMPETITION NAMES THE COUNTBACK'S ONE WINNER, ON THE REPORT AND ON THE PLAYER'S
 * "WHAT HAPPENED" LINES (FC1, the Golf Pro's rulings of 8 Dec 2026).
 *
 * WHERE A PERSON SEES THE ROUND LINE. Not on a one-round event: the report's "Each round" table and the
 * player's result lines (`ResultLines`) are drawn only with two rounds or more, because the board underneath
 * IS a one-round event's result. So the line FC1 fixed is seen on a tournament of several rounds that are
 * each a competition of their own: here a SEASON (`standingsOver` "season", the Committee's "each round
 * stands alone"), two rounds, gross, on the fixture's own card (`CARD_PARS`; its par and last nine are read
 * from it below, never assumed).
 *
 *   Round 1   Ffion: one over at the 1st, one under at the 10th: level with Tomás on the card's par, and a
 *             stroke better over the last nine. Kiri three over. The countback (last nine) separates the
 *             level pair, so the line names FFION ALONE, never "Tied".
 *   Round 2   CONTROL: Ffion and Tomás both on par at every hole, which no countback can split (last 9, 6,
 *             3, 1 all equal); Kiri two over. The line names BOTH, "Tied: …", in either order.
 *
 * Before the fix Round 1 read "Tied: Ffion … and Tomás …" on both screens. Read twice: the public report,
 * signed out, and a member of the field on their own Board. Throwaway club under `zz-fc1-line-<project>`,
 * invented names, `@example.invalid`, dropped in `finally`. No request is stubbed; the service worker is
 * blocked all the same.
 */

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const par = sum(CARD_PARS);
const lastNine = (xs: number[]) => sum(xs.slice(9));
/** The club card's par on every hole, with the holes named (1-based) moved by the strokes given. */
const card = (moves: Record<number, number> = {}) => CARD_PARS.map((p, i) => p + (moves[i + 1] ?? 0));

test("a season's round names the countback's one winner; a tie it cannot break names both", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const mark = `zz-fc1-line-${testInfo.project.name.replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  const club = await makeClub(mark);
  const signedOut = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const member = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const { event, stages, players } = await makeEvent(club, "Countback Season", {
      status: "completed",
      players: 3,
      stages: [{ scoringBasis: "gross" }, { scoringBasis: "gross" }],
      event: { leaderboardVisibility: "public", completedAt: new Date(), standingsOver: "season" },
    });
    const [ffion, tomas, kiri] = players;
    const cards: Array<[number, (typeof players)[number], number[]]> = [
      [0, ffion, card({ 1: 1, 10: -1 })],
      [0, tomas, card()],
      [0, kiri, card({ 1: 1, 2: 1, 3: 1 })],
      [1, ffion, card()],
      [1, tomas, card()],
      [1, kiri, card({ 1: 2 })],
    ];
    // The fixture's facts, read from the card rather than assumed: level where it says level.
    expect(sum(cards[0][2]), "round 1: Ffion is not level with Tomás").toBe(par);
    expect(lastNine(cards[0][2]), "round 1: Ffion is not a stroke better on the last nine").toBe(lastNine(CARD_PARS) - 1);
    expect(cards[3][2], "round 2: the control's cards are not identical").toEqual(cards[4][2]);
    for (const [round, player, strokes] of cards) {
      await prisma.scorecard.create({
        data: { eventId: event.id, stageId: stages[round].id, playerId: player.id, strokes: JSON.stringify(strokes), status: "approved" },
      });
    }
    expect([ffion.name, tomas.name]).toEqual([NAMES[0], NAMES[1]]);

    /** Ffion alone in Round 1; Ffion and Tomás in Round 2, the score once. */
    const assertLines = async (round1: Locator, round2: Locator, where: string) => {
      await expect(round1, `${where}: Round 1 does not name its winner`).toContainText(ffion.name, { timeout: 30_000 });
      await expect(round1, `${where}: Round 1 does not give the level score`).toContainText(String(par));
      await expect(round1, `${where}: Round 1 names the countback's runner-up as a joint winner (FC1)`).not.toContainText(tomas.name);
      await expect(round1, `${where}: Round 1 reads as a tie the countback broke (FC1)`).not.toContainText("Tied");
      await expect(round2, `${where}: CONTROL Round 2 does not name both`).toContainText(ffion.name);
      await expect(round2).toContainText(tomas.name);
      await expect(round2, `${where}: CONTROL Round 2 is not said to be shared`).toContainText("Tied");
      await expect(round2).not.toContainText(kiri.name);
    };

    // The public report, signed out: its "Each round" table.
    const report = await signedOut.newPage();
    watchPageErrors(report, errors);
    await report.goto(`/live/${event.shareToken}/report?bust=${Date.now()}`);
    const table = report.locator("section[aria-labelledby='fr-rounds-h']");
    await expect(table.getByRole("heading", { name: "Each round", exact: true }), "the report has no Each round table").toBeVisible({ timeout: 30_000 });
    const reportRow = (label: string) => table.locator(".fr-stack > div").filter({ has: report.getByText(label, { exact: true }) }).locator(".fr-res");
    await expect(reportRow("Round 1")).toHaveCount(1);
    await assertLines(reportRow("Round 1"), reportRow("Round 2"), "the report");

    // A member of the field, on their own Board: the result lines.
    const { session } = await memberSession(event.id, ffion.email, ffion.name);
    await signInWith(member, baseURL!, session, event.id);
    const board = await member.newPage();
    watchPageErrors(board, errors);
    await board.goto(`/me/board?bust=${Date.now()}`);
    await expect(board.getByRole("heading", { level: 1, name: "Board", exact: true }), "the player's Board did not draw").toBeVisible({ timeout: 30_000 });
    // The card headed "<the event's word> result" (`ResultLines`, `eventWords(...).resultHeading`).
    const lines = board.locator("section.card").filter({ has: board.locator(".card-title", { hasText: / result$/ }) });
    await expect(lines, "the Board has no result lines for the two rounds").toHaveCount(1);
    const boardRow = (label: string) => lines.locator(":scope > div > div").filter({ has: board.getByText(label, { exact: true }) });
    await expect(boardRow("Round 1")).toHaveCount(1);
    await assertLines(boardRow("Round 1"), boardRow("Round 2"), "the player's Board");

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await signedOut.close().catch(() => {});
    await member.close().catch(() => {});
    await dropClub(mark);
  }
});
