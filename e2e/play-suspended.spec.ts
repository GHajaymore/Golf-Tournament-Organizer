import { test, expect, closeAll } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { dayOfPlayLines } from "./day-of-play";
import { watchPageErrors } from "./page-errors";
import { seedDoorsClub, removeDoorsClub, groupLink } from "./doors-fixture";

/**
 * THE COMMITTEE STOPS PLAY, AND EVERYBODY IS TOLD (Rule 5.7).
 *
 * Lightning. The secretary presses one button, and what matters is not that
 * the button works but who finds out: the player with the app open on the 7th
 * fairway, the one who opens it a minute later, and the families watching the
 * public board. And then that all of them are told when it is safe again —
 * a suspension nobody can lift is worse than none.
 *
 * Until 2026-10-13 no browser test pressed that button. `suspendPlay`,
 * `resumePlay` and `currentPlayStatus` were three of the 184 actions the first
 * measured round found nothing performing (88 of 272 were). They had unit
 * tests of their words. Nothing had checked that the words reach a screen.
 *
 * What is done here, each step read back from somewhere other than the screen
 * that did it:
 *
 *   the secretary suspends, with a reason   → the row is stamped, and the log says who
 *   a member's OPEN screen                   → shows it without being reloaded
 *   a member who opens the app afterwards    → is told on arrival
 *   the public board, signed out             → says so too
 *   the secretary resumes                    → all three are clear, and the log says so
 *
 * And the control: before any of it, none of the three says play is suspended
 * — a banner that is always there would pass every line above.
 *
 * WHAT IT CANNOT SEE: the notification on a locked phone, and the siren. Those
 * need a real device; this is the screens.
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string; shareToken: string };
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");
const PLAYER = join(process.cwd(), ".e2e", "player.json");
const REASON = "Lightning in the area";
const prisma = new PrismaClient();

/** The fixture is shared by every spec after this one: play is never left suspended, whatever happened above. */
async function playOn() {
  await prisma.event.update({ where: { id: data.eventId }, data: { playSuspendedAt: null, playSuspendedNote: "" } });
}

/**
 * Suspend play is offered on a day of play only (N-LIVE), and the shared fixture's Round 1 was played a week ago. A score goes onto one
 * of its cards today, as `markScoreDay` records it, and the club's next day is a day of play too: this file takes minutes, and CI walked it
 * across midnight (24 Dec 2026, `dayOfPlayLines`). The lines are taken away again below.
 */
async function playedToday() {
  const event = await prisma.event.findUniqueOrThrow({
    where: { id: data.eventId },
    select: { organization: { select: { timeZone: true } }, stages: { where: { closedAt: null }, orderBy: { position: "asc" }, take: 2, select: { id: true } } },
  });
  const [first, second] = event.stages;
  if (!first || !second) throw new Error("the shared fixture has not two open rounds: this file needs both, one for each side of midnight");
  await prisma.auditLog.createMany({
    data: dayOfPlayLines(event.organization?.timeZone ?? "", [first.id, second.id], new Date()).map((line) => ({
      ...line,
      eventId: data.eventId,
      actor: "zz-play-suspended",
      action: "score-day",
    })),
  });
}
test.beforeAll(playedToday);

test.afterAll(async () => {
  await playOn();
  await prisma.auditLog.deleteMany({ where: { eventId: data.eventId, actor: "zz-play-suspended" } });
  await prisma.$disconnect();
});

test("the secretary suspends play; an open phone, a phone opened later and the public board all say so; and resuming clears them", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  await playOn();
  const errors: string[] = [];
  const device = testInfo.project.use;

  const organizer = await browser.newContext({ ...device, baseURL, storageState: ORGANIZER });
  const member = await browser.newContext({ ...device, baseURL, storageState: PLAYER });
  const latecomer = await browser.newContext({ ...device, baseURL, storageState: PLAYER });
  const family = await browser.newContext({ ...device, baseURL, storageState: undefined });
  try {
    const console_ = await organizer.newPage();
    const open = await member.newPage();
    const board = await family.newPage();
    for (const p of [console_, open, board]) watchPageErrors(p, errors);

    // The public board's heading is the tournament's own name: read from the fixture, never assumed.
    const eventName = (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { name: true } })).name;
    const banner = (page: typeof open) => page.getByRole("alert").filter({ hasText: "Play is suspended" });
    const stop = `${REASON}. Stop now and don't play another shot until the`;

    // ── before: nobody is told anything ─────────────────────────────────────
    await board.goto(`/live/${data.shareToken}?bust=${Date.now()}`);
    await expect(board.getByRole("heading", { level: 1, name: eventName }), "the public board has not drawn the tournament's name").toBeVisible();
    await expect(banner(board), "CONTROL: the public board says so before anybody suspended it").toHaveCount(0);
    await open.goto(`/me?bust=${Date.now()}`);
    await open.waitForLoadState("networkidle").catch(() => {});
    await expect(open.locator("h1").first()).toBeVisible();
    await expect(open.getByRole("navigation", { name: "Tournament" }).getByText(eventName).first(), "the player app has not drawn the tournament's name").toBeAttached();
    await expect(banner(open), "CONTROL: a member is told play is suspended before anybody suspended it").toHaveCount(0);

    // ── the secretary stops play ────────────────────────────────────────────
    await console_.goto(`/dashboard?bust=${Date.now()}`);
    await console_.waitForLoadState("networkidle").catch(() => {});
    await expect(console_.getByRole("button", { name: "Suspend play" }), "the dashboard has not drawn its Suspend play button").toBeEnabled({ timeout: 30_000 });
    await console_.getByRole("button", { name: "Suspend play" }).click();
    await console_.getByLabel("Reason (optional)").fill(REASON);
    await console_.getByRole("button", { name: "Suspend play now" }).click();
    await expect(console_.getByRole("alert").filter({ hasText: "Play is suspended" }), "the dashboard does not say play is suspended").toBeVisible({ timeout: 20_000 });
    await expect(console_.getByRole("button", { name: "Resume play" }), "suspended, with no way back on the screen").toBeVisible();

    const stamped = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true, playSuspendedNote: true } });
    expect(stamped.playSuspendedAt, "the tournament is not marked suspended").not.toBeNull();
    expect(stamped.playSuspendedNote).toBe(REASON);
    const logged = await prisma.auditLog.findFirst({ where: { eventId: data.eventId, action: "play-suspended" }, orderBy: { createdAt: "desc" } });
    expect(logged?.detail, "the log does not say play was suspended, or why").toBe(`Play suspended: ${REASON}`);
    expect(logged?.actor, "the log does not say who suspended play").toBeTruthy();

    // ── the member whose screen was already open: told without touching it ──
    // The screen asks every twenty seconds. Nothing here reloads it.
    await expect(banner(open), "an open player screen never noticed that play was suspended").toBeVisible({ timeout: 45_000 });
    await expect(banner(open)).toContainText(stop);

    // ── the member who opens the app afterwards, on any tab ─────────────────
    const late = await latecomer.newPage();
    watchPageErrors(late, errors);
    for (const tab of ["/me", "/me/card", "/me/board"]) {
      await late.goto(`${tab}?bust=${Date.now()}`);
      await expect(banner(late), `${tab} does not tell a member that play is suspended`).toBeVisible({ timeout: 20_000 });
      await expect(banner(late)).toContainText(stop);
    }

    // ── the public board ────────────────────────────────────────────────────
    await board.goto(`/live/${data.shareToken}?bust=${Date.now()}`);
    await expect(banner(board), "the public board does not say play is suspended").toBeVisible({ timeout: 20_000 });
    await expect(banner(board)).toContainText(REASON);

    // ── and it is lifted ────────────────────────────────────────────────────
    // Resume confirms (#1149 C3): an accidental resume sends the field back into the hazard.
    await console_.getByRole("button", { name: "Resume play", exact: true }).click();
    await expect(console_.getByText("Players will be told to play on"), "Resume did not ask first").toBeVisible();
    expect(
      (await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true } })).playSuspendedAt,
      "the first press of Resume lifted the suspension without its confirm",
    ).not.toBeNull();
    await console_.getByRole("button", { name: "Resume play now" }).click();
    await expect(console_.getByRole("button", { name: "Suspend play" }), "after resuming, the dashboard still shows play suspended").toBeVisible({ timeout: 20_000 });
    const lifted = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true, playSuspendedNote: true } });
    expect(lifted.playSuspendedAt, "the tournament is still marked suspended").toBeNull();
    expect(lifted.playSuspendedNote).toBe("");
    expect(
      await prisma.auditLog.count({ where: { eventId: data.eventId, action: "play-resumed", createdAt: { gte: logged!.createdAt } } }),
      "the log does not say play was resumed",
    ).toBeGreaterThan(0);

    await expect(banner(open), "an open player screen still says play is suspended after it was resumed").toHaveCount(0, { timeout: 45_000 });
    await board.goto(`/live/${data.shareToken}?bust=${Date.now()}`);
    await expect(board.getByRole("heading", { level: 1, name: eventName }), "the public board has not drawn the tournament's name").toBeVisible();
    await expect(banner(board), "the public board still says play is suspended").toHaveCount(0);
    await late.goto(`/me?bust=${Date.now()}`);
    await expect(late.locator("h1").first()).toBeVisible();
    await expect(late.getByRole("navigation", { name: "Tournament" }).getByText(eventName).first(), "the player app has not drawn the tournament's name").toBeAttached();
    await expect(banner(late), "a member opening the app is still told play is suspended").toHaveCount(0);

    expect(errors, "a screen threw while play was suspended or resumed").toEqual([]);
  } finally {
    await closeAll(organizer, member, latecomer, family);
  }
});

/**
 * FROM WHEREVER THE ORGANIZER IS STANDING, IN TWO PRESSES (simplicity cut 2,
 * 2026-11-14; Rule 5.7).
 *
 * Suspend play was on the dashboard only: from the tee sheet in a storm that
 * was the menu, Home, Suspend play, Suspend play now — 4 presses — and
 * resuming took the organizer off the sheet. The console's shell draws it on
 * every screen now, once. Here the organizer, on a phone, stands on the tee
 * sheet and stops play with exactly two presses (the button, then the
 * confirm), the banner and Resume play are on every console screen walked,
 * the dashboard draws ONE control, not two, and resuming is two presses (it
 * confirms: #1149 C3) that leave the organizer where they were. With play on
 * above 820px it is an ordinary row (on a phone the button is pinned over the top bar, B64) (no sticky band pushing every live screen's controls
 * behind the phone's tab bar); once suspended, the banner is sticky. Each step
 * is read back from the row.
 */
test("the organizer on a phone suspends play from the tee sheet in two presses, sees it on every console screen, and resumes where they stand", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  await playOn();
  const errors: string[] = [];
  const organizer = await browser.newContext({
    ...testInfo.project.use,
    baseURL,
    storageState: ORGANIZER,
    // The small phone the re-review measured: the least room between the top bar and the tab bar.
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    // A save on WebKit that the service worker sends is not the page's (G411-3): the presses here are saves.
    serviceWorkers: "block",
  });
  const member = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: PLAYER, serviceWorkers: "block" });
  try {
    const page = await organizer.newPage();
    watchPageErrors(page, errors, "the organizer's phone");
    const banner = page.getByRole("alert").filter({ hasText: "Play is suspended" });
    const suspendButton = page.getByRole("button", { name: "Suspend play", exact: true });
    let presses = 0;
    const press = async (name: string) => {
      await page.getByRole("button", { name, exact: true }).click();
      presses++;
    };

    // ── the tee sheet, with play on: the button is there, no banner ─────────
    await page.goto(`/foursomes?bust=${Date.now()}`);
    await page.waitForLoadState("networkidle").catch(() => {});
    const sheet = new URL(page.url()).pathname;
    expect(sheet, "the tee sheet sent the organizer somewhere else").toBe("/foursomes");
    await expect(suspendButton, "Suspend play is not on the tee sheet").toBeVisible({ timeout: 20_000 });
    await expect(banner, "CONTROL: the tee sheet says play is suspended before anybody suspended it").toHaveCount(0);

    // ── scrolled down the sheet, the button is still in view, and not under the top bar ─
    // Every measurement below first proves its subject is there: a missing bar, strip or button
    // must fail here, never skip the comparison and read as a pass.
    const boxOf = async (what: string, at: ReturnType<typeof page.locator>) => {
      await expect(at, `CONTROL: ${what} is not on the screen, so nothing below would be measured`).toBeVisible({ timeout: 20_000 });
      const box = await at.boundingBox();
      expect(box, `CONTROL: ${what} has no box to measure`).not.toBeNull();
      return box!;
    };
    // With play on above 820px, Suspend play is an ordinary row: no sticky band holds the top of every live
    // screen and pushes its controls down behind the tab bar (#1149's CI: Confirm result on Score
    // entry, phone). Scrolled down the sheet, on this phone (B64) the same button is pinned over the top bar, so the press is made from down the sheet;
    // it is not an ordinary row here.
    await expect(suspendButton).toBeVisible();
    await expect(page.locator(".console-play-status"), "with play on, a sticky band holds the top of the tee sheet").toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled, "CONTROL: the tee sheet did not scroll, so the press below is not made from down the sheet").toBeGreaterThan(0);

    // ── two presses; the open confirm, scrolled down, is in view and above the tab bar ─
    await press("Suspend play");
    const now = page.getByRole("button", { name: "Suspend play now" });
    await expect(now, "the confirm's button is out of view on a small phone").toBeInViewport();
    const tabs = await boxOf("the phone's tab bar", page.locator(".m-tabbar"));
    const nowBox = await boxOf("Suspend play now", now);
    expect(nowBox.y + nowBox.height, "Suspend play now sits behind the phone's tab bar").toBeLessThanOrEqual(tabs.y + 1);
    await page.getByLabel("Reason (optional)").fill(REASON);
    await press("Suspend play now");
    await expect(banner, "the tee sheet does not say play is suspended").toBeVisible({ timeout: 20_000 });
    expect(presses, "suspending play took more than the button and its confirm").toBe(2);
    expect(new URL(page.url()).pathname, "suspending play took the organizer off the tee sheet").toBe(sheet);
    const stamped = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true, playSuspendedNote: true } });
    expect(stamped.playSuspendedAt, "the tournament is not marked suspended").not.toBeNull();
    expect(stamped.playSuspendedNote).toBe(REASON);

    // ── every console screen carries the banner and the way back, once ──────
    for (const screen of ["/entry", "/leaderboard", "/dashboard", "/registration"]) {
      await page.goto(`${screen}?bust=${Date.now()}`);
      await expect(banner, `${screen} does not say play is suspended`).toBeVisible({ timeout: 20_000 });
      await expect(banner, `${screen} draws the banner more than once`).toHaveCount(1);
      await expect(banner).toContainText(REASON);
      await expect(page.getByRole("button", { name: "Resume play", exact: true }), `${screen} has no way back`).toHaveCount(1);
    }

    // ── a screen with a sticky header of its own: stacked under the banner, never covered ─
    await page.goto(`/event?bust=${Date.now()}`);
    await expect(banner).toBeVisible({ timeout: 20_000 });
    // While SUSPENDED the band is sticky: scrolled down, it is still in view, held right under the top bar.
    // `toBeVisible` alone passes with `position: sticky` deleted, so where it sits is measured.
    const bandAt = page.locator(".console-play-status");
    const topBar = await boxOf("the phone's top bar", page.locator(".m-topbar"));
    const bandAtRest = await boxOf("the Suspend play banner, before scrolling", bandAt);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolledBy = await page.evaluate(() => window.scrollY);
    expect(scrolledBy, "CONTROL: Tournament details did not scroll, so its strip never had to stick").toBeGreaterThan(0);
    expect(scrolledBy, "CONTROL: not scrolled past where the banner sits, so it never had to stick").toBeGreaterThan(bandAtRest.y - (topBar.y + topBar.height) + 1);
    await expect(bandAt, `scrolled ${scrolledBy}px down, the Suspend play banner is out of view: it is not sticky`).toBeInViewport();
    // The bar and the band are boxed TOGETHER, in one evaluate (one frame), and polled: WebKit's scroll to the
    // very end of the page can carry the whole sticky stack ~10px past its resting place for a frame or two
    // (round trainb-1), so a settling frame is waited for and a standing gap still fails. Tolerance stays 1px.
    await expect
      .poll(
        async () => {
          const r = await page.evaluate(() => {
            const box = (sel: string) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b ? { y: b.y, height: b.height } : null; };
            return { bar: box(".m-topbar"), band: box(".console-play-status"), scrollY: window.scrollY };
          });
          if (!r.bar || !r.band) return `missing: bar ${JSON.stringify(r.bar)}, band ${JSON.stringify(r.band)}`;
          const gap = Math.abs(r.band.y - (r.bar.y + r.bar.height));
          return gap <= 1 ? "flush" : `gap ${gap}px: top bar y=${r.bar.y} h=${r.bar.height} (bottom ${r.bar.y + r.bar.height}), band y=${r.band.y} h=${r.band.height}, scrollY=${r.scrollY}`;
        },
        { message: "scrolled down, the Suspend play banner is not held right under the top bar (rects in the message)", timeout: 5_000 },
      )
      .toBe("flush");
    // The strip's own heading, so no larger card around it is measured instead.
    const strip = page.locator(".card-kicker", { hasText: "On this page" }).first();
    await expect(strip, "CONTROL: Tournament details has no On this page strip to stack").toHaveCount(1);
    await expect(strip, "scrolled down, the On this page strip is out of view").toBeInViewport();
    const band = await boxOf("the Suspend play banner", page.locator(".console-play-status"));
    const stripBox = await boxOf("the On this page strip", strip);
    expect(stripBox.y, "the settings' On this page strip is under the Suspend play banner").toBeGreaterThanOrEqual(band.y + band.height - 1);

    // ── a player is never offered it ────────────────────────────────────────
    const me = await member.newPage();
    watchPageErrors(me, errors, "a member's phone");
    await me.goto(`/me?bust=${Date.now()}`);
    await expect(me.getByRole("alert").filter({ hasText: "Play is suspended" }), "CONTROL: the member is not told").toBeVisible({ timeout: 20_000 });
    await expect(me.getByRole("button", { name: "Resume play" }), "a player is offered Resume play").toHaveCount(0);

    // ── resumed in two presses (it confirms, #1149 C3), from the tee sheet, staying on it ─
    await page.goto(`/foursomes?bust=${Date.now()}`);
    await expect(banner).toBeVisible({ timeout: 20_000 });
    const before = new URL(page.url()).pathname;
    presses = 0;
    await press("Resume play");
    await expect(page.getByText("Players will be told to play on")).toBeVisible();
    await press("Resume play now");
    expect(presses, "resuming took more than the button and its confirm").toBe(2);
    await expect(suspendButton, "after resuming, the tee sheet still shows play suspended").toBeVisible({ timeout: 20_000 });
    await expect(banner).toHaveCount(0);
    expect(new URL(page.url()).pathname, "resuming took the organizer off the tee sheet").toBe(before);
    const lifted = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true } });
    expect(lifted.playSuspendedAt, "the tournament is still marked suspended").toBeNull();

    // ── and the dashboard draws one Suspend play, not its own beside the shell's ─
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(suspendButton, "the dashboard lost Suspend play").toBeVisible({ timeout: 20_000 });
    await expect(suspendButton, "the dashboard draws Suspend play twice").toHaveCount(1);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await playOn();
    await closeAll(organizer, member);
  }
});

/**
 * SUSPEND PLAY IS IN THE PHONE'S TOP BAR, FAR DOWN A LONG SCREEN (B64, Rule 5.7).
 *
 * With play on, the shell's row scrolls away with the page; on a phone the same
 * button is pinned over the top bar, so a committee member who has scrolled to
 * the bottom of a long screen still stops play in two presses without scrolling
 * back. At 393 wide (a current phone) and 320 (the narrowest).
 */
for (const width of [393, 320]) {
  test(`on a ${width}px phone, scrolled to the bottom of a long screen, Suspend play is still in the top bar and suspends with its confirm`, async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await playOn();
    const organizer = await browser.newContext({
      ...testInfo.project.use,
      baseURL,
      storageState: ORGANIZER,
      viewport: { width, height: 740 },
      hasTouch: true,
      serviceWorkers: "block",
    });
    try {
      const page = await organizer.newPage();
      const suspendButton = page.getByRole("button", { name: "Suspend play", exact: true });
      await page.goto(`/event?bust=${Date.now()}`);
      await page.waitForLoadState("networkidle").catch(() => {});
      await expect(suspendButton, "Suspend play is not on the screen").toBeVisible({ timeout: 20_000 });
      // CONTROL: the screen is long, and we really are at its bottom.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const scrolled = await page.evaluate(() => window.scrollY);
      expect(scrolled, "CONTROL: the screen did not scroll, so the button was never off its row").toBeGreaterThan(200);
      await expect(page.locator(".console-play-status"), "CONTROL: play is on, so no banner is drawn").toHaveCount(0);

      // Still in view, inside the top bar's strip, and a thumb-sized target.
      await expect(suspendButton, "scrolled to the bottom, Suspend play is out of view").toBeInViewport({ ratio: 1 });
      const bar = await page.locator(".m-topbar").boundingBox();
      const box = await suspendButton.boundingBox();
      expect(bar, "CONTROL: the top bar has no box").not.toBeNull();
      expect(box, "CONTROL: the button has no box").not.toBeNull();
      expect(box!.height, "Suspend play is under 44px tall").toBeGreaterThanOrEqual(43.5);
      expect(box!.y, "Suspend play starts above the top bar").toBeGreaterThanOrEqual(bar!.y);
      expect(box!.y + box!.height, "Suspend play hangs below the top bar").toBeLessThanOrEqual(bar!.y + bar!.height + 1);
      const lockup = await page.locator(".m-topbar > span").first().boundingBox();
      expect(lockup, "CONTROL: the top bar has no lockup to measure").not.toBeNull();
      expect(lockup!.x + lockup!.width, "Suspend play covers the TourneyHQ lockup").toBeLessThanOrEqual(box!.x);
      expect(box!.x + box!.width, "Suspend play runs off the right edge").toBeLessThanOrEqual(width);
      expect(box!.x, "Suspend play runs off the left edge").toBeGreaterThanOrEqual(0);

      // Two presses, with the confirm in view, and the row is stamped.
      await suspendButton.click();
      const now = page.getByRole("button", { name: "Suspend play now" });
      await expect(now, "the confirm is out of view").toBeInViewport();
      const tabs = await page.locator(".m-tabbar").boundingBox();
      const nowBox = await now.boundingBox();
      expect(tabs && nowBox, "CONTROL: nothing to measure").toBeTruthy();
      expect(nowBox!.y + nowBox!.height, "Suspend play now sits behind the tab bar").toBeLessThanOrEqual(tabs!.y + 1);
      await page.getByLabel("Reason (optional)").fill("Lightning in the area");
      await now.click();
      await expect(page.getByRole("alert").filter({ hasText: "Play is suspended" })).toBeVisible({ timeout: 20_000 });
      await expect(suspendButton, "suspended, the compact button is still drawn").toHaveCount(0);
      const stamped = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { playSuspendedAt: true } });
      expect(stamped.playSuspendedAt, "the tournament is not marked suspended").not.toBeNull();
    } finally {
      await playOn();
      await organizer.close();
    }
  });
}

/**
 * A SECOND STAFF DEVICE IS TOLD, WITHOUT A RELOAD (review of #1149, C2).
 *
 * The control lives in the console's LAYOUT, and a layout is not drawn again
 * when somebody moves between its screens through the menu. So a second staff
 * member with the console open when the first suspends — the starter on the
 * tee sheet while the TD presses it in the office — went on seeing "Suspend
 * play" and no banner on every screen the menu took them to, and after a
 * resume, a stale banner whose Resume could lift the NEXT storm. Here device
 * B only ever moves by the sidebar's links (client navigations: a marker on
 * `window` proves no page was reloaded), and must see each change device A
 * makes within the frame's 20-second refresh, plus slack.
 *
 * On #1149's first head (17cb8a0d, no `PlayStatusFrame`) this fails at the
 * first wait: B's layout keeps the state it was loaded with.
 */
test("a second staff device sees a suspension and a resume after moving by the menu, without a reload", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  await playOn();
  const errors: string[] = [];
  const desk = { ...testInfo.project.use, baseURL, storageState: ORGANIZER, viewport: { width: 1280, height: 860 }, serviceWorkers: "block" as const };
  const a = await browser.newContext(desk);
  const b = await browser.newContext(desk);
  try {
    const office = await a.newPage();
    const starter = await b.newPage();
    watchPageErrors(office, errors, "device A");
    watchPageErrors(starter, errors, "device B");
    const bannerOn = (p: typeof starter) => p.getByRole("alert").filter({ hasText: "Play is suspended" });
    const menu = (path: string) => starter.locator(`.app-sidebar a[href^="${path}"]`).first();

    // ── B opens the tee sheet once, with play on, and never reloads after ────
    await starter.goto(`/foursomes?bust=${Date.now()}`);
    await expect(starter.getByRole("button", { name: "Suspend play", exact: true })).toBeVisible({ timeout: 20_000 });
    await starter.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));
    const stillTheSamePage = () => starter.evaluate(() => (window as unknown as { __noReload?: number }).__noReload === 1);

    // ── A suspends ──────────────────────────────────────────────────────────
    await office.goto(`/dashboard?bust=${Date.now()}`);
    await office.getByRole("button", { name: "Suspend play", exact: true }).click();
    await office.getByLabel("Reason (optional)").fill(REASON);
    await office.getByRole("button", { name: "Suspend play now" }).click();
    await expect(bannerOn(office)).toBeVisible({ timeout: 20_000 });

    // ── B moves by the menu, and is told ────────────────────────────────────
    await menu("/entry").click();
    await starter.waitForURL(/\/entry/, { timeout: 20_000 });
    await expect(bannerOn(starter), "device B, moved by the menu, was never told play is suspended").toBeVisible({ timeout: 30_000 });
    await expect(bannerOn(starter)).toContainText(REASON);
    expect(await stillTheSamePage(), "B's page was reloaded, so this proves nothing about a client navigation").toBe(true);

    // ── A resumes; B moves by the menu again, and the stale banner goes ─────
    await office.getByRole("button", { name: "Resume play", exact: true }).click();
    await office.getByRole("button", { name: "Resume play now" }).click();
    await expect(bannerOn(office)).toHaveCount(0, { timeout: 20_000 });
    // Entries, not the leaderboard: the leaderboard has a poller of its own (LiveRefresh), which
    // would clear the banner without the frame. Entries has none, so this half discriminates too.
    await menu("/registration").click();
    await starter.waitForURL(/\/registration/, { timeout: 20_000 });
    await expect(starter.getByLabel("Player name"), "Entries did not draw its add-a-player form").toBeVisible({ timeout: 20_000 });
    await expect(bannerOn(starter), "device B still shows a banner (and a Resume) after play resumed").toHaveCount(0, { timeout: 30_000 });
    await expect(starter.getByRole("button", { name: "Suspend play", exact: true })).toBeVisible();
    expect(await stillTheSamePage(), "B's page was reloaded").toBe(true);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await playOn();
    await closeAll(a, b);
  }
});

/**
 * AND THE PHONE WITH A ROUND CODE (2026-11-14, safety sweep G-1).
 *
 * `/play` is the phone a group's scorer keeps the whole group's card on, and
 * the door a player with no email is sent to. It drew no banner and its open
 * screen was never told: a group could play on through lightning. Its own
 * club (`doors-fixture.ts`, a cup session on a round code), so the suspension
 * here touches nobody else's screen; the press itself is the test above, so
 * here the committee's row is written directly and what is checked is that
 * the phone FINDS OUT — without being reloaded — and is told when it is over.
 */
test("a round-code phone on /play is told play is suspended without a reload, and told when it resumes", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const club = await seedDoorsClub(prisma, "zz-suspend-code", { visibility: "participants", rounds: 1 });
  const errors: string[] = [];
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const stop = (on: boolean) =>
    prisma.event.update({ where: { id: club.event }, data: on ? { playSuspendedAt: new Date(), playSuspendedNote: REASON } : { playSuspendedAt: null, playSuspendedNote: "" } });
  try {
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "a round-code phone");
    const banner = page.getByRole("alert").filter({ hasText: "Play is suspended" });
    const r = club.rounds[0];
    await page.goto(groupLink(r.code, r.match));
    await page.getByRole("button", { name: "Yes, that's my group" }).click({ timeout: 30_000 });
    const card = page.getByRole("group", { name: /^Who won hole/ }).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(banner, "CONTROL: /play says play is suspended before anybody suspended it").toHaveCount(0);

    // ── the committee stops play; the open card is not touched ─────────────
    await stop(true);
    await expect(banner, "an open /play screen never noticed that play was suspended").toBeVisible({ timeout: 45_000 });
    await expect(banner).toContainText(`${REASON}. Stop now and don't play another shot until the`);
    await expect(card, "the card went away when the banner came").toBeVisible();

    // ── the code holder's board says so too ────────────────────────────────
    await page.goto(`/play/board?bust=${Date.now()}`);
    await expect(banner, "/play/board does not tell a code holder that play is suspended").toBeVisible({ timeout: 30_000 });
    await page.goto(`/play?bust=${Date.now()}`);
    await expect(banner, "a round-code phone opened during the suspension is not told").toBeVisible({ timeout: 30_000 });

    // ── and play resumes ───────────────────────────────────────────────────
    await stop(false);
    await expect(banner, "an open /play screen still says play is suspended after it was resumed").toHaveCount(0, { timeout: 45_000 });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await ctx.close();
    await removeDoorsClub(prisma, club);
  }
});
