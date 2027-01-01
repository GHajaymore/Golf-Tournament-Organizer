import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, addDays, dayIn } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { savedBeforeReload } from "./save-settled";
import { withTeeTimesAs, type TeeTimesPage } from "./console/teeTimes";

/**
 * GROUPS MADE BY HAND, AS THE SECRETARY MAKES THEM (1 Jan 2027; behind the Tee times room's switch).
 *
 *   1. By hand → empty groups → four names and Put, twice → two change places → Publish → a late entry starts a group of their own,
 *      at the sheet's next time, and she is told they are alone
 *   2. no signal at the press: it says so, nothing is lost, Try again stores it; somebody taken out stays out after a reload; 320px
 *
 * Every press is read back from the stored sheet. The round is tomorrow at a club on UTC, so no group has gone off. Names are the
 * fixture's. Service workers blocked (`withTeeTimesAs`). Memory: one browser context and one page, about 150 MB.
 */
type Stored = { groups: { name: string; time: string; playerIds: string[] }[]; shown: boolean };
async function storedSheet(stageId: string): Promise<Stored> {
  const s = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true, teeSheetPublished: true } });
  return { groups: s.teeSheet ? JSON.parse(s.teeSheet).groups : [], shown: s.teeSheetPublished };
}
const counts = async (stageId: string) => (await storedSheet(stageId)).groups.map((g) => g.playerIds.length);

/** A press in the foot, once it takes one: it is quiet for a second after it becomes another act. */
async function ready(screen: TeeTimesPage, name: string | RegExp): Promise<Locator> {
  const press = screen.foot().getByRole("button", typeof name === "string" ? { name, exact: true } : { name });
  await expect(press).toBeVisible({ timeout: 20_000 });
  await expect(press).not.toHaveAttribute("aria-disabled", "true");
  return press;
}

async function eightToPlay(what: string, browser: Parameters<typeof withTeeTimesAs>[0], baseURL: string, testInfo: TestInfo, work: (at: { screen: TeeTimesPage; page: Page; stageId: string; eventId: string; players: { id: string; name: string }[] }) => Promise<void>, viewport?: { width: number; height: number }) {
  const mark = `zz-byhand-${what}-${testInfo.project.name}`;
  const errors: string[] = [];
  await dropClub(mark);
  const club = await makeClub(mark, { timeZone: "UTC" });
  try {
    const { event, stages, players } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{ playedOn: addDays(dayIn("UTC"), 1) }], players: 8 });
    await withTeeTimesAs(browser, baseURL, testInfo, { club, eventId: event.id }, async (screen, page) => {
      watchPageErrors(page, errors, "secretary");
      await work({ screen, page, stageId: stages[0].id, eventId: event.id, players });
    }, viewport);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

test.use({ serviceWorkers: "block" });

test.describe("@redesign groups made by hand", () => {
  test("eight are put in two groups by name, two change places, it is published, and a late entry starts a third group", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await eightToPlay("made", browser, baseURL!, testInfo, async ({ screen, page, stageId, eventId, players }) => {
      const box = (name: string) => screen.section("draw").getByRole("checkbox", { name });
      await screen.openHow();
      const byHand = screen.section("draw").getByRole("button", { name: "By hand", exact: true });
      await live(byHand);
      await byHand.click();
      await (await ready(screen, "Make empty groups")).click();
      await expect.poll(() => counts(stageId), { timeout: 20_000, message: "two empty groups were not stored" }).toEqual([0, 0]);

      await expect(screen.foot()).toContainText("place 8 players on the tee sheet", { timeout: 20_000 });
      await (await ready(screen, "Add players to 8:00 AM")).click();
      for (const p of players.slice(0, 4)) await box(p.name).check();
      await (await ready(screen, "Put 4 players in 8:00 AM")).click();
      await expect.poll(() => counts(stageId), { timeout: 20_000, message: "the first four were not stored" }).toEqual([4, 0]);
      // The next group's list has opened by itself, with the four who are left.
      await expect(screen.section("draw").getByRole("checkbox")).toHaveCount(4, { timeout: 20_000 });
      for (const p of players.slice(4)) await box(p.name).check();
      await (await ready(screen, "Put 4 players in 8:10 AM")).click();
      await expect.poll(() => counts(stageId), { timeout: 20_000, message: "the second four were not stored" }).toEqual([4, 4]);

      // Both groups are full, so the two change places.
      const [ann, bo] = [players[0], players[4]];
      await screen.openGroup("Group 1");
      const moveAnn = screen.section("draw").getByLabel(`Move ${ann.name} to`);
      await live(moveAnn);
      await moveAnn.selectOption({ label: bo.name });
      await expect
        .poll(async () => (await storedSheet(stageId)).groups.map((g) => [...g.playerIds].sort()), { timeout: 20_000, message: "the two did not change places" })
        .toEqual([[bo.id, ...players.slice(1, 4).map((p) => p.id)].sort(), [ann.id, ...players.slice(5).map((p) => p.id)].sort()]);
      expect((await storedSheet(stageId)).shown, "players were shown a sheet she had not published").toBe(false);

      await (await ready(screen, /^Publish /)).click();
      await (await ready(screen, "Publish the tee sheet")).click();
      await expect.poll(async () => (await storedSheet(stageId)).shown, { timeout: 20_000, message: "the sheet was not published" }).toBe(true);
      const shown = await storedSheet(stageId);
      await savedBeforeReload(screen.foot());

      // The evening before, somebody enters late: both groups are full.
      const late = await prisma.player.create({ data: { eventId, name: "Zz Late Larkin", email: `zz-byhand-late-${testInfo.project.name}@example.invalid`, handicap: 9, seed: 20, status: "confirmed" } });
      await page.reload();
      await expect(page.locator("#group-1")).toContainText(bo.name, { timeout: 20_000 });
      const place = screen.section("teeTimes");
      const list = place.getByLabel(`Group for ${late.name}`);
      await live(list);
      await list.selectOption({ label: "New group · 8:20 AM · hole 1" });
      await expect(place.getByLabel("Time of the new group")).toHaveValue("08:20");
      await place.getByRole("button", { name: "Put in group", exact: true }).click();
      await expect(place.getByRole("status").filter({ hasText: `${late.name} is alone in this group. Move somebody in to play with them.` })).toBeVisible({ timeout: 20_000 });
      const after = await storedSheet(stageId);
      expect(after.groups.slice(0, 2), "somebody else was moved").toEqual(shown.groups);
      expect(after.groups.slice(2).map((g) => [g.name, g.time, g.playerIds])).toEqual([["Group 3", "8:20 AM", [late.id]]]);
      expect(after.shown).toBe(true);
      await page.reload();
      await expect(page.locator("#group-3")).toContainText(late.name, { timeout: 20_000 });
    });
  });

  test("with no signal the press says so and Try again stores it; somebody taken out stays out; nothing runs off a 320 phone", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await eightToPlay("signal", browser, baseURL!, testInfo, async ({ screen, page, stageId, players }) => {
      const draw = screen.section("draw");
      await screen.openHow();
      const byHand = draw.getByRole("button", { name: "By hand", exact: true });
      await live(byHand);
      await byHand.click();
      await (await ready(screen, "Make empty groups")).click();
      await expect.poll(() => counts(stageId), { timeout: 20_000, message: "two empty groups were not stored" }).toEqual([0, 0]);

      await (await ready(screen, "Add players to 8:00 AM")).click();
      for (const p of players.slice(0, 2)) await draw.getByRole("checkbox", { name: p.name }).check();
      expect(await pageSidewaysPx(page), "the open list runs off the phone").toBeLessThanOrEqual(0);

      let signal = false;
      await page.route("**/foursomes**", (r) => (r.request().method() === "POST" && !signal ? r.abort() : r.continue()));
      await (await ready(screen, "Put 2 players in 8:00 AM")).click();
      const again = await ready(screen, "Try again");
      await expect(screen.foot().getByRole("alert")).toBeVisible();
      expect(await counts(stageId), "CONTROL: the press had a signal, so nothing here was tried").toEqual([0, 0]);
      await expect(page.locator("#group-1"), "the two she put in have gone from the screen").toContainText(players[0].name);

      signal = true;
      await again.click();
      await expect.poll(() => counts(stageId), { timeout: 20_000, message: "Try again stored nothing" }).toEqual([2, 0]);

      await screen.foot().getByRole("button", { name: "Done", exact: true }).click();
      await screen.openGroup("Group 1");
      await draw.getByRole("button", { name: `Take out ${players[0].name}`, exact: true }).click();
      await expect.poll(async () => (await storedSheet(stageId)).groups.map((g) => g.playerIds), { timeout: 20_000, message: "the one taken out is still on the stored sheet" }).toEqual([[players[1].id], []]);
      expect(await pageSidewaysPx(page), "an open group runs off the phone").toBeLessThanOrEqual(0);

      await savedBeforeReload(screen.foot());
      await page.reload();
      await expect(page.locator("#group-1")).toContainText(players[1].name, { timeout: 20_000 });
      await expect(page.locator("#group-1")).not.toContainText(players[0].name);
      await expect(screen.foot()).toContainText("place 7 players on the tee sheet");
    }, { width: 320, height: 640 });
  });
});
