import { test, expect, type Page } from "./coverage";
import * as rf from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { overflowing, pageSidewaysPx } from "./overflow";
import { PrizesScreen } from "./console/prizes";

/**
 * THE PRIZES & SIDE GAMES ROOM, AS THE SECRETARY USES IT (1 Jan 2027; behind the room's switch).
 *
 *   1. amounts typed down a ready list, a prize of her own added by a double tap, no category, and it is all there after a reload
 *   2. nothing moves under the thumb: a refusal while the fourth box is pressed, a removal and the same place pressed again, no signal
 *   3. two asked to join a pot, two quick taps on the first: one is in
 *   4. a round with no skins: the round can still be changed
 *   5. finished: the amounts read, and who has paid can still be ticked
 *   6. thirty prizes with the longest names on a 320 phone
 *
 * Every press is read back from the database. Names are the fixture's. Service workers are blocked, so no answer comes from a cache.
 * Memory: one page for each test, about 150 MB.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

type At = { page: Page; screen: PrizesScreen; eventId: string; stages: { id: string }[]; players: { id: string; name: string }[]; prizes: () => Promise<[string, number][]> };
type Made = Parameters<typeof rf.makeEvent>[2] & { prizes?: [string, number][] };

test.describe("@redesign the Prizes & side games room", () => {
  const walk = (title: string, made: Made, work: (at: At) => Promise<void>) =>
    test(title, async ({ page, context, baseURL }, testInfo) => {
      test.setTimeout(150_000);
      const errors: string[] = [];
      watchPageErrors(page, errors);
      const mark = `zz-proom-${title.replace(/\W+/g, "").slice(0, 14).toLowerCase()}-${testInfo.project.name}`;
      await rf.dropClub(mark);
      const club = await rf.makeClub(mark, { timeZone: "UTC" });
      try {
        const { event, stages, players } = await rf.makeEvent(club, "Spring Medal", made);
        // One by one, so the order they were made in is the order they stand in.
        for (const [category, amount] of made.prizes ?? []) await rf.prisma.prize.create({ data: { eventId: event.id, category, amount } });
        await rf.signIn(context, baseURL!, club, event.id);
        const prizes = async () => (await rf.prisma.prize.findMany({ where: { eventId: event.id } })).map((p): [string, number] => [p.category, p.amount]).sort();
        await work({ page, screen: new PrizesScreen(page), eventId: event.id, stages, players, prizes });
      } finally {
        await rf.dropClub(mark);
      }
      expect(errors, errors.join("\n")).toEqual([]);
    });
  /** Where a control is now, and a press of that place, whatever stands there by then. */
  const middleOf = async (on: ReturnType<PrizesScreen["line"]>) => {
    await on.click({ trial: true }); // brought clear of the Dock, and not pressed
    const box = await on.boundingBox();
    expect(box, "the control is not drawn").not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };

  walk("a ready list, its amounts, and a prize of her own", { stages: [{}] }, async ({ page, screen, prizes }) => {
    await screen.open();
    await expect(screen.room()).toContainText("No prizes yet.");
    const boxes = await screen.openAdding();

    // ── no category: said at the foot, and the amount is still in its box ──
    await boxes.getByLabel(/^Amount \(/).fill("25");
    await (await screen.footPress("Add the prize")).click();
    await expect(screen.foot().getByRole("alert")).toContainText("Name the prize first", { timeout: 20_000 });
    await expect(boxes.getByLabel(/^Amount \(/)).toHaveValue("25");
    expect(await prizes(), "a prize with no name was added").toEqual([]);
    await boxes.getByLabel(/^Amount \(/).fill("");

    // ── a ready list, and the amounts typed down it without waiting ──
    await boxes.getByRole("button", { name: "Top 3 overall" }).click();
    await expect(screen.lines()).toHaveCount(3, { timeout: 20_000 });
    const all = screen.lines().getByRole("spinbutton");
    for (const [i, amount] of ["100", "60", "40"].entries()) {
      await all.nth(i).fill(amount);
      await all.nth(i).press("Tab");
    }
    await expect.poll(async () => (await prizes()).map(([, n]) => n).sort((a, b) => a - b), { timeout: 20_000, message: "the three amounts were not stored" }).toEqual([40, 60, 100]);

    // ── her own, pressed twice as fast as a finger goes: the second press lands on what the foot says next ──
    const own = await screen.openAdding();
    await own.getByLabel("Category").fill("Zz longest drive");
    await own.getByLabel(/^Amount \(/).fill("20");
    await (await screen.footPress("Add the prize")).dblclick();
    await expect(screen.line("Zz longest drive")).toBeVisible({ timeout: 20_000 });
    await expect(screen.adding(), "the boxes did not close").toHaveCount(0);
    await screen.settled();
    await page.waitForTimeout(1_500); // a second act would have been made by now
    expect(new URL(page.url()).pathname, "the second tap went to another screen").toBe("/prizes");
    expect(await prizes(), "one double tap made two prizes").toHaveLength(4);

    await page.reload();
    await expect(screen.lines()).toHaveCount(4);
    for (const [i, amount] of ["100", "60", "40", "20"].entries()) await expect(all.nth(i)).toHaveValue(amount);
    await expect(screen.room()).toContainText(/4 prizes, \$220/);
  });

  const FIVE: [string, number][] = [["Zz best gross", 50], ["Zz best net", 40], ["Zz second net", 30], ["Zz nearest the pin", 20], ["Zz longest drive", 10]];
  walk("nothing moves under the thumb", { stages: [{}], prizes: FIVE }, async ({ page, screen, prizes }) => {
    await screen.open();
    const box = (i: number) => screen.amountFor(FIVE[i][0]);
    await live(box(0), "the amounts");

    // ── an amount refused while the fourth box is pressed ──
    const fourth = await box(3).boundingBox();
    await box(0).fill("-5");
    await box(3).click();
    await expect(box(3), "the fourth box did not take the press").toBeFocused();
    await expect(screen.foot(), "the foot does not say which amount was refused").toContainText("Zz best gross: ", { timeout: 20_000 });
    await expect(screen.line(FIVE[0][0])).toContainText("Not saved");
    await expect(box(0), "what she typed has gone").toHaveValue("-5");
    const after = await box(3).boundingBox();
    // The page may scroll to the box; the boxes may not move among themselves.
    expect(after!.y - (await box(0).boundingBox())!.y, "the refusal moved the boxes apart").toBeCloseTo(fourth!.y - (await box(0).boundingBox())!.y - (fourth!.y - after!.y), 0);
    await box(0).fill("55");
    await box(0).press("Enter");
    await expect.poll(async () => (await prizes()).find(([c]) => c === FIVE[0][0])?.[1], { timeout: 20_000 }).toBe(55);

    // ── no signal ──
    let signal = false;
    await page.route("**/prizes**", (r) => (r.request().method() === "POST" && !signal ? r.abort() : r.continue()));
    await box(1).fill("45");
    await box(1).press("Tab");
    await expect(screen.line(FIVE[1][0])).toContainText(/Not sav|Not sure it saved/, { timeout: 20_000 });
    await expect(screen.foot()).toContainText("Zz best net: ");
    await expect(box(1), "the figure she typed was put back").toHaveValue("45");
    expect((await prizes()).find(([c]) => c === FIVE[1][0])?.[1], "CONTROL: the press had a signal, so nothing here was tried").toBe(40);
    signal = true;
    await box(1).focus();
    await box(1).press("Enter");
    await expect.poll(async () => (await prizes()).find(([c]) => c === FIVE[1][0])?.[1], { timeout: 20_000, message: "the figure was not stored once the signal was back" }).toBe(45);
    await expect(screen.foot()).not.toContainText("Zz best net: ", { timeout: 20_000 });

    // ── the first is removed, and the same place pressed again, twice ──
    const bin = screen.line(FIVE[0][0]).getByRole("button", { name: `Remove prize ${FIVE[0][0]}` });
    const spot = await middleOf(bin);
    await bin.click();
    await screen.line(FIVE[0][0]).getByRole("button", { name: "Remove", exact: true }).click();
    await page.mouse.click(spot.x, spot.y);
    await expect(screen.line(FIVE[0][0])).toContainText("Removed", { timeout: 20_000 });
    await page.mouse.click(spot.x, spot.y);
    await page.mouse.click(spot.x, spot.y);
    await screen.settled();
    expect((await prizes()).map(([c]) => c), "a tap on the same place took another prize").toEqual(FIVE.slice(1).map(([c]) => c).sort());
    await expect(screen.lines(), "the one removed did not keep its place").toHaveCount(5);
    await page.reload();
    await expect(screen.lines()).toHaveCount(4);
  });

  walk("two asked to join, and two quick taps on the first", { stages: [{}], event: { moneyMode: "split" } }, async ({ page, screen, eventId, stages, players }) => {
    const pot = await rf.prisma.skinsPot.create({
      data: { eventId, stageId: stages[0].id, net: true, scope: "full", buyInCents: 500, entrants: { create: players.slice(0, 2).map((p) => ({ playerId: p.id, confirmed: false })) } },
    });
    const inIt = async () => (await rf.prisma.skinsEntry.findMany({ where: { potId: pot.id, confirmed: true } })).map((e) => e.playerId);
    await screen.open(stages[0].id);
    const first = screen.room().getByRole("button", { name: /^Tick in / }).first();
    await live(first, "the skins card");
    const spot = await middleOf(first);
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(async () => (await inIt()).length, { timeout: 20_000, message: "nobody was ticked in" }).toBe(1);
    await expect(screen.room().getByRole("button", { name: /^Tick in / })).toHaveCount(1, { timeout: 20_000 });
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(1_500);
    expect(await inIt(), "the second tap ticked in somebody else").toHaveLength(1);
  });

  walk("a round with no skins can still be changed", { stages: [{}, { format: "Foursomes" }, {}] }, async ({ page, screen, stages }) => {
    await screen.open(stages[1].id);
    await expect(screen.room()).toContainText("No pots on this round");
    const round = screen.room().getByRole("combobox", { name: "Round", exact: true });
    await expect(round).toHaveValue(stages[1].id);
    await live(round, "the round picker");
    await round.selectOption(stages[2].id);
    await expect(screen.skinsCard(), "Round 3 has no skins card").toBeVisible({ timeout: 20_000 });
    expect(new URL(page.url()).searchParams.get("round")).toBe(stages[2].id);
  });

  walk("finished: the amounts read, and who has paid can still be ticked", { status: "completed", stages: [{}], event: { launchedAt: new Date(), moneyMode: "split" }, prizes: FIVE }, async ({ screen, eventId, stages, players }) => {
    const pot = await rf.prisma.skinsPot.create({
      data: { eventId, stageId: stages[0].id, net: true, scope: "full", buyInCents: 500, entrants: { create: [{ playerId: players[0].id, confirmed: true }] } },
    });
    await screen.open(stages[0].id);
    await expect(screen.line(FIVE[0][0])).toContainText("50");
    await expect(screen.lines().getByRole("spinbutton")).toHaveCount(0);
    await expect(screen.lines().getByRole("button")).toHaveCount(0);
    await expect(screen.room().getByRole("button", { name: "Add a prize", exact: true })).toHaveCount(0);
    await expect(screen.room().getByRole("region", { name: "Locked" }).getByRole("link", { name: "Reopen it on the dashboard" })).toBeVisible();

    const card = screen.skinsCard();
    await live(card.getByRole("button", { name: "Change", exact: true }), "the skins card");
    await card.getByRole("button", { name: "Change", exact: true }).click();
    await card.locator("label.radio", { hasText: players[1].name }).click();
    await card.getByRole("button", { name: "Save who paid in" }).click();
    await expect
      .poll(async () => rf.prisma.skinsEntry.count({ where: { potId: pot.id, confirmed: true } }), { timeout: 20_000, message: "who had paid could not be ticked on a finished tournament" })
      .toBe(2);
  });

  const LONG = Array.from({ length: 30 }, (_, i): [string, number] => [`Zz ${i + 1} the Hollins Moss Ladies and Gentlemen Founders Memorial Salver for the day`.padEnd(80, "e").slice(0, 80), 1000 + i]);
  walk("thirty prizes with long names on a 320 phone", { stages: [{}], prizes: LONG, event: { onePrizePerPlayer: true } }, async ({ page, screen }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await screen.open();
    await expect(screen.lines()).toHaveCount(30);
    expect(await pageSidewaysPx(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
    expect(await overflowing(page), "something runs past the edge").toEqual([]);
    for (const at of [0, 29]) {
      const box = screen.amountFor(LONG[at][0]);
      const bin = screen.line(LONG[at][0]).getByRole("button", { name: /^Remove / });
      await box.scrollIntoViewIfNeeded();
      const [name, amount] = [await screen.line(LONG[at][0]).getByText(LONG[at][0], { exact: true }).boundingBox(), await box.boundingBox()];
      expect(name!.x + name!.width, `the amount of prize ${at + 1} is not at the right of its name`).toBeLessThanOrEqual(amount!.x);
      expect(name!.y, `the amount of prize ${at + 1} stands over its name`).toBeLessThanOrEqual(amount!.y + amount!.height);
      for (const [what, control] of [["the amount", box], ["the bin", bin]] as const) {
        const size = await control.boundingBox();
        expect(size!.height, `${what} of prize ${at + 1} is too small for a thumb`).toBeGreaterThanOrEqual(48);
        expect(size!.x + size!.width, `${what} of prize ${at + 1} runs off the phone`).toBeLessThanOrEqual(320);
      }
    }
    const counts = await screen.line(LONG[0][0]).getByText("Counts", { exact: true }).boundingBox();
    expect(counts!.height, "the word Counts is broken over two lines").toBeLessThan(30);
    // The last amount can be typed with the Dock standing at the foot.
    await live(screen.amountFor(LONG[29][0]));
    await screen.amountFor(LONG[29][0]).click();
    await expect(screen.amountFor(LONG[29][0])).toBeFocused();
  });
});
