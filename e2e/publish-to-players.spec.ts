import { test, expect, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { clubZoneFor } from "./club-zone";
import { HomeScreen } from "./console/home";
import { openMenu, tabTo } from "./console/menu";
import { statusCard } from "./end-early";
import { pageSidewaysPx } from "./overflow";
import { OTHER_EVENT_WORDS } from "../src/lib/domain/shown-event";
import { publishTimesAct } from "../src/lib/domain/launch-words";
import { addDays, dayIn, dropClub, makeClub, makeEvent, memberSession, prisma, signIn, signInWith, type Club } from "./rounds-fixture";

/**
 * PUBLISH TO PLAYERS, ONE PRESS (S4, 12 Dec 2026), as the people either side of it meet it:
 *
 *   the player before     no group or tee time on Today, and a score tapped on the card is "Not sent" and never stored
 *   the secretary         one press on Home; its box says the tee times go out and NAMES the entered player the saved sheet
 *                         leaves with no time; the press takes the tournament live and publishes the sheet; the screen says so
 *   the player after      their group and tee time on Today, and the same score is stored
 *   the sheet taken back  the player's time goes, the tournament stays live, and Home offers the round's times again
 *   not once it is played the first group has started while the desk's page was open: Unpublish and Save sheet are both refused under
 *                         the buttons, whole and on the screen at 320 wide, and the sheet stays out; the day put back, it is taken
 *   what it said, after   two with no group: the line goes on her next press, the refusal under "Publish this sheet" once one is given a
 *                         group, and the line does not come back to Home by the page's own links (29 Dec 2026)
 *   on Round 2's sheet    a player moved there and not saved when she presses: the sheet's line says players have the published one,
 *                         and her move is still on the screen, not saved (29 Dec 2026)
 *   a stale second tab    the box open on one tournament, the session moved to another: refused in the box, NEITHER published
 *
 * Fixtures: `zz-publish-<screen size>`, invented names, `@example.invalid`, dropped in a `finally`. Memory: at most three light
 * contexts, about 300 MB. What it cannot see: a real push on a real phone (`the-publish-door.audit.test.ts` counts who is sent one).
 */

const ZONE = clubZoneFor(undefined);
const TIME = "9:20 AM";
const GROUP = "Group 1";

const sheetOf = (playerIds: string[], second: string[] = []) =>
  JSON.stringify({
    savedAt: new Date().toISOString(),
    startType: "tee",
    groups: [{ name: GROUP, startHole: 1, time: TIME, playerIds }, ...(second.length ? [{ name: "Group 2", startHole: 1, time: "9:30 AM", playerIds: second }] : [])],
  });

/** A one-round medal ready to publish: five entered, four of them on a saved sheet nobody has been shown. */
async function readyMedal(club: Club, name: string) {
  const day = addDays(dayIn(ZONE), 1);
  const made = await makeEvent(club, name, {
    stages: [{ scoringBasis: "gross", playedOn: day }],
    players: 5,
    event: { dates: "Tomorrow", startOn: day, endOn: day, moneyMode: "none" },
  });
  await prisma.stage.update({ where: { id: made.stages[0].id }, data: { teeSheet: sheetOf(made.players.slice(0, 4).map((p) => p.id)), teeSheetPublished: false } });
  return { eventId: made.event.id, name: made.event.name, stageId: made.stages[0].id, players: made.players };
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

const stored = async (f: { eventId: string; stageId: string }) => {
  const [event, stage] = await Promise.all([
    prisma.event.findUniqueOrThrow({ where: { id: f.eventId }, select: { status: true } }),
    prisma.stage.findUniqueOrThrow({ where: { id: f.stageId }, select: { teeSheetPublished: true } }),
  ]);
  return { status: event.status, sheetOut: stage.teeSheetPublished };
};

const firstHole = async (stageId: string, playerId: string) => {
  const card = await prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { strokes: true } });
  return card ? (JSON.parse(card.strokes) as (number | null)[])[0] : null;
};

async function today(member: Page) {
  await member.goto(`/me?bust=${Date.now()}`);
  await expect(member.locator("main h1").first(), "Today did not open").toBeVisible({ timeout: 30_000 });
}

/** Today has drawn the round itself (its card is offered), so what is not on it can be asked. */
const ROUND_DRAWN = /Start my card/;

/** The player opens the card and taps a five on hole 1, a par 4. */
async function tapFive(member: Page) {
  const res = await member.goto(`/me/card?bust=${Date.now()}`);
  expect(res?.status(), "the card did not open").toBe(200);
  const five = member.getByRole("button", { name: /^5\s*Bogey$/ });
  await expect(five, "the card draws no pad for hole 1").toBeEnabled({ timeout: 30_000 });
  await five.click();
}

test("one press takes the tournament live and gives players their tee times; taking the sheet back hides only the times", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const mark = `zz-publish-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  const contexts: BrowserContext[] = [];
  const phone = async () => {
    const c = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    contexts.push(c);
    return c;
  };
  try {
    const club = await makeClub(mark);
    const f = await readyMedal(club, "Spring Medal");
    const [me] = f.players;
    const left = f.players[4];
    const session = await memberSession(f.eventId, me.email!, me.name);

    const memberCtx = await phone();
    await signInWith(memberCtx, baseURL!, session.session, f.eventId);
    const member = await memberCtx.newPage();
    watchPageErrors(member, errors, "member");

    await test.step("before: the player has no tee time, and a score is not taken", async () => {
      await today(member);
      await expect(member.locator("main"), "Today does not draw the round").toContainText(ROUND_DRAWN, { timeout: 30_000 });
      await expect(member.locator("main"), "a draft's saved sheet is on a player's phone").not.toContainText(TIME);
      // On a phone of its own, so what it keeps unsent cannot be what is stored afterwards.
      const early = await phone();
      await signInWith(early, baseURL!, session.session, f.eventId);
      const card = await early.newPage();
      watchPageErrors(card, errors, "member, early");
      await tapFive(card);
      await expect(card.getByText(/Not sent/).locator("visible=true").first(), "the refused score does not say so").toBeVisible({ timeout: 30_000 });
      expect(await firstHole(f.stageId, me.id), "a score was stored before the tournament was published").toBeNull();
      await early.close();
    });

    const desk = await phone();
    await signIn(desk, baseURL!, club, f.eventId);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    const home = new HomeScreen(page);

    const openTheBox = async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const press = page.getByRole("button", { name: "Publish to players" }).first();
      await expect(press, "Home draws no Publish to players").toBeEnabled({ timeout: 30_000 });
      await live(press);
      await press.click();
      const dialog = home.launchDialog();
      await expect(dialog.locator("#launch-dialog-title")).toHaveText(`Publish “${f.name}” to players?`, { timeout: 15_000 });
      return dialog;
    };

    await test.step("one player has no group: the box names them before the press, and says the times are not published", async () => {
      const dialog = await openTheBox();
      await expect(home.launchList(dialog, "players")).toContainText("Round 1's tee times are not published: 1 player has no group.");
      await expect(dialog, "the box does not name the player with no group").toContainText(`Round 1: ${left.name} has no group. Put them in a group, then publish Round 1's tee times.`);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);
      // They are put in a second group, so the sheet may go.
      await prisma.stage.update({ where: { id: f.stageId }, data: { teeSheet: sheetOf(f.players.slice(0, 4).map((p) => p.id), [left.id]) } });
    });

    await test.step("the secretary presses once: the box says what goes out", async () => {
      const dialog = await openTheBox();
      await expect(home.launchList(dialog, "players")).toContainText("Tee times go out for Round 1.");
      await expect(dialog, "the box still says somebody has no group").not.toContainText("no group");
      // The sheet is saved, so there is no draw on a screen to save first.
      await expect(dialog.locator("[data-draw-saved-first]")).toHaveCount(0);
      expect(await stored(f), "opening the box published something").toEqual({ status: "draft", sheetOut: false });
      // The next press is plain: both buttons are inside the first screen, at 393 and at 320, whatever the list holds (U1).
      await expect(dialog.getByRole("button", { name: "Publish to players" }), "Publish to players is below the fold").toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole("button", { name: "Cancel" }), "Cancel is below the fold").toBeInViewport({ ratio: 1 });
      await dialog.getByRole("button", { name: "Publish to players" }).click();
      await expect(dialog, "the box stayed open: publishing was refused").toHaveCount(0, { timeout: 30_000 });
      await expect(page.locator("[data-published-line]")).toContainText("Published to players. Tee times are out for Round 1.", { timeout: 20_000 });
      expect(await stored(f)).toEqual({ status: "live", sheetOut: true });
      await expect(page.getByRole("button", { name: "Publish to players" }), "the press is still offered").toHaveCount(0);
    });

    await test.step("after: the player has their group and time, and the same score is stored", async () => {
      await today(member);
      await expect(member.getByText(`${GROUP} · ${TIME}`).first(), "the player is not given their tee time").toBeVisible({ timeout: 30_000 });
      await tapFive(member);
      await expect.poll(() => firstHole(f.stageId, me.id), { timeout: 30_000, message: "the five never reached the database" }).toBe(5);
      // The card goes again, so the next step is a sheet taken back before anybody has played.
      await member.goto(`/me?bust=${Date.now()}`);
      await prisma.scorecard.deleteMany({ where: { eventId: f.eventId } });
    });

    await test.step("the sheet is taken back: the time goes, the tournament stays live, and Home offers the times again", async () => {
      await page.goto(`/foursomes?round=${f.stageId}&bust=${Date.now()}`);
      const redraw = page.getByRole("button", { name: /^Re-draw this sheet/ });
      await expect(redraw).toBeVisible({ timeout: 30_000 });
      const back = page.getByRole("button", { name: "Unpublish", exact: true });
      // "Re-draw this sheet" goes once it is open, so it is pressed until what it opens is there (a press before the page is live is lost).
      await expect(async () => {
        if ((await back.count()) === 0) await redraw.click({ timeout: 2_000 });
        await expect(back).toBeVisible({ timeout: 2_000 });
      }, "a published sheet cannot be taken back").toPass({ timeout: 20_000 });
      await back.click();
      await expect.poll(() => stored(f), { timeout: 20_000, message: "taking the sheet back changed the wrong thing" }).toEqual({ status: "live", sheetOut: false });
      await today(member);
      await expect(member.locator("main"), "Today does not draw the round").toContainText(ROUND_DRAWN, { timeout: 30_000 });
      await expect(member.locator("main"), "the time is still on the player's phone").not.toContainText(TIME);
      await page.goto(`/dashboard?bust=${Date.now()}`);
      // The five was scored today, so the event reads Live, and the times are still the job while nobody has a card.
      await expect(statusCard(page).getByRole("link", { name: publishTimesAct("Round 1") }), "Home does not offer the round's times again").toHaveAttribute("href", /^\/foursomes/, { timeout: 30_000 });
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of contexts) await c.close().catch(() => {});
    await dropClub(mark);
  }
});

test("a sheet whose first group has started is not taken back: both presses say so under the buttons, at 320 wide", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-sheetstays-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  const desk = await browser.newContext({ ...testInfo.project.use, viewport: { width: 320, height: 568 }, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const f = await readyMedal(club, "Summer Medal");
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await prisma.stage.update({ where: { id: f.stageId }, data: { teeSheetPublished: true } });
    const onSheet = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: f.stageId }, select: { teeSheet: true } })).teeSheet;
    const before = await onSheet();
    await signIn(desk, baseURL!, club, f.eventId);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");

    // The page is opened the day before, with the draw controls open: once a group has started they are not offered at all.
    await page.goto(`/foursomes?round=${f.stageId}&bust=${Date.now()}`);
    const redraw = page.getByRole("button", { name: /^Re-draw this sheet/ });
    await expect(redraw).toBeVisible({ timeout: 30_000 });
    const back = page.getByRole("button", { name: "Unpublish", exact: true });
    await expect(async () => {
      if ((await back.count()) === 0) await redraw.click({ timeout: 2_000 });
      await expect(back).toBeVisible({ timeout: 2_000 });
    }, "a published sheet cannot be taken back").toPass({ timeout: 20_000 });

    // The round's day has gone by at the club, whatever hour this runs: Group 1's time has come.
    const day = (n: number) => prisma.stage.update({ where: { id: f.stageId }, data: { playedOn: addDays(dayIn(ZONE), n) } });
    await day(-1);
    const wide = await pageSidewaysPx(page);
    const said = page.getByRole("alert").filter({ hasText: `${GROUP} teed off at ${TIME}. The tee sheet stays shown once a group has started. To change a group that has not started, open this page again.` });
    for (const press of [back, page.getByRole("button", { name: "Save sheet" })]) {
      const what = press === back ? "Unpublish" : "Save sheet";
      const answered = page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"], { timeout: 20_000 });
      await press.click();
      await (await answered).finished();
      await expect(said, `${what} was refused and nothing was said`).toBeVisible({ timeout: 20_000 });
      await expect(said, `${what}: the refusal is not whole on the screen`).toBeInViewport({ ratio: 1 });
      const box = (await said.boundingBox())!;
      expect(box.x, `${what}: the refusal starts off the screen`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${what}: the refusal runs past the edge`).toBeLessThanOrEqual(320);
      expect(await pageSidewaysPx(page), `${what}: the refusal made the page scroll sideways`).toBeLessThanOrEqual(wide);
      expect(await stored(f), `${what} hid a sheet a group is playing from`).toEqual({ status: "live", sheetOut: true });
      expect(await onSheet(), `${what} wrote over a sheet a group is playing from`).toBe(before);
    }

    // The way out: the round is not being played that day after all. Its day is moved on, and the same press takes the sheet back.
    await day(1);
    await back.click();
    await expect.poll(async () => (await stored(f)).sheetOut, { timeout: 20_000, message: "with nobody out the sheet is not taken back" }).toBe(false);
    await expect(said, "the refusal is still said after the press was taken").toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await desk.close().catch(() => {});
    await dropClub(mark);
  }
});

test("a tab left open on one tournament publishes neither it nor the one opened since", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-publishstale-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const shown = await readyMedal(club, "Spring Medal");
    const since = await readyMedal(club, "Autumn Medal");
    await signIn(desk, baseURL!, club, shown.eventId);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(`/dashboard?bust=${Date.now()}`);
    // The OPEN tournament's own press, on its status card: What's next, above it, has a press of the same name that opens the other one.
    const press = statusCard(page).getByRole("button", { name: "Publish to players" });
    await live(press);
    await press.click();
    const dialog = new HomeScreen(page).launchDialog();
    await expect(dialog.locator("#launch-dialog-title")).toHaveText(`Publish “${shown.name}” to players?`, { timeout: 15_000 });

    // Another tab of the same browser opens the other tournament: the session is on that one now.
    await signIn(desk, baseURL!, club, since.eventId);
    await dialog.getByRole("button", { name: "Publish to players" }).click();
    await expect(dialog.locator('p[role="alert"]'), "the stale press is not refused where it was pressed").toContainText(OTHER_EVENT_WORDS, { timeout: 20_000 });
    expect(await stored(shown), "the tournament on the screen was published").toEqual({ status: "draft", sheetOut: false });
    expect(await stored(since), "the tournament opened since was published").toEqual({ status: "draft", sheetOut: false });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await desk.close();
    await dropClub(mark);
  }
});

const NOT_OUT = "Published to players. Round 1's tee times are not published: 2 players have no group.";
const lineOf = (page: Page) => page.locator("[data-published-line]");

/** A medal of five with three on its saved sheet, two and one: there is room, and the last two have no group. */
async function twoWithNoGroup(club: Club, name: string) {
  const f = await readyMedal(club, name);
  const on = f.players.slice(0, 3).map((p) => p.id);
  await prisma.stage.update({ where: { id: f.stageId }, data: { teeSheet: sheetOf(on.slice(0, 2), on.slice(2)) } });
  return { ...f, left: f.players.slice(3) };
}

/** The box Publish to players opens on the screen she is on. */
async function openBox(page: Page) {
  const press = page.getByRole("button", { name: "Publish to players" }).filter({ visible: true }).first();
  await expect(press, "this screen draws no Publish to players").toBeEnabled({ timeout: 30_000 });
  await live(press);
  await press.click();
  const dialog = new HomeScreen(page).launchDialog();
  await expect(dialog.getByRole("button", { name: "Publish to players" })).toBeVisible({ timeout: 15_000 });
  return dialog;
}

/** Publish to players, pressed on the screen she is on, and its answer read there. */
async function publishHere(page: Page, answer = NOT_OUT) {
  const dialog = await openBox(page);
  await dialog.getByRole("button", { name: "Publish to players" }).click();
  await expect(dialog, "the box stayed open: publishing was refused").toHaveCount(0, { timeout: 30_000 });
  await expect(lineOf(page), "the screen does not say what the press did").toHaveText(answer, { timeout: 20_000 });
}

test("two with no group: once one is given a group, neither the line nor the refusal still says two", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const mark = `zz-publishsaid-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const f = await twoWithNoGroup(club, "Winter Medal");
    await signIn(desk, baseURL!, club, f.eventId);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(`/foursomes?round=${f.stageId}&bust=${Date.now()}`);
    await publishHere(page);
    expect(await stored(f)).toEqual({ status: "live", sheetOut: false });

    const refusal = page.getByRole("alert").filter({ hasText: "2 players have no group. Put each in a group" });
    const publishSheet = async () => {
      await page.getByRole("button", { name: "Publish this sheet", exact: true }).click();
      await page.getByRole("button", { name: "Publish the tee sheet", exact: true }).click();
    };
    const place = async (who: string, group: string) => {
      const box = page.getByRole("region", { name: "Put in a group" });
      await box.getByLabel(`Group for ${who}`, { exact: true }).selectOption({ label: group });
      await box.getByRole("listitem").filter({ hasText: who }).getByRole("button", { name: "Put in group" }).click();
    };

    await test.step("Publish this sheet is refused, and what the press before it said is gone", async () => {
      await publishSheet();
      await expect(refusal, "a sheet with two left off was not refused").toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Not in a group yet (2)")).toBeVisible();
      await expect(lineOf(page), "she pressed since, and it is still said").toHaveCount(0);
    });

    await test.step("one is given a group: neither sentence still says two", async () => {
      await place(f.left[0].name, "Group 2 · 9:30 AM · hole 1 · 1 player");
      await expect(page.getByText("Not in a group yet (1)"), "the player was not placed").toBeVisible({ timeout: 20_000 });
      // Each on its own, so one run names every sentence that stayed.
      await expect.soft(lineOf(page), "the line still says two have no group").toHaveCount(0);
      await expect.soft(refusal, "the refusal still says two have no group").toHaveCount(0);
      await expect.soft(page.getByText("Saved as a draft — this is the sheet you saved."), "the draft is not said to be hers").toBeVisible();
    });

    await test.step("the other is given one and the sheet is published: only that is said", async () => {
      await place(f.left[1].name, `${GROUP} · ${TIME} · hole 1 · 2 players`);
      await expect(page.getByText(/Not in a group yet/), "the player was not placed").toHaveCount(0, { timeout: 20_000 });
      await publishSheet();
      await expect(page.getByText("Published to players — this is the sheet they have.")).toBeVisible({ timeout: 20_000 });
      await expect.soft(lineOf(page), "the line says the times are not published, over a sheet that is").toHaveCount(0);
      expect(await stored(f)).toEqual({ status: "live", sheetOut: true });
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await desk.close().catch(() => {});
    await dropClub(mark);
  }
});

test("pressed on Home, then to Tee times and back by the page's own links: what the press said does not come back", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-publishback-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const f = await twoWithNoGroup(club, "Harvest Medal");
    await signIn(desk, baseURL!, club, f.eventId);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await publishHere(page);
    // A page loaded afresh has no memory of the press, so it would pass whatever the app did: this one must be the same page all through.
    await page.evaluate(() => void ((window as unknown as { zzSamePage?: boolean }).zzSamePage = true));

    const onHome = statusCard(page).getByRole("link", { name: publishTimesAct("Round 1") });
    await expect(onHome, "Home does not lead to the round's tee times").toBeVisible({ timeout: 30_000 });
    await onHome.click();
    await expect(page.getByRole("heading", { name: "Tee times & draw", exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Not in a group yet (2)")).toBeVisible();
    await expect(lineOf(page), "said on a screen it was not pressed on").toHaveCount(0);

    const tab = tabTo(page, "/dashboard");
    if (await tab.isVisible()) await tab.click();
    else await (await openMenu(page)).getByRole("link", { name: "Home", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
    await expect(onHome, "Home's card is not drawn").toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => (window as unknown as { zzSamePage?: boolean }).zzSamePage === true), "the page was loaded afresh on the way").toBe(true);
    await expect(lineOf(page), "it came back").toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await desk.close().catch(() => {});
    await dropClub(mark);
  }
});

test("a player moved on Round 2's sheet and not saved, then Publish to players: the box says so before the press, the line says players have the published sheet, and the move waits", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const mark = `zz-publishround2-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const [first, second] = [1, 2].map((n) => addDays(dayIn(ZONE), n));
    const made = await makeEvent(club, "Two Day Medal", {
      stages: [first, second].map((playedOn) => ({ scoringBasis: "gross", playedOn })),
      players: 5,
      event: { dates: "Tomorrow and the day after", startOn: first, endOn: second, moneyMode: "none" },
    });
    // Both rounds' sheets are saved, three and two, and nobody has been shown either.
    const ids = made.players.map((p) => p.id);
    await prisma.stage.updateMany({ where: { eventId: made.event.id }, data: { teeSheet: sheetOf(ids.slice(0, 3), ids.slice(3)), teeSheetPublished: false } });
    const [round1, round2] = made.stages.map((s) => ({ eventId: made.event.id, stageId: s.id }));
    const groupsOf2 = async () => {
      const row = await prisma.stage.findUniqueOrThrow({ where: { id: round2.stageId }, select: { teeSheet: true } });
      return (JSON.parse(row.teeSheet).groups as { playerIds: string[] }[]).map((g) => g.playerIds);
    };
    const mover = made.players[2];

    await signIn(desk, baseURL!, club, made.event.id);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(`/foursomes?round=${round2.stageId}&bust=${Date.now()}`);
    const move = page.getByLabel(`Move ${mover.name} to`, { exact: true });
    const line = page.locator("p").filter({ hasText: /^\s*(Saved as a draft|Published to players) — / });
    await expect(line, "before the move").toHaveText("Saved as a draft — this is the sheet you saved. Re-draw it to change it.", { timeout: 30_000 });
    await expect(page.locator("#group-1"), "CONTROL: they start in Group 1").toContainText(mover.name);
    await live(move);
    await move.selectOption({ label: "Group 2 · 9:30 AM · 2 players" });
    await expect(page.getByText("1 change not saved yet.")).toBeVisible();

    // Said in the box before the press. With the move cancelled it is not said; and the move is made again for the press.
    const LEFT = "Publishing does not save the changes on your screen. To keep them, press Cancel and save them first.";
    const NOT_SAVED = /does not save the changes/;
    const box = await openBox(page);
    await expect(box, "the box does not say her move is not saved").toContainText(LEFT);
    await box.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(box).toHaveCount(0);
    await page.getByRole("region", { name: "Move players and groups" }).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByText("1 change not saved yet.")).toHaveCount(0);
    await openBox(page);
    await expect(box, "CONTROL: with the move cancelled").not.toContainText(NOT_SAVED);
    await box.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(box).toHaveCount(0);
    await move.selectOption({ label: "Group 2 · 9:30 AM · 2 players" });
    await expect(page.getByText("1 change not saved yet.")).toBeVisible();
    expect(await stored(round2), "nothing is published before the press").toEqual({ status: "draft", sheetOut: false });

    await publishHere(page, "Published to players. Tee times are out for Round 1 and Round 2.");
    expect(await stored(round1), "Round 1").toEqual({ status: "live", sheetOut: true });
    expect(await stored(round2), "Round 2").toEqual({ status: "live", sheetOut: true });

    await expect.soft(line, "the line over a change not saved").toHaveText("Published to players — the draw below is new and not saved. Players still have the published sheet until you save this one.");
    await expect(page.getByText("1 change not saved yet."), "her move is gone from the screen").toBeVisible();
    await expect(page.locator("#group-2"), "her move is gone from the groups").toContainText(mover.name);
    expect(await groupsOf2(), "what is stored for Round 2").toEqual([ids.slice(0, 3), ids.slice(3)]);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await desk.close().catch(() => {});
    await dropClub(mark);
  }
});
