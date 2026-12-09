import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, sessionOf, signInWith } from "./rounds-fixture";

/**
 * A PLAYER OF A CLUB'S DEFAULT EVENT READS THEIR OWN MONEY, AND NOBODY ELSE'S (golf money Phase 1, PR 2; ruling R9).
 *
 * The journey: a member plays a club medal with a skins pot ("Costs handled outside the app", the club's default), the
 * committee closes the round, and the member opens Money on their phone. Just before: the round was scored and closed.
 * Just after: the organizers settle the pot as the club does. What this pins is what the member is SENT: their own
 * figure for the round and the outing, and no other member's money row anywhere in the page, its payload included
 * (`whoPaysWhom` cuts it on the server; `RoundMoney` used to be handed every player's net and drew it under a tap).
 *
 * NAMES ARE NOT MONEY. R9 is about figures: the same page sends the whole field's names to "Start a side game" (the
 * people you might bet with, the names any member reads on the Board), so "no other name in the page" is not the rule
 * and was red on CI (#1580, all three sizes) for that list alone, after every own-figure check had passed. The check is
 * the shape a money row is sent in, `{ playerId, name, netCents }` (`standing`, `outingStanding`, the ledger's
 * `standing`), as the flight payload writes it: a name followed by its `netCents`, quotes escaped or not.
 *
 * THE FIGURE, BY HAND: three in a 10 skins pot, 30 in it. The winner birdies all eighteen holes and the other two par
 * every one, so the winner takes every skin: +20, and each of the other two is down one stake, 10.
 *
 * THE CONTROL: the same event switched to "Split shared costs", where the group chose a shared book: the winner's name is
 * in the page, so the check that it is absent can see a name when one is sent.
 *
 * Fixture: one `zz-` club, three players named for nobody, `@example.invalid`; removed in the `finally`.
 */

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const WINNER = "Zz Skins Winner";
const THIRD = "Zz Skins Third";
const ME = "Zz Money Reader";
/** A money row naming somebody, as it is sent: `"name":"<who>","netCents"` in the HTML or `\"name\":\"<who>\",\"netCents\"` in the flight payload. */
const MONEY_ROW_OF: Record<string, RegExp> = {
  [WINNER]: /Zz Skins Winner\\*",\\*"netCents/,
  [THIRD]: /Zz Skins Third\\*",\\*"netCents/,
};

test("a player of a club's default event is sent their own money and no other player's", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const size = testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase();
  const mark = `zz-mymoney-${size}`;
  const errors: string[] = [];
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const event = await prisma.event.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} medal`,
        dates: "",
        course: `${mark} course`,
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${mark}-${Date.now()}`.slice(0, 60),
        customPars: JSON.stringify(PARS),
        customStrokeIndex: JSON.stringify(SI),
        status: "live",
        shape: "single",
        format: "stroke",
        moneyMode: "none",
      },
      select: { id: true },
    });
    const stage = await prisma.stage.create({
      data: {
        eventId: event.id,
        position: 0,
        type: "Stroke Play Round",
        format: "Individual Stroke Play",
        holes: 18,
        scoringBasis: "gross",
        closedAt: new Date(),
      },
      select: { id: true },
    });
    const pot = await prisma.skinsPot.create({ data: { eventId: event.id, stageId: stage.id, buyInCents: 1000, net: false } });

    const myEmail = `${mark}-me@example.invalid`;
    const me = await prisma.user.create({ data: { email: myEmail, name: ME, password: "x:unusable", emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId: event.id, name: ME, email: myEmail, role: "player" } });
    const field: Array<[string, string, boolean]> = [
      [WINNER, `${mark}-winner@example.invalid`, true],
      [ME, myEmail, false],
      [THIRD, `${mark}-third@example.invalid`, false],
    ];
    for (const [i, [name, email, birdies]] of field.entries()) {
      const p = await prisma.player.create({
        data: { eventId: event.id, name, email, handicap: 0, status: "confirmed", seed: i + 1 },
        select: { id: true },
      });
      await prisma.scorecard.create({
        data: { eventId: event.id, stageId: stage.id, playerId: p.id, strokes: JSON.stringify(PARS.map((par) => (birdies ? par - 1 : par))), status: "approved" },
      });
      await prisma.skinsEntry.create({ data: { potId: pot.id, playerId: p.id, confirmed: true } });
    }

    await signInWith(ctx, baseURL!, sessionOf(me.id), event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors);

    const open = async (on: Page, ready: Locator) => {
      await on.goto(`/me/money?bust=${Date.now()}`);
      await expect(on.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(ready, "the pots card has not drawn").toBeVisible();
    };
    const pots = page.locator("section.card", { has: page.getByText("The pots", { exact: true }) });

    // ── The club's default: my own figure, the round as one plain line, and nobody else's name in the page ────
    await open(page, pots);
    await expect(pots, "my outing figure is not on my money screen").toContainText(/You(’|')re down/);
    const myRound = pots.locator("[data-own-round]");
    await expect(myRound, "the closed round is not drawn as my own line").toHaveCount(1);
    await expect(myRound, "my round figure is not one stake down").toContainText("$10.00");
    await expect(pots.locator("button"), "a round still offers a list of everybody to open").toHaveCount(0);
    await expect(pots, "another member's name is drawn on my pots card").not.toContainText(WINNER);
    await expect(pots, "another member's name is drawn on my pots card").not.toContainText(THIRD);
    const sent = await page.content();
    expect(sent, "another member's money row was sent to my phone").not.toMatch(MONEY_ROW_OF[WINNER]);
    expect(sent, "another member's money row was sent to my phone").not.toMatch(MONEY_ROW_OF[THIRD]);

    // ── CONTROL: the same event on a shared book sends the whole list, so the check above can see a money row ────
    await prisma.event.update({ where: { id: event.id }, data: { moneyMode: "split" } });
    await open(page, page.getByRole("heading", { level: 1, name: "Money", exact: true }));
    await expect
      .poll(async () => MONEY_ROW_OF[WINNER].test(await page.content()), { message: "CONTROL: a Split event's list never sent the winner's money row" })
      .toBe(true);

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await ctx.close();
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
