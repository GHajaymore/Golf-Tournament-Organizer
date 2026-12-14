import { test, expect, type Page } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, signIn, addDays, dayIn } from "./rounds-fixture";

/**
 * A PAIR THAT DID NOT TURN UP (ruling 7, 14 Dec 2026), pressed by the secretary on the night and read off the league table.
 *
 * By the Rules a side that does not start loses its match (Rule 5.3a). Two clubs, two four-balls, a point a match. Both of
 * Ardlui's pairs stay away, so when both are said Balfron has won the meeting 2-0: Played 1, Won 1, 2 points, against
 * Played 1, Won 0 and nothing. One match is then put back, and neither pair came to it: the meeting is 1-0.
 *
 * Its own throwaway league (a zz- club, dropped in the `finally`); the week is drawn by the same screen. Service workers
 * blocked; memory: one browser context and one page, about 150 MB.
 */
test.describe("a league pair that did not turn up", () => {
  const WALKED = ["desktop", "phone"];
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("the secretary says who was missing, the table moves, and it can be put back", async ({ browser, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "two sizes: a third seeding proves nothing more");
    test.setTimeout(180_000);
    const mark = `zz-absent-pair-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const made = await makeEvent(club, "Thursday Interclub", {
        status: "live",
        stages: [{ type: "Round Robin", format: "Four-Ball", holes: 9, playedOn: addDays(dayIn(""), 7) }],
        players: 8,
        event: { leaguePoints: "match", leaguePairs: 2 },
      });
      const week = made.stages[0];
      for (const [c, name] of ["Ardlui", "Balfron"].entries()) {
        const g = await prisma.group.create({ data: { eventId: made.event.id, name: `${mark} ${name}`, position: c } });
        const own = made.players.slice(c * 4, c * 4 + 4);
        await prisma.player.updateMany({ where: { id: { in: own.map((p) => p.id) } }, data: { groupId: g.id } });
        for (const k of [0, 1]) {
          await prisma.team.create({
            data: {
              eventId: made.event.id,
              stageId: week.id,
              name: `${name} pair ${k + 1}`,
              seed: k + 1,
              clubGroupId: g.id,
              members: { create: own.slice(k * 2, k * 2 + 2).map((p, position) => ({ playerId: p.id, position })) },
            },
          });
        }
      }
      const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
      try {
        await signIn(context, baseURL!, club, made.event.id);
        const page = await context.newPage();
        await page.goto(`/teams?round=${week.id}`);
        const draw = page.getByRole("button", { name: "Draw this week", exact: true });
        await live(draw, "Draw this week");
        await draw.click();
        await expect
          .poll(() => prisma.match.count({ where: { eventId: made.event.id, stageId: week.id } }), { message: "the week's two four-balls were not stored" })
          .toBe(2);
        await page.reload();

        await expect(table(page, `${mark} Ardlui`), "CONTROL: drawn, and nobody has played").toHaveText([/./, `${mark} Ardlui`, "0", "0", "0", "0.00"]);

        // ── the second pair, then the first: the meeting is over once both are said ──
        await say(page, 2, "Ardlui pair 2");
        await expect(page.getByText("Ardlui pair 2 did not turn up. Balfron pair 2 win.", { exact: true })).toBeVisible();
        await expect(table(page, `${mark} Balfron`), "the point counts, and the meeting is not over yet").toHaveText([/./, `${mark} Balfron`, "0", "0", "0", "1.00"]);
        await say(page, 1, "Ardlui pair 1");
        await expect(page.getByText("Ardlui pair 1 did not turn up. Balfron pair 1 win.", { exact: true })).toBeVisible();

        await page.reload();
        await expect(table(page, `${mark} Balfron`), "after a reload: played one, won one, two points").toHaveText([/./, `${mark} Balfron`, "1", "1", "0", "2.00"]);
        await expect(table(page, `${mark} Ardlui`), "played one, won none, no points").toHaveText([/./, `${mark} Ardlui`, "1", "0", "0", "0.00"]);

        // ── the second match put back, and nobody came to it at all ──
        await expect(page.getByRole("button", { name: /^Put it back: / })).toHaveCount(2);
        const putBack = page.getByRole("button", { name: /^Put it back: \S+ pair 2 v / });
        await live(putBack, "Put it back");
        await putBack.click();
        await expect(page.getByText("Ardlui pair 2 did not turn up. Balfron pair 2 win.", { exact: true })).toHaveCount(0);
        await say(page, 2, "Neither pair");
        await expect(page.getByText("Not played", { exact: true })).toBeVisible();
        await page.reload();
        await expect(page.getByText("Not played", { exact: true }), "neither pair came: said, after a reload").toBeVisible();
        await expect(table(page, `${mark} Balfron`), "one match won, the other played by neither").toHaveText([/./, `${mark} Balfron`, "1", "1", "0", "1.00"]);
      } finally {
        await context.close();
      }
    } finally {
      await dropClub(mark);
    }
  });

  /**
   * A MEETING PLAYED LATER IN THE WEEK (ruling 8, 14 Dec 2026). Four clubs, one pair each: the week's two meetings are drawn,
   * and one is scored. The secretary draws the week again: it is asked about the OTHER meeting's match only, and the scored
   * one is the same row afterwards. Which two clubs meet is read off the draw, never assumed. Then Ardlui names a second pair:
   * each club has the one the league asks for, so it can win nothing, and its own row says it waits for an opponent (ruling
   * 12). The two members are the last two the fixture made.
   */
  test("the week is drawn again after one meeting is played, and that meeting keeps its match", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "one size: the press and its words are the same on a phone");
    test.setTimeout(120_000);
    const mark = `zz-friday-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const made = await makeEvent(club, "Two Evenings", {
        status: "live",
        stages: [{ type: "Round Robin", format: "Four-Ball", holes: 9, playedOn: addDays(dayIn(""), 7) }],
        players: 10,
        event: { leaguePoints: "match", leaguePairs: 1 },
      });
      const week = made.stages[0];
      for (const [c, name] of ["Ardlui", "Balfron", "Cardross", "Drymen"].entries()) {
        const g = await prisma.group.create({ data: { eventId: made.event.id, name: `${mark} ${name}`, position: c } });
        const own = made.players.slice(c * 2, c * 2 + 2);
        await prisma.player.updateMany({ where: { id: { in: own.map((p) => p.id) } }, data: { groupId: g.id } });
        await prisma.team.create({
          data: {
            eventId: made.event.id, stageId: week.id, name: `${name} pair`, seed: 1, clubGroupId: g.id,
            members: { create: own.map((p, position) => ({ playerId: p.id, position })) },
          },
        });
        if (c === 0) await prisma.player.updateMany({ where: { id: { in: made.players.slice(8).map((p) => p.id) } }, data: { groupId: g.id } });
      }
      const drawn = () => prisma.match.findMany({ where: { eventId: made.event.id, stageId: week.id }, select: { id: true, teamAId: true, teamBId: true, holes: true }, orderBy: { round: "asc" } });
      const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block" });
      try {
        await signIn(context, baseURL!, club, made.event.id);
        const page = await context.newPage();
        await page.goto(`/teams?round=${week.id}`);
        const draw = page.getByRole("button", { name: "Draw this week", exact: true });
        await live(draw, "Draw this week");
        await draw.click();
        await expect.poll(async () => (await drawn()).length, { message: "the week's two four-balls were not stored" }).toBe(2);

        const [thursday, friday] = await drawn();
        await prisma.match.update({ where: { id: thursday.id }, data: { holes: JSON.stringify(["A", ...JSON.parse(thursday.holes).slice(1)]) } });
        await page.reload();
        const again = page.getByRole("button", { name: "Redraw this week", exact: true });
        await live(again, "Redraw this week");
        await again.click();
        await expect(page.getByText(/^A meeting with a score, or with a pair recorded as not turning up, keeps its matches\. Drawing again discards the other match and pairs the nominated pairs again\.$/)).toBeVisible();
        await page.getByRole("button", { name: "Replace them", exact: true }).click();
        await expect(page.getByText("1 four-ball drawn. A meeting with a score, or with a pair recorded as not turning up, keeps its matches.", { exact: false })).toBeVisible();

        const now = await drawn();
        expect(now.map((m) => m.id), "the scored match was drawn again").toContain(thursday.id);
        expect(now.map((m) => m.id), "the other match was left as it was").not.toContain(friday.id);
        expect(now.find((m) => m.id !== thursday.id), "Friday's two clubs no longer meet").toMatchObject({ teamAId: friday.teamAId, teamBId: friday.teamBId });

        // A second pair for Ardlui, whose club is the first on the screen and the only one with anybody left to pick.
        await page.reload();
        const spare = made.players.slice(8).map((p) => page.getByRole("button").filter({ hasText: `${p.name} (` }));
        await live(spare[0], "the first spare member");
        for (const who of spare) await who.click();
        await page.getByRole("button", { name: /Nominate pair/ }).first().click();
        const late = page.getByRole("listitem").filter({ hasText: `${made.players[8].name} / ${made.players[9].name}` });
        await expect(late, "the late pair is not on the sheet, or not said to wait").toContainText("Waiting for an opponent. It scores nothing until one is named.", { timeout: 20_000 });
        expect(await drawn(), "a match was made for a pair with nobody to play").toHaveLength(2);
      } finally {
        await context.close();
      }
    } finally {
      await dropClub(mark);
    }
  });
});

/** A club's row in the league table, cell by cell (place, team, played, won, holes, points): the only table with a Played column and the club's name in a cell of its own. */
const table = (page: Page, name: string) =>
  page
    .getByRole("table")
    .filter({ has: page.getByRole("columnheader", { name: "Played", exact: true }) })
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name, exact: true }) })
    .getByRole("cell");

/** The two presses on the match of the clubs' nth pairs: that somebody is missing, and who. */
async function say(page: Page, pair: number, who: string) {
  const missing = page.getByRole("button", { name: new RegExp(`^Didn.t turn up: \\S+ pair ${pair} v \\S+ pair ${pair}$`) });
  await live(missing, "Didn't turn up");
  await missing.click();
  const asked = page.getByText("Who did not turn up?", { exact: true });
  await expect(asked).toBeVisible();
  // The answers stand beside the question: a pair's name is on its team sheet too.
  await asked.locator("..").getByRole("button", { name: who, exact: true }).click();
  await expect(asked, "the press was not taken").toHaveCount(0);
}
