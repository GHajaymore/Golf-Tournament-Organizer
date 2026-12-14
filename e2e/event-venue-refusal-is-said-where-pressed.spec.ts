import { test, expect } from "./coverage";
import { EventScreen } from "./console/event";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * @redesign: A VENUE CHANGE THE APP REFUSES IS SAID WHERE IT WAS PRESSED, AND NOTHING IS WRITTEN (R3 gate 1, F3; RD-07).
 *
 * On Event details the courses are one line under Customise: how many, which, and one Save (`setEventCourses`). What is refused is
 * said over that Save, and the line stays open with what was chosen, to be tried again. The refusal the action can return is the BUSY one (`refusedIfBusy`: the event's row is held by
 * another write for longer than its three-second wait), and a person meets it when a score tap or a redraw is in flight.
 *
 * Walked as the secretary does: open Event details, Courses, two or more courses, tick the second course, Save. The Event row is
 * held by another transaction (a test-owned one, released after the refusal), so the press waits and is then refused. The refusal
 * is the app's own sentence, over the Save and in view of the person who pressed; nothing is said to be saved; after a RELOAD, with
 * the hold gone, the stored venues are still the first course alone; and the same press then keeps both.
 *
 * One club per project, `zz-evt-venue-refused-<project>`, invented names, dropped in the `finally`. Service workers blocked.
 * Memory: one context and one page, about 150 MB.
 */

test.describe("@redesign", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  test.describe.configure({ timeout: 150_000 });

  test("the courses refused as busy are said over their Save, in view; nothing is stored; the same press later keeps them", async ({ page, context, baseURL }, testInfo) => {
    const mark = `zz-evt-venue-refused-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    const club = await makeClub(mark);
    let release: () => void = () => {};
    let holding: Promise<unknown> | null = null;
    try {
      const card = { pars: JSON.stringify(new Array(18).fill(4)), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), yards: JSON.stringify(new Array(18).fill(380)) };
      const first = await prisma.course.create({ data: { organizationId: club.orgId, name: `${mark} Hollins Moss`, ...card } });
      const second = await prisma.course.create({ data: { organizationId: club.orgId, name: `${mark} Green Crest`, ...card } });
      const { event } = await makeEvent(club, "Summer Medal", {
        stages: [{ playedOn: "2099-06-12" }],
        event: { startOn: "2099-06-12", endOn: "2099-06-12", dates: "Jun 12, 2099", courseId: first.id, course: first.name },
      });
      await prisma.eventCourse.create({ data: { eventId: event.id, courseId: first.id } });
      await signIn(context, baseURL!, club, event.id);

      const screen = new EventScreen(page);
      await screen.open();
      let courses = await screen.change("courses");

      // CONTROL: the screen drew what the test expects before the press. One course, no list; then the other is offered, not ticked,
      // nothing is refused, and one venue is stored.
      await expect(courses.getByRole("radio", { name: /^One course/ })).toBeChecked();
      await pressRadio(courses.getByRole("radio", { name: "Two or more courses" }));
      await expect(courses.getByRole("checkbox", { name: second.name })).not.toBeChecked();
      await expect(screen.refusal()).toHaveCount(0);
      expect(await prisma.eventCourse.count({ where: { eventId: event.id } })).toBe(1);

      // The Event row is held by another write, as a score tap in flight would hold it.
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let taken: () => void = () => {};
      const locked = new Promise<void>((resolve) => {
        taken = resolve;
      });
      holding = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${event.id} FOR UPDATE`;
          taken();
          await held;
        },
        { timeout: 60_000, maxWait: 20_000 },
      );
      await locked;

      // PRESSED as the secretary would: tick the second course and Save. The press waits for the row, then is refused.
      await courses.getByRole("checkbox", { name: second.name }).check();
      await screen.save("courses").click();
      await expect(screen.refusal(), "the refusal was not said over the Save").toBeVisible({ timeout: 30_000 });
      await expect(screen.refusal()).toContainText(/being entered on this round right now|moment/);
      await expect(screen.refusal(), "the refusal is printed where the person who pressed cannot see it").toBeInViewport();
      await expect(screen.said(), "a refused press also said it was saved").not.toContainText("saved");
      await expect(courses.getByRole("checkbox", { name: second.name }), "what she chose was thrown away").toBeChecked();

      // The hold goes; the screen is looked at again on a fresh load, and the row is read.
      release();
      await holding;
      holding = null;
      await screen.reload();
      courses = await screen.change("courses");
      await expect(courses.getByRole("radio", { name: /^One course/ }), "the refused press left the event on more than one course").toBeChecked();
      expect(await prisma.eventCourse.count({ where: { eventId: event.id } }), "a refused press stored a venue").toBe(1);
      expect((await prisma.eventCourse.findFirstOrThrow({ where: { eventId: event.id } })).courseId).toBe(first.id);

      await pressRadio(courses.getByRole("radio", { name: "Two or more courses" }));
      const secondBox = courses.getByRole("checkbox", { name: second.name });
      await live(secondBox);
      await secondBox.check();
      await screen.saveAndWait("courses");
      expect(await prisma.eventCourse.count({ where: { eventId: event.id } })).toBe(2);
    } finally {
      release();
      await holding?.catch(() => {});
      await dropClub(mark).catch(() => {});
    }
  });
});
