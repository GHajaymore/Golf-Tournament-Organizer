import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { completeControl } from "./end-early";
import { dropClub, makeClub, prisma } from "./rounds-fixture";
import { ABE, BEA, CY, DEE, ELI, FOUR_CARDS, expectAsked, onto, over, roundClosed, roundTick, shortDay, statusOf, timesSaid, without } from "./short-cards";

/**
 * THE QUESTION BEFORE A ROUND IS CLOSED, AND BEFORE THE RESULTS ARE FINAL, NAMES THE CARDS IT CLOSES OVER (the January score release;
 * the UX Writer's signed words of 28 Dec 2026, C1 to C14, F1 to F11, box A, box C and "A15 point 6"; Golf's rulings of the same day).
 *
 *   Make results final   on a round left open: his card, its round, what it costs and that the press closes the round; one question
 *                        mark on the box, the heading's; Keep playing changes nothing, Complete anyway completes
 *   players sign         the short card alone, his name once; then with two whole cards nobody signed, box A whole
 *   a first cut          the cut's own sentence names him, once; the round opened and closed again, the new sentence does, once
 *   a contest            nobody won it: its stakes come after the card's sentences, the question, and last that a winner can still be named
 *
 * Each question is the paper's, WHOLE, read where it was pressed, and beside each the same press with nothing to ask. Desktop and
 * phone. Invented `zz-` players, one club per test and size, dropped in the `finally`.
 */

const SHORT_AT_CLOSE = `${CY}’s card has a hole with no score, so that player will have no place in Round 1.`;

test.use({ serviceWorkers: "block", actionTimeout: 20_000 });
test.beforeEach(async ({}, info) => {
  test.skip(info.project.name === "small-phone", "a phone and a desktop: nothing here is about a narrower one");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});
const markFor = (key: string, project: string) => `zz-close-${key}-${project}`;

test("Make results final over an open round names the card with a hole missing, and only Complete anyway completes", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("final", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    // A fifth player with no card: with every card in, Home offers only the close, and no press makes results final over an open round.
    const day = await shortDay(club, "Second Medal", { entries: [...FOUR_CARDS.map((e) => (e.name === CY ? { ...e, strokes: over(2) } : e)), { name: ELI }] });
    await onto(context, baseURL!, club, day);
    const box = page.getByRole("alertdialog");

    await test.step("CONTROL: with his card whole the press names nobody", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const complete = await completeControl(page);
      await live(complete, "End this event early");
      await complete.click();
      await expect(box.getByRole("button", { name: /^(Make results final|Complete it)$/ })).toBeVisible({ timeout: 20_000 });
      await expect(box).not.toContainText(CY);
      await expect(box.getByRole("button", { name: "Complete anyway" })).toHaveCount(0);
    });

    await prisma.scorecard.updateMany({ where: { stageId: day.round1, playerId: day.id[CY] }, data: { strokes: JSON.stringify(without(7, over(0))) } });
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const complete = await completeControl(page);
    await live(complete, "End this event early");

    await test.step("the box says whose card, what it costs and that the round closes; Keep playing changes nothing", async () => {
      await complete.click();
      await expect(box.locator(".dialog-body"), "the box is not the signed words").toHaveText(
        `${CY}’s card for Round 1 has a hole with no score, so that player will have no place in it. Making the results final closes Round 1.`,
        { timeout: 20_000 },
      );
      await expect(box.locator(".dialog-title")).toHaveText(`Complete “${day.eventName}”?`);
      expect(await timesSaid(box, "?"), "more than one question on the box").toBe(1);
      expect(await timesSaid(box, CY), "he is named more than once").toBe(1);
      await box.getByRole("button", { name: "Keep playing" }).click();
      await expect(box).toHaveCount(0);
      expect(await statusOf(day), "Keep playing changed the tournament").toBe("live");
      expect(await roundClosed(day.round1), "Keep playing closed the round").toBe(false);
    });

    await test.step("Complete anyway completes it, and the round is closed with it", async () => {
      await complete.click();
      await box.getByRole("button", { name: "Complete anyway" }).click();
      await expect.poll(() => statusOf(day), { timeout: 30_000, message: "Complete anyway did not complete it" }).toBe("completed");
      // The press writes the result first and closes the round just after, so the round is waited for as the result is.
      await expect.poll(() => roundClosed(day.round1), { timeout: 20_000, message: "the box said the round closes, and it did not" }).toBe(true);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("where players sign, the close names the card with a hole missing once, then the unsigned cards beside it", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("signed", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Signed Medal", {
      event: { scoreApproval: "players" },
      entries: FOUR_CARDS.map((e) => ({ ...e, status: e.name === CY ? ("entered" as const) : ("certified" as const) })),
    });
    await onto(context, baseURL!, club, day);
    const { tick, ask } = await roundTick(page, day.round1);

    await test.step("his card short and not signed: said as short, his name once", async () => {
      await tick.click();
      await expectAsked(ask, `${SHORT_AT_CLOSE} Close Round 1 anyway?`);
      expect(await timesSaid(ask, CY)).toBe(1);
      await ask.getByRole("button", { name: "Keep it open" }).click();
      await expect(ask).toHaveCount(0);
    });

    await test.step("two whole cards beside him nobody has signed: the whole box", async () => {
      await prisma.scorecard.updateMany({ where: { stageId: day.round1, playerId: { in: [day.id[ABE], day.id[BEA]] } }, data: { status: "entered", certifiedBy: "", certifiedAt: null } });
      await tick.click();
      await expectAsked(
        ask,
        `${SHORT_AT_CLOSE} ${ABE}’s and ${BEA}’s cards aren’t signed yet and will count as they stand. They can still be signed after Round 1 is closed. Close Round 1 anyway?`,
      );
      for (const name of [ABE, BEA, CY]) expect(await timesSaid(ask, name), `${name} is not named once`).toBe(1);
      expect(await timesSaid(ask, DEE), "a signed whole card is named").toBe(0);
      await ask.getByRole("button", { name: "Keep it open" }).click();
      await expect(ask).toHaveCount(0);
      expect(await roundClosed(day.round1), "Keep it open closed the round").toBe(false);
    });

    await test.step("CONTROL: every card whole and signed, the same tick closes it and asks nothing", async () => {
      await prisma.scorecard.updateMany({ where: { stageId: day.round1 }, data: { status: "certified", certifiedBy: "zz marker", certifiedAt: new Date() } });
      await prisma.scorecard.updateMany({ where: { stageId: day.round1, playerId: day.id[CY] }, data: { strokes: JSON.stringify(over(2)) } });
      await tick.click();
      await expect(tick, "a round with every card whole and signed did not close on the first press").toBeChecked({ timeout: 20_000 });
      await expect(ask).toHaveCount(0);
      expect(await roundClosed(day.round1)).toBe(true);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("where a first cut follows, the cut's sentence names him once; opened and closed again, the hole with no score does", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("cut", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const day = await shortDay(club, "Two-day Medal", { cutTo: 2, entries: FOUR_CARDS });
    await onto(context, baseURL!, club, day);
    const { tick, ask } = await roundTick(page, day.round1);

    await test.step("the first close makes the cut, and asks in the cut's words", async () => {
      await tick.click();
      await expectAsked(
        ask,
        `${CY} has no full card for Round 1, so Round 1's cut leaves that player out. If Round 1 was stopped and will not count, clear its scores on Score entry, then finish Round 1. Finish the round and make the cut anyway?`,
      );
      expect(await timesSaid(ask, CY), "he is named twice in one question").toBe(1);
      await ask.getByRole("button", { name: "Close anyway" }).click();
      await expect(tick).toBeChecked({ timeout: 20_000 });
      const through = async () => (await prisma.scorecard.findMany({ where: { stageId: day.round2 }, select: { playerId: true } })).map((c) => c.playerId).sort();
      expect(await through(), "the cut did not send the two best whole cards through").toEqual([day.id[ABE], day.id[BEA]].sort());
    });

    await test.step("Round 1 opened and closed again: the new sentence, once, and no word of a full card", async () => {
      await tick.click();
      await expect(tick, "the round did not open again").not.toBeChecked({ timeout: 20_000 });
      expect(await roundClosed(day.round1)).toBe(false);
      await tick.click();
      await expectAsked(ask, `${SHORT_AT_CLOSE} Close Round 1 anyway?`);
      expect(await timesSaid(ask, CY)).toBe(1);
      await expect(ask).not.toContainText("no full card");
      await ask.getByRole("button", { name: "Close anyway" }).click();
      await expect(tick).toBeChecked({ timeout: 20_000 });
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a card not approved and a contest nobody won: the card first, then the stakes, and last that a winner can still be named", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("contest", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: "UTC" });
  const PIN = "zz Nearest on the 7th";
  try {
    const day = await shortDay(club, "Contest Medal", {
      entries: [
        { name: ABE, strokes: over(0), status: "entered" },
        { name: BEA, strokes: over(1) },
        { name: DEE, strokes: over(3) },
      ],
    });
    const pin = await prisma.contest.create({ data: { eventId: day.eventId, stageId: day.round1, kind: "closest-pin", name: PIN, hole: 7, buyInCents: 500, createdBy: "zz" } });
    await prisma.contestEntry.createMany({ data: [ABE, BEA, DEE].map((n) => ({ contestId: pin.id, playerId: day.id[n], confirmed: true })) });
    await onto(context, baseURL!, club, day);
    const { tick, ask } = await roundTick(page, day.round1);
    const card = `${ABE}’s card isn’t approved yet and will count as it stands. You can still approve it after Round 1 is closed.`;

    await tick.click();
    await expectAsked(ask, `${card} Nobody is named as the winner of ${PIN}, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.`);
    await ask.getByRole("button", { name: "Keep it open" }).click();
    await expect(ask).toHaveCount(0);
    expect(await roundClosed(day.round1), "Keep it open closed the round").toBe(false);

    // CONTROL: once the contest has its winner, the question is the card's alone.
    await prisma.contestEntry.updateMany({ where: { contestId: pin.id, playerId: day.id[BEA] }, data: { won: true } });
    await tick.click();
    await expectAsked(ask, `${card} Close Round 1 anyway?`);
    await ask.getByRole("button", { name: "Close anyway" }).click();
    await expect(tick).toBeChecked({ timeout: 20_000 });
    expect(await roundClosed(day.round1)).toBe(true);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
