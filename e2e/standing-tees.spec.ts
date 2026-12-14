import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { openCourses } from "./console/courses";
import { prisma, makeClub, dropClub, makeEvent, signInWith, sessionOf, saidBeside, centre, type Club } from "./rounds-fixture";

/**
 * A CLUB SAYS ONCE WHICH TEES A COURSE IS PLAYED FROM (RD-04), as its secretary does it on the Courses screen, reached
 * at its building address (`/courses?stepper=1&build=1`).
 *
 *   chosen      nothing is chosen on arrival; White is picked, kept on the course, and still picked after a reload
 *   women       the ladies' set on the card is named under the box, and is not something to choose
 *   refused     a set deleted in another tab is refused beside the box and nothing is kept; after a reload it is gone
 *   read only   an organizer with no place in the club reads the answer and is given no box
 *
 * WHAT IT CANNOT SEE: an event starting from the set (the create stores it: RD-05).
 *
 * Memory: one page, one small club; nothing heavy. The service worker is blocked because this spec saves (WebKit).
 */
const WALKED = ["desktop", "phone"];
test.use({ serviceWorkers: "block", actionTimeout: 15_000 });
test.describe.configure({ timeout: 120_000 });
test.beforeAll(async () => {
  await dropClub("zz-std-tees-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];

/** A course whose first set by position is Blue: the one a guess would take. */
async function courseWithTees(club: Club) {
  const course = await prisma.course.create({
    data: { organizationId: club.orgId, name: `${club.mark} Larchmere`, pars: JSON.stringify(PARS), yards: "", strokeIndex: JSON.stringify(SI) },
  });
  const tee = (name: string, gender: string, courseRating: number, slopeRating: number, position: number) =>
    prisma.tee.create({ data: { courseId: course.id, name, gender, courseRating, slopeRating, position } });
  const blue = await tee("Blue", "men", 73.5, 135, 0);
  const white = await tee("White", "any", 71, 128, 1);
  await tee("Red", "women", 70.1, 121, 2);
  return { course, blue, white };
}

const line = (page: Page, courseId: string) => page.locator(`[data-standing-tees="${courseId}"]`);
const kept = async (id: string) => (await prisma.course.findUniqueOrThrow({ where: { id } })).standingTeeId;

test("the club's owner says which tees a course is played from, and it is kept", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const club = await makeClub(`zz-std-tees-own-${testInfo.project.name}`);
  try {
    const { course, blue, white } = await courseWithTees(club);
    await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
    await openCourses(page);
    const row = line(page, course.id);
    const box = row.getByRole("combobox");
    await expect(box, "a set was chosen for the club").toHaveValue("");
    await expect(row.getByText("Women: Red, the women's tees on this card.")).toBeVisible();
    await expect(box.locator("option"), "the women's set is offered as the men's").toHaveText([/^Not chosen yet$/, /^Blue /, /^White /]);

    await live(box, "the standing tees box");
    await centre(box);
    await box.selectOption(white.id);
    await expect.poll(() => kept(course.id), { message: "the set was not kept on the course", timeout: 20_000 }).toBe(white.id);
    await expect(row.getByRole("status")).toContainText("Saved. New events here start from the White tees.");
    await page.reload();
    await expect(box, "the answer did not survive a reload").toHaveValue(white.id, { timeout: 20_000 });

    // Blue is deleted in another tab; this screen still lists it.
    await live(box, "the standing tees box");
    await prisma.tee.delete({ where: { id: blue.id } });
    await centre(box);
    await box.selectOption(blue.id);
    const said = row.locator('p[role="alert"]');
    await expect(said).toContainText("no longer on this course", { timeout: 20_000 });
    await saidBeside(said, box, "a set that has gone");
    expect(await kept(course.id), "the refused set was kept, or the answer was lost").toBe(white.id);

    // And the set the club chose is deleted: the question is asked again, with nothing put in its place.
    await prisma.tee.delete({ where: { id: white.id } });
    expect(await kept(course.id)).toBeNull();
    await page.reload();
    await expect(row.getByText(/^No tees to choose yet\./), "the line has not been drawn again").toBeVisible({ timeout: 20_000 });
  } finally {
    await dropClub(club.mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("an organizer with no place in the club reads the answer and is given no box", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "guest organizer");
  const club = await makeClub(`zz-std-tees-guest-${testInfo.project.name}`);
  try {
    const { course, white } = await courseWithTees(club);
    await prisma.course.update({ where: { id: course.id }, data: { standingTeeId: white.id } });
    const { event } = await makeEvent(club, "Summer Stableford", { stages: [{}] });
    const email = `${club.mark}-guest@example.invalid`;
    const user = await prisma.user.create({ data: { email, name: "Wren Guest", password: "x:unusable" } });
    await prisma.account.create({ data: { eventId: event.id, name: "Wren Guest", email, role: "admin" } });
    await signInWith(context, baseURL!, sessionOf(user.id), event.id);
    await openCourses(page);
    const row = line(page, course.id);
    await expect(row.getByText("White", { exact: true }), "the answer is not there to read").toBeVisible();
    await expect(row.getByRole("combobox"), "a box the press would refuse").toHaveCount(0);
  } finally {
    await dropClub(club.mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
