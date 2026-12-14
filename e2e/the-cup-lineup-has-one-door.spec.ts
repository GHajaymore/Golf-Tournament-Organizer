import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, gotoStages, openRound } from "./rounds-fixture";
import { live } from "./live";

/**
 * A TEAM CUP'S LINEUP IS CHANGED ON TEAM CUP, AND EVERY OTHER SCREEN SAYS SO (H10, 14 Dec 2026), as its secretary meets it
 * on a laptop and on a phone, before the cup is published:
 *
 *   Teams & pairs       the pair is there to read, with no control on it and the way to Team cup
 *   Rounds & formats    four-ball made singles ASKS, with the number of matches; Keep keeps them; the yes clears them
 *   Team cup            the singles has somebody who has withdrawn: it is named on the match, and is not announced
 *
 * WHAT IT CANNOT SEE: the presses refused at the server, the waits and the doors with no button for it
 * (`the-cup-lineup-has-one-door.test.tsx`, `every-door-that-changes-a-lineup.audit.test.ts`).
 *
 * The two teams are the fixture's two flights, two players each. A throwaway club, dropped in `finally`. Nothing is stubbed,
 * so the service worker is left alone. One page, about 150 MB.
 */
const WALKED = ["desktop", "phone"];

test("the secretary finds the lineup on Team cup only, is asked before a new format clears it, and cannot announce a player who has gone", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "a laptop and a phone: the narrowest phone proves nothing more here");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-cup-door-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const { event, stages, players, flights } = await makeEvent(club, "Autumn Cup", {
      stages: [
        { type: "Team Session", format: "Four-Ball", scoringBasis: "net" },
        { type: "Team Session", format: "Match Play", scoringBasis: "net" },
      ],
      players: 4,
      flights: 2,
      event: { format: "match" },
    });
    const [fourball, singles] = stages;
    await prisma.stage.update({ where: { id: fourball.id }, data: { description: "Morning pairs" } });
    await prisma.stage.update({ where: { id: singles.id }, data: { description: "Sunday singles" } });
    const [a1, a2, b1, b2] = players;
    const holes = JSON.stringify(new Array(18).fill(null));
    const pair = async (who: typeof players, flightId: string) =>
      prisma.team.create({
        data: {
          eventId: event.id, stageId: fourball.id, name: who.map((p) => p.name).join(" & "), clubGroupId: flightId,
          members: { create: who.map((p, position) => ({ playerId: p.id, position })) },
        },
      });
    const [aces, blues] = [await pair([a1, a2], flights[0].id), await pair([b1, b2], flights[1].id)];
    await prisma.match.create({ data: { eventId: event.id, stageId: fourball.id, groupId: flights[0].id, round: 1, playerAId: "", playerBId: "", teamAId: aces.id, teamBId: blues.id, holes } });
    await prisma.match.create({ data: { eventId: event.id, stageId: singles.id, groupId: flights[0].id, round: 1, playerAId: a1.id, playerBId: b1.id, holes } });
    const matchesIn = (stageId: string) => prisma.match.count({ where: { eventId: event.id, stageId } });
    await signIn(context, baseURL!, club, event.id);

    await test.step("Teams & pairs: the pairs to read, no control on them, and the way to Team cup", async () => {
      await page.goto(`/teams?round=${fourball.id}&bust=${Date.now()}`);
      const main = page.locator("main");
      await expect(main.locator("[data-cup-pairs]")).toContainText("These pairs are the cup lineup. Change them on Team cup.", { timeout: 20_000 });
      // The pair is drawn, so the controls missing below are missing from a card that is there.
      await expect(main.getByText(aces.name, { exact: true })).toBeVisible();
      for (const name of ["Remove team", "Add player", "Add team", "Draw sides automatically", `Remove ${a1.name}`]) {
        await expect(main.getByRole("button", { name, exact: true }), `Teams & pairs still offers "${name}" on a cup's pair`).toHaveCount(0);
      }
      await expectFits(page);
      await main.getByRole("link", { name: "Open Team cup" }).click();
      await expect(page.getByRole("region", { name: "Morning pairs lineup" })).toBeVisible({ timeout: 20_000 });
    });

    await test.step("Rounds & formats: four-ball made singles asks first; Keep keeps the match, and the yes takes it out", async () => {
      await gotoStages(page);
      const card = await openRound(page, fourball.id);
      const format = card.getByLabel(/^Format for /);
      await live(format, "the session's format");
      await format.selectOption("Match Play");
      const asked = card.getByText("Its 1 match is for pairs, so it is taken out and you pick again.");
      await expect(asked, "the change was not asked about").toBeVisible({ timeout: 20_000 });
      await expect(card.getByText("This makes the session singles.")).toBeVisible();
      expect(await matchesIn(fourball.id), "the lineup was cleared before the answer").toBe(1);

      await card.getByRole("button", { name: "Keep Four-Ball" }).click();
      await expect(asked).toHaveCount(0);
      await expect(format, "Keep did not put the format back").toHaveValue("Four-Ball");
      expect(await matchesIn(fourball.id)).toBe(1);

      await format.selectOption("Match Play");
      await card.getByRole("button", { name: "Change and clear the lineup" }).click();
      await expect.poll(() => matchesIn(fourball.id), { message: "the lineup was not cleared on the yes" }).toBe(0);
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: fourball.id } })).format).toBe("Match Play");
      expect(await matchesIn(singles.id), "another session's lineup went with it").toBe(1);
    });

    await test.step("Team cup: a singles with somebody who has withdrawn is named, and is not announced", async () => {
      await prisma.player.update({ where: { id: a1.id }, data: { status: "withdrawn" } });
      await page.goto(`/cup?bust=${Date.now()}`);
      const lineup = page.getByRole("region", { name: "Sunday singles lineup" });
      await expect(lineup.getByRole("listitem", { name: `${a1.name} v ${b1.name}` })).toContainText(`${a1.name} is out of the event.`, { timeout: 20_000 });
      const announce = lineup.getByRole("button", { name: "Announce lineup" });
      await live(announce, "Announce lineup");
      await announce.click();
      await lineup.getByRole("button", { name: "Announce to everyone" }).click();
      const why = `${a1.name} is out of the event and is in this lineup. Remove that match and pick another player, then announce it.`;
      await expect(page.locator('main p[role="alert"]').filter({ hasText: why }), "the refusal is not said").toBeVisible({ timeout: 20_000 });
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: singles.id } })).lineupPublished).toBe(false);
      await expectFits(page);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

async function expectFits(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "the screen scrolls sideways").toBeLessThanOrEqual(1);
}
