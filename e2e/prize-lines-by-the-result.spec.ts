import type { Page, TestInfo } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { pressComplete } from "./end-early";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { openDisclosure } from "./console/index";
import { MoneyScreen } from "./console/money";
import { RoundsScreen } from "./console/rounds";
import { textContentsOf } from "./firefox-two-worlds"; // a Firefox 159 workaround; tripwire at Playwright 1.66

/**
 * A PRIZE GOES TO WHOEVER THE RESULT SAYS, AND ITS LINE FOLLOWS ITS FLIGHT (QA's gate on the prize lines, 18 and 19 Dec 2026).
 *
 * Six walks, as the secretary. The first three end on the published results page, the last three on the prize list:
 *
 *   1. a knockout      the medal's leader loses his semi-final; "Winner" opens on the winner of the Final, and he is on the report
 *   2. a team cup      two matches of the last session scored for the winners: the report names the session, never a player by
 *                      guess; and where only one match of it scored, that player, with the score he won by
 *   3. a renamed flight on two courses   "Flight C — Best net" follows Flight C to "Seniors", and opens on the Seniors' best net
 *   4. the field size on Event set-up makes the flights again, and says which prize lines moved and the new words of one typed with no dash
 *   5. the Arrangement card on the knockout's own screen says it
 *   6. the Draw line on Rounds & formats says it
 *
 * What other specs hold already, and this does not repeat: the rename of a flight whose prize was won and Generate flights
 * (`flight-board.spec.ts`), the knockout's own flights renamed and Start again (`knockout-flights-adjust.spec.ts`), and flight
 * finals (`each-flight-has-its-own-final.spec.ts`).
 *
 * Every figure below is worked by hand beside its fixture. Each walk has its own club for its own screen size, invented names,
 * dropped in the finally. Desktop and phone: the prize list and the draw are drawn differently on the two. One page each.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

test.beforeEach(({}, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the prize list and the draw have two shapes, a desktop's and a phone's");
  test.setTimeout(240_000);
});

/** A club of the test's own, gone afterwards whatever happened. Its events go first: they point at its courses' tees. */
async function withClub(testInfo: TestInfo, what: string, page: Page, walk: (club: rf.Club) => Promise<void>) {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-prizelines-${what}-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  try {
    await walk(club);
  } finally {
    await rf.prisma.event.deleteMany({ where: { organizationId: club.orgId } });
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

/** Press, and wait for the save's WHOLE answer: the app's own POST is listened for before the press and read to its end after. */
async function answered(page: Page, press: () => Promise<unknown>) {
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 30_000 });
  await press();
  await (await answer).finished();
}

/** The secretary completes it on the dashboard, and says yes to the box. */
async function makeFinal(page: Page, eventId: string) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await pressComplete(page);
  const make = page.getByRole("alertdialog").getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ });
  await expect(make, "the dashboard does not offer to make the results final").toBeVisible({ timeout: 30_000 });
  await answered(page, () => make.click());
  await expect
    .poll(async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, { timeout: 30_000, message: "the results were not made final" })
    .toBe("completed");
}

/** The names a prize's winner list gives a place to, in its own order: "1. Name". */
async function placed(money: MoneyScreen, category: string): Promise<string[]> {
  const picker = money.winnerOf(category);
  await expect(picker, `the winner list of ${category} cannot be used`).toBeEnabled({ timeout: 30_000 });
  const options = await textContentsOf(picker.locator("option"));
  return options.map((t) => t.split(" · ")[0].trim()).filter((t) => /^\d+\. /.test(t));
}

/** The secretary names the winner from the list, and it is stored. */
async function award(money: MoneyScreen, eventId: string, category: string, winner: { id: string }) {
  const picker = money.winnerOf(category);
  await live(picker);
  await answered(money.page, () => picker.selectOption(winner.id));
  await expect
    .poll(async () => (await rf.prisma.prize.findFirstOrThrow({ where: { eventId, category } })).winnerId, { timeout: 20_000, message: `${category} was not awarded` })
    .toBe(winner.id);
}

/** One of the cards over the prize list: "Total purse", "Awarded". */
const tally = (page: Page, kicker: string) =>
  page.locator("main .card").filter({ has: page.locator(".card-kicker", { hasText: new RegExp(`^${kicker}$`) }) }).first();

/** The published results page, open and final. */
async function openReport(page: Page, shareToken: string) {
  await page.goto(`/live/${shareToken}/report?bust=${Date.now()}`);
  await expect(page.locator(".fr-crest").filter({ hasText: "Final report" }), "there is no final report").toBeVisible({ timeout: 30_000 });
}

/** "Prize winners" on the results page: [prize, who has it], in its own order. */
async function prizeWinners(page: Page): Promise<string[][]> {
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "Prize winners" }) });
  await expect(section, "the report has no prize winners").toBeVisible({ timeout: 30_000 });
  const rows = section.locator(".fr-other > div");
  const winners: string[][] = [];
  for (let i = 0, n = await rows.count(); i < n; i++) {
    const [prize = ""] = await textContentsOf(rows.nth(i).locator("span"));
    const [who = ""] = await textContentsOf(rows.nth(i).locator("b"));
    winners.push([prize.trim(), who.trim()]);
  }
  return winners;
}

const prizeLines = async (eventId: string) =>
  (await rf.prisma.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { category: true } })).map((p) => p.category);

async function addPrizes(eventId: string, lines: Array<[category: string, amount: number]>) {
  for (const [i, [category, amount]] of lines.entries()) await rf.prisma.prize.create({ data: { eventId, category, amount, position: i + 1 } });
}

/** A card of `gross`, spread over the holes: each hole takes its share of what is over par, the early holes the odd ones. */
function cardOf(pars: readonly number[], gross: number): string {
  const over = gross - pars.reduce((a, b) => a + b, 0);
  const each = Math.floor(over / pars.length);
  return JSON.stringify(pars.map((par, h) => par + each + (h < over - each * pars.length ? 1 : 0)));
}

/**
 * 1. A medal sends four to a knockout. By hand: the medal is 71, 72, 73 and 74 (par 71), so the draw is 1 v 4 and 2 v 3. The
 * fourth beats the medal's leader, the second beats the third, the fourth beats the second in the Final. The places are the
 * draw's: the fourth 1st, the second 2nd, and the leader of the medal was beaten in the semi-finals.
 */
test("after a knockout, Winner opens on the winner of the Final, not on the medal's leader, and the report gives him the prize", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "knockout", page, async (club) => {
    const day = rf.dayIn("UTC");
    const { event, stages, players } = await rf.makeEvent(club, "Club Knockout", {
      status: "live",
      stages: [
        { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", playedOn: day },
        { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
      ],
      players: 4,
      event: { launchedAt: new Date(), leaderboardVisibility: "public", format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single" },
    });
    const [leader, second, third, fourth] = players;
    await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
    for (const [i, p] of players.entries()) {
      await rf.prisma.scorecard.create({ data: { eventId: event.id, stageId: stages[0].id, playerId: p.id, strokes: cardOf(rf.CARD_PARS, 71 + i), status: "approved" } });
    }
    await rf.prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } });
    await addPrizes(event.id, [["Winner", 120], ["Runner-up", 60]]);
    await rf.signIn(context, baseURL!, club, event.id);

    /** One tie from "To play", as the secretary records it. */
    const record = async (key: string, winner: { id: string; name: string }, margin: string) => {
      await page.goto(`/bracket?bust=${Date.now()}`);
      await expect(page.getByRole("heading", { level: 2, name: "To play" })).toBeVisible({ timeout: 30_000 });
      const row = page.locator(`[data-tie-row="${key}"]`);
      const won = row.getByRole("radio", { name: `${winner.name} won` });
      await live(won);
      await pressRadio(won);
      await row.getByRole("textbox", { name: /^Margin, / }).fill(margin);
      await answered(page, () => row.getByRole("button", { name: "Record result" }).click());
      await expect
        .poll(async () => (await rf.prisma.bracketWinner.findFirst({ where: { eventId: event.id, key } }))?.winnerId ?? "", { timeout: 20_000, message: `${key} was not recorded` })
        .toBe(winner.id);
    };
    await record("winners-0-0", fourth, "2&1");
    await record("winners-0-1", second, "1 up");
    await record("winners-1-0", fourth, "3&2");
    await makeFinal(page, event.id);

    const money = new MoneyScreen(page);
    await money.open();
    const first = await placed(money, "Winner");
    expect(first.slice(0, 2), "Winner does not open on the two who played the Final").toEqual([`1. ${fourth.name}`, `2. ${second.name}`]);
    for (const beaten of [leader, third]) {
      expect(first.some((t) => t.endsWith(beaten.name) && /^[12]\. /.test(t)), `${beaten.name} lost in the semi-finals and is offered one of the Final's places`).toBe(false);
    }
    await award(money, event.id, "Winner", fourth);
    await award(money, event.id, "Runner-up", second);
    await expect(tally(page, "Awarded"), "Winners & money does not count both awards").toContainText("2 / 2", { timeout: 20_000 });
    // 120 and 60 make 180.
    await expect(tally(page, "Total purse")).toContainText("$180");

    await openReport(page, event.shareToken);
    await expect(page.locator(".fr-champ-name"), "the report's champion is not the winner of the Final").toHaveText(fourth.name);
    expect(await prizeWinners(page), "the report gives the prizes to somebody else").toEqual([["Winner", fourth.name], ["Runner-up", second.name]]);
  });
});

/**
 * 2. Two cups, three a side over two sessions of singles: six points, and 3½ win it. Every match is won 5&4: five holes up
 * after the 5th, nine halved, over after the 14th with four to play.
 *
 *   Spring   Saturday Reds 2, Blues 1. Sunday Reds 2, Blues 1: 4 to 2. The Reds passed 3½ on Sunday, and two men scored there.
 *   Autumn   Saturday Reds 3, Blues 0. Sunday Reds 1, Blues 2: 4 to 2. Sunday's only point for the Reds was one man's.
 */
test("the cup's report names the session that clinched it, and a player only where his was the one match that scored", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "cup", page, async (club) => {
    const day = rf.dayIn("UTC");
    const won = (side: "A" | "B") => JSON.stringify(Array.from({ length: 18 }, (_, h) => (h >= 14 ? null : h < 5 ? side : "H")));
    const cup = async (name: string, results: [string, string]) => {
      const { event, stages, players, flights } = await rf.makeEvent(club, name, {
        status: "live",
        stages: [0, 1].map(() => ({ type: "Team Session", format: "Match Play", scoringBasis: "gross", playedOn: day })),
        players: 6,
        flights: 2,
        event: { format: "match", launchedAt: new Date(), leaderboardVisibility: "public", cupPointsToWin: 3.5 },
      });
      for (const [i, team] of ["zz Reds", "zz Blues"].entries()) await rf.prisma.group.update({ where: { id: flights[i].id }, data: { name: team } });
      for (const [s, stage] of stages.entries()) {
        await rf.prisma.stage.update({ where: { id: stage.id }, data: { description: ["Saturday singles", "Sunday singles"][s], lineupPublished: true, closedAt: new Date() } });
        const carrier = await rf.prisma.group.create({ data: { eventId: event.id, stageId: stage.id, isCarrier: true, name: `Match Play — cup session ${s + 1}`, position: 10 + s } });
        for (const [i, side] of [...results[s]].entries()) {
          await rf.prisma.match.create({
            data: {
              eventId: event.id, stageId: stage.id, groupId: carrier.id, round: i + 1, playerAId: players[i].id, playerBId: players[i + 3].id,
              teamAId: "", teamBId: "", holes: won(side as "A" | "B"), scoreStatus: "confirmed",
            },
          });
        }
      }
      return { event, players };
    };
    /** Completed by the secretary, then read on the results page: the sentence, and the running score under it. */
    const readIt = async (event: { id: string; shareToken: string }, sentence: string, after: string[][]) => {
      await rf.signIn(context, baseURL!, club, event.id);
      await makeFinal(page, event.id);
      await openReport(page, event.shareToken);
      const figure = page.locator("figure").filter({ has: page.getByRole("heading", { name: "Session by session" }) });
      await expect(figure.locator(".fr-caption"), "the report does not say what clinched the cup, as the results do").toHaveText(sentence, { timeout: 30_000 });
      const sessions = figure.locator("tbody tr");
      const rows: string[][] = [];
      for (let i = 0, n = await sessions.count(); i < n; i++) rows.push((await textContentsOf(sessions.nth(i).locator("td"))).map((t) => t.trim()));
      expect(rows, "the cup after each session is not the hand-worked score").toEqual(after);
    };

    const spring = await cup("Spring Cup", ["AAB", "ABA"]);
    await readIt(spring.event, "Sunday singles clinched it for zz Reds.", [["Saturday singles", "2", "1"], ["Sunday singles", "4", "2"]]);

    const autumn = await cup("Autumn Cup", ["AAA", "BAB"]);
    // The second match on Sunday is the one the Reds won.
    await readIt(autumn.event, `${autumn.players[1].name} clinched it for zz Reds in Sunday singles, 5&4.`, [["Saturday singles", "3", "0"], ["Sunday singles", "4", "2"]]);
  });
});

/** Hollins Moss is the fixture's own par of 71; the second day's course is a par of 72, every hole a four. */
const HOLLINS = rf.CARD_PARS;
const CRANE = Array.from({ length: 18 }, () => 4);

/**
 * 3. Two net rounds on two courses, the whole handicap given. Flight C plays the first day off its own Reds; the second course
 * has Whites only. Strokes by hand (Rules of Handicapping 6.1a: Index x Slope / 113 + Course Rating - par, rounded once):
 *
 *                      Hollins Reds 67.0/113, Whites 70.1/125, par 71    Crane Whites 72.4/130, par 72
 *   C  Index 20.6      20.6 - 4.0 = 16.6, 17:  88 - 17 = 71               23.70 + 0.4 = 24.10, 24:  96 - 24 = 72     143
 *   C  Index 10.4      10.4 - 4.0 = 6.4, 6:    78 - 6 = 72                11.96 + 0.4 = 12.36, 12:  84 - 12 = 72     144
 *   A  Index 5.0       5.53 - 0.9 = 4.63, 5:   74 - 5 = 69                5.75 + 0.4 = 6.15, 6:     76 - 6 = 70      139
 *
 * The other three return 85 and 88 off no more than 10 strokes a round, so none of them is under 155. Flight C's best net is
 * the 20.6, who beats the 10.4 by one although he took ten and twelve strokes more; the tournament's best net is in Flight A.
 */
test("a flight renamed before the first card keeps its prize, and its best net over two courses is the prize's winner", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "flight", page, async (club) => {
    const day = rf.dayIn("UTC");
    const { event, stages, players, flights } = await rf.makeEvent(club, "Two Course Trophy", {
      status: "draft",
      stages: [{ scoringBasis: "net", playedOn: rf.addDays(day, -1) }, { scoringBasis: "net", playedOn: day }],
      players: 6,
      flights: 3,
      event: { leaderboardVisibility: "public" },
    });
    const course = (name: string, pars: readonly number[]) =>
      rf.prisma.course.create({
        data: {
          organizationId: club.orgId, name: `${club.mark} ${name}`, pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)),
          strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        },
      });
    const [hollins, crane] = [await course("Hollins Moss", HOLLINS), await course("Crane Water", CRANE)];
    const tee = (courseId: string, name: string, position: number, courseRating: number, slopeRating: number, par: number) =>
      rf.prisma.tee.create({ data: { courseId, name, gender: "any", position, courseRating, slopeRating, par } });
    const white = await tee(hollins.id, "White", 0, 70.1, 125, 71);
    const red = await tee(hollins.id, "Red", 1, 67.0, 113, 71);
    const away = await tee(crane.id, "White", 0, 72.4, 130, 72);
    for (const c of [hollins, crane]) await rf.prisma.eventCourse.create({ data: { eventId: event.id, courseId: c.id } });
    await rf.prisma.event.update({ where: { id: event.id }, data: { courseId: hollins.id, course: hollins.name, defaultTeeId: white.id, teePolicy: "flight", formationRule: "manual", customPars: "", customStrokeIndex: "" } }); // only flights arranged by hand draw a Rename button
    await rf.prisma.stage.update({ where: { id: stages[0].id }, data: { courseId: hollins.id, teeId: white.id, handicapAllowance: 100 } });
    await rf.prisma.stage.update({ where: { id: stages[1].id }, data: { courseId: crane.id, teeId: away.id, handicapAllowance: 100 } });
    await rf.prisma.group.update({ where: { id: flights[2].id }, data: { teeId: red.id } });
    for (const [i, handicap] of [5.0, 6.0, 7.0, 8.0, 10.4, 20.6].entries()) await rf.prisma.player.update({ where: { id: players[i].id }, data: { handicap } });
    await addPrizes(event.id, [["Flight C — Best net", 50], ["Overall winner", 80]]);
    await rf.signIn(context, baseURL!, club, event.id);

    // While it is being set up, Flight C is given the club's own name for it.
    await page.goto(`/grouping?bust=${Date.now()}`);
    const rename = page.getByRole("button", { name: "Rename Flight C" });
    await live(rename);
    await rename.click();
    const box = page.getByRole("textbox", { name: "Rename Flight C" });
    await box.fill("Seniors");
    await answered(page, () => box.press("Enter"));
    await expect(page.locator(".flight-board > .card").filter({ has: page.locator("span", { hasText: /^Seniors$/ }) }), "the board does not show the new name").toBeVisible({ timeout: 20_000 });
    expect(await prizeLines(event.id), "the prize did not go with its flight").toEqual(["Seniors — Best net", "Overall winner"]);

    // Played: both rounds are in and closed.
    await rf.prisma.event.update({ where: { id: event.id }, data: { status: "live", launchedAt: new Date() } });
    const gross: Array<[number, number]> = [[74, 76], [85, 88], [85, 88], [85, 88], [78, 84], [88, 96]];
    for (const [i, p] of players.entries()) {
      for (const [r, pars] of [HOLLINS, CRANE].entries()) {
        await rf.prisma.scorecard.create({ data: { eventId: event.id, stageId: stages[r].id, playerId: p.id, strokes: cardOf(pars, gross[i][r]), status: "approved" } });
      }
    }
    await rf.prisma.stage.updateMany({ where: { eventId: event.id }, data: { closedAt: new Date() } });
    await makeFinal(page, event.id);

    const [bestOfField, , , , runnerUp, bestSenior] = players;
    const money = new MoneyScreen(page);
    await money.open();
    expect(await placed(money, "Seniors — Best net"), "the Seniors' prize does not open on the Seniors, the better net first").toEqual([`1. ${bestSenior.name}`, `2. ${runnerUp.name}`]);
    expect((await placed(money, "Overall winner"))[0], "the tournament's own prize does not open on the best net of the field").toBe(`1. ${bestOfField.name}`);
    await award(money, event.id, "Seniors — Best net", bestSenior);
    await award(money, event.id, "Overall winner", bestOfField);
    await expect(tally(page, "Awarded")).toContainText("2 / 2", { timeout: 20_000 });
    // 50 and 80 make 130, and the Seniors' 50 is read beside its winner.
    await expect(tally(page, "Total purse")).toContainText("$130");
    await expect(money.winnerOf("Seniors — Best net").locator('xpath=ancestor::*[contains(., "$")][1]'), "the Seniors' prize is not $50").toContainText("$50");

    await openReport(page, event.shareToken);
    expect(await prizeWinners(page), "the report does not give each prize, by its new name, to its winner").toEqual([["Seniors — Best net", bestSenior.name], ["Overall winner", bestOfField.name]]);
  });
});

/**
 * 4. Three flights of two, the third called Seniors. Setting the field size to the six already in it makes the flights again, each
 * with its plain name, so Seniors is Flight C. "Seniors — Winner" goes with it. So does "Seniors best net": the name comes first and
 * only a prize's words follow it, so it is the flight's (QA ruling 1, 20 Dec 2026), and the press says its new words, for nobody typed them.
 */
test("setting the field size makes the flights again, and Event set-up says the prize lines moved and the new words of the one typed with no dash", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "field", page, async (club) => {
    const { event, flights } = await rf.makeEvent(club, "Autumn Medal", {
      status: "draft",
      stages: [{}],
      players: 6,
      flights: 3,
      event: { formationRule: "divisions", flightMode: "count", flightValue: 3 },
    });
    await rf.prisma.group.update({ where: { id: flights[2].id }, data: { name: "Seniors" } });
    await addPrizes(event.id, [["Seniors — Winner", 40], ["Seniors best net", 20]]);
    await rf.signIn(context, baseURL!, club, event.id);

    await page.goto(`/event?bust=${Date.now()}`);
    const manual = page.getByRole("radio", { name: "Manual", exact: true });
    await live(manual);
    await pressRadio(manual);
    await page.getByLabel("Target player count").fill("6");
    await answered(page, () => page.getByRole("button", { name: "Apply", exact: true }).click());
    await expect(page.locator("main").getByRole("status").filter({ hasText: "The prize" }), "Event set-up does not say what became of the two prizes").toHaveText(
      "2 prize lines now carry the new flight names. Check them on Prizes. The prize “Seniors best net” is now “Flight C best net”.",
      { timeout: 30_000 },
    );
    expect(await prizeLines(event.id), "what was said is not what was stored").toEqual(["Flight C — Winner", "Flight C best net"]);

    // Where the sentence sends her: the line has its new name and the amount it had.
    await page.goto(`/prizes?bust=${Date.now()}`);
    await expect(page.getByLabel("Amount for Flight C — Winner").locator("visible=true"), "Prizes does not show the line by its new name, with its amount").toHaveValue("40", { timeout: 30_000 });
    await expect(page.getByLabel("Amount for Flight C best net").locator("visible=true")).toHaveValue("20");
  });
});

/** A knockout in two flights, set up and not started: the second flight is called Seniors, and has a prize nobody has won. */
async function knockoutInFlights(club: rf.Club) {
  const { event, players } = await rf.makeEvent(club, "Club Championship", {
    status: "draft",
    stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
    players: 6,
    event: { shape: "knockout", format: "match", bracketMode: "flights" },
  });
  const ids = players.map((p) => p.id);
  const flights = [{ name: "Championship flight", playerIds: ids.slice(0, 3) }, { name: "Seniors", playerIds: ids.slice(3) }];
  await rf.prisma.event.update({ where: { id: event.id }, data: { bracketDraw: JSON.stringify({ v: 2, criterion: "handicap", flights }) } });
  await addPrizes(event.id, [["Seniors — Winner", 40]]);
  return event;
}

/** One bracket in place of the two flights puts the plain names back: the second flight of a knockout is the First flight. */
const PUT_BACK = "The prize “Seniors — Winner” is now “First flight — Winner”.";

/** On Prizes after it: the line by its new name, with the amount it had. */
async function readOnPrizes(page: Page, eventId: string) {
  await expect
    .poll(() => rf.prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { bracketMode: true } }), { timeout: 20_000, message: "the knockout is not one bracket" })
    .toEqual({ bracketMode: "single" });
  expect(await prizeLines(eventId), "what was said is not what was stored").toEqual(["First flight — Winner"]);
  await page.goto(`/prizes?bust=${Date.now()}`);
  await expect(page.getByLabel("Amount for First flight — Winner").locator("visible=true"), "Prizes does not show the line by its new name, with its amount").toHaveValue("40", { timeout: 30_000 });
}

test("one bracket in place of flights: the Arrangement card says the prize line's new name", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "arrangement", page, async (club) => {
    const event = await knockoutInFlights(club);
    await rf.signIn(context, baseURL!, club, event.id);
    await page.goto(`/bracket?view=draw&bust=${Date.now()}`);
    const card = page.locator("main .card").filter({ has: page.locator(".card-kicker", { hasText: /^Arrangement$/ }) }).last();
    await expect(card, "the knockout's screen has no Arrangement card").toContainText("Several flights", { timeout: 30_000 });
    await openDisclosure(card.locator("button[aria-expanded]"));
    await answered(page, () => card.getByRole("button", { name: /^One bracket/ }).click());
    await expect(card.getByRole("status"), "the card does not say what became of the prize").toHaveText(PUT_BACK, { timeout: 30_000 });
    await readOnPrizes(page, event.id);
  });
});

test("one bracket in place of flights: the Draw line on Rounds & formats says the prize line's new name", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "rounds", page, async (club) => {
    const event = await knockoutInFlights(club);
    await rf.signIn(context, baseURL!, club, event.id);
    const rounds = new RoundsScreen(page);
    await rounds.open();
    const editor = await rounds.change("draw");
    await pressRadio(editor.getByRole("radio", { name: /^One bracket/ }));
    await answered(page, () => rounds.save("Save the draw").click());
    await expect(rounds.said(), "the card does not say what became of the prize").toHaveText(`The draw is saved. ${PUT_BACK}`, { timeout: 30_000 });
    await readOnPrizes(page, event.id);
  });
});
