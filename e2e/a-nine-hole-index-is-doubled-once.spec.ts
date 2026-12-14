import { test, expect } from "./coverage";
import { openDisclosure } from "./console/index";
import { watchPageErrors } from "./page-errors";
import { pressRadio } from "./press-radio";
import { prisma, statusFixture } from "./status-fixture";

/**
 * A NINE-HOLE INDEX IS DOUBLED ONCE (H13 5 and 6, 13 Dec 2026), as the secretary meets it twice in a week:
 *
 *   the members' file, imported again: Wren was on a nine-hole 6.8 and the file now says 14.2;
 *   the round's handicaps: Wren's entry is still the nine-hole 6.8, and the secretary types the 14.2 there.
 *
 * Both used to keep the old "nine-hole" mark beside the new figure, and 14.2 played off as 28.4.
 *
 * THE FIGURES BY HAND, off the fixture's own tee (rating 71.5, slope 125, par 72): 14.2 x 125/113 = 15.71, less 0.5,
 * is 15.21: a course handicap of 15. Doubled it was 28.4 x 125/113 - 0.5 = 30.92, 31. The box opens on 13.6, which is
 * 6.8 over eighteen holes.
 *
 * One project: nothing here is about width. Memory: one browser context and one page, about 150 MB.
 */
test("a new index over a nine-hole one is an 18-hole index: on Members, and in the round", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one project: nothing here is about width");
  test.setTimeout(180_000);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "nine-index",
    rounds: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" }],
    saves: true,
  });
  const errors: string[] = [];
  try {
    const playerId = f.playerIds[0];
    const { name, email } = await prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: { name: true, email: true } });
    const nine = { handicap: 6.8, handicapType: "9", handicapSource: "manual" };
    const member = await prisma.member.create({ data: { organizationId: f.orgId, name, email, ...nine } });
    await prisma.player.update({ where: { id: playerId }, data: { ...nine, memberId: member.id } });
    const columns = { handicap: true, handicapType: true } as const;
    const entryRow = () => prisma.player.findUniqueOrThrow({ where: { id: playerId }, select: columns });
    const memberRow = () => prisma.member.findUniqueOrThrow({ where: { id: member.id }, select: columns });

    const page = await f.ctx.newPage();
    watchPageErrors(page, errors, "secretary");

    await test.step("the members' file is imported again, with a new handicap and no 9/18 column", async () => {
      await page.goto(`/roster?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
      const row = page.locator("tbody tr").filter({ hasText: name });
      await expect(row, "Members does not say the index is a nine-hole one").toContainText("6.8 (9)");
      await page.locator('input[type="file"]').setInputFiles({
        name: "members.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(`name,email,handicap\n${name},${email},14.2`, "utf8"),
      });
      await expect(page.getByRole("status").filter({ hasText: "1 updated" })).toBeVisible({ timeout: 20_000 });
      expect(await memberRow()).toEqual({ handicap: 14.2, handicapType: "18" });
      await expect(row).toContainText("14.2", { timeout: 20_000 });
      await expect(row, "14.2 is still called a nine-hole index").not.toContainText("(9)");
      // Their entry keeps the index it was made with: an import of Members moves no tournament.
      expect(await entryRow()).toEqual({ handicap: 6.8, handicapType: "9" });
    });

    /** Rounds, Round 1, Customize, its list of players: the way to it is the same after a reload. */
    const line = page.locator("div").filter({ has: page.locator("span", { hasText: name }) }).filter({ hasText: "plays off" }).last();
    const openEditor = async () => {
      await page.goto(`/stages?bust=${Date.now()}`);
      const round = page.locator("main .card button", { hasText: /Round 1/ }).first();
      await expect(round, "Rounds & formats has no Round 1").toBeVisible({ timeout: 20_000 });
      await openDisclosure(round);
      await openDisclosure(page.getByRole("button", { name: /^Customize this round/ }).filter({ visible: true }).first());
      await page.getByRole("button", { name: "Change a player's handicap" }).filter({ visible: true }).first().click();
      await expect(line).toBeVisible();
    };

    await test.step("the round's handicaps: the box opens on 13.6, and 14.2 typed there is 14.2", async () => {
      await openEditor();
      await page.getByRole("button", { name: `Change ${name}'s handicap`, exact: true }).click();
      await pressRadio(page.getByRole("radio", { name: /^Their handicap index/ }));
      const box = page.getByRole("textbox", { name: "Handicap index", exact: true });
      await expect(box, "6.8 over nine holes is 13.6 over eighteen").toHaveValue("13.6", { timeout: 20_000 });
      await expect(page.getByText(`${name} is entered on 6.8 (9), a nine-hole index. That is 13.6 over eighteen holes.`)).toBeVisible();
      await box.fill("14.2");
      await expect(page.getByText(`Changes ${name}'s index from 6.8 (9) to 14.2 for `)).toBeVisible();
      await page.getByRole("button", { name: "Save index", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: `Done. ${name}'s index is 14.2 for ` })).toBeVisible({ timeout: 20_000 });
      expect(await entryRow()).toEqual({ handicap: 14.2, handicapType: "18" });
    });

    await test.step("looked at again, the round gives them 15 strokes and not 31", async () => {
      await openEditor();
      await expect(line).toContainText(/course handicap 15\b/, { timeout: 20_000 });
    });

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await f.done();
  }
});
