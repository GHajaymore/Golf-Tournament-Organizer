import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn, CARD_PARS } from "./rounds-fixture";
import { live } from "./live";
import { scoreFor } from "./score-pad";

/**
 * A SCORE THE SCREEN SAYS IS WAITING IS SENT BY THE PRESS IT ASKS FOR, WHOEVER IS ON THE SCREEN (Test Engineer, 20 Dec 2026).
 *
 * The eight rows the QA Director asked for, written before the fix and not by its builder. The rule: the answer to "which score is
 * right?" belongs to the player it was asked about, Save takes the cards on the screen and every card the waiting line names, and a
 * card that is refused is said with its player's name. Who is on the screen at the time decides none of it.
 *
 * PREDICTED on a833fcc71, before the fix: all nine red, each at the line named here. A red at a line beginning CONTROL is the fixture.
 *   1   Use theirs, another player shown      "the hole typed only here"          6, 4, 3 wanted on the club's card, 6, 4 there
 *   2   hole by hole, another group shown     "the player the line names"         Expected 5, Received null
 *   3   one filled in, one waiting, a press   "the player who was waiting"        Expected 5, Received null
 *   4a  one refused, one fine                 "which player was refused, and why" nothing is said
 *   4b  refused after the next card is open   "which player was refused, and why" nothing is said
 *   5   two questions from one press          "the other player is never asked"
 *   6   nobody blank is given a card          "the player the line names"         the guard itself is green and must stay so
 *   7   an approved card                      "the approved card is not said"     that it is never sent is green and must stay so
 *   8   a team round, another pair shown      "the player the line names"         Expected 5, Received null
 *
 * Two more are the Negative Tester's (tests 2 and 3 of `e2e/break-five-scoring-screens.spec.ts` on `check/neg-five-screens`), their
 * expectations unchanged, put here so that one run of this file asks every question about a score left unsent:
 *   9   Keep mine, another player shown       "the score kept is not at the club"  Expected 5, Received 6
 *   10  the press the line asks for           "the press it asks for"              Expected 5, Received null
 *
 * One more from the code review of the fix, whose one press can now put back more than one card:
 *   11  completed while the page is open      "a score put back is not said"      the reason alone was said, and the scores were nowhere
 *
 * Scores are read from the card the club stores. Wording still open is not asserted: only whose name is said, and that it is approval.
 * A phone. Own club `zz-unsent-*`, invented names, `@example.invalid`, dropped in a `finally`.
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
type Who = { id: string; name: string };
const HOLES = 9;
/** A nine with these scores on its first holes and nothing after. */
const nine = (...first: Cells): Cells => Array.from({ length: HOLES }, (_, i) => first[i] ?? null);
const SOON = { timeout: 25_000 };

const main = (page: Page) => page.locator("main");
const picker = (page: Page) => main(page).getByLabel("Player", { exact: true });
const scoring = (page: Page) => main(page).getByLabel("Scoring", { exact: true });
const save = (page: Page) => main(page).getByRole("button", { name: "Save scorecard" });
const hole = (page: Page, n: number) => main(page).getByLabel(`Hole ${n}, par ${CARD_PARS[n - 1]}`, { exact: true });
/** The line that names every score typed here and not at the club. */
const waiting = (page: Page) => main(page).locator("[data-not-saved]");
/** The question "which score is right?" asked about this player. */
const asked = (page: Page, who: Who) => main(page).getByRole("alertdialog").filter({ hasText: who.name });
/**
 * That this player's card is approved, the name and then the reason in one sentence, wherever the screen puts it. Asked of a line of
 * words and never of a whole panel: the committee's own list further down says "approved" too, above the names it lists.
 */
const saidApproved = (page: Page, who: Who) =>
  main(page)
    .locator("p, li, span, [role=status], [role=alert]")
    .filter({ hasText: new RegExp(`${who.name}.{0,80}\\bapproved\\b`), visible: true })
    .first();

/** A press is over when the button can be pressed again: every card it took has had its answer. */
async function pressSave(page: Page) {
  await save(page).click();
  await expect(save(page), "CONTROL: the press never finished").toBeEnabled(SOON);
}

/** A live stroke round with these cards at the club, and a tee sheet where groups are given. */
async function strokeRound(mark: string, opts: { players: number; cards?: Cells[]; groups?: number[][] }) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players } = await makeEvent(club, "Monthly Medal", {
    status: "live",
    stages: [{ scoringBasis: "gross", holes: HOLES, playedOn: dayIn("UTC") }],
    players: opts.players,
    event: { launchedAt: new Date() },
  });
  const stageId = stages[0].id;
  for (const [i, card] of (opts.cards ?? []).entries())
    await prisma.scorecard.create({ data: { eventId: event.id, stageId, playerId: players[i].id, strokes: JSON.stringify(card), status: "entered" } });
  if (opts.groups) {
    const groups = opts.groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `09:${i}0`, playerIds: g.map((p) => players[p].id) }));
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups }) } });
  }
  const key = (who: Who) => ({ stageId, playerId: who.id });
  return {
    club,
    event,
    players,
    /** The card the club holds, or null where it holds none. */
    stored: async (who: Who): Promise<Cells | null> => {
      const row = await prisma.scorecard.findFirst({ where: key(who) });
      return row ? (JSON.parse(row.strokes) as Cells) : null;
    },
    /** Every player the club holds a card for, by name. */
    cardsHeld: async () => {
      const rows = await prisma.scorecard.findMany({ where: { stageId }, select: { playerId: true } });
      return rows.map((r) => players.find((p) => p.id === r.playerId)?.name ?? r.playerId).sort();
    },
    /** The desk stores this card. The open screen is not told. */
    deskStores: (who: Who, card: Cells) => prisma.scorecard.updateMany({ where: key(who), data: { strokes: JSON.stringify(card) } }),
    /** The committee approves the card. The open screen is not told. */
    deskApproves: (who: Who) =>
      prisma.scorecard.updateMany({ where: key(who), data: { status: "approved", approvedBy: "Rowan Secretary", approvedAt: new Date() } }),
    /** The Organizer completes the tournament. The open screen is not told. */
    deskCompletes: () => prisma.event.update({ where: { id: event.id }, data: { status: "completed", completedAt: new Date() } }),
  };
}

/** The full card, with this player's on the screen. */
async function openFullCard(page: Page, who: Who) {
  await page.goto("/entry");
  const full = main(page).getByRole("button", { name: "Full card", exact: true });
  await live(full, "Full card");
  await full.click();
  await picker(page).selectOption(who.id);
}

async function pickGroup(page: Page, at: "0" | "1") {
  await live(scoring(page), "the list of groups");
  await scoring(page).selectOption(at);
}

/** Hole by hole, the way a phone opens it, with the first group on the card. */
async function openHoleByHole(page: Page) {
  await page.goto("/entry");
  await pickGroup(page, "0");
}

test("1: Use theirs stores the hole typed only here, with another player on the screen", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-theirs";
  try {
    const { club, event, players, stored, deskStores } = await strokeRound(mark, { players: 2, cards: [nine(4, 4)] });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await expect(hole(page, 1), "CONTROL: the card does not open on the club's score").toHaveValue("4");

    // The desk makes hole 1 a 6. Here it is a 5, and hole 3 is a 3 that nobody else has typed.
    await hole(page, 1).fill("5");
    await hole(page, 3).fill("3");
    await deskStores(ann, nine(6, 4));
    await pressSave(page);
    await expect(asked(page, ann), "CONTROL: nobody was asked which score is right").toBeVisible(SOON);
    expect(await stored(ann), "CONTROL: the card asked about was changed before the answer").toEqual(nine(6, 4));

    await picker(page).selectOption(bob.id);
    await expect(asked(page, ann), "CONTROL: the question went with the player").toBeVisible();
    await asked(page, ann).getByRole("button", { name: /^Use theirs/ }).click();
    await expect(asked(page, ann), "CONTROL: the question did not take the answer").toBeHidden(SOON);
    await expect.poll(() => stored(ann), { timeout: 15_000, message: "the hole typed only here is not at the club after Use theirs" }).toEqual(nine(6, 4, 3));
    await expect(waiting(page), "a score at the club is still said to be waiting").toBeHidden(SOON);
  } finally {
    await dropClub(mark);
  }
});

test("2: hole by hole, the press stores the player the line names with another group on the screen", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-group";
  try {
    const { club, event, players, stored } = await strokeRound(mark, { players: 4, groups: [[0, 2], [1, 3]] });
    const [ann] = players;
    await signIn(context, baseURL!, club, event.id);
    await openHoleByHole(page);
    await scoreFor(page, ann.name, 1, 5);
    await pickGroup(page, "1");
    await expect(waiting(page), "CONTROL: the score typed for the first group is not said to be waiting").toContainText(ann.name, SOON);
    await expect(waiting(page), "CONTROL: the line no longer asks for this press").toContainText("Press Save scorecard.");
    expect(await stored(ann), "CONTROL: the score was at the club before the press").toBeNull();

    await pressSave(page);
    await expect.poll(async () => (await stored(ann))?.[0] ?? null, { timeout: 15_000, message: "the player the line names was not stored by the press it asks for" }).toBe(5);
    await expect(waiting(page), "a score at the club is still said to be waiting").toBeHidden(SOON);
  } finally {
    await dropClub(mark);
  }
});

test("3: one press stores the player on the screen and the player who was waiting", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-both";
  try {
    const { club, event, players, stored } = await strokeRound(mark, { players: 2 });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await hole(page, 1).fill("5");
    await picker(page).selectOption(bob.id);
    await hole(page, 1).fill("4");
    await expect(waiting(page), "CONTROL: the first player's score is not said to be waiting").toContainText(ann.name, SOON);

    await pressSave(page);
    await expect.poll(async () => (await stored(bob))?.[0] ?? null, { timeout: 15_000, message: "CONTROL: the player on the screen was not stored" }).toBe(4);
    await expect.poll(async () => (await stored(ann))?.[0] ?? null, { timeout: 15_000, message: "the player who was waiting was not stored by the same press" }).toBe(5);
    await expect(waiting(page), "a score at the club is still said to be waiting").toBeHidden(SOON);
  } finally {
    await dropClub(mark);
  }
});

test("4a: one card refused and one fine: the fine one is stored, the refused one is named with the reason", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-refused";
  try {
    const { club, event, players, stored, deskApproves } = await strokeRound(mark, { players: 2, cards: [nine(4)] });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await hole(page, 2).fill("5");
    // The committee approves the first card while this screen is open on it.
    await deskApproves(ann);
    await picker(page).selectOption(bob.id);
    await hole(page, 1).fill("4");
    await expect(waiting(page), "CONTROL: the first player's score is not said to be waiting").toContainText(ann.name, SOON);

    await pressSave(page);
    await expect.poll(async () => (await stored(bob))?.[0] ?? null, { timeout: 15_000, message: "CONTROL: the card with nothing wrong was not stored" }).toBe(4);
    expect(await stored(ann), "an approved card was changed").toEqual(nine(4));
    await expect(saidApproved(page, ann), "the screen does not say which player was refused, and why").toBeVisible({ timeout: 15_000 });
  } finally {
    await dropClub(mark);
  }
});

test("4b: a refusal that arrives after the next player is picked still says whose card it was, and why", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-late";
  let letGo = () => {};
  const gate = new Promise<void>((done) => (letGo = done));
  try {
    const { club, event, players, stored, deskApproves } = await strokeRound(mark, { players: 2, cards: [nine(4)] });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await hole(page, 2).fill("5");
    await deskApproves(ann);

    // A slow answer: the save waits, and the scorer opens the next card.
    let held = 0;
    await page.route(/\/entry(?:\?.*)?$/, async (route) => {
      if (route.request().method() !== "POST" || held > 0 || !(route.request().postData() ?? "").includes(ann.id)) return route.fallback();
      held += 1;
      await gate;
      await route.continue();
    });
    await save(page).click();
    await expect.poll(() => held, { timeout: 20_000, message: "CONTROL: the save was not held" }).toBe(1);
    await picker(page).selectOption(bob.id);
    await expect(hole(page, 2), "CONTROL: the next player's card is not open").toHaveValue("");
    const refused = page
      .waitForResponse((r) => r.request().method() === "POST" && (r.request().postData() ?? "").includes(ann.id), SOON)
      .then((r) => r.finished());
    letGo();
    await refused;
    await expect(save(page), "CONTROL: the press never finished").toBeEnabled(SOON);

    expect(await stored(ann), "an approved card was changed").toEqual(nine(4));
    await expect(saidApproved(page, ann), "the screen does not say which player was refused, and why").toBeVisible({ timeout: 15_000 });
  } finally {
    letGo();
    await dropClub(mark);
  }
});

test("5: two cards that both need an answer are both asked about, and neither answer is lost", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-two";
  try {
    const { club, event, players, stored, deskStores } = await strokeRound(mark, { players: 2, cards: [nine(4), nine(4)], groups: [[0, 1]] });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openHoleByHole(page);
    await scoreFor(page, ann.name, 2, 5);
    await scoreFor(page, bob.name, 2, 5);
    // The desk has a 6 for both on the same hole.
    await deskStores(ann, nine(4, 6));
    await deskStores(bob, nine(4, 6));

    await pressSave(page);
    const question = main(page).getByRole("alertdialog").first();
    await expect(question, "CONTROL: nobody was asked which score is right").toBeVisible(SOON);
    for (const who of [ann, bob]) expect(await stored(who), `CONTROL: ${who.name}'s card was changed before the answer`).toEqual(nine(4, 6));

    // Whoever is asked about first. The order is the screen's to choose.
    const [first, second] = (await question.innerText()).includes(ann.name) ? [ann, bob] : [bob, ann];
    await asked(page, first).getByRole("button", { name: /^Use theirs/ }).click();
    await expect(asked(page, first), "CONTROL: the question did not take the answer").toBeHidden(SOON);
    await expect(asked(page, second), "the other player is never asked about: that question was lost").toBeVisible({ timeout: 15_000 });
    await asked(page, second).getByRole("button", { name: /^Keep mine/ }).click();
    await expect(asked(page, second), "the second question did not take the answer").toBeHidden(SOON);

    await expect.poll(() => stored(second), { timeout: 15_000, message: "the score kept for the second player is not at the club" }).toEqual(nine(4, 5));
    expect(await stored(first), "the club's score, chosen for the first player, was written over").toEqual(nine(4, 6));
    await expect(waiting(page), "a score at the club is still said to be waiting").toBeHidden(SOON);
  } finally {
    await dropClub(mark);
  }
});

test("6: a player with nothing on the card is never given an empty one", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-empty";
  try {
    const { club, event, players, stored, cardsHeld } = await strokeRound(mark, { players: 4, groups: [[0, 2], [1, 3]] });
    const [ann] = players;
    await signIn(context, baseURL!, club, event.id);
    await openHoleByHole(page);
    await scoreFor(page, ann.name, 1, 5);
    await pressSave(page);
    await expect.poll(async () => (await stored(ann))?.[0] ?? null, { timeout: 15_000, message: "CONTROL: the player scored was not stored" }).toBe(5);
    expect(await cardsHeld(), "a player nobody scored was given a card by the first press").toEqual([ann.name]);

    // Put right, then the other group: nobody in it has a score, and the one change waits off the screen.
    await scoreFor(page, ann.name, 1, 4);
    await pickGroup(page, "1");
    await expect(waiting(page), "CONTROL: the score put right is not said to be waiting").toContainText(ann.name, SOON);
    await pressSave(page);
    expect(await cardsHeld(), "a player nobody scored was given a card by the second press").toEqual([ann.name]);
    await expect.poll(async () => (await stored(ann))?.[0] ?? null, { timeout: 15_000, message: "the player the line names was not stored by the press it asks for" }).toBe(4);
    await expect(save(page), "CONTROL: the press never finished").toBeEnabled(SOON);
    expect(await cardsHeld(), "a player nobody scored was given a card").toEqual([ann.name]);
  } finally {
    await dropClub(mark);
  }
});

test("7: an approved card is never sent, and the screen says so", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-approved";
  try {
    const { club, event, players, stored, deskApproves } = await strokeRound(mark, { players: 2, cards: [nine(4)] });
    const [ann, bob] = players;
    await deskApproves(ann);
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await expect(hole(page, 1), "CONTROL: the card does not open on the club's score").toHaveValue("4");
    await hole(page, 1).fill("5");
    await picker(page).selectOption(bob.id);
    await hole(page, 1).fill("4");
    await expect(waiting(page), "CONTROL: the score typed over the approved card is not said to be waiting").toContainText(ann.name, SOON);

    const sent: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") sent.push(r.postData() ?? "");
    });
    await pressSave(page);
    await expect.poll(async () => (await stored(bob))?.[0] ?? null, { timeout: 15_000, message: "CONTROL: the player on the screen was not stored" }).toBe(4);
    expect(sent.filter((body) => body.includes(bob.id)).length, "CONTROL: a card that is sent is not seen being sent").toBeGreaterThan(0);
    expect(sent.filter((body) => body.includes(ann.id)), "the approved card was sent").toEqual([]);
    expect(await stored(ann), "an approved card was changed").toEqual(nine(4));
    await expect(saidApproved(page, ann), "the approved card is not said to be left out, with its player's name").toBeVisible({ timeout: 15_000 });
  } finally {
    await dropClub(mark);
  }
});

test("8: a team round, hole by hole, the press stores the player the line names with another pair on the screen", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-team";
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const { event, stages, players } = await makeEvent(club, "Best Ball Saturday", {
      status: "live",
      stages: [{ format: "Best Ball", playedOn: dayIn("UTC") }],
      players: 4,
      event: { launchedAt: new Date() },
    });
    const stageId = stages[0].id;
    const [p1, p2, p3, p4] = players;
    for (const [i, [name, pair]] of ([["Zz Heron", [p1, p2]], ["Zz Plover", [p3, p4]]] as const).entries())
      await prisma.team.create({
        data: { eventId: event.id, stageId, name, seed: i + 1, members: { create: pair.map((p, position) => ({ playerId: p.id, position })) } },
      });
    const firstHole = async (who: Who) => {
      const row = await prisma.teamScorecard.findFirst({ where: { stageId, playerId: who.id } });
      return row ? (JSON.parse(row.strokes) as Cells)[0] : null;
    };
    await signIn(context, baseURL!, club, event.id);
    await page.goto("/entry");
    await live(scoring(page), "the list of pairs");
    await scoring(page).selectOption({ label: "Zz Heron" });
    await scoreFor(page, p1.name, 1, 5);
    await scoring(page).selectOption({ label: "Zz Plover" });
    await scoreFor(page, p3.name, 1, 4);
    await expect(waiting(page), "CONTROL: the first pair's score is not said to be waiting").toContainText(p1.name, SOON);
    await expect(waiting(page), "CONTROL: the line no longer asks for this press").toContainText("Press Save scores.");

    const saveScores = main(page).getByRole("button", { name: "Save scores" });
    await saveScores.click();
    await expect(saveScores, "CONTROL: the press never finished").toBeEnabled(SOON);
    await expect.poll(() => firstHole(p3), { timeout: 15_000, message: "CONTROL: the pair on the screen was not stored" }).toBe(4);
    await expect.poll(() => firstHole(p1), { timeout: 15_000, message: "the player the line names was not stored by the press it asks for" }).toBe(5);
    await expect(waiting(page), "a score at the club is still said to be waiting").toBeHidden(SOON);
    const rows = await prisma.teamScorecard.findMany({ where: { stageId }, select: { playerId: true } });
    expect(rows.map((r) => r.playerId).sort(), "a player nobody scored was given a card").toEqual([p1.id, p3.id].sort());
  } finally {
    await dropClub(mark);
  }
});

test("9: Keep mine keeps that player's score, whoever is on the screen when it is pressed", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-keep";
  try {
    const { club, event, players, stored, deskStores } = await strokeRound(mark, { players: 2, cards: [nine(4)] });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await expect(hole(page, 1), "CONTROL: the card does not open on the club's score").toHaveValue("4");

    // The desk makes it 6; here it is a 5. The screen asks which.
    await deskStores(ann, nine(6));
    await hole(page, 1).fill("5");
    await pressSave(page);
    const question = main(page).getByRole("alertdialog");
    await expect(question, "CONTROL: nobody was asked which score is right").toBeVisible(SOON);

    // The scorer has moved on to the next card, and answers the question still on the screen.
    await picker(page).selectOption(bob.id);
    await expect(question, "CONTROL: the question went with the player").toContainText(ann.name);
    await question.getByRole("button", { name: /^Keep mine/ }).click();
    await expect(question, "CONTROL: the question did not take the answer").toBeHidden({ timeout: 20_000 });
    await expect
      .poll(async () => (await stored(ann))?.[0] ?? null, { timeout: 15_000, message: "the score kept is not at the club: the choice was taken and never sent" })
      .toBe(5);
    // And nobody else was sent a card by that answer.
    expect(await stored(bob), "the answer about one player's card gave another player one").toBeNull();
  } finally {
    await dropClub(mark);
  }
});

test("10: a score said to be waiting is stored by the press the screen asks for", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-press";
  try {
    const { club, event, players, stored, cardsHeld } = await strokeRound(mark, { players: 2 });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await hole(page, 1).fill("5");
    await picker(page).selectOption(bob.id);
    await expect(waiting(page), "CONTROL: the score typed for the first player is not said to be waiting").toContainText(ann.name, { timeout: 20_000 });
    await expect(waiting(page), "CONTROL: the line no longer asks for this press").toContainText("Press Save scorecard.");

    await pressSave(page);
    await expect
      .poll(async () => (await stored(ann))?.[0] ?? null, { timeout: 15_000, message: "the press it asks for does not store the score it names" })
      .toBe(5);
    expect(await cardsHeld(), "the player on the screen, with nothing on the card, was given one").toEqual([ann.name]);
  } finally {
    await dropClub(mark);
  }
});

test("11: completed while the page is open: every score one press puts back is said, by player and hole", async ({ page, context, baseURL }) => {
  const mark = "zz-unsent-completed";
  try {
    const { club, event, players, stored, deskCompletes } = await strokeRound(mark, { players: 2, cards: [nine(4)] });
    const [ann, bob] = players;
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page, ann);
    await hole(page, 2).fill("5");
    await picker(page).selectOption(bob.id);
    await hole(page, 1).fill("7");
    await expect(waiting(page), "CONTROL: the first player's score is not said to be waiting").toContainText(ann.name, SOON);
    await deskCompletes();

    await pressSave(page);
    const refusal = main(page).locator("[data-not-taken]");
    await expect(refusal, "CONTROL: the press was not refused as completed").toContainText("Locked because the tournament is completed.", SOON);
    expect(await stored(ann), "a completed tournament's card was changed").toEqual(nine(4));
    expect(await stored(bob), "a completed tournament was given a card").toBeNull();
    await expect(hole(page, 1), "CONTROL: the card did not go back to the club's").toHaveValue("");
    await expect(waiting(page), "a score put back is not said: the player off the screen").toContainText(`${ann.name}: this device had scores not saved (hole 2: 5).`);
    await expect(waiting(page), "a score put back is not said: the player on the screen").toContainText(`${bob.name}: this device had scores not saved (hole 1: 7).`);
  } finally {
    await dropClub(mark);
  }
});
