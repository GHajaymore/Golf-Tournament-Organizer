import { test, expect, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, centre, addDays, dayIn, openRound } from "./rounds-fixture";

/**
 * P-COPY-CARD, AS THE SECRETARY MEETS IT (hard cases, written before the build, 22 Dec 2026; the Golf Product Lead's ruling of
 * 22 Dec, rows E1 and E1b).
 *
 * E1. The spring medal was played at the club's course. The secretary finds hole 7 is a par 4, not a 3, and the index of
 * holes 4 and 9 the wrong way round, corrects the card on the Courses list and answers "Keep those results as they were", as
 * they should: the medal was played to the old card. Then, from the home, Copy last event makes next spring's medal. Before the
 * press the card says the medal was played on an older card and the copy plays today's; after it, the copy is to be played on
 * the card the club has now (Committee Procedures 5A: a competition's terms are its own). Today the copy carries last year's
 * card, because keeping the results gave the medal the old card as its own and cut it from the course, and the copy copies both.
 *
 * E1b. The same, and then the course is removed from the club's courses. The copy has no course and no card (a removed course
 * is one the club stopped standing behind), so the Copy card says so before the press and the copy's Event details asks for
 * its course.
 *
 * BY HAND, from the holes:
 *   the old card    4 4 3 5 4 4 3 4 5 | 4 3 4 4 5 3 4 4 4   36 + 35 = 71
 *   corrected       hole 7 a par 4                           36 + 1 + 35 = 72
 * What the copy's Rounds & formats must draw for Round 1 in E1: "18 holes · par 72", hole 7 a 4. The course as a printed card
 * (`CourseCard`) is drawn in the round's side panel, which only the timeline has (`?view=timeline`), so that is the screen read.
 *
 * THE WORDS, the ruling's own (section 1 and 2):
 *   the Copy card's sentence   "Never its players, score cards, results, money or links."
 *   an older card              "<Source> was played on an older card of <Course>. The copy plays the card <Course> has today."
 *   a removed course           "<Course> is no longer in your courses, so the copy will have no course. Choose one on Event
 *                               details before you publish."
 *   the copy's Event details   "Last played at <Course>, which is no longer in your courses. Choose its course."
 *
 * Read on the copy's own screens. The database is read only as a CONTROL: that the correction, the removal and the copy were
 * made, and that the medal played keeps its card.
 *
 * Its own club (`zz-card-copies-e-…`, invented names, `@example.invalid`), dropped in a `finally`.
 */

const WALKED = ["desktop", "phone"];
const OLD_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4, 5, 3, 4, 4, 4];
const OLD_INDEX = [9, 5, 17, 1, 11, 7, 15, 13, 3, 10, 18, 6, 12, 2, 16, 8, 14, 4];
const NEW_PARS = OLD_PARS.map((p, i) => (i === 6 ? 4 : p));
const NEW_INDEX = OLD_INDEX.map((s, i) => (i === 3 ? 3 : i === 8 ? 1 : s));
const YARDS = new Array<number>(18).fill(360);
const NEVER_ITS = "Never its players, score cards, results, money or links.";

test.describe.configure({ timeout: 240_000 });
test.use({ actionTimeout: 20_000 });

/** A server action's whole answer, before the next press. */
async function answered(page: Page, press: () => Promise<void>) {
  const done = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 60_000 });
  await press();
  await (await done).finished();
}

/** The Courses list on Tournament details. */
async function courseList(page: Page): Promise<Locator> {
  await page.goto(`/event?bust=${Date.now()}`);
  const card = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Courses$/ }) }).first();
  await expect(card, "Tournament details has no list of courses").toBeVisible();
  return card;
}
/** The eighteen boxes of one row of the card editor: "Par" or "S.I.". */
const row = (card: Locator, name: RegExp) => card.locator("tr", { has: card.page().locator("td:first-child", { hasText: name }) }).locator("input");

/** The club's course, last spring's medal played at it (two cards in), and this year's tournament open at the desk. */
async function playedAtTheCourse(mark: string, club: Awaited<ReturnType<typeof makeClub>>) {
  const name = `${mark} Fallowmere Links`;
  const links = await prisma.course.create({
    data: { organizationId: club.orgId, name, city: "Invented Vale", pars: JSON.stringify(OLD_PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(OLD_INDEX) },
  });
  // Last spring's medal, played at the course: its card is the course's, not one of its own.
  const medal = await makeEvent(club, "Spring Medal", {
    status: "live",
    stages: [{ format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2026-04-18" }],
    players: 2,
    event: { courseId: links.id, course: name, customPars: "", customStrokeIndex: "", startOn: "2026-04-18", endOn: "2026-04-18" },
  });
  await prisma.eventCourse.create({ data: { eventId: medal.event.id, courseId: links.id } });
  for (const p of medal.players) await returnCard(medal.event.id, medal.stages[0].id, p.id);
  // The tournament the secretary has open while they put the card right: this year's, not started.
  const desk = await makeEvent(club, "Club Foursomes", { status: "draft", stages: [{}], players: 0 });
  return { name, links, medal, desk };
}

/** On the Courses list: hole 7 made a 4, holes 4 and 9 given indexes 3 and 1, Save course, "Keep those results as they were". */
async function correctAndKeep(page: Page, name: string, courseId: string) {
  const courses = await courseList(page);
  const listed = courses.locator("tbody tr").filter({ hasText: name }).first();
  await expect(listed, "the club's course is not on the list").toBeVisible();
  await live(listed.getByRole("button", { name: "Edit" }));
  await listed.getByRole("button", { name: "Edit" }).click();
  const pars = row(courses, /^Par$/);
  const index = row(courses, /^S\.I\.$/);
  await expect(pars.nth(6), "the editor did not open on the course's card").toHaveValue("3");
  await pars.nth(6).fill("4");
  await index.nth(3).fill("3");
  await index.nth(8).fill("1");
  const save = courses.getByRole("button", { name: "Save course" });
  await centre(save);
  await answered(page, () => save.click());
  await expect(courses.getByText("2 cards have already been scored on this course."), "a card with scores on it was not asked about").toBeVisible({ timeout: 20_000 });
  const keep = courses.getByRole("button", { name: "Keep those results as they were" });
  await centre(keep);
  await answered(page, () => keep.click());
  await expect.poll(async () => JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: courseId } })).pars), { timeout: 20_000, message: "CONTROL: the corrected card was not stored" }).toEqual(NEW_PARS);
}

/** Copy last event on the home, with the source chosen: the card, before anything is pressed. */
async function copyCard(page: Page, source: string): Promise<Locator> {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  const card = page.getByRole("region", { name: "Copy last event" });
  await expect(card, "the home offers no Copy last event").toBeVisible();
  await live(card.getByLabel("Copy from"));
  await card.getByLabel("Copy from").selectOption({ label: source });
  return card;
}

/** Name, first day, Create the copy; the secretary is taken into the copy. */
async function createTheCopy(page: Page, card: Locator, copyName: string) {
  await card.getByLabel("Name of the copy").fill(copyName);
  await card.getByLabel("First day").fill(addDays(dayIn("Europe/London"), 30));
  const create = card.getByRole("button", { name: "Create the copy" });
  await centre(create);
  await answered(page, () => create.click());
  await expect(page.getByText(copyName).first(), "the secretary was not taken into the copy").toBeVisible({ timeout: 30_000 });
}

test("E1: a card corrected with 'Keep those results', then Copy last event: next year's medal is drawn on the corrected card", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-card-copies-e-${testInfo.project.name}`;
  const club = await makeClub(mark, { timeZone: "Europe/London" });
  try {
    const { name, links, medal, desk } = await playedAtTheCourse(mark, club);
    await signIn(context, baseURL!, club, desk.event.id);

    await test.step("the card corrected on the Courses list, and the medal's results kept", () => correctAndKeep(page, name, links.id));

    const copyName = `${mark} Spring Medal 2027`;
    await test.step("Copy last event, from the home: the card says the medal was played on an older card", async () => {
      const card = await copyCard(page, medal.event.name);
      await expect(card, "the Copy card still says 'cards' beside the course").toContainText(NEVER_ITS);
      await expect(
        card,
        "the Copy card does not say the medal was played on an older card and the copy plays today's",
      ).toContainText(`${medal.event.name} was played on an older card of ${name}. The copy plays the card ${name} has today.`);
      await createTheCopy(page, card, copyName);
    });

    await test.step("the copy's Round 1 is drawn on the corrected card: par 72, hole 7 a par 4", async () => {
      const copy = await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId, name: copyName }, include: { stages: { orderBy: { position: "asc" } } } });
      await page.goto(`/stages?view=timeline&bust=${Date.now()}`);
      await expect(page.locator("main h1"), "Rounds & formats did not draw").toBeVisible();
      const round = await openRound(page, copy.stages[0].id);
      const strip = round.getByRole("list", { name: /^Par for each hole:/ });
      await expect(strip, "the copy's round draws no card at all").toBeVisible({ timeout: 20_000 });
      await expect(strip, "next year's medal is drawn on last year's card, which the club has put right").toHaveAttribute("aria-label", `Par for each hole: ${NEW_PARS.join(", ")}`);
      await expect(round.getByText("18 holes · par 72"), "the copy's round does not say par 72").toBeVisible();
    });

    await test.step("CONTROL: the medal played is still on the card it was played on", async () => {
      const played = await prisma.event.findUniqueOrThrow({ where: { id: medal.event.id }, select: { customPars: true, customStrokeIndex: true } });
      expect([JSON.parse(played.customPars || "[]"), JSON.parse(played.customStrokeIndex || "[]")]).toEqual([OLD_PARS, OLD_INDEX]);
      expect(NEW_INDEX.indexOf(1) + 1, "CONTROL: the corrected card's index 1 is not at hole 9, worked by hand").toBe(9);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("E1b: kept, then the course removed, then Copy last event: the card says the copy will have no course, and the copy's Event details asks for one", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-card-copies-f-${testInfo.project.name}`;
  const club = await makeClub(mark, { timeZone: "Europe/London" });
  try {
    const { name, links, medal, desk } = await playedAtTheCourse(mark, club);
    await signIn(context, baseURL!, club, desk.event.id);

    await test.step("the card corrected on the Courses list, and the medal's results kept", () => correctAndKeep(page, name, links.id));

    await test.step("the course removed from the club's courses: Remove, then Remove the course", async () => {
      const courses = await courseList(page);
      const listed = courses.locator("tbody tr").filter({ hasText: name }).first();
      await expect(listed, "the club's course is not on the list").toBeVisible();
      const remove = listed.getByRole("button", { name: "Remove", exact: true });
      await live(remove);
      await centre(remove);
      await remove.click();
      const sure = listed.getByRole("button", { name: "Remove the course" });
      await expect(sure, "Remove did not ask first").toBeVisible();
      await answered(page, () => sure.click());
      await expect.poll(async () => prisma.course.count({ where: { id: links.id } }), { timeout: 20_000, message: "CONTROL: the course was not removed" }).toBe(0);
    });

    const copyName = `${mark} Spring Medal 2027`;
    await test.step("Copy last event, from the home: the card says the copy will have no course", async () => {
      const card = await copyCard(page, medal.event.name);
      await expect(
        card,
        "the Copy card does not say the course is no longer in the club's courses",
      ).toContainText(`${name} is no longer in your courses, so the copy will have no course. Choose one on Event details before you publish.`);
      await createTheCopy(page, card, copyName);
    });

    await test.step("the copy's Event details asks for its course", async () => {
      const copy = await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId, name: copyName }, select: { courseId: true, customPars: true } });
      await page.goto(`/event?bust=${Date.now()}`);
      const main = page.getByRole("main");
      await expect(main.getByRole("heading").first(), "Event details did not draw").toBeVisible({ timeout: 20_000 });
      await expect(main, "the copy's Event details does not ask for the course it was last played at").toContainText(
        `Last played at ${name}, which is no longer in your courses. Choose its course.`,
      );
      expect(copy, "CONTROL: the copy came with a course or a card").toEqual({ courseId: null, customPars: "" });
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
