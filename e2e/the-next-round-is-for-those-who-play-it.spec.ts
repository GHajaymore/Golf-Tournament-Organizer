import { test, expect } from "./coverage";
import type { Page } from "@playwright/test";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signInWith, addDays, dayIn, centre, saidBeside, CARD_PARS } from "./rounds-fixture";
import { withTeeTimesAs, type TeeTimesPage } from "./console/teeTimes";

/**
 * THE NEXT ROUND IS FOR THOSE WHO PLAY IT, AS THE SECRETARY MAKES IT (hunt H7, 13 Dec 2026).
 *
 *   a round robin of pairs     Round 2 is drawn pair against pair, six matches of four pairs; Redraw ASKS, with the number,
 *                              before it removes them: Keep leaves the same six, Replace makes six new ones, still of pairs.
 *                              It had deleted the six and drawn 28 singles, partners against each other, and asked nothing (F1).
 *   the winner of each flight  meets the other, and pressed again with nothing changed the same two meet (F3).
 *   a sheet saved before the   says who missed the cut before Publish is pressed, Publish refuses with the same names, and
 *   cut                        nobody is shown it; drawn again for the three who made it, it is published, the one who made it
 *                              reads a tee time with two partners and the one who did not reads that he missed the cut (F4).
 *
 * Every figure is worked by hand: 4 pairs, each pair once, is 4 x 3 / 2 = 6; the first of each flight of three wins both
 * matches; six medal cards are 0, 1, 2, 3, 4 and 5 over, and the top three go on.
 *
 * WHAT IT CANNOT SEE: a cut of the pairs themselves, the ties at a line and a round finished out of order, which are pressed
 * over a database in memory in `the-next-round-is-drawn-for-who-plays-it.test.ts` and `the-cut-and-who-plays-next.test.ts`.
 *
 * Service workers blocked (`withTeeTimesAs`). Memory: one browser context and one page at a time, about 150 MB.
 */
const WALKED = ["desktop", "phone"];
const markFor = (what: string, project: string) => `zz-npl-${what}-${project}`;
const UTC = "UTC";

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000, serviceWorkers: "block" });
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** A match won 10 and 8 by the first named. */
const WON = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]);
const drawSection = (screen: TeeTimesPage) => screen.openSection("draw");
const question = (page: Page) => page.getByRole("group", { name: "Replace Round 2's matches?" });

test("a round of pairs is drawn pair against pair, and drawing it again asks before it removes six matches", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  const mark = markFor("pairs", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players, flights } = await makeEvent(club, "Pairs League", {
      status: "live",
      stages: [{ type: "Round Robin", format: "Four-Ball" }, { type: "Round Robin", format: "Four-Ball" }],
      players: 8,
      flights: 1,
    });
    const [first, second] = stages;
    const PAIRS = 4;
    const pairsOf: Record<string, string[]> = { [first.id]: [], [second.id]: [] };
    for (const round of stages) {
      for (let p = 0; p < PAIRS; p++) {
        const side = await prisma.team.create({ data: { eventId: event.id, stageId: round.id, name: `zz-Pair ${p + 1}`, seed: p + 1 } });
        pairsOf[round.id].push(side.id);
        for (const [position, who] of players.slice(p * 2, p * 2 + 2).entries()) {
          await prisma.teamMember.create({ data: { teamId: side.id, playerId: who.id, position } });
        }
      }
    }
    let n = 0;
    for (let a = 0; a < PAIRS; a++) {
      for (let b = a + 1; b < PAIRS; b++) {
        await prisma.match.create({
          data: {
            eventId: event.id, stageId: first.id, groupId: flights[0].id, round: ++n, playerAId: "", playerBId: "",
            teamAId: pairsOf[first.id][a], teamBId: pairsOf[first.id][b], holes: WON, scoreStatus: "approved",
          },
        });
      }
    }
    const SIX = (PAIRS * (PAIRS - 1)) / 2;
    const drawn = () => prisma.match.findMany({ where: { stageId: second.id }, orderBy: { id: "asc" } });
    const ids = async () => (await drawn()).map((m) => m.id);
    /** Six matches, each pair against each other pair once, and no match of players. */
    const expectPairsMeet = async (when: string) => {
      const rows = await drawn();
      expect(rows.filter((m) => m.playerAId || m.playerBId).length, `${when}: a match was drawn between players`).toBe(0);
      expect(new Set(rows.map((m) => [m.teamAId, m.teamBId].sort().join("|"))).size, `${when}: not every pair against every other`).toBe(SIX);
      expect(rows.every((m) => pairsOf[second.id].includes(m.teamAId) && pairsOf[second.id].includes(m.teamBId)), `${when}: a match of sides that are not Round 2's`).toBe(true);
    };
    expect(await ids(), "CONTROL: Round 2 is already drawn").toEqual([]);

    await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId: event.id }, async (screen, page) => {
      watchPageErrors(page, errors, "secretary");
      await screen.open(second.id);
      const press = (await drawSection(screen)).getByRole("button", { name: "Draw Round 2's matches", exact: true });
      await centre(press);
      await press.click();
      await expect.poll(async () => (await ids()).length, { message: "Round 2 was not drawn", timeout: 30_000 }).toBe(SIX);
      await expectPairsMeet("drawn");
      const made = await ids();

      await screen.open(second.id);
      const redraw = (await drawSection(screen)).getByRole("button", { name: "Redraw Round 2's matches", exact: true });
      await expect((await drawSection(screen)).getByRole("button", { name: /Generate matches|Regenerate matches/ }), "two presses that draw one round").toHaveCount(0);
      await centre(redraw);
      await redraw.click();
      await expect(question(page), "six drawn matches were about to go and nothing was asked").toContainText("Round 2 already has 6 matches");
      await saidBeside(question(page), redraw, "asking before a redraw");
      await question(page).getByRole("button", { name: "Keep them", exact: true }).click();
      await expect(question(page)).toHaveCount(0);
      await expect(redraw).toBeEnabled();
      expect(await ids(), "Keep them changed the matches").toEqual(made);

      await redraw.click();
      await question(page).getByRole("button", { name: "Replace them", exact: true }).click();
      await expect(question(page)).toHaveCount(0);
      await expect
        .poll(async () => { const now = await ids(); return now.length === SIX && !now.some((id) => made.includes(id)); }, { message: "Replace them did not draw six new matches", timeout: 30_000 })
        .toBe(true);
      await expectPairsMeet("drawn again");
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the two flight winners meet in Round 2, and the same two meet when it is drawn again", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  const mark = markFor("winners", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players, flights } = await makeEvent(club, "Flight Winners", {
      status: "live",
      stages: [
        { type: "Round Robin", format: "Match Play", scoringBasis: "gross" },
        { type: "Round Robin", format: "Match Play", scoringBasis: "gross" },
      ],
      players: 6,
      flights: 2,
    });
    const [first, second] = stages;
    await prisma.stage.update({ where: { id: second.id }, data: { cutEnabled: true, cutScope: "perFlight", cutMode: "count", cutCount: 1 } });
    const inFlight = flights.map((f) => players.filter((p) => p.groupId === f.id));
    expect(inFlight.map((f) => f.length), "the fixture's two flights of three").toEqual([3, 3]);
    for (const [f, field] of inFlight.entries()) {
      for (const [round, [a, b]] of [[0, 1], [0, 2], [1, 2]].entries()) {
        await prisma.match.create({
          data: { eventId: event.id, stageId: first.id, groupId: flights[f].id, round: round + 1, playerAId: field[a].id, playerBId: field[b].id, holes: WON, scoreStatus: "approved" },
        });
      }
    }
    const winners = inFlight.map((f) => f[0].id).sort();
    const drawn = () => prisma.match.findMany({ where: { stageId: second.id }, select: { id: true, playerAId: true, playerBId: true } });
    const meet = async () => (await drawn()).map((m) => [m.playerAId, m.playerBId].sort());

    await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId: event.id }, async (screen, page) => {
      watchPageErrors(page, errors, "secretary");
      await screen.open(second.id);
      const press = (await drawSection(screen)).getByRole("button", { name: "Draw Round 2's matches", exact: true });
      await centre(press);
      await press.click();
      await expect.poll(meet, { message: "Round 2 is not the two flight winners" }).toEqual([winners]);
      const made = (await drawn())[0].id;

      await screen.open(second.id);
      const redraw = (await drawSection(screen)).getByRole("button", { name: "Redraw Round 2's matches", exact: true });
      await centre(redraw);
      await redraw.click();
      await expect(question(page)).toContainText("Round 2 already has 1 match.");
      await question(page).getByRole("button", { name: "Replace it", exact: true }).click();
      await expect(question(page)).toHaveCount(0);
      await expect.poll(async () => { const now = await drawn(); return now.length === 1 && now[0].id !== made; }, { message: "Round 2 was not drawn again" }).toBe(true);
      expect(await meet(), "nothing changed in Round 1, and somebody else was drawn").toEqual([winners]);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a sheet saved before the cut is not published with players who missed it, and is once it is drawn again", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  const mark = markFor("sheet", testInfo.project.name);
  const club = await makeClub(mark, { timeZone: UTC });
  try {
    const { event, stages, players } = await makeEvent(club, "Two Day Medal", {
      status: "live",
      stages: [
        { scoringBasis: "gross", playedOn: dayIn(UTC) },
        { scoringBasis: "gross", playedOn: addDays(dayIn(UTC), 2) },
      ],
      players: 6,
    });
    const [first, second] = stages;
    for (const [over, p] of players.entries()) {
      const strokes = CARD_PARS.map((par, h) => par + (h < over ? 1 : 0));
      await prisma.scorecard.create({ data: { eventId: event.id, stageId: first.id, playerId: p.id, strokes: JSON.stringify(strokes), status: "approved" } });
    }
    const through = players.slice(0, 3);
    const out = players.slice(3);
    await prisma.stage.update({
      where: { id: second.id },
      data: {
        cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: through.length,
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: players.slice(0, 4).map((p) => p.id) },
            { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: players.slice(4).map((p) => p.id) },
          ],
        }),
      },
    });
    const round2 = () => prisma.stage.findUniqueOrThrow({ where: { id: second.id } });
    const onSheet = async () =>
      (JSON.parse((await round2()).teeSheet ?? "{}") as { groups: { playerIds: string[] }[] }).groups.flatMap((g) => g.playerIds).sort();
    const missed = `${out[0].name}, ${out[1].name} and ${out[2].name} missed the cut, so this tee sheet can't be used as it is.`;

    await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId: event.id }, async (screen, page) => {
      watchPageErrors(page, errors, "secretary");
      await test.step("the cut is made on Home: three go on", async () => {
        expect((await page.goto(`/dashboard?bust=${Date.now()}`))?.status(), "the secretary is signed in").toBe(200);
        const cut = page.getByRole("region", { name: "The cut is ready" });
        await cut.getByRole("button", { name: "Approve the cut" }).click();
        await page.getByRole("button", { name: "Make the cut" }).click();
        await expect(cut).toHaveCount(0);
        await expect
          .poll(async () => (await prisma.scorecard.findMany({ where: { stageId: second.id } })).map((c) => c.playerId).sort(), { message: "Round 2 is not the top three" })
          .toEqual(through.map((p) => p.id).sort());
      });

      const publish = async () => {
        const button = screen.foot().getByRole("button", { name: "Publish Round 2's tee times", exact: true });
        await live(button);
        await centre(button);
        await button.click();
        const sure = screen.foot().getByRole("button", { name: "Publish the tee sheet", exact: true });
        await live(sure);
        await sure.click();
        return button;
      };

      await test.step("the sheet says who missed the cut, and Publish refuses with their names", async () => {
        await screen.open(second.id);
        await expect(page.locator("[data-sheet-cut-out]"), "nothing is said before the press").toContainText(missed);
        const button = await publish();
        // The refusal of the press, in the foot over it, not the card above that said it first.
        const refused = screen.foot().getByRole("alert").filter({ hasText: missed });
        await expect(refused, "Publish was not refused in words").toBeVisible();
        await expect(button, "the press is not offered again").toBeVisible();
        await saidBeside(refused, button, "publishing a sheet that holds players who missed the cut");
        expect((await round2()).teeSheetPublished, "players who are out were given tee times").toBe(false);
      });

      await test.step("drawn again for the three, it is published", async () => {
        const section = await drawSection(screen);
        await section.getByRole("button", { name: /^Re-draw this sheet/ }).click();
        await screen.foot().getByRole("button", { name: /^Save sheet/ }).click();
        await expect.poll(onSheet, { message: "the sheet is not the three who made the cut" }).toEqual(through.map((p) => p.id).sort());
        await screen.open(second.id);
        await expect(screen.foot().getByRole("button", { name: "Publish Round 2's tee times", exact: true })).toBeVisible();
        await expect(page.locator("[data-sheet-cut-out]"), "the sheet still says it holds players who are out").toHaveCount(0);
        await publish();
        await expect.poll(async () => (await round2()).teeSheetPublished, { message: "the sheet was not published" }).toBe(true);
      });
    });

    await test.step("on their phones: one has a time and two partners, the other missed the cut", async () => {
      const phoneOf = async (p: (typeof players)[number], read: (main: ReturnType<Page["locator"]>) => Promise<void>) => {
        const { session } = await memberSession(event.id, p.email, p.name);
        const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
        try {
          await signInWith(context, baseURL!, session, event.id);
          const phone = await context.newPage();
          watchPageErrors(phone, errors, p.name);
          expect((await phone.goto(`/me?bust=${Date.now()}`))?.status(), `${p.name} is signed in`).toBe(200);
          await read(phone.locator("main"));
        } finally {
          await context.close();
        }
      };
      await phoneOf(through[0], async (main) => {
        await expect(main.getByText(/^Group 1 · /)).toBeVisible();
        await expect(main.getByText(/^With /)).toContainText(through[1].name);
        await expect(main.getByText(/^With /)).toContainText(through[2].name);
      });
      await phoneOf(out[0], async (main) => {
        await expect(main.getByText("Missed the cut", { exact: true })).toBeVisible();
        await expect(main.getByText(/^Group \d+ · /)).toHaveCount(0);
      });
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
