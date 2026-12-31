import type { BrowserContext, Page, TestInfo } from "@playwright/test";
import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signIn, signInWith, type Club } from "./rounds-fixture";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { watchPageErrors } from "./page-errors";

/**
 * A LEAGUE WEEK NOBODY HAS DRAWN TAKES NO CARD, AND THE REFUSAL SAYS WHAT TO DO (30 Dec 2026), walked at three sizes as the secretary and
 * as a player on his phone. Each types a card on Score entry before the week is drawn, saves it, and is refused in the signed sentence over
 * the card, with nothing stored; the secretary draws the week on Teams & pairs; the card is typed again on the match, is taken, and the
 * league table shows it.
 *
 * THE GOLF, by hand: nine holes, gross, handicaps 0, a point a match. Ardlui 4 on every hole, Balfron 5: Ardlui wins holes 1 to 5 and is
 * 5 up with 4 to play, which is over (Rule 3.2a(3)). Ardlui 1, Balfron 0.
 *
 * Its own zz- club, deleted after. The other refusals, and the older cards of a pair, are held on real rows by
 * `src/lib/__tests__/a-league-card-waits-for-its-draw.audit.test.ts`.
 */
const HOLES = 9;
const PEOPLE = ["zz-Ann Ardlui", "zz-Cal Ardlui", "zz-Bo Balfron", "zz-Dee Balfron"];
const DESK = "Week 1 has not been drawn, so these scores were not saved. Write them down, draw Week 1, then enter them on the match.";
const PLAYER = "Week 1 has not been drawn, so these scores were not saved. Write them on paper, and ask the organizer to draw Week 1.";

async function aLeague(club: Club) {
  const card = (n: number) => JSON.stringify(new Array(18).fill(n));
  const { event, stages, players } = await makeEvent(club, "Thursday League", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Four-Ball", holes: HOLES, scoringBasis: "gross" }],
    players: 4,
    event: {
      launchedAt: new Date(), shape: "series", leaguePoints: "match", leaguePairs: 1, scoreEntryBy: "players", scoreEntryWindow: "during",
      customPars: card(4), customYards: card(380), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const weekId = stages[0].id;
  const people = [];
  const pairs = [];
  for (const [c, name] of ["Ardlui", "Balfron"].entries()) {
    const g = await prisma.group.create({ data: { eventId: event.id, name: `${club.mark} ${name}`, position: c } });
    const own = [];
    for (const i of [c * 2, c * 2 + 1]) own.push(await prisma.player.update({ where: { id: players[i].id }, data: { name: PEOPLE[i], handicap: 0, groupId: g.id } }));
    people.push(...own);
    pairs.push(
      await prisma.team.create({
        data: { eventId: event.id, stageId: weekId, name: `zz-${name} 1`, seed: 1, clubGroupId: g.id, members: { create: own.map((p, position) => ({ playerId: p.id, position })) } },
      }),
    );
  }
  return { eventId: event.id, weekId, people, pairs };
}
type League = Awaited<ReturnType<typeof aLeague>>;

/** Score entry on the week, on the full card. */
async function opensTheCards(page: Page, l: League) {
  await page.goto(`/entry?round=${l.weekId}`);
  const whole = page.getByRole("button", { name: "Full card" });
  await live(whole, "Full card");
  await whole.click();
  await expect(whole).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("input[data-score-cell]").first(), "Score entry offers no card").toBeVisible();
}

/** One player's card: the same figure typed on every hole, and its own Save card pressed. Answers with the card's place on the page. */
async function typesACard(page: Page, name: string, strokes: number) {
  const box = (hole: number) => page.getByLabel(`${name}, hole ${hole}, par 4`, { exact: true });
  const block = page.locator("div", { has: page.locator(":scope > div.sc-wrap") }).filter({ has: box(1) }).last();
  for (let hole = 1; hole <= HOLES; hole += 1) await block.getByLabel(`${name}, hole ${hole}, par 4`, { exact: true }).fill(String(strokes));
  await block.getByRole("button", { name: "Save card" }).click();
  return block;
}

/** Before the draw: the card is typed, and refused in words over it, the whole of them on the screen; the club has nothing. */
async function isRefused(page: Page, l: League, name: string, words: string) {
  await opensTheCards(page, l);
  const block = await typesACard(page, name, 4);
  await expect(block.locator("[data-not-taken]"), "the refusal is not over the card").toHaveText(`${name}: ${words}`);
  expect(await prisma.teamScorecard.count({ where: { stageId: l.weekId } }), "a card is stored for a week that is not drawn").toBe(0);
  expect(await pageSidewaysPx(page), "the page slides sideways").toBeLessThanOrEqual(0);
}

/** The secretary draws the week on Teams & pairs: one match, first pair against first pair. */
async function drawsTheWeek(page: Page, l: League): Promise<string> {
  await page.goto(`/teams?round=${l.weekId}`);
  const draw = page.getByRole("button", { name: "Draw this week", exact: true });
  await live(draw, "Draw this week");
  await draw.click();
  const drawn = () => prisma.match.findMany({ where: { stageId: l.weekId }, select: { id: true } });
  await expect.poll(async () => (await drawn()).length, { message: "the week's match was not stored" }).toBe(1);
  return (await drawn())[0].id;
}

/** Score entry again, the week drawn: a card typed and saved for each of `who`, and stored on the match. */
async function typesOnTheMatch(page: Page, l: League, matchId: string, who: { id: string; name: string; strokes: number }[]) {
  await opensTheCards(page, l);
  for (const { id, name, strokes } of who) {
    await typesACard(page, name, strokes);
    await expect
      .poll(async () => (await prisma.teamScorecard.findMany({ where: { stageId: l.weekId, playerId: id }, select: { matchId: true, strokes: true } })), { message: `${name}'s card is not stored once, on the match, as typed` })
      .toEqual([{ matchId, strokes: JSON.stringify(new Array(HOLES).fill(strokes)) }]);
  }
}

/** The league table on Teams & pairs: a club's points, its last column. Opened again until it says them: a match is worked after its card is stored. */
async function tableSays(page: Page, l: League, points: Record<string, number>) {
  await expect(async () => {
    await page.goto(`/teams?round=${l.weekId}`);
    const table = page.locator("table", { has: page.locator("th", { hasText: /^Played$/ }) }).first();
    await expect(table, "there is no league table").toBeVisible({ timeout: 10_000 });
    for (const [club, own] of Object.entries(points)) {
      const last = table.locator("tbody tr", { hasText: club }).locator("td").last();
      expect(Number(await last.innerText()), `${club}'s points`).toBe(own);
    }
  }).toPass({ timeout: 40_000 });
}

const aScreen = (browser: { newContext: (o: object) => Promise<BrowserContext> }, testInfo: TestInfo, baseURL: string) =>
  browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("the secretary types a card in a week that is not drawn, is told to draw it, draws it, types the cards on the match, and the table shows them", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const club = await makeClub(`zz-not-drawn-desk-${testInfo.project.name}`);
  const context = await aScreen(browser, testInfo, baseURL!);
  try {
    const l = await aLeague(club);
    await signIn(context, baseURL!, club, l.eventId);
    const page = await context.newPage();
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    await isRefused(page, l, l.people[0].name, DESK);
    const match = await drawsTheWeek(page, l);
    await typesOnTheMatch(page, l, match, l.people.map((p, i) => ({ id: p.id, name: p.name, strokes: i < 2 ? 4 : 5 })));
    await tableSays(page, l, { Ardlui: 1, Balfron: 0 });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await dropClub(club.mark);
  }
});

test("a player types a card in a week that is not drawn, is told to write it on paper, and enters it once the week is drawn", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const club = await makeClub(`zz-not-drawn-player-${testInfo.project.name}`);
  const [his, desks] = [await aScreen(browser, testInfo, baseURL!), await aScreen(browser, testInfo, baseURL!)];
  try {
    const l = await aLeague(club);
    const [ann, cal, bo, dee] = l.people;
    const member = await memberSession(l.eventId, ann.email!, ann.name);
    await signInWith(his, baseURL!, member.session, l.eventId);
    await signIn(desks, baseURL!, club, l.eventId);
    const [phone, desk] = [await his.newPage(), await desks.newPage()];
    const errors: string[] = [];
    watchPageErrors(phone, errors, "player");
    await isRefused(phone, l, ann.name, PLAYER);
    const matchId = await drawsTheWeek(desk, l);
    // The other three cards as rows: what their own phones leave. Hers is the one typed here, and the save works the match from all four.
    for (const [p, pair, strokes] of [[cal, l.pairs[0], 4], [bo, l.pairs[1], 5], [dee, l.pairs[1], 5]] as const) {
      await prisma.teamScorecard.create({ data: { eventId: l.eventId, stageId: l.weekId, teamId: pair.id, matchId, playerId: p.id, strokes: JSON.stringify(new Array(HOLES).fill(strokes)) } });
    }
    await typesOnTheMatch(phone, l, matchId, [{ id: ann.id, name: ann.name, strokes: 4 }]);
    // Her card is stored first and the match is worked from it after, in the same press.
    const worked = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true } })).holes) as string[]).slice(0, 5);
    await expect.poll(worked, { message: "her save did not work the match" }).toEqual(new Array(5).fill("A"));
    await tableSays(desk, l, { Ardlui: 1, Balfron: 0 });
    expect(errors).toEqual([]);
  } finally {
    await his.close();
    await desks.close();
    await dropClub(club.mark);
  }
});
