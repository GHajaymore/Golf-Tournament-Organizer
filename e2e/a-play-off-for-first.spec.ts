import { readFileSync } from "node:fs";
import type { BrowserContext, Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { pressComplete, pressReopen } from "./end-early";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { readList, staffBoard, totalNote, onTheScoreboard, leadersOnToday } from "./final-boards";

/**
 * A PLAY-OFF DECIDED IT: the secretary says so in the box that makes the results final, and the board follows.
 *
 * Journey: results and money. Just before: the last round is closed, play is over, and two players (or two pairs of a
 * foursomes) are level for first.
 * Here: Make results final says who leads on countback; "Settled by a play-off?", the other name, Save; the same box then
 * says who won the play-off and makes the results final. Just after: the leaderboard names the play-off's winner, and the
 * winner is first on it. The rule and every other screen are the unit tests' (`a-play-off-decides-first-place.test.tsx`, and
 * `a-pairs-event-names-its-winners.test.tsx` for pairs).
 *
 * The cards, worked by hand (handicap 0, par 72): the first player has one more than par on the 1st, the second one more on
 * the 18th, so both are 73 and the last nine puts the first player ahead; the other two are 90. The pairs' two cards are the
 * same two: 73 each, and the first pair ahead on the last nine.
 *
 * Their own club and event per size, invented names, dropped in the finally. Memory: light, one page. Desktop and the
 * phone: the two sizes whose box is a different shape. The results box is the same component on every engine.
 *
 * THE THIRD TEST (14 Dec, a final names its winner): a HALVED FINAL, from the box to the phone. A medal round, then a
 * Single Match Stage "first against second", made on the Rounds screen; the match is halved (all eighteen holes halved,
 * Rules of Golf 3.2: a halved match is not won by either side). Nobody has won it, so first place is shared until the
 * committee says otherwise: before anything is said both finalists are T1 and the others 3rd and 4th; the box
 * asks; the play-off's winner is first, the other second, on the organizer's board, the public's, the report, the prize
 * picker, the honours board and a player's phone; and TAKEN BACK (Reopen, complete, "Change", "They share first place")
 * the boards go back to sharing. The final has a $10.00 side game on the match (25 Dec): on the winner's own Money it waits for
 * the play-off, pays him $10.00 as soon as that is saved, and waits again once it is taken back. Once the results are final it is the one
 * line of the settle-up, his own statement says who owes him it, and the file of the standings puts him first. (A tournament completed
 * before 26 December 2026 keeps the old figures: `the-money-of-a-match-that-ended-early.audit`.) Par here is the fixture's 71 (CARD_PARS), handicap 0: the medal card is par + the extras
 * named in `HALVED_CARDS`, so the four gross rows are 71, 72, 74 and 89, worked by hand.
 */
test.use({ storageState: { cookies: [], origins: [] } });

/** From the dashboard to the board: the one box, pressed as the secretary presses it, whoever was level for first. */
async function sayWhoWonThePlayoff(page: Page, eventId: string, led: string, won: string) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await pressComplete(page);
  const box = page.getByRole("alertdialog");
  const line = box.locator("[data-first-place-line]");
  await expect(line, "the box does not say who leads on countback").toHaveText(`First place: ${led}, on countback.`, { timeout: 20_000 });

  await box.getByRole("button", { name: "Settled by a play-off?" }).click();
  await expect(box.getByRole("group", { name: "Who won the play-off?" })).toBeVisible();
  // One thing at a time: nothing makes the results final over an answer that was chosen and not saved.
  await expect(box.getByRole("button", { name: "Make results final" }), "the box can be finished over an unsaved answer").toHaveCount(0);
  await expect(box.getByRole("radio", { checked: true }), "a winner was chosen for the committee").toHaveCount(0);
  const winner = page.getByRole("radio", { name: new RegExp(`^${won},`) });
  await box.locator("label").filter({ has: winner }).click();
  await expect(winner).toBeChecked();
  await box.getByLabel("Where it ended (optional)").fill("2nd extra hole");
  await box.getByRole("button", { name: "Save", exact: true }).click();
  await expect(line, "the box does not say who won the play-off").toHaveText(`First place: ${won}, who won the play-off.`, { timeout: 30_000 });

  await box.getByRole("button", { name: "Make results final" }).click();
  await expect
    .poll(async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, { timeout: 30_000, message: "the results were not made final" })
    .toBe("completed");

  await page.goto(`/leaderboard?bust=${Date.now()}`);
  await expect(page.getByText(`${won} won the play-off for first.`).locator("visible=true").first(), "the board does not say what decided first place").toBeVisible({ timeout: 30_000 });
}

/** One over on the 1st, one over on the 18th, or one over on every hole. */
const card = (i: number) => {
  const over = (hole: number) => (i === 0 ? (hole === 0 ? 1 : 0) : i === 1 ? (hole === 17 ? 1 : 0) : 1);
  return JSON.stringify(rf.CARD_PARS.map((par, h) => par + over(h)));
};

/** Four scratch players and one round, closed by the caller once its cards are in; signed in as the club's secretary. */
async function oneRound(club: rf.Club, context: BrowserContext, baseURL: string, round: { format?: string; scoringBasis?: string }) {
  const { event, stages, players } = await rf.makeEvent(club, "Club Championship", {
    status: "live",
    stages: [{ ...round, playedOn: rf.dayIn("UTC") }],
    players: 4,
    event: { launchedAt: new Date() },
  });
  await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
  await rf.signIn(context, baseURL, club, event.id);
  return { eventId: event.id, stageId: stages[0].id, players, close: () => rf.prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } }) };
}

test("two level for first: the play-off is said in the Make results final box, and the board names its winner", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the box has two shapes, a desktop's and a phone's");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-playoff-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  try {
    const { eventId, stageId, players, close } = await oneRound(club, context, baseURL!, {});
    for (const [i, p] of players.entries()) await rf.prisma.scorecard.create({ data: { eventId, stageId, playerId: p.id, strokes: card(i), status: "approved" } });
    await close();
    await sayWhoWonThePlayoff(page, eventId, players[0].name, players[1].name);
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("two pairs level for first in a foursomes: the same box asks, and the board names the pair who won", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the box has two shapes, a desktop's and a phone's");
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  const mark = `zz-pairs-playoff-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  try {
    const { eventId, stageId, players, close } = await oneRound(club, context, baseURL!, { format: "Foursomes", scoringBasis: "gross" });
    const pairs = [players.slice(0, 2), players.slice(2)];
    for (const [i, pair] of pairs.entries()) {
      const team = await rf.prisma.team.create({ data: { eventId, stageId, name: pair.map((p) => p.name).join(" / "), seed: i + 1 } });
      for (const [position, p] of pair.entries()) await rf.prisma.teamMember.create({ data: { teamId: team.id, playerId: p.id, position } });
      await rf.prisma.teamScorecard.create({ data: { eventId, stageId, teamId: team.id, playerId: "", strokes: card(i) } });
    }
    await close();
    const named = pairs.map((pair) => pair.map((p) => p.name).join(" & "));
    await sayWhoWonThePlayoff(page, eventId, named[0], named[1]);
    const kept = await rf.prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { firstPlacePlayoffs: true } });
    expect(kept.firstPlacePlayoffs, "a pair is kept by its players, never by its row").toContain(pairs[1].map((p) => p.id).sort().join("|"));
  } finally {
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/** Par is the fixture's 71; the extras on top of it, hole by hole (index 0 is the 1st): none / the 18th / the first three / every hole. */
const HALVED_CARDS = [[], [17], [0, 1, 2], Array.from({ length: 18 }, (_, h) => h)];
const halvedCard = (i: number) => JSON.stringify(rf.CARD_PARS.map((par, h) => par + (HALVED_CARDS[i].includes(h) ? 1 : 0)));

test("a halved final: first place is shared until the play-off is said, then every board names its winner, and taking it back shares it again", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the box has two shapes, a desktop's and a phone's");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-halved-final-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  const fresh = () => browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const anon = await fresh();
  const phone = await fresh();
  try {
    const { event, stages, players } = await rf.makeEvent(club, "Club Championship", {
      status: "live",
      stages: [
        { playedOn: rf.dayIn("UTC"), scoringBasis: "gross" },
        { type: "Single Match Stage", format: "Match Play", playedOn: rf.dayIn("UTC"), scoringBasis: "gross" },
      ],
      players: 4,
      event: { launchedAt: new Date(), leaderboardVisibility: "public" },
    });
    const [round, final] = stages;
    const [p1, p2, p3, p4] = players.map((p) => p.name);
    await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
    await rf.prisma.stage.update({ where: { id: final.id }, data: { singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) } });
    for (const [i, p] of players.entries()) await rf.prisma.scorecard.create({ data: { eventId: event.id, stageId: round.id, playerId: p.id, strokes: halvedCard(i), status: "approved" } });
    await rf.prisma.stage.update({ where: { id: round.id }, data: { closedAt: new Date() } });
    const prize = await rf.prisma.prize.create({ data: { eventId: event.id, category: "First prize", position: 1, amount: 0 } });
    await rf.signIn(context, baseURL!, club, event.id);

    // The final is made on the Rounds screen, as the secretary makes it: first against second.
    await rf.gotoStages(page);
    const picker = (await rf.openRound(page, final.id)).locator(".card", { has: page.getByText("Who plays this match", { exact: true }) });
    await expect(picker.getByText(`${p1} v ${p2}`, { exact: true }), "1st v 2nd is not drawn").toBeVisible({ timeout: 20_000 });
    await picker.getByRole("button", { name: "Create this match", exact: true }).click();
    await expect(picker.getByText("The match is made. Enter its result on Score entry.")).toBeVisible({ timeout: 20_000 });
    // Played and halved: eighteen holes, none won.
    await rf.prisma.match.updateMany({ where: { eventId: event.id, stageId: final.id }, data: { holes: JSON.stringify(Array(18).fill("H")), scoreStatus: "confirmed" } });
    await rf.prisma.stage.update({ where: { id: final.id }, data: { closedAt: new Date() } });
    // $10.00 a player on the match, the ordinary way.
    await rf.prisma.sideGame.create({ data: { eventId: event.id, stageId: final.id, kind: "match", buyInCents: 1000, entryMode: "opt-out" } });

    const halved = `${p1} and ${p2} halved the final, so they share first place.`;
    const playoff = `${p2} won the final in a play-off at the 2nd extra hole, beating ${p1}.`;
    const publicBoard = await anon.newPage();
    watchPageErrors(publicBoard, errors, "public");
    const staffRows = async (path: string) => {
      await page.goto(`${path}?bust=${Date.now()}`);
      return () => staffBoard(page);
    };
    const onStaffBoard = async (rows: Array<[string, string]>, why: string) => {
      const read = await staffRows("/leaderboard");
      await expect.poll(async () => (await read()).map((r) => [r.name, r.place]), { timeout: 30_000, message: `the organizer's board: ${why}` }).toEqual(rows);
    };
    const onPublicBoard = async (rows: Array<[string, string]>, why: string) => {
      await publicBoard.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
      await expect.poll(() => readList(publicBoard), { timeout: 30_000, message: `the public board: ${why}` }).toEqual(rows);
    };

    // 1. Halved, nothing said: the two share first, the others are 3rd and 4th, and the board says why.
    const shared: Array<[string, string]> = [[p1, "T1"], [p2, "T1"], [p3, "3"], [p4, "4"]];
    await onStaffBoard(shared, "a halved final does not share first place");
    await expect(totalNote(page, halved), "the organizer's board does not say the final was halved").toBeVisible();
    // One absolute row, worked by hand: par 71, no extras, handicap 0 is 71; the others 72, 74 and 89.
    expect((await staffBoard(page)).map((r) => r.gross), "the gross column is not the hand-worked 71, 72, 74, 89").toEqual(["71", "72", "74", "89"]);
    await onPublicBoard(shared, "a halved final does not share first place");

    // 1b. The second finalist's own Money: the side game on the match waits for the play-off, and his $10.00 is still in it.
    const { session } = await rf.memberSession(event.id, `${mark}-p1@example.invalid`, p2);
    await rf.signInWith(phone, baseURL!, session, event.id);
    const me = await phone.newPage();
    watchPageErrors(me, errors, "player");
    const pots = me.locator("section.card", { has: me.getByText("The pots", { exact: true }) });
    const opensMoney = async () => {
      await me.goto(`/me/money?bust=${Date.now()}`);
      await expect(me.getByRole("heading", { level: 1, name: "Money", exact: true }), "the player's Money has not drawn").toBeVisible({ timeout: 30_000 });
      await expect(pots, "the pots card has not drawn").toBeVisible();
    };
    await opensMoney();
    await expect(pots, "his Money does not say what the side game waits for").toContainText(`${p1} v ${p2} is level after 18. The side game on the match waits for the play-off.`);
    await expect(pots, "his stake is not said to be still in").toContainText(/\$10(\.00)? in/);
    await expect(pots, "a round whose every hole is in is said to be still being played").not.toContainText("Still being played");
    await expect(pots, "an amount is shown before the play-off").not.toContainText(/[-+−]\s?\$/);

    // 2. The box asks, in its own words, and does not call a halved final a countback.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    const box = page.getByRole("alertdialog");
    const line = box.locator("[data-first-place-line]");
    await expect(line, "the box does not say the final was halved").toHaveText(halved, { timeout: 20_000 });
    await expect(line).not.toContainText("countback");
    await box.getByRole("button", { name: "Settled by a play-off?" }).click();
    await expect(box.getByRole("group", { name: "Who won the play-off?" })).toBeVisible();
    await expect(box.getByRole("radio", { name: new RegExp(`^${p1}, halved the final`) })).toBeVisible();
    await expect(box.getByRole("radio", { name: new RegExp(`^${p2}, halved the final`) })).toBeVisible();
    await expect(box.getByRole("radio", { name: new RegExp(`^${p3}`) }), "somebody who was not in the final is offered the play-off").toHaveCount(0);
    await expect(box.getByRole("radio", { checked: true }), "a winner was chosen for the committee").toHaveCount(0);

    // 3. The play-off is said and saved, then the results are made final.
    await pressRadio(box.getByRole("radio", { name: new RegExp(`^${p2},`) }));
    await box.getByLabel("Where it ended (optional)").fill("2nd extra hole");
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(line, "the box does not say who won the play-off").toHaveText(`First place: ${p2}, who won the play-off.`, { timeout: 30_000 });
    // The side game on the match is his: the other finalist's $10.00.
    await opensMoney();
    await expect(pots, "the play-off's winner is not up by the $10.00 on the match").toContainText(/You(’|')re up.*\+\$10(\.00)?/);
    await expect(pots, "the side game still waits for a play-off that is settled").not.toContainText("waits for the play-off");
    await box.getByRole("button", { name: "Make results final" }).click();
    const status = async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status;
    await expect.poll(status, { timeout: 30_000, message: "the results were not made final" }).toBe("completed");

    // 4. Every board now names the play-off's winner first and the other second.
    const settled: Array<[string, string]> = [[p2, "1"], [p1, "2"], [p3, "3"], [p4, "4"]];
    await onStaffBoard(settled, "the play-off's winner is not first");
    await expect(totalNote(page, playoff), "the organizer's board does not say who won the final").toBeVisible();
    await onPublicBoard(settled, "the play-off's winner is not first");
    await expect(publicBoard.getByText(playoff).locator("visible=true").first(), "the public board does not say who won the final").toBeVisible();

    // 4b. The money of the completed tournament (25 Dec 2026): the settle-up, the winner's own statement and the file. The one side game is the
    //     match at $10.00 a player, so one payment settles the day: the other finalist pays the winner $10.00. A club settles outside the
    //     app unless it says otherwise, so this tournament is told to split its costs for as long as these are read.
    const split = (moneyMode: string) => rf.prisma.event.update({ where: { id: event.id }, data: { moneyMode } });
    await split("split");
    await page.goto(`/reports/final?bust=${Date.now()}`);
    const section = (on: Page, name: string) => on.locator("section", { has: on.getByRole("heading", { level: 2, name, exact: true }) });
    await expect(section(page, "Settle up"), "the report has no settle-up once the results are final").toContainText(`${p1} pays ${p2}`, { timeout: 30_000 });
    await expect(section(page, "Settle up"), "the settle-up is not the $10.00 on the match").toContainText(/\$10(\.00)?(?!\d)/);
    await expect(section(page, "Settle up").getByText(/ pays /), "one side game, two players: one payment").toHaveCount(1);
    await expect(section(page, "Side games"), "the report does not give the match to the play-off's winner").toContainText(`to ${p2}`);
    await expect(section(page, "Side games")).not.toContainText("halved");
    await me.goto(`/live/${event.shareToken}/report?bust=${Date.now()}`);
    await expect(me.getByRole("status").filter({ hasText: /^You are owed/ }), "the winner's own copy does not say what he is owed, and by whom").toHaveText(
      new RegExp(`^You are owed \\$10(\\.00)?: ${p1} pays you \\$10(\\.00)?\\.$`), { timeout: 30_000 },
    );
    await me.goto(`/me/money?bust=${Date.now()}`);
    const owed = me.locator("section.card", { has: me.getByText(/^You(’|')re owed$/) });
    await expect(owed, "his Money does not lead with the $10.00 he is owed").toContainText(/\$10(\.00)?(?!\d)/, { timeout: 30_000 });

    await page.goto(`/reports?bust=${Date.now()}`);
    const everybody = page.locator("div", { has: page.getByText("Full standings", { exact: true }) }).filter({ has: page.getByRole("button", { name: "Export CSV", exact: true }) }).last();
    const exports = everybody.getByRole("button", { name: "Export CSV", exact: true });
    await expect(exports, "Results has no file of the standings").toBeVisible({ timeout: 30_000 });
    await live(exports, "Export CSV on Results");
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), exports.click()]);
    const lines = readFileSync(await file.path(), "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/).map((l) => l.split(",").map((cell) => cell.replace(/^"|"$/g, "")));
    const column = (name: string) => lines[0].indexOf(name);
    expect(lines.slice(1).map((l) => [l[column("Rank")], l[column("Player")], l[column("Gross")]]), "the file does not put the play-off's winner first").toEqual([
      ["1", p2, "72"], ["2", p1, "71"], ["3", p3, "74"], ["4", p4, "89"],
    ]);
    await split("");

    // 5. The report: Winner, Second, Third. The finalists' places come from the final, so no score stands against them; third's comes from
    //    the round, par 71 and three over, off a handicap of 0. Read as the document holds it: the stylesheet draws the labels in capitals.
    await publicBoard.goto(`/live/${event.shareToken}/report?bust=${Date.now()}`);
    const lead = publicBoard.locator(".fr-lead .fr-lead-line");
    await expect(lead.first(), "the report's lead has not drawn").toBeVisible({ timeout: 30_000 });
    await expect
      .poll(async () => {
        const out: string[][] = [];
        for (let i = 0; i < (await lead.count()); i++) {
          const row = lead.nth(i);
          out.push([((await row.locator(".fr-lp").textContent()) ?? "").trim(), (await row.locator(".fr-ln").innerText()).trim(), (await row.locator(".fr-lf").innerText()).trim()]);
        }
        return out.slice(0, 3);
      }, { timeout: 30_000, message: "the report does not lead with the play-off's winner" })
      .toEqual([["Winner", p2, ""], ["Second", p1, ""], ["Third", p3, "74 gross / 74 net"]]);
    await expect(lead.first().locator(".fr-lh"), "the report does not say how the final was won").toHaveText("won the final in a play-off at the 2nd extra hole");

    // 6. The prize picker lists them in the order the board gives, and the award is stored.
    await page.goto(`/prizes?bust=${Date.now()}`);
    const winnerOf = page.getByLabel("Winner of First prize").locator("visible=true");
    await expect(winnerOf, "the winner list is not drawn").toBeEnabled({ timeout: 30_000 });
    const names = async () => (await winnerOf.locator("option").evaluateAll((os) => os.map((o) => o.textContent ?? ""))).filter((t) => /^\d+\. /.test(t));
    await expect.poll(async () => (await names()).map((t) => t.split(" \u00b7 ")[0]), { message: "the prize picker is not in the order the board gives" }).toEqual([`1. ${p2}`, `2. ${p1}`, `3. ${p3}`, `4. ${p4}`]);
    await live(winnerOf);
    await winnerOf.selectOption(players[1].id);
    await expect.poll(async () => (await rf.prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).winnerId, { timeout: 20_000, message: "the award was not recorded" }).toBe(players[1].id);

    // 7. The honours board offers the play-off's winner, and the entry carries the committee's words.
    await page.goto(`/series?bust=${Date.now()}`);
    const board = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Honou?rs board$/ }) }).last();
    await expect(board, "the season screen has no honours board").toBeVisible({ timeout: 30_000 });
    const waiting = board.locator("div", { hasText: event.name }).filter({ has: page.getByRole("button", { name: "Put on the board" }) }).last();
    await expect(waiting.getByText(`Won by ${p2}, who won the play-off.`), "the honours board does not offer the play-off's winner").toBeVisible({ timeout: 20_000 });
    await waiting.getByRole("button", { name: "Put on the board" }).click();
    await expect
      .poll(async () => (await rf.prisma.honoursEntry.findMany({ where: { eventId: event.id } })).map((e) => [e.playerId, e.note]), { timeout: 20_000, message: "the champion was not stored" })
      .toEqual([[players[1].id, "Won the play-off at the 2nd extra hole"]]);

    // 8. The winner's phone: Today's Leaders and the Board.
    await me.goto(`/me?bust=${Date.now()}`);
    const leaders = await leadersOnToday(me);
    await expect(leaders.getByText("Position 1, you,"), "the winner's own Today does not put them first").toBeVisible({ timeout: 30_000 });
    await expect(leaders.getByText(`Position 2, ${onTheScoreboard(p1)},`), "the runner-up is not second on Today").toBeVisible();
    await me.goto(`/me/board?bust=${Date.now()}`);
    await expect.poll(() => readList(me), { timeout: 30_000, message: "the player's Board is not the settled order" }).toEqual(settled);
    await expect(me.getByText(playoff).locator("visible=true").first(), "the player's Board does not say who won the final").toBeVisible();

    // 9. TAKEN BACK: reopened, completed again, and "They share first place" says so; every board shares first again.
    await pressReopen(page);
    await expect.poll(status, { timeout: 30_000, message: "the tournament was not reopened" }).not.toBe("completed");
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    await expect(line, "the box has forgotten the play-off").toHaveText(`First place: ${p2}, who won the play-off.`, { timeout: 20_000 });
    await box.getByRole("button", { name: "Change" }).click();
    await pressRadio(box.getByRole("radio", { name: /They share first place/ }));
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(line, "taking the play-off back did not share first place again").toHaveText(halved, { timeout: 30_000 });
    await opensMoney();
    await expect(pots, "taken back, the side game on the match does not wait for a play-off again").toContainText("The side game on the match waits for the play-off.");
    await expect(pots, "the side game went on paying after the play-off was taken back").not.toContainText(/\+\s?\$/);
    await box.getByRole("button", { name: "Make results final" }).click();
    await expect.poll(status, { timeout: 30_000, message: "the results were not made final again" }).toBe("completed");
    await onStaffBoard(shared, "after the play-off is taken back first place is not shared");
    await onPublicBoard(shared, "after the play-off is taken back first place is not shared");
  } finally {
    await closeAll(anon, phone);
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
