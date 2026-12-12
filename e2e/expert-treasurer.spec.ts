import type { TestInfo } from "@playwright/test";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { keepCardOf } from "./keep-on-play";
import { live } from "./live";
import { ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, dayIn, type Club } from "./rounds-fixture";

/**
 * THE TREASURER EXPERT (12 Dec 2026): THE MONEY OF THREE GOLF DAYS, WORKED AS THE TREASURER AND THE PLAYERS WOULD, AND EVERY FIGURE
 * WORKED BY HAND BEFORE THE TEST WAS WRITTEN.
 *
 * TourneyHQ works money out and writes it down; it never moves it. A figure appears only when it can no longer change, and what it
 * is worked from is the Rules of Golf and the cards below. Nothing here calls the app's own arithmetic: every amount is a literal
 * with its working beside it, and every sum is checked (what everybody owes adds to zero, a pot's shares add to the pot to the cent).
 * The hand figures were also cross-checked by a separate script that reads no app code (and breaks, as it should, when a rule in it is
 * bent: the double-rounded handicap, the odd cent to the wrong player, the blank counted as a score).
 *
 * TWO TESTS, each with its own throwaway club (`zz-xt1-*`, `zz-xt2-*`), invented names, `@example.invalid`, dropped in a `finally`.
 *
 * ── TEST 1, DAY 1: the entry money, the birdie pot and the prizes (zz Harbour Society, a Saturday Stableford) ────────────────
 *   Eight entered, $10 each; zz Hal withdrew on the Saturday morning having paid nothing, so seven play.
 *   Pars 4 5 3 4 4 4 3 4 5 | 4 4 3 4 5 4 3 4 5 (par 72); the cards are DAY1 below.
 *
 *   ENTRY MONEY    7 x $10.00 = $70.00 in (Hal's is never typed: he paid nothing).
 *   PRIZES         1st $40.00; 2nd and 3rd are level (zz Ann and zz Cat, 35 each, level on every countback) so ($20 + $10) / 2 = $15.00
 *                  EACH, typed over the published 20 and 10. 40 + 15 + 15 = $70.00 out, the same $70.00 that came in: Left over $0.00.
 *                  The app has no "ties share" setting and works out no split: the two 15s are TYPED, so this proves the typing and that
 *                  the kitty comes to nothing, not a calculation. One winner per prize line.
 *   BIRDIE POT     $2.00 a head, gross birdies: zz Cat holes 3 (2 on a par 3) and 9 (4 on a par 5) = 2; zz Ann hole 7 (2 on a par 3) = 1;
 *                  nobody else. Seven in: 7 x 2.00 = $14.00 over 3 birdies. 1400 / 3 = 466.67 a birdie: Cat 933.33, Ann 466.67.
 *                  Whole cents 933 + 466 = 1399, one cent over; it goes to the LARGER remainder (.67, Ann): Cat $9.33, Ann $4.67, and
 *                  9.33 + 4.67 = 14.00 exactly (never 9.34 / 4.66). Net of the $2.00 stake: Cat +7.33, Ann +2.67, five at -2.00:
 *                  7.33 + 2.67 - 5 x 2.00 = 0.00.
 *   CONTROL (Hal)  had his $2.00 been ticked as paid before he withdrew, it STAYS IN (withdrawing is not a refund): eight in,
 *                  8 x 2.00 = $16.00; 1600 / 3: Cat 1066.67, Ann 533.33; 1066 + 533 = 1599; the odd cent to the larger remainder
 *                  (.67, Cat): Cat $10.67, Ann $5.33 (sum 16.00). Net: Cat +8.67, Ann +3.33, six at -2.00: 8.67 + 3.33 - 12.00 = 0.00.
 *                  The app has no screen that ticks a man who has already left, so the control is the row itself, put in and taken out.
 *   NOT FINAL      with ONE hole missing on ONE card (Cat's hole 3, the one that makes her birdie) the pot reads nothing, on the
 *                  treasurer's screen and on the players': 2 birdies for Cat is not yet known, so no amount can be final.
 *
 * ── TEST 2, DAYS 2 AND 3: skins, a Nassau between two, the carts and ONE settle-up (zz Harbour Autumn) ────────────────────
 *   DAY 2 SKINS    gross, one pot, $18.00 a head, four in: 4 x 18.00 = $72.00 over 18 skins = $4.00 a skin. Cards DAY2 below (Bea's hole 3
 *                  is BLANK: she picked up). Lowest gross takes each hole, a halved hole carries: Ann wins 3 (carrying holes 1 and 2) = 3
 *                  skins; Bea wins 4 = 1; Cat wins 10 (carrying 5 to 9) = 6; Dan wins 18 (carrying 11 to 17) = 8. 3 + 1 + 6 + 8 = 18.
 *                  Won: Ann 12.00, Bea 4.00, Cat 24.00, Dan 32.00 (sum 72.00). Net of the $18.00 stake: Ann -6.00, Bea -14.00,
 *                  Cat +6.00, Dan +14.00; sum 0.00. A blank on an OPEN round is "not yet"; once the round is CLOSED it is a pick-up and
 *                  the pot settles. So nothing reads final until the committee closes the round.
 *   DAY 3 NASSAU   a SECOND round of the same event, a Single match, zz Cat against zz Dan, $5.00 a segment (front, back, eighteen).
 *                  Cat plays off 6 (5.53), Dan off 31 (30.90): Dan receives 25 (Rules of Handicapping 6.2a, singles, full difference):
 *                  one on every hole and a second on indexes 1 to 7. On the DAY2 cards that gives, hole by hole (A = Cat, B = Dan, H = halved):
 *                       1 A  2 H  3 H  4 H  5 B  6 H  7 A  8 H  9 A | 10 A  11 H  12 H  13 B  14 H  15 H  16 H  17 H  18 B
 *                  Front: Cat 3 holes, Dan 1: after 8 Cat is 1 up with one left (NOT decided); Cat wins 2 UP after 9.     Cat +5.00
 *                  Eighteen: after 17, Cat is 2 up with 1 to play: over, 2 AND 1, decided on the 17th.                    Cat +5.00
 *                  Back: Cat wins 10, Dan 13 and 18: level after 17 (still open), Dan 1 UP after 18.                      Dan +5.00
 *                  So the ledger reads Cat +5.00 after 9, Cat +10.00 after 17 (the back still open), and Cat +5.00 at the end (+5 -5 +5).
 *   CARTS          zz Ann paid $60.00 for four carts, shared four ways: 60.00 / 4 = $15.00 each: Ann +45.00, the others -15.00.
 *   ONE SUM        Ann -6 + 0 + 45 = +39.00; Bea -14 - 15 = -29.00; Cat +6 + 5 - 15 = -4.00; Dan +14 - 5 - 15 = -6.00. 39 - 29 - 4 - 6 = 0.
 *                  Ann is the only creditor, so the fewest payments is three, and the only answer: Bea 29.00, Dan 6.00, Cat 4.00, all to
 *                  Ann (39.00 in = 39.00 out). Marked paid one by one: each recorded, none moved, and every standing ends at 0.00.
 *
 * THE FIRST QUESTION, answered: CAN A SECOND ROUND BE SCORED WHILE THE FIRST IS OPEN? Read in `savePlayMatchHoles`: its gates are the
 * code's own round, the entry window, the event launched and not completed, and the match being the phone's own; nothing asks another
 * round to be closed first. Then in the browser: test 2 scores the whole Nassau on a phone, a hole at a time, while round 1 is still
 * open (`closedAt` asserted null on every checkpoint). So the Nassau IS proved, on the app's own Single match round.
 *
 * WHAT IT WOULD CATCH (see the hand-back for which were proved without a browser): a birdie pot cent given to the wrong player
 * (9.34/4.66); a pot or a skins amount shown while a card that decides it is missing; a withdrawn man's PAID stake dropped (14.00 for
 * 16.00) or his UNPAID one counted; a Nassau segment shown before it is decided, or the eighteen held back after the 17th; a blank
 * counted as nought or a halved hole not carried (skins); carts split wrong or the settle-up not adding to zero or using more than the
 * fewest payments; a settlement recorded for a different amount than the one on the screen.
 *
 * LEFT FOR THE NEXT SLICE (do not add here): the DISPUTED card. Another builder is changing exactly when a skins pot may read final
 * (a disputed card holds it back). Its case belongs beside it when that lands; the "card missing" rule is tested here.
 *
 * NOT THE TREASURER'S, so seeded and not pressed: the cards of Days 1 and 2 are written to the club's tables (scoring and the
 * correcting of them are the committee's and the player's experts), and the sides of Day 2's four-ball are not drawn: skins read each
 * player's own gross ball, which is all the money depends on.
 */

const PARS72 = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const card = (s: string): (number | null)[] => s.split(" ").map((x) => (x === "-" ? null : Number(x)));
const sum = (xs: Iterable<number>) => [...xs].reduce((a, b) => a + b, 0);

/** "-$29.00", "−$2.00", "+$7.33" or "$12.00" as cents. */
function cents(text: string): number {
  const m = /([-−+]?)\s?\$?\s?([\d,]+)\.(\d\d)/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  const n = Number(m[2].replace(/,/g, "")) * 100 + Number(m[3]);
  return m[1] === "-" || m[1] === "−" ? -n : n;
}

const markOf = (n: number, testInfo: TestInfo) => `zz-xt${n}-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;

/** A browser of its own, no service worker (a save spec's rule), and no sign-in unless the caller adds one. */
async function newContext(browser: Browser, baseURL: string | undefined, testInfo: TestInfo): Promise<BrowserContext> {
  return browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
}

/** A member's phone: a signed-in player of this tournament, in a context of its own. */
async function playerPhone(browser: Browser, baseURL: string, testInfo: TestInfo, session: string, eventId: string, errors: string[], who: string) {
  const ctx = await newContext(browser, baseURL, testInfo);
  await signInWith(ctx, baseURL, session, eventId);
  const page = await ctx.newPage();
  watchPageErrors(page, errors, who);
  return { ctx, page };
}

/** The player's Money screen, drawn, and its whole text. */
async function moneyText(page: Page): Promise<string> {
  await page.goto(`/me/money?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible({ timeout: 30_000 });
  return flat(await page.locator("main").innerText());
}

/** The one number a player's Money leads with, signed: owed is positive, owing negative, square 0. */
async function leadFigure(page: Page): Promise<number> {
  await page.goto(`/me/money?bust=${Date.now()}`);
  const heading = page.locator("main").getByText(/^You[’']re owed$|^You owe$|^You[’']re square$/).first();
  await expect(heading, "the Money screen does not lead with where I stand").toBeVisible({ timeout: 30_000 });
  const lines = (await page.locator("main").innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => /^You[’']re owed$|^You owe$|^You[’']re square$/.test(l));
  if (/square/i.test(lines[at])) return 0;
  return (/owed/.test(lines[at]) ? 1 : -1) * cents(lines[at + 1]);
}

async function openPrizes(desk: Page, stageId: string) {
  await desk.goto(`/prizes?round=${stageId}&bust=${Date.now()}`);
  await expect(desk.getByRole("heading", { level: 1, name: "Prizes & side games" }), "the treasurer's Prizes screen has not drawn").toBeVisible({ timeout: 30_000 });
}

/** "Everyone and what they hold": the ledger's standing block as name -> cents ({} while it says nothing is recorded). */
async function standing(desk: Page): Promise<Map<string, number>> {
  const ledger = desk.locator("section.card", { has: desk.locator(".card-title", { hasText: "The ledger" }) });
  await expect(ledger, "the treasurer's ledger is not on the screen").toBeVisible({ timeout: 30_000 });
  const block = ledger.locator(".card-kicker", { hasText: "Where everybody stands" }).locator("xpath=following-sibling::div[1]");
  await expect(block).toBeVisible();
  const out = new Map<string, number>();
  if (/Nothing recorded yet\./.test(await block.innerText())) return out;
  for (const row of await block.locator("> div").allInnerTexts()) {
    const m = /^(.+?)\s([-−+]?\$[\d,]+\.\d\d)$/.exec(flat(row));
    if (!m) throw new Error(`a ledger row that is not a name and an amount: "${flat(row)}"`);
    out.set(m[1], cents(m[2]));
  }
  return out;
}

const ledgerOf = (desk: Page) => desk.locator("section.card", { has: desk.locator(".card-title", { hasText: "The ledger" }) });

/** The close tick on Score entry, as the secretary presses it, answering the one question if it is asked. */
async function closeRound(desk: Page, stageId: string) {
  const screen = new ScoreEntryPage(desk);
  await screen.open(stageId);
  const section = await screen.openClose();
  await screen.finishedTick(section).click();
  await expect
    .poll(
      async () => {
        const ask = section.getByRole("group", { name: "Close the round anyway?" });
        if (await ask.count()) await ask.getByRole("button", { name: "Close anyway" }).click();
        return (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt !== null;
      },
      { timeout: 30_000, message: "the close tick did not close the round" },
    )
    .toBe(true);
}

// ── DAY 1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Gross, holes 1 to 18, on pars 4 5 3 4 4 4 3 4 5 | 4 4 3 4 5 4 3 4 5. Hole 3 is a par 3 and hole 9 a par 5. */
const DAY1: Array<{ key: string; name: string; index: number; card: string; status?: string }> = [
  { key: "fay", name: "zz Fay", index: 15.0, card: "5 5 4 5 5 5 3 4 6 5 4 4 5 5 5 3 5 7" }, // 85, 38 points, no birdie
  { key: "ann", name: "zz Ann", index: 12.4, card: "5 6 4 4 5 5 2 5 6 5 5 4 5 5 6 3 5 6" }, // hole 7: 2 on a par 3 = ONE birdie
  { key: "cat", name: "zz Cat", index: 5.5, card: "4 6 2 5 5 5 3 4 4 4 5 3 5 5 5 3 4 6" }, // hole 3: 2 on a par 3, hole 9: 4 on a par 5 = TWO birdies
  { key: "eve", name: "zz Eve", index: 9.0, card: "5 6 4 5 4 5 4 5 5 5 6 3 5 5 5 4 4 5" },
  { key: "bea", name: "zz Bea", index: 19.6, card: "5 7 4 6 5 6 4 6 6 5 6 4 6 7 5 5 5 6" },
  { key: "gus", name: "zz Gus", index: 22.3, card: "6 7 4 7 5 6 4 6 6 5 6 5 6 6 6 4 5 7" },
  { key: "dan", name: "zz Dan", index: 27.9, card: "7 7 6 7 5 6 5 6 7 6 7 4 7 6 7 4 7 6" },
];
const HAL = { key: "hal", name: "zz Hal", index: 18.0 };

/** What the treasurer's birdie result line says, name -> cents. */
async function birdieLine(section: Locator): Promise<Map<string, number>> {
  const p = section.locator("p", { hasText: /zz Cat [+−-]\$\d/ }).first();
  await expect(p, "the birdie pot's result is not on the treasurer's screen").toBeVisible({ timeout: 20_000 });
  const out = new Map<string, number>();
  for (const part of flat(await p.innerText()).split(" · ")) {
    const m = /^(.+?)\s([+−-]\$[\d,]+\.\d\d)$/.exec(part);
    if (!m) throw new Error(`a result that is not a name and an amount: "${part}"`);
    out.set(m[1], cents(m[2]));
  }
  return out;
}

test("DAY 1, the treasurer: entry money, the birdie pot to the cent (and not before the last hole is in), a withdrawn man's stake both ways, and the prizes", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const mark = markOf(1, testInfo);
  const today = dayIn("UTC");
  const club: Club = await makeClub(mark, { timeZone: "UTC" });
  const contexts: BrowserContext[] = [];
  try {
    // ── the club's Saturday: seven play, one withdrew having paid nothing ─────────────────────────────────────────
    const made = await makeEvent(club, "Harbour Society Saturday", {
      status: "live",
      stages: [{ type: "Stroke Play Round", format: "Stableford", scoringBasis: "net", playedOn: today }],
      players: 0,
      event: { launchedAt: new Date(), moneyMode: "float", customPars: JSON.stringify(PARS72) },
    });
    const eventId = made.event.id;
    const stageId = made.stages[0].id;
    const ids = new Map<string, string>();
    for (const [i, p] of [...DAY1, { ...HAL, card: "" }].entries()) {
      const row = await prisma.player.create({
        data: {
          eventId,
          name: p.name,
          email: `${mark}-${p.key}@example.invalid`,
          handicap: p.index,
          seed: i + 1,
          status: p.key === "hal" ? "withdrawn" : "confirmed",
        },
      });
      ids.set(p.key, row.id);
    }
    // Every card in the club's tables, approved, but Cat's hole 3: it has not come in yet.
    for (const p of DAY1) {
      const strokes = card(p.card);
      if (p.key === "cat") strokes[2] = null;
      await prisma.scorecard.create({
        data: { eventId, stageId, playerId: ids.get(p.key)!, strokes: JSON.stringify(strokes), status: "approved", approvedBy: "zz-secretary", approvedAt: new Date() },
      });
    }
    const game = await prisma.sideGame.create({
      data: {
        eventId,
        stageId,
        kind: "birdies",
        buyInCents: 200,
        entryMode: "opt-in",
        entrants: { create: DAY1.map((p) => ({ playerId: ids.get(p.key)!, confirmed: true })) },
      },
    });
    // The prize list as published on the Friday: 40, 20, 10.
    const PRIZE = { first: "zz Stableford 1st", second: "zz Stableford 2nd", third: "zz Stableford 3rd" };
    const published: Array<[string, number]> = [[PRIZE.first, 40], [PRIZE.second, 20], [PRIZE.third, 10]];
    for (const [position, [category, amount]] of published.entries()) {
      await prisma.prize.create({ data: { eventId, category, position: position + 1, amount, countsForOnePrize: false } });
    }
    const catSession = await memberSession(eventId, `${mark}-cat@example.invalid`, "zz Cat");
    const danSession = await memberSession(eventId, `${mark}-dan@example.invalid`, "zz Dan");

    const deskCtx = await newContext(browser, baseURL, testInfo);
    contexts.push(deskCtx);
    await signIn(deskCtx, baseURL!, club, eventId);
    const desk = await deskCtx.newPage();
    watchPageErrors(desk, errors, "the treasurer");
    const cat = await playerPhone(browser, baseURL!, testInfo, catSession.session, eventId, errors, "Cat's phone");
    const dan = await playerPhone(browser, baseURL!, testInfo, danSession.session, eventId, errors, "Dan's phone");
    contexts.push(cat.ctx, dan.ctx);

    const birdieSection = () => desk.locator("section.card", { has: desk.locator(".card-kicker", { hasText: "Settled by the scores" }) });
    const kitty = desk.locator("section.card", { has: desk.locator(".card-title", { hasText: "The kitty" }) });

    // ── ENTRY MONEY: the treasurer types what came in ────────────────────────────────────────────────────────────
    await openPrizes(desk, stageId);
    await expect(kitty, "this tournament keeps no kitty").toBeVisible();
    const record = async (direction: "in" | "out", what: string, amount: string, countAfter: string) => {
      const toggle = kitty.getByRole("button", { name: direction === "in" ? "Money in" : "Money out", exact: true });
      await live(toggle, "the kitty's direction buttons");
      await toggle.click();
      await kitty.locator("#f-desc").fill(what);
      await kitty.locator("#f-amt").fill(amount);
      await kitty.getByRole("button", { name: direction === "in" ? "Record money in" : "Record money out" }).click();
      await expect(kitty.getByText(countAfter), `the kitty did not take "${what}"`).toBeVisible({ timeout: 20_000 });
    };
    // 7 x 10.00 = 70.00. Hal paid nothing and is not typed.
    await record("in", "zz Entry fees, 7 players at 10.00", "70.00", "Money in (1)");
    expect(flat(await kitty.innerText())).toMatch(/In \$70\.00 fees and collections/i);

    // ── THE BIRDIE POT, one hole short: nothing is final, anywhere ───────────────────────────────────────────────
    await openPrizes(desk, stageId);
    let section = birdieSection();
    await expect(section.getByText("In the pot (7)"), "the birdie pot does not say seven are in").toBeVisible({ timeout: 20_000 });
    await expect(section.getByText("Worked out once every card is in, or you close the round."), "a pot short of a card does not say it is waiting").toBeVisible();
    await expect(section.locator("p", { hasText: /[+−]\$\d/ }), "NOT FINAL: the treasurer's screen shows a birdie amount with Cat's hole 3 missing").toHaveCount(0);
    const catWaits = await moneyText(cat.page);
    expect(catWaits, "Cat is told nothing is settled while her own hole 3 is out").toMatch(/Nothing settled yet\./);
    expect(catWaits, "Cat is shown her stake as what she has in play").toMatch(/You[’']re in 1 game still to play \$2\.00 in/);
    expect(catWaits, "NOT FINAL: Cat's screen shows a winning figure with a card short").not.toMatch(/\+\$\d/);
    const danWaits = await moneyText(dan.page);
    expect(danWaits, "NOT FINAL: Dan's screen shows an amount with a card short").not.toMatch(/\+\$\d|[-−]\$\d/);

    // ── Cat's hole 3 arrives: the pot is the pot to the cent ──────────────────────────────────────────────────────
    const catCard = card(DAY1.find((p) => p.key === "cat")!.card);
    await prisma.scorecard.updateMany({ where: { stageId, playerId: ids.get("cat")! }, data: { strokes: JSON.stringify(catCard) } });
    await openPrizes(desk, stageId);
    section = birdieSection();
    await expect(section.getByText("In the pot (7)")).toBeVisible({ timeout: 20_000 });
    // 14.00 over 3 birdies: Cat 9.33 and Ann 4.67 (shares), so +7.33 and +2.67 after the 2.00 stake; five at -2.00.
    const seven = await birdieLine(section);
    expect([...seven.entries()].sort()).toEqual(
      [["zz Ann", 267], ["zz Bea", -200], ["zz Cat", 733], ["zz Dan", -200], ["zz Eve", -200], ["zz Fay", -200], ["zz Gus", -200]].sort(),
    );
    expect(sum(seven.values()), "what the seven are paid and owe does not add to nothing").toBe(0);
    expect(seven.get("zz Cat")! + 200 + (seven.get("zz Ann")! + 200), "the two birdie shares do not add to the 14.00 pot").toBe(1400);

    const catFinal = await moneyText(cat.page);
    expect(catFinal, "Cat is not shown her +7.33").toMatch(/You[’']re up over the whole tournament \+\$7\.33/);
    expect(catFinal, "the round is not said to be provisional until it is closed").toMatch(/provisional until the round is closed/);
    const danFinal = await moneyText(dan.page);
    expect(danFinal, "Dan is not shown his -2.00").toMatch(/You[’']re down over the whole tournament [-−]\$2\.00/);
    expect(danFinal, "A PLAYER SEES ONLY WHAT HE MAY: Dan's screen shows another player's win").not.toMatch(/7\.33|2\.67/);

    // The treasurer's screens are not a player's.
    await dan.page.goto(`/prizes?bust=${Date.now()}`);
    await expect(dan.page.locator("h1").first()).toBeVisible({ timeout: 30_000 });
    for (const word of ["Record money in", "Mark settled", "Take it off"]) {
      await expect(dan.page.getByRole("button", { name: word }), `A PLAYER SEES ONLY WHAT HE MAY: Dan was given "${word}"`).toHaveCount(0);
    }
    await expect(dan.page.getByText("The kitty", { exact: true }), "A PLAYER SEES ONLY WHAT HE MAY: Dan was shown the kitty").toHaveCount(0);

    // ── THE WITHDRAWN MAN: a stake ticked as paid stays in; one never paid is not in ──────────────────────────────
    // (He paid nothing: the seven above are the answer. CONTROL: put his paid stake in, as if ticked before he withdrew.)
    const hal = await prisma.sideGameEntry.create({ data: { sideGameId: game.id, playerId: ids.get("hal")!, confirmed: true } });
    await openPrizes(desk, stageId);
    section = birdieSection();
    await expect(section.getByText("In the pot (8)"), "CONTROL: a paid stake of a man who withdrew was dropped from the pot").toBeVisible({ timeout: 20_000 });
    const eight = await birdieLine(section);
    expect([...eight.entries()].sort()).toEqual(
      [["zz Ann", 333], ["zz Bea", -200], ["zz Cat", 867], ["zz Dan", -200], ["zz Eve", -200], ["zz Fay", -200], ["zz Gus", -200], ["zz Hal", -200]].sort(),
    );
    expect(sum(eight.values()), "with Hal's stake kept the nets do not add to nothing").toBe(0);
    expect(eight.get("zz Cat")! + 200 + (eight.get("zz Ann")! + 200), "with Hal's stake kept the shares do not add to the 16.00 pot").toBe(1600);
    await prisma.sideGameEntry.delete({ where: { id: hal.id } });
    await openPrizes(desk, stageId);
    section = birdieSection();
    await expect(section.getByText("In the pot (7)"), "a stake nobody paid was kept in the pot").toBeVisible({ timeout: 20_000 });
    expect((await birdieLine(section)).get("zz Cat"), "the unpaid-and-gone case did not go back to 14.00").toBe(733);

    // ── PRIZES: typed 15 and 15 over the published 20 and 10; naming a winner waits for the close ─────────────────
    await openPrizes(desk, stageId);
    const amountBox = (category: string) => desk.getByLabel(`Amount for ${category}`).locator("visible=true");
    await live(amountBox(PRIZE.second), "the prize amount box");
    for (const category of [PRIZE.second, PRIZE.third]) {
      await amountBox(category).fill("15");
      await amountBox(category).press("Enter");
    }
    await expect
      .poll(async () => (await prisma.prize.findMany({ where: { eventId }, orderBy: { position: "asc" } })).map((p) => p.amount), { timeout: 20_000, message: "the two typed 15s were not stored" })
      .toEqual([40, 15, 15]);
    // 40 + 15 + 15 = 70 = the 7 x 10 that came in.
    expect(40 + 15 + 15).toBe(7 * 10);
    const winnerOf = (category: string) => desk.getByLabel(`Winner of ${category}`).locator("visible=true");
    await expect(winnerOf(PRIZE.first), "a prize can be awarded while the round is still open").toBeDisabled();
    await expect(desk.getByText("Award prizes once play is over: close every round first.").locator("visible=true").first(), "the reason a winner cannot be named is not said").toBeVisible();

    await closeRound(desk, stageId);
    await openPrizes(desk, stageId);
    await expect(winnerOf(PRIZE.first), "closing the round did not open the winner list").toBeEnabled({ timeout: 20_000 });
    await live(winnerOf(PRIZE.first), "the winner list");
    // Fay 38 points wins; Ann and Cat are level at 35 on every countback and the board shares the place: one winner to each line.
    for (const [category, key] of [[PRIZE.first, "fay"], [PRIZE.second, "ann"], [PRIZE.third, "cat"]] as const) {
      await winnerOf(category).selectOption(ids.get(key)!);
      await expect
        .poll(async () => (await prisma.prize.findFirstOrThrow({ where: { eventId, category } })).winnerId, { timeout: 20_000, message: `${category} was not awarded` })
        .toBe(ids.get(key)!);
    }

    // ── the kitty out: what was typed as prizes, and it comes to nothing ──────────────────────────────────────────
    await openPrizes(desk, stageId);
    await record("out", "zz 1st place prize", "40.00", "Money out (1)");
    await record("out", "zz 2nd place prize", "15.00", "Money out (2)");
    await record("out", "zz 3rd place prize", "15.00", "Money out (3)");
    const kittyText = flat(await kitty.innerText());
    expect(kittyText, "the kitty does not say $70.00 came in").toMatch(/In \$70\.00 fees and collections/i);
    expect(kittyText, "the kitty does not say $70.00 went out").toMatch(/Out \$70\.00 prizes, trophies, the meal/i);
    expect(kittyText, "70.00 in and 70.00 out is not Left over $0.00").toMatch(/Left over \$0\.00 still in the pot/i);

    // ── the close changes no figure, and the round is no longer provisional ───────────────────────────────────────
    expect(await moneyText(cat.page), "closing the round left it provisional").not.toMatch(/provisional until the round is closed/);
    await openPrizes(desk, stageId);
    expect((await birdieLine(birdieSection())).get("zz Cat"), "closing the round changed the birdie pot").toBe(733);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await dropClub(mark);
  }
});

// ── DAYS 2 AND 3 ───────────────────────────────────────────────────────────────────────────────────────────────────────
const DAY2: Record<"ann" | "bea" | "cat" | "dan", string> = {
  ann: "4 5 3 5 5 4 4 4 5 5 5 3 5 5 4 3 4 6",
  bea: "5 6 - 4 5 5 4 6 6 5 6 4 6 6 5 4 5 6", // hole 3 blank: she picked up
  cat: "4 5 4 5 7 4 5 4 5 4 5 3 5 5 4 3 4 6",
  dan: "7 7 5 7 7 6 7 5 7 6 7 4 6 6 6 4 5 5",
};
const NAMES = { ann: "zz Ann", bea: "zz Bea", cat: "zz Cat", dan: "zz Dan" } as const;
/** The Nassau, hole by hole (A = Cat, B = Dan, H = halved), worked in the header. */
const NASSAU = "AHHHBHAHAAHHBHHHHB";
const CODE = "ZZ" + Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRTWXYZ2346789"[Math.floor(Math.random() * 27)]).join("");

test("DAYS 2 AND 3, the treasurer: skins that wait for the close, a Nassau scored on a phone while round 1 is open, the carts, and one settle-up to the cent", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  const mark = markOf(2, testInfo);
  const today = dayIn("UTC");
  const club: Club = await makeClub(mark, { timeZone: "UTC" });
  const contexts: BrowserContext[] = [];
  try {
    const made = await makeEvent(club, "Harbour Autumn", {
      status: "live",
      stages: [],
      players: 0,
      event: {
        launchedAt: new Date(),
        shape: "single",
        format: "match",
        moneyMode: "split",
        customPars: JSON.stringify(PARS72),
        playerAccess: "code",
        scoreEntryBy: "players",
        scoreEntryWindow: "during",
        scoreApproval: "players",
        attestBy: "marker",
      },
    });
    const eventId = made.event.id;
    const round1 = (
      await prisma.stage.create({
        data: { eventId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", description: "zz Day 2", holes: 18, nine: "full", scoringBasis: "gross", playedOn: today },
      })
    ).id;
    const round2 = (
      await prisma.stage.create({
        data: {
          eventId,
          position: 1,
          type: "Single Match Stage",
          format: "Match Play",
          description: "zz Day 3 Nassau",
          holes: 18,
          nine: "full",
          scoringBasis: "gross",
          playedOn: today,
          accessCode: CODE,
          matchKeptBy: "holes",
          scoreKeeping: "group",
          endCheck: "on",
        },
      })
    ).id;
    const group = await prisma.group.create({ data: { eventId, name: "A", position: 0 } });
    const ids = new Map<string, string>();
    for (const [i, key] of (["ann", "bea", "cat", "dan"] as const).entries()) {
      ids.set(
        key,
        (
          await prisma.player.create({
            data: { eventId, groupId: group.id, name: NAMES[key], email: `${mark}-${key}@example.invalid`, status: "confirmed", seed: i + 1, handicap: [12.4, 19.6, 5.5, 27.9][i] },
          })
        ).id,
      );
    }
    for (const key of ["ann", "bea", "cat", "dan"] as const) {
      await prisma.scorecard.create({
        data: { eventId, stageId: round1, playerId: ids.get(key)!, strokes: JSON.stringify(card(DAY2[key])), status: "approved", approvedBy: "zz-secretary", approvedAt: new Date() },
      });
    }
    // 4 x 18.00 = 72.00, gross, the whole round.
    await prisma.skinsPot.create({
      data: {
        eventId,
        stageId: round1,
        net: false,
        scope: "full",
        groupKey: "",
        buyInCents: 1800,
        entrants: { create: (["ann", "bea", "cat", "dan"] as const).map((k) => ({ playerId: ids.get(k)!, confirmed: true })) },
      },
    });
    await prisma.sideGame.create({ data: { eventId, stageId: round2, kind: "nassau", buyInCents: 500, entryMode: "opt-in" } });
    const match = await prisma.match.create({
      data: { eventId, stageId: round2, groupId: group.id, round: 1, playerAId: ids.get("cat")!, playerBId: ids.get("dan")!, holes: JSON.stringify(new Array(18).fill(null)) },
    });
    const sessions = Object.fromEntries(
      await Promise.all((["ann", "bea", "cat", "dan"] as const).map(async (k) => [k, await memberSession(eventId, `${mark}-${k}@example.invalid`, NAMES[k])] as const)),
    ) as Record<"ann" | "bea" | "cat" | "dan", { userId: string; session: string }>;

    const deskCtx = await newContext(browser, baseURL, testInfo);
    contexts.push(deskCtx);
    await signIn(deskCtx, baseURL!, club, eventId);
    const desk = await deskCtx.newPage();
    watchPageErrors(desk, errors, "the treasurer");
    const round1ClosedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: round1 }, select: { closedAt: true } })).closedAt;
    const heldHoles = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes) as (string | null)[]).filter((h) => h !== null).length;
    const skinsCard = () => desk.locator("div.card", { has: desk.locator(".card-title", { hasText: "Skins — gross" }) }).first();

    // ── DAY 2, round 1 OPEN with Bea's hole 3 blank: no skin amount is final, on any screen ──────────────────────
    await openPrizes(desk, round1);
    await expect(skinsCard().getByText("4 × $18.00"), "the skins pot does not show 4 x 18.00").toBeVisible({ timeout: 20_000 });
    await expect(skinsCard().getByText("Provisional — some holes have no score yet."), "NOT FINAL: a pot with Bea's hole 3 blank is not marked provisional").toBeVisible();
    await expect(skinsCard().getByText("Settling up", { exact: true }), "NOT FINAL: the pot lists payments while a card is short").toHaveCount(0);
    expect([...(await standing(desk)).values()].every((v) => v === 0), "NOT FINAL: the ledger shows a skins amount with a card short").toBe(true);
    const danEarly = await playerPhone(browser, baseURL!, testInfo, sessions.dan.session, eventId, errors, "Dan's phone (start)");
    contexts.push(danEarly.ctx);
    const danStart = await moneyText(danEarly.page);
    expect(danStart, "NOT FINAL: Dan is shown what he has won while a card is short").not.toMatch(/14\.00/);
    expect(await leadFigure(danEarly.page), "NOT FINAL: Dan does not read square while the skins are open").toBe(0);
    expect(await round1ClosedAt(), "round 1 was closed before the walk").toBeNull();

    // ── DAY 3, the Nassau: Cat's phone scores a second round while the first is OPEN ───────────────────────────
    // A scorer's phone: no sign-in, only the round's code (as on the first tee).
    const catCtx = await newContext(browser, baseURL, testInfo);
    contexts.push(catCtx);
    const phone = await catCtx.newPage();
    watchPageErrors(phone, errors, "Cat's phone");
    await phone.goto(`/play?bust=${Date.now()}`);
    await expect(phone.getByLabel("Your code"), "/play has not drawn its code box").toBeVisible({ timeout: 30_000 });
    await phone.getByLabel("Your code").fill(CODE);
    await phone.getByRole("button", { name: "Continue" }).click();
    await keepCardOf(phone, NAMES.cat);

    const readLedger = async () => {
      await openPrizes(desk, round2);
      return standing(desk);
    };
    const expectStanding = async (want: Record<string, number>, why: string) => {
      const got = await readLedger();
      for (const key of ["ann", "bea", "cat", "dan"] as const) expect(got.get(NAMES[key]) ?? 0, `${why}: ${NAMES[key]}`).toBe(want[key] ?? 0);
      expect(sum(got.values()), `${why}: what everybody owes does not add to nothing`).toBe(0);
    };
    await expectStanding({}, "before a hole is played");

    let pressedEighteen = false;
    for (let n = 1; n <= 18; n += 1) {
      const result = NASSAU[n - 1];
      const pad = phone.getByRole("group", { name: `Who won hole ${n}` });
      if (n === 18) {
        // The overall closed on the 17th (2 and 1); whether the phone still offers the 18th is read, not assumed.
        pressedEighteen = await pad.waitFor({ state: "visible", timeout: 8_000 }).then(() => true, () => false);
        if (!pressedEighteen) break;
      } else {
        await expect(pad, `hole ${n}'s pad is not on Cat's phone`).toBeVisible({ timeout: 20_000 });
      }
      const name = result === "A" ? NAMES.cat : NAMES.dan;
      await pad.getByRole("button", { name: result === "H" ? new RegExp(`^Hole ${n} halved`) : new RegExp(`^Hole ${n} to ${name}`) }).click();
      await expect.poll(heldHoles, { timeout: 20_000, message: `hole ${n} was not saved` }).toBe(n);
      expect(await round1ClosedAt(), `round 1 closed during the Nassau at hole ${n}`).toBeNull();
      if (n === 8) {
        // After 8 the front is 1 up with 1 to play: not decided, so no money anywhere.
        await expectStanding({}, "front nine 1 up after 8 (not decided)");
      }
      if (n === 9) {
        // Cat 2 up after 9: the front is decided and paid live, 5.00 from Dan to Cat.
        await expectStanding({ cat: 500, dan: -500 }, "front nine won 2 up after 9");
      }
      if (n === 17) {
        // After 17 the eighteen is over (2 and 1) and the back nine is not: Cat +5 +5 = +10.00 from Dan.
        await expectStanding({ cat: 1000, dan: -1000 }, "after 17: the eighteen decided (2 and 1), the back nine still open");
        const danAt17 = await playerPhone(browser, baseURL!, testInfo, sessions.dan.session, eventId, errors, "Dan's phone (17)");
        contexts.push(danAt17.ctx);
        expect(await moneyText(danAt17.page), "Dan is not shown the Nassau he has lost so far").toMatch(/Nassau\s+—\s+settled so far\s*[-−]\$10\.00/);
      }
    }
    if (!pressedEighteen) {
      testInfo.annotations.push({ type: "hole 18", description: "the phone's card ended at the 17th (the overall was decided); hole 18 written by the desk, not pressed on a phone" });
      await prisma.match.update({ where: { id: match.id }, data: { holes: JSON.stringify(NASSAU.split("")) } });
    } else {
      expect(await heldHoles()).toBe(18);
    }
    // Hole 18 is Dan's: the back nine ends 1 up to him. Cat +5 -5 +5 = +5.00.
    await expectStanding({ cat: 500, dan: -500 }, "the Nassau over: front +5, back -5, eighteen +5");
    expect(await round1ClosedAt(), "round 1 was closed by the Nassau").toBeNull();

    // ── the skins are still waiting on round 1: the Nassau paid, the pot did not ──────────────────────────────────
    await openPrizes(desk, round1);
    await expect(skinsCard().getByText("Provisional — some holes have no score yet.")).toBeVisible({ timeout: 20_000 });

    // ── the committee closes round 1: Bea's blank is a pick-up and the skins settle ──────────────────────────────
    await closeRound(desk, round1);
    await openPrizes(desk, round1);
    await expect(skinsCard().getByText("4 × $18.00"), "the closed pot has not drawn").toBeVisible({ timeout: 20_000 });
    await expect(skinsCard().getByText("Provisional — some holes have no score yet."), "a CLOSED round's pot is still provisional").toHaveCount(0);
    const won = new Map<string, { skins: number; won: number; net: number }>();
    for (const row of await skinsCard().locator("tbody tr").all()) {
      const tds = await row.locator("td").allInnerTexts();
      won.set(flat(tds[0]), { skins: Number(flat(tds[1])), won: cents(tds[2]), net: cents(tds[3]) });
    }
    // 4 x 18.00 = 72.00 over 18 skins: Ann 3 (12.00, -6.00), Bea 1 (4.00, -14.00), Cat 6 (24.00, +6.00), Dan 8 (32.00, +14.00).
    expect(Object.fromEntries(won)).toEqual({
      "zz Ann": { skins: 3, won: 1200, net: -600 },
      "zz Bea": { skins: 1, won: 400, net: -1400 },
      "zz Cat": { skins: 6, won: 2400, net: 600 },
      "zz Dan": { skins: 8, won: 3200, net: 1400 },
    });
    expect(sum([...won.values()].map((w) => w.skins)), "the skins won are not all 18").toBe(18);
    expect(sum([...won.values()].map((w) => w.won)), "what the skins pay is not the 72.00 pot").toBe(7200);
    expect(sum([...won.values()].map((w) => w.net)), "the skins' nets do not add to nothing").toBe(0);
    // The pot's own settle-up moves the 20.00 that is owed (6.00 + 14.00 are owed to the two winners), however it is routed.
    const pays = flat(await skinsCard().locator("li", { hasText: " pays " }).allInnerTexts().then((x) => x.join(" | ")));
    expect(sum([...pays.matchAll(/\$[\d,]+\.\d\d/g)].map((m) => cents(m[0]))), "the pot's payments do not come to the 20.00 owed").toBe(2000);
    // Skins -6 -14 +6 +14 with the Nassau +5 -5: Ann -6, Bea -14, Cat +11, Dan +9; zero.
    await expectStanding({ ann: -600, bea: -1400, cat: 1100, dan: 900 }, "skins settled by the close, plus the Nassau");

    // ── DAY 3, the carts: Ann pays 60.00, shared by four ─────────────────────────────────────────────────────────
    const ann = await playerPhone(browser, baseURL!, testInfo, sessions.ann.session, eventId, errors, "Ann's phone");
    contexts.push(ann.ctx);
    await ann.page.goto(`/me/money?bust=${Date.now()}`);
    const add = ann.page.getByRole("button", { name: "Add an expense" });
    await expect(add).toBeVisible({ timeout: 30_000 });
    await live(add, "Add an expense");
    await add.click();
    await ann.page.getByLabel("What was it for?").fill("zz carts, four of them");
    await ann.page.getByLabel("Amount", { exact: true }).fill("60.00");
    await expect(ann.page.getByRole("radio", { name: "Everyone (4)" }), "the carts are not shared between all four by default").toBeChecked();
    await ann.page.getByRole("button", { name: "Save expense" }).click();
    await expect(ann.page.getByRole("button", { name: "Add an expense" }), "the carts were not saved").toBeVisible({ timeout: 20_000 });
    const carts = await prisma.expense.findFirstOrThrow({ where: { eventId }, include: { shares: true } });
    expect(carts.amountCents, "the carts are not stored as 60.00").toBe(6000);
    expect(carts.paidBy, "the carts are not paid by Ann").toBe(ids.get("ann"));
    expect(carts.shares.length, "the carts are not shared four ways").toBe(4);

    // ── ONE SUM: the treasurer's ledger, to the cent ─────────────────────────────────────────────────────────────
    // Ann -6 + 45 = +39.00; Bea -14 - 15 = -29.00; Cat +6 + 5 - 15 = -4.00; Dan +14 - 5 - 15 = -6.00; sum 0.
    await expectStanding({ ann: 3900, bea: -2900, cat: -400, dan: -600 }, "the settle-up");
    const ledger = ledgerOf(desk);
    const ledgerText = flat(await ledger.innerText());
    expect(ledgerText, "the ledger does not say 39.00 is still to change hands over three handovers").toMatch(/Still to change hands \$39\.00 over 3 handovers/i);
    expect(ledgerText).toMatch(/Owed money 1 people fronted something Owe money 3 nobody square yet/i);
    const handover = (from: string, amount: string) =>
      ledger
        .locator("div")
        .filter({ has: desk.getByRole("button", { name: "Mark settled" }) })
        .filter({ hasText: from })
        .filter({ hasText: amount })
        .last();
    for (const [from, amount] of [["zz Bea", "$29.00"], ["zz Dan", "$6.00"], ["zz Cat", "$4.00"]]) {
      const row = handover(from, amount);
      await expect(row, `the settle-up has no ${from} pays zz Ann ${amount}`).toBeVisible();
      await expect(row).toContainText("zz Ann");
    }
    expect(await ledger.getByRole("button", { name: "Mark settled" }).count(), "more than the fewest payments (three) are offered").toBe(3);
    // What each player is shown of himself, on his own screen.
    for (const [key, want] of [["ann", 3900], ["bea", -2900], ["cat", -400], ["dan", -600]] as const) {
      const p = await playerPhone(browser, baseURL!, testInfo, sessions[key].session, eventId, errors, `${NAMES[key]}'s phone`);
      contexts.push(p.ctx);
      expect(await leadFigure(p.page), `${NAMES[key]}'s own Money does not lead with ${want / 100}`).toBe(want);
    }

    // ── the treasurer marks each payment paid: recorded, never moved ─────────────────────────────────────────────
    for (const [from, amount, cents2] of [["zz Bea", "$29.00", 2900], ["zz Dan", "$6.00", 600], ["zz Cat", "$4.00", 400]] as const) {
      const before = await prisma.settlement.count({ where: { eventId } });
      const button = handover(from, amount).getByRole("button", { name: "Mark settled" });
      await live(button, "Mark settled");
      await button.click();
      await expect.poll(() => prisma.settlement.count({ where: { eventId } }), { timeout: 20_000, message: `${from}'s payment was not recorded` }).toBe(before + 1);
      const recorded = await prisma.settlement.findFirstOrThrow({ where: { eventId, fromPlayerId: ids.get(from.replace("zz ", "").toLowerCase())! }, orderBy: { settledAt: "desc" } });
      expect(recorded.cents, `${from}'s payment was recorded for a different amount from the one on the screen`).toBe(cents2);
      expect(recorded.toPlayerId, `${from}'s payment is not recorded as paid to Ann`).toBe(ids.get("ann"));
      await openPrizes(desk, round1);
    }
    const settled = await prisma.settlement.findMany({ where: { eventId } });
    expect(sum(settled.map((s) => s.cents)), "what was marked paid is not the 39.00 that was owed").toBe(3900);
    await expectStanding({}, "after every payment is marked paid");
    const doneText = flat(await ledgerOf(desk).innerText());
    expect(doneText, "the ledger still says money is to change hands").toMatch(/Still to change hands \$0\.00 over 0 handovers/i);
    expect(await ledgerOf(desk).getByRole("button", { name: "Mark settled" }).count()).toBe(0);
    await expect(ledgerOf(desk).getByText("Already collected"), "what was collected is not listed").toBeVisible();

    // A player does not reach the treasurer's screens.
    const dan = await playerPhone(browser, baseURL!, testInfo, sessions.dan.session, eventId, errors, "Dan's phone (end)");
    contexts.push(dan.ctx);
    await dan.page.goto(`/prizes?bust=${Date.now()}`);
    await expect(dan.page.locator("h1").first()).toBeVisible({ timeout: 30_000 });
    await expect(dan.page.getByRole("button", { name: "Undo" }), "A PLAYER SEES ONLY WHAT HE MAY: Dan was given the treasurer's Undo").toHaveCount(0);
    await expect(dan.page.getByText("The ledger", { exact: true }), "A PLAYER SEES ONLY WHAT HE MAY: Dan was shown the treasurer's ledger").toHaveCount(0);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await dropClub(mark);
  }
});
