import { createHmac } from "node:crypto";
import { test, expect } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { consoleUrl } from "../src/lib/console-url";
import { phoneFoot, tabTo } from "./console/menu";
import { RoundsScreen } from "./console/rounds";
import { HomeScreen } from "./console/home";
import { statusCard } from "./end-early";
import { makeClub, dropClub, makeEvent, signIn, signInWith, sessionOf, addDays, dayIn } from "./rounds-fixture";
import { live } from "./live";

/**
 * LAUNCH READS SETUP (gap G3, 2026-10-31), as the organizer meets it.
 *
 * A scramble ready to launch, with four players entered and no sides made. Until this
 * day Launch went through over it. Now, on the dashboard:
 *
 *   - Publish to players is disabled, and the reason is said in place, naming Teams & pairs;
 *   - nothing changes in the database;
 *   - once the sides are made, Launch opens its dialog, which lists FIRST what is still
 *     open (no name, no flights, no money answer, no tee sheet) with the rail's own count;
 *     two as rows with a link each, and the other two named inline on the third row, each
 *     its own link to its own screen — never a catch-all — and the same press launches.
 *
 * Marked zz-, one club per screen size, deleted afterwards. WHAT IT CANNOT SEE: the cup
 * and round-robin refusals (held by `launch-check.test.ts`), and a page left open while
 * the sides are removed, which the action refuses in the same words
 * (`launch-reads-setup.audit.test.ts`).
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;
const PARS = new Array(18).fill(4);
const NO_SIDES = "This tournament is played in sides and none are made yet, so its team rounds cannot be scored.";

test("launch is refused in place for a scramble with no sides, and warns about the rest once it can go", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const size = testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase();
  const email = `zz-launchsetup-${size}@example.invalid`;
  const ids = { user: "", org: "", event: "" };
  const players: string[] = [];
  const errors: string[] = [];
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const status = async () => (await prisma.event.findUniqueOrThrow({ where: { id: ids.event } })).status;
  try {
    await prisma.user.deleteMany({ where: { email } });
    await prisma.organization.deleteMany({ where: { name: `zz-launchsetup club ${size}` } });
    const user = await prisma.user.create({ data: { email, name: "Zz Launch Organizer", password: "x:unusable", emailVerifiedAt: new Date() } });
    ids.user = user.id;
    const org = await prisma.organization.create({
      data: {
        name: `zz-launchsetup club ${size}`, kind: "club", timeZone: "America/New_York", locale: "en-US",
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
    ids.org = org.id;
    const event = await prisma.event.create({
      data: {
        // "New Tournament" is the placeholder a blank name falls back to: not named yet,
        // which makes the fourth warning, so the dialog folds its third row.
        organizationId: org.id, name: "New Tournament", dates: "Nov 14–15", course: "Home", city: "", address: "", regDeadline: "",
        status: "draft", shareToken: `zz-launchsetup-${size}-${Date.now()}`,
        customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        customYards: JSON.stringify(new Array(18).fill(400)),
      },
    });
    ids.event = event.id;
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Scramble", holes: 18, scoringBasis: "gross" } });
    for (const [i, name] of ["Wren Halloway", "Ostin Pell", "Marla Quince", "Teo Varga"].entries()) {
      const p = await prisma.player.create({
        data: { eventId: event.id, name, email: `zz-launchsetup-${i}-${size}@example.invalid`, handicap: 10, seed: i + 1, status: "confirmed" },
      });
      players.push(p.id);
    }
    await prisma.account.create({ data: { eventId: event.id, email, name: "Zz Launch Organizer", role: "admin" } });
    await ctx.addCookies([
      { name: "ng_session", value: sign(signedInNow(user.id)), url: baseURL! },
      { name: "ng_active_event", value: sign(event.id), url: baseURL! },
    ]);

    const page = await ctx.newPage();
    watchPageErrors(page, errors);
    await page.goto(`/dashboard?bust=${Date.now()}`);

    // Refused in place: the button is disabled, and the reason names the screen.
    const launch = page.getByRole("button", { name: "Publish to players" }).first();
    await expect(launch, "Publish to players is not offered").toBeVisible({ timeout: 30_000 });
    await expect(launch, "Launch went through over a scramble with no sides").toBeDisabled();
    // The reason under the button, ending in the way out (`RefusedAction`, state machine PR 3).
    await expect(launch).toHaveAttribute("aria-disabled", "true");
    const reason = page.locator(`#${await launch.getAttribute("aria-describedby")}`);
    await expect(reason).toContainText(`${NO_SIDES} Make the sides on Teams & pairs, then publish.`);
    await expect(reason.getByRole("link", { name: "Open Teams & pairs" })).toHaveAttribute("href", "/teams");
    expect(await status(), "refusing changed the tournament").toBe("draft");

    // The sides are made: Launch opens, and the dialog lists what is still open, first.
    for (const [i, pair] of [players.slice(0, 2), players.slice(2)].entries()) {
      await prisma.team.create({ data: { eventId: event.id, name: `zz Side ${i + 1}`, members: { create: pair.map((playerId) => ({ playerId })) } } });
    }
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(launch).toBeEnabled({ timeout: 30_000 });
    await live(launch, "Publish to players");
    await launch.click();
    const dialog = page.getByRole("dialog");
    const open = dialog.getByRole("region", { name: "Still open" });
    await expect(open).toBeVisible({ timeout: 15_000 });
    await expect(open).toContainText(/\d of \d setup steps still open — you can publish without them\./);
    await expect(open).toContainText("There are no flights, so the whole field plays as one division.");
    await expect(open.getByRole("link", { name: "Make flights on Flights" })).toHaveAttribute("href", "/grouping");
    // Flights are structural: once live they change only through a committee correction (state machine PR 5b retired Unlock).
    await expect(open).toContainText("Make flights on Flights — after publishing, this needs a committee correction first.");
    await expect(open, "the launch check still names the retired Unlock").not.toContainText("Unlock");
    await expect(open.getByRole("link", { name: "Give it one on Event details" })).toHaveAttribute("href", "/event");
    // Four warnings, three rows: the third names the other two inline, each its own link.
    await expect(open.locator("li")).toHaveCount(3);
    const also = open.locator("li").nth(2);
    await expect(also).toContainText("Also open:");
    await expect(also.getByRole("link", { name: "Prizes & side games" })).toHaveAttribute("href", "/prizes");
    await expect(also.getByRole("link", { name: "Tee times & draw" })).toHaveAttribute("href", "/foursomes");
    await expect(also.getByRole("link"), "the folded row carries a link that is not its own screen").toHaveCount(2);
    await expect(open, "a catch-all row came back").not.toContainText("more");
    // First in the dialog: above the summary.
    const [openTop, summaryTop] = await Promise.all([
      open.evaluate((el) => el.getBoundingClientRect().top),
      dialog.getByText("Registered players").evaluate((el) => el.getBoundingClientRect().top),
    ]);
    expect(openTop, "the warnings are not first in the dialog").toBeLessThan(summaryTop);

    await dialog.getByRole("button", { name: "Publish to players" }).click();
    await expect.poll(status, { timeout: 20_000, message: "the same press did not launch it" }).toBe("live");
    expect(errors).toEqual([]);
  } finally {
    await ctx.close().catch(() => {});
    if (ids.org) await prisma.organization.deleteMany({ where: { id: ids.org } });
    if (ids.event) await prisma.event.deleteMany({ where: { id: ids.event } });
    if (ids.user) await prisma.user.deleteMany({ where: { id: ids.user } });
    await prisma.$disconnect();
  }
});

/**
 * @redesign LAUNCH FROM THE SHELL (R10b; Q2, the Tournament Director).
 *
 * While Home is shown, Launch is pressed from the stepper's area on EVERY set-up screen, not only the dashboard, and the
 * dashboard's status card draws none: one Launch per page. Walked as the secretary does it, in a build preview:
 *
 *   1. on Rounds & formats, whose own foot says what is next, is sent to Home to publish; on Entries, presses Launch; the dialog says three things under their own headings (what becomes fixed, what
 *      players see the moment it is pressed, what is not done yet and not stopping her), confirms, and after a reload is still
 *      on Entries with the stepper saying Live, and the dashboard's card draws no Launch;
 *   2. an event nobody has entered: Launch is refused under the button, in the machine's words, and its way out opens the screen
 *      that puts it right;
 *   3. an assistant is drawn no Launch at all.
 *
 * Read from the fixture, never assumed: the board's visibility (the event's own stored value), the flight the dialog says is
 * still open (the fixture makes none), and the club's day. One club per case, marked zz-r10b, dropped afterwards, `@example.invalid`
 * addresses and invented names. Service workers blocked. Memory: one browser context and one page, about 150 MB.
 */
const R10B = "zz-r10b-launch";
const SOON = addDays(dayIn(""), 2);
const LATER = addDays(dayIn(""), 5);
const END = addDays(dayIn(""), 20);

test.describe("@redesign Launch from the shell", () => {
  test.afterAll(async () => {
    await dropClub(R10B);
    await dropClub(`${R10B}-empty`);
  });

  /** One draft tournament ready to launch: four entered, a tee sheet saved and money answered, so only flights are still open. */
  async function readyEvent(mark: string, name: string, players: number) {
    const club = await makeClub(mark);
    const made = await makeEvent(club, name, {
      status: "draft",
      stages: [{ scoringBasis: "net", playedOn: LATER }],
      players,
      event: { dates: "Soon", startOn: SOON, endOn: END, moneyMode: "none" },
    });
    // Everybody entered is in the one group: a sheet that leaves anybody out is not published by the press.
    await prisma.stage.updateMany({
      where: { eventId: made.event.id },
      data: { teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "08:00", playerIds: made.players.map((p) => p.id) }] }) },
    });
    return { club, event: made.event };
  }

  test("the secretary presses Launch on Entries, reads the three lists, confirms, and is still there after a reload", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const { club, event } = await readyEvent(R10B, "Spring Medal", 4);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const errors: string[] = [];
    try {
      await signIn(context, baseURL!, club, event.id);
      const page = await context.newPage();
      watchPageErrors(page, errors);
      const home = new HomeScreen(page);
      const status = async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status;
      const visibility = (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).leaderboardVisibility;

      // One Launch per page: on the dashboard it is in the shell, and the status card draws none.
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(home.launchButton(), "the shell draws no Launch on the dashboard").toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Publish to players" }), "the dashboard holds more than one Launch").toHaveCount(1);
      await expect(statusCard(page).getByRole("button", { name: /Publish to players/ }), "the status card still draws Launch").toHaveCount(0);

      // Rounds & formats says what is next in its own foot, so the frame stands aside there: one press, the way to Home (RD-08).
      await page.goto(consoleUrl("/stages", "build"));
      const roomFoot = new RoundsScreen(page).dock();
      await expect(roomFoot.getByRole("link", { name: "Go to Home to publish" }), "the rounds' own foot does not say where to publish").toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Publish to players" }), "two things say what is next on Rounds & formats").toHaveCount(0);

      // On Entries, a set-up screen with no Launch of its own.
      await page.goto(consoleUrl("/registration", "build"));
      await expect(home.launchButton(), "Entries has no Launch").toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: "Publish to players" })).toHaveCount(1);
      await live(home.launchButton(), "Publish to players");
      await home.launchButton().click();

      const dialog = home.launchDialog();
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      // 1. What becomes fixed: the scopes launch locks, named as their banners name them.
      const fixed = home.launchList(dialog, "fixed");
      for (const word of ["Details", "Rounds", "The field", "Flights", "Sides"]) await expect(fixed, `${word} is not named as fixed`).toContainText(word);
      await expect(fixed, "money is named as fixed though launch does not lock it").not.toContainText("Money");
      await expect(fixed, "the Rounds line does not say a round stays open until it has scores").toContainText(/Until a round has scores/);
      // 2. What players see: the board's visibility as the event stores it, and the tee times the press publishes. The fixture
      // SAVES Round 1's sheet and publishes none (`readyEvent`), so the one press shows it and tells the players on it.
      const players = home.launchList(dialog, "players");
      const seen = { staff: "Organizers only", participants: "Organizers and players", public: "Anyone with the link" }[visibility as "staff" | "participants" | "public"];
      await expect(players).toContainText(seen);
      await expect(players).toContainText("Tee times go out");
      await expect(players, "the box says no sheet is saved over a saved one").not.toContainText("no tee sheet is saved");
      await expect(players).toContainText("is sent their tee time");
      await expect(players, "the box says no message goes out over a published sheet").not.toContainText("No message goes out");
      // 3. Not done yet, and not stopping you: the flights the fixture never made, with the way to them.
      const open = home.launchList(dialog, "open");
      await expect(open).toContainText("There are no flights");
      await expect(open.getByRole("link", { name: /Make flights/ })).toHaveAttribute("href", /^\/grouping/);
      // The three lists come before the summary.
      const [fixedTop, summaryTop] = await Promise.all([
        fixed.evaluate((el) => el.getBoundingClientRect().top),
        dialog.getByText("Registered players").evaluate((el) => el.getBoundingClientRect().top),
      ]);
      expect(fixedTop, "the lists are not first in the dialog").toBeLessThan(summaryTop);

      await dialog.getByRole("button", { name: "Publish to players" }).click();
      await expect.poll(status, { timeout: 20_000, message: "the same press did not launch it" }).toBe("live");

      // Where the press was: after a fresh load she is still on Entries, and it reads Live.
      await page.reload();
      expect(new URL(page.url()).pathname, "launching moved her off Entries").toBe("/registration");
      // S2: the phase word is the event's own (Upcoming until its first day, Live on it), so a launch before the day reads Upcoming.
      await expect(page.getByRole("region", { name: "Where this tournament is" })).toContainText(/Upcoming|Live/, { timeout: 30_000 });
      await expect(home.shellLaunch(), "the shell still offers Launch once live").toHaveCount(0);
      await page.goto(consoleUrl("/dashboard", "build"));
      await expect(statusCard(page)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("button", { name: /Publish to players/ }), "a Launch is drawn on a live tournament").toHaveCount(0);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  /**
   * AFTER LAUNCH, A LATER ROUND WITH NO DATE (the Golf Product Lead's A4 follow-up, 10 Dec 2026). A launched two-round medal whose
   * Round 2 has no day: the organizer's track offers "Set Round 2’s day", pointing at that round on Rounds & formats. Round 1's day
   * is read from the club's calendar (`dayIn`), never assumed. Memory: one context, one page, about 150 MB.
   */
  test("a launched event with an undated Round 2 offers Set Round 2’s day, and it opens that round", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const mark = `${R10B}-undated`;
    const club = await makeClub(mark);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const made = await makeEvent(club, "Two Day Medal", {
        status: "live",
        stages: [{ scoringBasis: "net", playedOn: LATER }, { scoringBasis: "net" }],
        players: 4,
        event: { dates: "Soon", startOn: LATER, endOn: END, moneyMode: "none" },
      });
      // Round 1's tee sheet is published, or the job is "Publish Round 1's tee times" (read from the fixture, not assumed).
      await prisma.stage.update({ where: { id: made.stages[0].id }, data: { teeSheetPublished: true } });
      await signIn(context, baseURL!, club, made.event.id);
      const page = await context.newPage();
      await page.goto(consoleUrl("/dashboard", "build"));
      const offer = page.getByRole("link", { name: "Set Round 2’s day" }).first();
      await expect(offer, "the track does not offer Round 2's day after publishing").toBeVisible({ timeout: 30_000 });
      await expect(offer).toHaveAttribute("href", new RegExp(`/stages\\?round=${made.stages[1].id}`));
      await offer.click();
      const rounds = new RoundsScreen(page);
      await rounds.ready();
      const played = rounds.editorOf(rounds.round("Round 2")).getByLabel("Day", { exact: true });
      await expect(played, "the link did not open the line where the day is set").toBeVisible({ timeout: 30_000 });
      await expect(played).toBeEnabled();
    } finally {
      await context.close();
      await dropClub(mark);
    }
  });

  test("an event nobody has entered: Launch is refused under the button, and the way out opens the screen that puts it right", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const { club, event } = await readyEvent(`${R10B}-empty`, "Empty Medal", 0);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signIn(context, baseURL!, club, event.id);
      const page = await context.newPage();
      const home = new HomeScreen(page);
      await page.goto(consoleUrl("/stages", "build"));
      await expect(page.locator("h1").first()).toBeVisible({ timeout: 30_000 });
      // On a desktop the rail does not draw the refused button on a set-up screen (UI/UX, 14 Dec): its row "Publish to players" is the
      // way to Home, where the refusal is said under the button. The screen's own foot says why and the way out on both,
      // so a phone has no second line over its tabs (RD-16), and its Home tab is the way there.
      const rail = page.locator(".sh-rail");
      await expect(page.locator(".sh-rail:visible, .sp-foot:visible"), "neither the desktop's rail nor the phone's tabs").toHaveCount(1, { timeout: 30_000 });
      const roomFoot = new RoundsScreen(page).dock();
      await expect(roomFoot).toContainText(/Nobody is entered/, { timeout: 30_000 });
      await expect(roomFoot.getByRole("link", { name: "Open Entries" })).toHaveAttribute("href", /^\/registration/);
      if (await phoneFoot(page).isVisible()) {
        await expect(phoneFoot(page).getByRole("group", { name: "Next" }), "two things say what is next").toHaveCount(0);
        await expect(phoneFoot(page).getByRole("button", { name: "Publish to players" }), "the phone draws a refused Publish button").toHaveCount(0);
        await tabTo(page, "/dashboard").click();
        await expect(page).toHaveURL(/\/dashboard/);
      } else {
        const row = rail.getByRole("link", { name: "Publish to players" });
        // CONTROL: the rail is drawn and its row is there, so no button is a finding and not a blank rail.
        await expect(row, "the rail's Publish to players row is not drawn").toBeVisible();
        await expect(rail.getByRole("button", { name: "Publish to players" }), "the rail draws a refused Publish button on Rounds & formats").toHaveCount(0);
        await row.click();
        await expect(page).toHaveURL(/\/dashboard/);
      }
      const launch = home.launchButton();
      await expect(launch, "the refused Launch is not drawn").toBeVisible({ timeout: 30_000 });
      await expect(launch).toHaveAttribute("aria-disabled", "true");
      const reason = page.locator(`[id="${await launch.getAttribute("aria-describedby")}"]`);
      await expect(reason).toContainText(/Nobody is entered/);
      // Pressing it does nothing: no dialog, and the tournament is as it was.
      // force: Playwright waits for a control to be enabled, and a refused one is aria-disabled by design; the press is the point.
      await live(launch, "Publish to players");
      await launch.click({ force: true });
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status, "a refused press changed the tournament").toBe("draft");
      // The way out, in the same preview, opens where the players are added.
      const wayOut = reason.getByRole("link", { name: /^Open / });
      await expect(wayOut).toHaveAttribute("href", /build=1/);
      await wayOut.click();
      await expect(page).toHaveURL(/\/registration/);
      await page.reload();
      await expect(page.locator("h1").first()).toBeVisible();
      expect(new URL(page.url()).pathname).toBe("/registration");
    } finally {
      await context.close();
    }
  });

  test("an assistant is drawn no Launch, on the dashboard or on Rounds & formats", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(150_000);
    const { event } = await readyEvent(R10B, "Assistant Medal", 4);
    const helper = await prisma.user.create({ data: { email: `${R10B}-helper@example.invalid`, name: "Robin Helper", password: "x:unusable", emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId: event.id, email: helper.email, name: helper.name, role: "assistant" } });
    const context = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signInWith(context, baseURL!, sessionOf(helper.id), event.id);
      const page = await context.newPage();
      const home = new HomeScreen(page);
      for (const path of ["/stages", "/dashboard"]) {
        await page.goto(consoleUrl(path, "build"));
        // CONTROL: the console really is drawn for this person (the stepper is there), so no Launch is a finding and not a blank page.
        await expect(page.getByRole("region", { name: "Where this tournament is" }), `${path} is not drawn for the assistant`).toBeVisible({ timeout: 30_000 });
        await expect(home.shellLaunch()).toHaveCount(0);
        await expect(page.getByRole("button", { name: /Publish to players/ })).toHaveCount(0);
        await expect(page.getByRole("link", { name: /Publish to players/ })).toHaveCount(0);
      }
      await page.reload();
      await expect(page.getByRole("region", { name: "Where this tournament is" })).toBeVisible({ timeout: 30_000 });
      await expect(home.shellLaunch()).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
