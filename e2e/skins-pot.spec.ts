import { test, expect, closeAll, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { PrizesScreen } from "./console/prizes";
import { live } from "./live";
import { overflowing } from "./overflow";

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
    // Golf, 23 Dec ("Piece D: four more" 2): "Tick in <Name>", no stake on the control, and the card says what a tick does.
    await expect(pot).toContainText("Asked to join (1)");
    await expect(pot).toContainText("They are not in the game until you tick them in.");
    await expect(pot, "the skins card still speaks of taking money").not.toContainText(/— take|hand it over/);
    const tickIn = pot.getByRole("button", { name: /^Tick in / });
    await expect(tickIn, "the organizer is not shown who asked to join").toHaveCount(1);
    await tickIn.click();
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

  /**
   * NET SKINS AT A COURSE WITH PARS AND NO STROKE INDEX (golf ruling, 24 Dec 2026). Nobody can say on which hole a stroke falls, so the
   * secretary's Save is refused in words under the button, with the way on, and nothing is stored. A game already there shows why it
   * waits in place of its skins and its money. Read at 320 wide, where the two sentences are longest. The money itself is held on real
   * rows by `net-skins-without-an-index.audit.test.ts`.
   */
  test("net skins are not started at a course with no stroke index, and a game already there says it waits", async ({ page, context, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "small-phone", "the sentences are longest at 320 wide");
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = "zz-skins-no-index";
    const club = await rf.makeClub(mark);
    try {
      const links = await rf.prisma.course.create({
        data: { organizationId: club.orgId, name: `${mark} links`, city: "", pars: JSON.stringify(rf.CARD_PARS), yards: "[]", strokeIndex: JSON.stringify(rf.CARD_PARS.map(() => 0)), source: "imported" },
      });
      const { event, stages, players } = await rf.makeEvent(club, "Spring Medal", {
        status: "live",
        stages: [{ scoringBasis: "gross" }],
        event: { courseId: links.id, course: links.name, customPars: "", customStrokeIndex: "" },
      });
      await rf.prisma.eventCourse.create({ data: { eventId: event.id, courseId: links.id } });
      await rf.signIn(context, baseURL!, club, event.id);
      const screen = new PrizesScreen(page);
      await screen.open(stages[0].id);
      const pot = screen.skinsCard();
      await expect(pot, "the game offered first is not the net one").toContainText("Skins — net");
      const save = pot.getByRole("button", { name: "Save", exact: true });
      await live(save, "the skins card");
      await pot.getByLabel(/^Buy-in \(/).fill("5");
      await save.click();
      const refused = pot.getByText(
        `Net skins can't be played on Round 1: ${links.name} has no stroke index on its card, so nobody can say where the strokes fall. Add the stroke index in the course library on Event details, or play gross skins.`,
      );
      await expect(refused, "the game was not refused in words").toBeVisible({ timeout: 20_000 });
      await rf.saidBeside(refused, save, "net skins with no stroke index");
      expect(await overflowing(page), "the refusal runs past the edge at 320 wide").toEqual([]);
      expect(await rf.prisma.skinsPot.count({ where: { eventId: event.id } }), "a refused game was stored").toBe(0);

      // A game made before this was asked, with two stakes in it and both cards in.
      const [one, two] = players;
      await rf.prisma.skinsPot.create({
        data: { eventId: event.id, stageId: stages[0].id, net: true, scope: "full", buyInCents: 500, entrants: { create: [one, two].map((p) => ({ playerId: p.id, confirmed: true })) } },
      });
      for (const p of [one, two]) await rf.returnCard(event.id, stages[0].id, p.id);
      await screen.open(stages[0].id);
      await expect(screen.skinsCard().locator("[data-not-worked-out]"), "the waiting game does not say why").toHaveText(
        `Net skins can't be worked out yet: ${links.name} has no stroke index on its card. Stakes are kept, and nobody owes anything on this game. Add the stroke index in the course library on Event details.`,
        { timeout: 30_000 },
      );
      await expect(screen.skinsCard().locator("[data-net]"), "somebody is shown up or down on it").toHaveCount(0);
      expect(await overflowing(page), "the words run past the edge at 320 wide").toEqual([]);
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  /**
   * THE ROUND CHANGED FROM THE KEYBOARD (code review of 24 Dec 2026, C2). Today the picker stands inside the card, and the card is drawn new
   * for each round, so nothing typed for one is left on the next. The gross and the net game are two cards with a picker each: the one
   * she used has the keyboard on the round she came to, so the next arrow key works too, and the other card does not take it.
   */
  test("a round changed with the arrow keys leaves the keyboard on the round picker that changed it: each card's own today, and the room's one", async ({ page, context, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "a keyboard is a laptop's");
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = "zz-skins-arrow-keys";
    const club = await rf.makeClub(mark);
    try {
      const { event, stages } = await rf.makeEvent(club, "Spring Medal", { stages: [{}, {}], players: 4 });
      await rf.prisma.skinsPot.createMany({
        data: stages.flatMap((s) => [false, true].map((net) => ({ eventId: event.id, stageId: s.id, net, scope: "full", buyInCents: 1000 }))),
      });
      await rf.signIn(context, baseURL!, club, event.id);
      await page.goto(`/prizes?round=${stages[0].id}`);
      const pickers = page.locator(".card", { has: page.getByLabel(/^Buy-in \(/) }).getByRole("combobox", { name: "Round", exact: true });
      await expect(pickers, "the page has not two skins cards, each with its round picker").toHaveCount(2);
      // Hers is the second: a page that gave the keyboard to every card's picker would leave it on the first.
      const [other, hers] = [pickers.nth(0), pickers.nth(1)];
      await live(hers, "the round picker");
      await expect(hers).toHaveValue(stages[0].id);
      await hers.focus();
      await page.keyboard.press("ArrowDown");
      await expect(hers, "the arrow key did not bring Round 2").toHaveValue(stages[1].id, { timeout: 20_000 });
      await expect(other, "the other card is not on Round 2").toHaveValue(stages[1].id);
      await expect(hers, "the round changed and the keyboard is not on the picker that changed it").toBeFocused();
      // And the next press of the same hand works.
      await page.keyboard.press("ArrowUp");
      await expect(hers, "the second arrow key went nowhere").toHaveValue(stages[0].id, { timeout: 20_000 });
      await expect(hers).toBeFocused();

      // In the room there is one picker, over every pot of the round, and it keeps the keyboard in the same way.
      await new PrizesScreen(page).open(stages[0].id);
      const round = page.getByRole("combobox", { name: "Round", exact: true });
      await expect(round, "the room has not one round picker").toHaveCount(1);
      await live(round, "the room's round picker");
      await round.focus();
      for (const [key, to] of [["ArrowDown", stages[1].id], ["ArrowUp", stages[0].id]] as const) {
        await page.keyboard.press(key);
        await expect(round, `${key} went nowhere`).toHaveValue(to, { timeout: 20_000 });
        await expect(round).toBeFocused();
      }
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  /**
   * TWO DESKS TAKING STAKES (row 58; the Golf Product Lead's ruling of 24 Dec 2026, 1a). The second desk's page was drawn before the
   * first desk took somebody's money. Its save puts in the one name ticked there and leaves everybody else as the club holds them;
   * then the card shows who is in as the club holds it, the other desk's name too (PT-1 and PT-7). The rest of the cases are at the
   * doors (`a-tick-in-a-pot-changes-only-who-was-ticked`) and on the cards (`a-pot-says-who-its-page-showed`); this is the one walk
   * from a page to the club and back, on one device: nothing here is about the size of a screen.
   */
  test("two desks tick different players into one skins pot, one from an older page: both have paid, and both are in", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the desk is a laptop");
    test.setTimeout(120_000);
    const errors: string[] = [];
    const mark = "zz-skins-two-desks";
    const club = await rf.makeClub(mark);
    const one = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
    const two = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages, players } = await rf.makeEvent(club, "Spring Medal", { stages: [{}], players: 4 });
      const [paidFirst, atDeskOne, atDeskTwo] = players;
      const { id: potId } = await rf.prisma.skinsPot.create({
        data: { eventId: event.id, stageId: stages[0].id, net: false, scope: "full", buyInCents: 1000, entrants: { create: [{ playerId: paidFirst.id }] } },
        select: { id: true },
      });
      const whoIsIn = async () => (await rf.prisma.skinsEntry.findMany({ where: { potId, confirmed: true }, select: { playerId: true } })).map((r) => r.playerId).sort();
      const desk = async (context: typeof one) => {
        await rf.signIn(context, baseURL!, club, event.id);
        const page = await context.newPage();
        watchPageErrors(page, errors);
        const screen = new PrizesScreen(page);
        await screen.open(stages[0].id);
        const pot = screen.skinsCard();
        await expect(pot).toContainText(/In the pot — 1 player(?!s)/i);
        await live(pot.getByRole("button", { name: "Change", exact: true }), "the skins card");
        return pot;
      };
      const tickIn = async (pot: Awaited<ReturnType<typeof desk>>, name: string) => {
        await pot.getByRole("button", { name: "Change", exact: true }).click();
        // The tick is drawn by its label (the box itself is not on screen), so the label is what a finger presses.
        await pot.locator("label.radio", { hasText: name }).click();
        await expect(pot.getByRole("checkbox", { name })).toBeChecked();
        await pot.getByRole("button", { name: "Save who paid in" }).click();
      };
      const potOne = await desk(one);
      const potTwo = await desk(two);

      await tickIn(potOne, atDeskOne.name);
      await expect(potOne, "the first desk's own save did not come back to its card").toContainText(/In the pot — 2 players/i, { timeout: 20_000 });
      await expect(potTwo, "CONTROL: the second desk's page is no longer the older one, so this walk proves nothing").toContainText(/In the pot — 1 player(?!s)/i);

      await tickIn(potTwo, atDeskTwo.name);
      await expect.poll(async () => (await whoIsIn()).includes(atDeskTwo.id), { timeout: 20_000, message: "the second desk's tick was not stored" }).toBe(true);
      expect(await whoIsIn(), "a player who paid at the first desk was taken out by a tick on somebody else").toEqual([paidFirst.id, atDeskOne.id, atDeskTwo.id].sort());
      await expect(potTwo, "the card does not show who is in as the club holds it").toContainText(/In the pot — 3 players/i, { timeout: 20_000 });
      await potTwo.getByRole("button", { name: "Change", exact: true }).click();
      await expect(potTwo.getByRole("checkbox", { name: atDeskOne.name }), "the list opened on this desk's old ticks").toBeChecked();
    } finally {
      await closeAll(one, two);
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
