import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, centre, saidBeside, CARD_PARS } from "./rounds-fixture";
import { live } from "./live";
import { consoleUrl } from "../src/lib/console-url";
import { buildBracket } from "../src/lib/domain/bracket";

/**
 * A NAMED SIDE GAME, RENAMED — as the secretary renames it on Side games.
 *
 * A crew's skins and their birdie pot under one name settle as one bet, so a
 * new name moves both, and nobody who has paid in loses their place.
 * `renameBet` was performed by no browser test (the reach baseline, 2026-10-21):
 *
 *   renamed      "Sunday Swindle" becomes "Lunch Club": the skins pot AND the
 *                birdie pot under that name move together, with every entrant
 *                still in each; the screen says the new name after a reload,
 *                and the old one nowhere
 *   a clash      renaming it to the name of the OTHER crew's game on the round
 *                is refused, in words, beside the press — two crews' money in
 *                one pot is the thing the refusal exists to stop — and nothing
 *                moves
 *
 * WHAT IT CANNOT SEE: the settlement of either pot (`skins-pot.spec`,
 * `named-side-bet.spec`).
 */

const WALKED = ["desktop", "phone"];
const markFor = (project: string) => `zz-sgr-${project}`;

test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-sgr-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function openSideGames(page: Page) {
  await page.goto(`/group-games?bust=${Date.now()}`);
  expect(new URL(page.url()).pathname, "sent away from Side games — not signed in?").toBe("/group-games");
}

test("a crew's game is renamed with its pots and its people, and a clash with another crew's name is refused", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor(testInfo.project.name);
  const club = await makeClub(mark);
  const [FROM, TO, OTHER] = ["Sunday Swindle", "Lunch Club", "Back Bar"];
  try {
    const { event, stages, players } = await makeEvent(club, "Saturday Medal", { status: "live", stages: [{}], players: 6 });
    const stageId = stages[0].id;
    const crew = players.slice(0, 3);
    const skins = await prisma.skinsPot.create({ data: { eventId: event.id, stageId, groupKey: FROM, net: true, scope: "full", buyInCents: 500 } });
    await prisma.skinsEntry.createMany({ data: crew.map((p) => ({ potId: skins.id, playerId: p.id })) });
    const birdies = await prisma.sideGame.create({ data: { eventId: event.id, stageId, kind: "birdies", groupKey: FROM, buyInCents: 200 } });
    await prisma.sideGameEntry.createMany({ data: crew.map((p) => ({ sideGameId: birdies.id, playerId: p.id, confirmed: true })) });
    // The other crew's game on the same round.
    const theirs = await prisma.skinsPot.create({ data: { eventId: event.id, stageId, groupKey: OTHER, net: true, scope: "full", buyInCents: 300 } });
    await prisma.skinsEntry.createMany({ data: players.slice(3).map((p) => ({ potId: theirs.id, playerId: p.id })) });
    await signIn(context, baseURL!, club, event.id);
    const state = async () => ({
      skins: (await prisma.skinsPot.findUniqueOrThrow({ where: { id: skins.id }, include: { entrants: true } })),
      birdies: (await prisma.sideGame.findUniqueOrThrow({ where: { id: birdies.id }, include: { entrants: true } })),
      theirs: (await prisma.skinsPot.findUniqueOrThrow({ where: { id: theirs.id }, include: { entrants: true } })),
    });
    const potCard = (name: string) => page.locator(".card", { has: page.getByText(`${name} — Skins — net · All 18`, { exact: true }) }).last();

    await openSideGames(page);
    let card = potCard(FROM);
    await expect(card, `Side games has no card for ${FROM}`).toBeVisible();
    let rename = card.getByRole("button", { name: "Rename", exact: true });
    await centre(rename);
    await rename.click();
    const box = card.locator(".field", { has: page.getByText("What to call it", { exact: true }) }).locator("input");
    await expect(box).toHaveValue(FROM);
    await box.fill(TO);
    await card.getByRole("button", { name: "Save name", exact: true }).click();

    await expect.poll(async () => {
      const s = await state();
      return [s.skins.groupKey, s.birdies.groupKey];
    }, { message: "the skins pot and the birdie pot did not move to the new name together" }).toEqual([TO, TO]);
    const moved = await state();
    expect(moved.skins.entrants.map((e) => e.playerId).sort(), "a player lost their place in the skins").toEqual(crew.map((p) => p.id).sort());
    expect(moved.birdies.entrants.map((e) => e.playerId).sort(), "a player lost their place in the birdie pot").toEqual(crew.map((p) => p.id).sort());
    expect(moved.theirs.groupKey, "the other crew's game was renamed too").toBe(OTHER);

    await openSideGames(page);
    await expect(potCard(TO), "the new name is not on Side games after a reload").toBeVisible();
    await expect(page.getByText(FROM, { exact: false }), "the old name is still on Side games").toHaveCount(0);

    // ── a clash with the other crew's name ──
    card = potCard(TO);
    rename = card.getByRole("button", { name: "Rename", exact: true });
    await centre(rename);
    await rename.click();
    await card.locator(".field", { has: page.getByText("What to call it", { exact: true }) }).locator("input").fill(OTHER);
    const save = card.getByRole("button", { name: "Save name", exact: true });
    await save.click();
    const refused = card.locator(".form-error", { hasText: `There is already a game called ${OTHER} on this round.` });
    await expect(refused, "renaming onto another crew's game was not refused in words").toBeVisible();
    const after = await state();
    expect([after.skins.groupKey, after.birdies.groupKey, after.theirs.groupKey], "a refused rename moved something").toEqual([TO, TO, OTHER]);
    expect(after.theirs.entrants, "the other crew's pot gained or lost players").toHaveLength(3);
    // The refusal was printed at the foot of the pot's card, below the setup and the list of who
    // paid in, off the screen of the person who pressed Save name at its head (fixed 2026-10-21).
    // The box stays open with what was typed, so the name can be changed and saved again.
    await saidBeside(refused, save, "renaming onto another crew's game");
    await expect(card.locator(".field", { has: page.getByText("What to call it", { exact: true }) }).locator("input"), "a refused name was thrown away").toHaveValue(OTHER);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * A NAMED GAME IS BETWEEN THE PLAYERS IN IT; ONLY THE FIELD'S OWN GAME TAKES IN THE FIELD (Golf, 30 Dec 2026).
 *
 * Three of six are ticked into a birdie pot under a name of their own. The secretary presses "Everyone in the field" on it: the
 * press is answered in words on the game's card, the game is still one people are ticked into, and the three are still the three.
 * Every figure, and the games that do take everyone, are on real rows: `opt-out-pots.audit.test.ts`.
 */
test("a game under a name of its own is not set to everyone in the field, and the secretary reads why on its card", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-sge-${testInfo.project.name}`;
  await dropClub(mark).catch(() => {});
  const club = await makeClub(mark);
  const NAME = "Sunday Swindle";
  try {
    const { event, stages, players } = await makeEvent(club, "Saturday Medal", { status: "live", stages: [{}], players: 6 });
    const crew = players.slice(0, 3);
    const birdies = await prisma.sideGame.create({ data: { eventId: event.id, stageId: stages[0].id, kind: "birdies", groupKey: NAME, buyInCents: 200, entryMode: "opt-in" } });
    await prisma.sideGameEntry.createMany({ data: crew.map((p) => ({ sideGameId: birdies.id, playerId: p.id, confirmed: true })) });
    const stored = async () => {
      const g = await prisma.sideGame.findUniqueOrThrow({ where: { id: birdies.id }, include: { entrants: true } });
      return { entryMode: g.entryMode, staked: g.entrants.filter((e) => e.confirmed && !e.excluded).map((e) => e.playerId).sort() };
    };
    await signIn(context, baseURL!, club, event.id);

    await openSideGames(page);
    const card = page.locator(".card", { has: page.locator(".card-title", { hasText: `${NAME} — side game` }) }).last();
    await expect(card, `Side games has no card for ${NAME}`).toBeVisible();
    const choice = card.getByRole("button", { name: "Everyone in the field", exact: true });
    await expect(choice, "the card does not offer how the game fills").toBeVisible();
    await live(choice, "the choice of how the game fills");
    // The answer to this choice is said at the foot of the game's own card, and brought into view.
    const said = card.getByRole("alert").filter({ hasText: /[a-z]/i });
    await expect(said, "CONTROL: a refusal is on the screen before anything was pressed").toHaveCount(0);
    await centre(choice);
    await choice.click();
    await expect(said.first(), "a named game is between the players in it: set to everyone in the field, it was not answered in words").toBeVisible();
    expect(await stored(), "a named game took in the whole field").toEqual({ entryMode: "opt-in", staked: crew.map((p) => p.id).sort() });
    await expect(said.first(), "the answer is not on the screen of the person who pressed").toBeInViewport();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * A GROUP'S GAME KEEPS ITS NAME WHILE AN ASK FROM SOMEBODY NO LONGER IN THE GROUP IS ON IT (QA, 1 Jan 2027).
 *
 * Group 1's skins has two stakes in it and a name put down by somebody the sheet has since drawn into Group 2. One of the two who
 * paid, on her own phone, gives the game a name of its own: she is told why not in the rename box, where Save name was pressed,
 * the game is still Group 1's, and the name put down is still only put down. Real rows: the people file's Part 6.
 */
test("a group's game with a name put down by somebody drawn out of the group is not renamed by its players, and she reads why in the rename box", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "member");
  const mark = `zz-sgf-${testInfo.project.name}`;
  await dropClub(mark).catch(() => {});
  const club = await makeClub(mark);
  const [GROUP, OWN] = ["Group 1", "Lunch Club"];
  try {
    const { event, stages, players } = await makeEvent(club, "Saturday Medal", {
      status: "live", stages: [{}], players: 5, event: { moneyMode: "split", launchedAt: new Date() },
    });
    const stageId = stages[0].id;
    const [she, partner, third, drawnOut, fifth] = players;
    const groups = [
      { name: GROUP, startHole: 1, time: "8:00 AM", playerIds: [she.id, partner.id, third.id] },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [drawnOut.id, fifth.id] },
    ];
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups, byHand: [] }) } });
    const skins = await prisma.skinsPot.create({ data: { eventId: event.id, stageId, groupKey: GROUP, net: true, scope: "full", buyInCents: 500 } });
    await prisma.skinsEntry.createMany({
      data: [
        { potId: skins.id, playerId: she.id, confirmed: true },
        { potId: skins.id, playerId: partner.id, confirmed: true },
        { potId: skins.id, playerId: drawnOut.id, confirmed: false },
      ],
    });
    const stored = async () => {
      const pot = await prisma.skinsPot.findUniqueOrThrow({ where: { id: skins.id }, include: { entrants: true } });
      return {
        name: pot.groupKey,
        staked: pot.entrants.filter((e) => e.confirmed).map((e) => e.playerId).sort(),
        asked: pot.entrants.filter((e) => !e.confirmed).map((e) => e.playerId),
      };
    };
    const asItWas = { name: GROUP, staked: [she.id, partner.id].sort(), asked: [drawnOut.id] };
    const member = await memberSession(event.id, she.email, she.name);
    await signInWith(context, baseURL!, member.session, event.id);

    await page.goto(`/group-games?round=${stageId}&bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn for her").toBeVisible({ timeout: 30_000 });
    const card = page.locator(".card", { has: page.getByText(`${GROUP} — Skins — net · All 18`, { exact: true }) }).last();
    await expect(card, `Side games has no card for ${GROUP}'s skins`).toBeVisible();
    const rename = card.getByRole("button", { name: "Rename", exact: true });
    await live(rename, "Rename");
    await centre(rename);
    await rename.click();
    const box = card.locator(".field", { has: page.getByText("What to call it", { exact: true }) }).locator("input");
    await expect(box).toHaveValue(GROUP);
    await box.fill(OWN);
    const save = card.getByRole("button", { name: "Save name", exact: true });
    await save.click();
    const refused = card.locator(".form-error").filter({ hasText: /[a-z]/i });
    await expect(refused.first(), "a group's game keeps its name while an ask from somebody no longer in the group is on it: the rename was not answered in words").toBeVisible();
    expect(await stored(), "the game was renamed, or the name put down was moved").toEqual(asItWas);
    await saidBeside(refused.first(), save, "renaming a group's game with an outside ask on it");
    await expect(box, "the name she typed was thrown away").toHaveValue(OWN);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * SOMEBODY DRAWN INTO A GROUP BEFORE PLAY IS PUT INTO ITS LOW NET BY THE DESK, ON SIDE GAMES (Golf, 8 Dec 2026: out until ticked in).
 *
 * Group 1's four agreed a low net at $5 and each paid. One of them withdraws and a fifth player is drawn into Group 1 in his
 * place. The secretary opens Side games: the group's card has her name on its list, not in yet. The secretary presses it: she is
 * in the pot on the card, her stake is counted, and both are so after a reload.
 *
 * By hand: four stakes of $5 were paid, and leaving is not a refund, so the one who left still counts: "In the pot (4)", $20.
 * Her tick is the fifth: "In the pot (5)", five paid rows, 5 x $5 = $25. The settle-up, and who else may and may not tick, are on
 * real rows: the people file, "the group's low net, ticked in".
 */
test("the desk ticks somebody drawn into a group into its low net on Side games, her stake is counted, and it is so after a reload", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-sgn-${testInfo.project.name}`;
  await dropClub(mark).catch(() => {});
  const club = await makeClub(mark);
  const GROUP = "Group 1";
  try {
    const { event, stages, players } = await makeEvent(club, "Saturday Medal", { status: "live", stages: [{}], players: 7 });
    const stageId = stages[0].id;
    const [one, two, three, gone, newcomer, six, seven] = players;
    const agreed = [one, two, three, gone].map((p) => p.id);
    const groups = [
      { name: GROUP, startHole: 1, time: "8:00 AM", playerIds: [one.id, two.id, three.id, newcomer.id] },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [six.id, seven.id] },
    ];
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups, byHand: [] }) } });
    const lowNet = await prisma.sideGame.create({ data: { eventId: event.id, stageId, kind: "low-net", groupKey: GROUP, buyInCents: 500, entryMode: "opt-in", agreedWith: agreed } });
    await prisma.sideGameEntry.createMany({ data: agreed.map((playerId) => ({ sideGameId: lowNet.id, playerId, confirmed: true })) });
    await prisma.player.update({ where: { id: gone.id }, data: { status: "withdrawn" } });
    const paid = async () =>
      (await prisma.sideGameEntry.findMany({ where: { sideGameId: lowNet.id, confirmed: true, excluded: false }, select: { playerId: true } })).map((r) => r.playerId).sort();
    const withHer = [...agreed, newcomer.id].sort();
    await signIn(context, baseURL!, club, event.id);

    await page.goto(`/group-games?round=${stageId}&bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn for the desk").toBeVisible({ timeout: 30_000 });
    const card = page.locator(".card", { has: page.locator(".card-title", { hasText: `${GROUP} — side game` }) }).last();
    await expect(card, `Side games has no card for ${GROUP}'s low net`).toBeVisible();
    await expect(card.getByLabel("Stake for Low net"), "the card is not the low net at $5").toHaveValue(/^5(\.00)?$/);
    await expect(card, "CONTROL: four paid in, one of whom has left with his stake in").toContainText("In the pot (4)");
    const hers = card.getByRole("button", { name: newcomer.name, exact: true });
    await expect(hers, "the desk's card of the group's low net does not have somebody drawn into the group on its list").toBeVisible();
    await expect(hers, "CONTROL: she is in the pot before anybody ticked her").toHaveAttribute("aria-pressed", "false");
    // The list's own buttons, found without their names: the page is live once React holds one of them.
    await live(card.locator("button[aria-pressed]"), "the low net's list of who is in");
    await hers.scrollIntoViewIfNeeded();
    await hers.click();
    await expect.poll(paid, { timeout: 20_000, message: "the desk ticked somebody drawn into the group into its low net, and the club did not keep the tick" }).toEqual(withHer);
    await expect(hers, "she is not shown as in the pot on the card").toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await expect(card, "her stake is not counted on the card: five paid, 5 x $5").toContainText("In the pot (5)");
    await page.reload();
    await expect(card, `Side games has no card for ${GROUP}'s low net after a reload`).toBeVisible({ timeout: 30_000 });
    await expect(hers, "she is not shown as in the pot after a reload").toHaveAttribute("aria-pressed", "true");
    await expect(card, "her stake is not counted after a reload").toContainText("In the pot (5)");
    const held = await paid();
    expect(held, "the club does not hold her stake after a reload").toEqual(withHer);
    expect(held.length * 500, "five stakes of $5 is $25").toBe(2500);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * A GROUP'S EVERYONE-IN GAME IS BEGUN BY THE FIRST SCORE OF ANYBODY WITH A STAKE IN IT (Golf, 30 Dec 2026; QA, 2 Jan 2027).
 *
 * Group 2's four agreed a birdie pot at $5 with everybody of the group in. One of them is then drawn into Group 1 and somebody of
 * Group 1 into Group 2, and the desk ticks that newcomer in. One of the four, on her own phone, has Side games open:
 *   nobody has a score                     her card is live: the stake box can be typed in, and nothing says the game has started;
 *   a first hole in Group 1, by somebody
 *   who is not in the game                 the same: that score is not one of this game's;
 *   the newcomer's first hole              the card says the game has started and that the organizer changes it now; its stake
 *                                          box, its Remove and her own name on its list are greyed, and she is still in.
 *
 * By hand: everybody of the four is in without being asked, which is four, and the desk's tick is a fifth: "In the pot (5)",
 * 5 x $5 = $25, before and after. The door she would press, and the money, are on real rows: "with Dot ticked in by the desk".
 */
test("a group's everyone-in game, begun by the first score of somebody the desk ticked in, is drawn to one of its players as begun, and nothing on her card takes her out", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the phone, where a player keeps her games");
  const errors: string[] = [];
  watchPageErrors(page, errors, "member");
  const mark = `zz-sgb-${testInfo.project.name}`;
  await dropClub(mark).catch(() => {});
  const club = await makeClub(mark);
  const GROUP = "Group 2";
  const BEGUN = "This game has started, so only the organizer can change it. Ask them.";
  try {
    const { event, stages, players } = await makeEvent(club, "Saturday Medal", {
      status: "live", stages: [{}], players: 8, event: { moneyMode: "split", launchedAt: new Date() },
    });
    const stageId = stages[0].id;
    const [ann, bea, cat, tickedIn, she, fay, gus, drawnOut] = players;
    const four = [she, fay, gus, drawnOut].map((p) => p.id);
    const groups = [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [ann.id, bea.id, cat.id, drawnOut.id] },
      { name: GROUP, startHole: 1, time: "8:10 AM", playerIds: [she.id, fay.id, gus.id, tickedIn.id] },
    ];
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups, byHand: [] }) } });
    // The desk's tick is a paid row of her own; the four have none, and need none where everybody is in.
    const game = await prisma.sideGame.create({
      data: {
        eventId: event.id, stageId, kind: "birdies", groupKey: GROUP, buyInCents: 500, entryMode: "opt-out", agreedWith: four,
        entrants: { create: [{ playerId: tickedIn.id, confirmed: true }] },
      },
    });
    const rows = async () => (await prisma.sideGameEntry.findMany({ where: { sideGameId: game.id }, select: { playerId: true, confirmed: true, excluded: true } }));
    const asTicked = [{ playerId: tickedIn.id, confirmed: true, excluded: false }];
    const firstHole = (playerId: string) =>
      prisma.scorecard.create({ data: { eventId: event.id, stageId, playerId, strokes: JSON.stringify([5, ...new Array(17).fill(null)]), status: "entered" } });
    const member = await memberSession(event.id, she.email, she.name);
    await signInWith(context, baseURL!, member.session, event.id);

    await page.goto(`/group-games?round=${stageId}&bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn for her").toBeVisible({ timeout: 30_000 });
    const card = page.locator(".card", { has: page.locator(".card-title", { hasText: `${GROUP} — side game` }) }).last();
    const box = card.getByLabel("Stake for Birdie pot");
    const remove = card.getByRole("button", { name: "Take Birdie pot off this round" });
    const herName = card.getByRole("button", { name: she.name, exact: true });
    await expect(box, "Side games draws her no box for the game she is in").toHaveValue(/^5(\.00)?$/, { timeout: 30_000 });
    await expect(card, "the four who agreed it and the desk's tick are not the five in it").toContainText("In the pot (5)");
    await expect(box, "CONTROL: nobody has a score, and her box is greyed").toBeEnabled();
    await expect(card, "CONTROL: nobody has a score, and the card says the game has started").not.toContainText("This game has started");

    // A first hole in Group 1, by somebody who is not in this game.
    await firstHole(ann.id);
    await page.reload();
    await expect(box, "Side games draws her no box after a reload").toHaveValue(/^5(\.00)?$/, { timeout: 30_000 });
    await expect(box, "CONTROL: a score of somebody who is not in the game greyed her box").toBeEnabled();
    await expect(card, "CONTROL: a score of somebody who is not in the game began it").not.toContainText("This game has started");

    // The first hole of the newcomer the desk ticked in.
    await firstHole(tickedIn.id);
    await page.reload();
    await expect(card, "a game is begun by the first score of anybody with a stake in it: her card does not say it has started").toContainText(BEGUN, { timeout: 30_000 });
    await expect(box, "the stake can still be typed over").toBeDisabled();
    await expect(box).toHaveValue(/^5(\.00)?$/);
    await expect(remove, "Remove can still be pressed").toBeDisabled();
    await expect(herName, "her own name on the list can still be pressed").toBeDisabled();
    await expect(herName, "she is no longer shown as in it").toHaveAttribute("aria-pressed", "true");
    await expect(card, "the five in it are not five once it has begun").toContainText("In the pot (5)");
    expect(await rows(), "a row moved on a game nobody pressed").toEqual(asTicked);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * A SECOND GAME STARTED UNDER A GROUP'S NAME IS BETWEEN THE PEOPLE WHO AGREED THE FIRST (Golf Product Lead, 28 Dec 2026).
 *
 * Group 3's birdie pot at $5 was agreed and paid by two players. The sheet has since drawn one of them into Group 2 and somebody
 * else into Group 3. One of the two, on her own phone, starts a low net at $5 under the group's name from her Money screen: her
 * form has her own name and the other who agreed, and not the newcomer. She ticks the other and starts it. The low net is
 * written down between those two, both are in it, her Side games shows it on the group's card, and the newcomer's Side games
 * has no card for the group.
 *
 * By hand: $5 each and two in: two paid rows, 2 x $5 = $10. The door's other answers are on real rows: the people file, "a second
 * game started under Group 3's name after the redraw".
 */
test("a low net started by a player under her group's name is between the two who agreed the group's first game, and somebody drawn into the group since is not shown it", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the phone, where a player starts a game");
  const errors: string[] = [];
  watchPageErrors(page, errors, "member");
  const mark = `zz-sgc-${testInfo.project.name}`;
  await dropClub(mark).catch(() => {});
  const club = await makeClub(mark);
  const GROUP = "Group 3";
  try {
    const { event, stages, players } = await makeEvent(club, "Saturday Medal", {
      status: "live", stages: [{}], players: 7, event: { moneyMode: "split", launchedAt: new Date() },
    });
    const stageId = stages[0].id;
    const [ann, bea, cat, drawnIn, she, other, gus] = players;
    const two = [she.id, other.id].sort();
    const groups = [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [ann.id, bea.id] },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [cat.id, other.id, gus.id] },
      { name: GROUP, startHole: 1, time: "8:20 AM", playerIds: [she.id, drawnIn.id] },
    ];
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups, byHand: [] }) } });
    await prisma.sideGame.create({
      data: {
        eventId: event.id, stageId, kind: "birdies", groupKey: GROUP, buyInCents: 500, entryMode: "opt-in", agreedWith: two,
        entrants: { create: two.map((playerId) => ({ playerId, confirmed: true })) },
      },
    });
    const theLowNet = async () => {
      const g = await prisma.sideGame.findFirst({
        where: { stageId, kind: "low-net", groupKey: GROUP },
        select: { buyInCents: true, agreedWith: true, entrants: { where: { confirmed: true, excluded: false }, select: { playerId: true } } },
      });
      return g && { buyInCents: g.buyInCents, between: [...g.agreedWith].sort(), paid: g.entrants.map((e) => e.playerId).sort() };
    };
    const member = await memberSession(event.id, she.email, she.name);
    const newcomer = await memberSession(event.id, drawnIn.email, drawnIn.name);
    await signInWith(context, baseURL!, member.session, event.id);

    await page.goto(`/me/money?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Money", exact: true }), "her Money screen has not drawn").toBeVisible({ timeout: 30_000 });
    const form = page.locator("section.card", { has: page.locator(".card-title", { hasText: "Start a side game" }) });
    const opener = page.locator("button", { hasText: "Start a side game" });
    const more = page.locator("summary", { hasText: /^More:/ });
    await expect(opener.or(more).first(), "her Money screen has nowhere to start a side game").toBeAttached({ timeout: 30_000 });
    await live(opener.or(more), "her Money screen");
    if (!(await opener.first().isVisible())) await more.first().click();
    await opener.first().click();
    await expect(form, "Start a side game did not open").toBeVisible();
    await form.getByRole("button", { name: "Low net", exact: true }).click();
    await form.getByLabel("What to call it").fill(GROUP);
    await form.getByLabel("Buy-in").fill("5");
    const hers = form.getByRole("button", { name: other.name, exact: true });
    await expect(hers, "her form does not have the other who agreed the group's first game").toBeVisible();
    await expect(hers).toHaveAttribute("aria-pressed", "false");
    await expect(form.getByRole("button", { name: drawnIn.name, exact: true }), "her form has somebody drawn into the group since, who agreed nothing under its name").toHaveCount(0);
    await hers.click();
    expect(await theLowNet(), "CONTROL: a low net stood under the name before she started one").toBeNull();
    await form.getByRole("button", { name: "Start it with 2", exact: true }).click();
    await expect.poll(theLowNet, { timeout: 20_000, message: "the low net was not started at $5, between the two who agreed the group's first game, with both in it" }).toEqual({
      buyInCents: 500, between: two, paid: two,
    });

    // Her own Side games has it on the group's card.
    await page.goto(`/group-games?round=${stageId}&bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn for her").toBeVisible({ timeout: 30_000 });
    const cardOn = (p: Page) => p.locator(".card", { has: p.locator(".card-title", { hasText: `${GROUP} — side game` }) });
    await expect(cardOn(page).last().getByLabel("Stake for Low net"), "CONTROL: her own Side games does not show the low net she started, at $5").toHaveValue(/^5(\.00)?$/, { timeout: 30_000 });

    // Somebody drawn into the group since, on her own phone.
    const theirs = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signInWith(theirs, baseURL!, newcomer.session, event.id);
      const phone = await theirs.newPage();
      watchPageErrors(phone, errors, "drawn in since");
      await phone.goto(`/group-games?round=${stageId}&bust=${Date.now()}`);
      await expect(phone.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn for somebody drawn in since").toBeVisible({ timeout: 30_000 });
      await expect(phone.getByText(/Games that are not the club/).first(), "her Side games has not drawn what it is for").toBeVisible();
      await expect(cardOn(phone), "a game started under the group's name is shown to somebody drawn into the group since").toHaveCount(0);
    } finally {
      await theirs.close();
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * AN EVERYONE-IN CONTEST ON A KNOCKOUT ROUND BEGINS WITH THE ROUND'S FIRST TIE DECIDED (QA, 2 Jan 2027).
 *
 * Four qualify from a medal for a knockout, and a closest to the pin at $5 is on the knockout round with everyone in. One of the
 * four has not handed her stake over, so her Money screen has a button on it. Every card of the medal is in and no tie has been
 * played: she presses, and she is out. The first tie is then decided on another screen. She presses to come back: she is told
 * the game has started, beside the contest, and she is still out.
 *
 * By hand: four at $5 with everyone in, less hers, which the desk has not got: three stakes, $15. Her going out moves no stake,
 * so it is three and $15 throughout; the figures are on real rows ("a closest to the pin on a knockout round").
 */
test("a player goes out of an everyone-in contest on a knockout round before any tie is decided, and once the first is decided her Money screen says it has started", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the phone, where a player keeps her games");
  const errors: string[] = [];
  watchPageErrors(page, errors, "member");
  const mark = `zz-sgk-${testInfo.project.name}`;
  await dropClub(mark).catch(() => {});
  const club = await makeClub(mark);
  const PIN = "Pin on the seventh";
  const STARTED = "This game has started, so only the organizer can change who is in it. Ask them.";
  try {
    const { event, stages, players } = await makeEvent(club, "Medal and Knockout", {
      status: "live",
      stages: [
        { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
        { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
      ],
      players: 4,
      event: { shape: "series", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", moneyMode: "split", launchedAt: new Date() },
    });
    const [medal, knockout] = stages;
    // Every card of the medal is in and approved, the medal is closed, and the draw is the four as they were entered.
    await prisma.scorecard.createMany({
      data: players.map((p, i) => ({ eventId: event.id, stageId: medal.id, playerId: p.id, strokes: JSON.stringify(CARD_PARS.map((par, hole) => par + (hole < i ? 1 : 0))), status: "approved" })),
    });
    await prisma.stage.update({ where: { id: medal.id }, data: { closedAt: new Date() } });
    await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: JSON.stringify(players.map((p) => p.id)) } });
    const she = players[3];
    const pin = await prisma.contest.create({
      data: {
        eventId: event.id, stageId: knockout.id, kind: "closest-pin", name: PIN, hole: 7, buyInCents: 500, entryMode: "opt-out",
        entrants: { create: [{ playerId: she.id, confirmed: false }] },
      },
    });
    const hers = async () => (await prisma.contestEntry.findMany({ where: { contestId: pin.id }, select: { playerId: true, confirmed: true, excluded: true } }));
    const out = [{ playerId: she.id, confirmed: false, excluded: true }];
    const member = await memberSession(event.id, she.email, she.name);
    await signInWith(context, baseURL!, member.session, event.id);

    await page.goto(`/me/money?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { level: 1, name: "Money", exact: true }), "her Money screen has not drawn").toBeVisible({ timeout: 30_000 });
    const line = page.locator("section", { hasText: "Decided on the day" }).locator("div", { hasText: PIN }).filter({ has: page.locator("button") }).last();
    const button = line.locator("button");
    await expect(button, "her Money screen has no button on the closest to the pin").toHaveText("Asked to join", { timeout: 30_000 });
    await live(button, "her button on the closest to the pin");
    // Where her Money screen keeps its games under "More", she opens that first.
    if (!(await button.isVisible())) await page.locator("summary", { hasText: /^More:/ }).first().click();
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await expect.poll(hers, { timeout: 20_000, message: "every card of the medal is in and no tie is decided: she pressed to go out of the knockout round's contest, and is not out" }).toEqual(out);
    await expect(button, "her Money screen does not show her as out").toHaveText(/^I(’|')m in$/, { timeout: 20_000 });
    await expect(line.getByRole("alert"), "CONTROL: she was answered with a refusal for a press that was taken").toHaveCount(0);

    // The first tie of the draw is decided on another screen, after hers was drawn.
    const tie = buildBracket("winners", players.map((p) => ({ id: p.id, name: p.name, handicap: p.handicap, seed: p.seed })), {}).rounds[0].matches[0];
    await prisma.bracketWinner.create({
      data: { eventId: event.id, key: tie.key, winnerId: tie.a.playerId!, result: "3&2", players: `${tie.a.playerId}|${tie.b.playerId}` },
    });
    await button.click();
    await expect(line.getByRole("alert"), "the knockout round's first tie is decided: she pressed to come back, and is not told the game has started").toHaveText(STARTED, { timeout: 20_000 });
    expect(await hers(), "she came back into a contest that has started").toEqual(out);
    await expect(button).toHaveText(/^I(’|')m in$/);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

// R8a/R8b: with the redesign shown, the groups' games are a section of Winners & money, and a crew's game is renamed there.
test.describe("@redesign", () => {
  test("a crew's game is renamed in the groups' games on Winners & money, and the name is kept after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-r8a-sgr-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const [FROM, TO] = ["Sunday Swindle", "Lunch Club"];
    try {
      const { event, stages, players } = await makeEvent(club, "Saturday Medal", { status: "live", stages: [{}], players: 6 });
      const stageId = stages[0].id;
      const skins = await prisma.skinsPot.create({ data: { eventId: event.id, stageId, groupKey: FROM, net: true, scope: "full", buyInCents: 500 } });
      await prisma.skinsEntry.createMany({ data: players.slice(0, 3).map((p) => ({ potId: skins.id, playerId: p.id })) });
      await signIn(context, baseURL!, club, event.id);
      const potCard = (name: string) => page.locator(".card", { has: page.getByText(`${name} — Skins — net · All 18`, { exact: true }) }).last();
      const open = async () => {
        await page.goto(consoleUrl("/group-games", "build"));
        await page.locator("h1").first().waitFor({ state: "visible", timeout: 30_000 });
        // With Winners & money shown the old door still OPENS on its own path (R8b) and points at the groups' games there: press the link.
        expect(new URL(page.url()).pathname, "the old door did not open on its own path — not signed in?").toBe("/group-games");
        await page.getByRole("link", { name: /Groups.+ side games/ }).first().click();
        await expect(page).toHaveURL(/\/money\?.*#groups/);
        await expect(page.locator("#groups"), "the groups' games are not a section of Winners & money").toBeVisible();
      };
      await open();
      const card = potCard(FROM);
      await expect(card, `Side games has no card for ${FROM}`).toBeVisible();
      const rename = card.getByRole("button", { name: "Rename", exact: true });
      await centre(rename);
      await rename.click();
      await card.locator(".field", { has: page.getByText("What to call it", { exact: true }) }).locator("input").fill(TO);
      await card.getByRole("button", { name: "Save name", exact: true }).click();
      await expect
        .poll(async () => (await prisma.skinsPot.findUniqueOrThrow({ where: { id: skins.id } })).groupKey, { message: "the pot did not move to the new name" })
        .toBe(TO);
      await expect(potCard(TO), "the new name is not on Side games before the reload").toBeVisible();
      await page.reload();
      await expect(potCard(TO), "the new name is not on Side games after a reload").toBeVisible();
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  /**
   * SOMEBODY DRAWN INTO A GROUP BEFORE PLAY IS PUT INTO ITS SKINS GAME BY THE DESK (Golf, 28 Dec 2026).
   *
   * Group 1's four agreed a game under the name and each paid $5 into its skins. One of them withdraws and a fifth player is
   * drawn into Group 1 in her place. The secretary opens the groups' games on Winners & money, opens who paid in on Group 1's
   * skins card, ticks the newcomer and saves: she is in the pot on the card, the club holds her stake, and both are so after a
   * reload. The money, and who else may and may not, are on real rows: the people file's Part 5.
   */
  test("the desk ticks somebody drawn into a group into its skins game on Winners & money, and the tick is there after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-r8a-sgd-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const GROUP = "Group 1";
    try {
      const { event, stages, players } = await makeEvent(club, "Saturday Medal", { status: "live", stages: [{}], players: 7 });
      const stageId = stages[0].id;
      const [one, two, three, gone, newcomer, six, seven] = players;
      const agreed = [one, two, three, gone].map((p) => p.id);
      const groups = [
        { name: GROUP, startHole: 1, time: "8:00 AM", playerIds: [one.id, two.id, three.id, newcomer.id] },
        { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [six.id, seven.id] },
      ];
      await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify({ savedAt: "", startType: "tee", groups, byHand: [] }) } });
      await prisma.sideGame.create({ data: { eventId: event.id, stageId, kind: "birdies", groupKey: GROUP, buyInCents: 0, agreedWith: agreed } });
      const skins = await prisma.skinsPot.create({ data: { eventId: event.id, stageId, groupKey: GROUP, net: true, scope: "full", buyInCents: 500 } });
      await prisma.skinsEntry.createMany({ data: agreed.map((playerId) => ({ potId: skins.id, playerId, confirmed: true })) });
      await prisma.player.update({ where: { id: gone.id }, data: { status: "withdrawn" } });
      const herStake = async () => (await prisma.skinsEntry.findFirst({ where: { potId: skins.id, playerId: newcomer.id }, select: { confirmed: true } }))?.confirmed ?? false;
      await signIn(context, baseURL!, club, event.id);

      await page.goto(consoleUrl("/group-games", "build"));
      await page.locator("h1").first().waitFor({ state: "visible", timeout: 30_000 });
      expect(new URL(page.url()).pathname, "the old door did not open on its own path — not signed in?").toBe("/group-games");
      await page.getByRole("link", { name: /Groups.+ side games/ }).first().click();
      await expect(page).toHaveURL(/\/money\?.*#groups/);
      await expect(page.locator("#groups"), "the groups' games are not a section of Winners & money").toBeVisible();
      const potCard = () => page.locator(".card", { has: page.getByText(`${GROUP} — Skins — net · All 18`, { exact: true }) }).last();
      const card = potCard();
      await expect(card, `Winners & money has no card for ${GROUP}'s skins`).toBeVisible();
      const change = card.getByRole("button", { name: "Change", exact: true });
      await live(change, "who paid in, on the skins card");
      await expect(card, "CONTROL: the newcomer is named on the card before anybody ticked her").not.toContainText(newcomer.name);
      await centre(change);
      await change.click();
      // The tick is drawn by its label (the box itself is not on screen), so the label is what a finger presses.
      const hers = card.locator("label.radio", { hasText: newcomer.name });
      await expect(hers, "the desk's card of the group's skins game does not offer somebody drawn into the group").toBeVisible();
      await hers.click();
      await expect(card.getByRole("checkbox", { name: newcomer.name })).toBeChecked();
      await card.getByRole("button", { name: "Save who paid in", exact: true }).click();
      await expect.poll(herStake, { timeout: 20_000, message: "the desk ticked somebody drawn into the group into its skins game, and the club did not keep the tick" }).toBe(true);
      await expect(change, "the list did not close on a Save that was taken").toHaveText("Change", { timeout: 20_000 });
      await expect(card, "she is not among those in the pot on the card").toContainText(newcomer.name);
      await page.reload();
      await expect(potCard(), `Winners & money has no card for ${GROUP}'s skins after a reload`).toBeVisible({ timeout: 30_000 });
      await expect(potCard(), "she is not among those in the pot after a reload").toContainText(newcomer.name);
      expect(await herStake(), "the club does not hold her stake after a reload").toBe(true);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
