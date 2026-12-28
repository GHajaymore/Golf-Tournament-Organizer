import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { clubZoneFor } from "./club-zone";
import { addDays, CARD_PARS, dayIn, dropClub, makeClub, makeEvent, openRound, prisma, signIn, type Club } from "./rounds-fixture";

/**
 * PUBLISHING ASKS A ROUND NAMING NO COURSE FOR ITS COURSE, as the secretary meets it (the Golf Product Lead's ruling of 23 Dec 2026
 * with its "Confirmed after the design" section, which wins; the Principal Engineer's design, section 8). HARD CASES, WRITTEN BEFORE
 * THE BUILD: the rows that pin the ask are red until it is built.
 *
 * The tournament keeps no set (`defaultTeeKept` with no `defaultTeeId`, as Copy last event carries it from a tournament whose only
 * course had no tees), names no course of its own and has a card typed on it. On it: zz Ardmore, White 70.1 / 125, and zz Second
 * Links, White 72.9 / 131 at position 0 and Blue 74.9 / 137 at position 1. Its rounds name no course.
 *
 *   on Home              Publish to players is refused in the ruled sentence, in sight; its way out opens the round (PC1, PC2)
 *   on Rounds & formats  the notice, the round's line under Course, the blank reads "Not set"; zz Ardmore chosen; Publish from the
 *                        strip: five presses, one screen more, no return (ruling 5)
 *   zz Second Links      the round's Tees box comes on the same round; Blue chosen: two presses more, no other screen (PC4)
 *   one course left      the Course control is drawn, "Not set" (PC7)
 *   a second phone       her dialog is open; a colleague puts the course back to none; her press is refused IN the dialog (PC20)
 *   published            a round added naming no course has its line; the step bar says nothing of it; Score entry opens (PC15)
 *   published, added     a Stableford round added by the screen's own press at a course with pars and no stroke index: told at the
 *                        press, Rounds & formats goes on saying it, and stops once the card is whole (24o-6: ADDED 1 and ADDED 4)
 *   nobody entered       the entries refusal first, the Now is Entries; the round's line still shows (PC21)
 *   another tournament   What's next's line for it says the sentence; its button opens the round (PC2)
 *   the answer lost      the screen never says the ask is answered until a reload shows it (PC24)
 *   the words            nothing here says "closed"; the guide holds the new sentence (PC22)
 *
 * Fixture: one club per test, marked `zz-owedcourse-e2e-<project>-<word>`, invented names, `@example.invalid`, dropped in a `finally`.
 * Service workers blocked. The walk is desktop's; the refusal in sight is asked on a phone too. WHAT IT CANNOT SEE: the figures
 * (`publish-asks-a-rounds-course.audit.test.ts`: Gus 21, 22, 25, 28) and who owes a course (`course-owed.test.ts`).
 */

test.use({ serviceWorkers: "block" });

const ZONE = clubZoneFor(undefined);
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];

/** The ruling's words, exact. */
const ONE = (label: string) => `${label} has no course, so its players would get strokes off the Handicap Index as it is. Choose its course on Rounds & formats before publishing.`;
const LINE = (label: string) => `No course chosen, so ${label}'s players get strokes off the Handicap Index as it is.`;
const WAY = (label: string) => `Choose ${label}’s course on Rounds & formats`;
const NOTICE = "A round has no course chosen";
const GUIDE = "A round with no course cannot be given tees, so its players would play off the Handicap Index as it is.";
/** 24o-6, as ruled: what the press that adds the round says (ADDED 1), and what Rounds & formats goes on saying once published (ADDED 4). */
const ADDED = (course: string) =>
  `Round 2 is added. It can't take scores yet: ${course} has no course card with par and stroke index. Add the card in the course library on Event details, or choose another course for the round.`;
const CANT_SCORE = "Round 2 has no course card with par and stroke index, so it can't take scores yet.";
const CARD_MISSING = /A course card is missing/;

interface Pc {
  club: Club;
  eventId: string;
  stages: string[];
  ardmore: { id: string; name: string };
  second: { id: string; name: string };
  blue: string;
}

async function courseOf(club: Club, name: string, pars: number[], sets: [string, number, number, number][]) {
  const course = await prisma.course.create({
    data: { organizationId: club.orgId, name, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: JSON.stringify(SI) },
  });
  const ids: Record<string, string> = {};
  for (const [position, [tee, courseRating, slopeRating, par]] of sets.entries()) {
    ids[tee] = (await prisma.tee.create({ data: { courseId: course.id, name: tee, gender: "any", courseRating, slopeRating, par, position } })).id;
  }
  return { id: course.id, name: course.name, ids };
}

/** The PC tournament, a week ahead: keeps no set, names no course, a typed card; its rounds name none. */
async function pcEvent(
  club: Club,
  o: { name?: string; rounds?: number; players?: number; onlySecond?: boolean; status?: string } = {},
): Promise<Pc> {
  const ardmore = await courseOf(club, `${club.mark} Ardmore`, CARD_PARS, [["White", 70.1, 125, 71]]);
  const second = await courseOf(club, `${club.mark} Second Links`, new Array(18).fill(4), [["White", 72.9, 131, 72], ["Blue", 74.9, 137, 72]]);
  const day = addDays(dayIn(ZONE), 7);
  const n = o.rounds ?? 1;
  const { event, stages } = await makeEvent(club, o.name ?? "Autumn Medal", {
    status: o.status ?? "draft",
    stages: Array.from({ length: n }, (_, i) => ({ playedOn: addDays(day, i) })),
    players: o.players ?? 4,
    event: { dates: "Next week", startOn: day, endOn: addDays(day, n - 1), moneyMode: "none", teePolicy: "own", defaultTeeKept: true, defaultTeeId: null },
  });
  for (const c of o.onlySecond ? [second] : [ardmore, second]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: c.id } });
  return { club, eventId: event.id, stages: stages.map((s) => s.id), ardmore, second, blue: second.ids.Blue };
}

const statusOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } })).status;
const courseOfRound = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { courseId: true } })).courseId;

/** Home's press, and the reason under it while it is refused. */
async function onHome(page: Page) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  const press = page.getByRole("button", { name: "Publish to players" }).first();
  await expect(press, "Home draws no Publish to players").toBeVisible({ timeout: 30_000 });
  return {
    press,
    reason: async () => {
      await expect(press, "publishing was offered on a round with no course").toHaveAttribute("aria-disabled", "true");
      return page.locator(`#${await press.getAttribute("aria-describedby")}`);
    },
  };
}

const stepper = (page: Page) => page.getByRole("region", { name: "Where this tournament is" });
/** The round's Course control on Rounds & formats. */
const courseBox = (card: Locator) => card.getByRole("combobox", { name: "Course" });
/** A save of the round's venue: the POST to Rounds & formats, answered whole. */
const venueSaved = (page: Page) => page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/stages", { timeout: 30_000 });

function walk(title: string, word: string, projects: readonly string[], body: (w: { page: Page; ctx: BrowserContext; club: Club; info: TestInfo; baseURL: string; errors: string[] }) => Promise<void>) {
  test(title, async ({ browser, baseURL }, info) => {
    test.skip(!projects.includes(info.project.name), `walked on ${projects.join(" and ")}`);
    test.setTimeout(180_000);
    const mark = `zz-owedcourse-e2e-${info.project.name}-${word}`;
    const errors: string[] = [];
    let ctx: BrowserContext | null = null;
    try {
      const club = await makeClub(mark);
      ctx = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "secretary");
      await body({ page, ctx, club, info, baseURL: baseURL!, errors });
      expect(errors, "the page threw").toEqual([]);
    } finally {
      await ctx?.close().catch(() => {});
      await dropClub(mark).catch(() => {});
    }
  });
}

const BOTH = ["desktop", "phone"] as const;
const DESK = ["desktop"] as const;

walk("PC1, PC2: Home refuses Publish in the ruled sentence, in sight, and every surface names the one job", "home", BOTH, async ({ page, ctx, club, baseURL, info }) => {
  const pc = await pcEvent(club);
  await signIn(ctx, baseURL, club, pc.eventId);
  const home = await onHome(page);
  const reason = await home.reason();
  await expect(reason).toContainText(ONE("Round 1"));
  // Publish stands below the fold as the page opens, on both sizes: she scrolls to it, and the reason is judged from there.
  await home.press.scrollIntoViewIfNeeded();
  await expect(reason, "the refusal is said out of sight of the press").toBeInViewport();
  await expect(reason.getByRole("link", { name: WAY("Round 1") }), "the way out is not the course's").toBeVisible();
  expect(await reason.innerText(), "PC22").not.toMatch(/closed/i);
  expect(await statusOf(pc.eventId), "a refused press changed the tournament").toBe("draft");
  // The step bar, drawn open at desktop width: Rounds & formats holds and is the Now, with its words; Event details is not held for it.
  if (info.project.name !== "desktop") return;
  const bar = stepper(page);
  await expect(bar.locator('[aria-current="step"]')).toContainText("Rounds & formats");
  await expect(bar).toContainText("Round 1 has no course chosen.");
  await expect(bar.locator("li.ls-stop").filter({ hasText: "Event details" })).not.toHaveAttribute("data-state", "held");
});

walk("PC1-PC3, ruling 5: from the refused Publish to published in five presses, one screen more, no return; the guide says it", "walk", DESK, async ({ page, ctx, club, baseURL }) => {
  const pc = await pcEvent(club);
  await signIn(ctx, baseURL, club, pc.eventId);
  let presses = 0;
  const press = async (l: Locator) => {
    presses += 1;
    await l.click();
  };

  await test.step("the way out (1)", async () => {
    const reason = await (await onHome(page)).reason();
    const way = reason.getByRole("link", { name: WAY("Round 1") });
    await live(way);
    await press(way);
    await page.waitForURL(new RegExp(`/stages\\?.*round=${pc.stages[0]}`), { timeout: 30_000 });
  });

  const card = await openRound(page, pc.stages[0]);
  await test.step("Rounds & formats: the notice, the round's line under Course, the blank reads Not set", async () => {
    const main = page.locator("main");
    await expect(main).toContainText(NOTICE);
    await expect(main).toContainText(ONE("Round 1"));
    await expect(card.getByText(LINE("Round 1"), { exact: true }), "the round does not say it owes its course").toBeVisible();
    const box = courseBox(card);
    await expect(box, "Rounds & formats draws no Course control on the round").toBeVisible();
    await expect(box).toHaveValue("");
    await expect(box, "the blank names a course the tournament does not have").toHaveAttribute("placeholder", "Not set");
    for (const words of [NOTICE, ONE("Round 1"), LINE("Round 1")]) expect(words, "PC22").not.toMatch(/closed/i);
  });

  await test.step("Course opened (2), zz Ardmore chosen (3), the save's answer waited for", async () => {
    const box = courseBox(card);
    await live(box);
    await press(box);
    await expect(page.getByRole("option", { name: "Not set" }), "the blank row of the list").toBeVisible();
    const answered = venueSaved(page);
    await press(page.getByRole("option", { name: new RegExp(`^${pc.ardmore.name}`) }));
    await answered;
    await expect.poll(() => courseOfRound(pc.stages[0]), { timeout: 20_000, message: "the round's course was not stored" }).toBe(pc.ardmore.id);
    await expect(card.getByText(LINE("Round 1"), { exact: true }), "the line stayed with the course chosen").toHaveCount(0, { timeout: 20_000 });
  });

  await test.step("Publish to players on the strip (4), its confirm (5): published, never having left Rounds & formats", async () => {
    const strip = stepper(page).getByRole("button", { name: /Publish to players/ }).first();
    await expect(strip, "the strip offers no Publish once the course is chosen").toBeEnabled({ timeout: 30_000 });
    await press(strip);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    expect(new URL(page.url()).pathname, "a return to another screen").toBe("/stages");
    await press(dialog.getByRole("button", { name: "Publish to players" }));
    await expect.poll(() => statusOf(pc.eventId), { timeout: 20_000, message: "the press did not publish it" }).toBe("live");
    expect(presses, "the ruling's path is five presses").toBe(5);
  });

  await test.step("PC22: the guide holds the new sentence", async () => {
    await page.goto("/guide/steps");
    await expect(page.locator("main")).toContainText(GUIDE, { timeout: 30_000 });
  });
});

walk("PC4: zz Second Links chosen, the round's Tees come on the same round; Blue chosen in two presses more, on no other screen", "tees", DESK, async ({ page, ctx, club, baseURL }) => {
  const pc = await pcEvent(club);
  await signIn(ctx, baseURL, club, pc.eventId);
  await page.goto(`/stages?round=${pc.stages[0]}&bust=${Date.now()}`);
  const card = await openRound(page, pc.stages[0]);
  const box = courseBox(card);
  await live(box);
  await box.click();
  const answered = venueSaved(page);
  await page.getByRole("option", { name: new RegExp(`^${pc.second.name}`) }).click();
  await answered;
  await expect.poll(() => courseOfRound(pc.stages[0]), { timeout: 20_000 }).toBe(pc.second.id);

  const tees = page.locator(`#round-tees-${pc.stages[0]}`);
  await expect(tees, "the round does not ask for its tees at zz Second Links").toBeEnabled({ timeout: 30_000 });
  await expect(tees.locator("option")).toHaveText(["Not chosen yet", "White — 72.9 / 131", "Blue — 74.9 / 137"]);
  await expect(stepper(page), "the step bar does not name the round's tees").toContainText("Round 1 has no tees chosen.");
  await expect(card.getByText(LINE("Round 1"), { exact: true }), "the course line stayed with the course chosen").toHaveCount(0);
  // A native list: opened and chosen, two presses on a phone, one call here.
  await live(tees);
  await tees.selectOption(pc.blue);
  await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: pc.stages[0] }, select: { teeId: true } })).teeId, { timeout: 20_000 }).toBe(pc.blue);
  expect(new URL(page.url()).pathname, "another screen").toBe("/stages");
  await expect(stepper(page).getByRole("button", { name: /Publish to players/ }).first(), "publishing still waits with the tees chosen").toBeEnabled({ timeout: 30_000 });
});

walk("PC7: one course left on a tournament that keeps no set: the round's Course control is drawn, Not set, with its line", "one", DESK, async ({ page, ctx, club, baseURL }) => {
  const pc = await pcEvent(club, { onlySecond: true });
  await signIn(ctx, baseURL, club, pc.eventId);
  const reason = await (await onHome(page)).reason();
  await expect(reason).toContainText(ONE("Round 1"));
  await expect(reason, "Event details is sent a tees ask it cannot answer").not.toContainText("Choose the tees first");
  await page.goto(`/stages?round=${pc.stages[0]}&bust=${Date.now()}`);
  const card = await openRound(page, pc.stages[0]);
  await expect(courseBox(card), "with one course the ask could not be answered: no Course control").toBeVisible();
  await expect(courseBox(card)).toHaveAttribute("placeholder", "Not set");
  await expect(card.getByText(LINE("Round 1"), { exact: true })).toBeVisible();
  expect(await courseOfRound(pc.stages[0]), "the app named the course itself").toBeNull();
});

walk("PC20: her Publish dialog is open; a colleague puts Round 1's course back to none; her press is refused in the dialog, nothing published", "phone2", DESK, async ({ page, ctx, club, baseURL, info, errors }) => {
  const pc = await pcEvent(club);
  await prisma.stage.update({ where: { id: pc.stages[0] }, data: { courseId: pc.ardmore.id } });
  await signIn(ctx, baseURL, club, pc.eventId);
  const { press } = await onHome(page);
  await expect(press, "her Publish is not pressable with the course chosen").toBeEnabled({ timeout: 30_000 });
  await live(press);
  await press.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Publish to players" })).toBeVisible({ timeout: 15_000 });

  const other = await ctx.browser()!.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    await signIn(other, baseURL, club, pc.eventId);
    const colleague = await other.newPage();
    watchPageErrors(colleague, errors, "colleague");
    await colleague.goto(`/stages?round=${pc.stages[0]}&bust=${Date.now()}`);
    const card = await openRound(colleague, pc.stages[0]);
    const box = courseBox(card);
    await live(box);
    await box.click();
    const answered = venueSaved(colleague);
    // The blank row: "Not set" once built ("Same as the tournament" before), either way the course goes.
    await colleague.getByRole("option", { name: /^(Not set|Same as the tournament)$/ }).click();
    await answered;
    await expect.poll(() => courseOfRound(pc.stages[0]), { timeout: 20_000, message: "the colleague's press did not land" }).toBeNull();
  } finally {
    await other.close().catch(() => {});
  }

  await dialog.getByRole("button", { name: "Publish to players" }).click();
  const said = dialog.getByRole("alert");
  await expect(said, "her press was not refused in the dialog").toContainText(ONE("Round 1"), { timeout: 20_000 });
  await expect(said).toBeInViewport();
  expect(await statusOf(pc.eventId), "it was published").toBe("draft");
  expect(await prisma.stage.count({ where: { eventId: pc.eventId, teeSheetPublished: true } }), "a tee sheet was shown to players").toBe(0);
});

walk("PC15: published, a round added naming no course has its line; the step bar says nothing of it; Score entry opens", "late", DESK, async ({ page, ctx, club, baseURL }) => {
  const pc = await pcEvent(club, { rounds: 2, status: "live" });
  await prisma.event.update({ where: { id: pc.eventId }, data: { launchedAt: new Date() } });
  await prisma.stage.update({ where: { id: pc.stages[0] }, data: { courseId: pc.ardmore.id } });
  await signIn(ctx, baseURL, club, pc.eventId);
  await page.goto(`/stages?round=${pc.stages[1]}&bust=${Date.now()}`);
  const card = await openRound(page, pc.stages[1]);
  await expect(card.getByText(LINE("Round 2"), { exact: true }), "the added round does not say it owes its course").toBeVisible();
  await expect(stepper(page)).toBeVisible();
  await expect(stepper(page), "the step bar holds for it under the lock").not.toContainText("no course chosen");
  await expect(page.locator("main"), "the notice is for before publishing only").not.toContainText(NOTICE);
  const entry = await page.goto(`/entry?bust=${Date.now()}`);
  expect(entry?.status(), "Score entry did not open").toBe(200);
  await expect(page.locator("main h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("main"), "Score entry was refused for it").not.toContainText(ONE("Round 2"));
});

walk("PC21: nobody entered: the entries refusal first and the Now is Entries; the round's line still shows", "empty", DESK, async ({ page, ctx, club, baseURL }) => {
  const pc = await pcEvent(club, { players: 0 });
  await signIn(ctx, baseURL, club, pc.eventId);
  const reason = await (await onHome(page)).reason();
  await expect(reason).toContainText("Nobody is entered yet");
  await expect(reason).not.toContainText("has no course");
  await expect(stepper(page).locator('[aria-current="step"]')).toContainText("Entries");
  await page.goto(`/stages?round=${pc.stages[0]}&bust=${Date.now()}`);
  const card = await openRound(page, pc.stages[0]);
  await expect(card.getByText(LINE("Round 1"), { exact: true })).toBeVisible();
});

walk("PC2: from another tournament's Home, What's next names the job and its button opens the round", "next", DESK, async ({ page, ctx, club, baseURL }) => {
  const pc = await pcEvent(club);
  const day = addDays(dayIn(ZONE), 9);
  const open = await makeEvent(club, "Winter Fourball", { status: "draft", stages: [{ playedOn: day }], players: 4, event: { dates: "Soon", startOn: day, endOn: day } });
  await signIn(ctx, baseURL, club, open.event.id);
  await page.goto(`/dashboard?bust=${Date.now()}`);
  const next = page.getByRole("region", { name: "What's next" });
  await expect(next).toBeVisible({ timeout: 30_000 });
  const row = next.locator("[data-job]").filter({ hasText: `${club.mark} Autumn Medal` });
  await expect(row, "What's next has no line for the tournament owed its course").toHaveCount(1);
  await expect(row).toContainText(ONE("Round 1"));
  const button = row.getByRole("button", { name: new RegExp(`^${WAY("Round 1")}`) });
  await expect(button, "the line's button is not the way out").toBeVisible();
  await button.click();
  await page.waitForURL(new RegExp(`/stages\\?.*round=${pc.stages[0]}`), { timeout: 30_000 });
});

walk("PC24: the save's answer lost once: the screen never says the ask is answered until a reload shows it", "lost", DESK, async ({ page, ctx, club, baseURL }) => {
  const pc = await pcEvent(club);
  await signIn(ctx, baseURL, club, pc.eventId);
  let lose = true;
  await page.route((url) => url.pathname === "/stages", async (route) => {
    const body = route.request().method() === "POST" ? (route.request().postData() ?? "") : "";
    if (!lose || !body.includes(pc.ardmore.id)) return route.fallback();
    lose = false;
    await route.fetch(); // the club stores it, and its answer goes no further
    await route.abort("connectionfailed");
  });
  await page.goto(`/stages?round=${pc.stages[0]}&bust=${Date.now()}`);
  const card = await openRound(page, pc.stages[0]);
  const box = courseBox(card);
  await live(box);
  // The browser is told the answer is lost only after the club has stored the course. A look before that proves nothing, so the test
  // waits for the loss itself.
  const lost = page.waitForEvent("requestfailed", { predicate: (r) => r.method() === "POST" && new URL(r.url()).pathname === "/stages", timeout: 30_000 });
  await box.click();
  await page.getByRole("option", { name: new RegExp(`^${pc.ardmore.name}`) }).click();
  await lost;
  await expect.poll(() => courseOfRound(pc.stages[0]), { timeout: 20_000, message: "the club did not store it" }).toBe(pc.ardmore.id);
  expect(lose, "the save was never sent").toBe(false);
  // Its answer never came: the step bar and the round still say the course is owed, and nothing says it has one. Today the lost answer
  // may also take the rounds off the screen, which then says it did not load; the step bar above them stays, and still says it.
  const owed = card.getByText(LINE("Round 1"), { exact: true });
  const down = page.getByRole("heading", { name: "This screen didn’t load", exact: true });
  await expect(owed.or(down), "the screen called the ask answered with no answer").toBeVisible();
  await expect(stepper(page), "the step bar called the ask answered with no answer").toContainText("Round 1 has no course chosen.");
  await page.reload();
  const again = await openRound(page, pc.stages[0]);
  await expect(courseBox(again)).toHaveValue(pc.ardmore.name, { timeout: 20_000 });
  await expect(again.getByText(LINE("Round 1"), { exact: true }), "the reload still asks").toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(NOTICE);
});

walk("24o-6: published, a Stableford round added where the course has no stroke index is told at the press; Rounds & formats goes on saying it until the card is whole", "added", DESK, async ({ page, ctx, club, baseURL }) => {
  // A published GROSS medal at its own course, whose card has its pars and no stroke index: a gross round needs the pars alone.
  // Eighteen zeros, as the directory stores such a course: empty text is no card at all, for a gross round too (`lib/courses.ts`).
  const links = await prisma.course.create({
    data: { organizationId: club.orgId, name: `${club.mark} Links`, city: "", pars: JSON.stringify(CARD_PARS), yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: JSON.stringify(new Array(18).fill(0)) },
  });
  const day = addDays(dayIn(ZONE), 7);
  const { event, stages } = await makeEvent(club, "Spring Medal", {
    status: "live",
    stages: [{ playedOn: day, scoringBasis: "gross" }],
    players: 4,
    event: { dates: "Next week", startOn: day, endOn: day, moneyMode: "none", launchedAt: new Date(), courseId: links.id, course: links.name, customPars: "", customStrokeIndex: "" },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: links.id } });
  await signIn(ctx, baseURL, club, event.id);
  const main = page.locator("main");
  const missing = main.getByRole("button", { name: CARD_MISSING });
  /** A round's card on Rounds & formats: waited for after every load, so that "nothing here" is never asked of half a page. */
  const cardOf = (stageId: string) => page.locator(`[id="round-${stageId}"]`);

  await test.step("CONTROL: the gross medal alone is said nothing of", async () => {
    await page.goto(`/stages?bust=${Date.now()}`);
    await expect(cardOf(stages[0].id), "Rounds & formats has no card for Round 1").toBeVisible({ timeout: 30_000 });
    await expect(missing, "a gross round was said to be owed a stroke index").toHaveCount(0);
  });

  let added = "";
  await test.step("a Stableford round added by the screen's own press: added, and told at the press (ADDED 1)", async () => {
    const open = page.getByRole("button", { name: /^Add a round/ });
    await live(open);
    await open.click();
    await page.getByRole("button", { name: /^Stroke play round/ }).click();
    await page.getByLabel("Format for every round added").selectOption("Stableford");
    // The add's own answer, whole: the POST to Rounds & formats.
    const answered = venueSaved(page);
    await page.getByRole("button", { name: "Add stroke play round", exact: true }).click();
    await answered;
    await expect.poll(() => prisma.stage.count({ where: { eventId: event.id } }), { timeout: 30_000, message: "the round was not added" }).toBe(2);
    const round = await prisma.stage.findFirstOrThrow({ where: { eventId: event.id, position: 1 }, select: { id: true, format: true } });
    expect(round.format, "CONTROL: the round added is a Stableford").toBe("Stableford");
    added = round.id;
    const said = main.getByRole("status").filter({ hasText: "is added." });
    await expect(said, "the press that added the round said nothing of its card").toHaveText(ADDED(links.name), { timeout: 20_000 });
    // Not asked: whether it is in sight. The screen brings the new round's card to the top, and the builder sits under it.
    expect(await statusOf(event.id), "adding a round took the tournament down").toBe("live");
  });

  await test.step("Rounds & formats opened again: it goes on saying it (ADDED 4)", async () => {
    await page.goto(`/stages?bust=${Date.now()}`);
    await expect(cardOf(added), "Rounds & formats has no card for the round added").toBeVisible({ timeout: 30_000 });
    await expect(missing, "once published, Rounds & formats does not say the added round cannot take scores").toBeVisible({ timeout: 20_000 });
    await live(missing);
    await missing.click();
    await expect(page.getByRole("region", { name: "To sort out" })).toContainText(CANT_SCORE);
  });

  await test.step("the course given its stroke index: nothing is said any more", async () => {
    await prisma.course.update({ where: { id: links.id }, data: { strokeIndex: JSON.stringify(SI) } });
    await page.goto(`/stages?bust=${Date.now()}`);
    await expect(cardOf(added), "Rounds & formats has no card for the round added").toBeVisible({ timeout: 30_000 });
    await expect(missing, "the notice stayed with the card whole").toHaveCount(0);
  });
});
