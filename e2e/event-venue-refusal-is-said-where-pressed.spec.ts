import { test, expect } from "./coverage";
import { EventScreen } from "./console/event";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * @redesign: A VENUE CHANGE THE APP REFUSES IS SAID WHERE IT WAS PRESSED, AND NOTHING IS WRITTEN (R3 gate 1, F3).
 *
 * On the redesigned Event, "More than one course" ticks save as they are pressed (`setEventCourses`). The overlay rewrite of
 * `EventVenues` changed exactly the path a refusal takes: the alert beside the list, and the tick going back to what is stored.
 * No browser test pressed it. The refusal the action can return is the BUSY one (`refusedIfBusy`: the event's row is held by
 * another write for longer than its three-second wait), and a person meets it when a score tap or a redraw is in flight.
 *
 * Walked as the secretary does: open Event, choose More than one course, tick the second course. The Event row is held by
 * another transaction (a test-owned one, released after the refusal), so the press waits and is then refused. The refusal is
 * the app's own sentence, drawn beside the list and in view of the person who pressed; the second course is NOT ticked again;
 * and after a RELOAD, with the hold gone, the stored venues are still the first course alone.
 *
 * One club per project, `zz-evt-venue-refused-<project>`, invented names, dropped in the `finally`. Service workers blocked.
 * Memory: one context and one page, about 150 MB.
 */

test.describe("@redesign", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  test.describe.configure({ timeout: 150_000 });

  test("a venue tick refused as busy is said beside the list, in view, the tick goes back, and nothing is stored after a reload", async ({ page, context, baseURL }, testInfo) => {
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
      const where = screen.section("where");
      await where.locator("label.seg-opt", { hasText: "More than one course" }).click();
      await expect(where.getByLabel("More than one course")).toBeChecked();
      const venues = where.locator("[data-event-venues]");

      // CONTROL: the screen drew what the test expects before the press. Both courses are listed, the event's own is ticked and
      // shut, the second is not ticked, nothing is refused, and one venue is stored.
      await expect(venues.getByLabel(first.name)).toBeChecked();
      await expect(venues.getByLabel(first.name)).toBeDisabled();
      await expect(venues.getByLabel(second.name)).not.toBeChecked();
      await expect(venues.getByLabel(second.name)).toBeEnabled();
      await expect(venues.getByRole("alert")).toHaveCount(0);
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

      // PRESSED as the secretary would: tick the second course. The press waits for the row, then is refused.
      await venues.getByLabel(second.name).check({ noWaitAfter: true });
      const refusal = venues.getByRole("alert");
      await expect(refusal, "the refusal was not said beside the venue list").toBeVisible({ timeout: 30_000 });
      await expect(refusal).toContainText(/being entered on this round right now|moment/);
      await expect(refusal, "the refusal is printed where the person who pressed cannot see it").toBeInViewport();
      await expect(venues.getByRole("status"), "a refused press also said Saved").toHaveCount(0);
      await expect(venues.getByLabel(second.name), "the tick stayed on a course that was not stored").not.toBeChecked();

      // The hold goes; the screen is looked at again on a fresh load, and the row is read.
      release();
      await holding;
      holding = null;
      await page.reload();
      await page.locator("[data-event-screen]").waitFor({ state: "visible" });
      // The screen draws the venue list only for an event stored on two courses or more, so a fresh load reads "One course": the
      // refused tick left one venue. The list is opened again, as the secretary would, to see which one is ticked.
      const againWhere = screen.section("where");
      await expect(againWhere.getByLabel("One course", { exact: true }),"the refused tick left the event on more than one course").toBeChecked();
      await expect(againWhere.locator("[data-event-venues]")).toHaveCount(0);
      await againWhere.locator("label.seg-opt", { hasText: "More than one course" }).click();
      const again = againWhere.locator("[data-event-venues]");
      await expect(again.getByLabel(first.name)).toBeChecked();
      await expect(again.getByLabel(second.name), "the refused course is ticked after a reload").not.toBeChecked();
      expect(await prisma.eventCourse.count({ where: { eventId: event.id } }), "a refused press stored a venue").toBe(1);
      expect((await prisma.eventCourse.findFirstOrThrow({ where: { eventId: event.id } })).courseId).toBe(first.id);
    } finally {
      release();
      await holding?.catch(() => {});
      await dropClub(mark).catch(() => {});
    }
  });
});
