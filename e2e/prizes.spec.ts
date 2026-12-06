import { test, expect, type Page } from "./coverage";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { inViewOnceSettled } from "./refusal-in-view";
import * as rf from "./rounds-fixture";
import { playOverEvent } from "./prize-ready-event";
import { PrizesScreen } from "./console/prizes";
import { MoneyScreen } from "./console/money";
import { savedBeforeReload, prizesCard } from "./save-settled";

test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

/**
 * A PRIZE: ADDED, RE-PRICED, AWARDED, TAKEN BACK AND REMOVED — AND THE PURSE
 * ADDS UP AT EVERY STEP.
 *
 * The prize list is what a committee reads out at the presentation, and the
 * purse at the top of it is what the treasurer has to find. `updatePrize` and
 * `removePrize` were performed by no browser test (the first measured round,
 * 2026-10-13); adding and awarding were, in passing.
 *
 * Every step says what the purse must be, from arithmetic done here:
 *
 *   no category          → nothing is added (the control)
 *   25 for nearest pin   → the purse is 25 more, and there is one more line
 *   re-priced to 30      → 5 more again — typed and kept with ENTER
 *   a negative amount    → is not a prize: it is stored as nothing, and the
 *                          box says what is stored, not what was typed
 *   awarded              → the winner is on the row, and one more is awarded
 *   the award taken back → and one fewer
 *   removed              → asked first; then the purse is EXACTLY what it was
 *
 * WHAT IT CANNOT SEE: whether the right person won. That is the committee's;
 * the app offers the field in finishing order and records the choice.
 */

// Their own event, play over (WA-1: an award waits for the result); the shared one is live with a card part-way out.
let myMark = "";
const data = { eventId: "" };
const MARK = "zz-prize";
const CAT = `${MARK} Nearest the pin`;
let clubOf: rf.Club;
const prisma = new PrismaClient();
const sweep = () => prisma.prize.deleteMany({ where: { eventId: data.eventId, category: { startsWith: MARK } } });

test.beforeAll(async ({}, testInfo) => {
  myMark = `zz-prize-main-${testInfo.project.name}`;
  const made = await playOverEvent(myMark);
  data.eventId = made.event.id;
  clubOf = made.club;
});

test.afterAll(async () => {
  await rf.dropClub(myMark);
  await sweep();
  await prisma.$disconnect();
});

/** The three figures over the prize list: the purse in cents, the lines, and how many are awarded. */
async function head(page: Page) {
  await page.goto(`/prizes?bust=${Date.now()}`);
  await expect(page.locator("main").first()).toBeVisible();
  const lines = (await page.locator("main").innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
  const after = (label: string) => {
    const at = lines.findIndex((l) => l.toUpperCase() === label);
    expect(at, `the prizes screen has no "${label}" figure`).toBeGreaterThanOrEqual(0);
    return lines[at + 1];
  };
  // An empty prize list draws its purse as a dash (`usePrizeMoney`: nothing offered is no amount), and the spec's own event starts empty.
  const said = after("TOTAL PURSE");
  const purse = said === "—" ? ["", "0", "00"] : /\$([\d,]+)\.(\d\d)/.exec(said);
  expect(purse, "the purse is not an amount").not.toBeNull();
  const [awarded, of] = after("AWARDED").split("/").map((n) => Number(n.trim()));
  return { purse: Number(purse![1].replace(/,/g, "")) * 100 + Number(purse![2]), lines: Number(after("PRIZE LINES")), awarded, of };
}
const row = () => prisma.prize.findFirst({ where: { eventId: data.eventId, category: CAT } });

test("the organizer adds a prize, re-prices it, awards it, takes the award back and removes it — and the purse adds up throughout", async ({ page, context, baseURL }) => {
  await rf.signIn(context, baseURL!, clubOf, data.eventId);
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await sweep();
  const before = await head(page);

  // ── no category: nothing is added ───────────────────────────────────────
  await page.getByLabel(/^Amount \(/).fill("25");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForTimeout(600);
  expect(await prisma.prize.count({ where: { eventId: data.eventId } }), "CONTROL: a prize with no name was added").toBe(before.lines);

  // ── added ───────────────────────────────────────────────────────────────
  await page.getByLabel("Category").fill(CAT);
  await page.getByLabel("Detail (optional)").fill("Pro shop credit");
  await page.getByLabel(/^Amount \(/).fill("25");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(row, { timeout: 20_000, message: "the prize was not stored" }).not.toBeNull();
  expect(await row()).toMatchObject({ category: CAT, detail: "Pro shop credit", amount: 25, winnerId: null });
  expect(await head(page), "adding a prize of 25 did not add 25 to the purse and one line").toEqual({ ...before, purse: before.purse + 2500, lines: before.lines + 1, of: before.of + 1 });

  // The row is drawn twice — a table for a wide screen, a list for a narrow one — and one of them is on screen.
  const amount = page.getByLabel(`Amount for ${CAT}`).locator("visible=true");
  const winner = page.getByLabel(`Winner of ${CAT}`).locator("visible=true");

  // ── re-priced, kept with Enter ──────────────────────────────────────────
  await amount.fill("30");
  await amount.press("Enter");
  await expect.poll(async () => (await row())?.amount, { timeout: 20_000, message: "the new amount was not kept" }).toBe(30);
  expect((await head(page)).purse, "re-pricing 25 to 30 did not add 5 to the purse").toBe(before.purse + 3000);

  // ── a negative amount is not a prize: refused beside the box, and the prize keeps its 30 ──
  // (Until 2026-10-21 it was stored as no prize, without a word — the text-box crawl.)
  await amount.fill("-5");
  await amount.press("Enter");
  const refused = page.getByRole("alert").filter({ hasText: "A prize can't be less than nothing." }).locator("visible=true");
  await expect(refused, "a negative prize was not refused in words").toBeVisible({ timeout: 10_000 });
  await expect(refused, "the refusal is not where the box is").toBeInViewport();
  // B177-c: and still there once the screen has settled (PrizesClient keeps it in view).
  expect(await inViewOnceSettled(refused), "the refusal left the screen once the page settled").toBe(true);
  await expect(amount, "the box shows a negative prize that was not stored").toHaveValue("30", { timeout: 10_000 });
  expect((await row())?.amount, "a negative prize changed what was stored").toBe(30);
  expect((await head(page)).purse, "a refused amount changed the purse").toBe(before.purse + 3000);

  // ── awarded, and taken back ─────────────────────────────────────────────
  const first = await winner.locator("option").nth(1).getAttribute("value");
  expect(first, "nobody is offered as a winner").toBeTruthy();
  await winner.selectOption(first!);
  await expect.poll(async () => (await row())?.winnerId, { timeout: 20_000, message: "the award was not recorded" }).toBe(first);
  expect((await head(page)).awarded, "awarding a prize did not count it as awarded").toBe(before.awarded + 1);
  await expect(winner, "the winner is not on the row after a reload").toHaveValue(first!);
  await winner.selectOption("");
  await expect.poll(async () => (await row())?.winnerId, { timeout: 20_000, message: "the award was not taken back" }).toBeNull();
  expect((await head(page)).awarded).toBe(before.awarded);

  // ── removed: asked first ────────────────────────────────────────────────
  const line = page.locator("tr, li", { has: page.getByLabel(`Amount for ${CAT}`) }).locator("visible=true").last();
  await line.getByRole("button", { name: "Remove prize" }).click();
  expect(await row(), "one press removed a prize without asking").not.toBeNull();
  await line.getByRole("button", { name: "Remove it" }).click();
  await expect.poll(row, { timeout: 20_000, message: "the prize was not removed" }).toBeNull();

  // ── to the cent ─────────────────────────────────────────────────────────
  expect(await head(page), "after all of it the purse, the lines and the awards are not what they were").toEqual(before);
  expect(errors, "the prizes screen threw").toEqual([]);
});

// R8a: the same jobs through the redesigned Prizes & side games (`consoleUrl("/prizes", "build")`), deleted at R17 with the old screen.
test.describe("@redesign", () => {
  // Their own club and event: the shared fixture's prize list is every other spec's.
  test.use({ storageState: { cookies: [], origins: [] } });
  const WALKED = ["desktop", "phone"];

  test("a prize is added on the new screen, awarded on Winners & money, and both are there after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-r8a-prize-${testInfo.project.name}`;
    const club = await rf.makeClub(mark);
    try {
      const { event } = await rf.makeEvent(club, "Spring Medal", { status: "live", stages: [{}], event: { launchedAt: new Date() } });
      await rf.prisma.stage.updateMany({ where: { eventId: event.id }, data: { closedAt: new Date() } }); // play over: an award waits for the result (WA-1)
      await rf.signIn(context, baseURL!, club, event.id);
      const screen = new PrizesScreen(page);
      // Reached by its address. The menu keeps `?stepper=1` and never `build=1` (NavSections draws "preview" links), so a screen still
      // "building" is not on the menu until its key flips to "preview": the arrival through the menu is that flip's to prove.
      await screen.open();
      await expect(page.getByRole("heading", { level: 1, name: "Prizes & side games" })).toBeVisible();
      const cat = `${mark} Nearest the pin`;
      await page.getByLabel("Category").fill(cat);
      await page.getByLabel(/^Amount \(/).fill("25");
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect
        .poll(async () => (await rf.prisma.prize.findFirst({ where: { eventId: event.id, category: cat } }))?.amount, { timeout: 20_000, message: "the prize was not stored" })
        .toBe(25);
      await savedBeforeReload(prizesCard(page));
      await page.reload();
      await expect(screen.amountFor(cat), "the prize is not on the new screen after a reload").toHaveValue("25");
      // With Winners & money shown the winner is picked THERE, never here: the line is offered on this screen and awarded on that one.
      await expect(page.getByLabel(`Winner of ${cat}`), "the winner picker is drawn on the offer screen too").toHaveCount(0);
      // The way to it is a link in this screen's own words (the menu keeps `stepper=1` and not `build=1`, so a building screen is not in it yet).
      await page.locator("p.page-sub").getByRole("link", { name: "Winners & money" }).click();
      await expect(page.locator("[data-money-screen]"), "the link did not open Winners & money").toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Winners & money" })).toBeVisible();
      const money = new MoneyScreen(page);
      await money.expectNoOfferControls();
      // The field's pots and contests are one card, kept on Prizes & side games: this screen says how far they have got and links to them.
      await expect(page.locator("[data-pot-status]")).toHaveText("No contests or stakes have been set up yet.");
      await expect(page.getByRole("link", { name: "Open the pots and contests" })).toHaveAttribute("href", /#side-games/);
      const winner = await money.winnerOf(cat).locator("option").nth(1).getAttribute("value");
      expect(winner, "nobody is offered as a winner").toBeTruthy();
      await money.winnerOf(cat).selectOption(winner!);
      await expect
        .poll(async () => (await rf.prisma.prize.findFirst({ where: { eventId: event.id, category: cat } }))?.winnerId, { timeout: 20_000, message: "the award was not recorded" })
        .toBe(winner);
      await savedBeforeReload(prizesCard(page));
      await page.reload();
      await expect(money.winnerOf(cat), "the winner is not on Winners & money after a reload").toHaveValue(winner!);
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  // B165: a refusal said on blur must not move the control the organizer is pressing.
  test("a refused amount is said after the press, not under it: 'Flight winners' pressed straight from the box still lands", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-b165-${testInfo.project.name}`;
    const club = await rf.makeClub(mark);
    try {
      const { event } = await rf.makeEvent(club, "Spring Medal", { status: "live", stages: [{}], event: { launchedAt: new Date() } });
      await rf.prisma.stage.updateMany({ where: { eventId: event.id }, data: { closedAt: new Date() } }); // play over: an award waits for the result (WA-1)
      const cat = `${mark} Nearest the pin`;
      await rf.prisma.prize.create({ data: { eventId: event.id, category: cat, amount: 30 } });
      await rf.signIn(context, baseURL!, club, event.id);
      await page.goto(`/prizes?bust=${Date.now()}`);
      const box = page.getByLabel(`Amount for ${cat}`).locator("visible=true");
      await expect(box, "the prize is not on the screen").toHaveValue("30", { timeout: 20_000 });
      const refusal = page.getByRole("alert").filter({ hasText: "A prize can't be less than nothing." }).locator("visible=true");
      const button = page.getByRole("button", { name: /Flight winners/ });
      // Type a refused amount and press the button with NO blur and NO wait: leaving the box is the mousedown's own doing.
      await box.fill("-5");
      // Phone leg (B165 lost-press check). A finger's tap has no hold gap between press and release, so on a phone
      // the lost press of B165 cannot happen. This leg proves only that the press is honoured after the refusal on
      // blur. The desktop leg is the one that can fail (B167, QA gate 3 of #1291, 1 Dec).
      if (testInfo.project.use.hasTouch) {
        // A FINGER: pointerdown, pointerup, then the compatibility mousedown that blurs the box. The line must not
        // be drawn between that mousedown and its mouseup. (Playwright's own scroll to the button precedes the press.)
        await button.tap();
      } else {
        await button.hover();
        await page.mouse.down();
        // Held down long enough for any redraw the blur causes to land before the mouse comes up.
        await page.waitForTimeout(400);
        await page.mouse.up();
      }
      // The press landed: this field has no flights, so the press is refused in its own words.
      await expect(
        page.getByRole("alert").filter({ hasText: "This field isn't drawn into flights yet" }).locator("visible=true"),
        "the press from the box was lost: nothing answered it",
      ).toBeVisible({ timeout: 20_000 });
      // And the amount's refusal is still said, the box shows what is stored.
      await expect(refusal, "the refusal of the amount was not said").toBeVisible({ timeout: 20_000 });
      await expect(box).toHaveValue("30");

      // The KEYBOARD: type -5 into the box and Tab away. No press is under way, so the refusal is said at once.
      await page.goto(`/prizes?bust=${Date.now()}`);
      await expect(box, "the prizes screen has not drawn after the reload").toBeVisible();
      await expect(refusal, "the reload kept the refusal").toHaveCount(0);
      await expect(box).toHaveValue("30", { timeout: 20_000 });
      await box.fill("-5");
      await box.press("Tab");
      await expect(refusal, "a Tab away from a refused amount did not say why").toBeVisible({ timeout: 20_000 });
      await expect(box).toHaveValue("30");
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("how money works is chosen inside the fold, the fold's line says it, and it is kept after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-r8a-mode-${testInfo.project.name}`;
    const club = await rf.makeClub(mark);
    try {
      const { event } = await rf.makeEvent(club, "Spring Medal", { status: "live", stages: [{}], event: { launchedAt: new Date() } });
      await rf.prisma.stage.updateMany({ where: { eventId: event.id }, data: { closedAt: new Date() } }); // play over: an award waits for the result (WA-1)
      await rf.signIn(context, baseURL!, club, event.id);
      const screen = new PrizesScreen(page);
      await screen.open();
      // A phone folds it (open here, because nobody has answered: "Needs you"); opened through the page object either way.
      const section = await screen.openMoneySetup();
      // A click, not `check()`: the radio is controlled by what the server stored, so it settles a moment after the press.
      await section.getByRole("radio", { name: /Tournament kitty/ }).click();
      await expect
        .poll(async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).moneyMode, { timeout: 20_000, message: "the money mode was not stored" })
        .toBe("float");
      await page.reload();
      await expect(screen.moneySetup().locator(":scope > button[aria-expanded]"), "the fold's line does not say the answer").toContainText("Money: Tournament kitty");
      const again = await screen.openMoneySetup();
      await expect(again.getByRole("radio", { name: /Tournament kitty/ }), "the choice did not survive a reload").toBeChecked();
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
