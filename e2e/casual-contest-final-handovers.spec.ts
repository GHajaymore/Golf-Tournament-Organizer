import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, sessionOf, signInWith } from "./rounds-fixture";

/**
 * A CASUAL ROUND'S SIDE GAME IS FINAL WITH ITS CARDS, AND THE LOSER'S MONEY SHOWS THE HANDOVER (the casual close, #1584, 8 Dec 2026).
 *
 * This spec guards the casual close only. QA's finding F1 (the list's "still to come" sentence) was data only, never on a screen a
 * person reaches; it is guarded by `who-pays-whom.audit.test.ts` and `domain/__tests__/who-pays-whom.test.ts`, not here.
 *
 * The journey: four friends play a casual round (no Close, no committee) with a closest-to-the-pin side game on the 3rd,
 * five in each. Cat is named the winner on the tee. While the cards are out the side game is not final, so nobody is shown
 * a figure for it and nobody is told to hand anything over; the moment the last card is in it is final, and the member who
 * lost opens Money and reads the handover they owe.
 *
 * THE FIGURE, BY HAND from the Rules of the side game, not from the code: four in at 5 each is a pot of 20, Cat takes it,
 * so Cat is +15 and each of the other three is down their own stake of 5; settled in the fewest payments, the three
 * of them each hand Cat 5 (sum of the three nets: 0).
 *
 * WHAT THE PERSON CAN REACH. A casual round has no Prizes screen: `TOURNAMENT_ONLY_SCREENS` lists `prizes`, and
 * `requireScreen` sends the host to Score entry (`/entry`); `/money` calls `requireScreen("prizes")` itself, so it lands on
 * `/entry` the same way. On a casual round `/entry` draws `CasualRoundScreen`, whose heading is "The round" (not
 * "Score entry", the tournament screen's). So the spec first presses both addresses as the host and asserts where they land. What a casual round
 * DOES have is Money in the player's own tab (`/me/money`), which reads the finality (`contestFinalityFor`, `moneyFor`'s
 * `contests[].final`) for the side game's row and the settle-up. The round shares costs (`moneyMode: "split"`), so Money
 * leads with the one number and Settle up, and the side game's card ("Decided on the day") is under the one "More: Side
 * games …" extender, closed on every visit: the member taps it, as a person would, before reading the row.
 *
 * CONTROL: with the cards nine holes in, the same side game reads "Leading", shows no winnings against it and no Settle up.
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

test("a casual round's side game, final with its cards, shows the loser's Money the handover", async ({ browser, baseURL }, testInfo) => {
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
      await host.waitForURL((u) => u.pathname === "/entry", { timeout: 30_000 });
      await expect(host.getByRole("heading", { level: 1, name: "The round", exact: true }), `${path} on a casual round did not land on the round's own screen, drawn`).toBeVisible({ timeout: 30_000 });
    }

    // ── The member who lost reads their own Money ────────────────────────────────────────────────────────────────
    await signInWith(memberCtx, baseURL!, sessionOf(me.id), event.id);
    const page = await memberCtx.newPage();
    watchPageErrors(page, errors);
    const sideGameRow = (on: Page) => on.locator("section.card", { has: on.getByText("Decided on the day", { exact: true }) });
    const open = async () => {
      await page.goto(`/me/money?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible({ timeout: 30_000 });
      // A split round's Money leads with the one number and the handovers; the side game's card sits under the screen's
      // ONE extender (MoneyClient's "More: Side games …", Ajay 2026-10-06), closed on every visit. The member taps it.
      const more = page.locator("summary", { hasText: /^More:/ });
      await expect(more, "Money's extender does not name the side games it holds").toContainText("Side games");
      await more.click();
      await expect(sideGameRow(page), "the side game's card has not drawn under More").toBeVisible();
    };

    // CONTROL: nine holes in, the winner named but the cards are out: leading, no winnings, no handover.
    await open();
    await expect(sideGameRow(page), "the side game is not marked as leading while the cards are out").toContainText(`Leading: ${WINNER}`);
    await expect(sideGameRow(page), "CONTROL: a side game with cards still out already says it was won").not.toContainText("won by");
    await expect(sideGameRow(page), "CONTROL: a live figure is shown against a side game still to be settled").not.toContainText(/\$5\.00/);
    await expect(page.getByText("Settle up", { exact: true }), "CONTROL: a handover is listed while the cards are out").toHaveCount(0);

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

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await hostCtx.close();
    await memberCtx.close();
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
