import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, closeAll, type Browser, type TestInfo, type Page, type Locator } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, NAMES, CARD_PARS, type Club } from "./rounds-fixture";
import { openSettingsTab } from "./settings-tabs";
import { markPng, asFile } from "./branding-fixture";

/**
 * TWO CLUBS SIDE BY SIDE, SO ANYONE CAN SEE WHAT BRANDING DOES (Ajay: "see the real app for two clubs: one with a
 * dummy logo and branding, and one left blank").
 *
 *   branded   the secretary uploads an invented crest (a PNG made in this test) and the club has its own colour
 *   blank     nothing uploaded: the club takes the defaults
 *
 * Each is read on the four places a club's look reaches — the organizer home (`/dashboard`), the public leaderboard
 * (`/live/<token>`), the player's screen (`/me`) and the printed scorecard (`/print?docs=cards`, desktop only: printing
 * is desk work) — and each is photographed where it was read: `test-results/branding/<state>-<screen>-<project>.png`
 * (`branded-organizer-home-desktop.png`, `blank-public-leaderboard-phone.png`, ...), which CI keeps as artifacts.
 *
 * Asserted, not only photographed: the crest is drawn (naturalWidth > 0) on the three screens and on the printed card;
 * the blank club has no logo anywhere and falls back to its NAME (the console's TourneyHQ lockup with the club's name
 * beneath it, `.pk-clubname` on paper); the branded club's accent is not the blank club's. And the attribution: both
 * clubs are on a plan without white-label, so TourneyHQ's wordmark is in the console beside the club's name and the
 * printed card's foot says "Scored live with TourneyHQ". (A white-label plan's own mark replacing it is
 * `club-branding-logo.spec.ts`.)
 *
 * WHAT IT CANNOT SEE: how a screenshot looks. They are for a person to open.
 */

const WALKED = ["desktop", "phone"];
test.describe.configure({ timeout: 300_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-brt-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const SHOTS = join(process.cwd(), "test-results", "branding");

type Look = { accent: string; logo: boolean };

async function shoot(page: Page, state: string, screen: string, project: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${state}-${screen}-${project}.png`), fullPage: false });
}

async function accentOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    const at = document.querySelector("main") ?? document.body;
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;width:0;height:0;color:var(--color-accent)";
    at.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
}

async function consoleBrand(page: Page): Promise<Locator> {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  // `:visible`: on a phone the sidebar is in the page and hidden, and the plain locator resolved to it first.
  const aside = page.locator("aside.app-sidebar:visible");
  const opener = page.getByRole("button", { name: "Open menu" });
  await expect(aside.or(opener).first(), "the console drew neither its sidebar nor its menu button").toBeVisible();
  if (await aside.isVisible()) return aside;
  const drawer = page.locator(".m-drawer");
  await expect(async () => {
    if (!(await drawer.isVisible())) await opener.click();
    await expect(drawer).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
  await drawer.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => undefined)).catch(() => undefined);
  return drawer;
}

async function logoDrawn(scope: Locator | Page, orgId: string, where: string) {
  const img = scope.locator(`img[src^="/api/logo/${orgId}?v="]:visible`).first();
  await expect(img, `${where}: the crest is not on the screen`).toBeVisible();
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0), { message: `${where}: the crest is a broken image`, timeout: 15_000 })
    .toBe(true);
}

async function oneClub(
  browser: Browser,
  baseURL: string | undefined,
  testInfo: TestInfo,
  state: "branded" | "blank",
  errors: string[],
): Promise<Look> {
  const project = testInfo.project.name;
  const mark = `zz-brt-${state}-${project}`;
  const device = testInfo.project.use;
  const look: Look = { accent: "", logo: false };
  try {
    const club: Club = await makeClub(mark, { plan: "society" });
    const clubName = `${mark} Golf Society`;
    const { event, stages, players } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{}], players: 4, event: { leaderboardVisibility: "public" } });
    const member = await memberSession(event.id, `${mark}-p0@example.invalid`, NAMES[0]);

    // A round with a course and a published tee sheet, so the kit has a scorecard to print.
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} Hollins Moss`,
        city: "",
        pars: JSON.stringify(CARD_PARS),
        yards: JSON.stringify(CARD_PARS.map((p) => p * 100 + 20)),
        strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
      },
    });
    const white = await prisma.tee.create({
      data: { courseId: course.id, name: "White", courseRating: 71.3, slopeRating: 128, par: CARD_PARS.reduce((a, b) => a + b, 0), position: 0 },
    });
    await prisma.event.update({ where: { id: event.id }, data: { courseId: course.id, defaultTeeId: white.id } });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
    await prisma.stage.update({
      where: { id: stages[0].id },
      data: {
        courseId: course.id,
        accessCode: randomBytes(4).toString("hex").toUpperCase(),
        teeSheetPublished: true,
        teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: players.map((p) => p.id) }] }),
      },
    });

    const deskContext = await browser.newContext({ ...device, baseURL });
    const memberContext = await browser.newContext({ ...device, baseURL });
    const publicContext = await browser.newContext({ ...device, baseURL, storageState: { cookies: [], origins: [] } });
    try {
    await signIn(deskContext, baseURL!, club, event.id);
    await signInWith(memberContext, baseURL!, member.session, event.id);
    const desk = await deskContext.newPage();
    const phone = await memberContext.newPage();
    const world = await publicContext.newPage();
    watchPageErrors(desk, errors, `${state} secretary`);
    watchPageErrors(phone, errors, `${state} member`);
    watchPageErrors(world, errors, `${state} public`);

    if (state === "branded") {
      await prisma.organization.update({ where: { id: club.orgId }, data: { themeKey: "custom", themeHex: "#8a1c4a", themeAppearance: "light" } });
      await desk.goto(`/organization?bust=${Date.now()}`);
      await expect(desk.getByRole("heading", { level: 1, name: /^Club settings$/ })).toBeVisible();
      const panel = await openSettingsTab(desk, "Name & branding");
      const button = panel.getByRole("button", { name: /Upload an image/ });
      await expect(async () => {
        const [chooser] = await Promise.all([desk.waitForEvent("filechooser", { timeout: 3_000 }), button.click()]);
        await chooser.setFiles(asFile("zz-crest.png", "image/png", markPng(480, 480, [138, 28, 74])));
      }).toPass({ timeout: 20_000 });
      await expect(panel.getByText("Uploaded image")).toBeVisible();
      await panel.getByRole("button", { name: /Save changes/ }).click();
      await expect
        .poll(async () => (await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).logoUrl, { timeout: 20_000, message: "the crest was not stored" })
        .toMatch(/^data:image\/png;base64,/);
    }

    // ── the organizer home ───────────────────────────────────────────────
    const brand = await consoleBrand(desk);
    await expect(brand.locator("[data-brand]"), `${state}: TourneyHQ's wordmark is not in the console of a plan without white-label`).toHaveCount(1);
    await expect(brand.getByText(clubName, { exact: true }).first(), `${state}: the club's name is not under TourneyHQ's`).toBeVisible();
    if (state === "branded") await logoDrawn(brand, club.orgId, "branded organizer home");
    else await expect(brand.locator('img[src^="/api/logo/"]'), "blank: a logo appeared on the console of a club that gave none").toHaveCount(0);
    look.accent = await accentOf(desk);
    await shoot(desk, state, "organizer-home", project);

    // ── the public leaderboard ───────────────────────────────────────────
    await world.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
    await expect(world.getByText(clubName, { exact: true }).first(), `${state}: the board does not name the club`).toBeVisible();
    await expect(world.locator("[data-brand]").first(), `${state}: TourneyHQ's wordmark is not on the board`).toBeVisible();
    if (state === "branded") await logoDrawn(world, club.orgId, "branded public leaderboard");
    else await expect(world.locator('img[src^="/api/logo/"]'), "blank: a logo appeared on the board of a club that gave none").toHaveCount(0);
    await shoot(world, state, "public-leaderboard", project);

    // ── the player's screen ──────────────────────────────────────────────
    await phone.goto(`/me?bust=${Date.now()}`);
    await expect(phone.getByText(clubName, { exact: true }).first(), `${state}: the player's screen does not name the club`).toBeVisible();
    if (state === "branded") await logoDrawn(phone, club.orgId, "branded player screen");
    else await expect(phone.locator('img[src^="/api/logo/"]'), "blank: a logo appeared on the player's screen of a club that gave none").toHaveCount(0);
    expect(await accentOf(phone), `${state}: the player's screen wears a different accent from the console`).toBe(look.accent);
    await shoot(phone, state, "player-screen", project);

    // ── the printed card (desk work: desktop only) ───────────────────────
    if (project === "desktop") {
      await desk.goto(`/print?docs=cards&bust=${Date.now()}`);
      await expect(desk.getByRole("heading", { level: 1, name: "Print kit" })).toBeVisible();
      const card = desk.locator("#pk-pages [data-card]").first();
      await expect(card, `${state}: the kit printed no scorecard`).toBeAttached();
      await expect(desk.locator("#pk-pages .pk-brand").first(), `${state}: the printed card's foot does not carry TourneyHQ's line`).toContainText("Scored live with TourneyHQ");
      if (state === "branded") {
        const logo = card.locator("img.pk-logo").first();
        await expect(logo, "branded: the printed card has no crest").toBeAttached();
        await expect.poll(() => logo.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0), { message: "the printed crest is a broken image" }).toBe(true);
      } else {
        await expect(card.locator(".pk-clubname").first(), "blank: the printed card does not fall back to the club's name").toContainText(clubName);
        await expect(card.locator("img.pk-logo"), "blank: a logo is on a printed card of a club that gave none").toHaveCount(0);
      }
      await shoot(desk, state, "printed-card", project);
    } else {
      test.info().annotations.push({ type: "not run", description: "the printed card is walked on the desktop only (printing is desk work)" });
    }
    look.logo = state === "branded";
    return look;
    } finally {
      await closeAll(deskContext, memberContext, publicContext);
    }
  } finally {
    await dropClub(mark);
    const courses = await prisma.course.findMany({ where: { name: { startsWith: mark } }, select: { id: true } });
    await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
    await prisma.course.deleteMany({ where: { name: { startsWith: mark } } });
  }
}

test("a branded club and a blank club, side by side: organizer home, public leaderboard, player screen, printed card", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked on the desktop and the phone");
  const errors: string[] = [];
  const branded = await oneClub(browser, baseURL, testInfo, "branded", errors);
  const blank = await oneClub(browser, baseURL, testInfo, "blank", errors);
  expect(branded.accent, "the club's own colour did not reach the console: it wears the default accent").not.toBe(blank.accent);
  expect([branded.logo, blank.logo]).toEqual([true, false]);
  expect(errors, errors.join("\n")).toEqual([]);
});
