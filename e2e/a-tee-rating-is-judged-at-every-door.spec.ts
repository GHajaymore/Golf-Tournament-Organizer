import { test, expect, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * A TEE'S COURSE RATING IS JUDGED AGAINST PAR AT EVERY DOOR THAT WRITES A TEE (S5, the Golf Pro's ruling
 * of 8 Dec 2026; PR #1618).
 *
 * Rule 6.1a adds Course Rating minus Par to every player's strokes one for one, so a rating ten wrong is
 * ten wrong strokes for the whole field. Before S5 the tee editor refused ANY rating under 55 (every
 * nine-hole rating, every eighteen-hole par-3 course) and the directory import judged nothing. As the
 * secretary, on Tournament details:
 *
 *   a nine-hole tee, 35.8 / 113 / par 36   -> saves (d = -0.2); the old floor refused it
 *   55.9 on a par-72 card                  -> refused in the ruling's words, said under Save tees, nothing
 *                                              stored (d = -16.1, past the line at 72 / 4.5 = 16)
 *   the same set put right to 56.0         -> saves (exactly on the line is the milder answer)
 *   a nine-hole rating typed against 72    -> refused in the "nine-hole rating" words
 *   Look up a course, Add to library       -> a tee the directory publishes at 35.2 / 128 against a par-72
 *                                              card comes in with its name and par but UNRATED (0 / 0); a
 *                                              tee that fits keeps its figures; none is dropped
 *
 * Every figure is worked from the ruling's lines (d = CR - par; refused when |d| > par / 4.5), not from the
 * code. The par is the CARD's, so the nine-hole course is built with nine holes and the other with eighteen.
 *
 * WHAT IT CANNOT SEE: the import's flag text ("Rating not used: ...") is returned by the action and is not
 * drawn by CoursePicker / CourseSearch yet (owed in #1618), so the import step reads the stored tees, not a
 * message. Nothing goes out: the course is a row of the stored catalogue (`CourseCatalog`), read before any
 * live directory.
 */

const WALKED = ["desktop"];
const NINE = [4, 4, 3, 5, 4, 4, 3, 5, 4]; // 36
const NINE_SI = [7, 1, 9, 5, 3, 2, 8, 6, 4];
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5]; // 72
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const YARDS = [380, 510, 165, 420, 395, 405, 150, 410, 525, 400, 385, 175, 430, 540, 395, 160, 415, 505];
const WORD = "Wexcombe";

test.describe.configure({ timeout: 240_000 });
test.use({ actionTimeout: 15_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const box = (within: Locator, label: string | RegExp) => within.locator(".field", { has: within.page().locator("label", { hasText: label }) }).locator("input, textarea, select").first();
/** The tee panel of one course: the row under its own line in the library. */
const teesOf = (page: Page, course: string) => page.locator("tr").filter({ hasText: course }).first().locator("xpath=following-sibling::tr[1]").locator("details").first();

async function saveWith(tees: Locator, rating: string, slope: string, par: string) {
  await box(tees, /^Name$/).fill("Blue");
  await box(tees, /^Rated for$/).selectOption("men");
  await box(tees, /^Course Rating$/).fill(rating);
  await box(tees, /^Slope$/).fill(slope);
  await box(tees, /^Par$/).fill(par);
  await tees.getByRole("button", { name: "Save tees" }).click();
}

test("a tee's rating is judged against the card's par: a nine-hole rating saves, an impossible one is refused where pressed, an import never rates what does not fit", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-tee-door-${testInfo.project.name}`;
  const nine = `${mark} Nine Holes`;
  const full = `${mark} Eighteen Holes`;
  const imported = `${mark} ${WORD} Heath`;
  const catId = `${mark}-heath`;
  const club = await makeClub(mark);
  try {
    await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: mark } } });
    await prisma.course.create({
      data: { organizationId: club.orgId, name: nine, city: "Invented Bay", source: "manual", pars: JSON.stringify(NINE), strokeIndex: JSON.stringify(NINE_SI), yards: "" },
    });
    await prisma.course.create({
      data: { organizationId: club.orgId, name: full, city: "Invented Bay", source: "manual", pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(YARDS) },
    });
    // The directory's course: a card of 72, and three tees (one fits, one is a nine-hole rating against 72, one is a little unusual).
    await prisma.courseCatalog.create({
      data: {
        id: catId,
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

    const stored = (name: string) => prisma.course.findFirst({ where: { organizationId: club.orgId, name }, include: { tees: { orderBy: { position: "asc" } } } });

    await page.goto(`/event?bust=${Date.now()}`);
    await expect(page.locator("tr").filter({ hasText: nine }).first(), "the nine-hole course is not in the library").toBeVisible({ timeout: 20_000 });

    await test.step("a nine-hole rating, 35.8 / 113 / par 36, saves (the old floor of 55 refused it)", async () => {
      const tees = teesOf(page, nine);
      await tees.getByRole("button", { name: "Add tees" }).click();
      await saveWith(tees, "35.8", "113", "36");
      await expect
        .poll(async () => (await stored(nine))?.tees.map((t) => [t.name, t.courseRating, t.slopeRating, t.par]), { timeout: 20_000, message: "a nine-hole rating was not stored" })
        .toEqual([["Blue", 35.8, 113, 36]]);
    });

    await test.step("a rating far off par is refused in the ruling's words, where Save tees was pressed, and nothing is stored", async () => {
      const tees = teesOf(page, full);
      await tees.getByRole("button", { name: "Add tees" }).click();
      await saveWith(tees, "55.9", "120", "72");
      // d = 55.9 - 72 = -16.1; the line at par 72 is 72 / 4.5 = 16.0.
      const said = tees.getByText("A Course Rating of 55.9 and par 72 can't both be right for one set of tees. Check both on the scorecard.");
      await expect(said, "55.9 on a par-72 card was not refused in the ruling's words").toBeVisible({ timeout: 20_000 });
      await expect(said, "the refusal is not on the screen of the person who pressed Save tees").toBeInViewport();
      const [at, pressed] = [await said.boundingBox(), await tees.getByRole("button", { name: "Save tees" }).boundingBox()];
      expect(at && pressed, "could not measure the refusal or Save tees").toBeTruthy();
      const gap = Math.max(0, at!.y - (pressed!.y + pressed!.height), pressed!.y - (at!.y + at!.height));
      expect(gap, `the refusal is ${Math.round(gap)}px from Save tees`).toBeLessThanOrEqual(200);
      expect((await stored(full))!.tees, "a refused tee was stored").toHaveLength(0);
    });

    await test.step("a nine-hole rating typed against par 72 is refused as a nine-hole rating", async () => {
      const tees = teesOf(page, full);
      await box(tees, /^Course Rating$/).fill("35.2");
      await box(tees, /^Slope$/).fill("128");
      await tees.getByRole("button", { name: "Save tees" }).click();
      await expect(
        tees.getByText("A Course Rating of 35.2 looks like a nine-hole rating, and par 72 is for eighteen holes. Type both for the same holes."),
        "a nine-hole rating against an eighteen-hole par was not said to be one",
      ).toBeVisible({ timeout: 20_000 });
      expect((await stored(full))!.tees, "a refused tee was stored").toHaveLength(0);
    });

    await test.step("put right to 56.0, exactly on the line, it saves", async () => {
      const tees = teesOf(page, full);
      await box(tees, /^Course Rating$/).fill("56.0");
      await box(tees, /^Slope$/).fill("120");
      await tees.getByRole("button", { name: "Save tees" }).click();
      await expect
        .poll(async () => (await stored(full))?.tees.map((t) => [t.name, t.courseRating, t.slopeRating, t.par]), { timeout: 20_000, message: "a rating exactly on the line was not stored" })
        .toEqual([["Blue", 56, 120, 72]]);
    });

    await test.step("the directory import keeps every tee, and saves the one that does not fit unrated", async () => {
      await page.goto(`/event?bust=${Date.now()}`);
      await expect(page.getByRole("button", { name: "Look up a course" })).toBeEnabled();
      await page.getByRole("button", { name: "Look up a course" }).click();
      const search = page.getByRole("combobox", { name: "Search for a course by name or town" });
      await search.fill(WORD);
      const hit = page.locator("#course-search-results").getByRole("option").filter({ hasText: imported });
      await expect(hit, "typing did not bring the directory's course up").toBeVisible({ timeout: 20_000 });
      await hit.getByRole("button", { name: "Add to library" }).click();
      await expect.poll(async () => (await stored(imported))?.tees.length ?? 0, { timeout: 20_000, message: "the import stored no tees" }).toBe(3);
      const got = (await stored(imported))!.tees.map((t) => [t.name, t.gender, t.courseRating, t.slopeRating, t.par]);
      expect(got, "Blue fits par 72 and keeps its figures; Forward (35.2 against 72) keeps name, gender and par but is unrated; Red (61.9, a question not a refusal) is saved as published").toEqual([
        ["Blue", "men", 72.4, 131, 72],
        ["Forward", "any", 0, 0, 72],
        ["Red", "women", 61.9, 120, 72],
      ]);
    });

    expect(errors, `screen errors:\n${errors.join("\n")}`).toEqual([]);
  } finally {
    await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: mark } } }).catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});
