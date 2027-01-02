import { test, expect, type Locator, type Page } from "./coverage";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { openCourses, courseLine, openCourse, pressTheFoot, coursesDock, confirmRemove } from "./console/courses";
import { live } from "./live";
import { CARD_PARS, centre, dropClub, gotoStages, makeClub, makeEvent, openCustomize, openRound, signIn } from "./rounds-fixture";

/**
 * A CLUB TYPES ITS OWN COURSE: THE CARD, THE TEES AND THEIR RATINGS.
 *
 * Every net score in the app is read against a course card, and a wrong one is
 * invisible: a bad stroke index sends handicap strokes to the wrong holes for
 * the life of the course. The card editor is where a club puts that card in by
 * hand, and no browser test had ever opened it — `saveClubCourse`, `saveTee`,
 * `deleteTee`, `setHomeCourse`, `verifyCourseCard`, `unverifyCourseCard` and
 * `deleteClubCourse` were performed by nothing (round 1 on the frozen app,
 * 2026-10-13). The card's rules are held by unit tests; whether the screen a
 * secretary uses reaches them, and says what they say, was not.
 *
 * As the secretary, on Tournament details:
 *
 *   no name                             → nothing to press (the control)
 *   the par row pasted alone            → refused in words; the boxes stay empty
 *   the whole card pasted               → said to be read; the boxes hold it
 *   one stroke index typed twice        → refused in words, nothing stored
 *   put right, and added                → stored hole for hole; listed with its
 *                                          par, and marked as not yet checked
 *   "Add a course" opened again         → an empty form: no card from last time
 *                                          in the paste box, and nothing saying
 *                                          one was read
 *   the card checked, and unchecked     → who checked it is kept, and shown
 *   tees: a rating typed "71,4"         → stored 71.4 with its slope, and a 14.0
 *                                          index is shown what it plays off
 *   a slope of 200                      → refused in words, nothing changed
 *   the tees removed — asked first      → gone
 *   made the club's home course         → stored; and put back
 *   used for this tournament            → stored; and taken off again
 *   a card with a score on it, changed  → ASKED, with how many cards and which
 *                                          tournament, and nothing changed yet
 *   …cancelled                          → nothing changed; what was typed is kept
 *   …"keep those results as they were"  → the course takes the new card, and the
 *                                          round already played keeps the old one
 *   a course by name only, given a card → the true reason Keep is not offered, and
 *                                          nothing changed
 *   the course removed — asked first    → gone, and its tees with it
 *
 * And on a tournament of its own, at laptop and phone size (19 Dec): the tournament's OWN course unticked beside a second one →
 * refused in words that are on the screen, ticked again, nothing stored, and the way out it names works: the second course
 * chosen on Event details, the first one comes off and the players have the second course's strokes.
 *
 * And on another, at the same two sizes (24 Dec): every stroke index box emptied on the course a published round is still to be played
 * at → "Not saved." beside Save, what was typed still in the boxes, the club's card whole; the index put back, and it saves.
 *
 * The fixture could not reach the last three: its own tournament carries its
 * card itself, so no stored course of the club's had a score on it, and the
 * first draft of this spec printed "NOT WALKED" there. It makes its own.
 *
 * WHAT IT CANNOT SEE: what RE-SCORING does to the results of a round already
 * played — `course-card-is-history.audit.test.ts` holds that against real
 * rows. Nor the directory's courses: looking one up spends a paid allowance,
 * and is not performed by any test.
 */

const data = JSON.parse(readFileSync(join(process.cwd(), ".e2e", "data.json"), "utf8")) as { eventId: string };
const MARK = "zz-course";
const NAME = `${MARK} Linksfield Old`;
const PLAYED = `${MARK} Ardwell Played`;
const PLAYED_EVENT = `${MARK} Medal Already Played`;
const BARE = `${MARK} Kinloch Name Only`;
const BARE_EVENT = `${MARK} Medal With No Card`;
const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
const YARDS = [385, 512, 401, 362, 168, 534, 155, 410, 377, 394, 421, 181, 356, 508, 388, 432, 172, 541];
const CARD = [`Hole ${PARS.map((_, i) => i + 1).join(" ")}`, `Par ${PARS.join(" ")}`, `S.I. ${SI.join(" ")}`, `Yards ${YARDS.join(" ")}`].join("\n");
const prisma = new PrismaClient();
test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

let clubId = "";
let playedCourseId = "";
let playedEventId = "";
let bareCourseId = "";
let was: { home: string | null; venues: string[] } | null = null;
const sweep = async () => {
  await prisma.event.deleteMany({ where: { organizationId: clubId, name: { startsWith: MARK } } });
  await prisma.course.deleteMany({ where: { organizationId: clubId, name: { startsWith: MARK } } });
};
test.beforeAll(async () => {
  const home = await prisma.event.findUniqueOrThrow({ where: { id: data.eventId }, select: { organizationId: true } });
  clubId = home.organizationId!;
  const club = await prisma.organization.findUniqueOrThrow({ where: { id: clubId }, select: { defaultCourseId: true } });
  const venues = await prisma.eventCourse.findMany({ where: { eventId: data.eventId }, select: { courseId: true } });
  was = { home: club.defaultCourseId, venues: venues.map((v) => v.courseId).sort() };
  await sweep();

  // A course of the club's with a round ALREADY SCORED ON IT, which the fixture has none of: its own
  // tournament carries its card itself. One finished medal, one player, one card of eighteen holes.
  const course = await prisma.course.create({
    data: { organizationId: clubId, name: PLAYED, city: "Ardwell", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
  playedCourseId = course.id;
  const event = await prisma.event.create({
    data: {
      organizationId: clubId,
      name: PLAYED_EVENT,
      status: "completed",
      completedAt: new Date(),
      shape: "single",
      format: "stroke",
      dates: "",
      course: PLAYED,
      city: "Ardwell",
      address: "",
      regDeadline: "",
      courseId: course.id,
      shareToken: `${MARK}-played-token`,
    },
  });
  playedEventId = event.id;
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const player = await prisma.player.create({ data: { eventId: event.id, name: "Ines Farquharson", email: `${MARK}-played@example.invalid`, handicap: 9, seed: 1, status: "confirmed" } });
  await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: player.id, strokes: JSON.stringify(PARS.map((p) => p + 1)), status: "certified" } });

  // And a course the club has only the name of, with a medal still going on at it, scored with no card at all.
  bareCourseId = (await prisma.course.create({ data: { organizationId: clubId, name: BARE, city: "Kinloch", pars: "", yards: "", strokeIndex: "", distanceUnit: "yards" } })).id;
  const bare = await prisma.event.create({
    data: {
      organizationId: clubId, name: BARE_EVENT, status: "live", shape: "single", format: "stroke", dates: "", course: BARE, city: "Kinloch", address: "", regDeadline: "",
      courseId: bareCourseId, shareToken: `${MARK}-bare-token`,
    },
  });
  const day = await prisma.stage.create({ data: { eventId: bare.id, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const golfer = await prisma.player.create({ data: { eventId: bare.id, name: "Zz Nessa Orrin", email: `${MARK}-bare@example.invalid`, handicap: 9, seed: 1, status: "confirmed" } });
  await prisma.scorecard.create({ data: { eventId: bare.id, stageId: day.id, playerId: golfer.id, strokes: JSON.stringify(PARS.map((p) => p + 1)), status: "certified" } });
});
/** The fixture's club and tournament are every later spec's: the home course and the venues go back as they were. */
test.afterAll(async () => {
  if (clubId) await sweep();
  if (was) await prisma.organization.update({ where: { id: clubId }, data: { defaultCourseId: was.home } });
  await prisma.$disconnect();
});

const stored = () => prisma.course.findFirst({ where: { organizationId: clubId, name: NAME }, include: { tees: true } });
const venues = async () => (await prisma.eventCourse.findMany({ where: { eventId: data.eventId }, select: { courseId: true } })).map((v) => v.courseId).sort();

async function open(page: Page): Promise<Locator> {
  await page.goto(`/event?bust=${Date.now()}`);
  const card = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Courses$/ }) }).first();
  await expect(card, "Tournament details has no list of courses").toBeVisible();
  return card;
}
/** A box in the card editor or the tee editor, by the words above it. */
const box = (within: Locator, label: string | RegExp) => within.locator(".field", { has: within.page().locator("label", { hasText: label }) }).locator("input, textarea, select").first();
/** The eighteen boxes of one row of the card: "Par", "S.I." or the distances. */
const row = (card: Locator, name: string | RegExp) => card.locator("tr", { has: card.page().locator("td:first-child", { hasText: name }) }).locator("input");
const values = (boxes: Locator) => boxes.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
/**
 * Every box on show that a screen reader could not name. The accessibility audit opens each screen
 * and reads it as it arrives — with this editor shut. Its fifty-four boxes had no names at all
 * ("edit text, edit text, edit text"), and five of the tee form's labels were not tied to their boxes.
 */
const unnamed = (within: Locator) =>
  within.locator("input, select, textarea").evaluateAll((els) =>
    els
      .filter((el) => (el as HTMLElement).offsetParent !== null && (el as HTMLInputElement).type !== "hidden")
      .filter((el) => !((el as HTMLInputElement).labels?.length || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.closest("[role=radiogroup][aria-labelledby]")))
      .map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""} in "${(el.closest("tr, .field")?.textContent ?? "").trim().slice(0, 24)}"`),
  );

/**
 * THE CLUB'S COURSES SCREEN (R2, the redesign), at its building address, through its page object
 * (`e2e/console/courses.ts`): the same card typed in, checked and removed, and no tick to use a course
 * for a tournament, because the club's screen picks no event's course. The test below is not edited;
 * this half goes with it at R17.
 */
test.describe("@redesign", () => {
  const REDESIGNED = `${MARK} Linksfield Redesigned`;
  const storedHere = () => prisma.course.findFirst({ where: { organizationId: clubId, name: REDESIGNED } });

  test("a club's course is added, checked and removed on the Courses screen, which draws no tick to use it for a tournament", async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    // The room (page 84): a line for each course, its presses inside the open one, and one press at the foot.
    const courses = await openCourses(page);
    await expect(courseLine(page, PLAYED), "the fixture's course is not listed").toBeVisible();
    await expect(courses.getByRole("checkbox"), "the club's screen draws a tick to use a course for a tournament").toHaveCount(0);

    await pressTheFoot(page, "Add a course");
    await courses.getByRole("button", { name: "Type it in" }).click();
    await box(courses, "Course name").fill(REDESIGNED);
    await box(courses, "City").fill("Linksfield");
    await box(courses, /^Paste the card/).fill(CARD);
    await expect(courses.getByText(/^\s*Read 18 pars and 18 stroke indexes and 18 lengths in yards\./), "a whole card is not said to have been read").toBeVisible();
    await pressTheFoot(page, "Add course");
    await expect.poll(async () => (await storedHere())?.id ?? "", { timeout: 20_000, message: "the course was not stored" }).not.toBe("");
    expect(JSON.parse((await storedHere())!.pars), "the pars stored are not the pars pasted").toEqual(PARS);
    await expect(coursesDock(page), "the foot does not say the course was added").toContainText(`${REDESIGNED} added.`, { timeout: 20_000 });

    const listed = () => courseLine(page, REDESIGNED);
    await expect(listed(), "the new course is not in the list").toBeVisible({ timeout: 20_000 });
    const open = await openCourse(page, REDESIGNED);
    await open.getByRole("button", { name: "Verify card" }).click();
    await expect.poll(async () => !!(await storedHere())?.verifiedAt, { timeout: 20_000, message: "checking the card was not stored" }).toBe(true);
    await expect(open.locator("[data-verified]"), "the place of Verify card does not say it is verified").toHaveText("Verified by you", { timeout: 20_000 });

    // Looked at again: the course and its checked mark are what the club's library holds after a reload, not only what the screen drew.
    await page.reload();
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(listed(), "the added course is not in the list after a reload").toBeVisible({ timeout: 20_000 });
    const again = await openCourse(page, REDESIGNED);
    await expect(again.locator("[data-verified]"), "the check did not survive a reload").toContainText("Verified by", { timeout: 20_000 });

    await again.getByRole("button", { name: "Remove", exact: true }).click();
    expect(await storedHere(), "one press removed a course without asking").not.toBeNull();
    await confirmRemove(page);
    await expect.poll(storedHere, { timeout: 20_000, message: "the course was not removed" }).toBeNull();
    await expect(listed(), "the removed course does not keep its line").toContainText("Removed", { timeout: 20_000 });
    expect(errors, "a screen threw").toEqual([]);
  });
});

/**
 * THE TOURNAMENT'S OWN COURSE STAYS TICKED UNTIL ANOTHER IS CHOSEN (19 Dec 2026). Unticked, it left the list and every round was
 * still scored on it: 22 strokes where the course left ticked gives 25. By hand, an index of 20.6: off White 70.1 / 125 at par 71,
 * 22.788 - 0.9 = 21.888, so 22; off White 72.9 / 131 at par 72, 23.881 + 0.9 = 24.781, so 25.
 */
test.describe("the tournament's own course, unticked", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

  test("is refused in words on the screen and ticked again; chosen away on Event details, it comes off", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
    test.setTimeout(180_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-owncourse-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const par = (pars: number[]) => pars.reduce((a, b) => a + b, 0);
      expect([par(CARD_PARS), par(PARS)], "the worked example is a par 71 and a par 72").toEqual([71, 72]);
      const made = async (name: string, pars: number[], courseRating: number, slopeRating: number) => {
        const c = await prisma.course.create({
          data: { organizationId: club.orgId, name: `${mark} ${name}`, city: "Invented Bay", pars: JSON.stringify(pars), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI), source: "manual" },
        });
        await prisma.tee.create({ data: { courseId: c.id, name: "White", gender: "any", position: 0, courseRating, slopeRating, par: par(pars) } });
        return c;
      };
      const own = await made("Rowan Hill", CARD_PARS, 70.1, 125);
      const second = await made("Craigmore Links", PARS, 72.9, 131);
      const { event, stages, players } = await makeEvent(club, "Spring Medal", {
        status: "draft",
        stages: [{ scoringBasis: "net" }],
        players: 2,
        event: { course: own.name, city: own.city, courseId: own.id, customPars: "", customStrokeIndex: "" },
      });
      await prisma.eventCourse.create({ data: { eventId: event.id, courseId: own.id } });
      await prisma.stage.update({ where: { id: stages[0].id }, data: { handicapAllowance: 100 } });
      await prisma.player.update({ where: { id: players[0].id }, data: { handicap: 20.6 } });
      await signIn(context, baseURL!, club, event.id);

      const kept = async () => ({
        own: (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { courseId: true } })).courseId,
        ticked: (await prisma.eventCourse.findMany({ where: { eventId: event.id }, select: { courseId: true } })).map((v) => v.courseId).sort(),
      });
      const bothTicked = [own.id, second.id].sort();
      const tick = (courses: Locator, name: string) => courses.getByRole("checkbox", { name: `Use ${name}`, exact: true });
      const refused = page.getByText(
        `${own.name} is the tournament’s own course, and every round that names no other is scored on it. Keep ${own.name} ticked, or choose another course on Event details first.`,
      );
      /** What the round's own list of players says this player plays off, read from a fresh load. */
      const playsOff = async (strokes: RegExp) => {
        await gotoStages(page);
        const card = await openRound(page, stages[0].id);
        await openCustomize(card);
        const opener = card.getByRole("button", { name: "Change a player's handicap" });
        await centre(opener);
        await live(opener, "Change a player's handicap");
        await opener.click();
        const line = card.locator("div").filter({ has: page.locator("span", { hasText: players[0].name }) }).filter({ hasText: "plays off" }).last();
        await expect(line).toContainText(strokes, { timeout: 20_000 });
      };

      await test.step("on its own course the player has 22 strokes", () => playsOff(/plays off 22(?!\d)/));

      await test.step("a second course is ticked, and the first unticked: refused in words on the screen, and nothing changes", async () => {
        const courses = await open(page);
        await centre(tick(courses, second.name));
        await live(tick(courses, second.name), "the second course's tick");
        await tick(courses, second.name).click();
        await expect.poll(kept, { timeout: 20_000, message: "the second course was not added" }).toEqual({ own: own.id, ticked: bothTicked });
        await expect(tick(courses, own.name)).toBeEnabled({ timeout: 20_000 });

        await centre(tick(courses, own.name));
        await tick(courses, own.name).click();
        await expect(refused, "the tournament's own course was unticked, and nobody said why it cannot be").toBeVisible({ timeout: 20_000 });
        await expect(refused, "the refusal is not on the screen the person is looking at").toBeInViewport({ ratio: 0.9 });
        await expect(tick(courses, own.name), "the tick did not go back: the list shows a course off that the field is scored on").toBeChecked();
        await expect(tick(courses, second.name), "the second course lost its tick").toBeChecked();
        expect(await kept(), "a refused press stored something").toEqual({ own: own.id, ticked: bothTicked });
      });

      await test.step("the way out it names: the second course chosen on Event details, and the first comes off", async () => {
        let courses = await open(page);
        // Chosen from the list the box opens, with nothing typed: typing can look a course up in the paid directory.
        const where = page.getByRole("combobox", { name: "Golf course" });
        await centre(where);
        await live(where, "the Golf course box");
        await where.click();
        await page.getByRole("option", { name: new RegExp(second.name) }).first().click();
        await page.getByRole("button", { name: "Save event", exact: true }).click();
        await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
        await expect.poll(async () => (await kept()).own, { timeout: 20_000, message: "the course chosen on Event details was not stored" }).toBe(second.id);

        courses = await open(page);
        await centre(tick(courses, own.name));
        await live(tick(courses, own.name), "the first course's tick");
        await tick(courses, own.name).click();
        await expect.poll(kept, { timeout: 20_000, message: "the first course did not come off" }).toEqual({ own: second.id, ticked: [second.id] });
        await expect(tick(courses, own.name)).not.toBeChecked();
        await expect(refused).toHaveCount(0);
      });

      await test.step("and the player has the second course's 25", () => playsOff(/plays off 25(?!\d)/));
    } finally {
      await dropClub(mark);
    }
    expect(errors, "a screen threw").toEqual([]);
  });
});

/**
 * A PUBLISHED ROUND IS STILL TO BE PLAYED THERE (golf ruling, 24 Dec 2026). With every stroke index box emptied the round was scored on
 * another card, and nothing said so. The rule is held on real rows by `a-round-to-play-keeps-its-card.audit.test.ts`; this is what the
 * secretary sees: the refusal beside the button she pressed, and nothing she typed taken away. Laptop and phone.
 */
test.describe("every stroke index box emptied under a round still to be played there", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

  test("is refused beside Save with the boxes left as typed; the index put back, it is saved", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
    test.setTimeout(180_000);
    const errors: string[] = [];
    watchPageErrors(page, errors);
    const mark = `zz-emptied-${testInfo.project.name}`;
    const club = await makeClub(mark);
    try {
      const whole = { pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) };
      const own = await prisma.course.create({ data: { organizationId: club.orgId, name: `${mark} Fairhaven`, city: "Invented Bay", source: "manual", distanceUnit: "yards", ...whole } });
      const { event, stages } = await makeEvent(club, "Spring Cup", {
        status: "live",
        stages: [{ scoringBasis: "net" }],
        players: 2,
        event: { course: own.name, city: own.city, courseId: own.id, customPars: "", customStrokeIndex: "" },
      });
      await prisma.eventCourse.create({ data: { eventId: event.id, courseId: own.id } });
      await prisma.stage.update({ where: { id: stages[0].id }, data: { description: "Round 1" } });
      await signIn(context, baseURL!, club, event.id);
      const kept = () => prisma.course.findUniqueOrThrow({ where: { id: own.id }, select: { city: true, pars: true, yards: true, strokeIndex: true } });

      const courses = await open(page);
      const edit = courses.locator("tbody tr").filter({ hasText: own.name }).first().getByRole("button", { name: "Edit", exact: true });
      await live(edit, "the course's Edit");
      await edit.click();
      await expect(box(courses, "Course name"), "the editor did not open on the course that was asked for").toHaveValue(own.name);
      const index = row(courses, /^S\.I\.$/);
      expect(await values(index), "the boxes do not hold the stroke index the club has").toEqual(SI.map(String));
      for (let hole = 0; hole < 18; hole += 1) await index.nth(hole).fill("");
      await box(courses, "City").fill("Invented Harbour");
      const save = courses.getByRole("button", { name: "Save course" });
      const refused = courses.getByText(
        `Not saved. Round 1 of ${event.name} is still to be played at ${own.name} and needs its stroke index. Put the stroke index back for every hole, or choose another course for Round 1 on Rounds & formats first.`,
      );

      await test.step("refused in words beside the button, and what was typed is still there", async () => {
        await save.click();
        await expect(refused, "the stroke index a published round needs was emptied, and the screen does not say it was not saved").toBeVisible({ timeout: 20_000 });
        await expect(save, "the editor does not take another press after the refusal").toBeEnabled({ timeout: 20_000 });
        const [said, pressed] = await Promise.all([refused.boundingBox(), save.boundingBox()]);
        expect(said && pressed, "could not measure the refusal or Save course").toBeTruthy();
        const gap = Math.max(0, said!.y - (pressed!.y + pressed!.height), pressed!.y - (said!.y + said!.height));
        expect(gap, `the refusal is ${Math.round(gap)}px from Save course`).toBeLessThanOrEqual(100);
        expect((await values(index)).join(""), "the refusal filled the boxes she had emptied").toBe("");
        expect(await values(row(courses, /^Par$/)), "the refusal took the pars out of their boxes").toEqual(PARS.map(String));
        await expect(box(courses, "City"), "the refusal took away the town she typed").toHaveValue("Invented Harbour");
        expect(await kept(), "a refused press stored something").toEqual({ city: "Invented Bay", ...whole });
      });

      await test.step("the way out it names: the stroke index put back, and the same press is saved", async () => {
        await box(courses, /^Paste the card/).fill(CARD);
        await expect(courses.getByText(/^\s*Read 18 pars and 18 stroke indexes and 18 lengths in yards\./), "the card is not said to have been read").toBeVisible();
        await save.click();
        await expect.poll(kept, { timeout: 20_000, message: "with the stroke index put back the course was not saved" }).toEqual({ city: "Invented Harbour", ...whole });
        await expect(courses.getByText(`${own.name} saved to the`), "the screen does not say the course was saved").toBeVisible({ timeout: 20_000 });
        await expect(refused).toHaveCount(0);
      });
    } finally {
      await dropClub(mark);
    }
    expect(errors, "a screen threw").toEqual([]);
  });
});

test("a club's own course is typed in, checked, given rated tees, used and removed — and a card with scores on it is asked about before it changes", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  let courses = await open(page);

  // ── no name: nothing to press ─────────────────────────────────────────────
  await courses.getByRole("button", { name: "Add a course" }).click();
  const add = courses.getByRole("button", { name: "Add course" });
  await expect(add, "CONTROL: a course with no name can be added").toBeDisabled();
  await box(courses, "Course name").fill(NAME);
  await box(courses, "City").fill("Linksfield");

  // ── the par row alone ─────────────────────────────────────────────────────
  const paste = box(courses, /^Paste the card/);
  await paste.fill(`Par ${PARS.join(" ")}`);
  await expect(courses.getByText("Two rows at least — the par row and the stroke index row."), "half a card is not refused in words").toBeVisible();
  expect((await values(row(courses, /^Par$/))).join(""), "half a card was put into the boxes").toBe("");

  // ── the whole card ────────────────────────────────────────────────────────
  await paste.fill(CARD);
  await expect(courses.getByText(/^\s*Read 18 pars and 18 stroke indexes and 18 lengths in yards\./), "a whole card is not said to have been read").toBeVisible();
  expect(await values(row(courses, /^Par$/)), "the pars in the boxes are not the pars pasted").toEqual(PARS.map(String));
  expect(await values(row(courses, /^S\.I\.$/)), "the stroke indexes in the boxes are not the ones pasted").toEqual(SI.map(String));
  expect(await values(row(courses, /^Yards$/)), "the lengths in the boxes are not the ones pasted").toEqual(YARDS.map(String));
  expect(await unnamed(courses), "boxes in the open card editor have no name a screen reader can say").toEqual([]);
  await expect(page.getByRole("textbox", { name: "Stroke index, hole 7" }), "a box of the card cannot be found by what it is").toHaveValue(String(SI[6]));

  // ── one stroke index twice ────────────────────────────────────────────────
  await row(courses, /^S\.I\.$/).nth(1).fill(String(SI[0]));
  await add.click();
  const refusal = courses.getByText("Stroke indexes must use each number 1–18 exactly once.");
  await expect(refusal, "a stroke index used twice is not refused in words").toBeVisible({ timeout: 20_000 });
  // Said where the press was. It was printed above the whole form, a screen and more from the button
  // just pressed, so pressing Add course on a wrong card looked like pressing nothing.
  await expect(refusal, "the refusal is printed where the person who pressed Add course cannot see it").toBeInViewport();
  expect(await stored(), "a card with a stroke index used twice was stored").toBeNull();

  // ── put right, and added ──────────────────────────────────────────────────
  await row(courses, /^S\.I\.$/).nth(1).fill(String(SI[1]));
  await add.click();
  await expect.poll(async () => (await stored())?.id ?? "", { timeout: 20_000, message: "the course was not stored" }).not.toBe("");
  let course = (await stored())!;
  expect(JSON.parse(course.pars), "the pars stored are not the pars typed").toEqual(PARS);
  expect(JSON.parse(course.strokeIndex), "the stroke indexes stored are not the ones typed").toEqual(SI);
  expect(JSON.parse(course.yards), "the lengths stored are not the ones typed").toEqual(YARDS);
  expect(course.verifiedAt, "a card nobody has checked is stored as checked").toBeNull();
  await expect(courses.getByText(`${NAME} saved to the`), "the screen does not say the course was saved").toBeVisible({ timeout: 20_000 });
  const listed = () => courses.locator("tbody tr").filter({ hasText: NAME }).first();
  await expect(listed(), "the new course is not in the list").toBeVisible();
  await expect(listed().locator("td").nth(2), "the list does not show the card's par").toHaveText(String(PARS.reduce((s, p) => s + p, 0)));
  await expect(listed().getByRole("note"), "a card nobody has checked is not marked").toContainText("Unverified");

  // ── a second course starts from an empty form ─────────────────────────────
  await courses.getByRole("button", { name: "Add a course" }).click();
  expect(await box(courses, /^Paste the card/).inputValue(), "the paste box still holds the last course's card").toBe("");
  await expect(courses.getByText(/Read 18 pars/), "an empty form says a card was read").toHaveCount(0);
  expect((await values(row(courses, /^Par$/))).join(""), "the boxes hold a card nobody typed").toBe("");
  await courses.getByRole("button", { name: "Cancel" }).click();

  // ── checked, and unchecked ────────────────────────────────────────────────
  await listed().getByRole("button", { name: "Verify card" }).click();
  await expect.poll(async () => !!(await stored())?.verifiedAt, { timeout: 20_000, message: "checking the card was not stored" }).toBe(true);
  course = (await stored())!;
  expect(course.verifiedBy, "who checked the card is not kept").not.toBe("");
  await expect(listed().getByRole("img", { name: `Card checked by ${course.verifiedBy}` }), "the list does not say who checked the card").toBeVisible({ timeout: 20_000 });
  // Wait for the SCREEN to settle, not only the database, before the next press (G781-1, WebKit phone): the
  // row is written before the action's response lands, and the "Unverified" pill then adds a line (about 24 px)
  // and moves every row below it, so a tap on Add tees at that instant landed 2 px above the moved button.
  await expect(listed().getByRole("button", { name: "Unverify" }), "the screen is still busy after the card was checked").toBeEnabled({ timeout: 20_000 });
  await page.waitForTimeout(1100); // for a second after the card was checked a second tap there takes nothing
  await listed().getByRole("button", { name: "Unverify" }).click();
  await expect.poll(async () => !!(await stored())?.verifiedAt, { timeout: 20_000, message: "unchecking the card was not stored" }).toBe(false);
  await expect(listed().getByRole("button", { name: "Verify card" }), "the screen does not say the card is unchecked").toBeEnabled({ timeout: 20_000 });
  await expect(listed().getByRole("note"), "the row does not show the card as unchecked").toContainText("Unverified");

  // ── tees: a rating typed the way half of Europe types it ──────────────────
  // THIS course's tees: the row under its own. The first draft took "the tees that say No tees yet",
  // which was two courses, and rated the fixture's.
  const teesOf = () => listed().locator("xpath=following-sibling::tr[1]").locator("details").first();
  const tees = teesOf();
  await expect(tees, "a course with no tees is not said to have none").toContainText("No tees yet");
  await expect(tees, "a course with no tees does not open its tees to be added").toBeVisible();
  await tees.getByRole("button", { name: "Add tees" }).click();
  await box(tees, /^Name$/).fill("Blue");
  await box(tees, /^Rated for$/).selectOption("men");
  await box(tees, /^Course Rating$/).fill("71,4");
  await box(tees, /^Slope$/).fill("128");
  await expect(tees, "the tees are not said to change what a 14.0 index plays off").toContainText(/A 14\.0 index plays off 15 from these tees/);
  expect(await unnamed(tees), "boxes in the open tee form have no name a screen reader can say").toEqual([]);
  await tees.getByRole("button", { name: "Save tees" }).click();
  await expect.poll(async () => (await stored())?.tees.map((t) => [t.name, t.gender, t.courseRating, t.slopeRating, t.par]), { timeout: 20_000, message: "the tees were not stored" }).toEqual([["Blue", "men", 71.4, 128, 72]]);
  const teeTable = teesOf();
  // The panel's OWN heading: its direct child, not any summary inside it. While a course has no tees
  // the panel holds a second, folded note ("No tees yet — net scores use…"), so for the moment
  // between the tees being stored and the panel being redrawn "summary" is two elements, and a
  // locator that means one of them is refused outright rather than waited for. Round G33-2, on
  // Safari's engine at phone size, landed in that moment; five other runs of this line did not.
  await expect(teeTable.locator(":scope > summary"), "the course's line does not say what tees it has").toContainText("1 set — Blue", { timeout: 20_000 });
  // CONTROL: and nobody else's course was given them.
  expect(await prisma.tee.count({ where: { course: { organizationId: clubId }, courseId: { not: course.id }, name: "Blue", courseRating: 71.4 } }), "the tees were put on another course").toBe(0);
  const teeRow = teeTable.locator("tbody tr", { hasText: "Blue" });
  // Still open, on what was just saved. The panel used to fold shut the moment a course had tees.
  await expect(teeRow, "the tees just saved are folded out of sight").toBeVisible({ timeout: 20_000 });
  await expect(teeRow, "the tees are not listed with their rating, slope and what a 14.0 plays off").toContainText(/Blue\s*men\s*71\.4\s*128\s*72\s*15/);
  // ── the par is the card's, and nobody is asked for it (F3) ──────────────────────────────────────
  // The card is PARS above: 4+5+4+4+3+5+3+4+4+4+4+3+4+5+4+4+3+5 = 72. Blue is CR 71.4, slope 128, index 14.
  // 14 x 128 / 113 = 15.8584. Card par 72: 15.8584 + (71.4 - 72) = 15.2584, so 15. The set is put back to a
  // par of 70, as the old box could store it: worked from that it would be 17.2584, so 17.
  expect(PARS.reduce((a, b) => a + b, 0), "the fixture card is not par 72").toBe(72);
  await prisma.tee.updateMany({ where: { courseId: course.id, name: "Blue" }, data: { par: 70 } });
  courses = await open(page);
  await teeTable.locator(":scope > summary").click();
  await expect(teeRow, "the list shows a stored par, not the card's").toContainText(/Blue\s*men\s*71\.4\s*128\s*72\s*15/, { timeout: 20_000 });
  await teeRow.getByTitle("Edit these tees").click();
  await expect(teeTable.locator("[data-tee-par]"), "the form does not say the card's par").toHaveText("72 from the card");
  await expect(teeTable.locator("label", { hasText: /^Par$/ }), "a par is still asked for on a course with a card").toHaveCount(0);
  await box(teeTable, /^Slope$/).fill("127");
  await teeTable.getByRole("button", { name: "Save tees" }).click();
  await expect.poll(async () => (await stored())?.tees[0]?.par, { timeout: 20_000, message: "new figures did not bring the card's par with them" }).toBe(72);


  // ── a rating far from the card's par is a warning, and never stops the save (S5) ─────────────────
  // 81.4 - 72 = 9.4 over; the line is 72 / 9 = 8. Typed for 71.4, it would give every player ten strokes.
  await teeRow.getByTitle("Edit these tees").click();
  await box(teeTable, /^Course Rating$/).fill("81.4");
  const question = teeTable.locator("[data-tee-question]");
  await expect(question, "a rating ten out is not questioned").toContainText("A Course Rating of 81.4 is 9.4 strokes over par 72. Most tees are within 8.");
  await teeTable.getByRole("button", { name: "They're right, save" }).click();
  await expect.poll(async () => (await stored())?.tees[0]?.courseRating, { timeout: 20_000, message: "the warning stopped the save" }).toBe(81.4);
  await expect(teeTable.locator("[data-tee-note]"), "the list does not go on saying it").toContainText("9.4 strokes over par 72", { timeout: 20_000 });
  await teeRow.getByTitle("Edit these tees").click();
  await box(teeTable, /^Course Rating$/).fill("71.4");
  await expect(question, "a rating that fits is still questioned").toHaveCount(0);
  await teeTable.getByRole("button", { name: "Save tees" }).click();
  await expect.poll(async () => (await stored())?.tees[0]?.courseRating, { timeout: 20_000, message: "the rating put right was not stored" }).toBe(71.4);

  // ── a slope nobody's course has ───────────────────────────────────────────
  await teeRow.getByTitle("Edit these tees").click();
  await box(teeTable, /^Slope$/).fill("200");
  const saveTees = teeTable.getByRole("button", { name: "Save tees" });
  await saveTees.click();
  const slopeRefused = teeTable.getByText(/Slope Rating is between 55 and 155/);
  await expect(slopeRefused, "a slope of 200 is not refused in words").toBeVisible({ timeout: 20_000 });
  // Said by Save tees, not above the form a screen away (round G247-1 saw it out of view, 2026-10-21).
  await expect(slopeRefused, "the slope refusal is not on the screen of the person who pressed Save tees").toBeInViewport();
  const [said, pressed] = [await slopeRefused.boundingBox(), await saveTees.boundingBox()];
  expect(said && pressed, "could not measure the refusal or Save tees").toBeTruthy();
  const gap = Math.max(0, said!.y - (pressed!.y + pressed!.height), pressed!.y - (said!.y + said!.height));
  expect(gap, `the slope refusal is ${Math.round(gap)}px from Save tees`).toBeLessThanOrEqual(200);
  expect((await stored())!.tees[0].slopeRating, "a slope of 200 was stored").toBe(127);
  await teeTable.getByRole("button", { name: "Cancel" }).click();

  // ── the tees removed: asked first ─────────────────────────────────────────
  await teeRow.getByTitle("Remove these tees").click();
  expect((await stored())!.tees.length, "one press removed a set of tees without asking").toBe(1);
  await teeTable.getByRole("button", { name: "Remove them" }).click();
  await expect.poll(async () => (await stored())?.tees.length, { timeout: 20_000, message: "the tees were not removed" }).toBe(0);

  // ── made the club's home course, and put back ─────────────────────────────
  // Chosen from the list the box opens, with nothing typed: typing looks a course up in the paid
  // directory when the club has none by that name, and no test spends that.
  courses = await open(page);
  const home = courses.getByRole("combobox", { name: /home course$/ });
  const clubHome = async () => (await prisma.organization.findUniqueOrThrow({ where: { id: clubId }, select: { defaultCourseId: true } })).defaultCourseId;
  await home.click();
  // Left and taken again at once: the blur's deferred close (120 ms) must not shut the list the
  // focus has just opened. The nightly of 2026-11-04 met it by chance — a choice, then the box
  // pressed again inside 120 ms on a fast runner — and waited four minutes on a focused box with
  // no list. Here it is met every time, and the wait outlasts the deferred close.
  await home.evaluate((box: HTMLInputElement) => {
    box.blur();
    box.focus();
  });
  await page.waitForTimeout(400);
  await expect(page.getByRole("listbox"), "the box was left and taken again, and its list shut under the focus").toBeVisible();
  await page.getByRole("option", { name: new RegExp(NAME) }).click();
  await expect.poll(clubHome, { timeout: 20_000, message: "the home course was not stored" }).toBe(course.id);
  await expect(home, "the box does not show the course that was chosen").toHaveValue(NAME);
  await home.click();
  const previous = was!.home ? (await prisma.course.findUniqueOrThrow({ where: { id: was!.home } })).name : "None — choose per tournament";
  await page.getByRole("option", { name: previous }).first().click();
  await expect.poll(clubHome, { timeout: 20_000, message: "the home course was not put back" }).toBe(was!.home);

  // ── used for this tournament, and taken off again ─────────────────────────
  await courses.getByRole("checkbox", { name: `Use ${NAME}` }).check();
  await expect.poll(venues, { timeout: 20_000, message: "the course was not added to the tournament's venues" }).toEqual([...was!.venues, course.id].sort());
  await courses.getByRole("checkbox", { name: `Use ${NAME}` }).uncheck();
  await expect.poll(venues, { timeout: 20_000, message: "the course was not taken off the tournament's venues" }).toEqual(was!.venues);

  // ── a card with scores on it is asked about before it changes ─────────────
  // The fixture's own tournament holds its card itself, so no stored course of the club's has a
  // score on it; this spec made one that has (`PLAYED`, in `beforeAll`). The first and second holes
  // swap pars, 4-5 for 5-4, so the card is still a real one and only the scoring half has changed.
  const playedRow = courses.locator("tbody tr").filter({ hasText: PLAYED }).first();
  await playedRow.getByRole("button", { name: "Edit" }).click();
  expect(await box(courses, "Course name").inputValue(), "the editor did not open on the course that was asked for").toBe(PLAYED);
  const parBoxes = row(courses, /^Par$/);
  await parBoxes.nth(0).fill("5");
  await parBoxes.nth(1).fill("4");
  const swapped = [5, 4, ...PARS.slice(2)];
  const playedCourse = () => prisma.course.findUniqueOrThrow({ where: { id: playedCourseId } });
  const playedEvent = () => prisma.event.findUniqueOrThrow({ where: { id: playedEventId }, select: { courseId: true, customPars: true, customStrokeIndex: true } });

  await courses.getByRole("button", { name: "Save course" }).click();
  await expect(courses.getByText("1 card has already been scored on this course."), "changing a card with a score on it is not asked about").toBeVisible({ timeout: 20_000 });
  await expect(courses, "the question does not name the completed tournament scored there").toContainText(`${PLAYED_EVENT} is completed`);
  expect(JSON.parse((await playedCourse()).pars), "a card with a score on it was changed before anybody answered").toEqual(PARS);

  // Cancelled: nothing is changed, and the boxes still hold what was typed.
  await courses.getByRole("button", { name: "Cancel" }).first().click();
  await expect(courses.getByText("1 card has already been scored on this course.")).toHaveCount(0);
  expect(JSON.parse((await playedCourse()).pars), "cancelling the question changed the card").toEqual(PARS);
  expect((await values(parBoxes)).slice(0, 2), "cancelling the question threw away what was typed").toEqual(["5", "4"]);

  // Kept as they were: the course takes the new card, and the round already played keeps the old one.
  await courses.getByRole("button", { name: "Save course" }).click();
  await courses.getByRole("button", { name: "Keep those results as they were" }).click();
  await expect.poll(async () => JSON.parse((await playedCourse()).pars), { timeout: 20_000, message: "the corrected card was not stored" }).toEqual(swapped);
  const kept = await playedEvent();
  expect(JSON.parse(kept.customPars), "the round already played did not keep the card it was scored on").toEqual(PARS);
  expect(JSON.parse(kept.customStrokeIndex), "the round already played did not keep its stroke index").toEqual(SI);
  expect(kept.courseId, "the round already played still follows the corrected card").toBeNull();
  await expect(courses.getByText(`${PLAYED} updated. Every round with a score in it keeps the card it was scored on.`), "the screen does not say what was kept").toBeVisible({ timeout: 20_000 });

  // ── a course by name only, given its first card after a medal there: there is no old card, so Keep is not offered ──
  courses = await open(page);
  await courses.locator("tbody tr").filter({ hasText: BARE }).first().getByRole("button", { name: "Edit" }).click();
  expect(await box(courses, "Course name").inputValue(), "the editor did not open on the course by name only").toBe(BARE);
  await box(courses, /^Paste the card/).fill(CARD);
  await expect(courses.getByText(/^\s*Read 18 pars and 18 stroke indexes and 18 lengths in yards\./), "the card is not said to have been read").toBeVisible();
  await courses.getByRole("button", { name: "Save course" }).click();
  await expect(courses.getByText(`${BARE_EVENT} was scored with no course card, so it has no old card to keep.`), "the true reason is not said").toBeVisible({ timeout: 20_000 });
  await expect(courses.getByRole("button", { name: "Re-score them on the new card" })).toBeVisible();
  await expect(courses.getByRole("button", { name: "Keep those results as they were" }), "Keep is offered where there is no card to keep").toHaveCount(0);
  await expect(courses, "a medal on the tournament's own course is said to have been played away from it").not.toContainText("away from its own course");
  await courses.getByRole("button", { name: "Cancel" }).first().click();
  expect((await prisma.course.findUniqueOrThrow({ where: { id: bareCourseId } })).pars, "the card was stored before anybody answered").toBe("");

  // ── removed: asked first ──────────────────────────────────────────────────
  courses = await open(page);
  await listed().getByRole("button", { name: "Remove", exact: true }).click();
  expect(await stored(), "one press removed a course without asking").not.toBeNull();
  await listed().getByRole("button", { name: "Remove the course" }).click();
  await expect.poll(stored, { timeout: 20_000, message: "the course was not removed" }).toBeNull();
  await expect(listed(), "a removed course is still listed").toHaveCount(0);

  expect(errors, "a screen threw").toEqual([]);
});
