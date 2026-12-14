import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signInWith } from "./rounds-fixture";
import * as events from "./console/events";
import { pageSidewaysPx } from "./overflow";
import { pressRadio } from "./press-radio";
import { CARD_PARS, CARD_SI } from "./standard-setup-proof";
import { ladiesTeeFor, teeIdFor } from "../src/lib/domain/handicap";
import { addDays } from "../src/lib/domain/round-dates";

/**
 * THE CREATE, IN THE NEW LOOK (RD-06): four lines each already answered with its source, one Change that opens that line only,
 * one button, and the plan's one-event limit said before any typing. Walked as the secretary would, at phone and laptop size.
 *
 *   journey: set up an event. Who: the secretary. Just before: the club has a home course (or none); just after: the event is a
 *   draft on Registration, as the old create left it.
 *
 * The room is behind its "building" flag, so the doors are reached in the preview's address (`consoleUrl(.., "build")`).
 * The fixture is one zz-marked club per test, invented names, `@example.invalid`, dropped in a `finally`.
 * Memory: light (one page, one club, no second context).
 */

const CARD = (organizationId: string, name: string) => ({
  organizationId,
  name,
  city: "Invented Bay",
  pars: JSON.stringify(CARD_PARS),
  yards: JSON.stringify(CARD_PARS.map((p) => p * 95)),
  strokeIndex: JSON.stringify(CARD_SI),
  source: "manual",
});
const PAR = CARD_PARS.reduce((a, b) => a + b, 0);
const tee = (courseId: string, name: string, gender: string, courseRating: number, slopeRating: number) => ({ courseId, name, gender, courseRating, slopeRating, par: PAR });

/** A club with a home course: `standing` names the set it plays from, or null for a club that never said. */
async function clubWithCourse(mark: string, tees: "standing" | "none-said" | "unrated") {
  const club = await makeClub(mark);
  const course = await prisma.course.create({ data: CARD(club.orgId, `${mark} Larchmere Links`) });
  const ids = { white: "", red: "" };
  if (tees === "unrated") {
    await prisma.tee.create({ data: tee(course.id, "Green", "any", 0, 0) });
  } else {
    await prisma.tee.create({ data: tee(course.id, "Blue", "men", 73.5, 135) });
    const white = await prisma.tee.create({ data: tee(course.id, "White", "any", 71, 128) });
    ids.white = white.id;
    ids.red = (await prisma.tee.create({ data: tee(course.id, "Red", "women", 70.1, 121) })).id;
    if (tees === "standing") await prisma.course.update({ where: { id: course.id }, data: { standingTeeId: white.id } });
  }
  await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: course.id } });
  return { club, course, ids };
}

async function enter(page: Page, context: Parameters<typeof signInWith>[0], baseURL: string, session: string) {
  await signInWith(context, baseURL, session, "");
  return events.open(page, "new");
}

const noSidewaysScroll = async (page: Page) => (await pageSidewaysPx(page)) <= 0;

test.describe("the create, in the new look", () => {
  test("four answered lines with their sources, one button, and an event made with no typing", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-rd06-std-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    try {
      const { club, course, ids } = await clubWithCourse(mark, "standing");
      await prisma.organization.update({ where: { id: club.orgId }, data: { themeAppearance: "light" } });
      const create = await enter(page, context, baseURL!, club.session);

      // The whole screen wears the club's own ground, with the true way out, and the dock on the window's foot.
      await expect(page.locator("#create-ground")).toHaveAttribute("data-appearance", "light");
      const ground = await page.locator("#create-ground main").evaluate((el) => getComputedStyle(el).backgroundColor);
      const lit = (ground.match(/\d+/g) ?? []).slice(0, 3).map(Number);
      expect(Math.min(...lit), `the club chose light and the page is ${ground}`).toBeGreaterThan(200);
      await expect(page.getByRole("link", { name: "Your events", exact: true })).toHaveAttribute("href", "/choose?stay=1");
      await expect(page.getByText("Set it up yourself"), "a second door to the same form").toHaveCount(0);
      expect(await create.locator("[data-dock]").evaluate((el) => getComputedStyle(el).bottom), "room is kept for a tab bar this door does not have").toBe("0px");

      const said = await events.answers(create);
      expect(said.what, "What is not the standard one-day event, said to be so").toMatch(/One round of stroke play.*standard one-day event/i);
      expect(said.when, "When is not the next Saturday").toMatch(/next Saturday/i);
      expect(said.when, "the day entries close is not said").toMatch(/Entries close/);
      expect(said.where, "Where is not the home course").toContain(`${mark} Larchmere Links`);
      expect(said.where).toMatch(/home course/i);
      expect(said.tees, "Tees do not say who plays what").toContain("White for men, Red for women");
      expect(said.tees, "Tees do not say where they came from").toContain("Your standard for this course");
      // Underlined, so Change is not read as one more answer.
      expect(await events.row(create, "tees").getByRole("button", { name: "Change Tees" }).evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe("underline");
      const first = await (await events.firstDay(create)).inputValue();
      await create.getByRole("button", { name: "Cancel", exact: true }).click();

      // One button, and the one line over it: never an empty box to fill.
      await expect(create.locator("[data-dock] .c-primary")).toHaveCount(1);
      await expect(create.locator("[data-dock]")).toContainText("Players see nothing until you publish.");
      await expect(create, "the old 'Set for you' list is still drawn").not.toContainText("Set for you");
      expect(await noSidewaysScroll(page), "the screen scrolls sideways").toBe(true);

      if (testInfo.project.name === "phone") {
        for (const id of ["what", "when", "where", "tees"] as const) {
          const box = await events.row(create, id).getByRole("button", { name: /^Change/ }).boundingBox();
          expect(box!.height, `Change on ${id} is under 44px`).toBeGreaterThanOrEqual(44);
        }
      }

      // One Change opens its line only: the others stay as they were, and the dock offers Save and Cancel for it.
      await events.change(create, "when");
      await expect(create.getByLabel(/^First (day|week)$/)).toBeVisible();
      await expect(create.getByLabel("Name", { exact: true }), "a second line opened with the first").toHaveCount(0);
      await expect(create.locator("[data-dock]").getByRole("button", { name: "Save date", exact: true }), "Save does not say what it saves").toBeVisible();
      await create.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(create.getByLabel(/^First (day|week)$/)).toHaveCount(0);

      await events.createButton(create).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      const made = await prisma.event.findFirst({ where: { organizationId: club.orgId }, select: { status: true, courseId: true, defaultTeeId: true, teePolicy: true, regDeadline: true } });
      expect(made, "no event was made").not.toBeNull();
      expect(made!.status).toBe("draft");
      expect(made!.courseId, "the home course is not the event's course").toBe(course.id);
      // What the lines said is what is stored: White, the women on their own, and entries closing the day before.
      expect(made!.defaultTeeId, "the tees the line named are not the event's").toBe(ids.white);
      expect(made!.teePolicy).toBe("own");
      const plays = (gender: string) => teeIdFor(made!.teePolicy, null, null, made!.defaultTeeId, () => true, ladiesTeeFor(gender, ids.red));
      expect([plays("men"), plays("women")], "the line said White for men, Red for women").toEqual([ids.white, ids.red]);
      expect(made!.regDeadline, "the day entries close is not the one the line said").toBe(addDays(first, -1));
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("a club with no course: Where says Decide later, the tees wait for a course, and the event is still made", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-rd06-none-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    try {
      const club = await makeClub(mark);
      const create = await enter(page, context, baseURL!, club.session);
      const said = await events.answers(create);
      expect(said.where, "Where does not say Decide later").toContain("Decide later");
      expect(said.tees, "Tees do not say they wait for a course").toContain("Chosen once there is a course");
      await expect(events.row(create, "tees").getByRole("button", { name: /^(Change|Choose) Tees$/ }), "a line the app cannot change offers a Change").toHaveCount(0);
      await expect(events.row(create, "tees").getByRole("link", { name: /^Add course/ }), "the tees wait for a course and no way to it is given").toHaveAttribute("href", /^\/courses(\?|$)/);

      // The name is the title, with a Change of its own: one press, the box has the keyboard, and What says nothing of it.
      const fresh = `${mark} Autumn Medal`;
      const suggested = await events.readName(create);
      expect(suggested).not.toBe(fresh);
      await create.getByRole("button", { name: "Change the name", exact: true }).click();
      await expect(create.getByLabel("Name", { exact: true })).toBeFocused();
      await create.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(events.title(create)).toHaveText(suggested);
      await events.setName(create, fresh);
      await expect(events.title(create)).toHaveText(fresh);
      await expect(create).toContainText("Saved.");
      await expect(create, "there is no event yet to save it for").not.toContainText("Saved for this event");
      await events.createButton(create).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      const made = await prisma.event.findFirst({ where: { organizationId: club.orgId }, select: { courseId: true, status: true, name: true } });
      expect(made, "no event was made").not.toBeNull();
      expect(made!.courseId).toBeNull();
      expect(made!.name, "the name typed is not the event's").toBe(fresh);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("a course whose tees cannot be chosen is said in the Tees line, with the way to Courses, and Create still goes on", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-rd06-nocard-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    try {
      const { club } = await clubWithCourse(mark, "unrated");
      const create = await enter(page, context, baseURL!, club.session);
      await expect(events.row(create, "tees")).toContainText("Not chosen yet");
      await expect(events.row(create, "tees").getByRole("link", { name: /^Add tees/ })).toHaveAttribute("href", /^\/courses(\?|$)/);
      await events.createButton(create).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      expect(await prisma.event.count({ where: { organizationId: club.orgId } })).toBe(1);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("tees the club never chose are asked, Create without an answer makes nothing and says so, Decide later lets it through", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-rd06-asks-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    try {
      const { club } = await clubWithCourse(mark, "none-said");
      const create = await enter(page, context, baseURL!, club.session);
      const tees = events.row(create, "tees");
      await expect(tees, "the tees question is not asked, lit, on arrival").toContainText("Which tees do your men play from?");
      await expect(create.locator("[data-dock]"), "the dock does not say one question is left").toContainText("One question left: the tees.");
      // Decide later is offered, and last.
      const radios = tees.getByRole("radio");
      await expect(radios.last()).toHaveAccessibleName(/^Decide later/);
      // The women's tees on this card are said, never chosen for the men.
      await expect(tees).toContainText("Red");

      await events.createButton(create).click();
      await expect(events.refusal(create)).toContainText("Choose the tees, or Decide later.");
      expect(await prisma.event.count({ where: { organizationId: club.orgId } }), "an event was made with the tees unanswered").toBe(0);

      // An answer can be changed again, and may be kept as the course's standard.
      const every = tees.getByLabel(/^Use these for every new event at /);
      await pressRadio(tees.getByRole("radio", { name: /^Blue/ }));
      await expect(every).toBeChecked();
      await pressRadio(tees.getByRole("radio", { name: /^White/ }));
      await expect(every).toBeVisible();

      await pressRadio(radios.last());
      await expect(create.locator("[data-dock]"), "the dock still says the tees are a question").not.toContainText("One question left");
      await events.createButton(create).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      expect(await prisma.event.count({ where: { organizationId: club.orgId } })).toBe(1);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("a club at its plan's one event is told before any typing, with the way to that event, and may still start a knockout or a league", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const mark = `zz-rd06-limit-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    try {
      const club = await makeClub(mark, { plan: "free", planTermsApply: true });
      const running = await makeEvent(club, "Spring Medal", { status: "draft", stages: [{}], players: 0 });
      await signInWith(context, baseURL!, club.session, "");
      const create = await events.open(page, "new");
      const limit = create.locator("[data-create-limit]");
      await expect(limit).toContainText("One event at a time");
      await expect(limit).toContainText("A knockout or a league does not count. Start one below.");
      await expect(limit.locator("[data-setup-row]").filter({ hasText: running.event.name })).toBeVisible();
      // The create is under it with a knockout already chosen, and offers nothing this limit would refuse.
      await expect(events.row(create, "what")).toContainText("knockout");
      await events.change(create, "what");
      const kinds = events.row(create, "what").getByRole("radio");
      await expect(kinds).toHaveCount(2);
      await expect(kinds.first()).toHaveAccessibleName(/^A knockout/);
      await expect(kinds.last()).toHaveAccessibleName(/^A league/);
      await create.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(create.getByRole("link", { name: /^See plans/ })).toHaveAttribute("href", /^\/organization(\?[^#]*)?#plan$/);
      await expect(create.locator("[data-dock] .c-primary")).toHaveCount(1);
      expect(await noSidewaysScroll(page), "the screen scrolls sideways").toBe(true);

      await create.getByRole("button", { name: `Go to ${running.event.name}`, exact: true }).click();
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 60_000, message: "the running event was not opened" }).not.toBe("/new");
      expect(await prisma.event.count({ where: { organizationId: club.orgId } }), "looking at the create made an event").toBe(1);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });
});
