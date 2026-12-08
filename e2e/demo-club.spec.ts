import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { innerTextsOf } from "./firefox-two-worlds";
import { landingSettled } from "./landing-settled";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { E2E_OWNER_EMAIL } from "./owner-email.mjs";
import { cardsReachTheClock, demoTestClubName, demoTestMark, E2E_DEMO_REPLAY_TOKEN, removeDemoClub } from "./demo-fixture.mjs";

/**
 * THE DEMO CLUB, AS THE PEOPLE WHO USE IT USE IT (2026-10-24; docs/claude/demo-club.md).
 *
 *   somebody who is not the owner      /owner is not there for them, and no demo is built
 *   the owner                          presses "Create the demo club" on /owner, then presses
 *                                      it again as "Refresh": one club, the same two boards
 *   a signed-out visitor               follows "See a demo club's day" from the front door and
 *                                      finds "Demo club, invented players" on the demo page,
 *                                      the board, the event page, the clubhouse screen, the
 *                                      finished championship's event page and its report — and
 *                                      every one of them tells a crawler to keep out
 *   the replay (the scheduler)         is refused without its token; with it, it plays the
 *                                      cards up to the club's present minute
 *   a visitor's view (the heartbeat)   opening the board, signed out, with no token, plays the
 *                                      cards up to the club's present minute (2026-12-08)
 *
 * THIS SERVER'S DEMO IS THIS WORKTREE'S OWN: playwright.config.ts gives the server
 * `DEMO_CLUB_MARK`, so the owner's press builds a `zz-demo` club, which the `finally`
 * removes. Never the bare demo a visitor watches.
 *
 * What it cannot see: the clock. The replay's board at two clock times is held in
 * `the-demo-club.audit.test.ts`, which can choose the instant; here the server's own
 * minute decides, and the step says so when it is before eight o'clock at the club.
 */

test.describe.configure({ mode: "serial" });

// A FRESH BROWSER FOR THIS FILE (B104), whatever the cause of the SEGV. A worker-scoped option that
// differs from the project's makes Playwright start a new worker, and so a new browser process, for
// this file's tests. The value is the launch timeout in ms (default 30000): changed by 1 ms, so it
// changes nothing else and means the same on every engine. Retries stay at 0.
test.use({ launchOptions: { timeout: 30_001 } });

const prisma = new PrismaClient();
const MARK = demoTestMark();
const CLUB = demoTestClubName(MARK);
const STRANGER = "zz-demo-club-stranger@example.invalid";
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const cookies = { owner: "", stranger: "" };

async function cleanup() {
  await removeDemoClub(prisma, MARK);
  await prisma.user.deleteMany({ where: { email: { in: [E2E_OWNER_EMAIL, STRANGER] } } });
}

test.beforeAll(async () => {
  await cleanup();
  const owner = await prisma.user.create({ data: { email: E2E_OWNER_EMAIL, name: "Zz Owner", password: "x:unusable", emailVerifiedAt: new Date() } });
  const stranger = await prisma.user.create({ data: { email: STRANGER, name: "Zz Stranger", password: "x:unusable", emailVerifiedAt: new Date() } });
  cookies.owner = sign(signedInNow(owner.id));
  cookies.stranger = sign(signedInNow(stranger.id));
});

test.afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const demoClubs = () => prisma.organization.findMany({ where: { name: CLUB, isDemo: true }, select: { id: true } });

/** The page carries the demo's label where a visitor reads it, and keeps crawlers out. */
async function isLabelledDemo(page: Page, what: string) {
  await expect(page.locator("[data-demo-club]").first(), `${what}: no demo label`).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-demo-club]").first(), what).toContainText("Demo club, invented players");
  const robots = await page.locator('meta[name="robots"]').getAttribute("content");
  expect(robots ?? "", `${what}: a crawler may index it`).toContain("noindex");
}

test("somebody who is not the owner finds no demo button, and builds nothing", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "ng_session", value: cookies.stranger, url: baseURL! }]);
  const res = await page.goto(`/owner?tab=content&bust=${Date.now()}`);
  expect(res?.status(), "the owner console answered somebody else").toBe(404);
  expect(await demoClubs()).toHaveLength(0);
  // LEAVE THE PAGE BEFORE THE CONTEXT GOES (B104). This test lasts ~250 ms and the next newContext has
  // died in the browser (SEGV_MAPERR) in all three crashes seen, each straight after this test: the 404
  // page was still streaming when its context was closed. Let it finish, then unload it.
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.goto("about:blank");
});

test("the owner creates the demo club, then refreshes it: one club, the same two boards", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "owner");
  await page.context().addCookies([{ name: "ng_session", value: cookies.owner, url: baseURL! }]);
  await page.goto(`/owner?tab=content&bust=${Date.now()}`);
  const card = page.locator("#demo-club");
  await expect(card).toContainText("Not built yet");

  await card.getByRole("button", { name: "Create the demo club" }).click();
  expect(await demoClubs(), "one press built it without asking").toHaveLength(0);
  await card.getByRole("button", { name: "Yes, build it" }).click();
  await expect(card.getByRole("status")).toContainText("The demo club is built", { timeout: 60_000 });
  const built = await demoClubs();
  expect(built, "the press did not build this worktree's own demo — is DEMO_CLUB_MARK set on the server?").toHaveLength(1);
  const events = await prisma.event.findMany({ where: { organizationId: built[0].id }, select: { shareToken: true, status: true }, orderBy: { status: "asc" } });
  expect(events.map((e) => e.status)).toEqual(["completed", "live"]);

  await page.goto(`/owner?tab=content&bust=${Date.now()}`);
  await expect(page.locator("#demo-club")).toContainText("Built");
  await page.locator("#demo-club").getByRole("button", { name: "Refresh the demo club" }).click();
  await page.locator("#demo-club").getByRole("button", { name: "Yes, rebuild it" }).click();
  await expect(page.locator("#demo-club").getByRole("status")).toContainText("The demo club is built", { timeout: 60_000 });
  const again = await demoClubs();
  expect(again.map((c) => c.id), "a refresh made a second club").toEqual(built.map((c) => c.id));
  const after = await prisma.event.findMany({ where: { organizationId: built[0].id }, select: { shareToken: true } });
  expect(after.map((e) => e.shareToken).sort(), "a refresh moved the boards' addresses").toEqual(events.map((e) => e.shareToken).sort());
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a signed-out visitor follows “See a demo club’s day” and every demo page says it is the demo", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  watchPageErrors(page, errors, "visitor");
  try {
    await page.goto(`/?bust=${Date.now()}`);
    await landingSettled(page);
    const button = page.getByRole("link", { name: "See a demo club’s day" });
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await expect(page).toHaveURL(/\/demo$/);
    await isLabelledDemo(page, "the demo page");

    const pages: Array<[string, RegExp]> = [
      ["The board", /\/live\/[^/?]+$/],
      ["The event page", /\/live\/[^/?]+\/event$/],
      ["The clubhouse screen", /\/live\/[^/?]+\?screen=clubhouse$/],
    ];
    for (const [link, url] of pages) {
      await page.goto(`/demo?bust=${Date.now()}`);
      await page.locator(".dm-card").first().getByRole("link", { name: link }).click();
      await expect(page, link).toHaveURL(url);
      await isLabelledDemo(page, link);
    }
    // The finished championship: its event page in the "afterwards" state, then its report.
    await page.goto(`/demo?bust=${Date.now()}`);
    await page.locator(".dm-card").nth(1).getByRole("link", { name: "The event page" }).click();
    await isLabelledDemo(page, "the finished event page");
    await expect(page.getByText("Finished", { exact: true }), "the event page is not in its afterwards state").toBeVisible();
    await page.getByRole("link", { name: "Read the final report" }).click();
    await expect(page).toHaveURL(/\/report$/);
    await isLabelledDemo(page, "the final report");
    await expect(page.locator("h1")).toContainText("Quillstone Autumn Championship");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test("the replay is shut without its token, and with it plays the cards up to the club's minute", async ({ request }) => {
  const shut = await request.get("/api/cron/demo-replay");
  expect(shut.status()).toBe(401);
  const wrong = await request.get("/api/cron/demo-replay", { headers: { authorization: "Bearer not-the-token" } });
  expect(wrong.status()).toBe(401);

  const [club] = await demoClubs();
  const today = await prisma.event.findFirstOrThrow({ where: { organizationId: club.id, status: "live" }, select: { id: true } });
  await prisma.scorecard.deleteMany({ where: { eventId: today.id } });

  const res = await request.get("/api/cron/demo-replay", { headers: { authorization: `Bearer ${E2E_DEMO_REPLAY_TOKEN}` } });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.ok, JSON.stringify(body)).toBe(true);

  const expected = holesDueNow();
  // Since 2026-12-08 the round is under way at every hour (`demoRoundMinute`), so something is always due.
  expect(expected).toBeGreaterThan(0);
  const holes = await holesOn(today.id);
  // Something written, and within one minute's turn of the clock between the reading here and the server's.
  expect(cardsReachTheClock(holes, expected), `holes written ${holes}, due by the club's clock ${expected}`).toBe(true);
});

/**
 * What the club's clock says is due now, worked out here by the rule, not by asking the app: the club's
 * day is stretched over the round (midnight = 8:14, the first group's first hole; 23:59 = 15:41, a minute
 * before the 11:30 group's last), threes 30 minutes apart from 8:00, a hole every 14 minutes.
 */
function holesDueNow(): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(new Date());
  const clubMinute = Number(parts.find((p) => p.type === "hour")?.value) * 60 + Number(parts.find((p) => p.type === "minute")?.value);
  const round = 494 + Math.floor((clubMinute * 448) / 1440);
  const due = Array.from({ length: 8 }, (_, g) => Math.max(0, Math.min(18, Math.floor((round - (480 + 30 * g)) / 14))));
  return due.reduce((n, d) => n + d * 3, 0);
}

async function holesOn(eventId: string): Promise<number> {
  const cards = await prisma.scorecard.findMany({ where: { eventId }, select: { strokes: true } });
  return cards.reduce((n, c) => n + (JSON.parse(c.strokes) as (number | null)[]).filter((s) => typeof s === "number").length, 0);
}

test("a signed-out visitor's view of the demo's board plays the day up to the club's minute, with no token", async ({ browser, baseURL }, testInfo) => {
  // 2026-12-08: GitHub ran the quarter-hourly schedule every 6-14 hours, so the demo's board read Live with
  // all 24 "not started". A view of the board itself now catches it up (services/demo-catch-up.ts), after
  // the page is sent, and the round is under way at every hour.
  const [club] = await demoClubs();
  const today = await prisma.event.findFirstOrThrow({ where: { organizationId: club.id, status: "live" }, select: { id: true } });
  await prisma.scorecard.deleteMany({ where: { eventId: today.id } });
  // The visitor above took this demo's claim for the next two minutes; this view is the first of a fresh one.
  await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: `demo-replay-catch-up:${MARK}` } } });

  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  try {
    // The board's own address, as a visitor who kept the link opens it (not through /demo).
    await page.goto(`/live/${MARK}-quillstone-demo-today?bust=${Date.now()}`);
    await isLabelledDemo(page, "the board");
    const expected = holesDueNow();
    expect(expected, "the rule says nobody has played: the round should be under way at every hour").toBeGreaterThan(0);
    // The catch-up runs after the page has been sent, so the cards arrive a moment later. A write must have
    // happened: the cards were emptied above, and "within 3 of due" alone passes on none just after midnight.
    await expect
      .poll(async () => cardsReachTheClock(await holesOn(today.id), expected), {
        message: `the view did not play the demo up to the club's clock (${expected} holes due)`,
        timeout: 30_000,
      })
      .toBe(true);
  } finally {
    await ctx.close();
  }
});

/** "$1,234.50" or "−$40.00" or "+$12.00" or "square", in cents (signed). */
function centsOf(text: string): number {
  if (/square/i.test(text)) return 0;
  const m = /([+\-−]?)\$([\d,]+)\.(\d{2})/.exec(text);
  if (!m) throw new Error(`not an amount: ${text}`);
  const cents = Number(m[2].replace(/,/g, "")) * 100 + Number(m[3]);
  return m[1] === "-" || m[1] === "−" ? -cents : cents;
}

test("the finished championship's money: a visitor reads it whole on the report, and the demo's organizer settles from it", async ({ browser, baseURL }, testInfo) => {
  // Ajay, 2026-12-08: "yes add money to the demo club". Every figure is the app's, worked out from the demo's cards; this
  // reads them where a visitor and an organizer do, and holds the two to one answer.
  test.setTimeout(120_000);
  const [club] = await demoClubs();
  const finished = await prisma.event.findFirstOrThrow({ where: { organizationId: club.id, status: "completed" }, select: { id: true } });

  // ── A signed-out visitor, from the demo's own page to the final report ──
  const visitor = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  const page = await visitor.newPage();
  const errors: string[] = [];
  watchPageErrors(page, errors, "visitor");
  let settleUp: Array<{ line: string; cents: number }> = [];
  try {
    await page.goto(`/demo?bust=${Date.now()}`);
    await page.locator(".dm-card").nth(1).getByRole("link", { name: "The final report" }).click();
    await expect(page).toHaveURL(/\/report$/);
    await isLabelledDemo(page, "the final report");

    const games = page.locator('section[aria-labelledby="fr-side-h"]');
    await expect(games, "the report has no side games").toBeVisible();
    await expect(games).toContainText("Skins (Net)");
    await expect(games, "the visitor is shown no amount for the side games").toContainText(/\$\d/);
    const course = page.locator('section[aria-labelledby="fr-course-h"]');
    await expect(course).toContainText("Closest to the pin, 3rd");
    await expect(course).toContainText("Long drive, 17th");
    const costs = page.locator('section[aria-labelledby="fr-costs-h"]');
    for (const line of ["Entry fees, paid to the club", "Cart, Group 1", "Dinner after the final round"]) await expect(costs).toContainText(line);

    // Who pays whom, and where everybody ends up: the second adds up to nothing across the field.
    const settle = page.locator('section[aria-labelledby="fr-settle-h"]');
    await expect(settle).toBeVisible();
    const [pays, standing] = [settle.locator(".fr-lines").nth(0).locator(":scope > div"), settle.locator(".fr-lines").nth(1).locator(":scope > div")];
    expect(await pays.count(), "the settle-up tells nobody to pay").toBeGreaterThan(0);
    settleUp = (await innerTextsOf(pays)).map((t) => ({ line: t.replace(/\s+/g, " ").trim(), cents: centsOf(t) }));
    for (const s of settleUp) expect(s.line, "a settle-up line is not 'A pays B'").toMatch(/ pays /);
    const nets = (await innerTextsOf(standing)).map(centsOf);
    expect(nets.length, "the report does not say where everybody ends up").toBeGreaterThan(1);
    expect(nets.reduce((a, b) => a + b, 0), "where everybody ends up does not add up to zero").toBe(0);
    expect((await page.locator("main").first().innerText()).toLowerCase(), "the demo's money says bet").not.toMatch(/\bbets?\b|\bbetting\b/);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await visitor.close();
  }

  // ── The demo's organizer, on Prizes & payouts: the same handovers, and one marked settled ──
  const ORGANIZER = "zz-demo-club-organizer@example.invalid";
  await prisma.user.deleteMany({ where: { email: ORGANIZER } });
  const organizer = await prisma.user.create({ data: { email: ORGANIZER, name: "Zz Demo Organizer", password: "x:unusable", emailVerifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: club.id, userId: organizer.id, role: "admin" } });
  const staff = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: { cookies: [], origins: [] } });
  try {
    await staff.addCookies([
      { name: "ng_session", value: sign(signedInNow(organizer.id)), url: baseURL! },
      { name: "ng_active_event", value: sign(finished.id), url: baseURL! },
    ]);
    const desk = await staff.newPage();
    watchPageErrors(desk, errors, "organizer");
    await desk.goto(`/prizes?bust=${Date.now()}`);
    const ledger = desk.locator("section.card", { has: desk.locator(".card-title", { hasText: /^The ledger$/ }) }).first();
    await expect(ledger, "the organizer of a split tournament has no ledger").toBeVisible({ timeout: 20_000 });
    const handovers = ledger.locator("div:has(> button)").filter({ hasText: "Mark settled" });
    const rows = ledger.getByRole("button", { name: "Mark settled" });
    await expect(rows.first()).toBeVisible();
    expect(await rows.count(), "the organizer's handovers are not the visitor's settle-up").toBe(settleUp.length);
    const amounts = (await innerTextsOf(handovers)).map(centsOf).sort((a, b) => a - b);
    expect(amounts, "the organizer's amounts are not the report's").toEqual(settleUp.map((s) => s.cents).sort((a, b) => a - b));

    // Record one handover: it leaves the list and is listed as collected.
    await rows.first().click();
    await expect(rows, "marking a handover settled did not take it off the list").toHaveCount(settleUp.length - 1, { timeout: 20_000 });
    await expect(ledger.locator(".card-kicker", { hasText: "Already collected" })).toBeVisible();
    expect(await prisma.settlement.count({ where: { eventId: finished.id } })).toBe(1);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await staff.close();
    await prisma.settlement.deleteMany({ where: { eventId: finished.id } });
    await prisma.user.deleteMany({ where: { email: ORGANIZER } });
  }
});
