import { randomBytes } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signInWith } from "./rounds-fixture";
import { EventScreen } from "./console/event";
import { openDisclosure } from "./console/index";
import { CARD_PARS, CARD_SI } from "./standard-setup-proof";

/**
 * PICTURES OF EVENT DETAILS AND HOME'S "STILL TO SET UP" FOR THE SIGN-OFF (RD-07, 14 Dec 2026, third set). Never merged.
 * Each is the whole page (full page: the window where the page is shorter). A fresh load at each size. The club, its course and its
 * event carry invented names; the mark stays in ids and addresses, and a picture with "zz" on it is refused.
 */
type Club = Awaited<ReturnType<typeof makeClub>>;
const PAR = CARD_PARS.reduce((a, b) => a + b, 0);
const DAY = "2027-05-15";
const SIZES = [[393, 852], [1280, 900]] as const;
const tee = (courseId: string, name: string, gender: string, courseRating: number, slopeRating: number, position: number) => ({ courseId, name, gender, courseRating, slopeRating, par: PAR, position });

/** The club's home course with three sets, and a one-day event on it with eight entries. `standing`: the club has its standard tees. */
async function eventHere(club: Club, opts: { standing: boolean; status?: string; voiceEntry: boolean }) {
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
    players: 8,
    event: {
      name: "Saturday Stroke Play",
      startOn: DAY,
      endOn: DAY,
      dates: "May 15, 2027",
      regDeadline: "2027-05-14",
      courseId: course.id,
      course: course.name,
      city: "Invented Bay",
      shareToken: `larchmere-${randomBytes(6).toString("hex")}`,
      defaultTeeId: opts.standing ? white.id : null,
      voiceEntry: opts.voiceEntry,
      ...(opts.status === "live" ? { launchedAt: new Date() } : {}),
    },
  });
  await prisma.eventCourse.create({ data: { eventId: made.event.id, courseId: course.id } });
  for (const [i, p] of made.players.entries()) await prisma.player.update({ where: { id: p.id }, data: { email: `entry-${i + 1}-${randomBytes(3).toString("hex").replace(/z/g, "y")}@example.invalid` } });
  return made;
}

/** The page as it is: nothing a person could not read may carry the fixture's mark. */
async function shoot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string, ground: string) {
  await page.waitForTimeout(500);
  const read = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((i) => ` ${i.value}`).join(""));
  expect(read, "the fixture's mark can be read in the picture").not.toMatch(/zz-/i);
  const w = page.viewportSize()!.width;
  await page.screenshot({ path: testInfo.outputPath(`${name}-${w}-${ground}-window.png`) });
  await page.screenshot({ path: testInfo.outputPath(`${name}-${w}-${ground}-fullpage.png`), fullPage: true });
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

/** The screen opened afresh at a size. */
async function openAt(page: Page, screen: EventScreen, w: number, h: number, asked = "") {
  await page.setViewportSize({ width: w, height: h });
  await screen.open(asked);
}

for (const ground of ["light", "dark"]) {
  const light = ground === "light";

  test(`pictures: standard ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    await withClub(`zz-pic7c-std-${ground}`, ground, async (club) => {
      const { event } = await eventHere(club, { standing: true, voiceEntry: false });
      await signInWith(context, baseURL!, club.session, event.id);
      const screen = new EventScreen(page);
      for (const [w, h] of SIZES) {
        await openAt(page, screen, w, h);
        await expect(screen.row("tees")).toContainText("White");
        await shoot(page, testInfo, "1-standard", ground);
        for (const id of light ? (["course", "tees"] as const) : (["course"] as const)) {
          await screen.change(id);
          await shoot(page, testInfo, `2-open-${id}`, ground);
          await screen.dock().getByRole("button", { name: "Cancel", exact: true }).click();
          await expect(screen.editor(id)).toHaveCount(0);
        }
        await openDisclosure(screen.customise());
        await expect(screen.row("money")).toBeVisible();
        await shoot(page, testInfo, "3-customise", ground);
      }
      // HOME: the event's home, with what is still to set up. Best effort: a miss here must not lose the pictures above.
      for (const [w, h] of SIZES) {
        try {
          await page.setViewportSize({ width: w, height: h });
          await page.goto("/dashboard?stepper=1&build=1");
          await page.locator("h1").first().waitFor({ state: "visible", timeout: 30_000 });
          await shoot(page, testInfo, "7-home", ground);
        } catch (e) {
          console.log(`HOME PICTURE MISSED at ${w}: ${String(e).slice(0, 200)}`);
        }
      }
    });
  });

  test(`pictures: dictated ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic7c-dic-${ground}`, ground, async (club) => {
      const { event } = await eventHere(club, { standing: true, voiceEntry: true });
      await signInWith(context, baseURL!, club.session, event.id);
      const screen = new EventScreen(page);
      for (const [w, h] of SIZES) {
        await openAt(page, screen, w, h);
        await shoot(page, testInfo, "4-dictated-closed", ground);
        await openDisclosure(screen.customise());
        await expect(screen.row("scores")).toBeVisible();
        await shoot(page, testInfo, "4-dictated-customise", ground);
      }
    });
  });

  test(`pictures: tees asked ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic7c-ask-${ground}`, ground, async (club) => {
      const { event } = await eventHere(club, { standing: false, voiceEntry: false });
      await signInWith(context, baseURL!, club.session, event.id);
      const screen = new EventScreen(page);
      for (const [w, h] of SIZES) {
        await openAt(page, screen, w, h);
        await expect(screen.editor("tees")).toBeVisible();
        await shoot(page, testInfo, "5-tees-asked", ground);
        if (light) {
          await screen.save("tees").click();
          await expect(screen.refusal()).toBeVisible();
          await shoot(page, testInfo, "5-refused", ground);
        }
      }
    });
  });

  test(`pictures: after the first score ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic7c-lock-${ground}`, ground, async (club) => {
      const { event, stages, players } = await eventHere(club, { standing: true, status: "live", voiceEntry: false });
      await returnCard(event.id, stages[0].id, players[0].id);
      await signInWith(context, baseURL!, club.session, event.id);
      const screen = new EventScreen(page);
      for (const [w, h] of SIZES) {
        await openAt(page, screen, w, h);
        await expect(screen.row("tees")).toHaveAttribute("data-row-state", "locked");
        await shoot(page, testInfo, "6-locked", ground);
        await openDisclosure(screen.customise());
        await expect(screen.row("money")).toBeVisible();
        await shoot(page, testInfo, "6-locked-customise", ground);
      }
    });
  });
}
