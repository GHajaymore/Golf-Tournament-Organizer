import { test, expect, type Locator, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith } from "./rounds-fixture";
import * as events from "./console/events";
import { CARD_PARS, CARD_SI } from "./standard-setup-proof";

/**
 * PICTURES OF THE CREATE FOR THE SIGN-OFF (RD-06, second set, 14 Dec 2026). Never merged.
 * Each is the window, not the whole page. The club, its course and its events carry invented names; the mark stays in ids and
 * addresses, and a picture with "zz" on it is refused. The club is deleted by id, because its name no longer starts with the mark.
 */
type Club = Awaited<ReturnType<typeof makeClub>>;
const PAR = CARD_PARS.reduce((a, b) => a + b, 0);
const tee = (courseId: string, name: string, gender: string, courseRating: number, slopeRating: number) => ({ courseId, name, gender, courseRating, slopeRating, par: PAR });

async function withCourse(club: Club, standing: boolean) {
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: "Larchmere Links",
      city: "Invented Bay",
      pars: JSON.stringify(CARD_PARS),
      yards: JSON.stringify(CARD_PARS.map((p) => p * 95)),
      strokeIndex: JSON.stringify(CARD_SI),
      source: "manual",
    },
  });
  await prisma.tee.create({ data: tee(course.id, "Blue", "men", 73.5, 135) });
  const white = await prisma.tee.create({ data: tee(course.id, "White", "any", 71, 128) });
  await prisma.tee.create({ data: tee(course.id, "Red", "women", 70.1, 121) });
  if (standing) await prisma.course.update({ where: { id: course.id }, data: { standingTeeId: white.id } });
  await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: course.id } });
}

const SIZES = [[393, 852], [320, 640], [1280, 900]] as const;

async function shoot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string, ground: string, opened: Locator | null = null, sizes: ReadonlyArray<readonly [number, number]> = SIZES) {
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    if (opened) await opened.scrollIntoViewIfNeeded();
    else await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    expect(await page.locator("body").innerText(), "the fixture's mark can be read in the picture").not.toMatch(/zz/i);
    await page.screenshot({ path: testInfo.outputPath(`${name}-${w}-${ground}.png`) });
  }
}

/** One club with an invented name, on the ground asked for, gone at the end whatever happened. */
async function withClub(mark: string, ground: string, opts: Parameters<typeof makeClub>[1], run: (club: Club) => Promise<void>) {
  const club = await makeClub(mark, opts);
  try {
    await prisma.organization.update({ where: { id: club.orgId }, data: { name: "Larchmere Golf Club", themeAppearance: ground } });
    await run(club);
  } finally {
    await prisma.organization.deleteMany({ where: { id: club.orgId } });
    await dropClub(mark);
  }
}

const past = (name: string, status: string) => ({ status, stages: [{}], players: 0, event: { name, course: "Larchmere Links", startOn: "2026-10-10", endOn: "2026-10-10", dates: "10 Oct 2026" } });

for (const ground of ["light", "dark"]) {
  test(`pictures: standard ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic-std-${ground}`, ground, {}, async (club) => {
      await withCourse(club, true);
      await signInWith(context, baseURL!, club.session, "");
      const create = await events.open(page, "new");
      await shoot(page, testInfo, "1-standard", ground);
      for (const id of ["what", "when", "where", "tees"] as const) {
        await events.change(create, id);
        await shoot(page, testInfo, `2-open-${id}`, ground, events.row(create, id));
        await create.getByRole("button", { name: "Cancel", exact: true }).click();
      }
      await create.getByRole("button", { name: "Change the name", exact: true }).click();
      await shoot(page, testInfo, "2-open-name", ground, events.row(create, "what"));
    });
  });

  test(`pictures: tees asked ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic-ask-${ground}`, ground, {}, async (club) => {
      await withCourse(club, false);
      await signInWith(context, baseURL!, club.session, "");
      const create = await events.open(page, "new");
      await shoot(page, testInfo, "3-tees-asked", ground);
      await events.createButton(create).click();
      await expect(events.refusal(create)).toBeVisible();
      await shoot(page, testInfo, "4-refused", ground, events.row(create, "tees"));
    });
  });

  test(`pictures: no course ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic-none-${ground}`, ground, {}, async (club) => {
      await signInWith(context, baseURL!, club.session, "");
      await events.open(page, "new");
      await shoot(page, testInfo, "5-no-course", ground);
    });
  });

  test(`pictures: plan limit ${ground}`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    await withClub(`zz-pic-limit-${ground}`, ground, { plan: "free", planTermsApply: true }, async (club) => {
      await makeEvent(club, "Spring Medal", { status: "draft", stages: [{}], players: 0, event: { name: "Spring Medal", course: "Larchmere Links" } });
      await signInWith(context, baseURL!, club.session, "");
      const create = await events.open(page, "new");
      await expect(create).toContainText("Spring Medal");
      await shoot(page, testInfo, "6-plan-limit", ground);
    });
  });
}

test("pictures: events light", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  await withClub("zz-pic-events-light", "light", {}, async (club) => {
    await withCourse(club, true);
    const { event } = await makeEvent(club, "Autumn Medal", past("Autumn Medal", "completed"));
    await signInWith(context, baseURL!, club.session, event.id);
    const create = await events.open(page, "events");
    const sizes = [[393, 852], [1280, 900]] as const;
    await shoot(page, testInfo, "7-events", "light", null, sizes);
    await shoot(page, testInfo, "7-events-create", "light", events.row(create, "tees"), sizes);
  });
});
