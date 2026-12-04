import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seedOrganizer, teardownOrganizer, medalEmail, MEDAL_COURSE } from "./organizer-fixture.mjs";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";
import { RoundsScreen } from "./console/rounds";
import { TeeTimesPage } from "./console/teeTimes";
import { openScreen } from "./console";

/**
 * A TEAM CUP, SET UP FROM NOTHING BY A NEW ORGANIZER — the half of the cup
 * `team-cup.spec.ts` cannot walk, because it arrives with the teams made.
 *
 * Walked by hand first, 2026-10-06, and the teams were the problem: the Team
 * cup screen sent the organizer to Flights to "set up exactly two flights …
 * with the Manual rule", a screen about formation rules and flight sizes; and
 * the setup guide asked for "Teams & pairs" (sides drawn from the field) and
 * "Flights" — neither of which a cup has — and never said "your two teams".
 * Now the teams are made on the Team cup screen, by name, and the guide asks
 * for exactly that.
 *
 * Two a side, the smallest cup with every session in it: one four-ball, one
 * foursomes and two singles.
 */
const PLAYERS = [
  { name: "Ash Quayle", index: "4", team: "Blues" },
  { name: "Birch Quayle", index: "10", team: "Blues" },
  { name: "Cedar Quayle", index: "8", team: "Whites" },
  { name: "Damson Quayle", index: "14", team: "Whites" },
];
const TOURNAMENT = "Autumn Cup — Blues v Whites";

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

async function open(page: Page, path: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`${path}${path.includes("?") ? "&" : "?"}bust=${Date.now()}`);
  if (ready) await expect(ready, `${path} has not drawn the control the next step uses`).toBeEnabled({ timeout: 20_000 });
}

test("a new organizer sets up a team cup", async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);

  await test.step("create it from the team cup starting point", async () => {
    await open(page, "/choose", page.getByLabel("Tournament name"));
    await page.getByLabel("Tournament name").fill(TOURNAMENT);
    await page.getByRole("button", { name: /^A series of rounds/ }).click();
    await page.getByLabel("Start from").selectOption("team-cup");
    await page.getByRole("button", { name: "Create tournament" }).click();
    await page.waitForURL(/\/registration/, { timeout: 60_000 }); // a new tournament opens on Entries
    await page.goto("/dashboard");
  });

  await test.step("date and course", async () => {
    await open(page, "/event", page.getByLabel("Tournament dates, first day"));
    const today = new Date().toISOString().slice(0, 10);
    await page.getByLabel("Tournament dates, first day").fill(today);
    await page.getByLabel("Tournament dates, last day").fill(today);
    const course = page.getByRole("combobox", { name: "Golf course" });
    await course.click();
    await course.fill("Kingsbarn Heath");
    await page.locator('#course-picker-list [role="option"]', { hasText: "Dayton" }).first().click();
    await page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ }).click();
    await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(course).toHaveValue(MEDAL_COURSE);
  });

  await test.step("enter the four players", async () => {
    await open(page, "/registration", page.getByLabel("Player name", { exact: true }));
    for (const [i, p] of PLAYERS.entries()) {
      await page.getByLabel("Player name", { exact: true }).fill(p.name);
      // The cup template's players sign in with a Round Code, so neither the
      // address nor — since 2026-10-17, on any plan — the mobile is asked for.
      await page.getByRole("textbox", { name: /^Email · optional/ }).fill(medalEmail(i));
      await expect(page.getByRole("textbox", { name: /^Mobile · required/ }), "a code-scored cup still demands a mobile").toHaveCount(0);
      await page.getByLabel("Handicap", { exact: true }).fill(p.index);
      await page.getByRole("button", { name: "Add to field" }).click();
      await expect(page.getByText(p.name).first()).toBeVisible({ timeout: 20_000 });
    }
  });

  await test.step("the setup guide asks for the two teams — not sides, not flights", async () => {
    // The setup rail on the field's own screen: five steps, the cup's teams
    // among them, and neither of the two a cup does not have.
    await open(page, "/registration");
    const main = page.locator("main");
    await expect(main).toContainText("2 of 5 done");
    await expect(main).toContainText("Team cup");
    await expect(main).not.toContainText("Teams & pairs");
    await expect(main).not.toContainText("Flights");
  });

  await test.step("make the teams on the Team cup screen, by name", async () => {
    await open(page, "/cup", page.getByRole("form", { name: "Make the two teams" }).getByLabel("First team"));
    const make = page.getByRole("form", { name: "Make the two teams" });
    await make.getByLabel("First team").fill("Blues");
    await make.getByLabel("Second team").fill("Whites");
    await make.getByRole("button", { name: "Make the teams" }).click();
    await expect(page.getByRole("group", { name: "Team Blues" })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("main")).toContainText("Not on a team yet:");
  });

  await test.step("put each player on a team, and name the captains", async () => {
    for (const p of PLAYERS) {
      const card = page.getByRole("group", { name: `Team ${p.team}` });
      await card.getByLabel("Add a player").selectOption({ label: `${p.name} · ${p.index}` });
      // The team's list row — not the captain picker, which names them too.
      await expect(card.getByRole("listitem").filter({ hasText: p.name })).toBeVisible({ timeout: 20_000 });
      // The card says it saved (the SaveState badge), not only that the row is drawn.
      await expect(card.getByText("Saved", { exact: true }), `${p.name} was not saved on ${p.team}`).toBeVisible({ timeout: 20_000 });
    }
    await expect(page.locator("main")).toContainText("Everybody entered is on a team.");
    await page.getByRole("group", { name: "Team Blues" }).getByLabel("Captain").selectOption({ label: "Ash Quayle" });
    // Ash's own row carries the Captain tag (the "Captain" label above it is always there, so it proves nothing).
    const blues = page.getByRole("group", { name: "Team Blues" });
    await expect(blues.getByRole("listitem").filter({ hasText: "Ash Quayle" }).getByText("Captain", { exact: true }), "Ash was not made captain").toBeVisible({ timeout: 20_000 });
    await expect(blues.getByText("Saved", { exact: true }), "the captain was not saved").toBeVisible({ timeout: 20_000 });
    // And the board says who leads them.
    await expect(page.getByRole("region", { name: "The cup" })).toContainText("Captain Ash Quayle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, "the Team cup screen scrolls sideways").toBeLessThanOrEqual(1);
  });

  await test.step("a refused rename says so on the card and never says Saved", async () => {
    const blues = page.getByRole("group", { name: "Team Blues" });
    await blues.getByLabel("Team name").fill("Whites");
    await blues.getByRole("button", { name: "Save name" }).click();
    // The refusal first, so the absence of Saved below is not a pass on nothing.
    await expect(blues.locator('p[role="alert"]').filter({ hasText: /already has that name/ }), "the refusal is not said on the card").toBeVisible({ timeout: 20_000 });
    // The press has settled when the button is pressable again; only then is "no Saved" a statement about the end.
    await expect(blues.getByRole("button", { name: "Save name" }), "the refused press never settled").toBeEnabled({ timeout: 20_000 });
    await expect(blues.getByText("Saved", { exact: true }), "a refused rename says Saved").toHaveCount(0);
    // A later press that works says Saved (the hook clears the refusal with the press).
    await blues.getByLabel("Team name").fill("Blue Birds");
    await blues.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("group", { name: "Team Blue Birds" }).getByText("Saved", { exact: true }), "a rename that worked did not say Saved").toBeVisible({ timeout: 20_000 });
    // Put back, so the steps below still find Team Blues.
    await page.getByRole("group", { name: "Team Blue Birds" }).getByLabel("Team name").fill("Blues");
    await page.getByRole("group", { name: "Team Blue Birds" }).getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("group", { name: "Team Blues" })).toBeVisible({ timeout: 20_000 });
  });

  await test.step("the guide counts the teams as done, and moves on to the money", async () => {
    await open(page, "/registration");
    const main = page.locator("main");
    await expect(main).toContainText("3 of 5 done");
    await expect(main).toContainText("DoneTeam cup");
  });

  await test.step("the dashboard is the cup, and says the next job is the first lineup", async () => {
    await open(page, "/dashboard");
    const main = page.locator("main");
    await expect(page.getByRole("region", { name: "The cup" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Set the lineup" })).toBeVisible();
    await expect(main).toContainText("Four-balls has no lineup yet");
    // None of the field's furniture a cup does not have.
    await expect(main).not.toContainText("Sides in");
    await expect(main).not.toContainText("flights");
    await expect(page.getByRole("link", { name: "Team cup" }).first()).toBeVisible();
  });

  await test.step("line up the four-balls and announce them", async () => {
    await open(page, "/cup", page.getByRole("region", { name: "Four-balls lineup" }).getByLabel("Blues player 1, Four-balls"));
    const card = page.getByRole("region", { name: "Four-balls lineup" });
    await card.getByLabel("Blues player 1, Four-balls").selectOption({ label: "Ash Quayle" });
    await card.getByLabel("Blues player 2, Four-balls").selectOption({ label: "Birch Quayle" });
    await card.getByLabel("Whites player 1, Four-balls").selectOption({ label: "Cedar Quayle" });
    await card.getByLabel("Whites player 2, Four-balls").selectOption({ label: "Damson Quayle" });
    await card.getByRole("button", { name: "Add match" }).click();
    await expect(card.getByRole("listitem", { name: "Ash Quayle & Birch Quayle v Cedar Quayle & Damson Quayle" })).toBeVisible({ timeout: 20_000 });
    // A player in a lineup stays on their team until that match goes.
    await expect(page.getByRole("group", { name: "Team Blues" }).getByText("In a lineup").first()).toBeVisible();

    // Drafted: the dashboard says it is waiting to be announced.
    await open(page, "/dashboard");
    await expect(page.locator("main")).toContainText("Four-balls lineup is ready to announce");

    await open(page, "/cup", page.getByRole("region", { name: "Four-balls lineup" }).getByRole("button", { name: "Announce lineup" }));
    const again = page.getByRole("region", { name: "Four-balls lineup" });
    await again.getByRole("button", { name: "Announce lineup" }).click();
    await again.getByRole("button", { name: "Announce to everyone" }).click();
    await expect(again.getByText("Announced", { exact: true })).toBeVisible({ timeout: 20_000 });

    // Announced: the next job is the next session's lineup.
    await open(page, "/dashboard");
    const main = page.locator("main");
    await expect(main).toContainText("Foursomes has no lineup yet");
    await expect(main).not.toContainText("Four-balls lineup is ready to announce");
  });

  expect(errors, "a screen threw").toEqual([]);
});

/**
 * @redesign: THE CUP'S POINTS TO WIN AND HOLDER, ON ROUNDS & FORMATS (R4d; the cup's settings are rounds-scope settings).
 * The organizer of a two-team cup sets points to win and the holder on the card above the rounds, is refused a figure that
 * is not whole or half beside Save, and after a reload sees what was kept, on Rounds and on the cup page's pointer.
 * The teams are read from the fixture (`flights`); one session, four players. A throwaway club, dropped in `finally`.
 * Service workers are not in play (no offline route). Memory: one page, about 150 MB.
 */
test.describe("@redesign the cup's settings on Rounds & formats", () => {
  test("points to win and the holder are set on the card, refused when not a half number, and kept", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-oc-redesign-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const { event, flights } = await makeEvent(club, "Autumn Cup", {
        // Still being set up: once launched the rounds scope is locked and the points are the committee's to correct.
        stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
        players: 4,
        flights: 2,
        event: { format: "match" },
      });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      await screen.open();
      const tile = screen.cupSettings();
      await expect(tile).toBeVisible();
      const points = tile.getByLabel("Points to win");
      const holder = tile.getByLabel(/^Holder/);
      const save = tile.getByRole("button", { name: "Save", exact: true });

      // A figure that is not a whole or half number is refused where Save was pressed, and nothing is kept.
      await points.fill("abc");
      await save.click();
      const refused = tile.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: "whole or half number" });
      await expect(refused, "a figure that is not a half number was not refused beside Save").toBeVisible();
      expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).cupPointsToWin).toBe(0);

      await points.fill("2.5");
      await holder.selectOption({ label: flights[1].name });
      await save.click();
      await expect
        .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).cupPointsToWin, { message: "the points to win were not stored" })
        .toBe(2.5);

      // After a reload the card says what was kept, and holds one tile only.
      await page.reload();
      await expect(screen.cupSettings()).toBeVisible();
      await expect(screen.cupSettings().getByLabel("Points to win"), "the points did not survive a reload").toHaveValue("2.5");
      await expect(screen.cupSettings().getByLabel(/^Holder/)).toHaveValue(flights[1].id);
      await expect(page.locator("#cup-target")).toHaveCount(1);

      // The cup page points here instead of drawing a second copy.
      await openScreen(page, "/cup");
      await expect(page.locator("[data-cup-settings-moved]")).toContainText("set on Rounds & formats");
      await expect(page.locator("#cup-target")).toHaveCount(0);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * @redesign: A CUP SESSION'S LINEUP, BUILT ON TEE TIMES & DRAW (R9c). Each session is a round of the cup, so its lineup is
 * the draw of that round: the organizer opens the session's own round, picks a player from each team (the two teams are the
 * fixture's two flights, read from it) and presses Add match, sees the match listed, and after a reload it is still there.
 * The Team cup page says where the lineups went and draws no second copy. One session, four players, a throwaway club
 * dropped in `finally`. One page, about 150 MB.
 */
test.describe("@redesign a cup session's lineup on Tee times & draw", () => {
  test("a match is added on the session's own round, kept after a reload, and the Team cup page draws no lineup", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-oc-redesign-lineup-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const { event, stages, players, flights } = await makeEvent(club, "Autumn Cup", {
        stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
        players: 4,
        flights: 2,
        event: { format: "match" },
      });
      await signIn(context, baseURL!, club, event.id);
      const matches = () => prisma.match.count({ where: { eventId: event.id, stageId: stages[0].id } });
      expect(await matches(), "CONTROL: the session already has a match").toBe(0);

      // One player from each team: the first of the first flight against the first of the second (read from the fixture).
      const [a, b] = [players[0], players[2]];
      const screen = new TeeTimesPage(page);
      await screen.open(stages[0].id);
      const lineup = (await screen.openSection("draw")).getByRole("region", { name: /lineup$/ });
      await expect(lineup, "the session's lineup is not in the draw section").toBeVisible();
      await lineup.getByLabel(new RegExp(`^${flights[0].name} player 1`)).selectOption({ label: a.name });
      await lineup.getByLabel(new RegExp(`^${flights[1].name} player 1`)).selectOption({ label: b.name });
      await lineup.getByRole("button", { name: "Add match", exact: true }).click();
      await expect.poll(matches, { message: "the match was not added to the session" }).toBe(1);

      await expect(lineup.getByRole("listitem", { name: `${a.name} v ${b.name}` }), "the lineup does not hold the match before the reload").toBeVisible();
      await page.reload();
      const after = (await screen.openSection("draw")).getByRole("region", { name: /lineup$/ });
      await expect(after.getByRole("listitem", { name: `${a.name} v ${b.name}` }), "after a reload the lineup does not hold the match").toBeVisible();

      // The Team cup page points here instead of drawing a second lineup.
      await openScreen(page, "/cup");
      await expect(page.locator("[data-cup-lineup-moved]")).toContainText("Tee times & draw");
      await expect(page.getByRole("region", { name: /lineup$/ }), "the Team cup page still draws the lineup").toHaveCount(0);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * @redesign: A LAUNCHED CUP'S SETTINGS ON ROUNDS & FORMATS ARE SHUT, AND THE SCREEN SAYS WHY BESIDE SAVE (R4d; QA gate 1 of #1221,
 * item 1). Points to win and the holder are the rounds scope's, shut from launch. On the old screen that was walked on the cup
 * page (`team-cup.spec.ts`, "a launched cup's points and holder are shut"); once Rounds & formats is shown the cup page draws no
 * tile, so this is the same walk on the screen that now holds it. The CONTROL comes first, on the same cup: before launch Save is
 * open, carries no reason, and keeps a figure. Then the cup goes live, the organizer looks again, and Save is greyed with the
 * machine's words in the same form and on screen; a figure typed in the box is not kept, said after a reload.
 * A throwaway club, dropped in `finally`. One page, about 150 MB.
 */
test.describe("@redesign a launched cup's settings on Rounds & formats", () => {
  test("Save is open and keeps a figure before launch, then is greyed with the lock's reason once the cup is live", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-oc-launched-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Autumn Cup", {
        stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
        players: 4,
        flights: 2,
        event: { format: "match" },
      });
      await signIn(context, baseURL!, club, event.id);
      const screen = new RoundsScreen(page);
      const stored = async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).cupPointsToWin;

      // CONTROL: not yet launched, Save is open, no reason is drawn, and a figure is kept.
      await screen.open();
      const tile = () => screen.cupSettings();
      const save = () => tile().getByRole("button", { name: "Save", exact: true });
      await expect(tile()).toBeVisible();
      await expect(save(), "CONTROL: a cup not yet launched has a shut Save").toBeEnabled();
      await expect(tile().locator("#cup-settings-why"), "CONTROL: a cup not yet launched says it is locked").toHaveCount(0);
      await tile().getByLabel("Points to win").fill("3");
      await save().click();
      await expect.poll(stored, { message: "CONTROL: the figure was not kept before launch" }).toBe(3);

      // Launch it, and look again: the same screen, now shut.
      await prisma.event.update({ where: { id: event.id }, data: { status: "live" } });
      await page.reload();
      await expect(tile()).toBeVisible();
      await expect(save(), "a launched cup's Save is not greyed").toBeDisabled();
      // The person scrolls to the Save they cannot press; the reason must then be in view WITH it.
      await save().scrollIntoViewIfNeeded();
      const why = tile().locator("#cup-settings-why");
      await expect(why).toContainText("Locked because the tournament is live.");
      await expect(why, "the reason is not on screen beside the shut Save").toBeInViewport();
      await expect(save()).toHaveAccessibleDescription(/Locked because/);
      // What was kept before launch is what the box still says.
      await expect(tile().getByLabel("Points to win")).toHaveValue("3");

      // A figure typed into the box cannot be pressed in, and is not there after a reload.
      await tile().getByLabel("Points to win").fill("5");
      await expect(save(), "typing re-opened a shut Save").toBeDisabled();
      await page.reload();
      await expect(tile().getByLabel("Points to win"), "a figure typed at a shut Save was kept").toHaveValue("3");
      expect(await stored(), "the rounds lock let a figure through").toBe(3);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * @redesign: THE CUP'S BOARD SAYS WHAT ROUNDS SAVED (R4d; QA gate 1 of #1221, item 3 — "the step after the save"). Points to win is
 * not a note: it is how the cup is decided, and the board reads it. A cup with one announced match, nothing played, reads
 * "more than half" of the one point on offer, which is 1 (`pointsToWin`, domain/cup.ts: half the points plus a half): "1 to win ·
 * Flight A need 1, Flight B need 1." The organizer saves 2½ on Rounds, goes to the Team cup screen, and the board says "2½ to win ·
 * Flight A need 2½, Flight B need 2½." (2½ is Rules-free arithmetic: the target less the points each side has, which is none.)
 * Read again after a reload, so the board is not a copy the press left on screen. The CONTROL is the first read. A throwaway club,
 * dropped in `finally`; set-up by Prisma is the announced lineup (the press is the thing under test).
 */
test.describe("@redesign the cup's board says what Rounds saved", () => {
  test("the target saved on Rounds is the target the Team cup board names, after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-oc-board-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const { event, stages, players } = await makeEvent(club, "Autumn Cup", {
        stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
        players: 4,
        flights: 2,
        event: { format: "match" },
      });
      // Set-up: the session's lineup announced, with one match between the first player of each flight, not yet played.
      await prisma.stage.update({ where: { id: stages[0].id }, data: { lineupPublished: true } });
      const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: stages[0].id, isCarrier: true, name: "Match Play — cup session", position: 10 } });
      await prisma.match.create({
        data: { eventId: event.id, stageId: stages[0].id, groupId: carrier.id, round: 1, playerAId: players[0].id, playerBId: players[2].id, teamAId: "", teamBId: "", holes: "[]" },
      });
      await signIn(context, baseURL!, club, event.id);

      // CONTROL: before any target is saved the board names "more than half" of the one point on offer.
      await openScreen(page, "/cup");
      const board = () => page.getByRole("region", { name: "The cup" });
      await expect(board()).toContainText("1 to win · Flight A need 1, Flight B need 1.");
      await expect(board(), "CONTROL: the board already names 2½").not.toContainText("2½ to win");

      // The press, on Rounds.
      const screen = new RoundsScreen(page);
      await screen.open();
      await screen.cupSettings().getByLabel("Points to win").fill("2.5");
      await screen.cupSettings().getByRole("button", { name: "Save", exact: true }).click();
      await expect
        .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).cupPointsToWin, { message: "the points to win were not stored" })
        .toBe(2.5);

      // The step after: the Team cup board, on a fresh load and again after a reload.
      await openScreen(page, "/cup");
      await expect(board()).toContainText("2½ to win · Flight A need 2½, Flight B need 2½.");
      await page.reload();
      await expect(board(), "after a reload the board has forgotten what Rounds saved").toContainText("2½ to win · Flight A need 2½, Flight B need 2½.");
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

/**
 * A CASUAL-SHAPED EVENT THAT HOLDS A CUP SESSION STILL HAS A HOME FOR THE CUP'S SETTINGS (QA gate 1 of #1221, item 4; low). Rounds &
 * formats draws the cup's tile for the `teamCup` family only, and `shape: "match"` is the family `casual` before it is anything else
 * (`tournamentFamily`); the cup page says "set on Rounds & formats" whenever Rounds is shown. The Principal Engineer called such an
 * event not a real state, so this stays a plain test, not a `@redesign` block: it reads, and holds ONE invariant against the state
 * ever becoming real, "wherever the cup page points to Rounds for the settings, Rounds draws them". A press is not the point; the
 * CONTROL is that Rounds drew its screen at all. The fixture is a casual-shaped event with a Team Session and two flights.
 */
test("wherever the cup page says the cup's settings are on Rounds, a casual-shaped cup's Rounds draws them", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-oc-casual-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const { event } = await makeEvent(club, "Casual Cup", {
      stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
      players: 4,
      flights: 2,
      event: { shape: "match", format: "match" },
    });
    await signIn(context, baseURL!, club, event.id);
    const screen = new RoundsScreen(page);
    await screen.open();
    await expect(page.locator("[data-rounds-screen]"), "CONTROL: Rounds did not draw its screen").toBeVisible();
    const tileOnRounds = await screen.cupSettings().count();

    await openScreen(page, "/cup");
    const pointsAtRounds = await page.locator("[data-cup-settings-moved]").count();
    const tileOnCup = await page.locator("#cup-target").count();
    // Neither room is the failure: the cup page points away and Rounds draws nothing, or neither draws the box.
    expect(
      pointsAtRounds === 0 || tileOnRounds > 0,
      `the cup page sends the settings to Rounds (${pointsAtRounds} pointer), which draws ${tileOnRounds} of them: the settings have no home`,
    ).toBe(true);
    expect(tileOnRounds + tileOnCup, "a casual-shaped cup's points to win can be set nowhere").toBeGreaterThan(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
