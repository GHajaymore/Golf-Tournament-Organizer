import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, centre, saidBeside } from "./rounds-fixture";
import { live } from "./live";
import { consoleUrl } from "../src/lib/console-url";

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
