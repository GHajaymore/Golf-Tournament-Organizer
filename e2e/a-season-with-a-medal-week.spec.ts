import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, gotoStages, CARD_PARS, type Club } from "./rounds-fixture";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";

/**
 * A SEASON WITH A MEDAL WEEK, AS THE SECRETARY (rulings 1 to 3 of 13 Dec 2026; H5 F1): written from the ruling, not the code.
 *
 * Three Stableford weeks are played. He adds the club's medal as week four and is told, on Rounds, that points and strokes
 * cannot be added and that the medal will have its own result. On the night, before a card is in, the season is still the
 * season. The medal is then played: the board opens on it, says it is not in the total, and has the season one press away
 * (ruling A2). Somebody else wins it: its sheet says so, the season does not move, and once the week is closed the board
 * opens on the season again. The report names the season's winner with the medal's winner on the medal's own line. The
 * whole table used to vanish that night.
 *
 *   before   Rounds → Add a round           after   the board, the week sheet, the final report
 *
 * BY HAND, par 71, everybody off nought, the strokes over or under one to a hole (a birdie 3 points, a bogey 1):
 *   weeks 1 to 3   second entry 4 under = 40 points, first 2 over = 34, third 6 over = 30: 120, 102 and 90
 *   the medal      third entry 70, first 73, second 75
 * The cards are written as rows: they stand for a scorer's, and scoring is other specs' to walk. The players are the
 * fixture's invented names, read from the fixture. Service workers blocked (a save spec's rule on WebKit). Memory: one
 * browser context and one page, about 150 MB.
 */
const MARK = "zz-medal-week";
let club: Club;
let eventId = "";
let weeks: string[] = [];
let first = { id: "", name: "" };
let second = { id: "", name: "" };
let third = { id: "", name: "" };

const card = (over: number) => JSON.stringify(CARD_PARS.map((par, hole) => par + (hole < Math.abs(over) ? Math.sign(over) : 0)));
const post = (stageId: string, playerId: string, over: number) =>
  prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: card(over), status: "entered" } });

test.beforeAll(async () => {
  await dropClub(MARK);
  club = await makeClub(MARK);
  const made = await makeEvent(club, "Tuesday Stableford", {
    status: "draft",
    stages: [{ format: "Stableford" }, { format: "Stableford" }, { format: "Stableford" }],
    players: 3,
    event: { shape: "series", standingsOver: "season" },
  });
  eventId = made.event.id;
  weeks = made.stages.map((s) => s.id);
  [first, second, third] = made.players.map((p) => ({ id: p.id, name: p.name }));
  await prisma.player.updateMany({ where: { eventId }, data: { handicap: 0 } });
});

test.afterAll(async () => {
  try {
    await dropClub(MARK);
  } finally {
    await prisma.$disconnect();
  }
});

async function rowsOf(page: Page, within: string) {
  const rows = page.locator(`${within} table tbody tr`);
  await expect(rows).toHaveCount(3);
  return rows;
}
async function inThisOrder(page: Page, within: string, want: [string, string][]) {
  const rows = await rowsOf(page, within);
  for (const [i, [name, total]] of want.entries()) {
    await expect(rows.nth(i), `row ${i + 1} is not ${name}`).toContainText(name);
    await expect(rows.nth(i).locator("td").last(), `${name}'s total`).toHaveText(total);
  }
}

test("the season stands through its medal week, and the medal has its own winner", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  await signIn(context, baseURL!, club, eventId);
  const season: [string, string][] = [[second.name, "120"], [first.name, "102"], [third.name, "90"]];
  const under = "Total of Rounds 1 to 3 (Stableford). Round 4 (Medal, net) has its own result.";
  try {
    const page = await context.newPage();
    watchPageErrors(page, errors, "secretary");

    await test.step("he adds the medal, and Rounds says it will not count", async () => {
      await gotoStages(page);
      const open = page.getByRole("button", { name: /^Add a round/ });
      await live(open);
      await open.click();
      await page.getByRole("button", { name: /^Stroke play round/ }).click();
      await page.getByLabel("Format for every round added").selectOption("Stroke Play");
      await page.getByRole("button", { name: "Add stroke play round", exact: true }).click();
      await expect
        .poll(async () => prisma.stage.count({ where: { eventId } }), { timeout: 30_000, message: "the medal was not added" })
        .toBe(4);
      const medal = await prisma.stage.findFirstOrThrow({ where: { eventId, position: 3 }, select: { id: true, format: true, scoringBasis: true } });
      expect([medal.format, medal.scoringBasis], "CONTROL: the round added is a net medal").toEqual(["Stroke Play", "net"]);
      weeks.push(medal.id);
      await expect(
        page.getByText(
          "Round 4 is Medal (net). The other rounds are Stableford, and points and strokes cannot be added. Round 4 will have its own result and will not count in the total. To count it, score it the same way as the others.",
        ),
        "nothing said the medal will not count",
      ).toBeVisible({ timeout: 30_000 });
    });

    await test.step("the three Stableford weeks are played and closed, and the season is live", async () => {
      for (const week of weeks.slice(0, 3)) {
        await post(week, first.id, 2);
        await post(week, second.id, -4);
        await post(week, third.id, 6);
        await prisma.stage.update({ where: { id: week }, data: { closedAt: new Date() } });
      }
      await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    });

    await test.step("medal night, no card in yet: the board and the sheet still hold the season", async () => {
      await page.goto(`/leaderboard?bust=${Date.now()}`);
      await inThisOrder(page, "main", season);
      await expect(page.getByText(under)).toBeVisible();
      await page.goto(`/week?round=${weeks[3]}&bust=${Date.now()}`);
      await expect(page.getByText("Own result", { exact: true })).toBeVisible();
      await inThisOrder(page, ".card:has(.card-title:text-is('Season standings going into this week'))", season);
    });

    await test.step("the medal is played: it has its own winner, and the season has not moved", async () => {
      await post(weeks[3], first.id, 2);
      await post(weeks[3], second.id, 4);
      await post(weeks[3], third.id, -1);
      await page.goto(`/leaderboard?bust=${Date.now()}`);
      const heading = page.locator("[data-own-result]");
      await expect(heading, "the board does not say whose table it opened on").toContainText("Round 4, Medal (net). Own result, not in the total.");
      const medal = page.locator("main table tbody tr");
      await expect(medal.first(), "the medal's own board does not lead with its winner").toContainText(third.name);
      await expect(medal.first()).toContainText("70");
      const overall = heading.getByRole("link", { name: "Overall", exact: true });
      await live(overall);
      await overall.click();
      await expect(page).toHaveURL(/round=overall/);
      await inThisOrder(page, "main", season);
      await expect(page.getByText(under)).toBeVisible();
      await expect(heading, "the season is headed as the medal").toHaveCount(0);
      const picker = page.getByLabel("Which round the leaderboard shows");
      await live(picker);
      await picker.selectOption(weeks[3]);
      await expect(page).toHaveURL(new RegExp(`round=${weeks[3]}`));
      await expect(medal.first()).toContainText(third.name);
      await page.goto(`/week?round=${weeks[3]}&bust=${Date.now()}`);
      await expect(page.locator(".card", { has: page.locator(".card-title", { hasText: /^Own result$/ }) }).locator("tbody tr").first()).toContainText(third.name);
      await inThisOrder(page, ".card:has(.card-title:text-is('Season standings going into this week'))", season);
      // A week that was played before it: its sheet is as it was.
      await page.goto(`/week?round=${weeks[2]}&bust=${Date.now()}`);
      await inThisOrder(page, ".card:has(.card-title:text-is('Standings after this week'))", season);
    });

    await test.step("the week is closed: the board opens on the season again", async () => {
      await prisma.stage.update({ where: { id: weeks[3] }, data: { closedAt: new Date() } });
      await page.goto(`/leaderboard?bust=${Date.now()}`);
      await inThisOrder(page, "main", season);
      await expect(page.getByText(under)).toBeVisible();
      await expect(page.locator("[data-own-result]")).toHaveCount(0);
    });

    await test.step("the report names the season's winner, and the medal's on its own line", async () => {
      await prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt: new Date() } });
      await page.goto(`/reports/final?bust=${Date.now()}`);
      const report = page.locator(".fr-page");
      await expect(report.locator(".fr-champ-name")).toHaveText(second.name);
      await expect(report.locator(".fr-champ-fig")).toContainText("120");
      await expect(report).toContainText(under);
      const each = report.locator('[aria-labelledby="fr-rounds-h"]');
      await expect(each).toContainText("Round 4 (Medal, net)");
      await expect(each).toContainText(`${third.name} · 70`);
    });
  } finally {
    await context.close();
  }
  expect(errors, "a screen threw").toEqual([]);
});
