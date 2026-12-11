import type { Locator } from "@playwright/test";
import { test, expect } from "./coverage";
import { statusFixture, dayFromNow, prisma } from "./status-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * THE CONTROLS NO TEST CHANGED, THE MOST IMPORTANT FIRST (the form-control measure's follow-up).
 *
 * "form controls changed by a test: N of M" (`scripts/e2e-coverage.mjs`) names, by screen, every form control
 * the console sweep saw that no spec altered. Ranked by what it can cost a club (money, then scores, then
 * handicaps, then the field), these were on it, with no spec naming them. Each is CHANGED here as the
 * person who would change it, and the effect is read from the database, not from the press:
 *
 *   Entries      "Handicap index for <name> — 9-hole or 18-hole"   organizer   the player's handicap is a nine-hole one
 *   Prizes       "Stake for Low gross"                              organizer   a side game of 12.50 a head exists for the round
 *   Prizes       "Stake for Birdie pot"                             organizer   a second one, of 5, beside it, the first untouched
 *   Score entry  "Player" (the card's picker)                       organizer   a card saved under it is the OTHER player's row, none for the first, read back
 *   Entries      "Select <name>"                                    organizer   the bulk bar counts one, then two, then goes; nobody is removed
 *
 * The first three save by themselves when left (a blur), so each is left with Tab and the row is polled for.
 * The fourth saves a card, read from the database and back after a reload; the fifth stores nothing, so a
 * count of players proves nothing was removed by ticking.
 *
 * WHAT IT CANNOT SEE: that the figure on a player's own screen follows (the money specs read that); that the
 * card shows the other player's holes (the score specs read the card). This spec is for the control.
 *
 * Its own throwaway club (`zz-status-impctl-*`), deleted in `finally`. No money moves: the app records a stake.
 */
test("the organizer changes the handicap type, two stakes, the scoring player and a selection, and each does what it says", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "impctl",
    rounds: [{ type: "Stroke Play Round", format: "Stroke Play" }],
    saves: true,
  });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    // The fixture's facts, read from it, never assumed.
    const field = await prisma.player.findMany({ where: { eventId: f.eventId }, orderBy: { seed: "asc" }, select: { id: true, name: true, handicap: true, handicapType: true } });
    expect(field.length).toBeGreaterThan(2);
    const [first, second, third] = field;
    expect(first.handicapType, "the fixture's player starts on an 18-hole index").not.toBe("9");
    const stageId = f.stageIds[0];
    // LIVE: React has taken the control over (it holds its props). A dropdown or tick-box changed before that is
    // put back by TypedBeforeLoad on purpose (nightly G117-1: "9" chosen at the instant of hydration read 18 again).
    const live = (control: Locator, what: string) =>
      expect
        .poll(() => control.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$"))), { timeout: 20_000, message: `${what} never went live (React did not take it over)` })
        .toBe(true);

    // ── Handicaps: Entries, the 9-hole / 18-hole choice beside the index ─────────────────────────
    await page.goto(`/registration?bust=${Date.now()}`);
    const kind = page.getByLabel(new RegExp(`^Handicap index for ${first.name} `));
    await expect(kind).toHaveValue("18");
    await live(kind, "the handicap type select");
    await kind.selectOption("9");
    await expect(kind, "the choice did not stay in the select").toHaveValue("9");
    await expect
      .poll(async () => (await prisma.player.findUniqueOrThrow({ where: { id: first.id } })).handicapType, { timeout: 20_000, message: "the handicap type was not saved" })
      .toBe("9");
    // The press changed THIS player only, and the index itself stayed.
    const after = await prisma.player.findMany({ where: { eventId: f.eventId, id: { not: first.id } }, select: { id: true, handicapType: true } });
    expect(after.every((p) => p.handicapType !== "9"), "choosing it for one player moved somebody else").toBe(true);
    expect((await prisma.player.findUniqueOrThrow({ where: { id: first.id } })).handicap).toBe(first.handicap);

    // ── Money: the two stakes on Prizes, each saved when its box is left ──────────────────────────
    await page.goto(`/prizes?bust=${Date.now()}`);
    await expect(page.getByLabel("Stake for Low gross"), "Prizes has not drawn the Low gross stake").toBeVisible();
    const stakeOf = (kindName: string) => prisma.sideGame.findFirst({ where: { eventId: f.eventId, stageId, kind: kindName }, select: { buyInCents: true } });
    expect(await stakeOf("low-gross"), "the fixture has no side game yet").toBeNull();
    const lowGross = page.getByLabel("Stake for Low gross");
    await live(lowGross, "the Low gross stake");
    await lowGross.fill("12.50");
    await lowGross.press("Tab");
    await expect.poll(async () => (await stakeOf("low-gross"))?.buyInCents ?? null, { timeout: 20_000, message: "the Low gross stake was not recorded" }).toBe(1250);
    expect(await stakeOf("birdies"), "a stake typed in one row started another game").toBeNull();
    const birdies = page.getByLabel("Stake for Birdie pot");
    await birdies.fill("5");
    await birdies.press("Tab");
    await expect.poll(async () => (await stakeOf("birdies"))?.buyInCents ?? null, { timeout: 20_000, message: "the Birdie pot stake was not recorded" }).toBe(500);
    expect((await stakeOf("low-gross"))?.buyInCents, "the second stake changed the first").toBe(1250);

    // ── Entries: ticking a player selects, and removes nobody ────────────────────────────────────
    await page.goto(`/registration?bust=${Date.now()}`);
    const tick = (name: string) => page.getByLabel(`Select ${name}`, { exact: true });
    await expect(tick(second.name), "the roster has not drawn its rows").toBeVisible();
    await expect(page.getByRole("button", { name: /Delete \d+ selected/ })).toHaveCount(0);
    await live(tick(second.name), "the first tick-box");
    await tick(second.name).check();
    await expect(page.getByRole("button", { name: "Delete 1 selected" })).toBeVisible();
    await tick(third.name).check();
    await expect(page.getByRole("button", { name: "Delete 2 selected" })).toBeVisible();
    await tick(second.name).uncheck();
    await tick(third.name).uncheck();
    await expect(page.getByRole("button", { name: /Delete \d+ selected/ })).toHaveCount(0);
    expect(await prisma.player.count({ where: { eventId: f.eventId } }), "ticking a box removed somebody").toBe(field.length);

    // ── Scores: the picker on Score entry, on a live tournament ──────────────────────────────────
    const day = dayFromNow(0);
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", dates: "Saturday medal", startOn: day, endOn: day } });
    await page.goto(`/entry?bust=${Date.now()}`);
    const picker = page.getByLabel("Player", { exact: true });
    await expect(picker).toBeVisible();
    await picker.selectOption(second.id);
    // The card now in front of us is the second player's: a score typed and saved lands on THEIR row.
    const full = page.getByRole("button", { name: "Full card" });
    if (await full.count()) await full.click();
    for (let hole = 1; hole <= 18; hole += 1) await page.getByLabel(`Hole ${hole}, par 4`).fill("4");
    await page.getByRole("button", { name: /^Save scorecard/ }).click();
    await expect(page.getByText(/Saved/).first()).toBeVisible({ timeout: 20_000 });
    const cardOf = (playerId: string) => prisma.scorecard.findFirst({ where: { eventId: f.eventId, stageId, playerId }, select: { strokes: true } });
    await expect.poll(async () => (await cardOf(second.id)) !== null, { timeout: 20_000, message: "no scorecard was saved for the player picked" }).toBe(true);
    expect(await cardOf(first.id), "the card was saved for the player NOT picked").toBeNull();
    expect(JSON.parse((await cardOf(second.id))!.strokes)).toEqual(new Array(18).fill(4));
    // Read back: after a reload the picker's player still has the card.
    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(picker, "Score entry has not drawn its player picker").toBeVisible();
    await picker.selectOption(second.id);
    if (await full.count()) await full.click();
    await expect(page.getByLabel("Hole 1, par 4")).toHaveValue("4");

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await f.done();
  }
});
