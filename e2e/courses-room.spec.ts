import { test, expect, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { expectFitsAt320 } from "./overflow";
import { middleOf, saidOf, savesOf, settled, stand, standsAt } from "./remembered-spot";
import { openCourses, library, coursesDock, courseLine, openCourse, pressTheFoot, backLink, confirmRemove } from "./console/courses";

/**
 * THE COURSES ROOM, USED AS A SECRETARY USES IT (the UI/UX Lead's page 84, section 7, 1 Jan 2027; behind the Courses room's switch).
 *
 * One line for a course, its presses inside the open one, one press at the foot, and NOTHING MOVES UNDER A FINGER. A second tap is
 * `page.mouse` on a remembered pixel, as a finger is; the truth is the club's rows.
 *
 *   1. Verify card tapped twice, and the same spot again after its answer: the card is still verified, and the place holds words
 *   2. the first of three removed, and the same spot tapped again: two remain, the removed one keeps its line, nothing asks again
 *   4. a stroke index used twice is refused in the foot with every box as typed; put right, it is saved
 *   5. a course with a scored card asks its question in the card, and the foot has no press until it is answered
 *   6. sent from Score entry for one course: that course is open on its card, and Back goes there
 *   9. thirty courses with names of sixty letters, at 320
 *   PE 1. tees being typed in a course stay when another line is opened, and when its card's form opens over them (the second read)
 *   PE 4. Remove tapped twice on the same spot removes nothing: its confirmation comes up under the finger and rests for a second
 *
 * Every test signs in with no event open but row 6: the room needs a club, not an event (row 10). Today's screen (Tournament details)
 * is `courses-today.spec.ts`. Clubs are `zz-courses-room-…`, names invented, dropped in a `finally`.
 */

test.use({ storageState: { cookies: [], origins: [] } });

/** A card that passes the club's own check: pars not sorted, every stroke index once. */
const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
const YARDS = [385, 512, 401, 362, 168, 534, 155, 410, 377, 394, 421, 181, 356, 508, 388, 432, 172, 541];
const USED_TWICE = "Stroke indexes must use each number 1–18 exactly once.";

interface Desk {
  club: Club;
  page: Page;
  /** The three courses of the club, by name, in the list's order. */
  three: string[];
}

const addCourse = (club: Club, name: string) =>
  prisma.course.create({
    data: { organizationId: club.orgId, name, city: "Invented Heath", source: "manual", distanceUnit: "yards", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
const courses = (club: Club) => prisma.course.findMany({ where: { organizationId: club.orgId }, orderBy: { name: "asc" }, select: { name: true, verifiedAt: true, pars: true, strokeIndex: true } });
const verified = async (club: Club) => (await courses(club)).filter((c) => c.verifiedAt !== null).map((c) => c.name);
const kept = async (club: Club) => (await courses(club)).map((c) => c.name);
const heldCard = async (club: Club, name: string) => {
  const c = (await courses(club)).find((x) => x.name === name)!;
  return { pars: JSON.parse(c.pars) as number[], strokeIndex: JSON.parse(c.strokeIndex) as number[] };
};

/** One club with three carded courses for one test, everything dropped after. Nobody is signed in yet. */
async function atTheDesk(what: string, { page }: { page: Page }, testInfo: TestInfo, work: (desk: Desk) => Promise<void>) {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-courses-room-${what}-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const three = ["Heath Park", "Ling Common", "Marram Links"].map((n) => `${mark} ${n}`);
    for (const name of three) await addCourse(club, name);
    await work({ club, page, three });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

test.describe("@redesign the Courses room", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size; row 9 is at 320 on both");
  });

  test("row 1: Verify card tapped twice, and the same spot again after its answer: the card is still verified and the place holds words", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("verify", { page }, testInfo, async ({ club, three }) => {
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      const saves = savesOf(page);
      await openCourses(page);
      expect(new URL(page.url()).pathname, "row 10: the room sent a club with no event open elsewhere").toBe("/courses");
      const open = await openCourse(page, three[0]);
      const verify = open.getByRole("button", { name: "Verify card", exact: true });
      await stand(page, verify);
      const spot = await middleOf(verify);
      // A double tap.
      await page.mouse.click(spot.x, spot.y);
      await page.mouse.click(spot.x, spot.y);
      await expect.poll(() => verified(club), { timeout: 20_000, message: "a double tap on Verify card left the card unverified" }).toEqual([three[0]]);
      await settled(page, saves, "Verify card");
      await expect(open.locator("[data-verified]"), "the place of Verify card does not say the card is verified").toHaveText("Verified by you", { timeout: 20_000 });

      // The same spot again, now its answer has come: no press stands there.
      const there = await standsAt(page, spot);
      expect(there.kind, `where Verify card stood there is now ${saidOf(there)}`).toBe("words");
      await page.mouse.click(spot.x, spot.y);
      await settled(page, saves, "the tap on the same spot");
      expect(await verified(club), `a tap on the spot of Verify card took the check off, or checked another card (it held ${saidOf(there)})`).toEqual([three[0]]);
      // Taking the check off is a press of its own, at the foot of the course.
      await expect(open.getByRole("button", { name: "Mark as unverified", exact: true })).toBeVisible();
      await expect(open.getByRole("button", { name: "Unverify" }), "Unverify is back").toHaveCount(0);

      await page.reload();
      await expect(courseLine(page, three[0]), "the course is not listed after a reload").toBeVisible({ timeout: 20_000 });
      await expect(courseLine(page, three[0]).locator("[data-owed]"), "a verified course with a card still owes something on its line").toHaveText("No tees yet");
      const again = await openCourse(page, three[0]);
      await expect(again.locator("[data-verified]"), "the check did not survive a reload").toContainText("Verified by");
    });
  });

  test("row 2: the first of three removed, and the same spot tapped again: two remain, and the removed course keeps its line", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("remove", { page }, testInfo, async ({ club, three }) => {
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      const saves = savesOf(page);
      await openCourses(page);
      const open = await openCourse(page, three[0]);
      const bin = open.getByRole("button", { name: "Remove", exact: true });
      await stand(page, bin);
      const first = await middleOf(bin);
      await page.mouse.click(first.x, first.y);
      const sure = library(page).getByRole("button", { name: "Remove the course", exact: true });
      await expect(sure, "CONTROL: Remove did not ask before removing").toHaveCount(1);
      expect(await kept(club), "one press removed a course without asking").toEqual(three);
      const spot = await middleOf(sure);
      // Read first: it came up where Remove stood, and takes nothing for a second (PE 4).
      await page.waitForTimeout(1_200);
      await page.mouse.click(spot.x, spot.y);
      await expect.poll(() => kept(club), { timeout: 20_000, message: "CONTROL: the first course was not removed" }).toEqual(three.slice(1));
      await settled(page, saves, "the removal");
      await expect(courseLine(page, three[0]), "the removed course lost its line, and the list moved up under the thumb").toContainText("Removed", { timeout: 20_000 });
      await expect(courseLine(page, three[0]).getByRole("button"), "the removed line takes a press").toHaveCount(0);

      const there = await standsAt(page, spot);
      await page.mouse.click(spot.x, spot.y);
      await settled(page, saves, "the tap on the same spot");
      expect(await kept(club), `a tap where "Remove the course" stood removed a course nobody chose (it held ${saidOf(there)})`).toEqual(three.slice(1));
      await expect(library(page).getByRole("button", { name: "Remove the course", exact: true }), `another course now asks to be removed (the spot held ${saidOf(there)})`).toHaveCount(0);

      await page.reload();
      await expect(courseLine(page, three[1]), "the courses left are not listed after a reload").toBeVisible({ timeout: 20_000 });
      await expect(library(page).locator("tr[data-course-line]"), "the removed line is still there once the page is opened again").toHaveCount(2);
    });
  });

  test("PE 4: Remove tapped twice on the same spot removes nothing; asked again and read, it removes", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("twice", { page }, testInfo, async ({ club, three }) => {
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      const saves = savesOf(page);
      await openCourses(page);
      const open = await openCourse(page, three[0]);
      const bin = open.getByRole("button", { name: "Remove", exact: true });
      await stand(page, bin);
      const spot = await middleOf(bin);
      // A double tap: the second comes down on whatever the first put there.
      await page.mouse.click(spot.x, spot.y);
      await page.mouse.click(spot.x, spot.y);
      await settled(page, saves, "the two taps on Remove");
      expect(await kept(club), "two taps on Remove removed the course").toEqual(three);
      // The question is still asked, and what stands where the two taps came down is its yes: had it come up elsewhere, this row would prove nothing.
      expect(saidOf(await standsAt(page, spot)), "the second tap did not come down on the confirmation: at this size the row proves nothing").toContain("Remove the course");
      await expect(courseLine(page, three[0]).getByRole("button"), "the course's line is no longer a course's line").toHaveCount(1);

      // CONTROL: read, and then pressed, it removes.
      await confirmRemove(page);
      await expect.poll(() => kept(club), { timeout: 20_000, message: "CONTROL: Remove, read and confirmed, did not remove the course" }).toEqual(three.slice(1));
      await expect(courseLine(page, three[0]), "the removed course does not keep its line").toContainText("Removed", { timeout: 20_000 });
    });
  });

  test("Keep tapped twice on the same spot keeps the course and its card's check", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("keep", { page }, testInfo, async ({ club, three }) => {
      await prisma.course.updateMany({ where: { organizationId: club.orgId, name: three[0] }, data: { verifiedAt: new Date() } });
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      const saves = savesOf(page);
      await openCourses(page);
      const open = await openCourse(page, three[0]);
      await expect(open.getByRole("button", { name: "Mark as unverified", exact: true }), "CONTROL: a verified card offers no way back").toBeVisible();
      await open.getByRole("button", { name: "Remove", exact: true }).click();
      const keep = open.getByRole("button", { name: "Keep", exact: true });
      await expect(keep, "CONTROL: Remove did not ask").toBeVisible();
      await stand(page, keep);
      const spot = await middleOf(keep);
      await page.mouse.click(spot.x, spot.y);
      await expect(keep, "CONTROL: Keep was not taken").toHaveCount(0);
      const there = await standsAt(page, spot);
      await page.mouse.click(spot.x, spot.y);
      await settled(page, saves, "the two taps on Keep");
      testInfo.annotations.push({ type: "seen", description: `where Keep stood: ${saidOf(there)}` });
      expect(await verified(club), `a second tap on Keep took the card's check away (the spot held ${saidOf(there)})`).toEqual([three[0]]);
      expect(await kept(club), "a course was removed").toEqual(three);
    });
  });

  test("PE 1: tees being typed in a course are still there after another line is opened, and after Edit the card and its Cancel; then they are saved", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("tees", { page }, testInfo, async ({ club, three }) => {
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      await openCourses(page);
      const open = await openCourse(page, three[0]);
      await open.getByRole("button", { name: "Add tees" }).click();
      const name = open.getByRole("textbox", { name: "Name", exact: true });
      const rating = open.getByRole("textbox", { name: "Course Rating", exact: true });
      await name.fill("Yellow");
      await rating.fill("71.4");
      await open.getByRole("textbox", { name: "Slope", exact: true }).fill("128");

      // Another course is opened: the first shuts, and its boxes are out of sight.
      await openCourse(page, three[1]);
      await expect(courseLine(page, three[0]).getByRole("button"), "CONTROL: the first course is still open beside the second").toHaveAttribute("aria-expanded", "false");
      await expect(open.getByRole("button", { name: "Edit the card", exact: true }), "CONTROL: the second course did not open").toBeVisible();
      await expect(name, "the tees being typed in the first course are in sight in the second").toHaveCount(0);

      await openCourse(page, three[0]);
      await expect(name, "the tees being typed were lost when another line opened").toHaveValue("Yellow");
      await expect(rating, "the rating being typed was lost when another line opened").toHaveValue("71.4");

      // The card's form stands over the course's parts, and goes again.
      await open.getByRole("button", { name: "Edit the card", exact: true }).click();
      await expect(open.getByRole("textbox", { name: "Course name" }), "CONTROL: the card's form did not open").toHaveValue(three[0]);
      await coursesDock(page).getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(name, "the tees being typed were lost when the card's form opened").toHaveValue("Yellow");
      await expect(rating, "the rating being typed was lost when the card's form opened").toHaveValue("71.4");

      // And they are the club's once saved.
      await open.getByRole("button", { name: "Save tees", exact: true }).click();
      await expect
        .poll(async () => (await prisma.tee.findMany({ where: { course: { organizationId: club.orgId, name: three[0] } }, select: { name: true, courseRating: true, slopeRating: true } })).map((t) => [t.name, t.courseRating, t.slopeRating]), { timeout: 20_000, message: "the tees typed were not stored" })
        .toEqual([["Yellow", 71.4, 128]]);
    });
  });

  test("row 4: a stroke index used twice is refused in the foot with every box as typed; put right, it is saved", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("index", { page }, testInfo, async ({ club, three }) => {
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      await openCourses(page);
      const open = await openCourse(page, three[1]);
      await open.getByRole("button", { name: "Edit the card", exact: true }).click();
      const second = page.getByRole("textbox", { name: "Stroke index, hole 2", exact: true });
      await second.fill(String(SI[0]));
      await pressTheFoot(page, "Save course");
      await expect(coursesDock(page).getByText(USED_TWICE), "the refusal is not said in the foot").toBeVisible({ timeout: 20_000 });
      await expect(open.getByText(USED_TWICE), "the refusal is said a second time, in the form").toHaveCount(0);
      await expect(page.getByRole("textbox", { name: /, hole \d+$/ }), "the card lost a box").toHaveCount(54);
      await expect(second, "the box typed in lost its figure").toHaveValue(String(SI[0]));
      await expect(page.getByRole("textbox", { name: "Par, hole 18", exact: true }), "a box nobody typed in lost its figure").toHaveValue(String(PARS[17]));
      expect((await heldCard(club, three[1])).strokeIndex, "a refused card was stored").toEqual(SI);

      await second.fill(String(SI[1]));
      await pressTheFoot(page, "Save course");
      await expect(coursesDock(page), "the foot does not say the course was saved").toContainText(`${three[1]} saved to the`, { timeout: 20_000 });
      await page.reload();
      await expect(courseLine(page, three[1]), "the course is not listed after a reload").toBeVisible({ timeout: 20_000 });
      expect((await heldCard(club, three[1])).strokeIndex).toEqual(SI);
    });
  });

  test("row 5: a course with a scored card asks its question in the card, and the foot has no press until it is answered", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("played", { page }, testInfo, async ({ club, three }) => {
      // A finished medal with one certified card on the first course: its card is history.
      const played = await prisma.course.findFirstOrThrow({ where: { organizationId: club.orgId, name: three[0] } });
      const event = await prisma.event.create({
        data: {
          organizationId: club.orgId, name: `${club.mark} Medal Already Played`, status: "completed", completedAt: new Date(), shape: "single", format: "stroke", dates: "", course: three[0],
          city: "Invented Heath", address: "", regDeadline: "", courseId: played.id, shareToken: `${club.mark}-played-token`,
        },
      });
      const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
      const player = await prisma.player.create({ data: { eventId: event.id, name: "Zz Ines Heath", email: `${club.mark}-played@example.invalid`, handicap: 9, seed: 1, status: "confirmed" } });
      await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: player.id, strokes: JSON.stringify(PARS.map((p) => p + 1)), status: "certified" } });

      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      await openCourses(page);
      const open = await openCourse(page, three[0]);
      await open.getByRole("button", { name: "Edit the card", exact: true }).click();
      await page.getByRole("textbox", { name: "Par, hole 1", exact: true }).fill("5");
      await pressTheFoot(page, "Save course");
      await expect(open.getByText("1 card has already been scored on this course."), "a card with a score on it is changed without asking").toBeVisible({ timeout: 20_000 });
      const keep = open.getByRole("button", { name: "Keep those results as they were", exact: true });
      await expect(keep, "the question has no Keep").toBeVisible();
      await expect(open.getByRole("button", { name: "Cancel", exact: true }), "the question has no Cancel of its own").toBeVisible();
      await expect(coursesDock(page), "the foot does not say to answer first").toContainText("Answer the question first.");
      await expect(coursesDock(page).getByRole("button"), "the foot holds a press beside the question").toHaveCount(0);
      expect((await heldCard(club, three[0])).pars[0], "the card was changed before the question was answered").toBe(PARS[0]);

      await keep.click();
      await expect.poll(async () => (await heldCard(club, three[0])).pars[0], { timeout: 20_000, message: "the new par was not stored" }).toBe(5);
      await expect(coursesDock(page), "the foot does not say what was kept").toContainText(`${three[0]} updated.`, { timeout: 20_000 });
      await page.reload();
      const again = await openCourse(page, three[0]);
      await expect(again.locator("[data-card-read]"), "the course does not show its new card after a reload").toContainText(`Par 5 ${PARS.slice(1).join(" ")}`);
    });
  });

  test("row 6: sent from Score entry for one course, that course is open on its card, and Back goes there", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await atTheDesk("sent", { page }, testInfo, async ({ club, three }) => {
      const { event } = await makeEvent(club, "Heath Medal", { stages: [{}], players: 2 });
      await signIn(context, baseURL!, club, event.id);
      const second = await prisma.course.findFirstOrThrow({ where: { organizationId: club.orgId, name: three[1] } });
      await openCourses(page, "/entry", second.id);
      const open = library(page).locator("td.r-course-open");
      await expect(open, "the course the link named is not open").toBeVisible({ timeout: 20_000 });
      await expect(open.getByRole("textbox", { name: "Course name" }), "the open course is not the one the link named").toHaveValue(three[1]);
      await expect(coursesDock(page).getByRole("button", { name: "Save course", exact: true }), "its card has no press at the foot").toBeVisible();
      const back = backLink(page, /^Back to /);
      await expect(back, "no way back to the screen the person was sent from").toBeVisible();
      await expect(back, "Back does not go to the screen the person came from").toHaveAttribute("href", /^\/entry(\?|$)/);
      await back.click();
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000, message: "Back did not leave Courses" }).not.toBe("/courses");
    });
  });

  test("row 9: thirty courses with names of sixty letters, at 320: nothing sideways, and the press of a line and of the foot inside the edge", async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    await atTheDesk("thirty", { page }, testInfo, async ({ club, three }) => {
      // Twenty-seven more, each name sixty letters, the last of them one unbroken run.
      const long = (i: number) => `${club.mark} ${String(i).padStart(2, "0")} `.padEnd(60, "x");
      for (let i = 0; i < 27; i++) await addCourse(club, long(i));
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      await openCourses(page);
      await expect(library(page).locator("tr[data-course-line]"), "the list does not hold the club's thirty courses").toHaveCount(30, { timeout: 20_000 });
      await expect(library(page), "the card does not count them").toContainText("30 courses");
      expect(long(3).length).toBe(60);
      await expectFitsAt320(page, library(page), "Courses with thirty long names", [
        courseLine(page, long(3)).getByRole("button"),
        courseLine(page, three[2]).getByRole("button"),
        coursesDock(page).getByRole("button", { name: "Add a course", exact: true }),
      ]);
    });
  });
});
