import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, gotoStages, openRound, centre, CARD_PARS } from "./rounds-fixture";

/**
 * FC2: A SEEDED FINAL NEVER TAKES A PLAYER FROM A TIE NOBODY BROKE.
 *
 * The secretary's journey: a medal round is scored, then a Single match round
 * set to "first against second" decides the final. Before FC2 the rule read
 * LIST positions, so with two players level on 2nd (and the countback level
 * too) whichever the list held second played the final, and the round looked
 * properly drawn. Now the round draws nobody, names the level players and the
 * place, and leaves it to the committee.
 *
 *   shared 2nd    1st on 71; two players on 89 with the same card hole for
 *                 hole, so the countback cannot split them. No match drawn,
 *                 Create this match grey, the sentence names both and 2nd,
 *                 and no Match row exists.
 *   CONTROL       the same, but one of the two takes one more on the 18th
 *                 (90): 2nd is clear, the round reads "1st v 2nd", and the
 *                 press makes that match.
 *   cards out     (Golf Pro ruling 1, 8 Dec 2026) the CONTROL's cards, but
 *                 entered and not yet approved: the standing is not final.
 *                 No match drawn, Create this match grey, the card says how
 *                 many cards are still out and shows "1st v 2nd" only as it
 *                 stands, provisionally; no Match row exists.
 *   not out yet   (the follow-up "no card row", 8 Dec 2026) the CONTROL's
 *                 approved cards plus a fourth player with no card: they may
 *                 simply not be out yet, so the final waits, saying "1 player
 *                 has no card yet in Round 1", until the round is finished.
 *   RELEASE       the organizer marks Round 1 finished and the waiting final
 *                 draws "1st v 2nd"; the press makes it.
 *   REOPENED      (12 Dec 2026) the final is made, Round 1 is reopened and a
 *                 card corrected: the match is named and held, then both pairs
 *                 are named, and only "Draw this match again" moves it.
 *
 * The first two approve every card, as a committee does before the draw, so
 * each is about the tie alone.
 *
 * Every player is given the same handicap, so the two are level on net as well
 * as gross: the tie does not depend on which basis the board ranks.
 */

const WALKED = ["desktop", "phone"];
const markFor = (what: string, project: string) => `zz-fc2-${what}-${project}`;

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-fc2-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const LEVEL = CARD_PARS.map((p) => p + 1);
const ONE_MORE_ON_THE_LAST = LEVEL.map((s, i) => (i === LEVEL.length - 1 ? s + 1 : s));

/**
 * A medal round with three cards in (approved unless said), and a final set to
 * first against second. `notOut` more players are in the field with no card.
 */
async function medalThenFinal(mark: string, thirdCard: number[], status = "approved", notOut = 0) {
  const club = await makeClub(mark);
  const { event, stages, players } = await makeEvent(club, "Medal and final", {
    stages: [
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
      { type: "Single Match Stage", format: "Match Play", scoringBasis: "gross" },
    ],
    players: 3 + notOut,
  });
  const [medal, final] = stages;
  await prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 10 } });
  await prisma.stage.update({ where: { id: final.id }, data: { singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) } });
  const cards: Array<[string, number[]]> = [
    [players[0].id, CARD_PARS],
    [players[1].id, LEVEL],
    [players[2].id, thirdCard],
  ];
  for (const [playerId, strokes] of cards) {
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: medal.id, playerId, strokes: JSON.stringify(strokes), status },
    });
  }
  return { club, event, medal, final, players };
}

test("a shared 2nd draws no final: the round names the two level players and the place", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("tie", testInfo.project.name);
  try {
    const { club, event, final, players } = await medalThenFinal(mark, LEVEL);
    const [first, levelA, levelB] = players;
    await signIn(context, baseURL!, club, event.id);

    await gotoStages(page);
    const card = await openRound(page, final.id);
    const picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    await expect(picker.getByText("First against second in the standings", { exact: true })).toBeVisible();

    const why = picker.getByText(/share 2nd place/);
    await centre(why);
    await expect(why, "the round does not say 2nd is shared").toBeVisible();
    await expect(why).toContainText(levelA.name);
    await expect(why).toContainText(levelB.name);
    await expect(why, "the leader is named as level").not.toContainText(first.name);
    await expect(why).toContainText("committee");

    // Neither "1st v whoever the list held second" is drawn.
    await expect(picker.getByText(`${first.name} v ${levelA.name}`, { exact: true })).toHaveCount(0);
    await expect(picker.getByText(`${first.name} v ${levelB.name}`, { exact: true })).toHaveCount(0);
    await expect(picker.getByRole("button", { name: "Create this match", exact: true })).toBeDisabled();
    expect(await prisma.match.count({ where: { eventId: event.id, stageId: final.id } }), "a final was made from a tie").toBe(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("CONTROL: a clear 2nd draws 1st v 2nd, and the press makes that match", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("clear", testInfo.project.name);
  try {
    const { club, event, final, players } = await medalThenFinal(mark, ONE_MORE_ON_THE_LAST);
    const [first, second] = players;
    await signIn(context, baseURL!, club, event.id);

    await gotoStages(page);
    const card = await openRound(page, final.id);
    const picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    await expect(picker.getByText(`${first.name} v ${second.name}`, { exact: true }), "1st v 2nd is not drawn").toBeVisible();
    await expect(picker.getByText(/share \d+\w\w place/)).toHaveCount(0);

    const createIt = picker.getByRole("button", { name: "Create this match", exact: true });
    await centre(createIt);
    await createIt.click();
    await expect(picker.getByText("The match is made. Enter its result on Score entry.")).toBeVisible({ timeout: 20_000 });
    const made = await prisma.match.findMany({ where: { eventId: event.id, stageId: final.id } });
    expect(made.map((m) => [m.playerAId, m.playerBId].sort()), "the final is not 1st v 2nd").toEqual([[first.id, second.id].sort()]);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("cards still out draw no final: the card counts them and shows 1st v 2nd only provisionally", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("out", testInfo.project.name);
  try {
    const { club, event, final, players } = await medalThenFinal(mark, ONE_MORE_ON_THE_LAST, "entered");
    const [first, second] = players;
    await signIn(context, baseURL!, club, event.id);

    await gotoStages(page);
    const card = await openRound(page, final.id);
    const picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    await expect(picker.getByText("First against second in the standings", { exact: true })).toBeVisible();

    const why = picker.getByText(/cards are still out in /);
    await centre(why);
    await expect(why, "the round does not say the cards are still out").toBeVisible();
    await expect(why).toContainText("3 cards are still out");
    await expect(why).toContainText(`As it stands, provisionally: ${first.name} v ${second.name}.`);

    // Drawn as a match it is not: no bare "1st v 2nd", the button grey, no row.
    await expect(picker.getByText(`${first.name} v ${second.name}`, { exact: true })).toHaveCount(0);
    await expect(picker.getByRole("button", { name: "Create this match", exact: true })).toBeDisabled();
    expect(await prisma.match.count({ where: { eventId: event.id, stageId: final.id } }), "a final was made with cards out").toBe(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a player not out yet draws no final: the card says who has no card and to mark the round finished", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("notout", testInfo.project.name);
  try {
    const { club, event, final, players } = await medalThenFinal(mark, ONE_MORE_ON_THE_LAST, "approved", 1);
    const [first, second] = players;
    await signIn(context, baseURL!, club, event.id);

    await gotoStages(page);
    const card = await openRound(page, final.id);
    const picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    await expect(picker.getByText("First against second in the standings", { exact: true })).toBeVisible();

    const why = picker.getByText(/has no card yet in /);
    await centre(why);
    await expect(why, "the round does not say a player has no card yet").toBeVisible();
    await expect(why).toContainText("1 player has no card yet in");
    await expect(why).toContainText("finished when everyone is in");
    await expect(why).toContainText(`As it stands, provisionally: ${first.name} v ${second.name}.`);

    await expect(picker.getByText(`${first.name} v ${second.name}`, { exact: true })).toHaveCount(0);
    await expect(picker.getByRole("button", { name: "Create this match", exact: true })).toBeDisabled();
    expect(await prisma.match.count({ where: { eventId: event.id, stageId: final.id } }), "a final was made with a player not out").toBe(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("RELEASE: marking Round 1 finished lets the waiting final draw 1st v 2nd, and the press makes it", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("release", testInfo.project.name);
  try {
    const { club, event, medal, final, players } = await medalThenFinal(mark, ONE_MORE_ON_THE_LAST, "approved", 1);
    const [first, second] = players;
    await signIn(context, baseURL!, club, event.id);

    // 1. The hold: one player has no card, so the final waits and the button is grey.
    await gotoStages(page);
    let card = await openRound(page, final.id);
    let picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    const why = picker.getByText(/has no card yet in /);
    await centre(why);
    await expect(why, "the final does not wait for the player with no card").toContainText("1 player has no card yet in");
    await expect(picker.getByText(`${first.name} v ${second.name}`, { exact: true })).toHaveCount(0);
    await expect(picker.getByRole("button", { name: "Create this match", exact: true })).toBeDisabled();

    // 2. The organizer marks Round 1 finished, on Round 1's own card.
    const round1 = await openRound(page, medal.id);
    const tick = round1.getByRole("checkbox", { name: /^This round is finished/ });
    await centre(tick);
    await expect(tick).not.toBeChecked();
    await tick.click();
    await expect(tick, "the round did not take the tick").toBeChecked({ timeout: 20_000 });
    await expect.poll(async () => !!(await prisma.stage.findUnique({ where: { id: medal.id } }))?.closedAt, { message: "Round 1 was not stored as finished" }).toBe(true);

    // 3. The pair now appears on the final, and the waiting sentence is gone.
    await gotoStages(page);
    card = await openRound(page, final.id);
    picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    await expect(picker.getByText("First against second in the standings", { exact: true })).toBeVisible();
    await expect(picker.getByText(`${first.name} v ${second.name}`, { exact: true }), "1st v 2nd is not drawn once Round 1 is finished").toBeVisible({ timeout: 20_000 });
    await expect(picker.getByText(/has no card yet in /)).toHaveCount(0);

    // 4. Create this match, and it exists.
    const createIt = picker.getByRole("button", { name: "Create this match", exact: true });
    await centre(createIt);
    await expect(createIt).toBeEnabled();
    await createIt.click();
    await expect(picker.getByText("The match is made. Enter its result on Score entry.")).toBeVisible({ timeout: 20_000 });
    const made = await prisma.match.findMany({ where: { eventId: event.id, stageId: final.id } });
    expect(made.map((m) => [m.playerAId, m.playerBId].sort()), "the final is not 1st v 2nd").toEqual([[first.id, second.id].sort()]);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("REOPENED: Round 1 is reopened after the final is drawn, a card is corrected, and the secretary draws the match again", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("reopened", testInfo.project.name);
  try {
    const { club, event, medal, final, players } = await medalThenFinal(mark, ONE_MORE_ON_THE_LAST);
    const [first, second, third] = players;
    await prisma.stage.update({ where: { id: medal.id }, data: { closedAt: new Date() } });
    await signIn(context, baseURL!, club, event.id);
    const openPicker = async () => {
      await gotoStages(page);
      const card = await openRound(page, final.id);
      const picker = card.locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
      await expect(picker.getByText("First against second in the standings", { exact: true })).toBeVisible();
      return picker;
    };
    const finished = async () => (await openRound(page, medal.id)).getByRole("checkbox", { name: /^This round is finished/ });
    const closedAt = async () => (await prisma.stage.findUnique({ where: { id: medal.id } }))?.closedAt ?? null;
    const whoPlays = async () => {
      const all = await prisma.match.findMany({ where: { eventId: event.id, stageId: final.id } });
      return all.map((m) => [m.id, ...[m.playerAId, m.playerBId].sort()]);
    };
    const again = { name: "Draw this match again", exact: true };

    // 1. The final is made off the finished round: 1st v 2nd.
    let picker = await openPicker();
    const createIt = picker.getByRole("button", { name: "Create this match", exact: true });
    await centre(createIt);
    await createIt.click();
    await expect(picker.getByText("The match is made. Enter its result on Score entry.")).toBeVisible({ timeout: 20_000 });
    const [[matchId, ...pair]] = await whoPlays();
    expect(pair, "the final is not 1st v 2nd").toEqual([first.id, second.id].sort());

    // 2. Round 1 is reopened, and the third player's card is being corrected: the match is named, and held.
    let tick = await finished();
    await centre(tick);
    await expect(tick).toBeChecked();
    await tick.click();
    await expect.poll(closedAt, { message: "Round 1 was not reopened" }).toBeNull();
    const oneUnder = CARD_PARS.map((p, i) => (i === 0 ? p - 1 : p));
    const correct = (status: string) =>
      prisma.scorecard.updateMany({ where: { eventId: event.id, stageId: medal.id, playerId: third.id }, data: { strokes: JSON.stringify(oneUnder), status } });
    await correct("entered");
    picker = await openPicker();
    const hold = picker.getByText(/hold it until it is/);
    await centre(hold);
    await expect(hold).toContainText(`This match was made as ${first.name} v ${second.name}.`);
    await expect(picker.getByRole("button", again)).toHaveCount(0);

    // 3. Approved, and Round 1 finished again: both pairs are named, and nothing has moved by itself.
    await correct("approved");
    await gotoStages(page);
    tick = await finished();
    await expect(tick).toBeVisible();
    await centre(tick);
    await expect(tick).not.toBeChecked();
    await tick.click();
    await expect.poll(closedAt, { message: "Round 1 was not stored as finished" }).not.toBeNull();
    picker = await openPicker();
    await expect(picker.getByText(new RegExp(`The rule now gives ${third.name} v ${first.name}\\.`))).toBeVisible();
    expect(await whoPlays(), "the match changed hands without a press").toEqual([[matchId, ...pair]]);

    // 4. The press that says so: the same match, with the two the standings give.
    const redraw = picker.getByRole("button", again);
    await centre(redraw);
    await redraw.click();
    await expect(picker.getByText("The match is made. Enter its result on Score entry.")).toBeVisible({ timeout: 20_000 });
    await expect(picker.getByRole("button", again)).toHaveCount(0);
    expect(await whoPlays()).toEqual([[matchId, ...[first.id, third.id].sort()]]);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
