import { test, expect, type Locator, type Page, type TestInfo } from "./coverage";
import { prisma, makeClub, dropClub, type Club } from "./rounds-fixture";
import { middleOf, savesOf, settled, stand } from "./remembered-spot";
import { openCourses, library, coursesDock, courseLine, openCourse, pressTheFoot, confirmRemove } from "./console/courses";

/**
 * THE COURSES ROOM, USED IN A HURRY, ON A POOR SIGNAL, AND BY TWO PEOPLE (2 Jan 2027). Beside `courses-room.spec.ts`, which walks the
 * plain paths. Each row is one person's act and what the club then holds:
 *
 *   1. an answer that never comes, to Save tees, Remove them, Add course (pasted) and Add to library: the room stays, with what was typed
 *   2. a card saved after somebody else renamed the course, and a slope after somebody renamed the tees: the new names stay
 *   2b. a slope or a par somebody else changed meanwhile: a name saved here leaves it, a figure typed over it is refused where Save was
 *       pressed with the typing kept, and the next press is over the figures now shown (the QA Director's condition, 2 Jan 2027)
 *   3. Verify card over a card changed since this screen was drawn: said, not stored, and the next press is over the card now shown
 *   4. a home course that was refused: the box goes back to the one the club holds
 *   5. a course somebody else removed: pressed here, its line says Removed
 *   6. Remove pressed again after an answer was lost: the old words go when the course does
 *   7. a line opened while the one above it is open: it stays under the finger, and a second tap there does nothing
 *   8. Edit the card on a course with many tees: the card's boxes are on the screen
 *   9. a pasted course says it was added
 *  10. a course just added from the look-up says so on its own line, and a second tap adds no other
 *  11. the boxes of a set of tees are shut while it is being saved
 *
 * Clubs are `zz-courses-held-…`, names invented, dropped in a `finally`.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
const DIDNT_LOAD = "This screen didn";

interface Desk {
  club: Club;
  page: Page;
  three: string[];
  ids: string[];
}

/** One club with three carded courses, each with `sets` sets of tees, signed in and on the Courses screen. */
async function atTheDesk(what: string, { page, baseURL }: { page: Page; baseURL?: string }, testInfo: TestInfo, work: (desk: Desk) => Promise<void>, sets = 1) {
  const mark = `zz-courses-held-${what}-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const three = ["Heath Park", "Ling Common", "Marram Links"].map((n) => `${mark} ${n}`);
    const ids: string[] = [];
    for (const name of three) {
      const made = await prisma.course.create({
        data: {
          organizationId: club.orgId, name, city: "Invented Heath", source: "manual", distanceUnit: "yards",
          pars: JSON.stringify(PARS), yards: JSON.stringify(PARS.map((p) => p * 95)), strokeIndex: JSON.stringify(SI),
          tees: { create: Array.from({ length: sets }, (_, i) => ({ name: `Zz Set ${i + 1}`, gender: "any", courseRating: 71 + i / 10, slopeRating: 125 + i, par: 72, position: i })) },
        },
      });
      ids.push(made.id);
    }
    await page.context().addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
    await openCourses(page);
    await work({ club, page, three, ids });
  } finally {
    await dropClub(mark);
  }
}

const button = (at: Locator, name: string) => at.getByRole("button", { name, exact: true }).first();
const held = (id: string) => prisma.course.findUniqueOrThrow({ where: { id }, include: { tees: { orderBy: { position: "asc" } } } });
/** The next saves reach the club, and no answer comes back. */
async function losesTheAnswer(page: Page) {
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    // Its own connection: one kept open is handed to the page's next save after this one is dropped.
    await route.fetch({ headers: { ...req.headers(), connection: "close" } }).catch(() => null);
    await route.abort();
  });
}
const signalIsBack = (page: Page) => page.unrouteAll({ behavior: "ignoreErrors" });
/** The room is still there, and the lost answer is said in `where`: the part of it the press was in. */
async function theRoomStays(page: Page, after: string, where: Locator) {
  await expect(where.getByText(/before the answer came back/).first(), `${after}: a lost answer is not said where the press was`).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(DIDNT_LOAD), `${after}: the screen was taken away`).toHaveCount(0);
  await expect(library(page), `${after}: the room is gone`).toBeVisible();
}
async function pasteACourse(page: Page, name: string) {
  const room = library(page);
  await button(room, "Paste a card").click();
  await room.getByLabel("Course name").fill(name);
  await room.getByLabel("Par", { exact: true }).fill(PARS.join(" "));
  await room.getByLabel("Stroke index", { exact: true }).fill(SI.join(" "));
}

test.describe("@redesign the Courses room, in a hurry and by two people", () => {
  test.beforeEach(({ page }, testInfo) => {
    page.setDefaultTimeout(20_000);
    test.skip(!["desktop", "phone", "small-phone"].includes(testInfo.project.name), "walked at laptop, phone and small phone size");
    test.setTimeout(180_000);
  });
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("row 1a: no answer to Save tees or to removing a set: the room stays with what was typed", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("lost-tees", { page, baseURL }, testInfo, async ({ three }) => {
      const open = await openCourse(page, three[0]);
      await button(open, "Add tees").click();
      await open.getByLabel("Name", { exact: true }).fill("Zz Red");
      await open.getByLabel("Slope").fill("122");
      await losesTheAnswer(page);
      await button(open, "Save tees").click();
      await theRoomStays(page, "Save tees", open);
      await expect(open.getByLabel("Name", { exact: true }), "the tees being typed are gone").toHaveValue("Zz Red");
      await expect(open.getByLabel("Slope")).toHaveValue("122");
      await signalIsBack(page);
      await openCourses(page);
      const again = await openCourse(page, three[1]);
      await again.getByTitle("Remove these tees").first().click();
      await losesTheAnswer(page);
      await button(again, "Remove them").click();
      await theRoomStays(page, "Remove them", again);
    });
  });

  test("row 1b: no answer to a pasted card or to a course from the look-up: the room stays with what was typed", async ({ page, baseURL }, testInfo) => {
    const known = `zz-courses-held-${testInfo.project.name}`;
    await atTheDesk("lost-add", { page, baseURL }, testInfo, async ({ club }) => {
      await pressTheFoot(page, "Add a course");
      await pasteACourse(page, `${club.mark} Pasted`);
      await losesTheAnswer(page);
      await button(library(page), "Add course").click();
      await theRoomStays(page, "Add course", library(page));
      await expect(library(page).getByLabel("Course name"), "the pasted card is gone").toHaveValue(`${club.mark} Pasted`);
      await signalIsBack(page);
      try {
        await prisma.courseCatalog.create({ data: { id: known, name: `Zzquorn Heath ${testInfo.project.name}`, city: "Invented Heath", par: 72, pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI) } });
        await openCourses(page);
        await pressTheFoot(page, "Add a course");
        await library(page).getByLabel("Search for a course by name or town").fill(`Zzquorn Heath ${testInfo.project.name}`);
        const add = library(page).getByRole("button", { name: "Add to library" }).first();
        await expect(add).toBeVisible({ timeout: 20_000 });
        await losesTheAnswer(page);
        await add.click();
        await theRoomStays(page, "Add to library", library(page));
        await signalIsBack(page);
      } finally {
        await prisma.courseCatalog.deleteMany({ where: { id: known } });
      }
    });
  });

  test("row 2: a card and a slope saved after somebody else's rename: the new names stay", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("rename", { page, baseURL }, testInfo, async ({ club, three, ids }) => {
      const saves = savesOf(page);
      let open = await openCourse(page, three[0]);
      await open.getByTitle("Edit these tees").first().click();
      await open.getByLabel("Slope").fill("131");
      const [set] = (await held(ids[0])).tees;
      await prisma.tee.update({ where: { id: set.id }, data: { name: "Zz Ruby", gender: "women" } });
      await button(open, "Save tees").click();
      await settled(page, saves, "Save tees");
      const [now] = (await held(ids[0])).tees;
      expect([now.slopeRating, now.name, now.gender], "a slope saved here put back the name and the players of the set").toEqual([131, "Zz Ruby", "women"]);

      open = await openCourse(page, three[0]);
      await button(open, "Edit the card").click();
      await page.getByLabel("Par, hole 1", { exact: true }).fill("5");
      await page.getByLabel("Par, hole 2", { exact: true }).fill("4");
      await prisma.course.update({ where: { id: ids[0] }, data: { name: `${club.mark} Renamed`, city: "New Town", distanceUnit: "metres" } });
      await pressTheFoot(page, "Save course");
      await settled(page, saves, "Save course");
      const c = await held(ids[0]);
      expect((JSON.parse(c.pars) as number[]).slice(0, 2), "CONTROL: the card was not saved").toEqual([5, 4]);
      expect([c.name, c.city, c.distanceUnit], "a card saved here put back the name, the town and the unit").toEqual([`${club.mark} Renamed`, "New Town", "metres"]);
      // A name typed here is still saved.
      open = await openCourse(page, `${club.mark} Renamed`);
      await button(open, "Edit the card").click();
      await page.getByLabel("Course name").fill(`${club.mark} Typed here`);
      await pressTheFoot(page, "Save course");
      await settled(page, saves, "Save course");
      expect((await held(ids[0])).name).toBe(`${club.mark} Typed here`);
      await page.reload();
      await expect(courseLine(page, `${club.mark} Typed here`), "after a reload the room does not show the name typed").toBeVisible();
    });
  });

  test("row 2b: a slope or a par somebody else changed meanwhile is never put back, and a figure typed over it is refused with the typing kept", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("figures", { page, baseURL }, testInfo, async ({ club, three, ids }) => {
      const saves = savesOf(page);
      const [set] = (await held(ids[0])).tees;
      const slopeHeld = async () => (await held(ids[0])).tees[0].slopeRating;
      const parsHeld = async () => JSON.parse((await held(ids[1])).pars) as number[];

      // THE SLOPE. Only the name of the set is typed here; another desk makes the slope 135 meanwhile.
      let open = await openCourse(page, three[0]);
      await open.getByTitle("Edit these tees").first().click();
      await expect(open.getByLabel("Slope"), "CONTROL: the set did not open on the slope the club held").toHaveValue("125");
      await open.getByLabel("Name", { exact: true }).fill("Zz Amber");
      await prisma.tee.update({ where: { id: set.id }, data: { slopeRating: 135 } });
      await button(open, "Save tees").click();
      await settled(page, saves, "Save tees");
      const [renamed] = (await held(ids[0])).tees;
      expect([renamed.name, renamed.slopeRating], "SERIOUS: a rename of the set put back the slope another desk had changed").toEqual(["Zz Amber", 135]);

      // A slope typed over one this desk never saw: refused under Save tees, the typing kept, nothing stored.
      await openCourses(page);
      open = await openCourse(page, three[0]);
      await open.getByTitle("Edit these tees").first().click();
      await expect(open.getByLabel("Slope"), "CONTROL: the room was not drawn with the slope of 135").toHaveValue("135");
      await open.getByLabel("Slope").fill("128");
      await prisma.tee.update({ where: { id: set.id }, data: { slopeRating: 140 } });
      await button(open, "Save tees").click();
      await expect(open, "a slope typed over one nobody here saw is not refused where Save tees was pressed").toContainText("changed to 140 on another screen", { timeout: 20_000 });
      await settled(page, saves, "Save tees, refused");
      expect(await slopeHeld(), "SERIOUS: a slope typed over one this desk never saw was stored over it").toBe(140);
      await expect(open.getByLabel("Slope"), "the refusal threw away the slope that was typed").toHaveValue("128");
      // Pressed again, over the figure now said: the desk has seen 140, and its 128 is its own.
      await button(open, "Save tees").click();
      await expect.poll(slopeHeld, { timeout: 20_000, message: "Save tees, pressed again over the slope now shown, did not save" }).toBe(128);
      await settled(page, saves, "Save tees, again");

      // THE PARS. The 1st and 2nd are typed here; another desk makes the 17th a 5 and the 18th a 3 meanwhile.
      const theirs = [...PARS.slice(0, 16), 5, 3];
      await openCourses(page);
      open = await openCourse(page, three[1]);
      await button(open, "Edit the card").click();
      await page.getByLabel("Par, hole 1", { exact: true }).fill("5");
      await page.getByLabel("Par, hole 2", { exact: true }).fill("4");
      await prisma.course.update({ where: { id: ids[1] }, data: { pars: JSON.stringify(theirs) } });
      await pressTheFoot(page, "Save course");
      await expect(library(page), "pars typed over a card nobody here saw are not refused in the room").toContainText(`The pars of ${three[1]} were changed on another screen`, { timeout: 20_000 });
      await settled(page, saves, "Save course, refused");
      expect(await parsHeld(), "SERIOUS: the pars as this desk first saw them were put back over the ones another desk saved").toEqual(theirs);
      await expect(page.getByLabel("Par, hole 1", { exact: true }), "the refusal threw away the par that was typed").toHaveValue("5");
      await expect(page.getByLabel("Par, hole 17", { exact: true }), "a box nobody typed in still shows the par the club no longer holds").toHaveValue("5");
      // Pressed again, over the card now shown: the two holes typed are stored, and the other desk's two stay.
      await pressTheFoot(page, "Save course");
      await expect.poll(parsHeld, { timeout: 20_000, message: "Save course, pressed again over the card now shown, did not save" }).toEqual([5, 4, ...theirs.slice(2)]);
      await settled(page, saves, "Save course, again");

      // A name typed here, and a par changed there meanwhile: the name is stored and the par is theirs.
      const theirsAgain = [5, 4, 4, 3, 4, ...theirs.slice(5)];
      await openCourses(page);
      open = await openCourse(page, three[1]);
      await button(open, "Edit the card").click();
      await page.getByLabel("Course name").fill(`${club.mark} Typed here`);
      await prisma.course.update({ where: { id: ids[1] }, data: { pars: JSON.stringify(theirsAgain) } });
      await pressTheFoot(page, "Save course");
      await expect.poll(async () => (await held(ids[1])).name, { timeout: 20_000, message: "CONTROL: the name typed was not stored" }).toBe(`${club.mark} Typed here`);
      await settled(page, saves, "Save course, the name");
      expect(await parsHeld(), "SERIOUS: a rename of the course put back the pars another desk had changed").toEqual(theirsAgain);
    });
  });

  test("row 3: Verify card over a card changed since: said, not stored, and the next press is over the card now shown", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("verify", { page, baseURL }, testInfo, async ({ three, ids }) => {
      const saves = savesOf(page);
      const open = await openCourse(page, three[0]);
      const other = [...SI].reverse();
      await prisma.course.update({ where: { id: ids[0] }, data: { strokeIndex: JSON.stringify(other) } });
      await button(open, "Verify card").click();
      await settled(page, saves, "Verify card");
      expect((await held(ids[0])).verifiedAt, "a card nobody at this screen had seen is marked as checked").toBeNull();
      await expect(coursesDock(page)).toContainText("was changed on another screen. Look again", { timeout: 20_000 });
      await expect(open.locator("[data-card-read]")).toContainText(other.join(" "));
      await button(open, "Verify card").click();
      await expect.poll(async () => (await held(ids[0])).verifiedAt !== null, { timeout: 20_000 }).toBe(true);
    });
  });

  test("row 4: a home course that was refused: the box goes back to the one the club holds", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("home", { page, baseURL }, testInfo, async ({ club, three, ids }) => {
      const saves = savesOf(page);
      const box = library(page).getByRole("combobox").first();
      const choose = async (name: string) => {
        await box.click();
        await box.fill(name.split(" ").slice(-2).join(" "));
        await page.getByRole("option").filter({ hasText: name }).first().click();
      };
      await choose(three[0]);
      await expect(coursesDock(page)).toContainText("New tournaments will start at this course.", { timeout: 20_000 });
      await settled(page, saves, "the home course"); // its answer draws the list again: the course goes only after that
      await prisma.course.delete({ where: { id: ids[2] } });
      await choose(three[2]);
      await expect(coursesDock(page)).toContainText("Course not found.", { timeout: 20_000 });
      await expect(box, "the box names a home course the club does not hold").toHaveValue(three[0]);
      expect((await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId } })).defaultCourseId).toBe(ids[0]);
    });
  });

  test("row 5: a course somebody else removed: pressed here, its line says Removed", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("gone", { page, baseURL }, testInfo, async ({ three, ids }) => {
      await openCourse(page, three[0]);
      await prisma.course.deleteMany({ where: { id: { in: ids.slice(0, 2) } } });
      await button(library(page), "Remove").click();
      await confirmRemove(page);
      await expect(courseLine(page, three[0]), "a course that is gone is still offered").toContainText("Removed", { timeout: 20_000 });
      await expect(courseLine(page, three[1])).toContainText("Removed");
      await expect(courseLine(page, three[2]).getByRole("button")).toBeVisible();
    });
  });

  test("row 6: Remove pressed again after a lost answer: the old words go when the course does", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("again", { page, baseURL }, testInfo, async ({ three }) => {
      const open = await openCourse(page, three[0]);
      await button(open, "Remove").click();
      await page.route("**/*", (route) => (route.request().method() === "POST" && route.request().headers()["next-action"] ? route.abort() : route.fallback()));
      await confirmRemove(page);
      await expect(coursesDock(page)).toContainText("before the answer came back", { timeout: 20_000 });
      await expect(coursesDock(page), "nothing was typed for Remove").not.toContainText("What you entered");
      await signalIsBack(page);
      await button(open, "Remove").click();
      await confirmRemove(page);
      await expect(courseLine(page, three[0])).toContainText("Removed", { timeout: 20_000 });
      await expect(coursesDock(page), "the course is gone, and the foot still says nobody can tell").not.toContainText("before the answer came back");
    });
  });

  test("row 7: a line opened while the one above it is open stays under the finger, and a second tap there does nothing", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("line", { page, baseURL }, testInfo, async ({ three, ids }) => {
      await openCourse(page, three[0]);
      await page.waitForTimeout(1_200);
      const change = courseLine(page, three[2]).getByRole("button");
      await stand(page, change);
      const spot = await middleOf(change);
      await page.mouse.click(spot.x, spot.y);
      await page.waitForTimeout(250);
      const now = await middleOf(change);
      // Where the page is already at its top there is nothing left to scroll: then only the second tap is asked about.
      if ((await page.evaluate(() => scrollY)) > 0) expect(Math.abs(now.y - spot.y), `the line pressed went ${now.y - spot.y}px away from the finger`).toBeLessThanOrEqual(3);
      await page.mouse.click(spot.x, spot.y);
      await page.waitForTimeout(500);
      await expect(change, "the second tap shut the line").toHaveAttribute("aria-expanded", "true");
      expect((await held(ids[2])).verifiedAt).toBeNull();
    }, 4);
  });

  test("row 8: Edit the card on a course with many tees: the card's boxes are on the screen", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("form", { page, baseURL }, testInfo, async ({ three }) => {
      const open = await openCourse(page, three[2]);
      await button(open, "Edit the card").click();
      await expect(page.getByLabel("Course name"), "the form opened out of sight").toBeInViewport();
    }, 8);
  });

  test("row 9: a pasted course says it was added", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("paste", { page, baseURL }, testInfo, async ({ club }) => {
      await pressTheFoot(page, "Add a course");
      await pasteACourse(page, `${club.mark} Pasted`);
      await button(library(page), "Add course").click();
      await expect(courseLine(page, `${club.mark} Pasted`)).toBeVisible({ timeout: 20_000 });
      await expect(coursesDock(page), "the card shut and nothing says the course was added").toContainText(`${club.mark} Pasted added.`);
    });
  });

  test("row 10: a course just added from the look-up says so on its line, and a second tap adds no other", async ({ page, baseURL }, testInfo) => {
    const known = `zz-courses-held-two-${testInfo.project.name}`;
    try {
      for (let i = 1; i <= 7; i++)
        await prisma.courseCatalog.create({ data: { id: `${known}-${i}`, name: `Zzling Moor ${testInfo.project.name} ${i}`, city: "Invented Heath", par: 72, pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), tees: JSON.stringify([{ name: "White", gender: "men", courseRating: 71, slopeRating: 125, par: 72 }]) } });
      await atTheDesk("look", { page, baseURL }, testInfo, async ({ club }) => {
        const saves = savesOf(page);
        await pressTheFoot(page, "Add a course");
        await library(page).getByLabel("Search for a course by name or town").fill(`Zzling Moor ${testInfo.project.name}`);
        const adds = library(page).getByRole("button", { name: "Add to library" });
        await expect(adds).toHaveCount(7, { timeout: 20_000 });
        // Far enough down that what is said over the list, two or three lines of it, puts another course under the finger.
        await stand(page, adds.nth(5));
        const middle = await middleOf(adds.nth(5));
        const spot = { x: middle.x, y: middle.y - 10 }; // on the button still: a finger seldom comes down on the very middle
        await page.mouse.click(spot.x, spot.y);
        await expect.poll(() => prisma.course.count({ where: { organizationId: club.orgId } }), { timeout: 20_000, message: "CONTROL: nothing was added" }).toBe(4);
        await expect.poll(() => saves.out, { timeout: 20_000 }).toBe(0);
        await expect(library(page).getByText("In your library"), "the course just added is still offered").toHaveCount(1, { timeout: 20_000 });
        await page.mouse.click(spot.x, spot.y);
        await settled(page, saves, "the second tap");
        expect(await prisma.course.count({ where: { organizationId: club.orgId } }), "a second tap on the same spot added a course nobody chose").toBe(4);
      });
    } finally {
      await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: known } } });
    }
  });

  test("row 11: the boxes of a set of tees are shut while it is being saved", async ({ page, baseURL }, testInfo) => {
    await atTheDesk("slow", { page, baseURL }, testInfo, async ({ three, ids }) => {
      const open = await openCourse(page, three[0]);
      await open.getByTitle("Edit these tees").first().click();
      await open.getByLabel("Slope").fill("133");
      await page.route("**/*", async (route) => {
        if (route.request().method() === "POST" && route.request().headers()["next-action"]) await new Promise((r) => setTimeout(r, 3_000));
        return route.fallback();
      });
      await button(open, "Save tees").click();
      await expect(open.getByLabel("Slope"), "a figure typed now would be lost when the answer comes").toBeDisabled();
      await expect(button(open, "Cancel"), "Cancel takes a press while the save is on its way").toBeDisabled();
      await expect.poll(async () => (await held(ids[0])).tees[0].slopeRating, { timeout: 20_000 }).toBe(133);
      await expect(open.getByLabel("Slope")).toHaveCount(0, { timeout: 20_000 });
      await signalIsBack(page);
    });
  });
});
