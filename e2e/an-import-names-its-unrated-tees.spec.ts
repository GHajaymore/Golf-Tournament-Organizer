import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * AN IMPORT NAMES ITS UNRATED TEES (GPL row 2, on #1618).
 *
 * #1618 saves a directory tee whose rating does not fit the card's par UNRATED (0 / 0) and returns it in
 * `teeFlags`; its spec could only read the stored tees. As the secretary on Tournament details, Look up a
 * course and Add to library a stored-catalogue course (par-72 card) with three tees:
 *
 *   Blue    72.4 / 131   fits                          -> no line
 *   Forward 35.2 / 128   a nine-hole rating at par 72  -> "Rating not used: ..." is on the screen (refused)
 *   Red     61.9 / 120   d = -10.1, past 72 / 7.2 = 10 -> "Check the rating: ..." is on the screen (questioned)
 *
 * The words are the Golf Pro's ruling (S5, 8 Dec 2026), figures worked from it. Nothing goes out: the course
 * is a row of the stored catalogue, read before any live directory.
 */

const WALKED = ["desktop"];
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5]; // 72
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const YARDS = [380, 510, 165, 420, 395, 405, 150, 410, 525, 400, 385, 175, 430, 540, 395, 160, 415, 505];
const WORD = "Fernbrook";

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("after Add to library, the tee saved unrated and the tee questioned are each named on the screen", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-tee-flags-${testInfo.project.name}`;
  const imported = `${mark} ${WORD} Links`;
  const club = await makeClub(mark);
  try {
    await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: mark } } });
    await prisma.courseCatalog.create({
      data: {
        id: `${mark}-links`,
        name: imported,
        city: "Invented Bay",
        state: "OH",
        country: "US",
        par: 72,
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(YARDS),
        strokeIndex: JSON.stringify(SI),
        tees: JSON.stringify([
          { name: "Blue", gender: "men", courseRating: 72.4, slopeRating: 131, par: 72, yards: 6900 },
          { name: "Forward", gender: "any", courseRating: 35.2, slopeRating: 128, par: 72, yards: 3100 },
          { name: "Red", gender: "women", courseRating: 61.9, slopeRating: 120, par: 72, yards: 5000 },
        ]),
        cardProblem: "",
      },
    });
    const { event } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{}] });
    await signIn(context, baseURL!, club, event.id);

    await page.goto(`/event?bust=${Date.now()}`);
    await expect(page.getByRole("button", { name: "Look up a course" })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole("button", { name: "Look up a course" }).click();
    await page.getByRole("combobox", { name: "Search for a course by name or town" }).fill(WORD);
    const hit = page.locator("#course-search-results").getByRole("option").filter({ hasText: imported });
    await expect(hit, "typing did not bring the directory's course up").toBeVisible({ timeout: 20_000 });
    await hit.getByRole("button", { name: "Add to library" }).click();

    const flags = page.locator("[data-tee-flags]");
    const refused = flags.locator('[data-tee-flag="refused"]').filter({ hasText: "Forward" });
    await expect(refused, "the tee saved unrated was not named on the screen").toContainText(
      "Rating not used: 35.2 and slope 128 don't fit par 72. Type them from the scorecard.",
      { timeout: 20_000 },
    );
    const questioned = flags.locator('[data-tee-flag="questioned"]').filter({ hasText: "Red" });
    await expect(questioned, "the questioned tee was not named on the screen").toContainText("Check the rating: 61.9 against par 72 is unusual.");
    await expect(flags.filter({ hasText: "Blue" }), "a tee that fits was named").toHaveCount(0);
    await expect(flags.locator("[data-tee-flag]"), "one line per refused or questioned tee").toHaveCount(2);

    expect(errors, `screen errors:\n${errors.join("\n")}`).toEqual([]);
  } finally {
    await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: mark } } }).catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});
