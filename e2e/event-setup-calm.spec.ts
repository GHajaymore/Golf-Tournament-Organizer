import { test, expect } from "./coverage";
import { join } from "node:path";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn } from "./rounds-fixture";
import { EventScreen } from "./console/event";
import { pressRadio } from "./press-radio";
import { CORRECTION_REASON, openCorrectionFor } from "./committee-correction";
import { openDisclosure } from "./console/index";
import { live } from "./live";

/**
 * EVENT SETUP, SAID SHORT — step B of the organizer cleanup (Ajay, 2026-10-05).
 *
 * The shared fixture's tournament is launched and has four rounds, which is
 * the screen an organizer comes back to mid-season: setup finished, a setting
 * to check or change.
 */
test.use({ storageState: join(process.cwd(), ".e2e", "organizer.json") });

test("a launched tournament's setup reads short, and every explanation is one tap away", async ({ page }) => {
  await page.goto(`/event?bust=${Date.now()}`);
  const main = page.locator("main");

  // The checklist is one line once launched, its rows a tap away.
  const checklist = main.getByText(/^Setup checklist · \d+ of \d+ done$/);
  await expect(checklist).toBeVisible();
  await checklist.click();
  await expect(main.getByText("Event details", { exact: true }).first()).toBeVisible();

  // An option is its name; its explanation opens from its own ⓘ — and lands
  // inside the screen, on a phone as on a desktop.
  await expect(main.getByText(/A blind event/)).toHaveCount(0);
  const info = main.getByRole("button", { name: "More about Organizers only" });
  await info.scrollIntoViewIfNeeded();
  // EVERY FRAME from the tap, not one read after it is visible: a single read
  // passed or failed by when it landed (CI saw 324 against 321 twice). Each
  // frame must sit where the rule puts it — centred under its icon, slid just
  // inside an 8px margin when that would run off — so a first frame drawn
  // unplaced fails, and so does a panel that comes to rest overshot.
  const frames = await info.evaluate(async (btn: HTMLElement) => {
    btn.click();
    const out: { left: number; right: number; expected: number }[] = [];
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      const p = btn.parentElement?.querySelector<HTMLElement>(".field-info-panel");
      if (!p) continue;
      const r = p.getBoundingClientRect();
      const a = btn.parentElement!.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const centred = a.left + a.width / 2 - r.width / 2;
      out.push({ left: r.left, right: r.right, expected: Math.max(8, Math.min(centred, vw - 8 - r.width)) });
    }
    return out;
  });
  const panel = main.getByRole("note").filter({ hasText: /A blind event/ });
  await expect(panel).toBeVisible();
  const width = page.viewportSize()!.width;
  expect(frames.length, "the explanation never opened").toBeGreaterThan(0);
  for (const f of frames) {
    expect(f.left, "the explanation starts off the left edge").toBeGreaterThanOrEqual(0);
    expect(f.right, "the explanation runs off the right edge").toBeLessThanOrEqual(width + 1);
    expect(Math.abs(f.left - f.expected), `the explanation sits at ${f.left}, not ${f.expected}`).toBeLessThanOrEqual(1);
  }

  // Four rounds: there is a next week, so weekly sign-up is still asked.
  await expect(main.getByText("Weekly sign-up", { exact: true })).toBeVisible();
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

// RD-07: Event details as one card: four lines, one Change each, the rest under Customise. The old screen's tests above go with it at R17.
test.describe("@redesign", () => {
  // Its own club: the shared fixture is the launched tournament everybody else reads, and this one is renamed.
  // Service workers are blocked: on WebKit one makes the fetches itself, and the save that never arrives stubs a request.
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  test.describe.configure({ timeout: 150_000 });

  const CARD = { pars: JSON.stringify(new Array(18).fill(4)), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), yards: JSON.stringify(new Array(18).fill(380)) };
  const markOf = (what: string, project: string) => `zz-evt-${what}-${project.replace(/[^a-z]/gi, "").toLowerCase()}`;
  /** A course of the club's with two rated sets nobody is bound to, on the event. */
  const twoSets = async (orgId: string, eventId: string, name: string) => {
    const course = await prisma.course.create({ data: { organizationId: orgId, name, ...CARD } });
    const [white, blue] = [
      await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 69.8, slopeRating: 120, par: 72, position: 0 } }),
      await prisma.tee.create({ data: { courseId: course.id, name: "Blue", gender: "any", courseRating: 71.6, slopeRating: 127, par: 72, position: 1 } }),
    ];
    await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
    await prisma.event.update({ where: { id: eventId }, data: { courseId: course.id, course: course.name } });
    return { course, white, blue };
  };
  const stored = (id: string) => prisma.event.findUniqueOrThrow({ where: { id } });
  const day = { startOn: "2099-06-12", endOn: "2099-06-12", dates: "Jun 12, 2099" };

  test("each line is changed on its own and kept by its own Save, and the date and the tees still save after publishing", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("lines", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{ playedOn: day.startOn }], event: day });
      const { white } = await twoSets(club.orgId, event.id, `${mark} Hollins Moss`);
      await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: white.id } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();

      // ON ARRIVAL: one card, four answers, nothing open and so nothing to save, the rest folded away.
      await expect(screen.row("name")).toContainText(`${mark} Spring Medal`);
      await expect(screen.row("course")).toContainText(`${mark} Hollins Moss`);
      await expect(screen.row("tees")).toContainText("White");
      await expect(screen.customise()).toHaveAttribute("aria-expanded", "false");
      await expect(screen.row("days")).toHaveCount(0);
      await expect(screen.anySave(), "a Save is offered with nothing open").toHaveCount(0);
      await expect(page.getByText("On this page", { exact: true })).toHaveCount(0);

      // THE NAME. A blank one is never kept; what is typed stays for the next try.
      const box = (await screen.change("name")).getByRole("textbox", { name: "Name" });
      await box.fill("   ");
      await screen.save("name").click();
      await expect(screen.refusal()).toContainText("Give it a name.");
      await box.fill(`${mark} Renamed Medal`);
      // ONE LINE AT A TIME: another line waits while this one holds a change.
      await screen.changePress("date").click();
      await expect(screen.dock()).toContainText("Save or cancel this line first.");
      await expect(screen.editor("date")).toHaveCount(0);
      await screen.saveAndWait("name");
      await screen.reload();
      await expect(screen.row("name"), "the new name was not kept").toContainText(`${mark} Renamed Medal`);

      // CANCEL puts it back and sends nothing.
      await (await screen.change("name")).getByRole("textbox", { name: "Name" }).fill(`${mark} Not This`);
      await screen.dock().getByRole("button", { name: "Cancel" }).click();
      await expect(screen.editor("name")).toHaveCount(0);
      await expect(screen.row("name")).toContainText(`${mark} Renamed Medal`);

      // THE DATE: one day in, one day out.
      await (await screen.change("date")).getByLabel("First day").fill("2099-06-13");
      await screen.saveAndWait("date");
      expect(await stored(event.id)).toMatchObject({ startOn: "2099-06-13", endOn: "2099-06-13" });

      // MORE THAN ONE DAY is under Customise.
      const days = await screen.change("days");
      await pressRadio(days.getByRole("radio", { name: "More than one day" }));
      await days.getByLabel("Last day").fill("2099-06-14");
      await screen.saveAndWait("days");
      await expect(screen.said(), "Days was not answered before the reload").toContainText("Days saved for this event.", { timeout: 20_000 });
      await screen.reload();
      expect(await stored(event.id)).toMatchObject({ startOn: "2099-06-13", endOn: "2099-06-14", name: `${mark} Renamed Medal` });

      // PUBLISHED: the name and the course are Fixed, the reason is said once, and no Change is drawn that would be refused.
      await prisma.event.update({ where: { id: event.id }, data: { status: "live", launchedAt: new Date() } });
      await screen.open();
      for (const id of ["name", "course"] as const) {
        await expect(screen.row(id)).toHaveAttribute("data-row-state", "locked");
        await expect(screen.changePress(id)).toHaveCount(0);
      }
      await expect(screen.lockNotes()).toHaveCount(1);
      await expect(screen.lockNotes()).toContainText("The name and the course were fixed when you published.");

      // The tees are open until the first score, and the date outlives the lock.
      await screen.change("tees");
      await pressRadio(screen.tee("Blue"));
      await screen.saveAndWait("tees");
      await (await screen.change("date")).getByLabel("Last day").fill("2099-06-16");
      await screen.saveAndWait("date");
      await expect(screen.said(), "Date was not answered before the reload").toContainText("Date saved for this event.", { timeout: 20_000 });
      await screen.reload();
      await expect(screen.row("tees"), "the tees were not kept after publishing").toContainText("Blue");
      const kept = await stored(event.id);
      expect(kept.endOn).toBe("2099-06-16");
      expect(kept.defaultTeeId).not.toBe(white.id);
      expect(kept.name, "another line's save wrote the name too").toBe(`${mark} Renamed Medal`);
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("what is under Customise is changed a line at a time, says what was changed, and goes back to the standard in one press", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("customise", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { status: "draft", stages: [{ playedOn: day.startOn }], event: { ...day, playKind: "tournament" } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();

      await pressRadio((await screen.change("kind")).getByRole("radio", { name: "Championship", exact: true }));
      await screen.saveAndWait("kind");
      await pressRadio((await screen.change("other-tees")).getByRole("radio", { name: "A flight may play its own tees" }));
      await screen.saveAndWait("other-tees");
      await pressRadio((await screen.change("result")).getByRole("radio", { name: "Match play" }));
      await screen.saveAndWait("result");
      await pressRadio((await screen.change("scores")).getByRole("radio", { name: "Organizers and assistants only" }));
      await screen.saveAndWait("scores");
      await pressRadio((await screen.change("leaderboard")).getByRole("radio", { name: "Anyone with the link" }));
      await screen.saveAndWait("leaderboard");
      const currency = (await screen.change("money")).getByLabel("Currency for this tournament");
      await live(currency);
      await currency.selectOption("NZD");
      await screen.saveAndWait("money");
      await expect(screen.said(), "Money was not answered before the reload").toContainText("Money saved for this event.", { timeout: 20_000 });

      await screen.reload();
      expect(await stored(event.id)).toMatchObject({ playKind: "championship", teePolicy: "flight", format: "match", scoreEntryBy: "staff", leaderboardVisibility: "public", currencyOverride: "NZD", name: `${mark} Spring Medal` });
      // Closed, it says how many are not at the standard; the kind and the overall result have none.
      await expect(screen.customise()).toContainText("4 changed");
      await openDisclosure(screen.customise());
      await expect(screen.row("leaderboard")).toContainText("Changed for this event");
      await expect(screen.row("money")).toContainText("New Zealand dollar");

      await screen.row("leaderboard").getByRole("button", { name: "Use the standard for Leaderboard" }).click();
      await expect(screen.said()).toContainText("Leaderboard saved for this event.", { timeout: 20_000 });
      await expect(screen.row("leaderboard")).not.toContainText("Changed for this event");
      await screen.reload();
      await expect(screen.customise()).toContainText("3 changed");
      expect(await stored(event.id)).toMatchObject({ leaderboardVisibility: "participants", scoreEntryBy: "staff", teePolicy: "flight" });
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("a league is played on more than one course, then on whatever its players choose", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("two-courses", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const first = await prisma.course.create({ data: { organizationId: club.orgId, name: `${mark} Hollins Moss`, ...CARD } });
      const second = await prisma.course.create({ data: { organizationId: club.orgId, name: `${mark} Green Crest`, ...CARD } });
      const { event } = await makeEvent(club, "Summer League", { stages: [{ playedOn: day.startOn }], event: { ...day, playKind: "league", courseId: first.id, course: first.name } });
      await prisma.eventCourse.create({ data: { eventId: event.id, courseId: first.id } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();

      let courses = await screen.change("courses");
      await pressRadio(courses.getByRole("radio", { name: "Two or more courses" }));
      // One is not two: said, and nothing sent.
      await screen.save("courses").click();
      await expect(screen.refusal()).toContainText("Choose two or more of the club's courses.");
      await courses.getByRole("checkbox", { name: second.name }).check();
      await screen.saveAndWait("courses");
      await expect(screen.said(), "Courses was not answered before the reload").toContainText("Courses saved for this event.", { timeout: 20_000 });
      await screen.reload();
      await expect(screen.row("course"), "the second course was not kept").toContainText(second.name);
      await expect(screen.row("course")).toContainText(first.name);
      expect(await prisma.eventCourse.count({ where: { eventId: event.id } })).toBe(2);

      // The Course line's own Change goes to the line that says how many.
      await screen.row("course").getByRole("link", { name: "Change Course" }).click();
      await expect(screen.editor("courses"), "Change on two courses did not open Courses").toBeVisible();
      courses = screen.editor("courses");
      await expect(courses.getByRole("radio", { name: "Two or more courses" })).toBeChecked();
      await expect(courses.getByRole("checkbox", { name: second.name })).toBeChecked();

      await pressRadio(courses.getByRole("radio", { name: "The players arrange their own" }));
      await screen.saveAndWait("courses");
      await expect.poll(async () => (await stored(event.id)).courseMode, { message: "the course mode was not stored before the reload" }).toBe("open");
      await screen.reload();
      await expect(screen.row("course")).toContainText("Chosen by the players");
      expect((await stored(event.id)).courseMode).toBe("open");

      // ONE COURSE IS STILL ON IT, and another line's save does not write it back as the event's: each match is to be asked where it was played.
      await prisma.eventCourse.deleteMany({ where: { eventId: event.id, courseId: second.id } });
      await screen.reload();
      await (await screen.change("name")).getByRole("textbox", { name: "Name" }).fill(`${mark} Autumn League`);
      await screen.saveAndWait("name");
      await expect(screen.said(), "Name was not answered before the reload").toContainText("Name saved for this event.", { timeout: 20_000 });
      await screen.reload();
      await expect(screen.row("name")).toContainText(`${mark} Autumn League`);
      await expect(screen.row("course")).toContainText("Chosen by the players");
      expect(await stored(event.id), "changing the name put a course back on the event").toMatchObject({ courseMode: "open", courseId: null, course: "" });
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("published, then moved to another course by a correction: its tees are asked for, where a handicap is worked out", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("moved", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const screen = new EventScreen(page);
      for (const scoringBasis of ["net", "gross"] as const) {
        const { event } = await makeEvent(club, `Spring Medal ${scoringBasis}`, { status: "live", stages: [{ playedOn: day.startOn, scoringBasis }], event: { ...day, launchedAt: new Date() } });
        const { white } = await twoSets(club.orgId, event.id, `${mark} Hollins Moss ${scoringBasis}`);
        await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: white.id } });
        const dry = await prisma.course.create({ data: { organizationId: club.orgId, name: `${mark} Green Crest ${scoringBasis}`, ...CARD } });
        await prisma.tee.create({ data: { courseId: dry.id, name: "Silver", gender: "any", courseRating: 70.4, slopeRating: 122, par: 72, position: 0 } });
        const gold = await prisma.tee.create({ data: { courseId: dry.id, name: "Gold", gender: "any", courseRating: 72.2, slopeRating: 130, par: 72, position: 1 } });
        await openCorrectionFor(prisma, event.id, "details");
        await signIn(context, baseURL!, club, event.id);
        await screen.open();
        await expect(screen.row("tees")).toContainText("White");

        // The first course is flooded.
        const where = await screen.change("course");
        await where.getByRole("combobox", { name: "Golf course" }).click();
        await page.getByRole("option").filter({ hasText: dry.name }).click();
        await screen.saveAndWait("course");
        await expect(screen.said(), "Course was not answered before the reload").toContainText("Course saved for this event.", { timeout: 20_000 });
        await screen.reload();
        await expect(screen.row("course")).toContainText(dry.name);

        if (scoringBasis === "gross") {
          // CONTROL: no handicap is worked out, so nothing is asked.
          await expect(screen.row("tees")).toHaveAttribute("data-row-state", "unset");
          await expect(screen.editor("tees")).toHaveCount(0);
          continue;
        }
        await expect(screen.row("tees"), "the field is priced off tees nobody chose, and nothing asks").toHaveAttribute("data-row-state", "asks");
        await expect(screen.editor("tees")).toBeVisible();
        await pressRadio(screen.tee("Gold"));
        await screen.saveAndWait("tees");
        await screen.reload();
        await expect(screen.row("tees")).toContainText("Gold");
        expect((await stored(event.id)).defaultTeeId).toBe(gold.id);
      }
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("the tees nobody chose are asked for, open on arrival; a save that half arrives says which half, and Save finishes it", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("partial", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { status: "draft", stages: [{ playedOn: day.startOn }], event: day });
      const { course, white } = await twoSets(club.orgId, event.id, `${mark} Hollins Moss`);
      const standing = async () => (await prisma.course.findUniqueOrThrow({ where: { id: course.id } })).standingTeeId;
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);

      // The refusal's way out lands here: the line is open, the keyboard is in it, and it is on the screen.
      await screen.open("#default-tee");
      await expect(screen.row("tees")).toHaveAttribute("data-row-state", "asks");
      await expect(screen.editor("tees")).toBeVisible();
      await expect(screen.editor("tees")).toBeInViewport();
      await expect(screen.tee("White"), "the app answered its own question").not.toBeChecked();
      await expect(screen.tee("Blue")).not.toBeChecked();

      await screen.save("tees").click();
      await expect(screen.refusal()).toContainText("Choose the tees.");

      // Two things are kept by this press: the event's tees, and the course's standard. The second never reaches the server.
      await pressRadio(screen.tee("White"));
      await expect(screen.editor("tees").getByRole("checkbox", { name: `Use these for every new event at ${course.name}` })).toBeChecked();
      let seen = 0;
      await page.route("**/event**", async (route) => {
        const req = route.request();
        if (req.method() === "POST" && req.headers()["next-action"] && ++seen === 2) await route.abort();
        else await route.continue();
      });
      await screen.save("tees").click();
      await expect(screen.refusal(), "the screen did not say what was kept").toContainText("The tees were saved for this event, but not as your standard.", { timeout: 20_000 });
      await expect(screen.editor("tees"), "the line closed over an unfinished save").toBeVisible();
      expect((await stored(event.id)).defaultTeeId, "the half that landed did not").toBe(white.id);
      expect(await standing(), "the standard was kept though the call never arrived").toBeNull();

      await page.unroute("**/event**");
      await screen.saveAndWait("tees");
      await expect(screen.said()).toContainText(`as your standard for ${course.name}`);
      expect(await standing()).toBe(white.id);
      // Not a reload: the address still carries the link to this line, and that opens it whatever is stored.
      await screen.open();
      // The standard, on a card with no set rated for women: the line says so in place of where it came from.
      await expect(screen.row("tees")).toContainText("White for everyoneThis card has no women's rating");
      await expect(screen.editor("tees"), "an answered question is still open").toHaveCount(0);
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("a line becomes fixed while it is open: the name, published in another hand", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("fixed-name", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { status: "draft", stages: [{ playedOn: day.startOn }], event: day });
      const { white } = await twoSets(club.orgId, event.id, `${mark} Hollins Moss`);
      await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: white.id } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await (await screen.change("name")).getByRole("textbox", { name: "Name" }).fill(`${mark} Too Late`);
      // CONTROL: the dock offers this line's Save until it is fixed.
      await expect(screen.save("name")).toBeVisible();

      // Another officer publishes it, and then she presses Save.
      await prisma.event.update({ where: { id: event.id }, data: { status: "live", launchedAt: new Date() } });
      await screen.save("name").click();

      await expect(screen.said()).toContainText("That line was fixed while you had it open. Your change was not saved.", { timeout: 20_000 });
      await expect(screen.said(), "it is said where she cannot see it").toBeInViewport();
      await expect(screen.row("name")).toHaveAttribute("data-row-state", "locked");
      await expect(screen.row("name")).toContainText(`${mark} Spring Medal`);
      await expect(screen.editor("name")).toHaveCount(0);
      await expect(screen.anySave(), "the dock still offers Save for a line nobody can change").toHaveCount(0);
      await expect(screen.lockNotes()).toContainText("The name and the course were fixed when you published.");
      expect((await stored(event.id)).name).toBe(`${mark} Spring Medal`);
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("a published event's name is fixed, and the committee correction is pressed from the card's own note", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("note-correct", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{ playedOn: day.startOn }], event: { ...day, launchedAt: new Date() } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await expect(screen.row("name")).toHaveAttribute("data-row-state", "locked");
      await expect(screen.changePress("name"), "CONTROL: the name offers Change before any correction").toHaveCount(0);
      expect((await stored(event.id)).correctionScope, "CONTROL: a correction was already open").toBeNull();

      // The note says why, and its way out is the press. Pressed until the dialog is there: a press before hydration lands on nothing.
      const press = screen.lockNotes().getByRole("button", { name: "Make a committee correction" });
      const dialog = page.getByRole("dialog", { name: "Make a committee correction" });
      await expect(async () => {
        if (!(await dialog.isVisible())) await press.click();
        await expect(dialog).toBeVisible({ timeout: 2000 });
      }).toPass({ timeout: 30_000 });
      await dialog.getByLabel("Why").fill(CORRECTION_REASON);
      await dialog.getByRole("button", { name: "Open it for a correction" }).click();
      await expect(dialog, "the correction was not opened").toBeHidden({ timeout: 20_000 });

      // Opened in the database with her reason, and the line she was stopped at is hers to change.
      await expect.poll(async () => (await stored(event.id)).correctionReason, { timeout: 20_000, message: "no correction was stored" }).toBe(CORRECTION_REASON);
      expect((await stored(event.id)).correctionScope).not.toBeNull();
      await expect(screen.changePress("name"), "the correction opened nothing on this card").toBeVisible({ timeout: 20_000 });
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("a line becomes fixed while it is open: the tees, when the first score lands", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("fixed-tees", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages, players } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{ playedOn: day.startOn }], event: { ...day, launchedAt: new Date() } });
      const { white } = await twoSets(club.orgId, event.id, `${mark} Hollins Moss`);
      await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: white.id } });
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await screen.change("tees");
      await pressRadio(screen.tee("Blue"));
      await expect(screen.save("tees")).toBeVisible();

      await returnCard(event.id, stages[0].id, players[0].id);
      await screen.save("tees").click();

      await expect(screen.said()).toContainText("That line was fixed while you had it open. Your change was not saved.", { timeout: 20_000 });
      await expect(screen.row("tees")).toHaveAttribute("data-row-state", "locked");
      await expect(screen.row("tees")).toContainText("White");
      await expect(screen.editor("tees")).toHaveCount(0);
      await expect(screen.anySave(), "the dock still offers Save for a line nobody can change").toHaveCount(0);
      // Why, once, under the lines: the rounds rule's own sentence beside the publishing one.
      await expect(screen.lockNotes()).toHaveCount(2);
      expect((await stored(event.id)).defaultTeeId, "a refused save moved the tees under a card").toBe(white.id);
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });
});
