import { test, expect, type Page } from "./coverage";
import { join } from "node:path";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn } from "./rounds-fixture";
import { EventScreen } from "./console/event";
import { pressRadio } from "./press-radio";
import { CORRECTION_REASON, openCorrectionFor } from "./committee-correction";
import { openDisclosure } from "./console/index";
import { live } from "./live";
import { faceDrawn } from "./console/which";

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
  const details = new EventScreen(page);
  if ((await faceDrawn(page, "event", "Event details", { old: main.getByText(/^Setup checklist · /), new: details.root() })) === "new") {
    await details.ready();
    await expect(details.row("name")).toBeVisible();
    // No checklist: where the event is stands beside the card at a desk, one stop of it the Now, and on a phone the card's own foot says it.
    await expect(main.getByText(/Setup checklist/)).toHaveCount(0);
    if (page.viewportSize()!.width > 820) {
      const now = page.locator('.sh-rail li.sh-row[aria-current="step"]');
      await expect(now, "the track does not say which stop is the Now").toHaveCount(1);
      await expect(now.locator(".sh-word")).toHaveText("Now");
    } else {
      await expect(details.dock(), "the card does not say what is next").toContainText(/\S/);
    }
    // An answer is its name; what it does is said under it once it is chosen, inside the screen. Nothing is kept by choosing.
    await expect(main.getByText(/A blind event/)).toHaveCount(0);
    const board = await details.change("leaderboard");
    await pressRadio(board.getByRole("radio", { name: /^Organizers only\b/ }));
    const told = board.getByText(/A blind event/);
    await expect(told).toBeVisible();
    const at = (await told.boundingBox())!;
    expect(at.x, "the explanation starts off the left edge").toBeGreaterThanOrEqual(0);
    expect(at.x + at.width, "the explanation runs off the right edge").toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    await details.dock().getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(main.getByText(/A blind event/)).toHaveCount(0);
    // Four rounds: there is a next week, so weekly sign-up is still asked.
    await expect((await details.change("sign-in")).getByText("Weekly sign-up", { exact: true })).toBeVisible();
    return;
  }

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

  /**
   * THE FIRST SCORE LANDS WHILE A LINE IS OPEN (the Golf Product Lead, 22 Dec 2026, N6f and 4(a); the words of 23 Dec).
   * The tournament's tees are no longer fixed by a first card: the press is TAKEN, the new set is for the rounds not yet
   * started, and a round that has started keeps the tees it started with. What a first card still fixes is WHO MAY PLAY
   * OTHER TEES (`saveTournamentSettings` refuses it), so "a line becomes fixed while it is open" is walked on that line.
   */
  const FIXED_WHILE_OPEN = "That line was fixed while you had it open. Your change was not saved.";
  const PUBLISHED = "The name and the course were fixed when you published.";
  const POLICY_FIXED = "Who may play other tees is fixed.";
  const FROZEN = "Round 1’s handicaps were frozen off its tees at its first card. Clear Round 1’s scores on Score entry first.";
  /** 4(a), word for word: one round, started, none still to start. */
  const TAKEN_FOR_LATER = "Saved: Blue, for any round added later. Round 1 keeps White, because it has started.";
  const KEEPS = "A round that has started keeps its tees";
  /** `twoSets`' sets, and the card they are on (eighteen 4s, par 72), as the fixture writes them. */
  const SET = { White: { rating: 69.8, slope: 120 }, Blue: { rating: 71.6, slope: 127 } };
  const CARD_PAR = 72;
  const INDEX = [6.0, 9.4, 12.8, 16.2];
  /** Index x Slope / 113 + (CR - par), 100%, rounded once (.5 up), in tenths and whole numbers: no float decides a half. */
  const byTheRule = (index: number, t: { rating: number; slope: number }) =>
    Math.floor((2 * (Math.round(index * 10) * t.slope + (Math.round(t.rating * 10) - CARD_PAR * 10) * 113) + 1130) / 2260);
  /** What Score entry's player picker says each player plays off in one round: "Name (Index 6 · plays off 4)". */
  const playsOffOn = async (page: Page, stageId: string, names: readonly string[]): Promise<number[]> => {
    await page.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
    await expect(page.locator("main h1")).toBeVisible();
    const options = page.locator(`select[id="${stageId}-entry-player"] option`);
    await expect(options, "Score entry draws no player picker for this round").toHaveCount(names.length, { timeout: 20_000 });
    const texts: string[] = [];
    for (let i = 0; i < names.length; i++) texts.push(((await options.nth(i).textContent()) ?? "").trim());
    return names.map((name) => {
      const line = texts.find((t) => t.startsWith(`${name} (`));
      expect(line, `Score entry does not list ${name}: ${texts.join(" | ")}`).toBeTruthy();
      const figure = /plays off (\d+)\)$/.exec(line!);
      expect(figure, `Score entry does not say what ${name} plays off: "${line}"`).not.toBeNull();
      return Number(figure![1]);
    });
  };

  test("the tees changed while their line is open and the first score lands: taken for rounds not yet started, and Round 1 keeps White", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("fixed-tees", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages, players } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{ playedOn: day.startOn }], event: { ...day, launchedAt: new Date() } });
      const { white, blue } = await twoSets(club.orgId, event.id, `${mark} Hollins Moss`);
      // The tournament's card is the course's (par 72), so the figures below cannot depend on which of the two is read.
      await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: white.id, customPars: CARD.pars, customStrokeIndex: CARD.strokeIndex } });
      await prisma.stage.updateMany({ where: { eventId: event.id }, data: { handicapAllowance: 100 } });
      for (const [i, p] of players.entries()) await prisma.player.update({ where: { id: p.id }, data: { handicap: INDEX[i] } });

      // The fixture, read back rather than assumed.
      const sets = await prisma.tee.findMany({ where: { id: { in: [white.id, blue.id] } }, orderBy: { position: "asc" } });
      expect(sets.map((t) => [t.name, t.courseRating, t.slopeRating, t.par]), "the fixture's tees").toEqual([
        ["White", SET.White.rating, SET.White.slope, CARD_PAR],
        ["Blue", SET.Blue.rating, SET.Blue.slope, CARD_PAR],
      ]);
      expect((JSON.parse(CARD.pars) as number[]).reduce((a, b) => a + b, 0), "the card's par").toBe(CARD_PAR);
      const field = await prisma.player.findMany({ where: { eventId: event.id }, orderBy: { seed: "asc" } });
      expect(field.map((p) => [p.handicap, p.teeId, p.gender]), "the fixture's field").toEqual(INDEX.map((i) => [i, null, ""]));
      const names = field.map((p) => p.name);
      /**
       * By hand, Rules of Handicapping 6.1b, 100%, rounded once (.5 up):
       *   White 69.8 / 120:  6.0 x 120 =  720.0 / 113 =  6.372 - 2.2 =  4.172 -> 4;   9.4: 1128.0 / 113 =  9.982 - 2.2 =  7.782 -> 8
       *                     12.8: 1536.0 / 113 = 13.593 - 2.2 = 11.393 -> 11;        16.2: 1944.0 / 113 = 17.204 - 2.2 = 15.004 -> 15
       *   Blue  71.6 / 127:  6.0 x 127 =  762.0 / 113 =  6.743 - 0.4 =  6.343 -> 6;   9.4: 1193.8 / 113 = 10.565 - 0.4 = 10.165 -> 10
       *                     12.8: 1625.6 / 113 = 14.386 - 0.4 = 13.986 -> 14;        16.2: 2057.4 / 113 = 18.207 - 0.4 = 17.807 -> 18
       * No figure is within 0.05 of a half, and the two sets differ for every player, so the wrong tees are seen.
       */
      const offWhite = INDEX.map((i) => byTheRule(i, SET.White));
      const offBlue = INDEX.map((i) => byTheRule(i, SET.Blue));
      expect([offWhite, offBlue], "the figures worked by hand").toEqual([[4, 8, 11, 15], [6, 10, 14, 18]]);

      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await screen.change("tees");
      await pressRadio(screen.tee("Blue"));
      await expect(screen.save("tees")).toBeVisible();

      // Round 1's first card comes in while she has Blue chosen, and then she presses Save.
      await returnCard(event.id, stages[0].id, players[0].id);
      await screen.save("tees").click();

      // TAKEN, and the answer says what Blue is for: no round is left to start, so not "from Round 2" (N6i).
      await expect(screen.said(), "the press did not say what it did, in the ruled words").toHaveText(`Tees saved for this event. ${TAKEN_FOR_LATER}`, { timeout: 20_000 });
      await expect(screen.said()).not.toContainText("from Round");
      await expect(screen.said()).not.toContainText(FIXED_WHILE_OPEN);
      await expect(screen.editor("tees"), "the line stayed open over a save that was taken").toHaveCount(0);
      await expect(screen.anySave(), "the dock still offers Save after the line was saved").toHaveCount(0);
      const kept = await stored(event.id);
      expect(kept.defaultTeeId, "the tournament's tees were not stored").toBe(blue.id);
      expect((await prisma.stage.findMany({ where: { eventId: event.id }, select: { teeId: true } })).map((s) => s.teeId), "Round 1 was not kept on White").toEqual([white.id]);

      // A fresh load: the Tees line reads Blue and stays open, with what stays true; WHO MAY PLAY OTHER TEES is what the card fixed.
      await screen.reload();
      await expect(screen.row("tees")).toContainText("Blue");
      await expect(screen.row("tees"), "the Tees row does not say that a round that has started keeps its tees").toContainText(KEEPS);
      await expect(screen.row("tees"), "the tees were shut by a first card (N6f)").not.toHaveAttribute("data-row-state", "locked");
      await expect(screen.changePress("tees")).toBeVisible();
      await expect(screen.lockNotes()).toHaveCount(2);
      await expect(screen.lockNotes()).toContainText([PUBLISHED, POLICY_FIXED]);
      await expect(screen.lockNotes().nth(1)).toContainText(FROZEN);
      await openDisclosure(screen.customise());
      await expect(screen.row("other-tees")).toHaveAttribute("data-row-state", "locked");
      await expect(screen.changePress("other-tees")).toHaveCount(0);

      // ROUND 1 KEEPS WHITE on the strokes it shows (off Blue it would be 6, 10, 14 and 18).
      expect(await playsOffOn(page, stages[0].id, names), "Round 1 moved off the White it started on").toEqual(offWhite);

      // A ROUND ADDED LATER takes Blue. Written as the fixture writes a round, after the press.
      const later = await prisma.stage.create({
        data: { eventId: event.id, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2099-06-13", deadline: "", handicapAllowance: 100 },
      });
      expect(later.teeId, "the added round was given tees of its own").toBeNull();
      expect(await playsOffOn(page, later.id, names), "a round added after the press did not take Blue").toEqual(offBlue);
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });

  test("a line becomes fixed while it is open: who may play other tees, when the first score lands", async ({ page, context, baseURL }, testInfo) => {
    const mark = markOf("fixed-policy", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages, players } = await makeEvent(club, "Spring Medal", { status: "live", stages: [{ playedOn: day.startOn }], event: { ...day, launchedAt: new Date() } });
      const { white } = await twoSets(club.orgId, event.id, `${mark} Hollins Moss`);
      await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: white.id } });
      const before = (await stored(event.id)).teePolicy;
      expect(before, "CONTROL: the policy chosen below is already the stored one").not.toBe("flight");
      await signIn(context, baseURL!, club, event.id);
      const screen = new EventScreen(page);
      await screen.open();
      await pressRadio((await screen.change("other-tees")).getByRole("radio", { name: "A flight may play its own tees" }));
      // CONTROL: the dock offers this line's Save until it is fixed.
      await expect(screen.save("other-tees")).toBeVisible();

      await returnCard(event.id, stages[0].id, players[0].id);
      await screen.save("other-tees").click();

      await expect(screen.said()).toContainText(FIXED_WHILE_OPEN, { timeout: 20_000 });
      await expect(screen.row("other-tees")).toHaveAttribute("data-row-state", "locked");
      await expect(screen.editor("other-tees")).toHaveCount(0);
      await expect(screen.anySave(), "the dock still offers Save for a line nobody can change").toHaveCount(0);
      // Why, once, under the lines: the rounds rule's own sentence beside the publishing one.
      await expect(screen.lockNotes()).toHaveCount(2);
      await expect(screen.lockNotes().nth(1)).toContainText(POLICY_FIXED);
      await expect(screen.lockNotes().nth(1)).toContainText(FROZEN);
      // The tournament's tees are NOT what the card fixed (N6f): that line stays open, on White.
      await expect(screen.row("tees")).not.toHaveAttribute("data-row-state", "locked");
      await expect(screen.row("tees")).toContainText("White");
      const kept = await stored(event.id);
      expect(kept.teePolicy, "a refused save moved who may play other tees under a card").toBe(before);
      expect(kept.defaultTeeId).toBe(white.id);
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });
});
