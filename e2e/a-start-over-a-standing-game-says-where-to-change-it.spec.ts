import { createHmac } from "node:crypto";
import { test, expect, type Browser, type Page, type TestInfo } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * A PLAYER'S START OVER A GAME THAT ARRIVED AFTER HIS FORM WAS DRAWN SAYS WHERE TO CHANGE IT; A GAME HE IS NOT SHOWN GIVES HIS FORM
 * NOTHING (piece D of D19-UNTOUCHED-BOX). Hard cases written before the build, by the Test Engineer, not the builder, from Golf's
 * "Stake on Money" 1 and "Gaps decided" (b) (23 Dec: the room's name is a link, the clause "started on another screen" gone), "Piece
 * D: consent and wording" 1 and "Piece D: four more" 1 and 4 (a player's form holds himself, the same store's people under the name
 * and nobody else; the line `You start it with yourself in. The organizer can add anybody else.`), and the Principal Engineer's
 * Amendment, A2 (`under` is built only from the games he is shown).
 *
 *   SB-L   Perpetua, a player, opens Start a side game on her own Money, Larch four, Birdie pot, $20. Another screen then starts
 *          Larch four's Birdie pot at $15 with her and Ambrose. She presses Start it: the form says
 *          `Larch four already has a Birdie pot at $15 a player. Change it on Side games.`, `Side games` is a link to this round's
 *          games, and it opens Side games with Larch four's card and its `Stake for Birdie pot` box at 15. Nothing was written.
 *   SB-F4  Lettice, a player in no game, types `zz Friday four` (Perpetua and Ambrose's Birdie pot at $15, which she is not shown):
 *          the form lists her alone, names neither of them, says nothing of the game, and leaves Start it open (the door answers
 *          her with the name sentence: SB-1e, at the door).
 *
 * The door's rows (every sentence, rule 4, the lock first) are `a-money-or-settings-press-keeps-what-it-did-not-send.audit.test.ts`;
 * the form's own rows are `a-side-game-starts-in-one-press.test.tsx`. RED on main: today's form shows a player the whole field, its
 * button counts two ticks, the door re-prices the game, and no link is said.
 *
 * Its own club, marked zz-sbl, invented names, `@example.invalid`, removed in a `finally`. One size, the phone: a player starts a
 * game on the first tee, and the refusal is the server's answer, the same at every width.
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
const MARK = "zz-sbl";
const LARCH_FOUR = "Larch four";
const FRIDAY_FOUR = "zz Friday four";
const PLAYER_LINE = "You start it with yourself in. The organizer can add anybody else.";

test.afterAll(async () => {
  await prisma.$disconnect();
});

async function sweep() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

/** A live medal in its own club with three players; Perpetua (p0) and Lettice (p2) are members who sign in as themselves. */
async function aClub() {
  await sweep();
  const member = (n: number) => `${MARK}-p${n}@example.invalid`;
  const users = await Promise.all(
    [0, 2].map((n) => prisma.user.create({ data: { email: member(n), name: `Zz member ${n}`, password: "x:unusable", emailVerifiedAt: new Date() } })),
  );
  const org = await prisma.organization.create({
    data: { name: `${MARK} club`, kind: "club", members: { create: users.map((u) => ({ userId: u.id, role: "member" })) } },
  });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} medal`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      status: "live", launchedAt: new Date(), moneyMode: "split", shareToken: `${MARK}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" } });
  const people: { id: string; name: string }[] = [];
  for (const [i, name] of ["Zz Perpetua Hollowell", "Zz Ambrose Quennell", "Zz Lettice Varrow"].entries()) {
    const p = await prisma.player.create({ data: { eventId: event.id, name, email: member(i), seed: i + 1, status: "confirmed", handicap: 10 + i } });
    people.push({ id: p.id, name });
  }
  // The field's own pot, as a medal with money has: what gives every player the Money screen.
  await prisma.sideGame.create({ data: { eventId: event.id, stageId: stage.id, kind: "low-net", buyInCents: 500, groupKey: "", createdBy: "zz" } });
  return { eventId: event.id, stageId: stage.id, people, perpetua: users[0].id, lettice: users[1].id };
}

/** A player's phone, signed in as herself, on her tournament. */
async function phoneOf(browser: Browser, testInfo: TestInfo, baseURL: string, userId: string, eventId: string) {
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  await context.addCookies([
    { name: "ng_session", value: sign(signedInNow(userId)), url: baseURL },
    { name: "ng_active_event", value: sign(eventId), url: baseURL },
  ]);
  return context;
}

/** Her Money, with Start a side game opened: pressed until the form is there, as a press before the page is ready does nothing. */
async function openStartForm(page: Page) {
  await page.goto("/me/money");
  await expect(page.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible({ timeout: 30_000 });
  const more = page.locator("summary", { hasText: /^More:/ });
  if (await more.count()) await more.first().click();
  const form = page.locator("section.card", { has: page.locator(".card-title", { hasText: "Start a side game" }) });
  await expect(async () => {
    if (!(await form.isVisible())) await page.getByRole("button", { name: "Start a side game" }).click();
    await expect(form).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 30_000 });
  return form;
}

test("SB-L a player's start over a game that arrived after her form was drawn: the ruled sentence, and Side games as the link to its box", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "one size: the refusal is the server's answer, the same at every width");
  test.setTimeout(120_000);
  const errors: string[] = [];
  try {
    const club = await aClub();
    const [perpetua, ambrose] = club.people;
    const games = () =>
      prisma.sideGame.findMany({ where: { stageId: club.stageId, kind: "birdies", groupKey: LARCH_FOUR }, select: { buyInCents: true, stakeNote: true, entrants: { select: { playerId: true } } } });
    const context = await phoneOf(browser, testInfo, baseURL!, club.perpetua, club.eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "member");
      const form = await openStartForm(page);
      await form.getByRole("button", { name: "Birdie pot", exact: true }).click();
      await form.getByLabel("What to call it").fill(LARCH_FOUR);
      await form.getByLabel("Buy-in").fill("20");
      await expect(form, "a player's form does not say who can add the others").toContainText(PLAYER_LINE);

      // Another screen starts Larch four's Birdie pot at $15 with Perpetua and Ambrose, after her form was drawn.
      expect(await games(), "CONTROL: a game stood under the name before the other screen started one").toEqual([]);
      await prisma.sideGame.create({
        data: {
          eventId: club.eventId, stageId: club.stageId, kind: "birdies", groupKey: LARCH_FOUR, buyInCents: 1500, createdBy: "zz",
          entrants: { create: [perpetua, ambrose].map((p) => ({ playerId: p.id })) },
        },
      });
      await form.getByRole("button", { name: "Start it", exact: true }).click();

      const main = page.getByRole("main");
      await expect(main, "the refusal is not the ruled sentence, said where she pressed").toContainText(
        /Larch four already has a Birdie pot at \$15(\.00)? a player\. Change it on Side games\./,
        { timeout: 20_000 },
      );
      await expect(main, "the sentence still says who started it").not.toContainText("started on another screen");
      const link = main.getByRole("link", { name: "Side games", exact: true });
      await expect(link, "the room's name is not a link to this round's games").toHaveAttribute("href", `/group-games?round=${club.stageId}`);
      const [game] = await games();
      expect({ buyInCents: game?.buyInCents, stakeNote: game?.stakeNote, in: game?.entrants.length }, "the start re-priced the game the other screen started").toEqual({
        buyInCents: 1500, stakeNote: "", in: 2,
      });

      // The link is the door: her own Money has no other way to the box.
      await link.click();
      await expect(page, "the link did not open this round's Side games").toHaveURL(new RegExp(`/group-games\\?round=${club.stageId}$`), { timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1, name: "Side games" })).toBeVisible({ timeout: 30_000 });
      const card = page.locator("section.card, div.card", { has: page.locator(".card-title", { hasText: `${LARCH_FOUR} — side game` }) });
      await expect(card, "Side games draws her no card for the game she is in").toHaveCount(1, { timeout: 30_000 });
      await expect(card.getByLabel("Stake for Birdie pot"), "the box to change it is not there, at the $15 standing").toHaveValue(/^15(\.00)?$/);
      expect((await games()).length, "a second game was made beside the one refused").toBe(1);
    } finally {
      await context.close();
    }
  } finally {
    await sweep();
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("SB-F4 a player types the name of a game she is not shown: her form lists her alone and says nothing of it", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "one size: what the page gives the form is the same at every width");
  test.setTimeout(120_000);
  const errors: string[] = [];
  try {
    const club = await aClub();
    const [perpetua, ambrose, lettice] = club.people;
    // Perpetua and Ambrose's own Birdie pot under an ad-hoc name, at $15, standing before Lettice's page is drawn.
    await prisma.sideGame.create({
      data: {
        eventId: club.eventId, stageId: club.stageId, kind: "birdies", groupKey: FRIDAY_FOUR, buyInCents: 1500, createdBy: "zz",
        entrants: { create: [perpetua, ambrose].map((p) => ({ playerId: p.id })) },
      },
    });
    const context = await phoneOf(browser, testInfo, baseURL!, club.lettice, club.eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "member");
      const form = await openStartForm(page);
      await form.getByRole("button", { name: "Birdie pot", exact: true }).click();
      await form.getByLabel("What to call it").fill(FRIDAY_FOUR);
      // Drawn first, so the absences below are read off a form that has loaded (STANDARDS o).
      await expect(form.getByRole("button", { name: lettice.name }), "her own name is not in the form").toBeVisible();
      for (const other of [perpetua, ambrose]) {
        await expect(form.getByRole("button", { name: other.name }), `the form offers her ${other.name}, of a game she is not shown`).toHaveCount(0);
        await expect(form, `the form names ${other.name}`).not.toContainText(other.name);
      }
      await expect(form, "the form tells her a game she is not shown stands under the name").not.toContainText(/already|called that|15/);
      await expect(form.getByRole("button", { name: "Start it", exact: true }), "the form shut Create over a game it may not name").toBeEnabled();
    } finally {
      await context.close();
    }
  } finally {
    await sweep();
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
