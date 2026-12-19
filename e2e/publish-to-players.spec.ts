import { test, expect, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { clubZoneFor } from "./club-zone";
import { HomeScreen } from "./console/home";
import { statusCard } from "./end-early";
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
 *   a stale second tab    the box open on one tournament, the session moved to another: refused in the box, NEITHER published
 *   a field of one        a medal one player has entered: the box says one, and it can be published (the break hunt's attempt 44)
 *
 * Fixtures: `zz-publish-<screen size>`, invented names, `@example.invalid`, dropped in a `finally`. Memory: at most three light
 * contexts, about 300 MB. What it cannot see: a real push on a real phone (`the-publish-door.audit.test.ts` counts who is sent one).
 */

const ZONE = clubZoneFor(undefined);
const TIME = "9:20 AM";
const GROUP = "Group 1";

const sheetOf = (playerIds: string[]) =>
  JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: GROUP, startHole: 1, time: TIME, playerIds }] });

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

    await test.step("the secretary presses once: the box says what goes out and who has no time", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const press = page.getByRole("button", { name: "Publish to players" }).first();
      await expect(press, "Home draws no Publish to players").toBeEnabled({ timeout: 30_000 });
      await live(press);
      await press.click();
      const dialog = home.launchDialog();
      await expect(dialog.locator("#launch-dialog-title")).toHaveText(`Publish “${f.name}” to players?`, { timeout: 15_000 });
      await expect(home.launchList(dialog, "players")).toContainText("Tee times go out for Round 1.");
      await expect(dialog, "the box does not name the player with no tee time").toContainText(`Round 1's tee sheet leaves out ${left.name}, so that player has no tee time.`);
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

/**
 * THE BOX COUNTS THE FIELD IT IS ABOUT TO TELL. One player has entered a medal: a stroke round is each player against the card, so one
 * is a field (the Golf Pro's 8.2: a minimum of one; a match or a knockout of one is refused, `status-actions-refuse.spec.ts`). The
 * secretary has to be able to see the "1" before the press, which is the moment a wrong count can still be put right.
 */
test("a medal with one player entered: the box says one player, and the press publishes it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = `zz-publishone-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const day = addDays(dayIn(ZONE), 1);
    const { event } = await makeEvent(club, "Spring Medal", {
      status: "draft",
      stages: [{ scoringBasis: "gross", playedOn: day }],
      players: 1,
      event: { dates: "Tomorrow", startOn: day, endOn: day, moneyMode: "none" },
    });
    await signIn(desk, baseURL!, club, event.id);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const press = statusCard(page).getByRole("button", { name: "Publish to players" });
    await live(press);
    await press.click();
    const dialog = new HomeScreen(page).launchDialog();
    await expect(dialog.locator("#launch-dialog-title")).toHaveText(`Publish “${event.name}” to players?`, { timeout: 15_000 });
    // The figure beside its own label: a "1" anywhere else in the box (Round 1, one round) is not the field.
    await expect(dialog.getByText("Registered players", { exact: true }).locator("xpath=following-sibling::span[1]"), "the box does not count the one player entered").toHaveText("1");
    await dialog.getByRole("button", { name: "Publish to players" }).click();
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { status: true } })).status, { timeout: 30_000, message: "a medal of one was not published" })
      .toBe("live");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await desk.close();
    await dropClub(mark);
  }
});
