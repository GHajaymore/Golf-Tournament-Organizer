import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn, CARD_PARS } from "./rounds-fixture";
import { live } from "./live";

/**
 * DOES THE SCORE SCREEN SHOW WHAT THE CLUB HOLDS, AND SAY SO IN TRUE WORDS? (Negative Tester, 20 Dec 2026.)
 *
 * Six breaks on the organizer's Score entry, each as somebody would meet it. No signal is lost in any of them.
 *
 * NOT YET RUN when written: every case was found by reading the code of 416c7583d. PREDICTED there, all six red:
 *   1  a match cleared, then one score typed   the whole card from before Clear is stored again. Red at "the card from before Clear came back".
 *   2  Keep mine, another player on the screen the score chosen is never sent. Red at "the score kept is not at the club": Expected 5, Received 6.
 *   3  Press Save scorecard, as the line says  it saves the player shown, not the one named. Red at "the press it asks for": Expected 5, Received null.
 *   4  a colleague's correction, then a save   "Saved" over an old figure. Red at "the figure the colleague corrected": Expected "7", Received "4".
 *   5  another match opened during a save      the refusal is said under the wrong match. Red at "it does not say which match".
 *   6  a refused score on a confirmed match    the match reads "Pending confirmation" and offers Confirm result. Red at "the match is still confirmed at the club".
 *
 * Each test ends red at its named line or the case is not proved: a red at a line beginning CONTROL is the fixture, not the app.
 *
 * A phone, one light page a test. Own club `zz-neg5-*`, invented names, `@example.invalid`, dropped in a `finally`.
 */

// Saves are watched and held by `page.route`, which a service worker would go round.
test.use({ serviceWorkers: "block" });
test.describe.configure({ timeout: 150_000 });
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "phone", "one screen size: nothing here is about the width");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

type Cells = (number | null)[];
const HOLES = 9;
/** A nine with these scores on its first holes and nothing after. */
const nine = (...first: Cells): Cells => Array.from({ length: HOLES }, (_, i) => first[i] ?? null);
const POST = { timeout: 25_000 };

/** The server's whole answer to the next press that starts one, and not only its first words. */
const answered = (page: Page) =>
  page.waitForResponse((r) => r.request().method() === "POST" && /\/entry(\?|$)/.test(r.url()), POST).then((r) => r.finished());

/** Singles kept on stroke cards, gross, nine holes: one match for every two players, with the cards given. */
async function matches(mark: string, cards: { a: Cells; b: Cells; confirmed?: boolean }[]) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players, flights } = await makeEvent(club, "Singles", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: HOLES, playedOn: dayIn("UTC") }],
    players: cards.length * 2,
    flights: 1,
    event: { launchedAt: new Date(), format: "match" },
  });
  const stage = stages[0];
  await prisma.stage.update({
    where: { id: stage.id },
    data: { scoreInput: "gross-cards", matchKeptBy: "cards", nine: "front", lineupPublished: true },
  });
  const made: { id: string; a: string; b: string }[] = [];
  for (const [i, card] of cards.entries()) {
    const [a, b] = [players[i * 2], players[i * 2 + 1]];
    const won = card.a.map((s, h) => {
      const t = card.b[h];
      return s == null || t == null ? null : s < t ? "A" : s > t ? "B" : "H";
    });
    const match = await prisma.match.create({
      data: {
        eventId: event.id,
        stageId: stage.id,
        groupId: flights[0].id,
        round: i + 1,
        playerAId: a.id,
        playerBId: b.id,
        holes: JSON.stringify(won),
        scoreStatus: card.confirmed ? "confirmed" : "pending",
        ...(card.confirmed ? { confirmedBy: "Rowan Secretary", scoredAt: new Date() } : {}),
      },
    });
    for (const [slot, strokes] of [["A", card.a], ["B", card.b]] as const) {
      if (strokes.some((s) => s != null))
        await prisma.matchScorecard.create({ data: { eventId: event.id, matchId: match.id, slot, strokes: JSON.stringify(strokes) } });
    }
    made.push({ id: match.id, a: a.name, b: b.name });
  }
  return { club, event, stage, made };
}

/** One side's card as the club holds it, or null where it has none. */
async function sideAtTheClub(matchId: string, slot: "A" | "B"): Promise<Cells | null> {
  const row = await prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId, slot } }, select: { strokes: true } });
  return row ? (JSON.parse(row.strokes) as Cells) : null;
}

/** Another phone or the desk changes one side's card at the club. This screen is not told. */
const somebodyElseStores = (matchId: string, slot: "A" | "B", card: Cells) =>
  prisma.matchScorecard.update({ where: { matchId_slot: { matchId, slot } }, data: { strokes: JSON.stringify(card) } });

async function openFullCard(page: Page, url: string) {
  await page.goto(url);
  const full = page.getByRole("button", { name: "Full card", exact: true });
  await live(full, "Full card");
  await full.click();
}
const box = (page: Page, who: string, hole: number) => page.getByLabel(`${who}, hole ${hole}, par ${CARD_PARS[hole - 1]}`, { exact: true });

test("1: a match cleared, then one score typed, holds that one score and not the card from before", async ({ page, context, baseURL }) => {
  const mark = "zz-neg5-clear";
  try {
    const { club, event, stage, made } = await matches(mark, [{ a: nine(4, 4, 4, 4), b: nine(5, 5, 5, 5) }]);
    const [m] = made;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, `/entry?round=${stage.id}`);
    await expect(box(page, m.a, 2), "CONTROL: the card does not open on the club's scores").toHaveValue("4");

    // The card went on the wrong match: the organizer clears it, and the club has cleared it.
    const cleared = answered(page);
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await cleared;
    await expect(page.getByText(/Holes won — .* 0 · .* 0/), "CONTROL: Clear did not empty the screen").toBeVisible({ timeout: 20_000 });
    await expect(box(page, m.a, 2), "CONTROL: Clear left a score in its box").toHaveValue("");
    expect(await sideAtTheClub(m.id, "A"), "CONTROL: Clear did not empty the club's card").toBeNull();

    // The right card is begun: a 3 on the first.
    const saved = answered(page);
    await box(page, m.a, 1).fill("3");
    await saved;
    await expect.poll(async () => (await sideAtTheClub(m.id, "A"))?.[0], { timeout: 20_000, message: "CONTROL: the 3 was not stored" }).toBe(3);
    expect(await sideAtTheClub(m.id, "A"), "the card from before Clear came back with one score typed").toEqual(nine(3));
    await expect(box(page, m.a, 2), "a score cleared a moment ago is back in its box").toHaveValue("");
  } finally {
    await dropClub(mark);
  }
});

/** A stroke round, two players, the first with the club's 4 on hole 1 where asked. */
async function strokeRound(mark: string, firstHole: number | null) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players } = await makeEvent(club, "Monthly Medal", {
    status: "live",
    stages: [{ scoringBasis: "gross", holes: HOLES, playedOn: dayIn("UTC") }],
    players: 2,
    event: { launchedAt: new Date() },
  });
  const [ann, bob] = players;
  const key = { stageId: stages[0].id, playerId: ann.id };
  if (firstHole != null)
    await prisma.scorecard.create({ data: { eventId: event.id, ...key, strokes: JSON.stringify(nine(firstHole)), status: "entered" } });
  const atTheClub = async () => {
    const row = await prisma.scorecard.findFirst({ where: key });
    return row ? (JSON.parse(row.strokes) as Cells)[0] : null;
  };
  const deskStores = (n: number) => prisma.scorecard.updateMany({ where: key, data: { strokes: JSON.stringify(nine(n)) } });
  return { club, event, ann, bob, atTheClub, deskStores };
}
const holeOne = (page: Page) => page.getByLabel(`Hole 1, par ${CARD_PARS[0]}`, { exact: true });
const picker = (page: Page) => page.getByLabel("Player", { exact: true });

test("2: Keep mine keeps that player's score, whoever is on the screen when it is pressed", async ({ page, context, baseURL }) => {
  const mark = "zz-neg5-keep";
  try {
    const { club, event, ann, bob, atTheClub, deskStores } = await strokeRound(mark, 4);
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, "/entry");
    await picker(page).selectOption(ann.id);
    await expect(holeOne(page), "CONTROL: the card does not open on the club's score").toHaveValue("4");

    // The desk makes it 6; here it is a 5. The screen asks which.
    await deskStores(6);
    await holeOne(page).fill("5");
    await page.getByRole("button", { name: "Save scorecard" }).click();
    const question = page.getByRole("alertdialog");
    await expect(question, "CONTROL: nobody was asked which score is right").toBeVisible(POST);

    // The scorer has moved on to the next card, and answers the question still on the screen.
    await picker(page).selectOption(bob.id);
    await expect(question, "CONTROL: the question went with the player").toContainText(ann.name);
    await question.getByRole("button", { name: /^Keep mine/ }).click();
    await expect(question, "CONTROL: the question did not take the answer").toBeHidden({ timeout: 20_000 });
    await expect.poll(atTheClub, { timeout: 15_000, message: "the score kept is not at the club: the choice was taken and never sent" }).toBe(5);
  } finally {
    await dropClub(mark);
  }
});

test("3: a score said to be waiting is stored by the press the screen asks for", async ({ page, context, baseURL }) => {
  const mark = "zz-neg5-press";
  try {
    const { club, event, ann, bob, atTheClub } = await strokeRound(mark, null);
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, "/entry");
    await picker(page).selectOption(ann.id);
    await holeOne(page).fill("5");
    await picker(page).selectOption(bob.id);
    const waiting = page.locator("[data-not-saved]");
    await expect(waiting, "CONTROL: the score typed for the first player is not said to be waiting").toContainText(ann.name, { timeout: 20_000 });
    await expect(waiting, "CONTROL: the line no longer asks for this press").toContainText("Press Save scorecard.");

    await page.getByRole("button", { name: "Save scorecard" }).click();
    await expect.poll(atTheClub, { timeout: 15_000, message: "the press it asks for does not store the score it names" }).toBe(5);
  } finally {
    await dropClub(mark);
  }
});

test("4: after Saved, the card shows what the club holds, with a colleague's correction in it", async ({ page, context, baseURL }) => {
  const mark = "zz-neg5-colleague";
  try {
    const { club, event, stage, made } = await matches(mark, [{ a: nine(4, 4), b: nine(5, 5) }]);
    const [m] = made;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, `/entry?round=${stage.id}`);
    await expect(box(page, m.a, 2), "CONTROL: the card does not open on the club's scores").toHaveValue("4");

    // A colleague corrects hole 2 to a 7, which loses the hole. Here hole 3 is typed.
    await somebodyElseStores(m.id, "A", nine(4, 7));
    const saved = answered(page);
    await box(page, m.a, 3).fill("5");
    await saved;
    await expect(page.getByRole("status").filter({ hasText: /^\s*Saved/ }), "CONTROL: the save was not said to have landed").toBeVisible({ timeout: 20_000 });
    expect(await sideAtTheClub(m.id, "A"), "CONTROL: the club does not hold both phones' scores").toEqual(nine(4, 7, 5));
    await expect(box(page, m.a, 2), "Saved is said over a card the club does not hold: the figure the colleague corrected is not shown").toHaveValue("7", { timeout: 10_000 });
  } finally {
    await dropClub(mark);
  }
});

test("5: a refusal that arrives after another match is opened says which match it is about", async ({ page, context, baseURL }) => {
  const mark = "zz-neg5-other";
  let letGo = () => {};
  const gate = new Promise<void>((done) => (letGo = done));
  try {
    const { club, event, stage, made } = await matches(mark, [
      { a: nine(4, 4), b: nine(5, 5) },
      { a: nine(4), b: nine(4) },
    ]);
    const [first, second] = made;
    await signIn(context, baseURL!, club, event.id);
    await page.goto(`/entry?round=${stage.id}`);
    const row = (m: { a: string; b: string }) => page.getByRole("button", { name: `${m.a} v ${m.b}` });
    await live(row(first), "the match list");
    await row(first).click();
    await page.getByRole("button", { name: "Full card", exact: true }).click();
    await expect(box(page, first.a, 1), "CONTROL: the first match is not open").toHaveValue("4");

    // A slow answer: the save waits, and the scorer opens the next match.
    let held = 0;
    await page.route(/\/entry(?:\?.*)?$/, async (route) => {
      if (held > 0 || !(route.request().postData() ?? "").startsWith(`["${first.id}"`)) return route.fallback();
      held += 1;
      await gate;
      await route.continue();
    });
    await somebodyElseStores(first.id, "A", nine(6, 4));
    const refused = answered(page);
    await box(page, first.a, 1).fill("3");
    await expect.poll(() => held, { message: "CONTROL: the save was not held" }).toBe(1);
    await row(second).click();
    await expect(box(page, second.a, 1), "CONTROL: the second match is not open").toBeVisible();
    letGo();
    await refused;

    const said = page.getByText(/hole 1 is now 6, you have 3/);
    await expect(said, "the refused score is said nowhere on the screen").toBeVisible({ timeout: 20_000 });
    await expect(said, "the refusal is under another match's card, calls it This card, and it does not say which match").toContainText(first.a.split(" ")[0]);
  } finally {
    letGo();
    await dropClub(mark);
  }
});

test("6: a score refused on a confirmed match leaves the match shown as confirmed", async ({ page, context, baseURL }) => {
  const mark = "zz-neg5-confirmed";
  try {
    const { club, event, stage, made } = await matches(mark, [{ a: nine(3, 3, 3, 3, 3), b: nine(5, 5, 5, 5, 5), confirmed: true }]);
    const [m] = made;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, `/entry?round=${stage.id}`);
    // A confirmed match offers Reopen and no Confirm result; one still to be confirmed offers both.
    const confirm = page.getByRole("button", { name: "Confirm result", exact: true });
    await expect(page.getByRole("button", { name: "Reopen", exact: true }), "CONTROL: the match does not open as a finished one").toBeVisible({ timeout: 20_000 });
    await expect(confirm, "CONTROL: the match does not open as confirmed").toBeHidden();

    await somebodyElseStores(m.id, "A", nine(2, 3, 3, 3, 3));
    const refused = answered(page);
    await box(page, m.a, 1).fill("4");
    await refused;
    await expect(page.getByText(/hole 1 is now 2, you have 4/), "CONTROL: the score was not refused").toBeVisible({ timeout: 20_000 });
    const stored = await prisma.match.findUniqueOrThrow({ where: { id: m.id }, select: { scoreStatus: true } });
    expect(stored.scoreStatus, "CONTROL: the refused save changed the match at the club").toBe("confirmed");
    await expect(confirm, "the match is still confirmed at the club, and the screen asks for it to be confirmed again").toBeHidden({ timeout: 10_000 });
  } finally {
    await dropClub(mark);
  }
});
