import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, sessionOf, signInWith } from "./rounds-fixture";

/**
 * A CASUAL ROUND'S SIDE GAME IS FINAL WITH ITS CARDS, AND THE MONEY SCREEN SAYS SO (QA finding F1, 8 Dec 2026; #1584).
 *
 * The journey: four friends play a casual round (no Close, no committee) with a closest-to-the-pin side game on the 3rd,
 * five in each. Cat is named the winner on the tee. While the cards are out the side game is not final, so nobody is shown
 * a figure for it and nobody is told to hand anything over; the moment the last card is in it is final, and the member who
 * lost opens Money and reads the handover they owe, with no "still to come" beside it.
 *
 * THE FIGURE, BY HAND from the Rules of the side game, not from the code: four in at 5 each is a pot of 20, Cat takes it,
 * so Cat is +15 and each of the other three is down their own stake of 5; settled in the fewest payments, the three
 * of them each hand Cat 5 (sum of the three nets: 0).
 *
 * WHAT THE PERSON CAN REACH. A casual round has no Prizes or Winners & money screen (`TOURNAMENT_ONLY_SCREENS`: the
 * host is sent to Score entry), and those two are the only screens that print "<round> is still to come." (`SettleHalf`'s
 * `data-still-to-come`). So the spec first says so, by pressing both addresses as the host and asserting where they land
 * and that the line is not drawn. What a casual round DOES have is Money in the player's own tab (`/me/money`), which reads
 * the same finality (`contestFinalityFor`, `moneyFor`'s `contests[].final`) for the side game's row and the settle-up. The
 * list's own sentence (F1's wrong words) is guarded by `who-pays-whom.audit.test.ts`; this spec guards what a person on a
 * casual round actually sees of the same fact, and that "still to come" is never printed beside it.
 *
 * CONTROL: with the cards nine holes in, the same side game reads "Leading", shows no amount against it and no Settle up.
 * Final only, never live.
 *
 * Fixture: one `zz-` club, four invented players, `@example.invalid`; removed in the `finally`.
 */

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const card = (through: number) => JSON.stringify(PARS.map((p, i) => (i >= through ? null : p)));
const WINNER = "Zz Pin Winner";
const ME = "Zz Pin Loser";
const OTHERS = ["Zz Pin Second", "Zz Pin Third"];

test("a casual round's side game, final with its cards, shows the handover and never 'still to come'", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const size = testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase();
  const mark = `zz-casualfinal-${size}`;
  const errors: string[] = [];
  const hostCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const memberCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const event = await prisma.event.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} fourball`,
        dates: "",
        course: `${mark} course`,
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${mark}-${Date.now()}`.slice(0, 60),
        customPars: JSON.stringify(PARS),
        customStrokeIndex: JSON.stringify(SI),
        status: "live",
        shape: "match",
        format: "stroke",
        moneyMode: "split",
      },
      select: { id: true },
    });
    const stage = await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross", closedAt: null },
      select: { id: true },
    });
    const contest = await prisma.contest.create({
      data: { eventId: event.id, stageId: stage.id, kind: "closest", name: `${mark} closest to the pin`, hole: 3, buyInCents: 500, entryMode: "opt-in" },
      select: { id: true },
    });

    const myEmail = `${mark}-me@example.invalid`;
    const me = await prisma.user.create({ data: { email: myEmail, name: ME, password: "x:unusable", emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId: event.id, name: ME, email: myEmail, role: "player" } });
    const field: Array<[string, string]> = [
      [WINNER, `${mark}-winner@example.invalid`],
      [ME, myEmail],
      [OTHERS[0], `${mark}-second@example.invalid`],
      [OTHERS[1], `${mark}-third@example.invalid`],
    ];
    const playerIds: string[] = [];
    for (const [i, [name, email]] of field.entries()) {
      const p = await prisma.player.create({
        data: { eventId: event.id, name, email, handicap: 0, status: "confirmed", seed: i + 1 },
        select: { id: true },
      });
      playerIds.push(p.id);
      await prisma.scorecard.create({
        data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: card(9), status: "approved" },
      });
      await prisma.contestEntry.create({ data: { contestId: contest.id, playerId: p.id, confirmed: true, won: name === WINNER } });
    }

    // ── The host is not offered the two screens that print "is still to come": a casual round has neither ────────
    await signInWith(hostCtx, baseURL!, club.session, event.id);
    const host = await hostCtx.newPage();
    watchPageErrors(host, errors);
    for (const path of ["/prizes", "/money"]) {
      await host.goto(`${path}?bust=${Date.now()}`);
      await host.waitForURL(/\/entry/, { timeout: 30_000 });
      await expect(host.locator("main, body").first(), `${path} on a casual round has not drawn the host's own screen`).toBeVisible();
      await expect(host.locator("[data-still-to-come]"), `${path}: a casual round drew a still-to-come line`).toHaveCount(0);
      await expect(host.getByText("The ledger", { exact: true }), `${path}: a casual round drew the organizer's ledger`).toHaveCount(0);
    }

    // ── The member who lost reads their own Money ────────────────────────────────────────────────────────────────
    await signInWith(memberCtx, baseURL!, sessionOf(me.id), event.id);
    const page = await memberCtx.newPage();
    watchPageErrors(page, errors);
    const sideGameRow = (on: Page) => on.locator("section.card", { has: on.getByText("Decided on the day", { exact: true }) });
    const open = async () => {
      await page.goto(`/me/money?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(sideGameRow(page), "the side game's card has not drawn").toBeVisible();
    };

    // CONTROL: nine holes in, the winner named but the cards are out: leading, no amount, no handover.
    await open();
    await expect(sideGameRow(page), "the side game is not marked as leading while the cards are out").toContainText(`Leading: ${WINNER}`);
    await expect(sideGameRow(page), "CONTROL: a side game with cards still out already says it was won").not.toContainText("won by");
    await expect(sideGameRow(page), "CONTROL: a live figure is shown against a side game still to be settled").not.toContainText(/\$5\.00/);
    await expect(page.getByText("Settle up", { exact: true }), "CONTROL: a handover is listed while the cards are out").toHaveCount(0);
    await expect(page.getByText(/is still to come/i), "the player's Money printed a still-to-come line").toHaveCount(0);

    // The last card goes in: every card in and a winner named is final in a casual round, with no Close pressed.
    await prisma.scorecard.updateMany({ where: { eventId: event.id, stageId: stage.id }, data: { strokes: card(18) } });
    await open();
    await expect(sideGameRow(page), "the final side game does not say who won it").toContainText(`won by ${WINNER}`);
    await expect(sideGameRow(page), "the final side game does not show the member's own stake down").toContainText(/\$5\.00/);
    const settle = page.locator("section.card", { has: page.getByText("Settle up", { exact: true }) });
    await expect(settle, "the final handover is not listed").toBeVisible();
    await expect(settle, "the handover is not 'You pay the winner'").toContainText(WINNER);
    await expect(settle, "the handover is not one stake, $5.00").toContainText("$5.00");
    await expect(page.getByText("You owe", { exact: true }), "the one number does not say the member owes").toBeVisible();
    await expect(page.getByText(/is still to come/i), "a final handover is called still to come (F1)").toHaveCount(0);
    await expect(page.locator("[data-still-to-come]"), "a final handover has a still-to-come line beside it (F1)").toHaveCount(0);

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await hostCtx.close();
    await memberCtx.close();
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
