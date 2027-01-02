import type { Locator, Page } from "@playwright/test";
import { consoleUrl } from "../src/lib/console-url";
import { test, expect } from "./coverage";
import { openScreen } from "./console";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { ABE, BEA, CY, DEE, onto, over, shortDay, type ShortDay } from "./short-cards";
import { dropClub, makeClub, prisma, signIn, type Club } from "./rounds-fixture";

/**
 * THE CARD SCORES ARE ENTERED ON, IN THE NEW LOOK (`EntryRoom`, page 81): at its building address.
 *
 *   1. WHOSE CARD IT IS STANDS TWICE, in the band and beside Save, and never of two people: a player is chosen, his card typed and
 *      saved, and after a reload it is his card that holds it.
 *   2. THE PAD STANDS WHOLE OVER THE FOOT on a phone 393 by 852, and nothing slides sideways at any width.
 *   3. AN APPROVED CARD OPENS TO BE READ: no keys and no Save. Two taps where "Reopen this card" stands reopen nothing; its yes does,
 *      and then it is typed and saved.
 *   4. A MATCH WEARS THE SAME CARD: its two sides are the title, a tap is saved by itself and the foot says so.
 */
test.use({ serviceWorkers: "block", actionTimeout: 20_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const HOLES = Array.from({ length: 18 }, (_, i) => i + 1);
/** The card, apart from Check cards & close under it. */
const room = (page: Page): Locator => page.locator(".r-room").filter({ has: page.locator(".er-body") });
const foot = (page: Page): Locator => room(page).locator("[data-dock]");
const box = (page: Page, hole: number): Locator => page.getByLabel(`Hole ${hole}, par 4`, { exact: true });
const picker = (page: Page): Locator => page.getByLabel("Player", { exact: true });
const fullCard = async (page: Page): Promise<void> => {
  const press = page.getByRole("button", { name: "Full card" });
  await live(press, "Full card");
  await press.click();
  await expect(box(page, 1)).toBeVisible();
};
const strokesOf = async (stageId: string, playerId: string): Promise<(number | null)[]> => {
  const card = await prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { strokes: true } });
  return card ? (JSON.parse(card.strokes) as (number | null)[]) : [];
};
const save = (page: Page): Locator => foot(page).getByRole("button", { name: "Save scorecard", exact: true });
/** Where a control stands on the screen. */
const standsAt = async (control: Locator): Promise<{ x: number; y: number; width: number; height: number }> => (await control.boundingBox())!;

test.describe("@redesign the card scores are entered on", () => {
  let club: Club;
  let mark = "";
  let day: ShortDay;
  test.beforeEach(async ({ context, baseURL }, testInfo) => {
    mark = `zz-card-room-${testInfo.project.name}-${testInfo.workerIndex}`;
    club = await makeClub(mark, { timeZone: "UTC" });
    day = await shortDay(club, "Card Medal", { entries: [{ name: ABE, strokes: over(0) }, { name: BEA }, { name: CY }, { name: DEE }] });
    await onto(context, baseURL!, club, day);
  });
  test.afterEach(async () => {
    await dropClub(mark);
  });

  test("the player chosen is the name in the band and beside Save, and his card is the one saved", async ({ page }) => {
    test.setTimeout(120_000);
    await openScreen(page, `/entry?round=${day.round1}`);
    await live(picker(page), "the list of players");
    await picker(page).selectOption(day.id[CY]);
    await expect(foot(page)).toContainText(`${CY} · 0 of 18`);
    await fullCard(page);
    expect(await pageSidewaysPx(page), "the page slides sideways").toBeLessThanOrEqual(0);
    for (const hole of HOLES) await box(page, hole).fill("5");
    await expect(foot(page)).toContainText(`${CY} · 18 of 18 · Not saved yet`);
    await save(page).click();
    await expect(foot(page), "the foot does not say it was saved").toContainText("Saved.", { timeout: 20_000 });

    await page.reload();
    await live(picker(page), "the list of players");
    await picker(page).selectOption(day.id[CY]);
    await fullCard(page);
    await expect(box(page, 18)).toHaveValue("5");
    expect(await strokesOf(day.round1, day.id[CY])).toEqual(HOLES.map(() => 5));
    for (const name of [BEA, DEE]) expect(await strokesOf(day.round1, day.id[name]), `${name}'s card was written`).toEqual([]);
  });

  test("on a phone the keys stand whole over the foot, and the tools are one press away", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "desktop", "a desktop opens on the full card");
    if (testInfo.project.name === "phone") await page.setViewportSize({ width: 393, height: 852 });
    await openScreen(page, `/entry?round=${day.round1}`);
    await live(picker(page), "the list of players");
    await picker(page).selectOption(day.id[BEA]);
    const pad = room(page).locator(".sc-pad").first();
    await expect(pad).toBeVisible();
    // The name can be read on every engine: the band's own ground shows through the list, which is not the browser's own box.
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".er-player")!).appearance), "the list of players is the browser's own box").toBe("none");
    // Rolled as a thumb would, until the last key stands over the foot: on the iPhone's engine the foot settles only after the first roll.
    for (let roll = 0; roll < 3; roll++) {
      const now = [await standsAt(pad), await standsAt(foot(page))];
      const by = now[0].y + now[0].height - now[1].y + 8;
      if (by <= 8) break;
      await page.evaluate((px) => window.scrollBy(0, px), by);
      await page.waitForTimeout(250);
    }
    const [keys, under] = [await standsAt(pad), await standsAt(foot(page))];
    testInfo.annotations.push({ type: "measured", description: `keys ${Math.round(keys.y)} to ${Math.round(keys.y + keys.height)}, foot from ${Math.round(under.y)}` });
    expect(keys.y, "the keys begin over the top of the screen").toBeGreaterThanOrEqual(0);
    expect(keys.y + keys.height, "the foot stands over the keys").toBeLessThanOrEqual(under.y + 1);
    expect(await pageSidewaysPx(page), "the page slides sideways").toBeLessThanOrEqual(0);
    // Clear scores never shares a part of the screen with Reopen: it is shut under "More for this round".
    const clear = page.getByRole("button", { name: "Clear scores", exact: true });
    await expect(clear).toBeHidden();
    await page.getByText("More for this round", { exact: true }).click();
    await expect(clear).toBeVisible();
  });

  test("an approved card opens to be read, two taps on Reopen reopen nothing, and its yes lets it be typed and saved", async ({ page }) => {
    test.setTimeout(120_000);
    const held = () => prisma.scorecard.findFirst({ where: { stageId: day.round1, playerId: day.id[ABE] }, select: { status: true } }).then((c) => c?.status);
    await openScreen(page, `/entry?round=${day.round1}`);
    await live(picker(page), "the list of players");
    await picker(page).selectOption(day.id[ABE]);
    await expect(room(page).getByText("Approved", { exact: true }).first()).toBeVisible();
    await expect(room(page).locator(".sc-pad"), "an approved card has keys").toHaveCount(0);
    await expect(box(page, 1), "an approved card has boxes").toHaveCount(0);
    await expect(save(page), "an approved card offers Save").toHaveCount(0);

    const reopen = foot(page).getByRole("button", { name: "Reopen this card", exact: true });
    // It has only just come there (another player was chosen), so it takes nothing for a second.
    await expect(reopen).not.toHaveAttribute("aria-disabled", "true");
    // Rolled as a thumb would first: where a tall card stands over the room, the foot of a 568 px phone is half under the tabs until the room is up.
    await page.evaluate(() => window.scrollBy(0, innerHeight / 2));
    await page.waitForTimeout(250);
    const at = await standsAt(reopen);
    const thumb = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    await page.mouse.click(thumb.x, thumb.y);
    await page.waitForTimeout(200);
    await page.mouse.click(thumb.x, thumb.y);
    const keep = foot(page).getByRole("button", { name: "Keep", exact: true });
    await expect(keep, "the question is not asked").toBeVisible();
    await expect(foot(page)).toContainText(`Reopen ${ABE}'s card? Prizes already given on these scores are taken back`);
    await page.waitForTimeout(1200);
    expect(await held(), "two taps reopened the card").toBe("approved");

    await foot(page).getByRole("button", { name: "Reopen the card", exact: true }).click();
    await expect.poll(held, { timeout: 20_000, message: "the card was not reopened" }).toBe("entered");
    await expect(save(page)).toBeVisible({ timeout: 20_000 });
    await fullCard(page);
    await box(page, 1).fill("6");
    await save(page).click();
    await expect(foot(page), "the foot does not say it was saved").toContainText("Saved.", { timeout: 20_000 });
    await page.reload();
    await live(picker(page), "the list of players");
    await picker(page).selectOption(day.id[ABE]);
    await fullCard(page);
    await expect(box(page, 1)).toHaveValue("6");
  });

  test("a match wears the same card: its sides are the title, and a tapped hole says Saved in the foot and is kept", async ({ page, context, baseURL }) => {
    test.setTimeout(120_000);
    const [a, b] = ["Zz Ailsa Muir", "Zz Bram Hale"];
    const event = await prisma.event.create({
      data: {
        organizationId: club.orgId, name: `${mark} Singles`, status: "live", shape: "single", format: "match", dates: "", course: "Home",
        city: "", address: "", regDeadline: "", shareToken: `${mark}-singles`, scoreEntryBy: "players", scoreEntryWindow: "during",
        customPars: JSON.stringify(HOLES.map(() => 4)), customYards: JSON.stringify(HOLES.map(() => 380)), customStrokeIndex: JSON.stringify(HOLES),
      },
    });
    const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 } });
    const group = await prisma.group.create({ data: { eventId: event.id, name: "Group A", position: 0 } });
    const [pa, pb] = await Promise.all(
      [a, b].map((name, i) => prisma.player.create({ data: { eventId: event.id, groupId: group.id, name, email: `${mark}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } })),
    );
    const match = await prisma.match.create({
      data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: pa.id, playerBId: pb.id, teamAId: "", teamBId: "", holes: JSON.stringify(HOLES.map(() => null)) },
    });
    await signIn(context, baseURL!, club, event.id);
    await openScreen(page, `/entry?round=${stage.id}`);
    await expect(room(page).getByRole("heading", { level: 2, name: `${a} v ${b}` })).toBeVisible();
    await expect(foot(page).getByRole("button"), "a match saves itself").toHaveCount(0);
    const first = page.getByRole("button", { name: `Hole 1 to ${a}`, exact: true });
    await live(first, "hole 1");
    await first.click();
    await expect(foot(page)).toContainText(`${a} v ${b} · Saved`, { timeout: 20_000 });
    await expect(foot(page)).not.toContainText("Saves by itself");
    const kept = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes) as (string | null)[])[0];
    await expect.poll(kept, { timeout: 20_000, message: "the hole was not stored" }).toBe("A");
    await page.goto(consoleUrl(`/entry?round=${stage.id}`, "build"));
    await expect(page.getByRole("button", { name: `Hole 1 to ${a}`, exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    expect(await pageSidewaysPx(page), "the page slides sideways").toBeLessThanOrEqual(0);
  });
});
