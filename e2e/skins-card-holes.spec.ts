import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre } from "./rounds-fixture";
import { overflowing, pageSidewaysPx } from "./overflow";

/**
 * A SECOND SKINS GAME, STARTED FROM THE FIRST ONE'S CARD, as the secretary does it on Side games (the Golf Product Lead's ruling of
 * 25 Dec 2026, its cases 1 and 3, read back from the stored rows).
 *
 *   chosen      Holes on Front 9: the button says it starts a Front 9 game, the line says whose list is below, and nothing below it can
 *               be pressed; her ticks stay
 *   started     the Front 9 game is stored with nobody in it, on a card of its own; the first card is All 18 again
 *   paid in     the names she had ticked go into All 18, and the Front 9 game still has nobody
 *
 * At a desk, on a phone and at 320px, where nothing may run past the edge while the longer button and the line are up.
 */
const markFor = (project: string) => `zz-sch-${project}`;
const CREW = "Larch four";

test.describe.configure({ timeout: 150_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-sch-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const cardOf = (page: Page, holes: string) => page.locator(".card", { has: page.getByText(`${CREW} — Skins — gross · ${holes}`, { exact: true }) }).last();

test("Front 9 is started from the All 18 card, and the names ticked there go into All 18", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor(testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Saturday Medal", { status: "live", stages: [{}], players: 4 });
    const stageId = stages[0].id;
    const pot = await prisma.skinsPot.create({ data: { eventId: event.id, stageId, groupKey: CREW, net: false, scope: "full", buyInCents: 600 } });
    await prisma.skinsEntry.createMany({ data: players.slice(0, 2).map((p) => ({ potId: pot.id, playerId: p.id })) });
    const games = async () =>
      Object.fromEntries(
        (await prisma.skinsPot.findMany({ where: { stageId, groupKey: CREW }, include: { entrants: true } })).map((g) => [g.scope, [g.buyInCents, g.entrants.map((e) => e.playerId).sort()]]),
      );
    await signIn(context, baseURL!, club, event.id);
    await page.goto("/group-games");
    expect(new URL(page.url()).pathname, "sent away from Side games: not signed in?").toBe("/group-games");

    const card = cardOf(page, "All 18");
    const change = card.getByRole("button", { name: "Change", exact: true });
    await centre(change);
    await change.click();
    const third = card.locator("label.radio", { hasText: players[2].name });
    await third.click();
    await expect(third.locator("input")).toBeChecked();

    await card.getByLabel("Holes", { exact: true }).selectOption("front");
    const startIt = card.getByRole("button", { name: "Start a Front 9 game", exact: true });
    await expect(startIt).toBeVisible();
    await expect(card.getByText("Below is the All 18 game. To change who is in it, put Holes back to All 18.", { exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: "Save who paid in", exact: true })).toBeDisabled();
    await expect(third.locator("input"), "her tick was thrown away").toBeChecked();
    await expect(third.locator("input")).toBeDisabled();
    expect(await pageSidewaysPx(page), "the page scrolls sideways with the longer button up").toBeLessThanOrEqual(0);
    expect(await overflowing(page), "something runs past the edge").toEqual([]);
    expect(Object.keys(await games()), "choosing Holes wrote something").toEqual(["full"]);

    await centre(startIt);
    await startIt.click();
    await expect(card.getByText("Front 9 game started. It has its own card.", { exact: true })).toBeVisible();
    await expect(card.getByLabel("Holes", { exact: true })).toHaveValue("full");
    await expect(cardOf(page, "Front 9"), "the game started has no card of its own").toBeVisible();
    await expect(cardOf(page, "Front 9").getByText("In the pot — 0 players", { exact: true })).toBeVisible();

    const saveList = card.getByRole("button", { name: "Save who paid in", exact: true });
    await centre(saveList);
    await saveList.click();
    await expect(card.getByText("In the pot — 3 players", { exact: true }), "the list was not saved").toBeVisible();
    expect(await games()).toEqual({ full: [600, players.slice(0, 3).map((p) => p.id).sort()], front: [600, []] });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
