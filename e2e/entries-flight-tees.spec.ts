import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, closeAll, type Locator } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, CARD_PARS, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { arrowAndWords } from "./select-arrow";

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

/**
 * A PLAYER'S ROW ON ENTRIES IS WHOLE AT A 1280 WINDOW (27 Dec 2026). The table asked for 973px and had 582 beside the Add box, so the
 * address was cut and the phone, the flight and Remove were past the edge. The address and the phone now stand under the name. A club of
 * its own, with every column there is: a set of tees each, a player with a long name, a home club and a phone in no flight yet, and a
 * guest, whose way in is their player link. Remove is asked and answered Keep, so nothing is saved. The picture is for a person to look at.
 */
test("a player's row on Entries is whole at 1280: every box, the flight and Remove are on the screen", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one project: the width named is a laptop's, 1280");
  test.setTimeout(120_000);
  const mark = "zz-entryrow";
  await dropClub(mark);
  const its = await makeClub(mark);
  const desk = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
  let courseId = "";
  try {
    const { event } = await makeEvent(its, "Club Medal", { stages: [{}], players: 4, flights: 2, event: { flightsConfirmed: true } });
    const course = await prisma.course.create({
      data: {
        organizationId: its.orgId,
        name: `${mark} Hollins Moss`,
        pars: JSON.stringify(CARD_PARS),
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        yards: JSON.stringify(new Array(18).fill(380)),
      },
    });
    courseId = course.id;
    const white = await prisma.tee.create({ data: { courseId, name: "White", gender: "any", courseRating: 69.8, slopeRating: 120, par: CARD_PARS.reduce((a, b) => a + b, 0) } });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
    await prisma.event.update({ where: { id: event.id }, data: { courseId, course: course.name, defaultTeeId: white.id, teePolicy: "own" } });
    const long = "Zz Bartholomew Featherstonehaugh-Cholmondeley";
    const email = `${mark}-bartholomew.featherstonehaugh@example.invalid`;
    await prisma.player.create({ data: { eventId: event.id, name: long, email, phone: "555-0100", homeClub: "Zz Hollins Moss", handicap: 12.4, seed: 9, status: "confirmed" } });
    const guest = "Zz Visiting Guest";
    await prisma.player.create({ data: { eventId: event.id, name: guest, email: "", standing: "guest", handicap: 18, seed: 10, status: "confirmed" } });
    await signIn(desk, baseURL!, its, event.id);
    const page = await desk.newPage();
    await page.goto(`/registration?bust=${Date.now()}`);
    await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();
    expect(page.viewportSize()!.width, "the width this is about").toBe(1280);

    const list = page.locator(".table-scroll", { has: page.getByLabel("Select everyone in Confirmed field") });
    const row = (name: string) => list.locator("tbody tr").filter({ hasText: name }).first();
    const whole = async (what: Locator, says: string) => {
      await expect(what, `${says} is not drawn`).toBeVisible();
      const edge = (await list.boundingBox())!;
      const box = (await what.boundingBox())!;
      expect(box.x, `${says} starts left of the list`).toBeGreaterThanOrEqual(edge.x - 1);
      expect(box.x + box.width, `${says} is cut at the edge of the list`).toBeLessThanOrEqual(Math.min(1280, edge.x + edge.width) + 1);
      return box;
    };
    const player = row(long);
    await player.scrollIntoViewIfNeeded();
    const name = await whole(player.getByText(long).first(), "the name");
    const address = page.getByLabel(`Email for ${long}`);
    await expect(address).toHaveValue(email);
    expect((await whole(address, "the address")).y, "the address is not under the name").toBeGreaterThan(name.y);
    await whole(player.getByText("555-0100"), "the phone");
    await whole(player.getByText("Zz Hollins Moss"), "the home club");
    await whole(player.getByText("show name on public pages"), "the name's own tick");
    await whole(page.getByLabel(`Tees for ${long}`), "the tees");
    await whole(page.getByLabel(`Handicap for ${long}`), "the handicap");
    await whole(page.getByLabel(`Handicap index for ${long}`), "9 or 18 holes");
    await whole(page.getByLabel(`Flight for ${long}`), "the flight");
    const remove = player.getByRole("button", { name: `Remove ${long} from the field` });
    await whole(remove, "Remove");
    await whole(row(guest).getByRole("button", { name: `for ${guest}` }), "the guest's player link");
    await whole(list.locator("table"), "the whole table");
    const pictures = join("test-results", "standard-setup-under-ten-names");
    mkdirSync(pictures, { recursive: true });
    await list.screenshot({ path: join(pictures, "entries-1280.png"), animations: "disabled" });

    // The arrow of a drop-down stands beside its words, never over them, whatever the window; and the words it is known by are whole.
    for (const at of [1280, 1440, 1138, 1024, 834, 768, 393, 360, 320]) {
      await page.setViewportSize({ width: at, height: 800 });
      for (const [box, needs] of [[`Tees for ${long}`, "White"], [`Handicap index for ${long}`, "18h"], [`Flight for ${long}`, "Choose a flight"]] as const) {
        const { says, wordsEnd, whole: end, cutAt, arrowStarts } = await arrowAndWords(page, box, needs);
        expect(says, `CONTROL: the box begins with "${needs}"`).toContain(needs);
        expect(wordsEnd, `at ${at}px the arrow is drawn over "${says}"`).toBeLessThanOrEqual(arrowStarts - 1);
        expect(end, `at ${at}px "${needs}" is cut`).toBeLessThanOrEqual(cutAt);
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });

    await remove.click();
    await whole(player.getByRole("button", { name: "Remove", exact: true }), "Remove, asked");
    await whole(player.getByRole("button", { name: "Keep" }), "Keep");
    await player.getByRole("button", { name: "Keep" }).click();
    await expect(remove, "Keep did not put the press back").toBeVisible();
  } finally {
    await closeAll(desk);
    await prisma.tee.deleteMany({ where: { courseId } }).catch(() => {});
    await dropClub(mark);
    await prisma.course.deleteMany({ where: { id: courseId } }).catch(() => {});
  }
});
