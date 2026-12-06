import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, sessionOf, signInWith } from "./rounds-fixture";

/**
 * A PLAYER'S MONEY SCREEN SHOWS A DECIDED NASSAU SEGMENT WHILE THE ROUND IS STILL OUT
 * (docs/claude/money.md: a Nassau's COMPLETED segments are paid live).
 *
 * Seen as the player who won the front nine: the round is under way, the back nine is three holes
 * old and the overall is still open, and `/me/money` says "<round> Nassau — settled so far" with
 * one figure. Until now this was pinned only below the screen, by `nassau-settled-live.audit.test.ts`
 * (the service's number); nothing proved the player is SHOWN it, as themselves, on the page.
 *
 * THE FIGURE, WORKED FROM THE RULES AND THE STAKE BY HAND (not by `nassauNets`):
 *
 *   A Nassau is three bets of one stake each (front, back, overall). The stake is $10.00 a head,
 *   one player a side, so one bet moves $10.00 from the loser to the winner.
 *
 *   Front nine, holes 1-9 (H halved, A the signed-in player, B the opponent):
 *     H A B A H B A H A   -> A won 4 (2nd, 4th, 7th, 9th), B won 2 (3rd, 6th), 3 halved.
 *     4 - 2 = 2 up with no hole left: won 2 UP (Rules of Golf 3.2a: a match is over when no hole
 *     remains; the lead after the 8th was only 1, so it was not closed out early either).
 *     -> the front bet is decided for A: +$10.00.
 *
 *   Back nine, holes 10-12 played (A H H): A is 1 up with six to play. A lead is not a result
 *   -> back bet undecided: nothing.
 *
 *   Overall 18, twelve holes in: A is 4+1 - 2 = 3 up with six to play. 3 is not more than 6
 *   -> not closed out, undecided: nothing.
 *
 *   Settled so far = +$10.00: exactly ONE stake. Two stakes ($20.00) would be a lead paid on the back
 *   or the overall; three ($30.00) would be both.
 *
 * THE CONTROL: after the 8th hole the front nine has a leader (A, 1 up) and no result, so the
 * screen must show no settled line at all.
 *
 * Fixture: one club, one live match-play round, two players named for nobody, `zz-` marked,
 * `@example.invalid`; the signed-in user's address IS the first player's entry address (`me` is
 * matched by email). Removed in the `finally`.
 */

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const STAKE = 1000;

/** H A B A H B A H A: A wins the front nine 2 up; 1 up (not closed out) after the 8th. */
const FRONT: Array<"A" | "B" | "H"> = ["H", "A", "B", "A", "H", "B", "A", "H", "A"];
/** Three holes of the back nine: A 1 up with six to play. */
const BACK_THREE: Array<"A" | "B" | "H"> = ["A", "H", "H"];
const card = (played: Array<"A" | "B" | "H">) => JSON.stringify([...played, ...new Array(18 - played.length).fill(null)]);

test("a player who has won the front nine sees it settled on /me/money while the back and overall are open", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const size = testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase();
  const mark = `zz-mynassau-${size}`;
  const errors: string[] = [];
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} course`,
        city: "",
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(new Array(18).fill(400)),
        strokeIndex: JSON.stringify(SI),
      },
      select: { id: true },
    });
    const event = await prisma.event.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} matchplay`,
        dates: "",
        course: `${mark} course`,
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${mark}-${Date.now()}`.slice(0, 60),
        customPars: JSON.stringify(PARS),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(SI),
        status: "live",
        shape: "single",
        format: "match",
        courseId: course.id,
      },
      select: { id: true },
    });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
    const stage = await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", holes: 18, nine: "full", scoringBasis: "gross", courseId: course.id },
      select: { id: true },
    });
    const group = await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 }, select: { id: true } });

    // The signed-in player: a user whose address is the entry's address, proved, with the tournament's player account.
    const myEmail = `${mark}-me@example.invalid`;
    const me = await prisma.user.create({ data: { email: myEmail, name: "Zz Nassau Winner", password: "x:unusable", emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId: event.id, name: "Zz Nassau Winner", email: myEmail, role: "player" } });
    const mine = await prisma.player.create({
      data: { eventId: event.id, groupId: group.id, name: "Zz Nassau Winner", email: myEmail, handicap: 0, handicapType: "18", status: "confirmed", seed: 1 },
      select: { id: true },
    });
    const theirs = await prisma.player.create({
      data: { eventId: event.id, groupId: group.id, name: "Zz Nassau Opponent", email: `${mark}-opp@example.invalid`, handicap: 0, handicapType: "18", status: "confirmed", seed: 2 },
      select: { id: true },
    });
    // The only money on the round: a field Nassau at one stake of $10.00 (no pool pot to withhold).
    await prisma.sideGame.create({ data: { eventId: event.id, stageId: stage.id, kind: "nassau", buyInCents: STAKE, entryMode: "opt-out" } });
    const match = await prisma.match.create({
      data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: mine.id, playerBId: theirs.id, holes: card(FRONT.slice(0, 8)) },
      select: { id: true },
    });

    await signInWith(ctx, baseURL!, sessionOf(me.id), event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors);

    // `ready` is the content the screen draws when loaded: asked for before any "nothing here" check.
    const open = async (on: Page, path: string, ready: Locator) => {
      await on.goto(`${path}?bust=${Date.now()}`);
      await expect(on.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(ready, "the pots card has not drawn").toBeVisible();
    };
    const potsHeading = page.getByText("The pots", { exact: true });
    const settledLines = page.getByText(/Nassau\s+—\s+settled so far/);

    // ── CONTROL: eight holes in, the front nine has a leader and no result ────
    await open(page, "/me/money", potsHeading);
    await expect(page.getByText("Nothing settled yet."), "the round is not shown as still being played").toBeVisible();
    await expect(settledLines, "CONTROL: a front nine with a leader and one hole to play is shown as settled").toHaveCount(0);

    // ── the front nine is won 2 up; ten, eleven and twelve are in ─────────────
    await prisma.match.update({ where: { id: match.id }, data: { holes: card([...FRONT, ...BACK_THREE]) } });
    await open(page, "/me/money", potsHeading);
    await expect(settledLines, "the won front nine is not on the player's money screen").toHaveCount(1);
    const row = settledLines.first().locator("xpath=..");
    // One stake, from the winner's side, and nothing after it: +$10.00 is the whole line.
    await expect(row, "settled so far is not exactly one stake won").toHaveText(/settled so far\s*\+\$10\.00\s*$/);

    // The back (1 up, six to play) and the overall (3 up, six to play) are undecided: no figure for them, no second line, no two or three stakes.
    const pots = page.locator("section.card", { has: page.getByText("The pots", { exact: true }) });
    await expect(pots).not.toContainText("$20.00");
    await expect(pots).not.toContainText("$30.00");
    // And it is not in the round's own result or the outing total, which stay final-only.
    await expect(page.getByText("Nothing settled yet."), "the live Nassau was folded into a finished round's figures").toBeVisible();
    await expect(pots).not.toContainText(/You(’|')re (up|down|square)/);

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await ctx.close();
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
