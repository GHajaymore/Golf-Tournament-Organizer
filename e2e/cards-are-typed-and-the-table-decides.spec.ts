import { test, expect, type Locator, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, CARD_PARS } from "./rounds-fixture";
import { innerTextsOf } from "./firefox-two-worlds";
import { live } from "./live";
import { overflowing } from "./overflow";
import { watchPageErrors } from "./page-errors";

/**
 * THE SECRETARY TYPES THE CARDS, AND THE LEAGUE TABLE DECIDES (29 Dec 2026, `held-for-later`), at all three sizes, on the app as it ships:
 * no header, so score files and league play-offs are held here as they are for a club.
 *
 *   Score entry       no Import scores, on a round of players and on a round of pairs; a card typed there is saved, and is there after a reload
 *   League settings   Scoring, pairs and the pair that does not turn up are asked, play-offs are not; saved, the club's own table is the
 *                     whole of the league: two clubs, one meeting, the lower cards first on one point
 *
 * Every "it is not there" waits for the screen's own controls first, so an empty page cannot pass. Each test has its own club, dropped in a
 * `finally`; invented names, `@example.invalid`.
 */
test.afterAll(async () => {
  await prisma.$disconnect();
});

const main = (page: Page): Locator => page.locator("main");
const importScores = (page: Page): Locator => page.getByRole("button", { name: /Import scores/ });
/** The whole card, which a phone keeps behind a press. */
async function wholeCard(page: Page, box: Locator) {
  const full = main(page).getByRole("button", { name: "Full card", exact: true });
  await expect(full.or(box).first(), "the entry screen has drawn no card").toBeVisible({ timeout: 30_000 });
  if (await full.isVisible()) {
    await live(full);
    await full.click();
  }
  await expect(box).toBeVisible({ timeout: 20_000 });
}

test("Score entry offers no Import scores, and a card typed there is saved", async ({ page, context, baseURL }, info) => {
  test.setTimeout(120_000);
  const mark = `zz-typedcards-${info.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "the secretary");
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Winter Medal", {
      status: "live",
      players: 4,
      stages: [{ scoringBasis: "gross" }, { format: "Four-Ball", scoringBasis: "gross" }],
    });
    for (const [i, pair] of [players.slice(0, 2), players.slice(2)].entries()) {
      await prisma.team.create({
        data: { eventId: event.id, stageId: stages[1].id, name: `${mark} pair ${i + 1}`, members: { create: pair.map((p, position) => ({ playerId: p.id, position })) } },
      });
    }
    await signIn(context, baseURL!, club, event.id);

    await test.step("a round where each player has a card", async () => {
      await page.goto(`/entry?round=${stages[0].id}`);
      const picker = main(page).getByLabel("Player", { exact: true });
      await live(picker, "the player picker");
      await expect(main(page).getByText("Whole field", { exact: true }), "the entry screen's own tools are not drawn").toBeVisible();
      await expect(importScores(page)).toHaveCount(0);
      expect(await overflowing(page), "something runs past the edge").toEqual([]);

      await picker.selectOption(players[0].id);
      const first = main(page).getByLabel(`Hole 1, par ${CARD_PARS[0]}`, { exact: true });
      await wholeCard(page, first);
      for (const [h, par] of CARD_PARS.entries()) await main(page).getByLabel(`Hole ${h + 1}, par ${par}`, { exact: true }).fill(String(par));
      await main(page).getByRole("button", { name: /^Save scorecard/ }).click();
      await expect
        .poll(async () => (await prisma.scorecard.findMany({ where: { eventId: event.id }, select: { playerId: true, strokes: true } })).map((c) => [c.playerId, c.strokes]), {
          timeout: 30_000,
          message: "the typed card was not saved",
        })
        .toEqual([[players[0].id, JSON.stringify(CARD_PARS)]]);

      await page.reload();
      await live(picker, "the player picker after a reload");
      await picker.selectOption(players[0].id);
      await wholeCard(page, first);
      await expect(first, "after a reload the card is not the one typed").toHaveValue(String(CARD_PARS[0]));
      await expect(importScores(page)).toHaveCount(0);
    });

    await test.step("a round of pairs", async () => {
      await page.goto(`/entry?round=${stages[1].id}`);
      const cell = page.locator("input[data-score-cell]").first();
      await wholeCard(page, cell);
      await expect(cell, "the pair's card is not drawn").toBeVisible();
      await expect(importScores(page)).toHaveCount(0);
      expect(await overflowing(page), "something runs past the edge").toEqual([]);
    });
    expect(errors).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});

test("League settings do not ask about play-offs, and the table decides the league", async ({ page, context, baseURL }, info) => {
  test.setTimeout(120_000);
  const mark = `zz-tabledecides-${info.project.name}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "the secretary");
  const club = await makeClub(mark);
  try {
    const { event, stages, players, flights } = await makeEvent(club, "Thursday League", {
      status: "live",
      players: 4,
      flights: 2,
      stages: [{ type: "Round Robin", format: "Four-Ball", scoringBasis: "gross" }],
    });
    // The week as its secretary left it: a pair from each club, their match, and both pairs' cards. Flight A is on par, Flight B one over.
    const week = stages[0].id;
    const sides: string[] = [];
    for (const [c, flight] of flights.entries()) {
      const own = players.filter((p) => p.groupId === flight.id);
      const team = await prisma.team.create({
        data: { eventId: event.id, stageId: week, clubGroupId: flight.id, seed: 1, name: `${mark} pair ${c + 1}`, members: { create: own.map((p, position) => ({ playerId: p.id, position })) } },
      });
      sides.push(team.id);
    }
    const match = await prisma.match.create({
      data: { eventId: event.id, stageId: week, groupId: flights[0].id, round: 1, playerAId: "", playerBId: "", teamAId: sides[0], teamBId: sides[1], holes: JSON.stringify(new Array(18).fill("A")) },
    });
    for (const [c, flight] of flights.entries()) {
      for (const p of players.filter((x) => x.groupId === flight.id)) {
        await prisma.teamScorecard.create({ data: { eventId: event.id, stageId: week, teamId: sides[c], matchId: match.id, playerId: p.id, strokes: JSON.stringify(CARD_PARS.map((par) => par + c)) } });
      }
    }
    await signIn(context, baseURL!, club, event.id);

    const league = page.locator("section", { has: page.locator(".page-kicker", { hasText: "League" }) });
    const scoring = league.getByLabel("Scoring", { exact: true });
    const open = async () => {
      await page.goto(`/teams?round=${week}&bust=${Date.now()}`);
      await expect(league, "Teams has not drawn the league").toBeVisible({ timeout: 30_000 });
      if (!(await scoring.isVisible())) await league.locator("summary", { hasText: "League settings" }).click();
      await live(scoring, "League settings");
    };
    /** The settings as they are asked: these, and nothing of play-offs. */
    const asksOnlyTheTable = async () => {
      await expect(league.getByLabel(/^Pairs per club each week/), "the settings are not drawn").toBeVisible();
      await expect(league.getByRole("button", { name: "Save league settings" })).toBeVisible();
      await expect(league.getByLabel("Play-offs")).toHaveCount(0);
      await expect(league.getByText(/play-off/i)).toHaveCount(0);
      expect(await overflowing(page), "something runs past the edge").toEqual([]);
    };

    await open();
    await live(scoring, "League settings");
    await scoring.selectOption({ label: "Match play — 1 point a win, ½ a half" });
    await asksOnlyTheTable();
    await league.getByLabel(/^Pairs per club each week/).fill("1");
    await league.getByRole("button", { name: "Save league settings" }).click();
    await expect(league.getByText("Saved.")).toBeVisible({ timeout: 20_000 });
    expect(
      await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { leaguePoints: true, leaguePairs: true, leaguePlayoffClubs: true } }),
    ).toEqual({ leaguePoints: "match", leaguePairs: 1, leaguePlayoffClubs: 0 });

    await open();
    await asksOnlyTheTable();
    await expect(league.getByRole("heading", { name: "League table", exact: true })).toBeVisible();
    // By hand: par beats one over on every hole, so Flight A has the match and its one point.
    const rows = league.locator("table", { has: page.locator("th", { hasText: /^Played$/ }) }).locator("tbody tr");
    await expect(rows).toHaveCount(2);
    const cells: string[][] = [];
    for (let i = 0; i < 2; i += 1) cells.push((await innerTextsOf(rows.nth(i).locator("td"))).map((said) => said.trim()));
    expect(cells.map(([place, name, played, won, , points]) => [place, name, played, won, points])).toEqual([
      ["1", flights[0].name, "1", "1", "1.00"],
      ["2", flights[1].name, "1", "0", "0.00"],
    ]);
    expect(errors).toEqual([]);
  } finally {
    await dropClub(mark);
  }
});
