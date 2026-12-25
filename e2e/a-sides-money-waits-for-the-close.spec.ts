import type { BrowserContext, Page } from "@playwright/test";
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
