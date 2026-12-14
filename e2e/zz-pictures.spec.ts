import { test, expect, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith } from "./rounds-fixture";
import * as events from "./console/events";
import { CARD_PARS, CARD_SI } from "./standard-setup-proof";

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
  const course = await prisma.course.create({ data: CARD(club.orgId, "Larchmere Links") });
  if (tees === "unrated") {
    await prisma.tee.create({ data: tee(course.id, "Green", "any", 0, 0) });
  } else {
    await prisma.tee.create({ data: tee(course.id, "Blue", "men", 73.5, 135) });
    const white = await prisma.tee.create({ data: tee(course.id, "White", "any", 71, 128) });
    await prisma.tee.create({ data: tee(course.id, "Red", "women", 70.1, 121) });
    if (tees === "standing") await prisma.course.update({ where: { id: course.id }, data: { standingTeeId: white.id } });
  }
  await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: course.id } });
  return { club, course };
}

async function enter(page: Page, context: Parameters<typeof signInWith>[0], baseURL: string, club: Awaited<ReturnType<typeof makeClub>>) {
  const { event } = await makeEvent(club, "Autumn Medal", { status: "completed", stages: [{}], players: 0 });
  await signInWith(context, baseURL, club.session, event.id);
  return events.open(page, "events");
}



let GROUND = "dark";
const dressed = (orgId: string) => prisma.organization.update({ where: { id: orgId }, data: { themeAppearance: GROUND } });
async function shoot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string) {
  for (const [w, h] of [[393, 852], [320, 640], [1280, 900]] as const)
    {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(400);
      await page.screenshot({ path: testInfo.outputPath(name + "-" + w + "-" + GROUND + ".png"), fullPage: true });
    }
  await page.setViewportSize({ width: 393, height: 852 });
}
for (const ground of ["light", "dark"]) {
test(`pictures: standard ${ground}`, async ({ page, context, baseURL }, testInfo) => {
  GROUND = ground;
  test.setTimeout(240_000);
  const mark = "zz-pic-std-" + ground;
  try {
    const { club } = await clubWithCourse(mark, "standing");
    await dressed(club.orgId);
    const create = await enter(page, context, baseURL!, club);
    await shoot(page, testInfo, "1-standard");
    for (const id of ["what", "when", "where", "tees"] as const) {
      await events.change(create, id);
      await shoot(page, testInfo, "2-open-" + id);
      await create.getByRole("button", { name: "Cancel", exact: true }).click();
    }
  } finally { await dropClub(mark); }
});
test(`pictures: tees asked ${ground}`, async ({ page, context, baseURL }, testInfo) => {
  GROUND = ground;
  test.setTimeout(240_000);
  const mark = "zz-pic-ask-" + ground;
  try {
    const { club } = await clubWithCourse(mark, "none-said");
    await dressed(club.orgId);
    const create = await enter(page, context, baseURL!, club);
    await shoot(page, testInfo, "3-tees-asked");
    await events.createButton(create).click();
    await expect(events.refusal(create)).toBeVisible();
    await shoot(page, testInfo, "4-refused");
  } finally { await dropClub(mark); }
});
test(`pictures: no course ${ground}`, async ({ page, context, baseURL }, testInfo) => {
  GROUND = ground;
  test.setTimeout(240_000);
  const mark = "zz-pic-none-" + ground;
  try {
    const club = await makeClub(mark);
    await dressed(club.orgId);
    await enter(page, context, baseURL!, club);
    await shoot(page, testInfo, "5-no-course");
  } finally { await dropClub(mark); }
});
test(`pictures: plan limit ${ground}`, async ({ page, context, baseURL }, testInfo) => {
  GROUND = ground;
  test.setTimeout(240_000);
  const mark = "zz-pic-limit-" + ground;
  try {
    const club = await makeClub(mark, { plan: "free", planTermsApply: true });
    await dressed(club.orgId);
    const { event } = await makeEvent(club, "Spring Medal", { status: "draft", stages: [{}], players: 0 });
    await signInWith(context, baseURL!, club.session, event.id);
    await events.open(page, "events");
    await shoot(page, testInfo, "6-plan-limit");
  } finally { await dropClub(mark); }
});
}
