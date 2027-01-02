import type { Browser, BrowserContext, Page, TestInfo } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { expectFitsAt320 } from "./overflow";
import { withScoreEntry, type ScoreEntryDay } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signIn, signInWith, addDays, dayIn, CARD_PARS } from "./rounds-fixture";

/**
 * A SIDE'S MONEY WAITS FOR THE ROUND TO BE CLOSED (Golf Product Lead, 24 Dec 2026), walked by three people on a four-ball medal
 * today. Two sides of two, everybody on his own ball, played at gross:
 *
 *   Dot, a player    types the last card on her own phone. Every hole in the round is now in
 *   Ann, a player    her Money says the round is final when it is closed, what she has staked, and no amount won. It fits at 320
 *   the secretary    the skins pot on Prizes & side games says the same of itself, and fits at 320; nobody is paid there either
 *   Dot              had the 2nd down wrong. She corrects it with the signal cut, is told it is not saved, and saves it when the
 *                    signal is back. Ann is still shown no amount
 *   the secretary    ticks "This round is finished" on Score entry
 *   Ann              is shown what the corrected cards pay, and never what the first ones would have
 *
 * CONTROL, before Dot's card: a round with holes still to come keeps its own words, and says nothing of the close.
 *
 * THE FIGURES, WORKED BY HAND. Two games at $10.00 a head, four in each, so each pot is $40.00. Everybody has par on every hole
 * but Ann, who has a birdie on the 1st, and (after the correction) Dot, who has one on the 2nd.
 *
 *   first typed     birdies: one birdie, Ann's, takes $40.00; less her stake, +$30.00. Gross skins: the 1st is hers outright and
 *                   every other hole is tied, so one skin takes $40.00: +$30.00. Together +$60.00: never shown while it is open
 *   corrected       birdies: two, $20.00 each: Ann +$10.00. Skins: Ann the 1st, Dot the 2nd, the rest tied: $20.00 each, Ann
 *                   +$10.00. Together +$20.00
 *
 * Its own zz-marked club, invented names, `@example.invalid`, dropped in the `finally`. Service workers blocked (a save spec's
 * rule). Memory: one context and one page at a time beside Ann's, about 300 MB.
 */

const WALKED = ["phone", "desktop"];
const STAKE = 1000;
/** Every hole in par, but one birdie on the hole named (its number on the card). */
const parsWithABirdieOn = (hole: number) => CARD_PARS.map((par, i) => (i === hole - 1 ? par - 1 : par));

/** `RoundMoney`'s line and the skins pot's, as Golf wrote them. */
const ROUND_LINE = "Round 1 (every hole in, final when the round is closed)";
const SKINS_LINE = "Provisional: every hole is in. The pot is final when the round is closed.";

test("a four-ball medal's money waits for the secretary to close the round", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at phone and laptop size");
  test.setTimeout(240_000);
  const mark = `zz-sidesclose-${testInfo.project.name}`;
  const errors: string[] = [];
  const contexts: BrowserContext[] = [];
  const phoneOf = async () => {
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    contexts.push(context);
    return context;
  };
  try {
    const zone = "UTC";
    const club = await makeClub(mark, { timeZone: zone });
    const today = dayIn(zone);
    const made = await makeEvent(club, "Four-Ball Medal", {
      status: "live",
      stages: [{ format: "Four-Ball", scoringBasis: "gross", playedOn: today }],
      players: 4,
      event: { scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const eventId = made.event.id;
    const [round] = made.stages;
    // Read from the fixture, never assumed.
    expect({ format: round.format, type: round.type }, "the fixture's round is not a four-ball medal").toEqual({ format: "Four-Ball", type: "Stroke Play Round" });
    expect(CARD_PARS.slice(0, 2), "the fixture's course is not the one the figures were worked on").toEqual([4, 5]);
    const [ann, bea, cat, dot] = made.players;
    const side = (name: string, seed: number, members: { id: string }[]) =>
      prisma.team.create({ data: { eventId, stageId: round.id, name, seed, members: { create: members.map((p, position) => ({ playerId: p.id, position })) } } });
    const herons = await side("Zz Heron", 1, [ann, bea]);
    const plovers = await side("Zz Plover", 2, [cat, dot]);
    // Three cards are in; Dot's is the one still to come.
    for (const [team, player, strokes] of [
      [herons, ann, parsWithABirdieOn(1)],
      [herons, bea, CARD_PARS],
      [plovers, cat, CARD_PARS],
    ] as const) {
      await prisma.teamScorecard.create({ data: { eventId, stageId: round.id, teamId: team.id, playerId: player.id, strokes: JSON.stringify(strokes) } });
    }
    await prisma.sideGame.create({ data: { eventId, stageId: round.id, kind: "birdies", buyInCents: STAKE, entryMode: "opt-out" } });
    const pot = await prisma.skinsPot.create({ data: { eventId, stageId: round.id, net: false, scope: "full", groupKey: "", buyInCents: STAKE } });
    for (const p of made.players) await prisma.skinsEntry.create({ data: { potId: pot.id, playerId: p.id } });

    const signedIn = async (player: { name: string; email: string }) => {
      const context = await phoneOf();
      await signInWith(context, baseURL!, (await memberSession(eventId, player.email, player.name)).session, eventId);
      const page = await context.newPage();
      watchPageErrors(page, errors, player.name);
      return { context, page };
    };
    const anns = await signedIn(ann);
    const dots = await signedIn(dot);

    // ── Ann's Money, opened again each time ──────────────────────────────────
    const pots = anns.page.locator("section.card", { has: anns.page.getByText("The pots", { exact: true }) });
    const annOpensMoney = async () => {
      await anns.page.goto(`/me/money?bust=${Date.now()}`);
      await expect(anns.page.getByRole("heading", { level: 1, name: "Money", exact: true }), "Ann's Money has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(pots, "the pots card has not drawn").toBeVisible();
    };
    /** Her stake is said, and not one figure of what anybody has won. */
    const nothingIsPaid = async (when: string) => {
      await expect(pots, `${when}: her stake is not said`).toContainText(/\$20(\.00)? in/);
      await expect(pots, `${when}: an amount is shown while the round is open`).not.toContainText(/[-+−]\s?\$/);
      await expect(pots, `${when}: a balance is shown while the round is open`).not.toContainText(/You(’|')re (up|down|square)/);
    };
    const waitsForTheClose = async (when: string) => {
      await annOpensMoney();
      await expect(pots, `${when}: Ann is not told what her money waits for`).toContainText(ROUND_LINE);
      await nothingIsPaid(when);
    };

    // ── CONTROL: Dot's card is still to come ─────────────────────────────────
    await annOpensMoney();
    await expect(pots).toContainText("Nothing settled yet");
    await expect(pots, "CONTROL: a round with holes still to come says every hole is in").not.toContainText("every hole in");
    await nothingIsPaid("before the last card");

    // ── Dot types the last card on her own phone ─────────────────────────────
    const stored = async () => {
      const row = await prisma.teamScorecard.findFirst({ where: { eventId, stageId: round.id, playerId: dot.id } });
      return row ? (JSON.parse(row.strokes) as (number | null)[]) : null;
    };
    const hole = (page: Page, number: number) => page.getByLabel(`${dot.name}, hole ${number}, par ${CARD_PARS[number - 1]}`, { exact: true });
    const saveCard = dots.page.getByRole("button", { name: "Save card" });
    await dots.page.goto(`/entry?round=${round.id}`);
    const fullCard = dots.page.getByRole("button", { name: "Full card" });
    await expect(fullCard, "Dot's score entry has not drawn").toBeVisible({ timeout: 30_000 });
    await live(fullCard, "Full card");
    // A phone opens on the hole-by-hole view once it has loaded: pressed before that, the press would be undone.
    if ((dots.page.viewportSize()?.width ?? 0) < 768) await expect(fullCard).toHaveAttribute("aria-pressed", "false");
    await fullCard.click();
    await expect(hole(dots.page, 1)).toBeVisible();
    await expect(saveCard, "Dot is offered somebody else's card").toHaveCount(1);
    for (const [i, par] of CARD_PARS.entries()) await hole(dots.page, i + 1).fill(String(par));
    await saveCard.click();
    await expect.poll(stored, { timeout: 30_000, message: "Dot's card was not stored" }).toEqual(CARD_PARS);

    // ── every hole is in, and the round is open ──────────────────────────────
    await waitsForTheClose("every hole in");
    await expectFitsAt320(anns.page, pots, "Ann's Money", [pots.getByText(ROUND_LINE)]);

    const desk = await phoneOf();
    await signIn(desk, baseURL!, club, eventId);
    const prizes = await desk.newPage();
    watchPageErrors(prizes, errors, "the secretary");
    await prizes.goto("/prizes");
    const skinsLine = prizes.getByText(SKINS_LINE);
    await expect(skinsLine, "the skins pot does not say what it waits for").toBeVisible({ timeout: 30_000 });
    await expect(skinsLine).toContainText("What each player won shows once the pot is final.");
    await expectFitsAt320(prizes, skinsLine, "the skins pot", [skinsLine]);
    await desk.close();

    // ── Dot corrects the 2nd with no signal, and saves it when it is back ─────
    const corrected = parsWithABirdieOn(2);
    await dots.context.setOffline(true);
    await hole(dots.page, 2).fill(String(corrected[1]));
    await saveCard.click();
    await expect(dots.page.getByText(`${dot.name}: not saved, because there is no signal.`), "a save with no signal is not refused in words").toBeVisible({ timeout: 20_000 });
    expect(await stored(), "CONTROL: the correction reached the club with the signal cut").toEqual(CARD_PARS);
    await waitsForTheClose("the correction not yet saved");

    await dots.context.setOffline(false);
    await expect(hole(dots.page, 2), "what Dot typed was lost with the signal").toHaveValue(String(corrected[1]));
    await saveCard.click();
    await expect.poll(stored, { timeout: 30_000, message: "the correction was not stored once the signal was back" }).toEqual(corrected);
    await waitsForTheClose("the correction saved");

    // ── the secretary closes the round ───────────────────────────────────────
    const day: ScoreEntryDay = {
      club, eventId, round1: round.id, round2: round.id, returned: [], missing: { id: dot.id, name: dot.name }, zone, today, yesterday: addDays(today, -1),
    };
    await withScoreEntry(browser, baseURL!, testInfo, day, async (screen) => {
      const section = await screen.openClose();
      await live(screen.finishedTick(section), "This round is finished");
      await screen.finishedTick(section).click();
      await expect(screen.finishedTick(section), "the round did not close").toBeChecked({ timeout: 20_000 });
    });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: round.id }, select: { closedAt: true } })).closedAt, "the round is not closed").not.toBeNull();

    // ── and Ann is paid on the corrected cards ───────────────────────────────
    await annOpensMoney();
    await expect(pots, "Ann is not shown what the round paid").toContainText("+$20.00");
    await expect(pots, "a closed round is still said to wait").not.toContainText("final when the round is closed");
    await expect(pots, "Ann is paid on the card Dot corrected").not.toContainText("$60.00");

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    for (const context of contexts) await context.close();
    await dropClub(mark);
    await prisma.$disconnect();
  }
});

/**
 * WHAT WAITS IS WHAT IS STILL HELD (Treasurer and Golf Product Lead, 2 Jan 2027; written before the build), on a player's own
 * Money, at phone and small-phone size. Four in a group's own skins pot at $10.00 a head; one card has its 18th still to come,
 * so the pot is not final and pays nothing. The second of them has recorded paying the first $10.00 for it a minute ago.
 *
 * Money waits only while it is still held: the two people's payments are read in the order recorded. One from the payee to
 * the payer adds to what is held; one the other way does not come off it, but after it no more is held than was still owed on
 * the line (what was owed when it was recorded, less the payment). What waits is the lesser of the line and what is held.
 *
 *   the $30 and the ten   a $60.00 dinner paid by the second for the two, $30.00 each. The first owes 40: the ten waits and 30
 *                         is asked, with its press. She presses it. She owed 40 and has paid 30, so 10 was still owed after
 *                         it: all of the ten is still held. Her Money asks no amount of her and offers no press. Fits at 320
 *   the ten handed back   the first handed the ten back when 10 was owed (a row of the fixture: the door takes no hand-back
 *                         while the game waits), so nothing is held. A $20.00 dinner, $10.00 each: "You owe" $10.00 with its
 *                         press. She presses it, it is recorded, and she is square
 *
 * Its own zz-marked club each, invented names, `@example.invalid`, dropped in the `finally`. No press, screen or read is added
 * to a budget.
 */
const HELD_WALKED = ["phone", "small-phone"];
const MONEY_LEADS = /^You owe$|^You(’|')re owed$|^You(’|')re square$/;

/** What a player's Money leads with: the words and the figure under them, in cents. Null where it leads with a sentence. */
async function leadsWith(page: Page): Promise<[string, number] | null> {
  const lines = (await page.getByRole("main").innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => MONEY_LEADS.test(l));
  if (at < 0) return null;
  const figure = /^\$(\d+)\.(\d\d)$/.exec(lines[at + 1] ?? "");
  return [lines[at].replace("’", "'"), figure ? Number(figure[1]) * 100 + Number(figure[2]) : -1];
}

/** The four, the pot that is not final, the second's $10.00 to the first on record, and the first signed in on her phone. */
async function theFirstOnHerPhone(browser: Browser, baseURL: string | undefined, testInfo: TestInfo, mark: string, contexts: BrowserContext[]) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const made = await makeEvent(club, "Medal", { status: "live", stages: [{ format: "Stroke Play", scoringBasis: "gross" }], players: 4, event: { moneyMode: "split" } });
  const eventId = made.event.id;
  const [round] = made.stages;
  const [first, second] = made.players;
  for (const p of made.players) {
    const strokes = p.id === second.id ? [...CARD_PARS.slice(0, 17), null] : CARD_PARS;
    await prisma.scorecard.create({ data: { eventId, stageId: round.id, playerId: p.id, strokes: JSON.stringify(strokes), status: "certified" } });
  }
  await prisma.skinsPot.create({
    data: { eventId, stageId: round.id, net: false, scope: "full", groupKey: "Our four", buyInCents: STAKE, entrants: { create: made.players.map((p) => ({ playerId: p.id, confirmed: true })) } },
  });
  await prisma.settlement.create({ data: { eventId, fromPlayerId: second.id, toPlayerId: first.id, cents: 1000, recordedBy: "zz", settledAt: new Date(Date.now() - 60_000) } });

  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  contexts.push(context);
  await signInWith(context, baseURL!, (await memberSession(eventId, first.email, first.name)).session, eventId);
  const page = await context.newPage();
  const errors: string[] = [];
  watchPageErrors(page, errors, first.name);
  const main = page.getByRole("main");
  return {
    eventId,
    first,
    second,
    page,
    main,
    errors,
    /** A dinner the second paid for the two of them, split evenly. */
    dinner: (amountCents: number) =>
      prisma.expense.create({
        data: { eventId, paidBy: second.id, description: `${mark} dinner`, amountCents, createdBy: "zz", shares: { create: [{ playerId: first.id }, { playerId: second.id }] } },
      }),
    opensMoney: async () => {
      await page.goto(`/me/money?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: "Money", exact: true }), "her Money has not drawn").toBeVisible({ timeout: 30_000 });
    },
    /** What the first has recorded paying the second, oldest first: the cents, and what was owed when each was recorded. */
    herPayments: async () =>
      (await prisma.settlement.findMany({ where: { eventId, fromPlayerId: first.id, toPlayerId: second.id }, orderBy: { settledAt: "asc" } })).map((p) => [p.cents, p.owedCents]),
    payments: () => prisma.settlement.count({ where: { eventId } }),
  };
}

test("a player's Money: once she has recorded what is asked, the ten still held waits, with no amount asked of her and no press", async ({ browser, baseURL }, testInfo) => {
  test.skip(!HELD_WALKED.includes(testInfo.project.name), "walked at phone and small-phone size");
  test.setTimeout(180_000);
  const mark = `zz-heldten-${testInfo.project.name}`;
  const contexts: BrowserContext[] = [];
  try {
    const w = await theFirstOnHerPhone(browser, baseURL, testInfo, mark, contexts);
    await w.dinner(6000);

    // By hand: she holds the second's ten (-10.00) and owes 30.00 of the dinner: 40.00 on the line. The ten waits; 30.00 is asked.
    await w.opensMoney();
    await expect.poll(() => leadsWith(w.page), { timeout: 20_000, message: "her Money does not lead with the $30.00 asked today" }).toEqual(["You owe", 3000]);
    await expect(w.main.getByText("$10.00 more waits for a game that is not final yet.").first(), "CONTROL: the ten is not said to wait beside what is asked").toBeVisible();
    const press = w.main.getByRole("button", { name: "Mark settled" });
    await expect(press, "the one line of hers has one press").toHaveCount(1);
    await live(press, "Mark settled");
    await press.click();
    await expect.poll(w.herPayments, { timeout: 30_000, message: "the $30.00 was not recorded against the $40.00 owed" }).toEqual([[3000, 4000]]);

    // By hand: she owed 40.00 and has paid 30.00, so 10.00 was still owed after it: all of the second's ten is still held.
    const waits = w.main.getByText(/has paid you \$10\.00, and a game you are both in is not final yet\. Nothing to hand back now\. It is worked out when the game is final\./);
    await expect(waits, "once the $30.00 is recorded she is not told that the ten waits for the game").toBeVisible({ timeout: 30_000 });
    await expect(waits, "the sentence does not name who paid her").toContainText(w.second.name);

    // Opened afresh, as she would find it later.
    await w.opensMoney();
    await expect(waits, "opened again, her Money does not say the ten waits").toBeVisible({ timeout: 20_000 });
    await expect(w.main.getByText("Waits for a game that is not final yet.", { exact: true }), "the line does not say that it waits").toBeVisible();
    expect(await leadsWith(w.page), "an amount is asked of her while all of the line waits").toBeNull();
    await expect(w.main.getByRole("button", { name: "Mark settled" }), "a line that waits has a press").toHaveCount(0);
    expect(await w.payments(), "the second's ten and her $30.00").toBe(2);
    await expectFitsAt320(w.page, w.main, "her Money, the ten waiting", [waits]);

    expect(w.errors, "a screen threw").toEqual([]);
  } finally {
    for (const context of contexts) await context.close();
    await dropClub(mark);
    await prisma.$disconnect();
  }
});

test("a player's Money: the ten handed back, a later $10.00 for dinner is asked today with its press, and is recorded", async ({ browser, baseURL }, testInfo) => {
  test.skip(!HELD_WALKED.includes(testInfo.project.name), "walked at phone and small-phone size");
  test.setTimeout(180_000);
  const mark = `zz-handback-${testInfo.project.name}`;
  const contexts: BrowserContext[] = [];
  try {
    const w = await theFirstOnHerPhone(browser, baseURL, testInfo, mark, contexts);
    // The hand-back: recorded when 10.00 was owed, after the second's payment and more than the door's 15 seconds ago.
    await prisma.settlement.create({
      data: { eventId: w.eventId, fromPlayerId: w.first.id, toPlayerId: w.second.id, cents: 1000, owedCents: 1000, recordedBy: "zz", settledAt: new Date(Date.now() - 30_000) },
    });
    await w.dinner(2000);

    // By hand: the two payments leave them level, and nothing was still owed after hers: nothing is held. The dinner is 10.00 each.
    await w.opensMoney();
    await expect.poll(() => leadsWith(w.page), { timeout: 20_000, message: "her Money does not lead with the $10.00 for dinner" }).toEqual(["You owe", 1000]);
    await expect(w.main.getByText(/waits for a game/i), "the dinner is said to wait for a game").toHaveCount(0);
    const press = w.main.getByRole("button", { name: "Mark settled" });
    await expect(press, "the $10.00 for dinner has no press").toHaveCount(1);
    await live(press, "Mark settled");
    await press.click();
    await expect.poll(w.herPayments, { timeout: 30_000, message: "the $10.00 for dinner was not recorded" }).toEqual([[1000, 1000], [1000, 1000]]);
    await expect.poll(() => leadsWith(w.page), { timeout: 30_000, message: "with the dinner paid she is not square" }).toEqual(["You're square", 0]);
    await expect(w.main.getByRole("button", { name: "Mark settled" }), "a press is left with nothing owed").toHaveCount(0);
    expect(await w.payments(), "the second's ten, the hand-back and the dinner").toBe(3);

    expect(w.errors, "a screen threw").toEqual([]);
  } finally {
    for (const context of contexts) await context.close();
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
