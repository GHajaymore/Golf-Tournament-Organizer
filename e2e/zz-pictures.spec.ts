import { randomBytes } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signInWith, CARD_PARS, type Club } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { formatDayRange } from "../src/lib/domain/locale";
import { addDays } from "../src/lib/domain/round-dates";

/**
 * PICTURES OF THE DESKTOP FRAME FOR THE SIGN-OFF (RD-15, second set, 14 Dec 2026). Never merged.
 * Each is the window, not the whole page; each room is opened afresh at its size (a page is never resized once open).
 * Club, course, event and players are invented; the mark stays in ids, and a picture with "zz" on it, in its words or in a box, is
 * refused. The club is deleted by id, because its name no longer starts with the mark.
 *
 * The "before" event is READY TO PUBLISH: dates in words, a course with tees, eight entries.
 */
const ROOMS = [["home", "/dashboard"], ["event-details", "/event"], ["entries", "/registration"], ["score-entry", "/entry"]] as const;
const SIZES = [[1024, 768], [1280, 900], [1440, 900]] as const;
const STATES = ["before", "playing", "completed"] as const;
type State = (typeof STATES)[number];

async function makeIt(club: Club, state: State, ground: string, names: { club: string; event: string; course: string }) {
  const org = await prisma.organization.update({ where: { id: club.orgId }, data: { name: names.club, themeAppearance: ground } });
  const today = clubToday(org.timeZone);
  const first = { before: addDays(today, 12), playing: today, completed: addDays(today, -2) }[state];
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
  await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71.2, slopeRating: 125, par: CARD_PARS.reduce((a, b) => a + b, 0) } });
  const { event, stages, players } = await makeEvent(club, names.event, {
    status: { before: "draft", playing: "live", completed: "completed" }[state],
    stages: [{ playedOn: first }, { playedOn: last }],
    players: 8,
    event: {
      name: names.event,
      course: names.course,
      startOn: first,
      endOn: last,
      dates: formatDayRange(first, last, "en-GB"),
      shareToken: `larchmere-${randomBytes(6).toString("hex")}`,
      ...(state === "before" ? {} : { launchedAt: new Date() }),
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await prisma.stage.updateMany({ where: { eventId: event.id }, data: { courseId: course.id } });
  for (const [i, p] of players.entries()) await prisma.player.update({ where: { id: p.id }, data: { email: `entry-${i + 1}-${randomBytes(3).toString("hex").replace(/z/g, "y")}@example.invalid` } });
  for (const stage of state === "completed" ? stages : state === "playing" ? stages.slice(0, 1) : []) {
    for (const p of state === "completed" ? players : players.slice(0, 3)) await returnCard(event.id, stage.id, p.id);
  }
  return event;
}

/** The window as it is: nothing a person could not read may carry the fixture's mark. */
async function shoot(page: Page, file: string) {
  await page.waitForTimeout(400);
  const read = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((i) => ` ${i.value}`).join(""));
  expect(read, "the fixture's mark can be read in the picture").not.toMatch(/zz-/i);
  await page.screenshot({ path: file });
}

/** A room opened afresh at a size, so its rail's scroll is what she would see. */
async function openAt(page: Page, path: string, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${path}?stepper=1&build=1`);
  await expect(page.locator(path === "/tournaments" || path === "/roster" ? ".sh-bar" : ".sh-rail"), `${path} is not in the frame`).toBeVisible({ timeout: 30_000 });
}

const NAMES = { club: "Larchmere Golf Club", event: "Larchmere Autumn Championship", course: "Larchmere Links" };

for (const ground of ["light", "dark"]) {
  for (const state of STATES) {
    test(`pictures: ${state} ${ground}`, async ({ page, context, baseURL }, testInfo) => {
      test.setTimeout(420_000);
      const mark = `zz-pic15b-${state}-${ground}`;
      const club = await makeClub(mark);
      try {
        const event = await makeIt(club, state, ground, NAMES);
        await signInWith(context, baseURL!, club.session, event.id);
        for (const [name, path] of ROOMS) {
          for (const [w, h] of SIZES) {
            await openAt(page, path, w, h);
            await shoot(page, testInfo.outputPath(`${state}-${name}-${w}-${ground}.png`));
          }
        }
      } finally {
        await prisma.organization.deleteMany({ where: { id: club.orgId } });
        await dropClub(mark);
      }
    });
  }
}

/** The club's own screens, More open, no event open, and the longest names, on the "before" event that is ready to publish. */
for (const ground of ["light", "dark"]) {
  test(`pictures: the club's screens, More, no event, long names ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(420_000);
    const mark = `zz-pic15b-extra-${ground}`;
    const club = await makeClub(mark);
    try {
      const event = await makeIt(club, "before", ground, NAMES);
      await signInWith(context, baseURL!, club.session, event.id);
      for (const [name, path] of [["events", "/tournaments"], ["members", "/roster"], ["series", "/series"], ["club-settings", "/organization"]] as const) {
        for (const [w, h] of [[1024, 768], [1280, 900]] as const) {
          await openAt(page, path, w, h);
          await shoot(page, testInfo.outputPath(`club-${name}-${w}-${ground}.png`));
        }
      }
      for (const [w, h] of [[1024, 768], [1280, 900]] as const) {
        await openAt(page, "/registration", w, h);
        await page.getByRole("button", { name: "More", exact: true }).click();
        await expect(page.locator(".sh-panel")).toBeVisible();
        await shoot(page, testInfo.outputPath(`more-open-${w}-${ground}.png`));
      }
      // The same club with no event open: the bar alone.
      await (context as BrowserContext).clearCookies({ name: "ng_active_event" });
      for (const [name, path] of [["events", "/tournaments"], ["members", "/roster"]] as const) {
        await openAt(page, path, 1280, 900);
        await shoot(page, testInfo.outputPath(`no-event-${name}-1280-${ground}.png`));
      }
      // A long club and event name at 1024.
      await prisma.organization.update({ where: { id: club.orgId }, data: { name: "Quillstone and Upper Merrowdown Golf and Country Club" } });
      await prisma.event.update({ where: { id: event.id }, data: { name: "Quillstone and Upper Merrowdown Invitational Foursomes Championship" } });
      await signInWith(context, baseURL!, club.session, event.id);
      for (const [name, path] of [["entries", "/registration"], ["score-entry", "/entry"]] as const) {
        await openAt(page, path, 1024, 768);
        await shoot(page, testInfo.outputPath(`long-${name}-1024-${ground}.png`));
      }
    } finally {
      await prisma.organization.deleteMany({ where: { id: club.orgId } });
      await dropClub(mark);
    }
  });
}
