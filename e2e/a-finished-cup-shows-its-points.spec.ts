import { createHmac } from "node:crypto";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { makeClub as fixtureClub, makeEvent as fixtureEvent, dropClub as fixtureDrop, signIn as fixtureSignIn, signInWith as fixtureSignInWith, memberSession as fixtureMember } from "./rounds-fixture";
import { consoleUrl } from "../src/lib/console-url";
import { LeaderboardPage, openMenu } from "./console/leaderboard";

/**
 * A FINISHED TEAM CUP SHOWS ITS POINTS, NEVER ZEROS — AND EVERY READER NAMES THE
 * SAME WINNER (#967; master backlog A07).
 *
 * The top-priority bug: a completed cup printed its whole field at P0 W0 ½0 L0
 * under "Final standings" on /reports, the honours board said nobody could be
 * named, and the season scored nobody — all three asked the round-robin
 * standings, which hold nothing for a cup. As the secretary meets it, on a cup
 * of four singles that Oakmere won 3–1, in a season:
 *
 *   /reports      "Final result": Oakmere 3, won the cup; Elmbridge 1; the note
 *                 "Oakmere won the cup 3–1"; no P0/W0 standings row
 *   /series       the season table: Oakmere's four level FIRST on the same
 *                 points, Elmbridge's four level below them (fifth)
 *                 the honours board offers "Won by Oakmere 3–1"; "Put on the
 *                 board" records that line, and the stored row carries NO id in
 *                 `playerId` — a team is not a player (2026-11-02)
 *
 * The cup is seeded as Score entry leaves it — the lineup announced, each match's
 * holes tapped and confirmed, the tournament completed — under a zz- mark,
 * invented names, `@example.invalid`, deleted in the finally. The same cup PLAYED
 * through the actions (addCupMatch, saveMatchHoles, confirmMatches,
 * setEventStatus) is `a-team-cup-has-one-result.audit.test.ts`.
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
/** Won 3&2 by the A side, or by the B side. */
const card = (w: "A" | "B") => JSON.stringify([...Array(3).fill(w), ...Array(13).fill("H"), null, null]);

test("a completed team cup: the report, the season and the honours board name the same team and score", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const size = testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase();
  const email = `zz-cuppoints-${size}@example.invalid`;
  const cupName = `zz-cuppoints Autumn Cup ${size}`;
  const ids = { user: "", org: "" };
  const errors: string[] = [];
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  try {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.organization.deleteMany({ where: { name: `zz-cuppoints club ${size}` } });
    const user = await prisma.user.create({ data: { email, name: "Zz Cup Secretary", password: "x:unusable", emailVerifiedAt: new Date() } });
    ids.user = user.id;
    const org = await prisma.organization.create({
      data: {
        name: `zz-cuppoints club ${size}`, kind: "club", timeZone: "Europe/London", locale: "en-GB",
        // A plan with the honours board and the season table on it.
        subscription: { create: { plan: "club", planTermsApply: true } },
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
    ids.org = org.id;
    const season = await prisma.series.create({ data: { organizationId: org.id, name: `zz-cuppoints season ${size}` } });
    const event = await prisma.event.create({
      data: {
        organizationId: org.id, seriesId: season.id, name: cupName, status: "completed", format: "match", shape: "single",
        dates: "October 2026", course: "Home", city: "", address: "", regDeadline: "", shareToken: `zz-cuppoints-${size}-${Date.now()}`,
        completedAt: new Date(),
      },
    });
    const oak = await prisma.group.create({ data: { eventId: event.id, name: "Oakmere", position: 0 } });
    const elm = await prisma.group.create({ data: { eventId: event.id, name: "Elmbridge", position: 1 } });
    const singles = await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Team Session", format: "Match Play", holes: 18, description: "Singles", lineupPublished: true },
    });
    const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: singles.id, isCarrier: true, name: "Match Play — cup session", position: 10 } });
    const first = ["Ailsa", "Bram", "Cora", "Dev"];
    // Oakmere win three, Elmbridge one: 3–1.
    const results: Array<"A" | "B"> = ["A", "A", "A", "B"];
    let seed = 0;
    /** A roster member behind each entry, so the season can follow them. */
    const entrant = async (name: string, mail: string, groupId: string) => {
      const member = await prisma.member.create({ data: { organizationId: org.id, name, email: mail } });
      return prisma.player.create({
        data: { eventId: event.id, name, email: mail, handicap: 10, seed: ++seed, status: "confirmed", groupId, memberId: member.id },
      });
    };
    for (const [i, f] of first.entries()) {
      const o = await entrant(`${f} Oak`, `zz-cuppoints-${size}-o${i}@example.invalid`, oak.id);
      const e = await entrant(`${f} Elm`, `zz-cuppoints-${size}-e${i}@example.invalid`, elm.id);
      await prisma.match.create({
        data: { eventId: event.id, stageId: singles.id, groupId: carrier.id, round: i + 1, playerAId: o.id, playerBId: e.id, teamAId: "", teamBId: "", holes: card(results[i]), scoreStatus: "confirmed" },
      });
    }
    await prisma.account.create({ data: { eventId: event.id, email, name: "Zz Cup Secretary", role: "admin" } });
    await ctx.addCookies([
      { name: "ng_session", value: sign(signedInNow(user.id)), url: baseURL! },
      { name: "ng_active_event", value: sign(event.id), url: baseURL! },
    ]);

    const page = await ctx.newPage();
    watchPageErrors(page, errors);

    // 1. The report: the cup's own result, final.
    await page.goto(`/reports?bust=${Date.now()}`);
    const sheet = page.locator(".print-card");
    await expect(sheet, "the report sheet did not load").toContainText("Final result", { timeout: 30_000 });
    await expect(sheet).toContainText("Oakmere won the cup 3–1");
    const row = (team: string) => sheet.locator("tr", { hasText: team });
    await expect(row("Oakmere")).toContainText("won the cup");
    await expect(row("Oakmere").locator("td").last()).toHaveText("3");
    await expect(row("Elmbridge").locator("td").last()).toHaveText("1");
    // Never the round-robin's empty table: no player at P0 W0, no "Final standings".
    await expect(sheet).not.toContainText("Final standings");
    await expect(sheet.getByText("Ailsa Oak")).toHaveCount(0);

    // 2. The season: the winning team's four level first, the other four level below.
    await page.goto(`/series?id=${season.id}&bust=${Date.now()}`);
    const seasonRow = (name: string) => page.locator("tbody tr", { has: page.locator("td", { hasText: new RegExp(`^${name}$`) }) });
    await expect(seasonRow("Ailsa Oak"), "the season table did not load").toBeVisible({ timeout: 30_000 });
    const pointsOf = async (name: string) => Number(await seasonRow(name).locator("td").nth(3).innerText());
    const placeOf = async (name: string) => (await seasonRow(name).locator("td").first().innerText()).trim();
    const oakPoints = new Set<number>();
    const elmPoints = new Set<number>();
    for (const f of first) {
      // Four share first, so the next place is fifth — never 2nd.
      expect(await placeOf(`${f} Oak`), `${f} Oak's place in the season`).toBe("1");
      expect(await placeOf(`${f} Elm`), `${f} Elm's place in the season`).toBe("5");
      oakPoints.add(await pointsOf(`${f} Oak`));
      elmPoints.add(await pointsOf(`${f} Elm`));
    }
    expect(oakPoints.size, "Oakmere's players level on points").toBe(1);
    expect(elmPoints.size, "Elmbridge's players level on points").toBe(1);
    expect([...oakPoints][0]).toBeGreaterThan([...elmPoints][0]);

    // 3. The honours board, on the same screen: the champion is the team, with the score.
    const pending = page.locator("div", { hasText: cupName }).filter({ has: page.getByRole("button", { name: /Put on the board/ }) }).last();
    await expect(pending.getByText("Won by")).toBeVisible();
    await expect(pending.locator("b", { hasText: "Oakmere 3–1" })).toBeVisible();
    await expect(page.getByText("Nobody has a place on Results")).toHaveCount(0);
    // Confirmed, it is the board's line in the same words.
    await pending.getByRole("button", { name: /Put on the board/ }).click();
    await expect(page.getByRole("button", { name: /Put on the board/ }), "the cup left the waiting list").toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator("b", { hasText: "Oakmere 3–1" }).first()).toBeVisible();
    await expect(page.getByText(/confirmed by Zz Cup Secretary/).first()).toBeVisible();
    // And the record: one line, the team's words, NO flight id in playerId.
    const lines = await prisma.honoursEntry.findMany({ where: { eventId: event.id } });
    expect(lines.map((l) => ({ championName: l.championName, playerId: l.playerId }))).toEqual([{ championName: "Oakmere 3–1", playerId: "" }]);
    expect(errors).toEqual([]);
  } finally {
    await ctx.close().catch(() => {});
    if (ids.org) {
      await prisma.honoursEntry.deleteMany({ where: { organizationId: ids.org } });
      await prisma.event.deleteMany({ where: { organizationId: ids.org } });
      await prisma.series.deleteMany({ where: { organizationId: ids.org } });
      await prisma.member.deleteMany({ where: { organizationId: ids.org } });
      await prisma.organization.deleteMany({ where: { id: ids.org } });
    }
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    await prisma.$disconnect();
  }
});

/**
 * A COMPLETED CUP KEEPS ITS POINTS (B56). Once the committee completes the cup its result is final (Rule 20.2e), so a point
 * outside the matches can no longer be awarded: `awardCupPoint` asks the cup scope completion-only. The secretary's Team
 * cup screen was drawn while the cup was live; the cup is completed elsewhere (Prisma, as the dashboard's Complete would
 * leave it); she then awards the point from the screen she has. The refusal is said in the point's own row, in the
 * machine's words with Reopen, nothing is written, and the screen catches up: the award radios are greyed with the reason
 * beside them, and Add point is gone.
 *
 * The teams are the fixture's two flights, read from the fixture. A throwaway club, dropped in `finally`. Saves through the
 * app, so the service worker is blocked. One browser context, about 150 MB.
 */
test("a cup completed while its screen is open refuses an award where it was pressed, writes nothing, and shuts its points", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const mark = `zz-cup-done-${testInfo.project.name}`;
  const club = await fixtureClub(mark);
  const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const { event, flights } = await fixtureEvent(club, "Spring Cup", {
      status: "live",
      stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
      players: 4,
      flights: 2,
      event: { format: "match" },
    });
    // Set-up: a point outside the matches, still to be decided.
    const point = await prisma.cupPoint.create({ data: { eventId: event.id, label: "Team net total", points: 1, position: 0 } });
    const winner = flights[0].name;

    await fixtureSignIn(secretary, baseURL!, club, event.id);
    const page = await secretary.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(consoleUrl("/cup", "build"));
    const other = page.getByRole("region", { name: "Other points" });
    const row = other.getByRole("listitem").filter({ hasText: "Team net total" });
    const award = row.getByRole("radiogroup", { name: "Who has Team net total" });
    await expect(award.getByRole("radio", { name: winner }), "the live cup's award is not offered").toBeEnabled({ timeout: 30_000 });

    // The committee completes the cup elsewhere; this screen was drawn before it.
    await prisma.event.update({ where: { id: event.id }, data: { status: "completed", completedAt: new Date() } });
    await award.getByText(winner, { exact: true }).click();

    // Refused where the press was, in the machine's words, with the way out.
    await expect(row.locator('p[role="alert"]'), "the award was not refused in its own row").toHaveText(
      "Locked because the tournament is completed. Reopen it on the dashboard to award a point.",
      { timeout: 30_000 },
    );
    expect((await prisma.cupPoint.findUniqueOrThrow({ where: { id: point.id } })).groupId, "a completed cup's point was awarded").toBe("");

    // The screen caught up: the radios are greyed with the reason beside them, and no point can be added.
    await expect(award.getByRole("radio", { name: winner })).toBeDisabled({ timeout: 30_000 });
    await expect(other.locator("#cup-points-why")).toContainText("Locked because the tournament is completed.");
    await expect(other.getByRole("button", { name: "Add point" })).toHaveCount(0);
  } finally {
    await secretary.close();
    await fixtureDrop(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * @redesign: THE CUP AS THE LEADERBOARD'S OWN BOARD (R11). A team cup's default board IS the cup, so it has no tab of its own:
 * `?view=cup` draws the cup. The secretary adds a point outside the matches on the Team cup screen, where it is entered, then
 * reads it on the board; staff are offered the Print kit under the score and a player is not. On a blind event the player has
 * no Leaderboard, and the cup's own screen is where they still read it (asserted at the address the press was made at).
 *
 * The teams are the fixture's two flights, one session with one decided match (set-up by Prisma; the point is the thing
 * pressed). A throwaway club, dropped in `finally`. Saves through the app, so the service worker is blocked. Two browser
 * contexts, about 250 MB.
 */
test.describe("@redesign the cup on the leaderboard", () => {
  test("a point added on the Team cup screen is read on the board's cup view; staff are offered Print, a player is not, and a blind event keeps the cup on its own screen", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-cup-board-${testInfo.project.name}`;
    const club = await fixtureClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const member = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages, players } = await fixtureEvent(club, "Autumn Cup", {
        status: "live",
        stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
        players: 4,
        flights: 2,
        event: { format: "match", leaderboardVisibility: "public" },
      });
      // Set-up: the session's lineup announced, with one decided match (the first of each flight, read from the fixture).
      await prisma.stage.update({ where: { id: stages[0].id }, data: { lineupPublished: true } });
      const carrier = await prisma.group.create({ data: { eventId: event.id, stageId: stages[0].id, isCarrier: true, name: "Match Play — cup session", position: 10 } });
      await prisma.match.create({
        data: { eventId: event.id, stageId: stages[0].id, groupId: carrier.id, round: 1, playerAId: players[0].id, playerBId: players[2].id, teamAId: "", teamBId: "", holes: card("A"), scoreStatus: "confirmed" },
      });

      await fixtureSignIn(secretary, baseURL!, club, event.id);
      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");

      // 1. Where it is entered: a point outside the matches, on the Team cup screen.
      await page.goto(consoleUrl("/cup", "build"));
      const other = page.getByRole("region", { name: "Other points" });
      await other.getByLabel("Add a point").fill("Team net total");
      await other.getByLabel("Worth").fill("1");
      await other.getByRole("button", { name: "Add point" }).click();
      await expect(other.getByText("Team net total · 1 point")).toBeVisible({ timeout: 20_000 });

      // 2. The board, on a fresh load: the cup is the default board, so there are no tabs, and the point is on it.
      const board = new LeaderboardPage(page);
      await board.open("cup");
      await expect(board.tabs(), "a team cup drew tabs for its own board").toHaveCount(0);
      const cup = board.region().getByRole("region", { name: "The cup" });
      await expect(cup.getByRole("list", { name: "Other points" })).toContainText("Team net total");
      await expect(board.region().getByRole("link", { name: /^(The report so far|Final report)$/ })).toBeVisible();
      await expect(board.region().getByRole("link", { name: "Print…" }), "staff are not offered the cup's print kit").toBeVisible();

      // AT 320px: the cup view does not scroll the page sideways and the report and print links are inside the viewport.
      await board.expectFitsAt320("the board's cup view", [
        board.region().getByRole("link", { name: /^(The report so far|Final report)$/ }),
        board.region().getByRole("link", { name: "Print…" }),
      ]);

      // 3. A player reads the same cup, without the print kit.
      const { session } = await fixtureMember(event.id, `${mark}-p0@example.invalid`, players[0].name);
      await fixtureSignInWith(member, baseURL!, session, event.id);
      const phone = await member.newPage();
      watchPageErrors(phone, errors, "player");
      const theirs = new LeaderboardPage(phone);
      await theirs.open("cup");
      await expect(theirs.region().getByRole("region", { name: "The cup" }).getByRole("list", { name: "Other points" })).toContainText("Team net total");
      await expect(theirs.region().getByRole("link", { name: "Print…" })).toHaveCount(0);
      // Their menu has no Team cup door of its own while the board is open to them: the door is retired into Leaderboard
      // (`nav-lifecycle.test.ts`, "a board kept from players is in nobody's menu but the staff's"), and a cup's default board IS the cup.
      // The menu's links keep the `stepper=1` preview only, so the door is read, not pressed.
      const theirMenu = await openMenu(phone);
      await expect(theirMenu.getByRole("link", { name: "Team cup", exact: true }), "a player's menu still lists a Team cup door beside the board").toHaveCount(0);
      await expect(theirMenu.getByRole("link", { name: "Leaderboard", exact: true }), "a player's Leaderboard door is not in the menu").toHaveAttribute("href", /^\/leaderboard/);

      // 4. The board is kept from players: the cup's own screen IS its standings, so it is kept with it, and no menu offers either.
      await prisma.event.update({ where: { id: event.id }, data: { leaderboardVisibility: "staff" } });
      await phone.goto(consoleUrl("/leaderboard?view=cup", "build"));
      await expect(phone, "a player was shown a board kept from players").not.toHaveURL(/\/leaderboard/);
      await phone.goto(consoleUrl("/cup", "build"));
      await expect(phone, "a player was shown the cup's score while the board is kept from players").not.toHaveURL(/\/cup/);
      const keptMenu = await openMenu(phone);
      await expect(keptMenu.getByRole("link", { name: "Score entry", exact: true }), "the player's menu did not draw").toBeVisible();
      await expect(keptMenu.getByRole("link", { name: "Team cup", exact: true }), "a menu offers a cup its player may not read").toHaveCount(0);
      await expect(keptMenu.getByRole("link", { name: "Leaderboard", exact: true })).toHaveCount(0);
      // CONTROL: the secretary reads it still.
      await page.goto(consoleUrl("/cup", "build"));
      await expect(page.getByRole("region", { name: "Other points" }), "the cup was kept from its own staff").toContainText("Team net total");
    } finally {
      await secretary.close();
      await member.close();
      await fixtureDrop(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
