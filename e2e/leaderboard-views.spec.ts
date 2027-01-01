import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, signInWith, memberSession, addDays, dayIn } from "./rounds-fixture";
import { LeaderboardPage } from "./console/leaderboard";
import { planFlights, serializeFlightPlan } from "../src/lib/domain/bracket-flights";

/**
 * THE REDESIGNED LEADERBOARD'S VIEWS, PRESSED (R11, the gate's K1 and G2). Both blocks are `@redesign`: they open the board at its
 * building address and are read by `LeaderboardPage`, never by a position.
 *
 * K1: A KNOCKOUT IN THREE FLIGHTS ON THE BOARD'S BRACKET VIEW. Each flight is its own knockout (`bracketDraws` is the one answer to
 * "which draws"), a bye is a first-round thing only, and a place waiting on a tie that is not played says so ("Winner of ..." for a
 * seat, "TBD" for the champion). Ten players divided 4, 3, 3 by handicap: a flight of four plays semi-finals and a final; a flight of
 * three is a bracket of four with ONE bye, which is never drawn as a box, so it has one semi-final and a final, and the player who
 * had the bye is marked "bye" in the final. Nothing is played, so every flight's champion reads "TBD". The fixture's facts (who is in
 * which flight, what the flights are called) are read off the stored plan, never assumed.
 *
 * G2: THE VIEW MENU IS PRESSED. The gate asked for a press of the "Boards" tabs landing on each view, waited on the view's OWN
 * heading (never networkidle), for a knockout after qualifying (Board and Bracket) and a league (Board and This week), and by a
 * player as well as by the secretary. The team cup is not here: its default board IS the cup, so it has no tab to press.
 *
 * Saves nothing through the app, so the service worker is not what these are about, and it is blocked anyway. Each block is one or
 * two browser contexts and one or two pages, about 150 to 250 MB; a throwaway club per block, dropped in `finally`.
 */

const FIELD = ["Alder", "Briar", "Cedar", "Dune", "Elm", "Fern", "Gorse", "Hazel", "Iris", "Juniper"].map((n) => `${n} Marsh`);
const COUNTS = [4, 3, 3];

test.describe("@redesign a knockout in three flights on the leaderboard", () => {
  test("the Bracket view draws each flight as its own knockout, with its bye only in round one and its champion still TBD", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-lb-flights-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const guest = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages } = await makeEvent(club, "Three Flights", {
        status: "live",
        stages: [
          { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" },
          { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
        ],
        players: 0,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: FIELD.length, bracketMode: "flights", leaderboardVisibility: "public" },
      });
      // Set-up, not the thing under test: ten invented players (the helper's own list holds eight), a qualifying card for each so
      // this is a knockout AFTER qualifying (the board then has a Bracket view), and the division stored as the app stores it.
      const players: Awaited<ReturnType<typeof prisma.player.create>>[] = [];
      for (const [i, name] of FIELD.entries()) {
        players.push(
          await prisma.player.create({
            data: { eventId: event.id, name, email: `${mark}-p${i}@example.invalid`, handicap: i * 2, seed: i + 1, status: "confirmed" },
          }),
        );
      }
      for (const p of players) await returnCard(event.id, stages[0].id, p.id);
      await prisma.scorecard.updateMany({ where: { stageId: stages[0].id }, data: { status: "approved" } });
      const plan = planFlights(players.map((p) => ({ id: p.id, name: p.name, handicapIndex: p.handicap })), "handicap", COUNTS, "zz-lb-flights");
      if (!plan.ok) throw new Error(plan.error);
      await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: serializeFlightPlan(plan.plan) } });
      const flights = plan.plan.brackets;
      expect(flights.map((f) => f.playerIds.length), "the fixture's division is not the one this test is written for").toEqual(COUNTS);
      const nameOf = (id: string) => players.find((p) => p.id === id)!.name;

      await signIn(secretary, baseURL!, club, event.id);
      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");
      const board = new LeaderboardPage(page);
      await board.open("bracket");
      await expect(board.region().getByRole("heading", { level: 1, name: "Live bracket" }), "the Bracket view did not draw its own heading").toBeVisible({ timeout: 30_000 });
      await expect(board.tab("Bracket")).toHaveAttribute("aria-current", "page");

      // Three flights, each a choice on the row of radios, named as the stored plan names them.
      const seg = board.region().locator(".seg");
      await expect(seg.getByRole("radio"), "the draw does not offer three flights").toHaveCount(3);
      expect(await seg.getByRole("radio").evaluateAll((els) => els.map((e) => e.closest("label")?.textContent?.trim())), "the flights are not named as the plan names them").toEqual(flights.map((f) => f.name));

      const seats = board.region().locator(".bracket-name[data-player]");
      for (const [i, flight] of flights.entries()) {
        const radio = seg.getByRole("radio", { name: flight.name, exact: true });
        const expected = flight.playerIds.map(nameOf).sort();
        if (i > 0) {
          // The flights are drawn by a client component; a press that lands before it is hydrated changes nothing, so it is pressed
          // again until the flight's own players are what is on screen.
          await expect(radio).toBeEnabled();
          await expect(async () => {
            await seg.getByText(flight.name, { exact: true }).click();
            await expect(radio).toBeChecked({ timeout: 2_000 });
            await expect.poll(async () => (await seats.allTextContents()).sort(), { timeout: 2_000 }).toEqual(expected);
          }, `flight "${flight.name}" did not open`).toPass({ timeout: 30_000 });
        }
        // Past the first round there is no bye: no seat is named "Bye" in any flight (a bye is a tag under a name, never a seat).
        await expect(board.region().locator(".bracket-name", { hasText: /^Bye$/ }), `${flight.name} names a seat "Bye"`).toHaveCount(0);
        // This flight's own players, and nobody else's: the draw is one knockout per flight, not one bracket cut up.
        await expect.poll(async () => (await seats.allTextContents()).sort(), { message: `${flight.name} does not draw its own players` }).toEqual(expected);

        const size = flight.playerIds.length;
        const byeTags = board.region().locator(".bracket-tag", { hasText: "bye" });
        const firstRound = board.region().locator('[data-tie$="-0-0"], [data-tie$="-0-1"]');
        const final = board.region().locator('[data-tie$="-1-0"]');
        // A flight of four plays two semi-finals and a final. A flight of three is a bracket of four with one bye: the bye is not a
        // box, so it plays one semi-final and a final.
        await expect(board.region().locator("[data-tie]"), `${flight.name} draws the wrong number of ties`).toHaveCount(size === 4 ? 3 : 2);
        await expect(firstRound, `${flight.name} draws the wrong number of first-round ties`).toHaveCount(size === 4 ? 2 : 1);
        await expect(final).toHaveCount(1);
        if (size === 4) {
          await expect(byeTags, "a flight of four has no bye").toHaveCount(0);
        } else {
          // Exactly one bye, and it is in the FINAL (where the player who had it first plays): never in round one's own ties.
          await expect(byeTags, `${flight.name}: a flight of three has one bye`).toHaveCount(1);
          await expect(final.locator(".bracket-tag", { hasText: "bye" }), "the bye is not on the player's first real tie").toHaveCount(1);
          await expect(firstRound.locator(".bracket-tag", { hasText: "bye" })).toHaveCount(0);
        }
        // Nothing is played: the final is waiting on a semi-final's winner and says so, and the champion is "TBD".
        await expect(final, `${flight.name}: a tie not yet played should say which tie it waits on`).toContainText("Winner of");
        await expect(board.region().getByText("TBD", { exact: true }), `${flight.name}'s champion is not "TBD"`).toHaveCount(1);
        // The read-only board offers nothing to press in any flight.
        await expect(board.region().locator("button.bracket-seat")).toHaveCount(0);
      }

      // A fresh load of the board after the presses: the view asked for is still the one drawn, and the flights are all still offered.
      await page.reload();
      await expect(board.region().getByRole("heading", { level: 1, name: "Live bracket" }), "a fresh load lost the Bracket view").toBeVisible({ timeout: 30_000 });
      await expect(seg.getByRole("radio"), "a fresh load lost a flight").toHaveCount(3);

      // AT 320px (the sweep's width): three flights on a row of radios do not push the page sideways.
      await board.expectFitsAt320("the board's Bracket view in three flights", [
        board.tab("Board"),
        board.tab("Bracket"),
        board.region().getByRole("heading", { level: 1 }),
      ]);

      // A player in the lowest flight reads the same three draws, with nothing to press and no way to record.
      const lowest = nameOf(flights[2].playerIds[0]);
      const email = `${mark}-p${FIELD.indexOf(lowest)}@example.invalid`;
      const { session } = await memberSession(event.id, email, lowest);
      await signInWith(guest, baseURL!, session, event.id);
      const phone = await guest.newPage();
      watchPageErrors(phone, errors, "player");
      const theirs = new LeaderboardPage(phone);
      await theirs.open("bracket");
      await expect(theirs.region().getByRole("heading", { level: 1, name: "Live bracket" })).toBeVisible({ timeout: 30_000 });
      await expect(theirs.region().locator(".seg").getByRole("radio"), "a player is not offered the three flights").toHaveCount(3);
      await expect(theirs.region().getByRole("link", { name: "Record a result" })).toHaveCount(0);
      await expect(theirs.region().getByRole("heading", { name: "How this draw was seeded" })).toHaveCount(0);
      await expect(theirs.region().locator("button.bracket-seat")).toHaveCount(0);
    } finally {
      await secretary.close();
      await guest.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test.describe("@redesign the view menu on the leaderboard", () => {
  test("a knockout after qualifying: Board and Bracket are each pressed and each lands on its own heading, for the secretary and for a player", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-lb-menu-ko-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const guest = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages, players } = await makeEvent(club, "Menu Knockout", {
        status: "live",
        stages: [
          { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" },
          { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
        ],
        players: 4,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
      });
      for (const p of players) await returnCard(event.id, stages[0].id, p.id);
      await prisma.scorecard.updateMany({ where: { stageId: stages[0].id }, data: { status: "approved" } });
      const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, players[0].name);
      await signIn(secretary, baseURL!, club, event.id);
      await signInWith(guest, baseURL!, session, event.id);
      const desk = await secretary.newPage();
      const phone = await guest.newPage();
      watchPageErrors(desk, errors, "secretary");
      watchPageErrors(phone, errors, "player");

      for (const [who, page] of [["secretary", desk], ["player", phone]] as const) {
        const board = new LeaderboardPage(page);
        // The default view: its own heading is what says the page is drawn, and its tabs are what is pressed.
        await board.open();
        const heading = board.region().getByRole("heading", { level: 1 });
        await expect(heading, `${who}: the Board view has no heading of its own`).toHaveText("Leaderboard", { timeout: 30_000 });
        await expect(board.tab("Board")).toHaveAttribute("aria-current", "page");
        for (const round of [1, 2]) {
          await expect(board.tab("Bracket"), `${who}: the Bracket tab is not offered`).toBeEnabled();
          await board.tab("Bracket").click();
          await expect(heading, `${who}, press ${round}: the Bracket tab did not land on the bracket`).toHaveText("Live bracket", { timeout: 30_000 });
          await expect(page).toHaveURL(/view=bracket/);
          await expect(board.tab("Bracket")).toHaveAttribute("aria-current", "page");
          // After the positive wait: the table's own heading is gone.
          await expect(board.region().getByRole("heading", { level: 1, name: "Leaderboard" })).toHaveCount(0);

          await expect(board.tab("Board")).toBeEnabled();
          await board.tab("Board").click();
          await expect(heading, `${who}, press ${round}: the Board tab did not land on the board`).toHaveText("Leaderboard", { timeout: 30_000 });
          await expect(page).not.toHaveURL(/view=/);
          await expect(board.tab("Board")).toHaveAttribute("aria-current", "page");
          await expect(board.region().getByRole("heading", { level: 1, name: "Live bracket" })).toHaveCount(0);
        }
        // A fresh load of each view keeps it: the address names the view and the heading says so.
        await board.tab("Bracket").click();
        await expect(heading).toHaveText("Live bracket", { timeout: 30_000 });
        await page.reload();
        await expect(board.region().getByRole("heading", { level: 1, name: "Live bracket" }), `${who}: a fresh load lost the Bracket view`).toBeVisible({ timeout: 30_000 });
      }
    } finally {
      await secretary.close();
      await guest.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("a league: Board and This week are each pressed and each lands on its own heading", async ({ browser, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "two sizes: a third seeding proves nothing more");
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-lb-menu-lg-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const today = dayIn("");
      const made = await makeEvent(club, "Menu League", {
        status: "live",
        stages: [
          { playedOn: today, format: "Stroke Play", scoringBasis: "gross" },
          // A Skins night as the second week, as `league.spec.ts` does: two stroke weeks would share one board.
          { playedOn: addDays(today, 7), format: "Skins", scoringBasis: "gross" },
        ],
        players: 4,
        event: { attendanceMode: "opt-out", leaderboardVisibility: "public" },
      });
      await signIn(context, baseURL!, club, made.event.id);
      const page = await context.newPage();
      watchPageErrors(page, errors, "secretary");
      const board = new LeaderboardPage(page);

      await board.open();
      // The card's heading and the small word over it say which board is drawn; over the week's it is "League".
      const heading = board.region().getByRole("heading", { level: 1 });
      await expect(heading, "the league's Board view has no heading of its own").toHaveText("Leaderboard", { timeout: 30_000 });
      await expect(board.tab("Board")).toHaveAttribute("aria-current", "page");
      const weekKicker = board.region().locator(".c-club").filter({ hasText: /^League$/ });
      for (const round of [1, 2]) {
        await expect(board.tab("This week"), "a league's board offers no This week tab").toBeEnabled();
        await board.tab("This week").click();
        await expect(weekKicker, `press ${round}: This week did not land on the week`).toBeVisible({ timeout: 30_000 });
        await expect(page).toHaveURL(/view=week/);
        await expect(board.tab("This week")).toHaveAttribute("aria-current", "page");
        // After the positive wait: the table's own heading is gone.
        await expect(board.region().getByRole("heading", { level: 1, name: "Leaderboard" })).toHaveCount(0);

        await expect(board.tab("Board")).toBeEnabled();
        await board.tab("Board").click();
        await expect(heading, `press ${round}: the Board tab did not land on the board`).toHaveText("Leaderboard", { timeout: 30_000 });
        await expect(page).not.toHaveURL(/view=/);
        await expect(board.tab("Board")).toHaveAttribute("aria-current", "page");
        await expect(weekKicker).toHaveCount(0);
      }
      // A fresh load of the week keeps it: the address names the view and the week's own kicker says so.
      await expect(board.tab("This week")).toBeEnabled();
      await board.tab("This week").click();
      await expect(weekKicker).toBeVisible({ timeout: 30_000 });
      await page.reload();
      await expect(weekKicker, "a fresh load lost the This week view").toBeVisible({ timeout: 30_000 });
      await expect(board.tab("This week")).toHaveAttribute("aria-current", "page");
    } finally {
      await context.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  /**
   * THE TABLE IN THE CARD (page 79, rows 6, 8, 10 and 11). What a narrow card has no column for stands under the name, so each figure is on
   * the screen once at every size; a card that comes in while the page is open moves nothing above the table; and the one button at the foot
   * is the staff's.
   */
  test("each figure is shown once, a card that comes in moves nothing above the table, and a player has no button at the foot", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-lb-card-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const open = () => browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const secretary = await open();
    const guest = await open();
    try {
      const { event, stages, players } = await makeEvent(club, "Table Knockout", {
        status: "live",
        stages: [
          { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" },
          { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
        ],
        players: 4,
        flights: 2,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 2, bracketMode: "single", leaderboardVisibility: "public" },
      });
      const LONG = "zz Bartholomew Featherstonehaugh-Cholmondeley";
      await prisma.player.update({ where: { id: players[0].id }, data: { name: LONG } });
      for (const p of players.slice(0, 2)) await returnCard(event.id, stages[0].id, p.id);

      await signIn(secretary, baseURL!, club, event.id);
      const desk = await secretary.newPage();
      watchPageErrors(desk, errors, "secretary");
      const board = new LeaderboardPage(desk);
      await board.open();
      const rowOf = (name: string) => board.region().locator("tbody tr").filter({ hasText: name });
      await expect(rowOf(LONG)).toBeVisible();

      // ── each figure once: in its column, or under the name, never both and never neither ──
      for (const figure of ["flight", "thru", "gross", "net"]) {
        const column = await rowOf(LONG).locator(`td.b-${figure}`).isVisible();
        const below = await rowOf(LONG).locator(`.b-in-${figure}`).isVisible();
        expect([column, below].filter(Boolean), `${figure}: column ${column}, under the name ${below}`).toHaveLength(1);
      }
      const card = (await board.region().locator(".table-scroll").first().boundingBox())!;
      const table = (await board.region().locator(".table-scroll table").first().boundingBox())!;
      expect(table.x + table.width, "the table runs off the card").toBeLessThanOrEqual(card.x + card.width + 1);

      // ── a card comes in while she reads ──
      await expect(board.region().locator(".r-dock .c-primary"), "the room has one filled button, the event's job").toHaveCount(1);
      const filled = await desk.evaluate(() => {
        const ground = (el: Element) => getComputedStyle(el).backgroundColor;
        const press = document.querySelector(".r-dock .c-primary")!;
        return [...document.querySelectorAll("[data-leaderboard-screen] .btn-primary")].filter((el) => ground(el) === ground(press)).length;
      });
      expect(filled, "a second filled button").toBe(0);
      const top = async () => [await board.tab("Bracket").boundingBox(), await board.region().locator("thead").boundingBox()].map((b) => Math.round(b!.y));
      const before = await top();
      await returnCard(event.id, stages[0].id, players[2].id);
      await expect(rowOf(players[2].name).locator("td").last(), "the board did not draw the card that came in").not.toHaveText("—", { timeout: 90_000 });
      const after = await top();
      for (const [i, what] of ["the tabs", "the table"].entries()) expect(Math.abs(after[i] - before[i]), `${what} moved when a card came in`).toBeLessThanOrEqual(1);

      // ── and a player reads the same table with nothing to press at the foot ──
      const { session } = await memberSession(event.id, `${mark}-p1@example.invalid`, players[1].name);
      await signInWith(guest, baseURL!, session, event.id);
      const phone = await guest.newPage();
      watchPageErrors(phone, errors, "player");
      const theirs = new LeaderboardPage(phone);
      await theirs.open();
      await expect(theirs.region().locator("tbody tr").filter({ hasText: LONG })).toBeVisible();
      await expect(theirs.region().locator(".r-dock")).toHaveCount(0);
    } finally {
      await secretary.close();
      await guest.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
