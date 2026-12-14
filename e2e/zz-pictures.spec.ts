import { randomBytes } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, CARD_PARS, type Club } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { formatDayRange } from "../src/lib/domain/locale";
import { addDays } from "../src/lib/domain/round-dates";

/**
 * PICTURES OF THE ORGANIZER'S PHONE MENU FOR THE SIGN-OFF (RD-16, 14 Dec 2026). Never merged.
 * Each is the whole page (full page: the window where the page is shorter); each room is opened afresh at its size. The club, its
 * course, its event and its players are invented; the mark stays in ids and addresses, and a picture with "zz-" on it is refused.
 *
 * The event is READY TO PUBLISH (dates in words, a course with tees, eight entries), so the Publish stop is pressed for real.
 */
const SIZES = [[393, 852], [1280, 900]] as const;
const NAMES = { club: "Larchmere Golf Club", event: "Larchmere Autumn Championship", course: "Larchmere Links" };
const NEW = "?stepper=1&build=1";

async function makeIt(club: Club, ground: string, names: { club: string; event: string; course: string }) {
  const org = await prisma.organization.update({ where: { id: club.orgId }, data: { name: names.club, themeAppearance: ground } });
  const first = addDays(clubToday(org.timeZone), 3);
  const last = addDays(first, 1);
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: names.course,
      pars: JSON.stringify(CARD_PARS),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      yards: JSON.stringify(new Array(18).fill(390)),
    },
  });
  const tee = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71.2, slopeRating: 125, par: CARD_PARS.reduce((a, b) => a + b, 0) } });
  const { event, players } = await makeEvent(club, names.event, {
    status: "draft",
    stages: [{ playedOn: first }, { playedOn: last }],
    players: 8,
    event: {
      name: names.event,
      course: names.course,
      startOn: first,
      endOn: last,
      dates: formatDayRange(first, last, "en-GB"),
      shareToken: `larchmere-${randomBytes(6).toString("hex")}`,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: tee.id } });
  await prisma.stage.updateMany({ where: { eventId: event.id }, data: { courseId: course.id } });
  for (const [i, p] of players.entries()) await prisma.player.update({ where: { id: p.id }, data: { email: `entry-${i + 1}-${randomBytes(3).toString("hex").replace(/z/g, "y")}@example.invalid` } });
  return event;
}

/** The window as it is: nothing a person could not read may carry the fixture's mark. */
async function shoot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string, ground: string) {
  await page.waitForTimeout(500);
  const read = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((i) => ` ${i.value}`).join(""));
  expect(read, "the fixture's mark can be read in the picture").not.toMatch(/zz-/i);
  const w = page.viewportSize()!.width;
  await page.screenshot({ path: testInfo.outputPath(`${name}-${w}-${ground}.png`), fullPage: false });
}

/** A room opened afresh at a size, in the new frame: the phone's foot below 820, the rail above. */
async function openAt(page: Page, path: string, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${path}${NEW}`);
  await expect(page.locator(w > 820 ? ".sh-rail" : ".sp-foot"), `${path} is not in the frame at ${w}`).toBeVisible({ timeout: 30_000 });
  await page.locator("h1").first().waitFor({ state: "visible", timeout: 30_000 });
}

/** More, opened, where it is: the sheet at the foot of a phone, the panel of the desktop's rail. */
async function openMoreAt(page: Page) {
  const w = page.viewportSize()!.width;
  const more = page.getByRole("button", { name: "More", exact: true });
  await more.click();
  await expect(w > 820 ? page.locator(".sh-panel") : page.getByRole("dialog", { name: "More", exact: true })).toBeVisible();
}

/** The tabs, said: which one is the room she is in. */
async function current(page: Page): Promise<string> {
  const w = page.viewportSize()!.width;
  const mark = page.locator(w > 820 ? ".sh-rail" : ".sp-foot").locator('[aria-current="page"]').first();
  return ((await mark.textContent().catch(() => "")) ?? "").trim();
}

for (const ground of ["light", "dark"]) {
  const light = ground === "light";

  for (const [w, h] of SIZES) {
    test(`pictures: set up ${w} ${ground}`, async ({ page, context, baseURL }, testInfo) => {
      test.setTimeout(300_000);
      const mark = `zz-pic16a-up-${w}-${ground}`;
      const club = await makeClub(mark);
      try {
        const event = await makeIt(club, ground, NAMES);
        await signInWith(context, baseURL!, club.session, event.id);
        await openAt(page, "/dashboard", w, h);
        await shoot(page, testInfo, "1-home", ground);
        await openAt(page, "/registration", w, h);
        console.log(`CURRENT ${w} /registration: ${await current(page)}`);
        await shoot(page, testInfo, "2-entries-bar-at-rest", ground);
        if (light) {
          await openAt(page, "/foursomes", w, h);
          console.log(`CURRENT ${w} /foursomes: ${await current(page)}`);
          await shoot(page, testInfo, "3-tee-times", ground);
        }
        await openAt(page, "/registration", w, h);
        await openMoreAt(page);
        await shoot(page, testInfo, "4-more-open", ground);
      } finally {
        await prisma.organization.deleteMany({ where: { id: club.orgId } });
        await dropClub(mark);
      }
    });

    test(`pictures: publish, play and finish ${w} ${ground}`, async ({ page, context, baseURL }, testInfo) => {
      test.setTimeout(420_000);
      const mark = `zz-pic16a-pub-${w}-${ground}`;
      const club = await makeClub(mark);
      try {
        const event = await makeIt(club, ground, NAMES);
        await signInWith(context, baseURL!, club.session, event.id);
        await openAt(page, "/registration", w, h);
        await shoot(page, testInfo, "5-publish-before", ground);
        const publish = page.getByRole("button", { name: "Publish to players", exact: true }).first();
        await expect(publish, "the room offers no Publish").toBeVisible({ timeout: 30_000 });
        await publish.click();
        const dialog = page.getByRole("dialog", { name: /^Publish/ });
        await expect(dialog, "the press opened no dialog").toBeVisible({ timeout: 20_000 });
        await shoot(page, testInfo, "5-publish-dialog", ground);
        await dialog.getByRole("button", { name: "Publish to players" }).click();
        await expect
          .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { launchedAt: true } })).launchedAt !== null, { timeout: 40_000, message: "the press did not publish" })
          .toBe(true);
        await expect(dialog).toBeHidden({ timeout: 20_000 });
        await page.waitForTimeout(1500);
        await shoot(page, testInfo, "6-publish-after", ground);
        if (light) {
          await openAt(page, "/dashboard", w, h);
          await shoot(page, testInfo, "6-home-after-publish", ground);
        }
        await openAt(page, "/entry", w, h);
        console.log(`CURRENT ${w} /entry: ${await current(page)}`);
        await shoot(page, testInfo, "7-play-score-entry", ground);
        if (light) {
          await openAt(page, "/leaderboard", w, h);
          console.log(`CURRENT ${w} /leaderboard: ${await current(page)}`);
          await shoot(page, testInfo, "7-play-leaderboard", ground);
        }
        await prisma.event.update({ where: { id: event.id }, data: { status: "completed", completedAt: new Date() } });
        await openAt(page, "/reports", w, h);
        console.log(`CURRENT ${w} /reports: ${await current(page)}`);
        await shoot(page, testInfo, "8-finish-results", ground);
        if (light) {
          await openAt(page, "/money", w, h);
          console.log(`CURRENT ${w} /money: ${await current(page)}`);
          await shoot(page, testInfo, "8-finish-winners", ground);
        }
      } finally {
        await prisma.organization.deleteMany({ where: { id: club.orgId } });
        await dropClub(mark);
      }
    });
  }
}

/** 320 wide once: the longest names, the bar and the tabs at rest, and More open. */
test("pictures: 320 wide, long names", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const mark = "zz-pic16a-320";
  const club = await makeClub(mark);
  try {
    const event = await makeIt(club, "light", { ...NAMES, club: "Quillstone and Upper Merrowdown Golf and Country Club", event: "Quillstone and Upper Merrowdown Invitational Foursomes Championship" });
    await signInWith(context, baseURL!, club.session, event.id);
    await openAt(page, "/registration", 320, 568);
    await shoot(page, testInfo, "9-small-at-rest", "light");
    await openMoreAt(page);
    await shoot(page, testInfo, "9-small-more-open", "light");
    await page.getByRole("dialog", { name: "More", exact: true }).evaluate((el) => el.scrollTo(0, el.scrollHeight)).catch(() => undefined);
    await shoot(page, testInfo, "9-small-more-scrolled", "light");
  } finally {
    await prisma.organization.deleteMany({ where: { id: club.orgId } });
    await dropClub(mark);
  }
});
