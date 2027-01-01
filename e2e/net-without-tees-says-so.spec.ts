import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, signIn, CARD_PARS } from "./rounds-fixture";
import { EventScreen } from "./console/event";
import { trackDrawn } from "./console/track";
import { pressRadio } from "./press-radio";
import { live } from "./live";

/**
 * NET SCORES WITHOUT TEES SAY SO, AS THE SECRETARY MEETS IT (foundation item J27).
 *
 * A net medal on a course with no tees. Until now the launch dialog said it and the setup
 * rail did not. Now, as the person who set this up would see it:
 *
 *   - WITH a rated tee: Event details reads done, the dialog has no tee warning (control);
 *   - with the tees GONE: the track on Home says it on its Event details row ("Every step, with its
 *     reason"), and the launch dialog's "Still open" says no tees are set up;
 *   - and it is a warning, never a refusal: the same press launches.
 *
 * Marked zz-, one club per screen size, deleted afterwards. WHAT IT CANNOT SEE: a tee with a Slope
 * and no Course Rating, and a gross-only medal (both held by `j27-rail-says-unrated-tees.test.ts`
 * and `launch-warns-about-unrated-tees.test.ts`).
 */

const WALKED = ["desktop", "phone"];
const TODO = "Add tees with their Course Rating and Slope, or players get strokes off their raw Handicap Index.";

test.describe.configure({ timeout: 150_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a net medal on a course with no tees: the rail and Launch both say scores use the handicap index, and Launch still goes", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const mark = `zz-j27-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
  const errors: string[] = [];
  watchPageErrors(page, errors);
  await dropClub(mark);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Spring Medal", {
      status: "draft",
      stages: [{ playedOn: "2099-06-12", scoringBasis: "net" }],
      players: 4,
      // Money answered and a tee sheet saved with everybody on it, so the only warnings left are the flights and the tees:
      // the launch dialog shows three in full, and the tees one must be among them (`launchRows`).
      event: { dates: "Jun 12", moneyMode: "none", customYards: JSON.stringify(new Array(18).fill(380)) },
    });
    await prisma.stage.updateMany({
      where: { eventId: event.id },
      data: { teeSheet: JSON.stringify({ savedAt: new Date().toISOString(), startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "08:00", playerIds: players.map((p) => p.id) }] }) },
    });
    // The course carries its card (so nothing is held for want of one) and one RATED tee.
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} Hollins Moss`,
        pars: JSON.stringify(CARD_PARS),
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        yards: JSON.stringify(new Array(18).fill(380)),
      },
    });
    const tee = await prisma.tee.create({ data: { courseId: course.id, name: "Blue", gender: "any", courseRating: 71.5, slopeRating: 125, par: CARD_PARS.reduce((a, b) => a + b, 0) } });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
    for (const s of stages) await prisma.stage.update({ where: { id: s.id }, data: { courseId: course.id } });
    await signIn(context, baseURL!, club, event.id);

    const openDialog = async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const launch = page.getByRole("button", { name: "Publish to players" }).first();
      await expect(launch, "Publish to players is not offered").toBeVisible({ timeout: 30_000 });
      await expect(launch, "a net medal with tees was refused").toBeEnabled();
      return launch;
    };

    // CONTROL: rated tees, nothing said.
    let launch = await openDialog();
    await expect(page.getByText(TODO), "the to-do showed with rated tees").toHaveCount(0);
    await live(launch, "Publish to players");
    await launch.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Publish to players" })).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText(/No tees are set up/), "the dialog warned with rated tees").toHaveCount(0);
    await page.keyboard.press("Escape");

    // The tees go.
    await prisma.tee.delete({ where: { id: tee.id } });

    // On Home the track says it, in words, under "Every step, with its reason", with a way to Event details. (The set-up rail
    // that said it on Tournament details is deleted with the stepper's switch, B5, 10 Dec 2026.) The step never stops Launch, so
    // the track reads it Done and keeps its reason beside the word (A4, the Golf Product Lead, 10 Dec 2026: a step that holds
    // nothing is never To do and never the Now; `event-next.ts`), and the guide's Part 6 says so.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const track = page.locator("section.ls:not(.ls-folded)");
    await expect(track, "Home draws no track").toBeVisible({ timeout: 30_000 });
    const { face, stops } = await trackDrawn(page);
    // In the new frame at a desk the rail has the same stop, with its reason beside it and nothing to open.
    if (face === "old") await track.getByText("Every step, with its reason").click();
    const row = face === "new" ? stops("setup").filter({ hasText: "Event details" }) : track.locator("li.ls-row").filter({ hasText: "Event details" });
    await expect(row, "the reason is not on the screen").toBeVisible();
    await expect(row, "the track does not say players get strokes off their Handicap Index").toContainText(TODO);
    await expect(row.locator('a[href="/event"]').first(), "the track's Event details is not a way there").toBeVisible();
    await expect(row, "unrated tees hold nothing, yet the track keeps Event details open").toHaveAttribute("data-state", "done");

    launch = await openDialog();
    await live(launch, "Publish to players");
    await launch.click();
    const open = page.getByRole("dialog").getByRole("region", { name: "Still open" });
    await expect(open).toContainText("No tees are set up for the course", { timeout: 15_000 });
    await expect(open.getByRole("link", { name: /Add the Course Rating and Slope on Event details/ })).toHaveAttribute("href", "/event");

    // A warning, never a refusal: the same press launches.
    await page.getByRole("dialog").getByRole("button", { name: "Publish to players" }).click();
    await expect
      .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status, { timeout: 20_000, message: "no tees refused the launch" })
      .toBe("live");
    expect(errors).toEqual([]);
  } finally {
    await dropClub(mark).catch(() => {});
  }
});

// RD-07: on Event details the same course with no tees SAYS so on the Tees line, and the tees are asked for the moment there are some.
test.describe("@redesign", () => {
  test("a course with no tees says so on Event; once it has tees they are chosen there and kept", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const mark = `zz-j27-evt-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", {
        status: "draft",
        stages: [{ playedOn: "2099-06-12", scoringBasis: "net" }],
        players: 4,
        event: { dates: "Jun 12", startOn: "2099-06-12", endOn: "2099-06-12", moneyMode: "none" },
      });
      const course = await prisma.course.create({
        data: {
          organizationId: club.orgId,
          name: `${mark} Hollins Moss`,
          pars: JSON.stringify(CARD_PARS),
          strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
          yards: JSON.stringify(new Array(18).fill(380)),
        },
      });
      await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
      await prisma.event.update({ where: { id: event.id }, data: { courseId: course.id, course: course.name } });
      await signIn(context, baseURL!, club, event.id);

      const screen = new EventScreen(page);
      await screen.open();
      // The course has no tees: the screen says what that costs, and offers no tees to choose.
      await expect(screen.row("tees")).toContainText("No tees are set up for this course");
      await expect(screen.row("tees")).toContainText("raw Handicap Index");
      await expect(screen.changePress("tees")).toHaveCount(0);
      await expect(screen.row("tees").getByRole("link", { name: /^Add tees/ }), "the line does not say where tees are added").toHaveAttribute("href", /^\/(courses|event)/);

      // The secretary adds two rated sets on the course (set-up, not what is under test), and the question is open on the next look.
      const par = CARD_PARS.reduce((a, b) => a + b, 0);
      const tee = await prisma.tee.create({ data: { courseId: course.id, name: "Blue", gender: "any", courseRating: 71.5, slopeRating: 125, par } });
      await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 69.8, slopeRating: 120, par } });
      await screen.reload();
      await expect(screen.editor("tees"), "the new tees were not asked for").toBeVisible();
      await expect(screen.row("tees")).not.toContainText("No tees are set up");

      // PRESSED: choose them and keep them with the line's own Save, then see them on a fresh load.
      await pressRadio(screen.tee("Blue"));
      await screen.saveAndWait("tees");
      await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).defaultTeeId, { message: "the tee was not stored before the reload" }).toBe(tee.id);
      await screen.reload();
      await expect(screen.row("tees")).toContainText("Blue");
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });
});
