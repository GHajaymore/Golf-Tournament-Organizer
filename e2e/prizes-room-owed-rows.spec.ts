import { test, expect, type BrowserContext, type Page } from "./coverage";
import * as rf from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { openFold } from "./console/index";
import { PrizesScreen } from "./console/prizes";
import { MoneyScreen } from "./console/money";

/**
 * THE PRIZES & SIDE GAMES ROOM: FOUR ROWS IT OWED (2 Jan 2027; behind the room's switch, `consoleUrl("/prizes", "build")`).
 *
 *   a. a pot's winner and what each player won are not shown while the round can still change, in the ROOM's look
 *      (`a-sides-money-waits-for-the-close.spec.ts` walks the same rule in today's look)
 *   b. an assistant on a finished tournament reads the figures, is offered no press the club would refuse (no way to Reopen:
 *      that is the Organizer's), and the one press she IS offered, who has paid, is taken
 *   c. "Open the pots and contests" on Winners & money: where it lands. EXPECTED TO FAIL today, see SHUT_LINES
 *   d. a refusal given while its fold is shut can still be seen. EXPECTED TO FAIL today, see SHUT_FOLD
 *
 * c and d say the wish just before the step that is wrong today (`test.fail(true, …)`), so a CONTROL that fails is still a red
 * row, and so is a row that begins to pass: take its `test.fail` line out then.
 *
 * THE FIGURES OF a, WORKED BY HAND. Gross skins, $5.00 a head, four in: the pot is $20.00. Everybody has par on every hole but
 * the first player, who has a birdie on the 1st (a 3 on a par 4). The 1st is hers outright; every other hole is tied and no
 * tied hole is ever won, so hers is the only skin and it takes the whole pot: $20.00 won, less her $5.00 stake, +$15.00.
 *
 * Every row has its own zz-marked club, invented names, `@example.invalid`, dropped in a `finally`. Service workers are
 * blocked (d holds a save). Memory: one page a row, and a second for the Organizer in b, about 300 MB.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const WALKED = ["phone", "desktop"];
/**
 * c, as it is today (read in `SkinsPotClient`, `ContestsClient` and `SectionFold`, 2 Jan 2027): the link goes to `#side-games`,
 * where each pot and "Side games" is a line that is shut unless somebody has asked to join, and no line or heading there says
 * "pots and contests". Owner: whoever builds the Winners & money room; QA grades it.
 */
const SHUT_LINES = "Winners & money's link to the pots lands on shut lines, none of them named as the link names them (found by reading, 2 Jan 2027)";
/**
 * d, as it is today (read in `SectionFold`: the body of a shut line is `hidden`, and the pot's refusal is drawn inside it, beside
 * its Save): nothing outside the fold says a Save was refused. Owner: the Prizes room; QA grades it.
 */
const SHUT_FOLD = "A pot's refusal is drawn inside its fold, so it cannot be seen while the line is shut (found by reading, 2 Jan 2027)";

type At = { page: Page; screen: PrizesScreen; club: rf.Club; eventId: string; stages: { id: string }[]; players: { id: string; name: string }[] };
type Made = Parameters<typeof rf.makeEvent>[2];

test.describe("@redesign the Prizes & side games room, the rows it owed", () => {
  const walk = (title: string, made: Made, work: (at: At) => Promise<void>) =>
    test(title, async ({ page, context, baseURL }, testInfo) => {
      test.skip(!WALKED.includes(testInfo.project.name), "walked at phone and laptop size");
      test.setTimeout(180_000);
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const mark = `zz-powed-${title.replace(/\W+/g, "").slice(0, 14).toLowerCase()}-${testInfo.project.name}`;
      await rf.dropClub(mark);
      const club = await rf.makeClub(mark, { timeZone: "UTC" });
      try {
        const { event, stages, players } = await rf.makeEvent(club, "Spring Medal", made);
        await rf.signIn(context, baseURL!, club, event.id);
        await work({ page, screen: new PrizesScreen(page), club, eventId: event.id, stages, players });
      } finally {
        await rf.dropClub(mark);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  const pot = (at: Pick<At, "eventId" | "stages" | "players">, net: boolean, inIt: number, buyInCents = 500) =>
    rf.prisma.skinsPot.create({
      data: { eventId: at.eventId, stageId: at.stages[0].id, net, scope: "full", buyInCents, entrants: { create: at.players.slice(0, inIt).map((p) => ({ playerId: p.id, confirmed: true })) } },
    });

  // ── b ────────────────────────────────────────────────────────────────────
  const FIVE: [string, number][] = [["Zz best gross", 50], ["Zz best net", 40], ["Zz second net", 30], ["Zz nearest the pin", 20], ["Zz longest drive", 10]];
  test("an assistant on a finished tournament reads the figures, is offered nothing the club would refuse, and who has paid is taken", async ({ browser, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at phone and laptop size");
    test.setTimeout(180_000);
    const mark = `zz-powed-assistant-${testInfo.project.name}`;
    const errors: string[] = [];
    await rf.dropClub(mark);
    const club = await rf.makeClub(mark, { timeZone: "UTC" });
    const opened: BrowserContext[] = [];
    try {
      const at = await rf.makeEvent(club, "Spring Medal", { status: "completed", stages: [{}], players: 4, event: { launchedAt: new Date(), moneyMode: "split" } });
      const eventId = at.event.id;
      for (const [category, amount] of FIVE) await rf.prisma.prize.create({ data: { eventId, category, amount } });
      const skins = await pot({ eventId, stages: at.stages, players: at.players }, true, 1);
      // THE ASSISTANT: a person with the role on this tournament and no seat in the club (as `console-sweep-assistant.spec.ts` makes her).
      const email = `${mark}-assistant@example.invalid`;
      const user = await rf.prisma.user.create({ data: { email, name: "Zz Marsh Assistant", password: "x:unusable", emailVerifiedAt: new Date() } });
      await rf.prisma.account.create({ data: { eventId, name: "Zz Marsh Assistant", email, role: "assistant" } });
      const phoneOf = async (session: string, who: string) => {
        const context = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
        opened.push(context);
        await rf.signInWith(context, baseURL!, session, eventId);
        const page = await context.newPage();
        watchPageErrors(page, errors, who);
        return page;
      };

      // ── CONTROL: the Organizer is shown the way out, in the place the assistant is read below ──
      const organizers = await phoneOf(club.session, "the organizer");
      const desk = new PrizesScreen(organizers);
      await desk.open(at.stages[0].id);
      await expect(desk.room().getByRole("region", { name: "Locked" }).getByRole("link", { name: "Reopen it on the dashboard" }), "CONTROL: the Organizer is not offered Reopen here").toBeVisible();
      await organizers.context().close();

      const page = await phoneOf(rf.sessionOf(user.id), "the assistant");
      const screen = new PrizesScreen(page);
      await screen.open(at.stages[0].id);

      // ── the figures she may see ──
      for (const [category, amount] of FIVE) await expect(screen.line(category), `${category}'s amount is not shown`).toContainText(String(amount));
      await expect(screen.room()).toContainText(/5 prizes, \$150/);
      await expect(screen.gameLine("Skins, net, All 18")).toContainText("$5.00 each, 1 in");

      // ── no press the club would refuse ──
      const locked = screen.room().getByRole("region", { name: "Locked" });
      await expect(locked, "she is not told whose the way out is").toContainText("Only the Organizer can reopen it on the dashboard.");
      await expect(locked.getByRole("link"), "she is offered a way out that is the Organizer's").toHaveCount(0);
      await expect(screen.lines().getByRole("spinbutton"), "an amount can be typed on a finished tournament").toHaveCount(0);
      await expect(screen.lines().getByRole("button"), "a prize has a press on a finished tournament").toHaveCount(0);
      await expect(screen.room().getByRole("button", { name: "Add a prize", exact: true })).toHaveCount(0);
      await expect(screen.room().getByRole("checkbox", { name: "One prize per player" }), "the one-prize rule can be changed on a finished tournament").toBeDisabled();
      const card = screen.skinsCard();
      await expect(card.locator("button:enabled", { hasText: /^Save$/ }), "the buy-in can be saved on a finished tournament").toHaveCount(0);

      // ── the press she is offered is taken: who has paid is never behind the lock ──
      await live(card.getByRole("button", { name: "Change", exact: true }), "the skins card");
      await card.getByRole("button", { name: "Change", exact: true }).click();
      await card.locator("label.radio", { hasText: at.players[1].name }).click();
      await card.getByRole("button", { name: "Save who paid in" }).click();
      await expect
        .poll(async () => rf.prisma.skinsEntry.count({ where: { potId: skins.id, confirmed: true } }), { timeout: 20_000, message: "the assistant was offered who has paid, and the club did not take it" })
        .toBe(2);
      await expect(card.getByRole("alert"), "the press she was offered was refused").toHaveCount(0);
      await page.reload();
      await expect(screen.gameLine("Skins, net, All 18"), "who had paid is not there after a reload").toContainText("$5.00 each, 2 in", { timeout: 20_000 });
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      for (const context of opened) await context.close().catch(() => {});
      await rf.dropClub(mark);
    }
  });

  // ── a ────────────────────────────────────────────────────────────────────
  walk("a pot's winner waits for the round, in the room's look", { status: "live", stages: [{ scoringBasis: "gross" }], players: 4, event: { launchedAt: new Date(), moneyMode: "split" } }, async ({ screen, ...at }) => {
    // Read from the fixture, never assumed: the 1st is a par 4.
    expect(rf.CARD_PARS[0], "the fixture's course is not the one the figures were worked on").toBe(4);
    const birdieOnTheFirst = rf.CARD_PARS.map((par, i) => (i === 0 ? par - 1 : par));
    const [winner, ...rest] = at.players;
    const card = (playerId: string, strokes: number[]) =>
      rf.prisma.scorecard.create({ data: { eventId: at.eventId, stageId: at.stages[0].id, playerId, strokes: JSON.stringify(strokes), status: "entered" } });
    await pot(at, false, 4);
    await card(winner.id, birdieOnTheFirst);
    await card(rest[0].id, rf.CARD_PARS);
    await card(rest[1].id, rf.CARD_PARS);

    // ── three cards in, one to come: the round can still change ──
    await screen.open(at.stages[0].id);
    const skins = screen.skinsCard();
    await expect(skins, "the pot does not say it is provisional with a card to come").toContainText("Provisional", { timeout: 20_000 });
    await expect(skins).toContainText("What each player won shows once the pot is final.");
    await expect(skins.getByRole("row", { name: new RegExp(winner.name) }), "CONTROL: the pot's table does not name the one who is ahead").toBeVisible();
    await expect(skins.getByRole("columnheader", { name: /^Won/ }), "what each player won is shown while a card is still to come").toHaveCount(0);
    await expect(skins.locator("[data-net]"), "a player's winnings are shown while a card is still to come").toHaveCount(0);
    await expect(skins, "an amount won is shown while a card is still to come").not.toContainText(/\+\s?\$?15\.00/);

    // ── CONTROL: the last card in and the round closed, the same card says who won what ──
    await card(rest[2].id, rf.CARD_PARS);
    await rf.prisma.stage.update({ where: { id: at.stages[0].id }, data: { closedAt: new Date() } });
    await screen.open(at.stages[0].id);
    await expect(skins.getByRole("columnheader", { name: /^Won/ }), "CONTROL: a closed round's pot does not show what each player won, so the check above read nothing").toBeVisible({ timeout: 20_000 });
    const hers = skins.getByRole("row", { name: new RegExp(winner.name) });
    await expect(hers, "the one skin does not take the whole $20.00 pot").toContainText("20.00");
    await expect(hers, "she is not $15.00 up: $20.00 won, less her $5.00").toContainText(/\+\$?15\.00/);
    await expect(skins, "a closed round's pot is still provisional").not.toContainText("Provisional");
  });

  // ── c ────────────────────────────────────────────────────────────────────
  walk("Winners & money's link to the pots lands on a line that is open, or is the one named", { status: "live", stages: [{}], players: 4, event: { launchedAt: new Date(), moneyMode: "split" } }, async ({ page, screen, ...at }) => {
    await pot(at, false, 2);
    const money = new MoneyScreen(page);
    await money.open(at.stages[0].id);
    const link = page.getByRole("region", { name: "Pots and contests" }).getByRole("link", { name: "Open the pots and contests" });
    await expect(link, "CONTROL: Winners & money has no link to the pots").toBeVisible();
    await live(link, "Open the pots and contests");
    await link.click();

    // CONTROL: the press came here, to the games of Prizes & side games.
    await expect(screen.room(), "CONTROL: the link did not open Prizes & side games in the room's look").toBeVisible({ timeout: 30_000 });
    const line = screen.gameLine("Skins, gross, All 18");
    await expect(line, "CONTROL: the pot has no line where the link landed").toContainText("$5.00 each, 2 in", { timeout: 20_000 });
    await expect(line).toHaveAttribute("data-fold-ready", "true");
    expect(new URL(page.url()).hash, "CONTROL: the link did not name the games").toMatch(/^#side-games/);
    // Written down, not judged: how far down the screen the games stood when she arrived.
    const top = await page.locator("#side-games").evaluate((el) => Math.round(el.getBoundingClientRect().top));
    test.info().annotations.push({ type: "tries", description: `Open the pots and contests: she landed with the games ${top} px down a screen ${page.viewportSize()?.height ?? 0} px high` });

    // What it does today is written in SHUT_LINES. The wish: a line there is open, or one is plainly what the link named.
    const named = await page.locator("#side-games").getByText(/pots and contests/i).count();
    test.fail(named === 0, SHUT_LINES);
    if (named === 0) await expect(line, "she asked for the pots and was shown shut lines, none of them called that").toHaveAttribute("aria-expanded", "true", { timeout: 5_000 });
  });

  // ── d ────────────────────────────────────────────────────────────────────
  walk("a pot's refusal given while its line is shut can still be seen", { stages: [{}], players: 4 }, async ({ page, screen, ...at }) => {
    const net = await pot(at, true, 2);
    await screen.open(at.stages[0].id, { folds: "as they arrive" });
    const line = screen.gameLine("Skins, net, All 18");
    await expect(line).toContainText("$5.00 each, 2 in");
    await openFold(line);
    const fold = page.locator("#skins-net-full");
    const box = fold.getByLabel(/^Buy-in \(/);
    await live(box, "the buy-in");
    await box.fill("6.00");

    // ── her Save is held on its way, and she shuts the line ──
    let saves = 0;
    let letGo = () => {};
    const held = new Promise<void>((done) => (letGo = done));
    await page.route("**/prizes**", async (route) => {
      const sent = route.request();
      if (sent.method() === "POST" && sent.headers()["next-action"]) {
        saves++;
        await held;
      }
      await route.fallback();
    });
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"], { timeout: 60_000 });
    await fold.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saves, { timeout: 20_000, message: "CONTROL: Save sent nothing to the club" }).toBe(1);
    await line.click();
    await expect(line, "CONTROL: the line did not shut").toHaveAttribute("aria-expanded", "false");

    // ── another desk sets $7.00 before hers arrives, so the club refuses hers ──
    await rf.prisma.skinsPot.update({ where: { id: net.id }, data: { buyInCents: 700 } });
    letGo();
    await (await answered).finished();
    await expect(fold, "CONTROL: the club's refusal never reached the pot's card").toContainText("Changed to $7.00 on another screen. You typed $6.00: type it again to replace it.", { timeout: 20_000 });
    expect((await rf.prisma.skinsPot.findUniqueOrThrow({ where: { id: net.id } })).buyInCents, "CONTROL: her figure was stored over the other desk's").toBe(700);
    await expect(line, "CONTROL: the line opened by itself under her").toHaveAttribute("aria-expanded", "false");

    // What it does today is written in SHUT_FOLD. The wish: the refusal can be read with the line shut.
    test.fail(true, SHUT_FOLD);
    await expect(screen.room().getByText(/Changed to \$7\.00 on another screen/).locator("visible=true").first(), "her Save was refused and nothing on the screen says so: the line reads as if it had been taken").toBeVisible({ timeout: 5_000 });
  });
});
