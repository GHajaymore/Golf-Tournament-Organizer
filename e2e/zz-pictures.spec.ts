import { test, expect, type Locator, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signInWith } from "./rounds-fixture";
import { EventScreen } from "./console/event";
import { openDisclosure } from "./console/index";
import { CARD_PARS, CARD_SI } from "./standard-setup-proof";

/**
 * PICTURES OF EVENT DETAILS FOR THE SIGN-OFF (RD-07, 14 Dec 2026). Never merged.
 * Each is the window, not the whole page. The club, its course and its event carry invented names; the mark stays in ids and
 * addresses, and a picture with "zz" on it is refused. The club is deleted by id, because its name no longer starts with the mark.
 */
type Club = Awaited<ReturnType<typeof makeClub>>;
const PAR = CARD_PARS.reduce((a, b) => a + b, 0);
const DAY = "2027-05-15";
let madeNo = 0;
const tee = (courseId: string, name: string, gender: string, courseRating: number, slopeRating: number, position: number) => ({ courseId, name, gender, courseRating, slopeRating, par: PAR, position });

/** The club's home course with three sets, and a one-day event on it. `standing`: the club has its standard tees for the course. */
async function eventHere(club: Club, opts: { standing: boolean; status?: string }) {
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: "Larchmere Links",
      city: "Invented Bay",
      pars: JSON.stringify(CARD_PARS),
      yards: JSON.stringify(CARD_PARS.map((p) => p * 95)),
      strokeIndex: JSON.stringify(CARD_SI),
      source: "manual",
    },
  });
  await prisma.tee.create({ data: tee(course.id, "Blue", "men", 73.5, 135, 0) });
  const white = await prisma.tee.create({ data: tee(course.id, "White", "any", 71, 128, 1) });
  await prisma.tee.create({ data: tee(course.id, "Red", "women", 70.1, 121, 2) });
  if (opts.standing) await prisma.course.update({ where: { id: course.id }, data: { standingTeeId: white.id } });
  await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: course.id } });
  const made = await makeEvent(club, "Saturday Stroke Play", {
    status: opts.status ?? "draft",
    stages: [{ playedOn: DAY }],
    event: {
      name: "Saturday Stroke Play",
      startOn: DAY,
      endOn: DAY,
      dates: "May 15, 2027",
      regDeadline: "2027-05-14",
      courseId: course.id,
      course: course.name,
      city: "Invented Bay",
      shareToken: `larchmere-${madeNo++}-${Date.now()}`,
      defaultTeeId: opts.standing ? white.id : null,
      ...(opts.status === "live" ? { launchedAt: new Date() } : {}),
    },
  });
  await prisma.eventCourse.create({ data: { eventId: made.event.id, courseId: course.id } });
  return made;
}

const SIZES = [[393, 852], [1280, 900]] as const;

/** One window at each size. `at` is put near the top, under whatever the page keeps there; with none, the page is at its top. */
async function shoot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string, ground: string, at: Locator | null = null) {
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(200);
    if (at) {
      await at.evaluate((el) => {
        el.scrollIntoView({ block: "start" });
        window.scrollBy(0, -140);
      });
    } else await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    expect(await page.locator("body").innerText(), "the fixture's mark can be read in the picture").not.toMatch(/zz/i);
    await page.screenshot({ path: testInfo.outputPath(`${name}-${w}-${ground}.png`) });
  }
}

/** One club with an invented name, on the ground asked for, gone at the end whatever happened. */
async function withClub(mark: string, ground: string, run: (club: Club) => Promise<void>) {
  const club = await makeClub(mark);
  try {
    await prisma.organization.update({ where: { id: club.orgId }, data: { name: "Larchmere Golf Club", themeAppearance: ground } });
    await run(club);
  } finally {
    await prisma.organization.deleteMany({ where: { id: club.orgId } });
    await dropClub(mark);
  }
}

for (const ground of ["light", "dark"]) {
  test(`pictures: standard ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic-std-${ground}`, ground, async (club) => {
      const { event } = await eventHere(club, { standing: true });
      await signInWith(context, baseURL!, club.session, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await expect(screen.row("tees")).toContainText("White");
      await shoot(page, testInfo, "1-standard", ground);
      for (const id of ["name", "date", "course", "tees"] as const) {
        await screen.change(id);
        await shoot(page, testInfo, `2-open-${id}`, ground, screen.row(id));
        await screen.dock().getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(screen.editor(id)).toHaveCount(0);
      }
      await openDisclosure(screen.customise());
      await expect(screen.row("money")).toBeVisible();
      await shoot(page, testInfo, "3-customise", ground, screen.customise());
      await shoot(page, testInfo, "3-customise-end", ground, screen.row("leaderboard"));
    });
  });

  test(`pictures: tees asked ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic-ask-${ground}`, ground, async (club) => {
      const { event } = await eventHere(club, { standing: false });
      await signInWith(context, baseURL!, club.session, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await expect(screen.editor("tees")).toBeVisible();
      await shoot(page, testInfo, "4-tees-asked", ground);
      await screen.save("tees").click();
      await expect(screen.refusal()).toBeVisible();
      await shoot(page, testInfo, "5-refused", ground, screen.row("tees"));
    });
  });

  test(`pictures: after the first score ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic-lock-${ground}`, ground, async (club) => {
      const { event, stages, players } = await eventHere(club, { standing: true, status: "live" });
      await returnCard(event.id, stages[0].id, players[0].id);
      await signInWith(context, baseURL!, club.session, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await expect(screen.row("tees")).toHaveAttribute("data-row-state", "locked");
      await shoot(page, testInfo, "6-locked", ground);
      await openDisclosure(screen.customise());
      await expect(screen.row("money")).toBeVisible();
      await shoot(page, testInfo, "6-locked-customise", ground, screen.customise());
    });
  });
}
