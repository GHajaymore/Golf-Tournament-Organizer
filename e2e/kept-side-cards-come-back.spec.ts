import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, signIn, CARD_PARS } from "./rounds-fixture";

/**
 * TWO SIDES' CARDS TYPED WITH NO SIGNAL BOTH COME BACK, AND BOTH REACH THE CLUB (list N-C2C; QA's gate, 23 Dec 2026).
 *
 * Score entry says of a side's card typed with no signal "Kept on this device only". Until 23 Dec 2026 only the first kept
 * card came back when the page was opened again. The others were blank, their copies were taken off the device, and nothing
 * said so.
 *
 * Walked by the club's secretary on a Best Ball round of two sides of two, where each member has a card:
 *
 *   no signal        types all 18 holes for one member of each side and presses Save card: neither reaches the club, and
 *                    the line under the cards says both are waiting
 *   opened again     the page is closed, the signal comes back, the page is opened: every hole of BOTH cards is there, and
 *                    the same line says so
 *   Save card, each  each card is at the club once, whole, and nothing is said to be waiting any more
 *
 * The same without a browser, with a pick-up, a casual round and a hole the club has filled since:
 * `kept-side-cards-come-back.test.tsx`. This row was lifted from the lost-scores Part 2 hard cases, whose other rows are
 * about other faults. Own zz-marked club for each project, invented names, `@example.invalid`, dropped in `finally`.
 * Service workers blocked (a save spec's rule).
 */

const WALKED = ["phone", "desktop"];
const markFor = (project: string) => `zz-sidecards-${project}`;
/** Two cards that differ on 12 of the 18 holes, so one shown in the other's place is seen. */
const typedFor = (n: number) => CARD_PARS.map((par, i) => par + ((i + n) % 3 === 0 ? 1 : 0));

const holeBox = (page: Page, who: string, i: number) => page.getByLabel(`${who}, hole ${i + 1}, par ${CARD_PARS[i]}`, { exact: true });

/** Score entry for the round, live, with every side's full card drawn. */
async function openFullCards(page: Page, round: string, first: string) {
  await new ScoreEntryPage(page).open(round);
  // A phone moves itself to the hole view as the page comes alive, so Full card is pressed only once it has.
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await expect(page.getByRole("button", { name: "Hole by hole", exact: true }), "a phone did not open on the hole view").toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  }
  await page.getByRole("button", { name: "Full card" }).click();
  await expect(holeBox(page, first, 0), "Score entry has not drawn the Best Ball cards").toBeVisible({ timeout: 30_000 });
  await live(holeBox(page, first, 0));
}

/** The Save card of a side's FIRST member: the innermost card that holds their first hole. It reads "Saving…" while a save is out. */
const saveCard = (page: Page, who: string) =>
  page.locator(".card").filter({ has: holeBox(page, who, 0) }).last().getByRole("button", { name: /Save card/ }).first();

test("two sides' cards typed with no signal: the page is closed and opened again, both are still there, and each reaches the club once", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at phone and laptop size");
  test.setTimeout(240_000);
  const mark = markFor(testInfo.project.name);
  try {
    const club = await makeClub(mark);
    const made = await makeEvent(club, "Best Ball Sunday", { status: "live", stages: [{ format: "Best Ball" }], players: 4 });
    const eventId = made.event.id;
    const [round] = made.stages;
    // Read from the fixture, never assumed.
    expect(round.format, "the fixture's round is not a Best Ball").toBe("Best Ball");
    const [a1, a2, b1, b2] = made.players;
    await prisma.team.create({
      data: { eventId, stageId: round.id, name: "Zz Heron", seed: 1, members: { create: [a1, a2].map((p, position) => ({ playerId: p.id, position })) } },
    });
    await prisma.team.create({
      data: { eventId, stageId: round.id, name: "Zz Plover", seed: 2, members: { create: [b1, b2].map((p, position) => ({ playerId: p.id, position })) } },
    });
    /** Every row the club holds for this player: a card that went twice, or not at all, is seen. */
    const atTheClub = async (playerId: string) =>
      (await prisma.teamScorecard.findMany({ where: { eventId, stageId: round.id, playerId }, select: { strokes: true } })).map((r) => JSON.parse(r.strokes) as (number | null)[]);
    const cards = [
      { who: a1, typed: typedFor(0) },
      { who: b1, typed: typedFor(1) },
    ];
    const waiting = `Not saved yet: ${a1.name} (18 holes), ${b1.name} (18 holes). Kept on this device only. Press Save card.`;

    const errors: string[] = [];
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    try {
      await signIn(context, baseURL!, club, eventId);
      let page = await context.newPage();
      watchPageErrors(page, errors, "secretary");
      await openFullCards(page, round.id, a1.name);
      await context.setOffline(true);
      for (const { who, typed } of cards) {
        for (const [i, s] of typed.entries()) await holeBox(page, who.name, i).fill(String(s));
        await saveCard(page, who.name).click();
      }
      await expect(page.locator("[data-not-saved]").first(), "CONTROL: the two cards are not said to be kept").toContainText(waiting, { timeout: 20_000 });
      for (const { who } of cards) expect(await atTheClub(who.id), "CONTROL: a card reached the club with no signal").toEqual([]);

      // The page is closed with no signal, and opened again once it is back.
      await page.close();
      await context.setOffline(false);
      page = await context.newPage();
      watchPageErrors(page, errors, "secretary, again");
      await openFullCards(page, round.id, a1.name);
      for (const { who, typed } of cards) {
        for (const [i, s] of typed.entries()) await expect(holeBox(page, who.name, i), `${who.name}'s hole ${i + 1} was lost when the page closed`).toHaveValue(String(s));
      }
      await expect(page.locator("[data-not-saved]").first(), "opened again, the kept cards are not said to be waiting").toContainText(waiting, { timeout: 20_000 });

      for (const { who, typed } of cards) {
        await saveCard(page, who.name).click({ timeout: 30_000 });
        await expect
          .poll(() => atTheClub(who.id), { timeout: 30_000, message: `${who.name}'s card did not reach the club whole, once` })
          .toEqual([typed]);
        // The whole answer is in before anything else is pressed: the button says Save card again.
        await expect(saveCard(page, who.name), `${who.name}'s card is at the club and its save never ended`).toBeEnabled({ timeout: 30_000 });
      }
      await expect(page.locator("[data-not-saved]"), "both cards are at the club and the screen still says one is not").toHaveCount(0, { timeout: 20_000 });
      // The requests this test made fail are its own doing.
      expect(errors.filter((e) => !/Load failed|Failed to fetch|NetworkError|ERR_INTERNET_DISCONNECTED/.test(e)), "the page threw").toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await dropClub(mark);
    await prisma.$disconnect();
  }
});
