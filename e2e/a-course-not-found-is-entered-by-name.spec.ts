import { test, expect } from "./coverage";
import { EventScreen } from "./console/event";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * @redesign: A COURSE THE LIBRARY DOES NOT HAVE CAN STILL BE NAMED (Ajay's August ask: "course not found: the organizer
 * or player can enter it"). The picker's last rung, `onEnterNew`.
 *
 * Walked as the secretary does, on the Event screen's Where: open the Golf course box, type the first letters of a course
 * nobody has catalogued, and find, below the club's own, a row that says "Use" and the words typed. Two letters are too few to
 * offer it. Pressing it closes the list, puts the words in Course name, and Save stores them as the event's course, with no
 * library course behind it. Nothing else about the event moved.
 *
 * One club per project, `zz-course-new-<project>`, invented names, dropped in the `finally`. Service workers blocked.
 */

test.describe("@redesign", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  test.describe.configure({ timeout: 120_000 });

  test("a course nobody has catalogued is taken by the words typed, and saved as the event's course", async ({ page, context, baseURL }, testInfo) => {
    const mark = `zz-course-new-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    const club = await makeClub(mark);
    try {
      const typed = `${mark} Fernbank Heath`;
      // The club's library holds ONE course, named nothing like the words typed: a save that wrongly fell back to the
      // library's first course would then show up as a courseId, where an empty library would hide it.
      await prisma.course.create({
        data: {
          organizationId: club.orgId,
          name: `${mark} Hollins Moss`,
          pars: JSON.stringify(new Array(18).fill(4)),
          strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
          yards: JSON.stringify(new Array(18).fill(380)),
        },
      });
      const { event } = await makeEvent(club, "Summer Medal", {
        stages: [{ playedOn: "2099-06-12" }],
        event: { startOn: "2099-06-12", endOn: "2099-06-12", dates: "Jun 12, 2099" },
      });
      await signIn(context, baseURL!, club, event.id);

      const screen = new EventScreen(page);
      await screen.open();
      const where = screen.section("where");
      const box = where.getByRole("combobox", { name: "Golf course" });
      const row = page.getByRole("option", { name: /^Use/ });

      // CONTROL: two letters are too few to offer the row, so the row is the typed words' doing and not always there.
      await box.click();
      await box.fill("zz");
      await expect(row, "the row was offered for two letters").toHaveCount(0);

      await box.fill(typed);
      await expect(row, "no row offers the words typed").toHaveCount(1);
      await expect(row).toContainText(typed);
      await row.click();

      await expect(where.getByLabel("Course name"), "the words did not reach Course name").toHaveValue(typed);
      await screen.saveAndWait();

      const stored = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { course: true, courseId: true } });
      expect(stored.course, "the typed course was not stored").toBe(typed);
      expect(stored.courseId, "a library course was attached to a name nobody catalogued").toBeNull();

      // And it is still there on a fresh look.
      await page.reload();
      await page.locator("[data-event-screen]").waitFor({ state: "visible" });
      await expect(screen.section("where").getByLabel("Course name")).toHaveValue(typed);
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });
});
