import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { innerTextsOf } from "./firefox-two-worlds";
import { completeControl } from "./end-early";
import { NO_PLACE_ON_THE_TABLE, staffBoard } from "./final-boards";
import { dropClub, makeClub, prisma } from "./rounds-fixture";
import {
  ABE, BEA, CY, DEE, ELI, FOUR_CARDS, birdies, boardFigure, costs, expectAsked, onto, openApproval, openApproved, orderIn, over, roundClosed, roundTick, rowOf,
  shortDay, statusOf, without,
} from "./short-cards";

/**
 * A CARD WITH A HOLE MISSING SAYS WHAT THE HOLE COSTS, on Score entry's list of cards to approve, before anybody closes the round over
 * it (the January score release; the UX Writer's signed words of 28 Dec 2026, section 3; Golf's rulings n no. 5 and 6, h no. 5 and 6).
 *
 *   a medal          "no total" while it waits, once approved, and after the round is closed; closed from Home and from Rounds & formats,
 *                    both asked first; the board then gives him no place though 68 on 17 holes is the lowest figure (Rule 3.3c)
 *   Approve anyway   says so in the row, which stays where it is, and moves the counts, here and on Home; the page opened again lists
 *                    the approved A to Z, and a card reopened is back among the ones to approve, the sentence with it
 *   marked out       a player marked out for the week with holes in is listed and counted; with none he is not
 *   Modified         the hole is 3 points off once the round is closed: Golf's own example, 18 points on 17 holes, then 15, and the
 *                    player on 16 with a whole card is behind him before the close and ahead of him after it
 *   Stableford       0 points, open and closed alike
 *   Skins            nothing: there is no total to lose, and the row says no cost
 *   after a cut      a card with no score at all says no cost; with one hole typed it does
 *   a back nine      the hole is named as the card heads it, the 16th and never the 7th
 *
 * Every sentence is the paper's, whole, with a row beside it that must NOT say it. Desktop and phone. Invented `zz-` players, one club
 * per test and size, dropped in the `finally`. The close's own questions in full: `a-close-names-the-cards-it-closes-over.spec.ts`.
 */

const NO_TOTAL = "Hole 7 has no score, so this card has no total.";
const ASKED_AT_CLOSE = `${CY}’s card has a hole with no score, so that player will have no place in Round 1. Close Round 1 anyway?`;

test.use({ serviceWorkers: "block", actionTimeout: 20_000 });
test.beforeEach(async ({}, info) => {
  test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});
const markFor = (key: string, project: string) => `zz-cost-${key}-${project}`;

test("a medal card with the 7th blank says it has no total, waiting, approved and closed, and the board gives it no place", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("medal", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Monthly Medal", { entries: FOUR_CARDS.map((e) => (e.name === CY ? { ...e, status: "certified" as const } : e)) });
    await onto(context, baseURL!, club, day);

    await test.step("round open, his card waiting: the holes missing, and under the name what the hole costs", async () => {
      const panel = await openApproval(page, day.round1);
      await expect(panel.getByText("Needs attention", { exact: true })).toBeVisible();
      const row = rowOf(panel, CY);
      await expect(row.getByText("Holes missing — 17 of 18", { exact: true })).toBeVisible();
      await expect(row.getByText(NO_TOTAL, { exact: true })).toBeVisible();

      // Approve anyway: his row says so where it stands, and keeps the sentence.
      const approve = row.getByRole("button", { name: "Approve anyway" });
      await live(approve, "Approve anyway");
      await approve.click();
      await expect(row.getByText("Approved", { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(row.getByText(NO_TOTAL, { exact: true }), "approving the card hid what the hole costs").toBeVisible();
      await expect(row.getByText(/^Holes missing/), "an approved card still says why it needed attention").toHaveCount(0);
      const approved = await openApproved(panel, 4);
      // CONTROL: the three whole cards beside it say no cost.
      await expect(costs(panel)).toHaveCount(1);
      await expect(rowOf(approved, ABE)).toBeVisible();
      await expect(costs(rowOf(approved, ABE))).toHaveCount(0);
    });

    await test.step("Home's ready card asks first, and Keep it open leaves the round open", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const ready = page.getByRole("region", { name: "The round is ready to close" });
      const close = ready.getByRole("button", { name: "Close Round 1" });
      await expect(close, "Home does not offer to close a round whose cards are all in").toBeVisible({ timeout: 30_000 });
      await live(close, "Close Round 1");
      await close.click();
      await ready.getByRole("button", { name: "Close the round" }).click();
      const ask = ready.getByRole("group", { name: "Close the round anyway?" });
      await expectAsked(ask, ASKED_AT_CLOSE);
      await ask.getByRole("button", { name: "Keep it open" }).click();
      await expect(ask).toHaveCount(0);
      expect(await roundClosed(day.round1), "Keep it open closed the round").toBe(false);
    });

    await test.step("Rounds & formats' tick asks the same; Keep it open leaves it unticked, Close anyway closes it", async () => {
      const { tick, ask } = await roundTick(page, day.round1);
      await expect(tick, "the round Home left open is ticked").not.toBeChecked();
      await tick.click();
      await expectAsked(ask, ASKED_AT_CLOSE);
      await ask.getByRole("button", { name: "Keep it open" }).click();
      await expect(ask).toHaveCount(0);
      await expect(tick).not.toBeChecked();
      expect(await roundClosed(day.round1), "Keep it open closed the round").toBe(false);

      await tick.click();
      await expectAsked(ask, ASKED_AT_CLOSE);
      await ask.getByRole("button", { name: "Close anyway" }).click();
      await expect(tick, "Close anyway did not close the round").toBeChecked({ timeout: 20_000 });
      expect(await roundClosed(day.round1)).toBe(true);
    });

    await test.step("round closed: no place on the board, and the row still says why", async () => {
      await page.goto(`/leaderboard?bust=${Date.now()}`);
      await expect
        .poll(async () => (await staffBoard(page)).map((r) => [r.name, r.place]).sort(), { timeout: 30_000, message: "the board of the closed round" })
        .toEqual([[ABE, "1"], [BEA, "2"], [CY, NO_PLACE_ON_THE_TABLE], [DEE, "3"]]);
      const panel = await openApproval(page, day.round1);
      const approved = await openApproved(panel, 4);
      await expect(rowOf(approved, CY).getByText(NO_TOTAL, { exact: true })).toBeVisible();
      await expect(costs(panel)).toHaveCount(1);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("Approve anyway counts the short card in, here and on Home, lists the approved A to Z, and Reopen puts it back with its cost", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("approve", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    // His card is typed in and nobody has signed it; a fifth player has no card, so the counts have somebody still out.
    const day = await shortDay(club, "Monthly Medal", { entries: [...FOUR_CARDS.map((e) => (e.name === CY ? { ...e, status: "entered" as const } : e)), { name: ELI }] });
    await onto(context, baseURL!, club, day);
    const home = page.getByRole("region", { name: "Where this tournament is" });

    // CONTROL: before the press he is not counted.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(home).toContainText("Round 1 · 3 of 5 cards in", { timeout: 30_000 });
    const panel = await openApproval(page, day.round1);
    await expect(page.locator("[data-cards-returned]")).toContainText("3 of 5 cards returned");

    const approve = rowOf(panel, CY).getByRole("button", { name: "Approve anyway" });
    await live(approve, "Approve anyway");
    await approve.click();
    await expect(rowOf(panel, CY).getByText("Approved", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("[data-cards-returned]"), "the approved card is not counted as returned").toContainText("4 of 5 cards returned", { timeout: 20_000 });
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(home, "Home does not count the approved card").toContainText("Round 1 · 4 of 5 cards in", { timeout: 30_000 });

    const again = await openApproval(page, day.round1);
    const approved = await openApproved(again, 4);
    const row = rowOf(approved, CY);
    await expect(row.getByText(NO_TOTAL, { exact: true })).toBeVisible();
    // Entered Dee, Cy, Bea, Abe: read A to Z.
    expect(await orderIn(approved, [DEE, CY, BEA, ABE]), "the approved cards are not A to Z").toEqual([ABE, BEA, CY, DEE]);
    await expect(again.getByText("Needs attention", { exact: true }), "an approved card is still said to need attention").toHaveCount(0);
    const reopen = row.getByRole("button", { name: "Reopen", exact: true });
    await live(reopen, "Reopen");
    await reopen.click();
    await row.getByRole("button", { name: "Reopen the card", exact: true }).click();
    await expect(row.getByRole("button", { name: "Approve again", exact: true })).toBeVisible({ timeout: 20_000 });

    const after = await openApproval(page, day.round1);
    await expect(after.getByText("Needs attention", { exact: true })).toBeVisible();
    const back = rowOf(after, CY);
    await expect(back.getByRole("button", { name: "Approve anyway" }), "Reopen left the card where it was").toBeVisible();
    await expect(back.getByText("Holes missing — 17 of 18", { exact: true })).toBeVisible();
    await expect(back.getByText(NO_TOTAL, { exact: true })).toBeVisible();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a player marked out for the week with holes in is listed and counted among the cards, and with none he is not", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("out", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  const OUT = "zz-Zed Poe";
  try {
    const eleven = Array.from({ length: 11 }, (_, i) => ({ name: `zz-Player ${String(i + 1).padStart(2, "0")}`, strokes: over(i) }));
    const fiveHoles = over(0).map((s, i) => (i < 5 ? s : null));
    const day = await shortDay(club, "Weekly Medal", { entries: [...eleven, { name: OUT, strokes: fiveHoles, status: "entered" }], event: { attendanceMode: "opt-out" } });
    await prisma.roundAttendance.create({ data: { eventId: day.eventId, stageId: day.round1, playerId: day.id[OUT], status: "out", decidedBy: "zz committee" } });
    await onto(context, baseURL!, club, day);

    const cards = page.locator("[data-cards-returned]");
    const still = cards.locator("[data-cards-not-returned] li");
    await openApproval(page, day.round1);
    await expect(cards).toContainText("11 of 12 cards returned", { timeout: 20_000 });
    await expect(still).toHaveCount(1);
    await expect(still).toContainText(OUT);
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(page.getByRole("region", { name: "Where this tournament is" }), "Home counts other cards than Score entry").toContainText("11 of 12 cards in", { timeout: 30_000 });

    // CONTROL: marked out with no hole in, he is owed no card.
    await prisma.scorecard.deleteMany({ where: { stageId: day.round1, playerId: day.id[OUT] } });
    await openApproval(page, day.round1);
    await expect(cards).toContainText("11 of 11 cards returned", { timeout: 20_000 });
    await expect(cards).not.toContainText(OUT);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("in Modified Stableford a blank 7th is said to cost 3 points once the round is closed, and the close takes them", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("modified", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  const WILL_COST = "Hole 7 has no score, so it counts −3 points once the round is closed.";
  const COSTS = "Hole 7 has no score, so it counts −3 points.";
  try {
    // Birdie 2, par 0, a hole not holed out 3 off (Golf's sheet n, no. 5). Cy: ten threes with the 7th taken out, 9 x 2 = 18 on 17 holes. Dee: 8 x 2 = 16, whole.
    const entries = [
      { name: ABE, strokes: birdies(2) },
      { name: BEA, strokes: birdies(1) },
      { name: CY, strokes: without(7, birdies(10)) },
      { name: DEE, strokes: birdies(8) },
    ];
    const day = await shortDay(club, "Modified Day", { format: "Modified Stableford", scoringBasis: "net", entries });
    const copy = await shortDay(club, "Modified Copy", { format: "Modified Stableford", scoringBasis: "net", entries: [...entries, { name: ELI }] });
    const boardOrder = async () => (await staffBoard(page)).map((r) => r.name).filter((n) => n === CY || n === DEE);
    await onto(context, baseURL!, club, day);

    await test.step("round open: the row says what is coming, and the board shows 18 on 17 holes, ahead of 16", async () => {
      const panel = await openApproval(page, day.round1);
      const approved = await openApproved(panel, 4);
      await expect(rowOf(approved, CY).getByText(WILL_COST, { exact: true })).toBeVisible();
      await expect(costs(panel), "a whole card says a cost").toHaveCount(1);
      await page.goto(`/leaderboard?bust=${Date.now()}`);
      await expect.poll(() => boardFigure(page, CY, "Points"), { timeout: 30_000, message: "his points before the close" }).toBe("18");
      expect(await boardFigure(page, CY, "Holes")).toBe("17");
      expect(await boardFigure(page, DEE, "Points")).toBe("16");
      expect(await boardOrder()).toEqual([CY, DEE]);
    });

    await test.step("the close asks nothing: a Stableford card is never short", async () => {
      const { tick, ask } = await roundTick(page, day.round1);
      await tick.click();
      await expect(tick, "the round did not close on the first press").toBeChecked({ timeout: 20_000 });
      await expect(ask).toHaveCount(0);
      expect(await roundClosed(day.round1)).toBe(true);
    });

    await test.step("round closed: 15 on the board, behind the 16, and the row says the points are taken", async () => {
      await page.goto(`/leaderboard?bust=${Date.now()}`);
      await expect.poll(() => boardFigure(page, CY, "Points"), { timeout: 30_000, message: "his points after the close" }).toBe("15");
      expect(await boardFigure(page, DEE, "Points")).toBe("16");
      expect(await boardOrder()).toEqual([DEE, CY]);
      const approved = await openApproved(await openApproval(page, day.round1), 4);
      await expect(rowOf(approved, CY).getByText(COSTS, { exact: true })).toBeVisible();
    });

    await test.step("a copy made final with its round open: the same short sentence on the finished tournament", async () => {
      await onto(context, baseURL!, club, copy);
      // CONTROL: open, it says the long one.
      const before = await openApproved(await openApproval(page, copy.round1), 4);
      await expect(rowOf(before, CY).getByText(WILL_COST, { exact: true })).toBeVisible();

      await page.goto(`/dashboard?bust=${Date.now()}`);
      const complete = await completeControl(page);
      await live(complete, "End this event early");
      await complete.click();
      const box = page.getByRole("alertdialog");
      const final = box.getByRole("button", { name: /^(Make results final|Complete it)$/ });
      await expect(final, "a Stableford card with a hole missing was asked about").toBeVisible({ timeout: 20_000 });
      await expect(box).not.toContainText(CY);
      await final.click();
      await expect.poll(() => statusOf(copy), { timeout: 30_000, message: "the copy was not made final" }).toBe("completed");

      const after = await openApproved(await openApproval(page, copy.round1), 4);
      await expect(rowOf(after, CY).getByText(COSTS, { exact: true })).toBeVisible();
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("in Stableford a blank 7th counts 0 points, and the row says the same open and closed", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("stableford", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  const COSTS = "Hole 7 has no score, so it counts 0 points.";
  try {
    const day = await shortDay(club, "Stableford Day", { format: "Stableford", scoringBasis: "net", entries: FOUR_CARDS });
    await onto(context, baseURL!, club, day);
    const open = await openApproval(page, day.round1);
    await expect(rowOf(await openApproved(open, 4), CY).getByText(COSTS, { exact: true })).toBeVisible();
    await expect(costs(open), "a whole card says a cost").toHaveCount(1);

    const { tick, ask } = await roundTick(page, day.round1);
    await tick.click();
    await expect(tick, "a Stableford round did not close on the first press").toBeChecked({ timeout: 20_000 });
    await expect(ask).toHaveCount(0);

    const closed = await openApproval(page, day.round1);
    await expect(rowOf(await openApproved(closed, 4), CY).getByText(COSTS, { exact: true })).toBeVisible();
    await expect(costs(closed)).toHaveCount(1);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("in skins a card with a hole missing says the hole is missing and no cost; the same card in a medal says it", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("skins", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const entries = FOUR_CARDS.map((e) => (e.name === CY ? { ...e, status: "certified" as const } : e));
    const skins = await shortDay(club, "Skins Day", { format: "Skins", entries });
    const medal = await shortDay(club, "Medal Day", { entries });
    await onto(context, baseURL!, club, skins);
    const panel = await openApproval(page, skins.round1);
    const approved = await openApproved(panel, 3);
    await expect(rowOf(approved, ABE)).toBeVisible();
    await expect(panel.getByText("Holes missing — 17 of 18", { exact: true })).toBeVisible();
    await expect(costs(panel), "a skins card says a blank hole costs it something").toHaveCount(0);

    // CONTROL: the same four cards in a medal.
    await onto(context, baseURL!, club, medal);
    const other = await openApproval(page, medal.round1);
    await expect(rowOf(other, CY).getByText("Holes missing — 17 of 18", { exact: true })).toBeVisible();
    await expect(rowOf(other, CY).getByText(NO_TOTAL, { exact: true })).toBeVisible();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the morning after a cut the blank Round 2 cards say no cost, and the card with one hole typed in does", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("cut", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Two-day Medal", {
      cutTo: 3,
      entries: [ABE, BEA, CY, DEE, ELI].map((name, i) => ({ name, strokes: over(i) })),
    });
    await onto(context, baseURL!, club, day);

    await test.step("the cut is made from Home: three go on, each with a blank card", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const cut = page.getByRole("region", { name: "The cut is ready" });
      const approve = cut.getByRole("button", { name: "Approve the cut" });
      await expect(approve).toBeEnabled({ timeout: 30_000 });
      await live(approve, "Approve the cut");
      await approve.click();
      await cut.getByRole("button", { name: "Make the cut" }).click();
      await expect
        .poll(async () => (await prisma.scorecard.findMany({ where: { stageId: day.round2 } })).map((c) => [c.playerId, (JSON.parse(c.strokes) as (number | null)[]).every((s) => s == null)]).sort(), { timeout: 30_000, message: "the three through and their blank cards" })
        .toEqual([ABE, BEA, CY].map((n) => [day.id[n], true]).sort());
    });

    await test.step("nobody has a hole in: the holes are missing, and no cost is said", async () => {
      const panel = await openApproval(page, day.round2);
      for (const name of [ABE, BEA, CY]) await expect(rowOf(panel, name).getByText("Holes missing — 0 of 18", { exact: true })).toBeVisible();
      await expect(costs(panel), "a card nobody has played says it has no total").toHaveCount(0);
    });

    await test.step("one hole typed into one card: that row says it, and the other two do not", async () => {
      const picker = page.getByLabel("Player", { exact: true });
      await live(picker, "the list of players");
      const value = await picker.locator("option").filter({ hasText: CY }).first().getAttribute("value");
      await picker.selectOption(value!);
      const full = page.getByRole("button", { name: "Full card" });
      await full.click();
      await page.getByLabel("Hole 1, par 4").fill("4");
      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect
        .poll(async () => JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId: day.round2, playerId: day.id[CY] } })).strokes)[0], { timeout: 20_000, message: "the hole was not saved" })
        .toBe(4);
      const panel = await openApproval(page, day.round2);
      const row = rowOf(panel, CY);
      await expect(row.getByText("Holes missing — 1 of 18", { exact: true })).toBeVisible();
      await expect(row.getByText("17 holes have no score, so this card has no total.", { exact: true })).toBeVisible();
      await expect(costs(panel)).toHaveCount(1);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("on a back nine the blank hole is the 16th in the sentence and at the head of the card", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("backnine", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    // The 7th is a par 5 and the 16th a par 3, so a card numbered from the 1st cannot read right. Holes 10 to 18: a five on the 15th, a three on the 17th.
    const pars = Array.from({ length: 18 }, (_, i) => (i === 6 ? 5 : i === 15 ? 3 : 4));
    const short = [4, 4, 4, 4, 4, 5, null, 3, 4];
    const day = await shortDay(club, "Back Nine Medal", {
      event: { customPars: JSON.stringify(pars) },
      round: { holes: 9, nine: "back" },
      entries: [
        { name: ABE, strokes: [4, 4, 4, 4, 4, 4, 3, 4, 4] },
        { name: BEA, strokes: [4, 4, 4, 4, 4, 4, 3, 4, 5] },
        { name: CY, strokes: short, status: "entered" },
      ],
    });
    await onto(context, baseURL!, club, day);
    const panel = await openApproval(page, day.round1);
    const row = rowOf(panel, CY);
    await expect(row.getByText("Holes missing — 8 of 9", { exact: true })).toBeVisible();
    await expect(row.getByText("Hole 16 has no score, so this card has no total.", { exact: true })).toBeVisible();
    await expect(costs(panel)).toHaveCount(1);

    // The card above it, his: the same hole under the same number, blank, between the five and the three.
    const picker = page.getByLabel("Player", { exact: true });
    await live(picker, "the list of players");
    const value = await picker.locator("option").filter({ hasText: CY }).first().getAttribute("value");
    await picker.selectOption(value!);
    await page.getByRole("button", { name: "Full card" }).click();
    await expect(page.getByLabel("Hole 15, par 4", { exact: true })).toHaveValue("5");
    await expect(page.getByLabel("Hole 16, par 3", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Hole 17, par 4", { exact: true })).toHaveValue("3");
    await expect(page.getByLabel(/^Hole 7,/), "the card numbers a back nine from the 1st").toHaveCount(0);
    const heads = (await innerTextsOf(page.locator("table.sc").first().locator("thead th"))).map((h) => h.trim()).filter((h) => /^\d+$/.test(h));
    expect(heads, "the numbers at the head of the card").toEqual(["10", "11", "12", "13", "14", "15", "16", "17", "18"]);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
