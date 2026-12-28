import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { landingSettled } from "./landing-settled";
import { verifyByCode } from "./verify-by-code";
import { journey, projectTag, ceilingBreaches, READ_MS, type Journey, type JourneyFigures } from "./journey";
import { ceilingOf } from "./journey-budgets";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, sessionOf, addDays, dayIn } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { consoleUrl } from "../src/lib/console-url";
import * as events from "./console/events";
import { live } from "./live";
import { pressRadio } from "./press-radio";
import { publishFromTeeTimes } from "./publish-from-tee-times";
import { EventScreen } from "./console/event";
import { newRoundsDrawn } from "./console/rounds";
import { faceDrawn, type Face } from "./console/which";
import { BUILD_PREVIEW } from "../src/lib/domain/preview-params";

/**
 * THE SECRETARY'S JOURNEYS, MEASURED (the panel's item 4, approved by Ajay, 2026-10-24: "Time to a
 * first event is MEASURED and held under 10 minutes"; work plan row 0b, 14 Nov: the journeys get
 * ceilings that fail CI).
 *
 *   J1  secretary-first-event     the front door to a tournament whose entry link WORKS — opened by
 *                                 somebody else, signed out, it shows the entry form with the
 *                                 tournament's name: sign up as a golf club → the emailed code → name
 *                                 the club and the first tournament, "a single round", on the screen
 *                                 the code lands on (event-first, Cut A: no members step before the
 *                                 first event) → Entries → publish the sign-up link → the link, opened
 *   J2  secretary-playable-event  a first event somebody can PLAY: J1's sign-up and create, then eight
 *                                 members by a file on Entries, where the create lands; the date and
 *                                 the course from the catalogue, the round, then the one press that publishes it with the tee sheet
 *                                 drawn and published — until a member, signed
 *                                 in on another phone, sees their tee time on Today. The ten-minute
 *                                 promise is held here.
 *   J3  secretary-copy-last-event a returning secretary: last summer's medal copied from the home with
 *                                 a new first day → Entries → the new link, opened signed out
 *
 * Walked as the secretary walks them, through the screens and nothing else, and counted by
 * `e2e/journey.ts` (screens, visits, returns, presses, boxes, characters, seconds) AT THE PANEL'S PACE:
 * before every press the secretary takes `READ_MS` to read the screen, and types at `TYPE_MS` a
 * character — a person at a desk, not a script. Each prints one `JOURNEY {…}` line and its step list,
 * and asserts its ceiling in `journey-budgets.ts` (the ratchet).
 *
 * The characters typed are the same in every project: each mark carries `projectTag`, five characters
 * whatever the project is called, so the count is the secretary's typing and not the fixture's name.
 *
 * Their own fixtures: `zz-sechome-…` addresses, invented names, and the clubs the sign-ups make — found
 * again through the person's membership AND through any tournament that address organizes (CLAUDE.md,
 * "a run killed inside an organizer-from-nothing spec poisons the next one"), deleted in a `finally`.
 * They never touch the shared fixture. Memory: at most two browser contexts at once, one page each.
 *
 * WHAT THEY CANNOT SEE: a secretary who reads slower than this, or stops to set up a logo or a members
 * list of 120 first — the measure is the shortest honest path, and `READ_MS` is the panel's figure for
 * one person reading one screen, not a promise about everybody.
 *
 * J2 AND J3 WERE NOT RUN ON THE DESKTOP WHERE THEY WERE WRITTEN (no browsers there): written against
 * the markup the organizer specs already press (organizer-medal, organizer-teesheet,
 * import-marks-member-or-guest, secretary-copy-last-event) and the console's sidebar; CI runs them.
 */

const LIMIT_MS = 10 * 60_000;

const visible = (l: Locator) => l.locator("visible=true").first();

async function teardown(mark: string) {
  const email = `${mark}@example.invalid`;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  const owned = user ? await prisma.organizationMember.findMany({ where: { userId: user.id }, select: { organizationId: true } }) : [];
  // And the club a killed run left with nobody in it: found through a tournament this address organizes.
  const reached = await prisma.event.findMany({ where: { accounts: { some: { email } } }, select: { organizationId: true } });
  for (const organizationId of new Set([...owned, ...reached].map((o) => o.organizationId))) {
    const others = await prisma.organizationMember.count({ where: { organizationId, ...(user ? { userId: { not: user.id } } : {}) } });
    if (others > 0) throw new Error(`refusing: organization ${organizationId} has other members`);
    await prisma.event.deleteMany({ where: { organizationId } });
    const courses = await prisma.course.findMany({ where: { organizationId }, select: { id: true } });
    await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
    await prisma.course.deleteMany({ where: { organizationId } });
    await prisma.member.deleteMany({ where: { organizationId } });
    await prisma.organization.delete({ where: { id: organizationId } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
}

test.afterAll(async () => {
  await prisma.$disconnect();
});
// A press that cannot land fails in seconds and says where, rather than waiting out the whole clock.
test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });

/** The figures printed, and the ceiling held (the ratchet). */
async function reportAndHold(walk: Journey, testInfo: TestInfo) {
  const f = await walk.report(testInfo);
  const over = ceilingBreaches(f);
  expect(over, over.join("\n")).toEqual([]);
  return f;
}

/**
 * J1 or J2 walked through the new rooms while they are on for everybody: the counts are printed beside the old screens' ceiling and
 * held to none, because a ceiling is a ruling and nobody has made one for this route (`…@redesign` holds the preview's own).
 */
function reportOnly(walk: Journey, testInfo: TestInfo): JourneyFigures {
  const f = walk.figures(testInfo.project.name);
  const line = `JOURNEY-ROOMS-ON ${JSON.stringify({ ...f, oldScreens: ceilingOf(f.name, f.project) ?? null })}`;
  console.log(line);
  testInfo.annotations.push({ type: "journey, rooms on", description: line });
  return f;
}

/** Signs up at the front door as a golf club, with the emailed code typed back. Ends on /choose. */
async function signUpAsClub(walk: Journey, page: Page, email: string) {
  await page.goto("/");
  await landingSettled(page);
  walk.note("opens the front door");
  await walk.press(page.getByRole("tab", { name: "Sign up", exact: true }), "the “Sign up” tab");
  await walk.type(visible(page.getByPlaceholder("Full name")), "Rowan Fairlie", "Full name");
  await walk.type(visible(page.locator("#login-email")), email, "Email");
  // A test value for this app only, generated here — see CLAUDE.md on fixtures.
  await walk.type(visible(page.getByPlaceholder("Choose a password")), "Seventh-Tee-Box-Moss-41", "Choose a password");
  await walk.press(visible(page.getByText("A golf club or course")), "“A golf club or course”");
  await walk.press(visible(page.getByRole("button", { name: "Create account" })), "“Create account”");
  // The helper types the code and presses Confirm THROUGH the walk, so it counts what the step takes.
  await verifyByCode(page, email, walk);
  await page.waitForURL(/\/choose/, { timeout: 60_000 });
}

/**
 * Names the club and its first tournament, already "a single round", on /choose, where the emailed code lands: the
 * form is open there and nothing is asked first (event-first, Cut A, Ajay 15 Nov: the members list is asked
 * for at the draw and offered on Entries, never before the first event). The club's kind is pressed only
 * when the screen has not already chosen it: the person said "A golf club or course" at sign-up, and a
 * choice the screen made is not a press the person made (Fable's fault 3, 14 Nov).
 */
async function createFirstTournament(walk: Journey, page: Page, names: { tournament: string; club: string }): Promise<Face> {
  await walk.settle();
  const own = page.getByLabel("Tournament name");
  const one = events.form(page, "gate");
  const face = await faceDrawn("the first tournament's form", { old: own, new: one });
  // CONTROL: no members step stands between the code and the first tournament (the old gate's link).
  await expect(page.getByRole("link", { name: /Add your members/ })).toHaveCount(0);
  if (face === "new") {
    // The one create: the name is filled in already and its box is the title, so her own is typed straight over it.
    await expect(one, "the form is not live yet").toHaveAttribute("data-create-live", "true", { timeout: 30_000 });
    const name = events.title(one);
    await name.fill("");
    await walk.type(name, names.tournament, "Tournament name");
    await expect(name, "the name typed is not the event's").toHaveValue(names.tournament);
    await expect(events.row(one, "what"), "a single round is not already chosen").toContainText("One round of stroke play");
    // What the round will be is said before the press, so Rounds & formats need not be opened to learn it (4b).
    await expect(events.row(one, "what"), "the What line does not say how the round is played").toContainText("Stroke play, 18 holes");
    await expect(events.row(one, "what"), "the What line does not say how it is scored").toContainText("Net");
  } else {
    await walk.type(own, names.tournament, "Tournament name");
    await expect(page.getByRole("button", { name: /^A single round/ }), "a single round is not already chosen").toHaveAttribute("aria-pressed", "true");
  }
  walk.note("“A single round” is already chosen for how it is played: not pressed");
  // A club is named once, here, on the way to its first tournament.
  await walk.type(page.getByLabel(/Who.s running this\?/), names.club, "“Who's running this?”");
  const kind = page.getByRole("radiogroup", { name: "What kind of outfit runs it" }).locator("label.seg-opt").filter({ hasText: /club/i }).first();
  await expect(kind).toBeVisible();
  if (await kind.locator("input").isChecked()) {
    walk.note("“club” is already chosen for what kind of outfit runs it (from the sign-up): not pressed");
  } else {
    await walk.press(kind, "“club”, for what kind of outfit runs it");
    await expect(kind.locator("input")).toBeChecked();
  }
  await walk.press(page.getByRole("button", { name: "Create tournament" }), "“Create tournament”");
  // The create ends where entries are opened (journey budgets, cut B).
  await page.waitForURL(/\/registration/, { timeout: 60_000 });
  return face;
}

/** A console screen, opened from the sidebar as a secretary at a desk opens it. */
async function fromTheSidebar(walk: Journey, page: Page, href: string) {
  await walk.settle();
  const link = visible(page.locator(`.app-sidebar a[href="${href}"]`));
  const words = (await link.innerText()).replace(/\s+/g, " ").trim();
  await walk.press(link, `“${words}” in the sidebar`);
  await page.waitForURL((u) => u.pathname === href, { timeout: 30_000 });
  await walk.settle();
}

/** Entries → Open entries, and the sign-up link read off the screen. */
async function publishTheLink(walk: Journey, page: Page): Promise<string> {
  await walk.settle();
  // A new tournament's create already ends on Entries; a copy opens on the dashboard and goes there.
  if (!new URL(page.url()).pathname.startsWith("/registration")) {
    await walk.press(visible(page.locator("main").getByRole("link", { name: "Entries", exact: true })), "“Entries”");
    await page.waitForURL(/\/registration/, { timeout: 30_000 });
  }
  await walk.settle();
  await walk.press(page.getByRole("button", { name: /^Open entries/ }), "“Open entries”");
  await expect(page.getByRole("button", { name: "Close entries" })).toBeVisible({ timeout: 20_000 });
  // The link panel opens itself a moment after the button turns; read it once it is drawn.
  const readLink = () => page.locator("input").evaluateAll((els) => (els as HTMLInputElement[]).map((e) => e.value).find((v) => v.includes("/register/")) ?? "");
  await expect.poll(readLink, { timeout: 20_000, message: "no sign-up link is shown" }).toMatch(/\/register\//);
  const link = await readLink();
  walk.note("reads the sign-up link off the screen, to send it to the members");
  return link;
}

test("J1: a new club secretary has a tournament with a working entry link", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(LIMIT_MS + 120_000);
  const mark = `zz-sechome-first-${projectTag(testInfo.project.name)}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await teardown(mark);

  // The figures, counted as the secretary goes (e2e/journey.ts), with the step list beside them.
  const walk = journey(page, "secretary-first-event");
  const tournament = `${mark} Opening Medal`;
  const email = `${mark}@example.invalid`;
  let link = "";
  let elapsed = 0;
  const visitor = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  try {
    walk.start();
    await test.step("signs up, as a golf club", () => signUpAsClub(walk, page, email));
    const face = await test.step("names the club and its first tournament", () => createFirstTournament(walk, page, { tournament, club: `${mark} Golf Club` }));
    await test.step("publishes the sign-up link", async () => {
      link = await publishTheLink(walk, page);
    });

    await test.step("the link works: a member opens it and is shown the entry form", async () => {
      const member = await visitor.newPage();
      watchPageErrors(member, errors, "member");
      await member.goto(new URL(link).pathname);
      await expect(member.locator("body")).toContainText(tournament);
      await expect(member.getByRole("button", { name: "Register" })).toBeVisible();
      elapsed = walk.stop();
      walk.note("the link, opened by a member on another phone, shows the entry form with the tournament's name");

      // Beyond the clock: it takes an entry, too.
      await member.getByLabel("Your name").fill("Corin Ashdown-Vale");
      await member.getByLabel("Email").fill(`${mark}-entrant@example.invalid`);
      await member.getByLabel("Handicap index").fill("18.4");
      const mobile = member.getByLabel(/^Mobile/);
      if (await mobile.count()) await mobile.fill("5550142");
      await member.getByRole("button", { name: "Register" }).click();
      // Proved first (2026-11-13), as the entrant would: the emailed code, typed back.
      await verifyByCode(member, `${mark}-entrant@example.invalid`);
      await expect(member.getByRole("heading", { name: "You're in!" })).toBeVisible({ timeout: 20_000 });
    });

    // One machine-readable line — JOURNEY {"name":"secretary-first-event",…} — the step list, and the ceiling.
    const f = face === "new" ? reportOnly(walk, testInfo) : await reportAndHold(walk, testInfo);
    const figures = `${f.seconds}s at the panel's pace · ${f.screens} screens over ${f.visits} visits (${f.route.join(" → ")}) · ${f.presses} presses · ${f.boxes} boxes · ${f.chars} characters typed`;
    console.log(`[time-to-first-event] ${testInfo.project.name}: ${figures}`);
    testInfo.annotations.push({ type: "time to first event", description: figures });
    // CONTROL: the clock measured the walk, not nothing — the pace alone is a minute and more.
    expect(elapsed, "the clock stopped before the walk was done").toBeGreaterThan(f.presses * READ_MS);
  } finally {
    await visitor.close();
    await teardown(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/** Eight members, as a club secretary keeps them: a file, chosen once. Invented names. */
const EIGHT = [
  ["Ottilie Brack", "11.4"],
  ["Fenwick Marlow", "6.8"],
  ["Saoirse Dunmore", "19.2"],
  ["Caspian Holt", "3.1"],
  ["Wren Achterberg", "24.6"],
  ["Idris Pennock", "15.0"],
  ["Maren Solvay", "9.7"],
  ["Thaddeus Quill", "27.3"],
] as const;

/** The club's course in the catalogue, found by typing, with a complete card and one tee. Returns its id, dropped after. */
async function seedTheCatalogueCourse(mark: string): Promise<string> {
  const catalogueId = `${mark}-catalogue`;
  await prisma.courseCatalog.deleteMany({ where: { id: catalogueId } });
  const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
  const YARDS = [380, 510, 165, 420, 395, 405, 150, 410, 525, 400, 385, 175, 430, 540, 395, 160, 415, 505];
  await prisma.courseCatalog.create({
    data: {
      id: catalogueId,
      name: `${mark} Larchmere Links`,
      city: "Quillhaven",
      state: "OH",
      country: "US",
      par: PARS.reduce((a, b) => a + b, 0),
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(YARDS),
      strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
      tees: JSON.stringify([{ name: "White", gender: "any", courseRating: 72, slopeRating: 113, par: 72, yards: YARDS.reduce((a, b) => a + b, 0) }]),
    },
  });
  return catalogueId;
}

/** The eight members' file, under this run's mark. */
const eightMembersCsv = (mark: string): string =>
  ["name,email,handicap,handicap id,member or guest", ...EIGHT.map(([name, index], i) => `${name},${mark}-m${i}@example.invalid,${index},,`)].join("\n");

/**
 * On Entries, where the create lands (cut B), with the members file in hand: so nothing sends the secretary back to
 * Entries later (cut A). The file also fills the club's Members list.
 */
async function importTheEight(walk: Journey, page: Page, csv: string) {
  await walk.settle();
  await expect(page.getByRole("button", { name: "Download template" })).toBeVisible({ timeout: 20_000 });
  await walk.pick(
    page.locator('input[type="file"][accept*="csv"]'),
    (l) => l.setInputFiles({ name: "members.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") }),
    "a file of eight members (CSV)",
  );
  const preview = page.getByTestId("csv-preview");
  await expect(preview.getByText("Check the list")).toBeVisible({ timeout: 20_000 });
  await walk.press(preview.getByRole("button", { name: "Import 8 players" }), "“Import 8 players”");
  await expect(page.getByText(/Imported 8/)).toBeVisible({ timeout: 20_000 });
}

/** The course typed into the picker inside `where`, and the catalogue's own row pressed (it carries the town). */
async function pickTheCatalogueCourse(walk: Journey, where: Page | Locator) {
  const course = where.getByRole("combobox", { name: "Golf course" });
  await walk.type(course, "Larchmere", "Golf course");
  // The catalogue's row, which carries the town — not the "use what you typed" row beside it.
  const option = where.locator('#course-picker-list [role="option"]', { hasText: "Quillhaven" }).first();
  await expect(option, "the course search found nothing").toBeVisible({ timeout: 20_000 });
  await walk.press(option, "the course in the catalogue");
}

/**
 * A member, signed in on their own phone, opens Today and is given their group and tee time. The member's sign-in is the
 * test's, not the secretary's walk: the import gave the entry its tournament account already (Account is unique on event
 * and address), so the member needs only a sign-in of their own.
 */
async function aMemberSeesTheirTeeTime(memberCtx: BrowserContext, baseURL: string, secretaryEmail: string, errors: string[]) {
  const secretary = await prisma.user.findUniqueOrThrow({ where: { email: secretaryEmail }, select: { id: true } });
  const org = await prisma.organizationMember.findFirstOrThrow({ where: { userId: secretary.id }, select: { organizationId: true } });
  const event = await prisma.event.findFirstOrThrow({ where: { organizationId: org.organizationId }, select: { id: true } });
  const [name] = EIGHT[3];
  const entry = await prisma.player.findFirstOrThrow({ where: { eventId: event.id, name }, select: { email: true } });
  const user = await prisma.user.upsert({ where: { email: entry.email }, create: { email: entry.email, name, password: "x:unusable" }, update: {} });
  if (!(await prisma.account.findFirst({ where: { eventId: event.id, email: entry.email }, select: { id: true } }))) {
    await prisma.account.create({ data: { eventId: event.id, name, email: entry.email, role: "player" } });
  }
  await signInWith(memberCtx, baseURL, sessionOf(user.id), event.id);
  const member = await memberCtx.newPage();
  watchPageErrors(member, errors, "member");
  await member.goto(`/me?bust=${Date.now()}`);
  await expect(member.locator("main"), "the member is not given a tee time").toContainText(/Group \d+ · \d/, { timeout: 30_000 });
}

test("J2: a new club secretary has a first event somebody can PLAY, in under ten minutes", async ({ page, browser, baseURL }, testInfo) => {
  // Set up at a desk: walked at laptop size, from the console's sidebar.
  test.skip(testInfo.project.name !== "desktop", "a first event is set up at a desk: walked at laptop size");
  test.setTimeout(LIMIT_MS + 300_000);
  const mark = `zz-sechome-real-${projectTag(testInfo.project.name)}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await teardown(mark);
  const catalogueId = await seedTheCatalogueCourse(mark);
  const csv = eightMembersCsv(mark);

  const walk = journey(page, "secretary-playable-event");
  const email = `${mark}@example.invalid`;
  // Two days ahead at the club, as the tee-sheet spec plays it (the club's zone in a walk abroad).
  const day = addDays(dayIn(process.env.E2E_TZ ?? ""), 2);
  let elapsed = 0;
  const memberCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
  try {
    walk.start();
    await test.step("signs up, as a golf club", () => signUpAsClub(walk, page, email));
    const face = await test.step("names the club and its first tournament", () => createFirstTournament(walk, page, { tournament: `${mark} Opening Medal`, club: `${mark} Golf Club` }));

    await test.step("the field: eight members, from a file, on Entries", () => importTheEight(walk, page, csv));

    await test.step("the day and the course", async () => {
      await fromTheSidebar(walk, page, "/event");
      const details = new EventScreen(page);
      const firstDay = page.getByLabel("Tournament dates, first day");
      if ((await faceDrawn("Event details", { old: firstDay, new: details.root() })) === "new") {
        await details.ready();
        await walk.press(details.changePress("date"), "“Change”, beside the date");
        await walk.pick(details.editor("date").getByLabel("First day"), (l) => l.fill(day), "the first day");
        await walk.press(details.save("date"), "“Save date”");
        await details.saved("date");
        // With no course yet the course's line is open by itself.
        if ((await details.editor("course").count()) === 0) await walk.press(details.changePress("course"), "“Choose”, beside the course");
        await pickTheCatalogueCourse(walk, details.editor("course"));
        await walk.press(details.save("course"), "“Save course”");
        await details.saved("course");
        return;
      }
      await walk.pick(page.getByLabel("Tournament dates, first day"), (l) => l.fill(day), "the first day");
      await walk.pick(page.getByLabel("Tournament dates, last day"), (l) => l.fill(day), "the last day");
      await pickTheCatalogueCourse(walk, page);
      await walk.press(page.locator("button.btn-primary", { hasText: /Save event|Adding the course/ }), "“Save event”");
      await expect(page.getByRole("button", { name: "Saved", exact: true })).toBeVisible({ timeout: 20_000 });
    });

    await test.step("the round: stroke play, on net", async () => {
      await fromTheSidebar(walk, page, "/stages");
      if (face === "new") {
        // The create made Round 1 with the event. It is read here, on the screen, and nothing is owed to it.
        const rounds = await newRoundsDrawn(page);
        expect(rounds, "the new create is on, and Rounds & formats is still the old one").not.toBeNull();
        await expect(rounds!.round("Round 1"), "Round 1 is not a stroke play round").toContainText(/stroke\splay,\s18\sholes/i);
        await expect(rounds!.row("scoring"), "Round 1 is not played on net").toContainText(/^Scoring\s*Net/i);
        walk.note("Round 1 is already there, stroke play, on net");
        return;
      }
      if (await page.getByRole("button", { name: /^Round 1 · / }).count()) {
        walk.note("Round 1 is already there");
      } else {
        await walk.press(page.getByRole("button", { name: /^Stroke play round/ }), "“Stroke play round”");
        const format = page.getByLabel("Format for every round added");
        if ((await format.inputValue()) !== "Stroke Play") {
          await walk.choose(format, "Stroke Play", "the round's format");
        }
        await walk.press(page.getByRole("button", { name: /^Add stroke play round/ }), "“Add stroke play round”");
        await expect(page.getByRole("button", { name: /^Round 1 · Stroke Play Round/ })).toBeVisible({ timeout: 20_000 });
      }
      // A new round starts on net — a club medal is played off handicap. Pressed only if it has not.
      const net = page.locator("label.seg-opt", { hasText: /^\s*Net\s*$/ }).first();
      if (!(await net.locator("input").isChecked())) await walk.press(net, "“Net”");
    });

    await test.step("publish to players, from Tee times & draw: the draw on the screen goes out with it", async () => {
      await fromTheSidebar(walk, page, "/foursomes");
      await publishFromTeeTimes(walk, page);
    });

    await test.step("a member, on their own phone, sees their tee time on Today", async () => {
      await aMemberSeesTheirTeeTime(memberCtx, baseURL!, email, errors);
      elapsed = walk.stop();
      walk.note("a member, signed in on another phone, sees their group and tee time on Today");
    });

    const f = face === "new" ? reportOnly(walk, testInfo) : await reportAndHold(walk, testInfo);
    // The promise: a first event somebody can play, at the panel's pace, in under ten minutes.
    expect(elapsed, `a playable first event took ${f.seconds}s at the panel's pace`).toBeLessThan(LIMIT_MS);
    expect(elapsed, "the clock stopped before the walk was done").toBeGreaterThan(f.presses * READ_MS);
  } finally {
    await memberCtx.close();
    await teardown(mark);
    await prisma.courseCatalog.deleteMany({ where: { id: catalogueId } });
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("J3: a returning secretary copies last event to a working entry link", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size, as the copy spec is");
  test.setTimeout(240_000);
  const ZONE = "Europe/London";
  const mark = `zz-sechome-copyj-${projectTag(testInfo.project.name)}`;
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const club = await makeClub(mark, { timeZone: ZONE });
  const visitor = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
  try {
    // Last summer's medal, completed: the one tournament there is to copy.
    const medal = await makeEvent(club, "Summer Medal", {
      status: "completed",
      stages: [{ format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2026-06-13" }],
      players: 2,
      event: { startOn: "2026-06-13", endOn: "2026-06-13", dates: "13 Jun 2026" },
    });
    await signIn(context, baseURL!, club, medal.event.id);
    // Five days ahead at the club: the day the copy is played.
    const day = addDays(clubToday(ZONE), 5);

    const walk = journey(page, "secretary-copy-last-event");
    walk.start();
    await page.goto("/dashboard");
    await walk.settle();
    walk.note("opens the console's home, signed in");
    const card = page.getByRole("region", { name: "Copy last event" });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await walk.pick(card.getByLabel("First day"), (l) => l.fill(day), "the copy's first day");
    await walk.press(card.getByRole("button", { name: "Create the copy" }), "“Create the copy”");
    await expect
      .poll(() => prisma.event.count({ where: { organizationId: club.orgId, status: "draft" } }), { timeout: 30_000, message: "the copy was not made" })
      .toBe(1);
    const copy = await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId, status: "draft" }, select: { id: true, name: true } });
    await walk.settle();
    const link = await publishTheLink(walk, page);
    const token = new URL(link).pathname.split("/").pop();
    expect((await prisma.event.findUniqueOrThrow({ where: { id: copy.id } })).registrationToken, "the link is not the copy's").toBe(token);

    const v = await visitor.newPage();
    watchPageErrors(v, errors, "member");
    await v.goto(new URL(link).pathname);
    await expect(v.locator("body")).toContainText(copy.name);
    await expect(v.getByRole("button", { name: "Register" })).toBeVisible();
    walk.stop();
    walk.note("the copy's link, opened by a member on another phone, shows the entry form");

    const f = await reportAndHold(walk, testInfo);
    expect(f.presses, "the counter missed the copy").toBeGreaterThanOrEqual(2);
  } finally {
    await visitor.close();
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * THE ONE CREATE, BEHIND THE EVENTS SWITCH (R5, `@redesign`): three questions, each already answered, then one button.
 *
 *   J1@redesign   the gate: a new club secretary signs up and makes her first event on `/choose` by naming the club and
 *                 pressing Create (the kind, the day and the course are already answered, so none is pressed), then
 *                 opens entries and the link works. Counted as J1 is, with its own ceilings (`secretary-first-event@redesign`).
 *   J2@redesign   R10b's key: J2 through the one create, Event, and Launch pressed in the shell on Tee times & draw, then
 *                 the sheet published there and a member's tee time on Today (`secretary-playable-event@redesign`). Moved
 *                 between screens by the menu, the build preview kept on each landing (`keepTheBuildPreview`).
 *   second event `/tournaments`, for a club with events: a championship over two days, with the home course
 *                 already chosen, is made; the four lines are read before the press; and after a reload the
 *                 event holds two rounds on the two days and the home course. Then a name already in play is refused
 *                 under the button, in words, and nothing more is made.
 *
 * Opened in build mode (`?stepper=1&build=1`): the Events screen is "building". The preview's own address is the same
 * path as the one the sign-up lands on, so it is not a visit (`journey.ts` counts distinct paths in order).
 *
 * The Where answers beyond the one course ("Two or more courses", "the players arrange their own", "Decide later") are
 * stored by the writer (R5b) and held to it by `one-door-creates-an-event.audit.test.ts`; here "Two or more courses" is
 * pressed and Event shows both after a reload, and `/new` asks the club's name where it is owed.
 */
/**
 * The one create on `/choose`, where the emailed code lands, opened at the preview's address of the same path (so not a
 * visit): the kind, the first day and the course are already answered and the name is pre-filled, so the secretary names
 * the club and presses Create. The club's kind is pressed only when the screen has not chosen it. Returns the event's name.
 */
async function createInTheOneCreate(walk: Journey, page: Page, mark: string): Promise<string> {
  // The same screen as the one sign-up landed on, in the preview's address: no new visit.
  await page.goto(consoleUrl("/choose", "build"));
  const create = events.form(page, "gate");
  await create.waitFor({ state: "visible", timeout: 30_000 });
  await expect(create, "the form is not live yet").toHaveAttribute("data-create-live", "true", { timeout: 30_000 });
  await walk.settle();
  // CONTROL: no members step stands between the code and the first event (the old gate's link).
  await expect(page.getByRole("link", { name: /Add your members/ })).toHaveCount(0);
  // The three questions are answered before anything is pressed.
  await expect(events.row(create, "what"), "the usual event is not already answered").toContainText("One round of stroke play");
  await expect(events.row(create, "when"), "no first day is proposed").toContainText("The next Saturday");
  const made = await events.readName(create);
  expect(made, "the name is not pre-filled").not.toBe("");
  // The four lines are answered, each with its source, before anything is pressed.
  await expect(events.row(create, "tees"), "the tees line is not on the card").toBeVisible();
  // A club is named once, here, on the way to its first event.
  await walk.type(page.getByLabel(/Who.s running this\?/), `${mark} Golf Club`, "“Who's running this?”");
  const outfit = page.getByRole("radiogroup", { name: "What kind of outfit runs it" }).locator("label.seg-opt").filter({ hasText: /club/i }).first();
  await expect(outfit).toBeVisible();
  if (await outfit.locator("input").isChecked()) {
    walk.note("“club” is already chosen for what kind of outfit runs it (from the sign-up): not pressed");
  } else {
    await walk.press(outfit, "“club”, for what kind of outfit runs it");
    await expect(outfit.locator("input")).toBeChecked();
  }
  await walk.press(events.createButton(create, "Create tournament"), "“Create tournament”");
  await page.waitForURL(/\/registration/, { timeout: 60_000 });
  return made;
}

/**
 * KEEPS THE BUILD PREVIEW ON the screen a press landed on: the same path at the preview's own address, so neither a visit
 * nor a press. While the redesign's keys are "building", only `?stepper=1&build=1` draws the new rooms, and a press in the
 * menu carries `?stepper=1` alone (`NavSections`, `consoleUrl(href, "preview")`) and the create lands on the plain
 * `/registration`. Once a key is "preview" the plain `?stepper=1` draws it and this reload changes nothing the person sees.
 */
async function keepTheBuildPreview(walk: Journey, page: Page) {
  const at = new URL(page.url());
  if (at.searchParams.get(BUILD_PREVIEW) !== "1") await page.goto(consoleUrl(at.pathname, "build"));
  await walk.settle();
}

/** A screen opened from the console's menu, as a secretary at a desk opens it, and the build preview kept on it. */
async function fromTheMenuInThePreview(walk: Journey, page: Page, path: string) {
  await walk.settle();
  const link = visible(page.locator(`.app-sidebar a[href="${path}"], .app-sidebar a[href^="${path}?"]`));
  const words = (await link.innerText()).replace(/\s+/g, " ").trim();
  await walk.press(link, `“${words}” in the menu`);
  await page.waitForURL((u) => u.pathname === path, { timeout: 30_000 });
  await keepTheBuildPreview(walk, page);
}

test.describe("@redesign", () => {
  test("J1@redesign:a new club secretary names her club and presses Create, and the entry link works", async ({ page, browser, baseURL }, testInfo) => {
    test.setTimeout(LIMIT_MS + 120_000);
    const mark = `zz-sechome-rdsgn-${projectTag(testInfo.project.name)}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    await teardown(mark);

    const walk = journey(page, "secretary-first-event@redesign");
    const email = `${mark}@example.invalid`;
    let link = "";
    let made = "";
    let elapsed = 0;
    const visitor = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      walk.start();
      await test.step("signs up, as a golf club", () => signUpAsClub(walk, page, email));
      await test.step("names the club and presses Create: the kind, the day and the course are already answered", async () => {
        made = await createInTheOneCreate(walk, page, mark);
      });
      await test.step("publishes the sign-up link", async () => {
        link = await publishTheLink(walk, page);
      });

      await test.step("the link works: a member opens it and is shown the entry form with the event's pre-filled name", async () => {
        const member = await visitor.newPage();
        watchPageErrors(member, errors, "member");
        await member.goto(new URL(link).pathname);
        await expect(member.locator("body")).toContainText(made);
        await expect(member.getByRole("button", { name: "Register" })).toBeVisible();
        elapsed = walk.stop();
        walk.note("the link, opened by a member on another phone, shows the entry form with the event's name");
      });
      // And what was made is what the screen said: one round, on the day proposed, a draft (read again from the stored rows).
      const org = await prisma.organizationMember.findFirstOrThrow({ where: { user: { email } }, select: { organizationId: true } });
      const event = await prisma.event.findFirstOrThrow({ where: { organizationId: org.organizationId }, select: { name: true, status: true, startOn: true, stages: { select: { playedOn: true } } } });
      expect({ name: event.name, status: event.status, rounds: event.stages.length }, "what was made is not what the screen said").toEqual({ name: made, status: "draft", rounds: 1 });
      expect(event.stages[0].playedOn, "the round has no day").toBe(event.startOn);

      const f = await reportAndHold(walk, testInfo);
      const figures = `${f.seconds}s at the panel's pace · ${f.screens} screens over ${f.visits} visits (${f.route.join(" → ")}) · ${f.presses} presses · ${f.boxes} boxes · ${f.chars} characters typed`;
      console.log(`[time-to-first-event@redesign] ${testInfo.project.name}: ${figures}`);
      testInfo.annotations.push({ type: "time to first event (redesign)", description: figures });
      expect(elapsed, "the clock stopped before the walk was done").toBeGreaterThan(f.presses * READ_MS);
    } finally {
      await visitor.close();
      await teardown(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  /**
   * J2@redesign (R10b's journey key; `secretary-playable-event@redesign`). J2 with the redesign shown: the one create (the
   * day, Round 1 on it, played off handicap, already answered), eight members by a file on Entries, the course from the
   * catalogue on Event, PUBLISH TO PLAYERS on Tee times & draw (no Home visit): the draw on the screen is saved and goes out
   * with the one press (S4), the box says so first, and a member sees their tee time on Today.
   * Desktop only, as J2. Memory: two browser contexts at most (the secretary's and the member's), one page each.
   */
  test("J2@redesign: a new club secretary has a first event somebody can PLAY, published in one press, with the redesign shown", async ({ page, browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "a first event is set up at a desk: walked at laptop size");
    test.setTimeout(LIMIT_MS + 300_000);
    const mark = `zz-sechome-rplay-${projectTag(testInfo.project.name)}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    await teardown(mark);
    const catalogueId = await seedTheCatalogueCourse(mark);
    const csv = eightMembersCsv(mark);

    const walk = journey(page, "secretary-playable-event@redesign");
    const email = `${mark}@example.invalid`;
    const eventId = async () => {
      const org = await prisma.organizationMember.findFirstOrThrow({ where: { user: { email } }, select: { organizationId: true } });
      return (await prisma.event.findFirstOrThrow({ where: { organizationId: org.organizationId }, select: { id: true } })).id;
    };
    let elapsed = 0;
    const memberCtx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
    try {
      walk.start();
      await test.step("signs up, as a golf club", () => signUpAsClub(walk, page, email));
      await test.step("names the club and presses Create: the day, the round and how it is scored are already answered", async () => {
        await createInTheOneCreate(walk, page, mark);
      });
      // What the create made, read from the rows (never assumed): one round, on the day proposed, played off handicap (net
      // stroke play, or Stableford where the club's register leads with it), so Rounds & formats has nothing to ask.
      const made = await prisma.event.findUniqueOrThrow({ where: { id: await eventId() }, select: { startOn: true, stages: { select: { playedOn: true, format: true, scoringBasis: true } } } });
      expect(made.stages.map((s) => s.playedOn), "the create did not make one round on its day").toEqual([made.startOn]);
      expect(made.stages[0].scoringBasis === "net" || /stableford/i.test(made.stages[0].format), `the round is not played off handicap: ${made.stages[0].format}, ${made.stages[0].scoringBasis}`).toBe(true);

      await test.step("the field: eight members, from a file, on Entries", async () => {
        await keepTheBuildPreview(walk, page);
        await importTheEight(walk, page, csv);
      });

      await test.step("the course, on Event details: the day is the create's already", async () => {
        await fromTheMenuInThePreview(walk, page, "/event");
        const event = new EventScreen(page);
        await event.ready();
        // No course at all: the line is open on arrival, so there is no Change to press.
        await pickTheCatalogueCourse(walk, event.editor("course"));
        await walk.press(event.save("course"), "“Save course”");
        await event.saved("course");
      });

      await test.step("publish to players, from Tee times & draw: the draw on the screen goes out with it", async () => {
        await fromTheMenuInThePreview(walk, page, "/foursomes");
        await publishFromTeeTimes(walk, page);
        const event = await prisma.event.findUniqueOrThrow({ where: { id: await eventId() }, select: { status: true, stages: { select: { teeSheetPublished: true } } } });
        expect({ status: event.status, out: event.stages.map((s) => s.teeSheetPublished) }, "the one press did not take it live with its sheet published").toEqual({ status: "live", out: [true] });
        expect(new URL(page.url()).pathname, "publishing moved her off Tee times & draw").toBe("/foursomes");
      });

      await test.step("a member, on their own phone, sees their tee time on Today", async () => {
        await aMemberSeesTheirTeeTime(memberCtx, baseURL!, email, errors);
        elapsed = walk.stop();
        walk.note("a member, signed in on another phone, sees their group and tee time on Today");
      });

      const f = await reportAndHold(walk, testInfo);
      const figures = `${f.seconds}s at the panel's pace · ${f.screens} screens over ${f.visits} visits (${f.route.join(" → ")}) · ${f.presses} presses · ${f.boxes} boxes · ${f.chars} characters typed`;
      console.log(`[time-to-playable-event@redesign] ${testInfo.project.name}: ${figures}`);
      testInfo.annotations.push({ type: "time to a playable event (redesign)", description: figures });
      // The promise: a first event somebody can play, at the panel's pace, in under ten minutes.
      expect(elapsed, `a playable first event took ${f.seconds}s at the panel's pace`).toBeLessThan(LIMIT_MS);
      expect(elapsed, "the clock stopped before the walk was done").toBeGreaterThan(f.presses * READ_MS);
      // No Home visit: the press is at the end of the bar.
      expect(f.route, "the walk went by Home to publish").not.toContain("/dashboard");
    } finally {
      await memberCtx.close();
      await teardown(mark);
      await prisma.courseCatalog.deleteMany({ where: { id: catalogueId } });
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("a club with events makes its second on Tournaments: the home course and two days are set, and a name in play is refused over the button", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size, as the other create specs are");
    test.setTimeout(240_000);
    const mark = `zz-r5events-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const club = await makeClub(mark);
    try {
      // The club's home course (set up directly: the form READS it) and last season's event, so the club has events.
      const pars = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
      const home = await prisma.course.create({
        data: {
          organizationId: club.orgId,
          name: `${mark} Larchmere Links`,
          city: "Invented Bay",
          pars: JSON.stringify(pars),
          yards: JSON.stringify(pars.map((p) => p * 95)),
          strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
          source: "manual",
        },
      });
      await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: home.id } });
      const last = await makeEvent(club, "Spring Medal", { status: "completed", stages: [{}], players: 0, event: { startOn: "2025-04-12", endOn: "2025-04-12", dates: "" } });
      await signIn(context, baseURL!, club, last.event.id);
      const fresh = `${mark} Autumn Classic`;
      const stored = () =>
        prisma.event.findFirst({
          where: { organizationId: club.orgId, name: fresh },
          select: { id: true, startOn: true, endOn: true, courseId: true, status: true, stages: { orderBy: { position: "asc" }, select: { playedOn: true } } },
        });

      let first = "";
      await test.step("the three questions are answered, and the home course is the course", async () => {
        const create = await events.open(page, "events");
        await expect(events.row(create, "what")).toContainText("One round of stroke play");
        await expect(events.row(create, "where"), "the home course is not the answer to where").toContainText(`${mark} Larchmere Links`);
        // On Events the create stands after the list, on the page itself: never a card inside a card.
        await expect(page.locator('.card [data-create-event="events"]'), "the create is drawn inside the list's panel").toHaveCount(0);
        await events.chooseWhat(create, /^More than one round/);
        await events.save(create, "what");
        await events.setName(create, fresh);
        const moreDays = await events.moreThanOneDay(create);
        await live(moreDays);
        await moreDays.check();
        await expect(events.howMany(create)).toHaveValue("2");
        first = await (await events.firstDay(create)).inputValue();
        await events.save(create, "when");
        const lines = (await events.answers(create)).what + " " + (await events.answers(create)).where;
        expect(lines, "the What line does not say two rounds").toMatch(/2 rounds/);
        expect(lines, "the Where line does not name the home course").toContain(`${mark} Larchmere Links`);
        await events.createButton(create, "Create tournament").click();
        await page.waitForURL(/\/registration/, { timeout: 60_000 });
      });

      await test.step("after a reload the event holds two rounds on its two days, at the home course, as a draft", async () => {
        await expect.poll(async () => (await stored())?.id ?? "", { timeout: 30_000, message: "the event was not made" }).not.toBe("");
        await page.reload();
        await page.getByRole("heading", { level: 1 }).first().waitFor({ state: "visible" });
        const made = (await stored())!;
        expect(made.startOn, "the first day is not the one on the screen").toBe(first);
        expect(made.stages.map((s) => s.playedOn), "the rounds are not on the two days").toEqual([first, addDays(first, 1)]);
        expect(made.courseId, "the home course is not the event's course").toBe(home.id);
        expect(made.status).toBe("draft");
        // And it is listed on Tournaments, with the course, after a fresh load.
        await page.goto(consoleUrl(events.EVENTS_PATH, "build"));
        const row = page.locator("tbody tr, .card").filter({ hasText: fresh }).first();
        await expect(row, "the new event is not listed").toBeVisible();
        await expect(row).toContainText(`${mark} Larchmere Links`);
      });

      await test.step("a name already in play is refused over the button, in words, and nothing more is made", async () => {
        const create = await events.open(page, "events");
        await events.setName(create, fresh.toUpperCase());
        const press = events.createButton(create, /^Create /);
        await press.click();
        const said = events.refusal(create);
        await expect(said, "a held name was not refused in words").toBeVisible({ timeout: 20_000 });
        await expect(said).toContainText(/is free/);
        // Said over the button, where the press was, in the dock.
        const [b, s] = await Promise.all([press.boundingBox(), said.boundingBox()]);
        expect(s!.y, "the refusal is not over the button").toBeLessThan(b!.y);
        expect(new URL(page.url()).pathname, "a refused name still moved the secretary on").toBe(events.EVENTS_PATH);
        await page.reload();
        expect(await prisma.event.count({ where: { organizationId: club.orgId, name: { equals: fresh, mode: "insensitive" } } }), "the refused event was made anyway").toBe(1);
      });
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("a club with two courses makes an event at BOTH: Two or more courses is stored, and Event shows both after a reload", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size, as the other create specs are");
    test.setTimeout(240_000);
    const mark = `zz-r5several-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const club = await makeClub(mark);
    try {
      const pars = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
      const card = { organizationId: club.orgId, city: "Invented Bay", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map((x) => x * 95)), strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]), source: "manual" };
      const north = await prisma.course.create({ data: { ...card, name: `${mark} North Links` } });
      await prisma.course.create({ data: { ...card, name: `${mark} South Links` } });
      await prisma.organization.update({ where: { id: club.orgId }, data: { defaultCourseId: north.id } });
      const last = await makeEvent(club, "Spring Medal", { status: "completed", stages: [{}], players: 0, event: { startOn: "2025-04-12", endOn: "2025-04-12", dates: "" } });
      await signIn(context, baseURL!, club, last.event.id);
      const fresh = `${mark} Two Courses Open`;

      const create = await events.open(page, "events");
      await events.setName(create, fresh);
      // Change on Where offers the other answers; two courses is one of them and asks which.
      await events.change(create, "where");
      await pressRadio(create.getByRole("radio", { name: /^Two or more courses/ }));
      // Save waits for two courses to be chosen, and says why.
      await create.getByRole("button", { name: "Save course", exact: true }).click();
      await expect(events.refusal(create), "one course was accepted for two or more").toContainText(/two or more/i);
      await create.getByRole("checkbox", { name: `${mark} North Links` }).check();
      await create.getByRole("checkbox", { name: `${mark} South Links` }).check();
      await events.save(create, "where");
      await events.createButton(create, /^Create /).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });

      await expect.poll(async () => (await prisma.eventCourse.count({ where: { event: { name: fresh } } })), { timeout: 30_000, message: "the venues were not stored" }).toBe(2);
      await page.goto(consoleUrl("/event", "build"));
      await page.getByRole("heading", { level: 1 }).first().waitFor({ state: "visible" });
      const main = page.locator("main");
      await expect(main, "Event does not show the first course after a reload").toContainText(`${mark} North Links`);
      await expect(main, "Event does not show the second course after a reload").toContainText(`${mark} South Links`);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("on /new an outfit whose name nobody chose is asked its name there, and the event is made under it", async ({ page, context, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "one project: the question is the same on every size");
    test.setTimeout(240_000);
    const mark = `zz-r5newdoor-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    await dropClub(mark);
    try {
      // An outfit still called by its person's own name (what sign-up derives), with no event yet: its name is still owed.
      const person = `${mark} Rowan`;
      const user = await prisma.user.create({ data: { email: `${mark}@example.invalid`, name: person, password: "x:unusable", emailVerifiedAt: new Date() } });
      const org = await prisma.organization.create({ data: { name: person, kind: "club" } });
      await prisma.subscription.create({ data: { organizationId: org.id, plan: "society", planTermsApply: false } });
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
      await signInWith(context, baseURL!, sessionOf(user.id), "");

      const create = await events.open(page, "new");
      const clubName = create.getByLabel(/Who.s running this\?/);
      await expect(clubName, "the club's name is owed and /new does not ask it").toBeVisible();
      // Create is pressable while the club's name is owed: it says so over the button and takes the person to the box.
      await events.createButton(create, /^Create /).click();
      await expect(events.refusal(create), "the owed name was not asked where Create was pressed").toContainText(/Name your/);
      await expect(clubName).toBeFocused();
      await clubName.fill(`${mark} Golf Club`);
      await events.createButton(create, /^Create /).click();
      await page.waitForURL(/\/registration/, { timeout: 60_000 });
      await expect.poll(async () => (await prisma.organization.findUnique({ where: { id: org.id }, select: { name: true } }))?.name, { timeout: 30_000, message: "the club was not named" }).toBe(`${mark} Golf Club`);
      await page.reload();
      expect(await prisma.event.count({ where: { organizationId: org.id } }), "the event was not made under the club").toBe(1);
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });

  test("J3@redesign: a returning secretary copies last event to a working entry link, with the redesign shown", async ({ page, context, browser, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size, as the copy spec is");
    test.setTimeout(240_000);
    const ZONE = "Europe/London";
    const mark = `zz-sechome-copyr-${projectTag(testInfo.project.name)}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const club = await makeClub(mark, { timeZone: ZONE });
    const visitor = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined });
    try {
      // Last summer's medal, completed: the one tournament there is to copy.
      const medal = await makeEvent(club, "Summer Medal", {
        status: "completed",
        stages: [{ format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2026-06-13" }],
        players: 2,
        event: { startOn: "2026-06-13", endOn: "2026-06-13", dates: "13 Jun 2026" },
      });
      await signIn(context, baseURL!, club, medal.event.id);
      // Five days ahead at the club: the day the copy is played.
      const day = addDays(clubToday(ZONE), 5);

      const walk = journey(page, "secretary-copy-last-event@redesign");
      walk.start();
      await page.goto(consoleUrl("/dashboard", "build"));
      await walk.settle();
      walk.note("opens the console's home, signed in");
      const card = page.getByRole("region", { name: "Copy last event" });
      await expect(card).toBeVisible({ timeout: 20_000 });
      await walk.pick(card.getByLabel("First day"), (l) => l.fill(day), "the copy's first day");
      await walk.press(card.getByRole("button", { name: "Create the copy" }), "“Create the copy”");
      await expect
        .poll(() => prisma.event.count({ where: { organizationId: club.orgId, status: "draft" } }), { timeout: 30_000, message: "the copy was not made" })
        .toBe(1);
      const copy = await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId, status: "draft" }, select: { id: true, name: true } });
      await walk.settle();
      const link = await publishTheLink(walk, page);
      const token = new URL(link).pathname.split("/").pop();
      expect((await prisma.event.findUniqueOrThrow({ where: { id: copy.id } })).registrationToken, "the link is not the copy's").toBe(token);

      const v = await visitor.newPage();
      watchPageErrors(v, errors, "member");
      await v.goto(new URL(link).pathname);
      await expect(v.locator("body")).toContainText(copy.name);
      await expect(v.getByRole("button", { name: "Register" })).toBeVisible();
      walk.stop();
      walk.note("the copy's link, opened by a member on another phone, shows the entry form");

      const f = await reportAndHold(walk, testInfo);
      expect(f.presses, "the counter missed the copy").toBeGreaterThanOrEqual(2);
    } finally {
      await visitor.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("Copy on a tournament's own row: name it, pick the day, create, and the draft is there after a reload; a name in play is refused where the press was", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size, as the other create specs are");
    test.setTimeout(240_000);
    const mark = `zz-r5copy-${testInfo.project.name}`;
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const club = await makeClub(mark, { timeZone: "Europe/London" });
    try {
      // The club's own facts: last season's event with two rounds, read back from the fixture and never assumed.
      const last = await makeEvent(club, "Spring Medal", {
        status: "completed",
        stages: [{ format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2026-04-11" }, { format: "Stroke Play", holes: 18, scoringBasis: "gross", playedOn: "2026-04-12" }],
        players: 0,
        event: { startOn: "2026-04-11", endOn: "2026-04-12", dates: "11-12 Apr 2026" },
      });
      await signIn(context, baseURL!, club, last.event.id);
      // A completed tournament does not hold its name (`NAME_HOLDING_STATUSES`: before launch, and live), so the name in play is a draft.
      const held = await makeEvent(club, "Autumn Foursomes", { status: "draft", stages: [{}], players: 0 });
      const day = addDays(dayIn("Europe/London"), 5);
      const copyName = `${mark} Spring Medal 2027`;
      const row = () => page.locator("tbody tr").filter({ hasText: last.event.name }).first();

      await test.step("a name already in play is refused under the Copy press, in words, and nothing is made", async () => {
        await events.open(page, "events");
        const copy = row().getByRole("button", { name: `Copy ${last.event.name}` });
        await expect(copy, "the row carries no Copy").toBeVisible();
        await copy.click();
        const box = page.locator(`[data-copy-this="${last.event.id}"]`);
        await expect(box).toBeVisible();
        await box.getByLabel("Name of the copy").fill(held.event.name.toUpperCase());
        await box.getByLabel("First day").fill(day);
        await box.getByRole("button", { name: "Create the copy" }).click();
        const said = box.locator("[data-copy-refusal]");
        await expect(said, "a held name was not refused where the press was").toBeVisible({ timeout: 20_000 });
        await expect(said).not.toHaveText("");
        expect(new URL(page.url()).pathname, "a refused copy still moved the secretary on").toBe(events.EVENTS_PATH);
        expect(await prisma.event.count({ where: { organizationId: club.orgId } }), "a refused copy made an event").toBe(2);
      });

      await test.step("a free name and a day: the copy is made, a draft on that day, and the original is as it was", async () => {
        const box = page.locator(`[data-copy-this="${last.event.id}"]`);
        await box.getByLabel("Name of the copy").fill(copyName);
        await box.getByLabel("First day").fill(day);
        await box.getByLabel("Last day (if more than one)").fill(addDays(day, 1));
        await box.getByRole("button", { name: "Create the copy" }).click();
        await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
        await expect
          .poll(() => prisma.event.count({ where: { organizationId: club.orgId, name: copyName } }), { timeout: 30_000, message: "the copy was not made" })
          .toBe(1);
        await page.reload();
        await page.getByRole("heading", { level: 1 }).first().waitFor({ state: "visible" });
        const made = await prisma.event.findFirstOrThrow({
          where: { organizationId: club.orgId, name: copyName },
          select: { status: true, startOn: true, endOn: true, stages: { orderBy: { position: "asc" }, select: { format: true, playedOn: true } } },
        });
        expect(made.status).toBe("draft");
        expect([made.startOn, made.endOn]).toEqual([day, addDays(day, 1)]);
        expect(made.stages.map((s) => [s.format, s.playedOn])).toEqual([["Stroke Play", day], ["Stroke Play", addDays(day, 1)]]);
        const original = await prisma.event.findUniqueOrThrow({ where: { id: last.event.id }, select: { startOn: true, status: true } });
        expect(original, "copying changed the original").toEqual({ startOn: "2026-04-11", status: "completed" });
        // And it is on Tournaments, after a fresh load.
        await page.goto(consoleUrl(events.EVENTS_PATH, "build"));
        await expect(page.locator("tbody tr").filter({ hasText: copyName }).first(), "the copy is not listed").toBeVisible();
      });
      expect(errors, errors.join("\n")).toEqual([]);
    } finally {
      await dropClub(mark);
    }
  });
});
