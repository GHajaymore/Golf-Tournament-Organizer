import { test, expect, closeAll, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { PrizesScreen } from "./console/prizes";

/**
 * A SKINS POT: A PLAYER ASKS IN, THE ORGANIZER TAKES THE MONEY, OTHERS ARE
 * ADDED, AND THE POT IS TAKEN OFF.
 *
 * Skins is the commonest side game there is, and the pot is other people's
 * money: who is in it decides who can win it and what it is worth. Four of the
 * five actions behind it — `requestSkinsEntry`, `confirmSkinsEntry`,
 * `setSkinsEntrants`, `removeSkinsPot` — were performed by no browser test (the
 * first measured round, 2026-10-13).
 *
 * The rule the whole thing turns on is one sentence: NOBODY IS IN THE POT
 * UNTIL THEIR MONEY IS. A player putting their name down is an ask; the pot
 * and its size count only what somebody has collected. So:
 *
 *   the stake is set at 5                 → the pot is 5 a head, and empty
 *   a player presses "I'm in"             → they have ASKED: the pot is still
 *                                            empty and worth nothing (the control)
 *   the organizer takes their 5           → one in, a pot of 5, and the
 *                                            player's screen says "You're in"
 *   two more are ticked as paid           → three in, a pot of 15, on both screens
 *   the pot is removed                    → asked first, told how many paid;
 *                                            then gone from both screens
 *
 * WHAT IT CANNOT SEE: who wins a skin. That is the scoring, and the scenario
 * tournaments and the audit suite hold it against the Rules.
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string; partialCard: { stageId: string } };
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const PLAYER = join(process.cwd(), ".e2e", "player.json");
const stageId = data.partialCard.stageId;
const prisma = new PrismaClient();

type Pot = Awaited<ReturnType<typeof pots>>[number];
const pots = () => prisma.skinsPot.findMany({ where: { eventId: data.eventId }, include: { entrants: true } });
let was: Pot[] = [];

test.beforeAll(async () => {
  was = await pots();
});
/** The fixture's pots are every later spec's: they are put back row for row. */
test.afterAll(async () => {
  await prisma.skinsPot.deleteMany({ where: { eventId: data.eventId } });
  for (const { entrants, ...pot } of was) {
    await prisma.skinsPot.create({ data: { ...pot, entrants: { create: entrants.map(({ potId: _potId, ...e }) => e) } } });
  }
  await prisma.$disconnect();
});

const thePot = async () => (await pots()).find((p) => p.stageId === stageId && !p.groupKey);
const paid = async () => (await thePot())?.entrants.filter((e) => e.confirmed).length ?? 0;

test("a player asks into the skins, the organizer takes the money, two more are added, and the pot is removed", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const device = testInfo.project.use;
  // Starts from a pot nobody is in.
  await prisma.skinsEntry.deleteMany({ where: { pot: { eventId: data.eventId, stageId } } });

  const organizer = await browser.newContext({ ...device, baseURL, storageState: ORGANIZER });
  const member = await browser.newContext({ ...device, baseURL, storageState: PLAYER });
  try {
    const desk = await organizer.newPage();
    const phone = await member.newPage();
    watchPageErrors(desk, errors);
    watchPageErrors(phone, errors);

    /** The club's skins card on the prizes screen: the one with a buy-in box. */
    const card = async () => {
      await desk.goto(`/prizes?round=${stageId}&bust=${Date.now()}`);
      const c = desk.locator(".card", { has: desk.getByLabel(/^Buy-in \(/) }).first();
      await expect(c, "the prizes screen has no skins pot to set up").toBeVisible();
      return c;
    };
    /** The pot's line on the player's Money screen: its words, and its button. */
    const line = async (p: Page) => {
      await p.goto(`/me/money?bust=${Date.now()}`);
      await expect(p.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible();
      // The pots are below the one number this screen leads with, behind its "More".
      const more = p.locator("summary", { hasText: /^More:/ });
      if (await more.count()) await more.first().click();
      return p.locator("section", { hasText: "Pots on the scores" }).locator("div", { hasText: /Skins/ }).filter({ has: p.getByRole("button") }).last();
    };

    // ── the stake ───────────────────────────────────────────────────────────
    let pot = await card();
    await pot.getByLabel(/^Buy-in \(/).fill("5");
    await pot.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await thePot())?.buyInCents, { timeout: 20_000, message: "the stake was not stored" }).toBe(500);
    expect(await paid()).toBe(0);

    // ── a player asks: an ask is not a stake ────────────────────────────────
    let mine = await line(phone);
    await expect(mine, "a player cannot see the skins pot to ask into it").toBeVisible();
    await expect(mine).toContainText("$5.00 each");
    await expect(mine).toContainText("0 in");
    await mine.getByRole("button", { name: "I’m in" }).or(mine.getByRole("button", { name: "I'm in" })).click();
    await expect.poll(async () => (await thePot())?.entrants.length, { timeout: 20_000, message: "the ask was not recorded" }).toBe(1);
    expect(await paid(), "CONTROL: a player who only asked is counted as having paid").toBe(0);
    mine = await line(phone);
    await expect(mine.getByRole("button"), "the player's screen does not say they have asked").toHaveText("Asked to join");
    await expect(mine, "CONTROL: an ask put money in the pot").toContainText("$0.00 pot");
    await expect(mine).toContainText("0 in");

    // ── the organizer takes the money ───────────────────────────────────────
    pot = await card();
    await expect(pot, "an empty pot is shown with somebody in it").toContainText(/In the pot — 0 players/i);
    const take = pot.getByRole("button", { name: /— take \$5\.00$/ });
    await expect(take, "the organizer is not shown who asked to join").toHaveCount(1);
    await take.click();
    await expect.poll(paid, { timeout: 20_000, message: "taking the money did not put the player in the pot" }).toBe(1);
    pot = await card();
    await expect(pot).toContainText(/In the pot — 1 player(?!s)/i);
    mine = await line(phone);
    await expect(mine.getByRole("button"), "the player's screen does not say they are in").toHaveText(/You(’|')re in/);
    await expect(mine).toContainText("$5.00 pot");
    await expect(mine).toContainText("1 in");

    // ── two more, ticked by whoever collected ───────────────────────────────
    await pot.getByRole("button", { name: "Change", exact: true }).click();
    const boxes = pot.getByRole("checkbox");
    const total = await boxes.count();
    expect(total, "the field is not offered to tick").toBeGreaterThanOrEqual(3);
    let ticked = 0;
    for (let i = 0; i < total; i += 1) if (await boxes.nth(i).isChecked()) ticked += 1;
    // The tick is drawn by its label (the box itself is not on screen), so the label is what a finger presses.
    const names = pot.locator("label.radio");
    for (let i = 0; i < total && ticked < 3; i += 1) {
      if (!(await boxes.nth(i).isChecked())) {
        await names.nth(i).click();
        await expect(boxes.nth(i)).toBeChecked();
        ticked += 1;
      }
    }
    await pot.getByRole("button", { name: "Save who paid in" }).click();
    await expect.poll(paid, { timeout: 20_000, message: "the two ticked were not put in the pot" }).toBe(3);
    pot = await card();
    await expect(pot).toContainText(/In the pot — 3 players/i);
    mine = await line(phone);
    await expect(mine, "the pot on a player's screen is not three stakes of 5").toContainText("$15.00 pot");
    await expect(mine).toContainText("3 in");

    // ── removed: asked first, and told what is at stake ─────────────────────
    await pot.getByRole("button", { name: "Remove this pot" }).click();
    await expect(pot, "removing a pot does not say how many have paid in").toContainText("3 people have paid in.");
    expect(await paid(), "one press removed a pot with money in it").toBe(3);
    await pot.getByRole("button", { name: "Remove the pot" }).click();
    await expect.poll(async () => (await thePot()) ?? null, { timeout: 20_000, message: "the pot was not removed" }).toBeNull();
    await phone.goto(`/me/money?bust=${Date.now()}`);
    await expect(phone.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money screen has not drawn").toBeVisible();
    await expect(phone.locator("main").getByText(/\$15\.00 pot/), "a removed pot is still on a player's screen").toHaveCount(0);

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(organizer, member);
  }
});

/**
 * B59 N2 (ruled 5 Dec 2026): A PLAYER WHO PAID IN AND THEN WITHDREW.
 *
 * Withdrawing is not a refund, so their stake stays in the pot; their card for
 * the round counts only if every hole has a score, so a walk-off at the turn
 * neither wins a skin nor holds the pot "provisional" for ever. Before the fix
 * the card named them like everybody else, the picker did not list them at all,
 * and "Save who paid in" silently deleted their paid stake. Pressed as staff:
 *
 *   four paid $10; three cards are in, the leaver's front nine only
 *   Withdraw on Entries            → kept as withdrawn (their stake is history)
 *   the pot card                   → "In the pot — 4 players", the name "(withdrawn)"
 *                                    on the names line and in the table, and NOT
 *                                    provisional: the three still playing have finished
 *   Change                         → the leaver listed, ticked, "(withdrawn)"
 *   Save who paid in               → still four stakes, the leaver's among them
 *
 * Its own club (`rounds-fixture`), never the shared fixture. Service workers
 * blocked (a save spec's WebKit rule). Memory: one browser context and one page,
 * about 150 MB. Desktop only: the Entries table's Withdraw is a desk press, and the
 * card's words at every width are held by `skins-pot-says-who-left.test.tsx`.
 */
test("a player who paid into the skins and then withdrew stays in the pot, named withdrawn, and Save who paid in keeps their stake", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Withdraw on Entries is pressed at desk width");
  test.setTimeout(180_000);
  const errors: string[] = [];
  const mark = `zz-b59n2-wdskins-${testInfo.project.name}`;
  const club = await rf.makeClub(mark);
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const { event, stages, players } = await rf.makeEvent(club, "Saturday Medal", { status: "live", stages: [{ scoringBasis: "gross" }], players: 4 });
    const round = stages[0];
    // Read from the fixture, never assumed: the third entrant is the one who leaves.
    const leaver = players[2];
    // Three whole cards, and the leaver's front nine only: walked off at the turn.
    for (const p of players) await rf.returnCard(event.id, round.id, p.id, p.id === leaver.id ? 9 : 18);
    // All four paid $10 before anybody left. Rows, not presses: collecting the money is the test above's to walk.
    await rf.prisma.skinsPot.create({
      data: {
        eventId: event.id,
        stageId: round.id,
        net: false,
        scope: "full",
        groupKey: "",
        buyInCents: 1000,
        entrants: { create: players.map((p) => ({ playerId: p.id, confirmed: true })) },
      },
    });
    const stakes = async () =>
      (await rf.prisma.skinsEntry.findMany({ where: { confirmed: true, pot: { stageId: round.id, groupKey: "" } }, select: { playerId: true } })).map((e) => e.playerId);
    const statusOf = async () => (await rf.prisma.player.findUnique({ where: { id: leaver.id }, select: { status: true } }))?.status ?? "deleted";

    await rf.signIn(context, baseURL!, club, event.id);
    const desk = await context.newPage();
    watchPageErrors(desk, errors);

    // ── staff withdraw the leaver on Entries ────────────────────────────────
    await desk.goto(`/registration?bust=${Date.now()}`);
    await expect(desk.getByRole("heading", { name: "Entries" })).toBeVisible();
    const row = desk.locator("tr", { hasText: leaver.name }).first();
    await row.getByRole("button", { name: `Withdraw ${leaver.name}` }).click();
    await row.getByRole("button", { name: "Withdraw", exact: true }).click();
    await expect.poll(statusOf, { timeout: 20_000, message: "the leaver was not withdrawn, or was deleted with their stake" }).toBe("withdrawn");
    expect((await stakes()).sort(), "withdrawing took the stake out of the pot").toEqual(players.map((p) => p.id).sort());

    // ── the pot card says who has gone, and still counts their money ─────────
    const card = async () => {
      await desk.goto(`/prizes?round=${round.id}&bust=${Date.now()}`);
      const c = desk.locator(".card", { has: desk.getByLabel(/^Buy-in \(/) }).first();
      await expect(c, "the prizes screen has no skins pot").toBeVisible();
      return c;
    };
    let pot = await card();
    await expect(pot, "the withdrawn payer's stake is not counted").toContainText(/In the pot — 4 players/i);
    await expect(pot, "the names line does not say who has withdrawn").toContainText(`${leaver.name} (withdrawn)`);
    await expect(pot.locator("tr", { hasText: leaver.name }), "the table does not say who has withdrawn").toContainText("(withdrawn)");
    // The card the leaver never finished holds nothing open: the three still playing are in.
    await expect(pot.getByText(/Provisional — some holes have no score yet/), "a walked-off card held the pot open").toHaveCount(0);

    // ── Change: the leaver is listed, ticked ────────────────────────────────
    await pot.getByRole("button", { name: "Change", exact: true }).click();
    await expect(pot.getByRole("button", { name: "Save who paid in" }), "Change did not open the picker").toBeVisible();
    const theirs = pot.locator("label.radio", { hasText: leaver.name });
    await expect(theirs, "the picker does not list the withdrawn payer").toHaveCount(1);
    await expect(theirs).toContainText("(withdrawn)");
    await expect(theirs.getByRole("checkbox"), "the withdrawn payer is not shown as paid").toBeChecked();

    // ── Save who paid in keeps the stake ────────────────────────────────────
    const saved = () => rf.prisma.auditLog.count({ where: { eventId: event.id, action: "skins.entrants" } });
    const savesBefore = await saved();
    await pot.getByRole("button", { name: "Save who paid in" }).click();
    await expect.poll(saved, { timeout: 20_000, message: "Save who paid in did not save" }).toBe(savesBefore + 1);
    expect((await stakes()).sort(), "Save who paid in dropped the withdrawn payer's stake").toEqual(players.map((p) => p.id).sort());
    pot = await card();
    await expect(pot).toContainText(/In the pot — 4 players/i);
    await expect(pot).toContainText(`${leaver.name} (withdrawn)`);

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(context);
    await rf.dropClub(mark);
  }
});

// R8a: the pot's stake set on the redesigned Prizes & side games, deleted at R17 with the old screen.
test.describe("@redesign", () => {
  const WALKED = ["desktop", "phone"];

  test("the skins pot is turned on with a stake beside how money works, and the stake is kept after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-r8a-skins-${testInfo.project.name}`;
    const club = await rf.makeClub(mark);
    try {
      const { event, stages } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], players: 4 });
      await rf.signIn(context, baseURL!, club, event.id);
      const screen = new PrizesScreen(page);
      await screen.open(stages[0].id);
      // How money works comes first, and a phone folds it: opened through the page object, then read.
      const setup = await screen.openMoneySetup();
      await expect(setup, "how money works is not on the screen").toContainText("Money in this tournament");
      const pot = screen.skinsCard();
      await expect(pot, "the new screen has no skins pot to set up").toBeVisible();
      await pot.getByLabel(/^Buy-in \(/).fill("5");
      await pot.getByRole("button", { name: "Save", exact: true }).click();
      await expect
        .poll(async () => (await rf.prisma.skinsPot.findFirst({ where: { eventId: event.id, stageId: stages[0].id, groupKey: "" } }))?.buyInCents, {
          timeout: 20_000,
          message: "the stake was not stored",
        })
        .toBe(500);
      // The pot's Save has no badge: it is disabled while the action and the refresh run (SkinsPotClient.tsx:314, `disabled={pending || locked}`).
      await expect(pot.getByRole("button", { name: "Save", exact: true }), "the pot's Save is still busy").toBeEnabled();
      await page.reload();
      await expect(screen.skinsCard().getByLabel(/^Buy-in \(/), "the stake did not survive a reload").toHaveValue(/^5(\.00)?$/);
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
