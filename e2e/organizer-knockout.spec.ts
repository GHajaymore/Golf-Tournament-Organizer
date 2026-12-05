import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { playScratch } from "./round-basis";
import { seedOrganizer, teardownOrganizer, medalEmail } from "./organizer-fixture.mjs";
import { expectLaunched } from "./end-early";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, signInWith, memberSession } from "./rounds-fixture";
import { openScreen } from "./console";
import { consoleUrl } from "../src/lib/console-url";
import { parseFlightPlan, planFlights, serializeFlightPlan } from "../src/lib/domain/bracket-flights";
import { ScoreEntryPage } from "./console/scoreEntry";
import { LeaderboardPage, openMenu } from "./console/leaderboard";

/**
 * A CLUB MATCH-PLAY KNOCKOUT, RUN FROM NOTHING BY A NEW ORGANIZER.
 *
 * The four-player scratch knockout — semi-finals, then a final — is the event
 * every member follows on the bracket: who they drew, who went through, who
 * won. A wrong pairing or a winner who does not move on is seen by everybody.
 *
 *   create   a tournament played as a knockout
 *   field    four players, entered OUT of handicap order
 *   round    one bracket, match play, gross
 *   launch   entries → ready → launched
 *   results  each match decided on the bracket, with its margin
 *   champion on the bracket and on the dashboard
 *
 * THE DRAW. With no qualifying round everyone is on nothing, so the seeding
 * falls to handicap, lowest first — how a scratch knockout is seeded when
 * there is no medal to seed it from. Indexes 0, 8, 14, 20 make Alder 1,
 * Briar 2, Cedar 3, Dune 4, and a four-draw is 1 v 4 and 2 v 3. They are
 * entered in the order 20, 8, 14, 0, so a draw taken from the entry list puts
 * different names together.
 *
 * THE RESULTS. Dune, the bottom seed, beats the top seed 2&1 and then Briar 1
 * up in the final; Briar beats Cedar 4&3. A bracket that advanced the higher
 * seed, or crowned the semi-final's loser, names a different champion.
 */

type Entrant = { name: string; index: string };
// Entry order, deliberately not seed order.
const FIELD: Entrant[] = [
  { name: "Dune Quayle", index: "20" },
  { name: "Briar Quayle", index: "8" },
  { name: "Cedar Quayle", index: "14" },
  { name: "Alder Quayle", index: "0" },
];
const TOURNAMENT = "Club Knockout — Summer Singles";

test.beforeAll(async () => {
  const { session } = await seedOrganizer();
  process.env.ORGANIZER_SESSION = session;
});
test.afterAll(async () => {
  await teardownOrganizer();
});
test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "ng_session", value: process.env.ORGANIZER_SESSION!, url: baseURL! }]);
});

async function open(page: Page, path: string) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  await expect(page.locator("h1, h2, main").first()).toBeVisible();
}

/**
 * Decide a match on the bracket: the winner's name, then the margin.
 *
 * A player who has won a semi-final is on the bracket twice — the semi-final
 * column is drawn first, the final after it — and pressing a winner's name
 * again UNDOES the result. So the name is pressed in the round being decided:
 * the first of it for a semi-final, the last for the final.
 */
async function decide(page: Page, winner: string, loser: string, round: "Semi-finals" | "Final", margin: string) {
  const seats = page.getByRole("button", { name: new RegExp(`^${winner}`) });
  await (round === "Final" ? seats.last() : seats.first()).click();
  const pair = [winner, loser];
  const result = page
    .getByRole("textbox", { name: new RegExp(`^Result of (${pair.join("|")}) v (${pair.join("|")}), ${round}$`) });
  await expect(result, `no margin box for ${winner} v ${loser}`).toBeVisible({ timeout: 20_000 });
  await result.fill(margin);
  // ENTER, as a person finishing a figure presses. This pressed Tab until 2026-10-13, and the first run
  // on Firefox lost the final's "1 UP": the final's box is the last thing on the page that can take the
  // focus, Tab had nowhere to go, and a box that only saved when LEFT was never left. Enter saved nothing
  // in any browser. It leaves the box now (`src/lib/leave-on-enter.ts`); the semi-finals below still Tab.
  await result.press(round === "Final" ? "Enter" : "Tab");
  // The box saves when it is left, and now says so. Moving on before it does
  // is how a "1 UP" was lost on CI (2026-10-05) — as it would be for anybody.
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible({ timeout: 20_000 });
}

test("a new organizer runs a four-player knockout to a champion", async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  // With the page it came from: "a screen threw" is no use without which one.
  watchPageErrors(page, errors);

  await test.step("create the tournament as a knockout", async () => {
    await open(page, "/choose");
    await page.getByLabel("Tournament name").fill(TOURNAMENT);
    await page.getByRole("button", { name: /^A knockout/ }).click();
    await page.getByRole("button", { name: "Create tournament" }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries
    await page.goto("/dashboard");
  });

  await test.step("the date", async () => {
    await open(page, "/event");
    const today = new Date().toISOString().slice(0, 10);
    await page.getByLabel("Tournament dates, first day").fill(today);
    await page.getByLabel("Tournament dates, last day").fill(today);
    await page.getByRole("button", { name: "Save event" }).click();
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
  });

  await test.step("enter the field, out of handicap order", async () => {
    await open(page, "/registration");
    for (const [i, p] of FIELD.entries()) {
      await page.getByLabel("Player name", { exact: true }).fill(p.name);
      await page.getByRole("textbox", { name: /^Email · optional/ }).fill(medalEmail(i));
      // A new club is on Par, which since 2026-10-21 (A7) asks no mobile unless the organizer does.
      await expect(page.getByRole("textbox", { name: /^Mobile · required/ }), "Par still demands a mobile").toHaveCount(0);
      await page.getByLabel("Handicap", { exact: true }).fill(p.index);
      await page.getByRole("button", { name: "Add to field" }).click();
      await expect(page.getByText(p.name).first()).toBeVisible({ timeout: 20_000 });
    }
  });

  await test.step("one bracket, match play", async () => {
    await open(page, "/stages");
    await page.getByRole("button", { name: /^Bracket/ }).click();
    await page.getByLabel("Format for every round added").selectOption("Match Play");
    await page.getByRole("button", { name: /^Add bracket/ }).click();
    await expect(page.getByRole("button", { name: /^Round 1 · Bracket Stage/ })).toBeVisible({ timeout: 20_000 });
    // A scratch knockout, as the header says: Gross, which a new round is not
    // unless the organizer chooses it (the club default since 2026-10-16).
    await playScratch(page, "Round 1 · Bracket Stage");
  });

  await test.step("launch", async () => {
    await open(page, "/dashboard");
    await page.getByRole("button", { name: "Launch tournament" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Launch tournament" }).click();
    await expectLaunched(page);
  });

  await test.step("the draw is seeded on handicap: 1 v 4, 2 v 3", async () => {
    await open(page, "/bracket?view=draw");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Bracket manager/);
    // Each pairing has its own margin box once decided; before that the draw
    // is read off the names in order down the first column.
    const text = await page.locator("main").innerText();
    const at = (n: string) => text.indexOf(n);
    expect([at("Alder Quayle"), at("Dune Quayle"), at("Briar Quayle"), at("Cedar Quayle")], `the draw is not 1 v 4, 2 v 3:\n${text}`)
      .toEqual([...[at("Alder Quayle"), at("Dune Quayle"), at("Briar Quayle"), at("Cedar Quayle")]].sort((a, b) => a - b));
  });

  await test.step("the semi-finals, with an upset", async () => {
    await decide(page, "Dune Quayle", "Alder Quayle", "Semi-finals", "2&1");
    await decide(page, "Briar Quayle", "Cedar Quayle", "Semi-finals", "4&3");
  });

  await test.step("the final", async () => {
    await open(page, "/bracket?view=draw");
    await decide(page, "Dune Quayle", "Briar Quayle", "Final", "1 UP");
  });

  await test.step("the champion, on the bracket and the dashboard", async () => {
    await open(page, "/bracket?view=draw");
    const bracket = await page.locator("main").innerText();
    expect(bracket, `no champion on the bracket:\n${bracket}`).toMatch(/CHAMPION[\s\S]{0,40}Dune Quayle/i);
    for (const margin of ["2&1", "4&3", "1 UP"]) {
      expect(await page.getByRole("textbox", { name: /^Result of / }).evaluateAll(
        (els, m) => els.some((e) => (e as HTMLInputElement).value === m), margin,
      ), `the margin ${margin} was not kept`).toBe(true);
    }

    await open(page, "/dashboard");
    const dash = await page.locator("main").innerText();
    const tile = dash.slice(dash.indexOf("Bracket status"), dash.indexOf("Open the bracket"));
    expect(tile, `the dashboard does not name the champion:\n${tile}`).toMatch(/Main draw\s+Dune Quayle/);
    // One bracket, lose and you're out: there is no second draw to report.
    // The card read "Consolation · 1 match" here until 2026-10-04.
    expect(tile).not.toMatch(/Consolation|Plate|Flight B/);
    // And no row of any name still counting matches: the only draw is decided.
    expect(tile, `a second draw is still reported:\n${tile}`).not.toMatch(/\d+ match/);
  });

  expect(errors, "a screen threw").toEqual([]);
});

/**
 * @redesign: THE BRACKET AS A VIEW OF THE LEADERBOARD (R11). A knockout that follows a qualifying round has two boards, the
 * table and the draw, so the leaderboard draws tabs. The secretary records a tie's winner where results are entered (Score
 * entry), then reads it on the board's Bracket view, which is read-only; "Record a result" leads back to Score entry on the
 * knockout round. A player on the same view sees the draw with nothing to press.
 *
 * The draw is the app's (ordered by the qualifying round's cards), so the tie's two names are read off Score entry, and the
 * winner pressed is the first of them. Four players, a stroke qualifier with approved cards and a bracket round, in a
 * throwaway club dropped in `finally`. Saves through the app, so the service worker is blocked (WebKit's save rule). One
 * browser context and one page, about 150 MB.
 */
test.describe("@redesign the bracket on the leaderboard", () => {
  test("a recorded winner is read on the board's Bracket view, which is read-only, and a player cannot press it", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-ko-board-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const guest = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages, players } = await makeEvent(club, "Spring Knockout", {
        status: "live",
        stages: [
          { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" },
          { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
        ],
        players: 4,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
      });
      // Set-up, not the thing under test: the qualifying round's cards, approved, so the draw is seeded off them.
      for (const p of players) {
        await returnCard(event.id, stages[0].id, p.id);
      }
      await prisma.scorecard.updateMany({ where: { stageId: stages[0].id }, data: { status: "approved" } });
      const koRound = stages[1].id;
      // The play-off for third is on, so the board has a third-place card to word for staff and for a player.
      await prisma.stage.update({ where: { id: koRound }, data: { thirdPlace: true } });

      await signIn(secretary, baseURL!, club, event.id);
      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");

      // BEFORE ANY RESULT the draw is made from a qualifier that is still open (cards in, no round closed), and says so: staff and a
      // player alike. It freezes at the first recorded result (`qualifyingSettled`), so the note is gone once a tie is decided.
      const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, players[0].name);
      await signInWith(guest, baseURL!, session, event.id);
      const phone = await guest.newPage();
      watchPageErrors(phone, errors, "player");
      const early = new LeaderboardPage(page);
      await early.open("bracket");
      await expect(early.region().locator("[data-bracket-provisional]"), "a draw made while qualifying is open does not say so").toContainText("Provisional: qualifying is still being played");
      const earlyTheirs = new LeaderboardPage(phone);
      await earlyTheirs.open("bracket");
      await expect(earlyTheirs.region().locator("[data-bracket-provisional]"), "a player is not told the draw is provisional").toContainText("changes with every score");

      // 1. Score entry: the first tie, and its first name pressed. The names are the draw's, read off the page.
      await openScreen(page, ScoreEntryPage.path(koRound));
      const row = page.locator('[data-tie="winners-0-0"]');
      await expect(row, "Score entry lists no tie for the knockout round").toBeVisible({ timeout: 30_000 });
      const press = row.getByRole("button", { name: / won$/ }).first();
      const winner = ((await press.innerText()) ?? "").replace(/ won$/, "").trim();
      expect(players.map((p) => p.name), "the winner pressed is not one of the fixture's players").toContain(winner);
      await press.click();
      await expect(row.getByRole("status")).toContainText("goes through", { timeout: 20_000 });
      await expect
        .poll(async () => (await prisma.bracketWinner.findMany({ where: { eventId: event.id } })).length, { message: "the winner was not stored" })
        .toBe(1);
      // The other semi-final too, so the two beaten semi-finalists are known and the third-place card has a pairing.
      const row2 = page.locator('[data-tie="winners-0-1"]');
      await row2.getByRole("button", { name: / won$/ }).first().click();
      await expect(row2.getByRole("status")).toContainText("goes through", { timeout: 20_000 });
      await expect
        .poll(async () => (await prisma.bracketWinner.findMany({ where: { eventId: event.id } })).length, { message: "the second winner was not stored" })
        .toBe(2);

      // 2. The board's Bracket view, on a fresh load: the winner is in the Final's seat, and nothing on it can be pressed.
      const board = new LeaderboardPage(page);
      await board.open("bracket");
      // A fresh load of the board, so what is read is what the server kept and not what the press left on screen.
      await page.reload();
      await board.region().waitFor({ state: "visible" });
      await expect(board.tab("Bracket"), "the board offers no Bracket tab for a knockout after qualifying").toHaveAttribute("aria-current", "page");
      await expect(board.tab("Board")).toBeVisible();
      await expect(board.tie("winners-1-0"), "the winner is not in the Final").toContainText(winner);
      await expect(board.region().getByRole("heading", { name: "How this draw was seeded" }), "staff lost the qualification audit").toBeVisible();
      // The draw says it is made from part of the qualifying (every card is in, no round is closed), and staff are told where the play-off is made.
      await expect(board.region().locator("[data-bracket-provisional]"), "the draw froze at the first result but still says provisional").toHaveCount(0);
      await expect(board.region().locator("[data-third-place]")).toContainText("Score entry");
      await expect(board.region().locator("[data-third-place]"), "staff are not told a level play-off goes on to a winner").toContainText("a hole at a time, until one player wins");
      await expect(board.region().getByText("Manage", { exact: true }), "a read-only board is kicked Manage").toHaveCount(0);
      await expect(board.region().locator("button.bracket-seat"), "the board's bracket offers a winner to press").toHaveCount(0);
      await expect(board.region().getByRole("textbox", { name: /^Result of / }), "the board's bracket offers a margin box").toHaveCount(0);

      // Every tab is pressed, and each keeps the preview: Board, then Bracket again.
      await board.tab("Board").click();
      await expect(page).toHaveURL(/stepper=1&build=1/);
      await expect(page).not.toHaveURL(/view=/);
      await expect(board.tab("Board")).toHaveAttribute("aria-current", "page");
      await board.tab("Bracket").click();
      await expect(page).toHaveURL(/view=bracket/);
      await expect(page).toHaveURL(/stepper=1&build=1/);
      await expect(board.tab("Bracket")).toHaveAttribute("aria-current", "page");
      await expect(board.tie("winners-1-0")).toContainText(winner);

      // AT 320px (the sweep's width): the Bracket view does not scroll the page sideways and its controls are inside the viewport.
      await board.expectFitsAt320("the board's Bracket view", [
        board.tab("Board"),
        board.tab("Bracket"),
        board.region().getByRole("link", { name: "Record a result" }),
        board.region().getByRole("heading", { level: 1 }),
      ]);

      // The secretary's menu door: the Bracket entry of the redesigned menu opens this view.
      await page.goto(consoleUrl("/dashboard", "build"));
      // The menu's links keep the `stepper=1` preview only, never `build=1` (`NavSections`, `consoleUrl(href, "preview")`): pressed
      // here they would open the live board, which has no `[data-leaderboard-screen]`. So the door is read, not pressed.
      const bracketDoor = (await openMenu(page)).getByRole("link", { name: "Bracket", exact: true });
      await expect(bracketDoor, "the menu's Bracket did not lead to the board's Bracket view").toHaveAttribute("href", /^\/leaderboard\?view=bracket/);
      await board.open("bracket");

      // 3. "Record a result" leads back to Score entry with that round open.
      await board.region().getByRole("link", { name: "Record a result" }).click();
      await page.waitForURL(new RegExp(`/entry\\?.*round=${koRound}`));
      await expect(page.locator('[data-tie="winners-0-0"]'), "Score entry did not open on the knockout round").toBeVisible({ timeout: 30_000 });

      // THE PLAY-OFF FOR THIRD, PLAYED (set-up: the match the secretary makes on Tee times & draw and scores): the board says who beat
      // whom and who is third, to staff and to a player alike, and a player is told nothing about screens.
      // Before it is played: a player reads the pairing and that it is to be played, and not one word about where it is made or entered.
      await earlyTheirs.open("bracket");
      await expect(earlyTheirs.region().locator("[data-third-place]")).toContainText("Play-off for third, to be played.");
      for (const staffWord of ["Score entry", "Rounds & formats", "Tee times", "Make the play-off", "a hole at a time"]) {
        await expect(earlyTheirs.region().locator("[data-third-place]"), `a player was told "${staffWord}"`).not.toContainText(staffWord);
      }
      const winnersOf = (await prisma.bracketWinner.findMany({ where: { eventId: event.id } })).map((w) => w.winnerId);
      const beaten = players.filter((p) => !winnersOf.includes(p.id));
      expect(beaten, "the two beaten semi-finalists are not two").toHaveLength(2);
      const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: koRound, isCarrier: true, name: "Play-off for third", position: 10 } });
      await prisma.match.create({
        data: {
          eventId: event.id, stageId: koRound, groupId: carrier.id, round: 0, playerAId: beaten[0].id, playerBId: beaten[1].id, teamAId: "", teamBId: "",
          holes: JSON.stringify([...Array(3).fill("A"), ...Array(13).fill("H"), null, null]), scoreStatus: "confirmed",
        },
      });
      await board.open("bracket");
      // With its margin (B150-D3b): three holes won then thirteen halved is three up with two to play after the sixteenth, 3&2.
      await expect(board.region().locator("[data-third-place]"), "the board does not say who beat whom for third, and by how much").toContainText(`${beaten[0].name} beat ${beaten[1].name} 3&2`);
      await expect(board.region().locator("[data-third-place]"), "the board does not say who is third").toContainText(`Third: ${beaten[0].name}`);

      // 4. A player reads the same draw, with nothing to press and no way to record.
      const theirs = new LeaderboardPage(phone);
      await theirs.open("bracket");
      await expect(theirs.tie("winners-1-0")).toContainText(winner);
      // A player reads the golf and nothing about where results are entered or set-up is made (the Golf Pro, B150-D3b).
      await expect(theirs.region().locator("[data-bracket-provisional]"), "the draw froze at the first result but still says provisional").toHaveCount(0);
      await expect(theirs.region().locator("[data-third-place]")).toContainText(`Third: ${beaten[0].name}`);
      await expect(theirs.region().locator("[data-third-place]"), "a player is not told the play-off's margin").toContainText(`${beaten[0].name} beat ${beaten[1].name} 3&2`);
      for (const staffWord of ["Score entry", "Rounds & formats", "Tee times & draw", "Make the play-off", "a hole at a time"]) {
        await expect(theirs.region(), `a player was told "${staffWord}"`).not.toContainText(staffWord);
      }
      await expect(theirs.region().getByText("Manage", { exact: true }), "a read-only board is kicked Manage").toHaveCount(0);
      await expect(theirs.region().getByRole("heading", { name: "How this draw was seeded" }), "a player was shown the qualification audit").toHaveCount(0);
      await expect(theirs.region().locator("button.bracket-seat")).toHaveCount(0);
      await expect(theirs.region().getByRole("link", { name: "Record a result" })).toHaveCount(0);
    } finally {
      await secretary.close();
      await guest.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * @redesign: A STRAIGHT KNOCKOUT'S BOARD IS ITS DRAW, WITH THE WAY TO RECORD (R11). With the bracket as the first round the default
 * board is the draw, so there are no tabs; the secretary's Bracket door lands here, and the board offers "Record a result".
 * The secretary presses it, records a tie's winner on Score entry, and reads the winner on the board after a fresh load. A player
 * reads the same draw with nothing to press. Four players, a bracket round only (the fixture's seeds draw 1 v 4 and 2 v 3), in a
 * throwaway club dropped in `finally`. Service worker blocked. Two contexts, about 250 MB.
 */
test.describe("@redesign a straight knockout on the leaderboard", () => {
  test("the board's draw offers Record a result, the winner recorded there is read back, and a player has nothing to press", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-ko-straight-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const guest = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages, players } = await makeEvent(club, "Straight Knockout", {
        status: "live",
        stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
        players: 4,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
      });
      await signIn(secretary, baseURL!, club, event.id);
      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");
      const board = new LeaderboardPage(page);

      // The draw is the default board: no tabs, and the way to record is on it.
      await board.open();
      await expect(board.tabs(), "a straight knockout drew tabs for one board").toHaveCount(0);
      await expect(board.tie("winners-0-0")).toBeVisible();
      await board.region().getByRole("link", { name: "Record a result" }).click();
      await page.waitForURL(new RegExp(`/entry\\?.*round=${stages[0].id}`));

      // Where it is entered: the first tie's first name.
      const row = page.locator('[data-tie="winners-0-0"]');
      await expect(row).toBeVisible({ timeout: 30_000 });
      const press = row.getByRole("button", { name: / won$/ }).first();
      const winner = ((await press.innerText()) ?? "").replace(/ won$/, "").trim();
      expect(players.map((p) => p.name)).toContain(winner);
      await press.click();
      await expect(row.getByRole("status")).toContainText("goes through", { timeout: 20_000 });
      await expect.poll(async () => (await prisma.bracketWinner.findMany({ where: { eventId: event.id } })).length).toBe(1);

      // Read back on the board after a fresh load: the winner is in the Final, nothing is pressable.
      await board.open();
      await page.reload();
      await board.region().waitFor({ state: "visible" });
      await expect(board.tie("winners-1-0")).toContainText(winner);
      await expect(board.region().locator("button.bracket-seat")).toHaveCount(0);

      const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, players[0].name);
      await signInWith(guest, baseURL!, session, event.id);
      const phone = await guest.newPage();
      watchPageErrors(phone, errors, "player");
      const theirs = new LeaderboardPage(phone);
      await theirs.open();
      await expect(theirs.tie("winners-1-0")).toContainText(winner);
      await expect(theirs.region().getByRole("link", { name: "Record a result" })).toHaveCount(0);
      await expect(theirs.region().getByRole("heading", { name: "How this draw was seeded" })).toHaveCount(0);
    } finally {
      await secretary.close();
      await guest.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * THE BRACKET SCREEN'S OWN WORDS, SWITCH OFF (B150-GP G3 and G5): the plain `/bracket` page, with no preview parameter. Flights divided
 * "Evenly, at random" are drawn by lot, so the line under the heading says so rather than "seeded in order", and a player reading the
 * draw is not under a "Manage" heading while the organizer is. Six players in two flights of three, the division stored as the app
 * stores it (`serializeFlightPlan`), in a throwaway club dropped in `finally`. Reads; nothing is pressed, so it is not a `@redesign` block.
 */
test("the plain bracket page says a flight draw by lot is by lot, and kicks a player's view Overview and the organizer's Manage", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const mark = `zz-ko-words-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const guest = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const { event, players } = await makeEvent(club, "Flights By Lot", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 6,
      event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 6, bracketMode: "flights", leaderboardVisibility: "public" },
    });
    const plan = planFlights(players.map((p) => ({ id: p.id, name: p.name, handicapIndex: p.handicap })), "random", [3, 3], "zz-lot");
    if (!plan.ok) throw new Error(plan.error);
    await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: serializeFlightPlan(plan.plan) } });

    await signIn(secretary, baseURL!, club, event.id);
    const staff = await secretary.newPage();
    watchPageErrors(staff, errors, "secretary");
    await staff.goto(`/bracket?bust=${Date.now()}`);
    await expect(staff.locator("main").getByText("Each flight is its own knockout, drawn by lot."), "a draw by lot is said to be seeded").toBeVisible({ timeout: 30_000 });
    await expect(staff.locator("main")).not.toContainText("Each flight is its own knockout, seeded in order.");
    // The staff note under the draw agrees with the heading (B150): a flight drawn by lot is in the lot's order and its byes fall by
    // lot, so the note never calls it seeded or gives byes to "top seeds" (the golf professional, 2026-10-23).
    const note = staff.locator("main [data-flight-order]");
    await expect(note, "the staff note under a draw by lot is not drawn").toContainText("the byes fall by lot");
    await expect(note, "a draw by lot is called seeded in the note under it").not.toContainText(/seed/i);
    await expect(staff.locator("main .page-kicker").first(), "the organizer's bracket is not kicked Manage").toHaveText("Manage");

    const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, players[0].name);
    await signInWith(guest, baseURL!, session, event.id);
    const phone = await guest.newPage();
    watchPageErrors(phone, errors, "player");
    await phone.goto(`/bracket?bust=${Date.now()}`);
    await expect(phone.locator("main").getByText("Each flight is its own knockout, drawn by lot.")).toBeVisible({ timeout: 30_000 });
    await expect(phone.locator("main .page-kicker").first(), "a player's read-only bracket is kicked Manage").toHaveText("Overview");
  } finally {
    await secretary.close();
    await guest.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * RULING G3-WORDS (5 Dec): A KNOCKOUT AFTER QUALIFYING, IN FLIGHTS DIVIDED BY HANDICAP BEFORE THE QUALIFYING ROUND HAS A RESULT. Each
 * flight's order is its handicaps (`planFlights`), and the draw keeps that stored order, so the line under the heading says "seeded on
 * handicap". It read "drawn by lot": it was asked whether any draw showed seed numbers, and none does until qualifying is played. Six
 * players in two flights of three, the division stored as the app stores it, no card returned, in a throwaway club dropped in `finally`.
 * Read by the secretary and by a player on the plain `/bracket`.
 */
test("a flighted knockout divided by handicap before qualifying says seeded on handicap, never drawn by lot", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const mark = `zz-ko-hcp-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const guest = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const { event, players } = await makeEvent(club, "Flights By Handicap", {
      status: "live",
      stages: [
        { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" },
        { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
      ],
      players: 6,
      event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 6, bracketMode: "flights", leaderboardVisibility: "public" },
    });
    const plan = planFlights(players.map((p) => ({ id: p.id, name: p.name, handicapIndex: p.handicap })), "handicap", [3, 3]);
    if (!plan.ok) throw new Error(plan.error);
    await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: serializeFlightPlan(plan.plan) } });

    await signIn(secretary, baseURL!, club, event.id);
    const staff = await secretary.newPage();
    watchPageErrors(staff, errors, "secretary");
    await staff.goto(`/bracket?bust=${Date.now()}`);
    await expect(staff.locator("main").getByText("Each flight is its own knockout, seeded on handicap."), "a flight seeded on handicap is not said to be").toBeVisible({ timeout: 30_000 });
    await expect(staff.locator("main"), "a flight seeded on handicap is said to be drawn by lot").not.toContainText("drawn by lot");
    // B150-G7: seeded FROM THE MOMENT IT IS DIVIDED, so the numbers are shown with no qualifying card in: the first flight's own 1 to 3,
    // read off the stored plan (its order is the handicaps').
    const first = plan.plan.brackets[0].playerIds.map((id) => players.find((p) => p.id === id)!.name);
    for (const [i, name] of first.entries()) {
      await expect(seedOf(staff, name), `${name} has no seed number before qualifying`).toHaveText(String(i + 1));
    }

    const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, players[0].name);
    await signInWith(guest, baseURL!, session, event.id);
    const phone = await guest.newPage();
    watchPageErrors(phone, errors, "player");
    await phone.goto(`/bracket?bust=${Date.now()}`);
    await expect(phone.locator("main").getByText("Each flight is its own knockout, seeded on handicap.")).toBeVisible({ timeout: 30_000 });
    await expect(phone.locator("main"), "a player is told a flight seeded on handicap was drawn by lot").not.toContainText("drawn by lot");
    await expect(seedOf(phone, first[0]), "a player's board shows no top seed before qualifying").toHaveText("1");
  } finally {
    await secretary.close();
    await guest.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/** The seed number printed beside a name in the draw (a staff seat is a button, a player's a plain box): "" when none is shown. */
const seedOf = (page: Page, name: string) =>
  page.locator("main :has(> [data-seed])").filter({ has: page.locator(".bracket-name").getByText(name, { exact: true }) }).first().locator("> [data-seed]");

/**
 * B150-G8 (the Golf Pro, 5 Dec; Committee Procedures 5A(2), 5A(3), 5G(1)): A KNOCKOUT AFTER QUALIFYING IS DIVIDED INTO FLIGHTS ONLY ONCE
 * THE QUALIFYING IS OVER. Divided early, the live list was stored as the draw and a player who then failed to qualify was drawn.
 * Six players, the top four qualify, and the cards run AGAINST the handicaps (the two lowest indexes score worst), so a division by
 * handicap on the live list and one on the qualifiers differ. Half the cards in, the round open: where the field would be divided the
 * secretary reads why not, and there is no way to divide and no Divide button to press. Then the rest of the cards and the round
 * finished, as the secretary does next: the field of four is divided by handicap with the Divide button, the two who did not qualify
 * are nowhere in it, and its seeds are shown from the moment it is divided (G7). The divide ACTION's own refusal (a press from a page
 * opened before the round was reopened) is owed: actions/tournament.ts is held by another pull request. One page, about 150 MB.
 */
test("a flighted knockout cannot be divided while its qualifying is played, and is divided of the qualifiers once it is finished", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const mark = `zz-ko-wait-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const { event, stages, players } = await makeEvent(club, "Flights After Qualifying", {
      status: "live",
      stages: [
        { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
        { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
      ],
      players: 6,
      event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "flights", leaderboardVisibility: "public" },
    });
    // The fixture's handicaps rise with the entry order; the totals FALL with it: 80, 79, 78, 77, 76, 75. The four lowest totals are
    // players 2 to 5, so the two lowest indexes (players 0 and 1) do not qualify. Read from the fixture, not assumed.
    const byIndex = [...players].sort((a, b) => a.handicap - b.handicap);
    expect(byIndex.map((p) => p.id), "CONTROL: the fixture's handicaps do not rise with the entry order").toEqual(players.map((p) => p.id));
    const pars = JSON.parse(event.customPars ?? "[]") as number[];
    const cardOf = (i: number) => pars.map((par, h) => par + (h < 8 - i ? 1 : 0));
    const handIn = (i: number) =>
      prisma.scorecard.create({ data: { eventId: event.id, stageId: stages[0].id, playerId: players[i].id, strokes: JSON.stringify(cardOf(i)), status: "approved" } });
    for (const i of [0, 1, 5]) await handIn(i);

    await signIn(secretary, baseURL!, club, event.id);
    const staff = await secretary.newPage();
    watchPageErrors(staff, errors, "secretary");
    await staff.goto(`/bracket?view=draw&bust=${Date.now()}`);
    const waits = staff.locator("main [data-flights-wait]");
    await expect(waits, "the reason the field cannot be divided is not said").toHaveText(
      "Qualifying is still being played, so nobody knows yet who is in the draw. You can divide the field once every qualifying round is finished.",
      { timeout: 30_000 },
    );
    await waits.scrollIntoViewIfNeeded();
    await expect(waits, "the reason is not in view where the field would be divided").toBeInViewport();
    await expect(staff.getByRole("heading", { name: "Divide the field", exact: true }), "the panel is not the waiting one").toBeVisible();
    await expect(staff.getByRole("button", { name: "Divide the field" }), "the field can be divided on half the qualifying").toHaveCount(0);
    await expect(staff.getByRole("radio", { name: /^By handicap/ }), "a way to divide is offered before the qualifiers are known").toHaveCount(0);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { bracketDraw: true } })).bracketDraw, "a draw is stored while qualifying is played").toBe("");

    // The secretary's next step: the last cards in and the round finished. Now the field of four is divided.
    for (const i of [2, 3, 4]) await handIn(i);
    await prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date() } });
    await staff.goto(`/bracket?view=draw&bust=${Date.now()}`);
    await expect(staff.getByRole("heading", { name: "Divide the field of 4" }), "the qualifiers' field is not offered once qualifying is over").toBeVisible({ timeout: 30_000 });
    await expect(staff.locator("main [data-flights-wait]")).toHaveCount(0);
    await staff.getByRole("button", { name: "Divide the field" }).click();
    const stored = async () => {
      const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { bracketDraw: true } });
      const plan = parseFlightPlan(row.bracketDraw);
      return plan ? plan.brackets.flatMap((b) => b.playerIds).sort() : null;
    };
    await expect.poll(stored, { message: "the division stored is not the four qualifiers", timeout: 20_000 }).toEqual([2, 3, 4, 5].map((i) => players[i].id).sort());
    // Seeded from the moment it is divided (G7): the lowest index among the qualifiers is the top seed.
    await expect(seedOf(staff, players[2].name), "the top qualifier by handicap is not seeded 1").toHaveText("1", { timeout: 30_000 });
    await expect(staff.locator("main .bracket-name").getByText(players[0].name, { exact: true }), "a player who did not qualify is in the draw").toHaveCount(0);
  } finally {
    await secretary.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * B150-G6: A PLAY-OFF FOR THIRD LEVEL AFTER ITS LAST HOLE IS STILL BEING PLAYED. A knockout match is never halved: level after the last
 * hole it goes on, a hole at a time, until one player wins (Rule 3.2a(4)). A card of eighteen halves read "Halved: the two share third."
 * on Score entry while the board told a player it was "to be played". Both now say it is still being played, nobody is named third, and
 * staff are told how it ends. A straight knockout of four with the play-off on; the semi-finals are pressed on Score entry, as the
 * secretary does, and the play-off's card is the fixture's (eighteen halves).
 */
test("a play-off for third level after the last hole is said to be still in play, on Score entry and on the bracket, and names nobody third", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  const mark = `zz-ko-level-${testInfo.project.name}`;
  const club = await makeClub(mark);
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const guest = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const { event, stages, players } = await makeEvent(club, "Level Play-off", {
      status: "live",
      stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      players: 4,
      event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
    });
    const koRound = stages[0].id;
    await prisma.stage.update({ where: { id: koRound }, data: { thirdPlace: true } });
    await signIn(secretary, baseURL!, club, event.id);
    const page = await secretary.newPage();
    watchPageErrors(page, errors, "secretary");

    // Set-up: both semi-finals pressed on Score entry, so the two beaten semi-finalists are known.
    await openScreen(page, ScoreEntryPage.path(koRound));
    for (const [i, key] of ["winners-0-0", "winners-0-1"].entries()) {
      const row = page.locator(`[data-tie="${key}"]`);
      await expect(row, `Score entry lists no ${key}`).toBeVisible({ timeout: 30_000 });
      await row.getByRole("button", { name: / won$/ }).first().click();
      await expect(row.getByRole("status")).toContainText("goes through", { timeout: 20_000 });
      await expect
        .poll(async () => (await prisma.bracketWinner.findMany({ where: { eventId: event.id } })).length, { message: `semi-final ${i + 1} was not stored` })
        .toBe(i + 1);
    }
    const winnersOf = (await prisma.bracketWinner.findMany({ where: { eventId: event.id } })).map((w) => w.winnerId);
    const beaten = players.filter((p) => !winnersOf.includes(p.id));
    expect(beaten, "the two beaten semi-finalists are not two").toHaveLength(2);
    const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: koRound, isCarrier: true, name: "Play-off for third", position: 10 } });
    await prisma.match.create({
      data: {
        eventId: event.id, stageId: koRound, groupId: carrier.id, round: 0, playerAId: beaten[0].id, playerBId: beaten[1].id, teamAId: "", teamBId: "",
        holes: JSON.stringify(Array.from({ length: 18 }, () => "H")), scoreStatus: "confirmed",
      },
    });

    // Score entry, on a fresh load: the play-off's card is still being played, and nobody shares third.
    await page.reload();
    const card = page.locator('[data-tie="third-place"]');
    await expect(card, "Score entry lists no play-off for third").toBeVisible({ timeout: 30_000 });
    await expect(card, "a level play-off is not said to be still in play").toContainText("Scores are in; not finished yet.");
    await expect(card, "a level play-off is called halved, two sharing third").not.toContainText(/share third|Halved/);

    // The bracket, as staff: no one is third, and staff are told the play-off goes on to a winner.
    await page.goto(`/bracket?bust=${Date.now()}`);
    const staffThird = page.locator("main [data-third-place]");
    await expect(staffThird, "staff are not told a level play-off goes on").toContainText("a hole at a time, until one player wins", { timeout: 30_000 });
    await expect(staffThird, "a level play-off names somebody third").not.toContainText("Third:");

    // The bracket, as a player: it is under way, never "to be played", and no one is third.
    const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, players[0].name);
    await signInWith(guest, baseURL!, session, event.id);
    const phone = await guest.newPage();
    watchPageErrors(phone, errors, "player");
    await phone.goto(`/bracket?bust=${Date.now()}`);
    const theirThird = phone.locator("main [data-third-place]");
    await expect(theirThird, "a player is not told the level play-off is under way").toContainText("Play-off for third, under way.", { timeout: 30_000 });
    await expect(theirThird, "a player is told a level play-off is still to be played").not.toContainText("to be played");
    await expect(theirThird, "a player is told somebody is third after a level play-off").not.toContainText("Third:");
  } finally {
    await secretary.close();
    await guest.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
