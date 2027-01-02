import { createHmac } from "node:crypto";
import { test, expect, type Browser, type TestInfo } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * A GROUP'S GAME IS SETTLED BEFORE ITS FIRST SCORE, ON THE PLAYER'S OWN SCREEN (Golf, 30 Dec 2026).
 *
 * Perpetua has Side games open before anybody has a score, so Larch four's Birdie pot is still hers to change and its box is live.
 * Ambrose, who is in it with her, has his first hole saved. She types 20 over the 5 and leaves the box. The refusal is said where she
 * typed, the box goes back to 5.00, and the club holds the $5 it held. Drawn again, the card says why, and its box and its Remove are
 * greyed.
 *
 * Every other door, and the money, is on real rows: `a-groups-game-is-settled-before-its-first-score.audit.test.ts`.
 *
 * Its own club for each size it runs at, marked zz-ggs, invented names, `@example.invalid`, removed in a `finally`. The phone, where a
 * player keeps her games, and the desktop, where the same card is laid out in one row.
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
const LARCH_FOUR = "Larch four";
const REFUSED = "This game has started, so only the organizer can change its stake or remove it. Ask them.";
const GREYED = "This game has started, so only the organizer can change it. Ask them.";
/** The sentence that names who has left: his name, and in the same sentence that he has left. */
const WHO_LEFT = /Ambrose Quennell\b[^.]{0,120}\bleft\b/;

test.afterAll(async () => {
  await prisma.$disconnect();
});

async function sweep(mark: string) {
  await prisma.event.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: mark } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
}

/** A live medal in its own club: Perpetua, a member who signs in as herself, and Ambrose, in Larch four's Birdie pot at $5. */
async function aClub(mark: string) {
  await sweep(mark);
  const member = (n: number) => `${mark}-p${n}@example.invalid`;
  const user = await prisma.user.create({ data: { email: member(0), name: "Zz member 0", password: "x:unusable", emailVerifiedAt: new Date() } });
  const org = await prisma.organization.create({ data: { name: `${mark} club`, kind: "club", members: { create: { userId: user.id, role: "member" } } } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${mark} medal`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      status: "live", launchedAt: new Date(), moneyMode: "split", shareToken: `${mark}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" } });
  const ids: string[] = [];
  for (const [i, name] of ["Zz Perpetua Hollowell", "Zz Ambrose Quennell"].entries()) {
    ids.push((await prisma.player.create({ data: { eventId: event.id, name, email: member(i), seed: i + 1, status: "confirmed", handicap: 10 + i } })).id);
  }
  const game = await prisma.sideGame.create({
    data: {
      eventId: event.id, stageId: stage.id, kind: "birdies", groupKey: LARCH_FOUR, buyInCents: 500, createdBy: "zz",
      entrants: { create: ids.map((playerId) => ({ playerId, confirmed: true })) },
    },
  });
  return { eventId: event.id, stageId: stage.id, gameId: game.id, ambrose: ids[1], userId: user.id };
}

/** Her own browser, signed in as herself, on her tournament. */
async function signedIn(browser: Browser, testInfo: TestInfo, baseURL: string, userId: string, eventId: string) {
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  await context.addCookies([
    { name: "ng_session", value: sign(signedInNow(userId)), url: baseURL },
    { name: "ng_active_event", value: sign(eventId), url: baseURL },
  ]);
  return context;
}

test("a stake typed after the first score of the game's people is refused in words, and the card drawn again is greyed and says why", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "small-phone", "the phone and the desktop: the same words at 320px");
  test.setTimeout(120_000);
  const mark = `zz-ggs-${testInfo.project.name}`;
  const errors: string[] = [];
  try {
    const club = await aClub(mark);
    const held = async () => (await prisma.sideGame.findUniqueOrThrow({ where: { id: club.gameId }, select: { buyInCents: true } })).buyInCents;
    const context = await signedIn(browser, testInfo, baseURL!, club.userId, club.eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "member");
      await page.goto(`/group-games?round=${club.stageId}`);
      await expect(page.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn").toBeVisible({ timeout: 30_000 });
      const card = page.locator("section.card, div.card", { has: page.locator(".card-title", { hasText: `${LARCH_FOUR} — side game` }) });
      const box = card.getByLabel("Stake for Birdie pot");
      const remove = card.getByRole("button", { name: "Take Birdie pot off this round" });
      await expect(box, "Side games draws her no box for the game she is in").toHaveValue(/^5(\.00)?$/, { timeout: 30_000 });
      await expect(box, "CONTROL: nobody has a score, and her box is greyed").toBeEnabled();
      await expect(remove, "CONTROL: nobody has a score, and Remove is greyed").toBeEnabled();
      await expect(card, "CONTROL: nobody has a score, and the card says the game has started").not.toContainText("This game has started");
      await live(box, "the Birdie pot's stake");

      // Ambrose's first hole is saved on another phone, after her screen was drawn.
      await prisma.scorecard.create({
        data: { eventId: club.eventId, stageId: club.stageId, playerId: club.ambrose, strokes: JSON.stringify([5, ...new Array(17).fill(null)]), status: "entered" },
      });
      await box.fill("20");
      await box.press("Tab");
      await expect(card, "the refusal is not said on the card, in its words").toContainText(REFUSED, { timeout: 20_000 });
      await expect(box, "the box still holds the figure that was refused").toHaveValue(/^5(\.00)?$/);
      expect(await held(), "the club holds the figure that was refused").toBe(500);

      await page.reload();
      await expect(card, "the card drawn again does not say why it is greyed").toContainText(GREYED, { timeout: 30_000 });
      await expect(box, "the box can still be typed in").toBeDisabled();
      await expect(box).toHaveValue(/^5(\.00)?$/);
      await expect(remove, "Remove can still be pressed").toBeDisabled();
      expect(await held()).toBe(500);
    } finally {
      await context.close();
    }
  } finally {
    await sweep(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * A STAKE STANDS ONCE SOMEBODY WHO PAID IT HAS LEFT (Golf, 30 Dec 2026). A game's price is agreed by everybody in it, and those
 * still playing never change it for somebody who has gone. Ambrose has paid his $5 into Larch four's Birdie pot and withdraws
 * before anybody has a score, after Perpetua's screen was drawn. She types 20 over the 5 and leaves the box: she is told why in
 * words on the card, the box goes back to 5, and the club holds the $5 it held. Every other door, and the money, is on real rows.
 */
test("a stake typed after somebody who paid it has left is answered in words, and the box goes back to what the club holds", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the phone, where a player keeps her games");
  test.setTimeout(120_000);
  const mark = `zz-ggl-${testInfo.project.name}`;
  const errors: string[] = [];
  try {
    const club = await aClub(mark);
    const held = async () => (await prisma.sideGame.findUniqueOrThrow({ where: { id: club.gameId }, select: { buyInCents: true } })).buyInCents;
    const context = await signedIn(browser, testInfo, baseURL!, club.userId, club.eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "member");
      await page.goto(`/group-games?round=${club.stageId}`);
      await expect(page.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn").toBeVisible({ timeout: 30_000 });
      const card = page.locator("section.card, div.card", { has: page.locator(".card-title", { hasText: `${LARCH_FOUR} — side game` }) });
      const box = card.getByLabel("Stake for Birdie pot");
      await expect(box, "Side games draws her no box for the game she is in").toHaveValue(/^5(\.00)?$/, { timeout: 30_000 });
      await expect(box, "CONTROL: nobody has left, and her box is greyed").toBeEnabled();
      await live(box, "the Birdie pot's stake");
      await expect(card, "CONTROL: nobody has left, and the card says somebody has").not.toContainText(WHO_LEFT);

      // Ambrose withdraws after her screen was drawn. His $5 stays in the game: withdrawing is not a refund.
      await prisma.player.update({ where: { id: club.ambrose }, data: { status: "withdrawn" } });
      await box.fill("20");
      await box.press("Tab");
      await expect(card, "a stake stands once somebody who paid it has left: she is not told on the card, in a sentence that names him, who has left").toContainText(WHO_LEFT, { timeout: 20_000 });
      await expect(card, "she is told the game has started, which it has not").not.toContainText("This game has started");
      await expect(box, "the box did not go back to the $5 the club holds").toHaveValue(/^5(\.00)?$/);
      expect(await held(), "the club no longer holds the $5 that was agreed").toBe(500);
    } finally {
      await context.close();
    }
  } finally {
    await sweep(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * THE SAME ON THE SKINS CARD, WHICH HAS A SAVE OF ITS OWN (QA, 2 Jan 2027). Larch four's skins at $5 holds Perpetua's stake and
 * Ambrose's. He withdraws after her screen was drawn. She types 20 and presses Save: she reads who has left beside the Save, the
 * box goes back to 5, and the club holds $5. She then presses Save with nothing typed: nothing is sent, and nothing is said.
 * A box left at 20 would send the 20 again on that second press and be answered again.
 */
test("a buy-in typed on the skins card after somebody who paid it has left goes back to what the club holds, and Save with nothing typed says nothing", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the phone, where a player keeps her games");
  test.setTimeout(120_000);
  const mark = `zz-ggk-${testInfo.project.name}`;
  const errors: string[] = [];
  try {
    const club = await aClub(mark);
    const players = await prisma.player.findMany({ where: { eventId: club.eventId }, select: { id: true } });
    const pot = await prisma.skinsPot.create({
      data: {
        eventId: club.eventId, stageId: club.stageId, net: true, scope: "full", groupKey: LARCH_FOUR, buyInCents: 500,
        entrants: { create: players.map((p) => ({ playerId: p.id, confirmed: true })) },
      },
    });
    const held = async () => (await prisma.skinsPot.findUniqueOrThrow({ where: { id: pot.id }, select: { buyInCents: true } })).buyInCents;
    const context = await signedIn(browser, testInfo, baseURL!, club.userId, club.eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "member");
      // Every press this page sends to the club, counted: a Save that sends nothing is told from one that does.
      const sent: string[] = [];
      page.on("request", (r) => {
        if (r.method() === "POST" && r.headers()["next-action"]) sent.push(r.url());
      });
      await page.goto(`/group-games?round=${club.stageId}`);
      await expect(page.getByRole("heading", { level: 1, name: "Side games" }), "Side games has not drawn").toBeVisible({ timeout: 30_000 });
      const card = page.locator("section.card, div.card", { has: page.locator(".card-title", { hasText: `${LARCH_FOUR} — Skins — net` }) });
      const box = card.getByLabel(/^Buy-in/);
      const save = card.getByRole("button", { name: "Save", exact: true });
      const said = card.getByRole("alert").filter({ hasText: /[a-z]/i });
      await expect(box, "Side games draws her no buy-in box for the skins game she is in").toHaveValue(/^5(\.00)?$/, { timeout: 30_000 });
      await expect(save, "CONTROL: nobody has left, and her Save is greyed").toBeEnabled();
      await live(box, "the skins game's buy-in");
      await expect(said, "CONTROL: a refusal is on the card before anything was pressed").toHaveCount(0);

      // Ambrose withdraws after her screen was drawn. His $5 stays in the game: withdrawing is not a refund.
      await prisma.player.update({ where: { id: club.ambrose }, data: { status: "withdrawn" } });
      await box.fill("20");
      await save.click();
      await expect(said.first(), "a stake stands once somebody who paid it has left: she is not told beside Save, in a sentence that names him, who has left").toContainText(WHO_LEFT, { timeout: 20_000 });
      await expect(box, "the box did not go back to the $5 the club holds").toHaveValue(/^5(\.00)?$/);
      expect(await held(), "the club no longer holds the $5 that was agreed").toBe(500);
      expect(sent.length, "CONTROL: the Save of a typed figure was not counted as a press sent to the club").toBeGreaterThanOrEqual(1);

      // Nothing typed: the box shows the club's own figure, so there is nothing to send and nothing to be told.
      const before = sent.length;
      await save.click();
      await expect(said, "Save with nothing typed was answered with a sentence").toHaveCount(0);
      await expect(save).toBeEnabled();
      await expect(box).toHaveValue(/^5(\.00)?$/);
      expect(await held()).toBe(500);
      expect(sent.length - before, "Save with nothing typed sent a figure to the club").toBe(0);
      await expect(said, "Save with nothing typed was answered with a sentence").toHaveCount(0);
    } finally {
      await context.close();
    }
  } finally {
    await sweep(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
