import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, CARD_PARS, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * THE FLIGHT PICKER ON ENTRIES SAYS WHICH FLIGHT IS ON WHICH TEES (B174).
 *
 * Moving a player to a flight on other tees is refused with "choose a flight on the same tees", and the way out is the
 * picker in the player's row — which listed the flights by name alone. Pressed as the secretary with a late entrant in
 * no flight: open Entries, open the picker, read each option. The tees are read from the fixture's own rows, never
 * assumed: Flight A claims Blue, Flight B claims none and plays the tournament's White.
 */

const MARK = "zz-flighttees-label";
const LATE = "Isolde Ravensworth";
let club: Club;
let eventId = "";
const ids = { courseId: "" };

test.beforeAll(async () => {
  await dropClub(MARK);
  club = await makeClub(MARK);
  const made = await makeEvent(club, "Club Medal", { status: "live", stages: [{}], players: 4, flights: 2, event: { flightsConfirmed: true } });
  eventId = made.event.id;
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${MARK} Hollins Moss`,
      pars: JSON.stringify(CARD_PARS),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      yards: JSON.stringify(new Array(18).fill(380)),
    },
  });
  ids.courseId = course.id;
  const blue = await prisma.tee.create({ data: { courseId: course.id, name: "Blue", gender: "any", courseRating: 71.5, slopeRating: 125, par: CARD_PARS.reduce((a, b) => a + b, 0) } });
  const white = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 69.8, slopeRating: 120, par: CARD_PARS.reduce((a, b) => a + b, 0) } });
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  await prisma.event.update({ where: { id: eventId }, data: { courseId: course.id, course: course.name, defaultTeeId: white.id, teePolicy: "flight" } });
  await prisma.group.update({ where: { id: made.flights[0].id }, data: { teeId: blue.id } });
  await prisma.player.create({ data: { eventId, name: LATE, email: `${MARK}-late@example.invalid`, handicap: 12, seed: 9, status: "confirmed" } });
});

test.afterAll(async () => {
  try {
    await prisma.tee.deleteMany({ where: { courseId: ids.courseId } }).catch(() => {});
    await dropClub(MARK);
    await prisma.course.deleteMany({ where: { id: ids.courseId } }).catch(() => {});
  } finally {
    await prisma.$disconnect();
  }
});

test("the organizer opens the flight picker on Entries and sees each flight's tees", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  await signIn(context, baseURL!, club, eventId);
  try {
    const page = await context.newPage();
    watchPageErrors(page, errors, "organizer");
    // Read from the fixture, never assumed: the names the picker must carry.
    const flights = await prisma.group.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { name: true, teeId: true } });
    const own = await prisma.tee.findUniqueOrThrow({ where: { id: flights[0].teeId! }, select: { name: true } });
    expect(flights[1].teeId, "the fixture's second flight claims no set").toBeNull();
    const dflt = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { defaultTeeId: true } });
    const tournaments = await prisma.tee.findUniqueOrThrow({ where: { id: dflt.defaultTeeId! }, select: { name: true } });

    await page.goto(`/registration?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();

    const picker = page.getByLabel(`Flight for ${LATE}`);
    await expect(picker).toBeVisible();
    const options = picker.locator("option");
    await expect(options.nth(0), "the prompt stays as it was").toHaveText("Choose a flight");
    await expect(options.nth(1), "a flight with its own set names it").toHaveText(`Flight A · ${own.name} tees`);
    await expect(options.nth(2), "a flight with none names the tournament's").toHaveText(`Flight B · ${tournaments.name} tees`);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await context.close();
  }
});
