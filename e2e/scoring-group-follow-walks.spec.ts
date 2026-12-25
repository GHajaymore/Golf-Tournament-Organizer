import type { Page, TestInfo } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import * as rf from "./rounds-fixture";
import { textContentsOf } from "./firefox-two-worlds"; // a Firefox 159 workaround; tripwire at Playwright 1.66

/**
 * THE TWO WALKS OWED ON THE SCORING GROUP (QA's gate of 19 Dec 2026, case D), as the secretary.
 *
 *   1. a course's card is corrected after a match on it was CONFIRMED: the match is worked again and waits to be confirmed again,
 *      and the tournament that is already completed is named, its result left as it was
 *   2. a tournament whose course was left for later ("Decide later") is given its one venue on Event set-up: Score entry gives
 *      each player the strokes of that course, though the course's first set of tees has no rating
 *
 * What other specs hold already, and this does not repeat: the strokes and the result of a match worked again, and the question
 * left unanswered (`where-a-match-is-played.spec.ts`); "Decide later" pressed on Create, which leaves no course on the tournament
 * (`create-an-event-in-the-new-look.spec.ts`) and is where walk 2 starts.
 *
 * Every figure below is worked by hand beside its fixture. Each walk has its own club for its own screen size, invented names,
 * dropped in the finally. Desktop and phone: Score entry opens a whole card on one and a hole at a time on the other.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

test.beforeEach(({}, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "Score entry has two shapes, a desktop's and a phone's");
  test.setTimeout(240_000);
});

/** A club of the test's own, gone afterwards whatever happened. Its events go first: they point at its courses' tees. */
async function withClub(testInfo: TestInfo, what: string, page: Page, walk: (club: rf.Club) => Promise<void>) {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-followwalks-${what}-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  try {
    await walk(club);
  } finally {
    await rf.prisma.event.deleteMany({ where: { organizationId: club.orgId } });
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

/** Press, and wait for the save's WHOLE answer: the app's own POST is listened for before the press and read to its end after. */
async function answered(page: Page, press: () => Promise<unknown>) {
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 30_000 });
  await press();
  await (await answer).finished();
}

/** Rowan Hill, a par of 71. Holes 14 and 17 have stroke indexes 16 and 11; the correction turns the two round. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [2, 1, 3, 10, 15, 5, 17, 9, 13, 8, 4, 12, 6, 16, 7, 18, 11, 14];

/** The club's course, its White rated 70.1 / 125. With `unratedFirst` a Gold set nobody has rated stands before it. */
async function rowanHill(club: rf.Club, unratedFirst: boolean) {
  const course = await rf.prisma.course.create({
    data: {
      organizationId: club.orgId, name: `${club.mark} Rowan Hill`, city: "Invented Bay", source: "manual",
      pars: JSON.stringify(PARS), yards: JSON.stringify(PARS.map((p) => p * 95)), strokeIndex: JSON.stringify(SI),
    },
  });
  if (unratedFirst) await rf.prisma.tee.create({ data: { courseId: course.id, name: "Gold", gender: "any", position: 0 } });
  await rf.prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", position: unratedFirst ? 1 : 0, courseRating: 70.1, slopeRating: 125, par: 71 } });
  return course;
}

/** The club's courses on Event set-up, from a fresh load. */
async function coursesOnEvent(page: Page) {
  await page.goto(`/event?bust=${Date.now()}`);
  const card = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Courses$/ }) }).first();
  await expect(card, "Event set-up has no list of courses").toBeVisible({ timeout: 20_000 });
  return card;
}

/** The whole card, where a phone opens a hole at a time. */
async function wholeCard(page: Page) {
  const whole = page.getByRole("button", { name: "Full card", exact: true });
  await expect(whole, "Score entry offers no full card").toBeVisible({ timeout: 20_000 });
  await rf.centre(whole);
  await live(whole, "Full card");
  await whole.click();
  await expect(whole).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("tr.sc-par").first().locator("td").first()).toBeVisible({ timeout: 20_000 });
}

/** One player's match on Score entry, from a fresh load, with its whole card drawn. */
async function openMatch(page: Page, name: string) {
  await page.goto(`/entry?bust=${Date.now()}`);
  const inList = page.locator("button.match-row").filter({ hasText: name });
  await expect(inList, `Score entry does not list ${name}'s match`).toBeVisible({ timeout: 20_000 });
  await live(inList, `${name}'s match`);
  await inList.click();
  await expect(inList, `${name}'s match did not open`).toHaveAttribute("aria-current", "true");
  await wholeCard(page);
}

const bWins = (...holes: number[]) => Array.from({ length: 18 }, (_, i) => (holes.includes(i + 1) ? "B" : "H"));
/** What a match holds: its holes, how it stands with the committee, and who confirmed it. */
async function held(id: string) {
  const m = await rf.prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, scoreStatus: true, confirmedBy: true } });
  return { holes: JSON.parse(m.holes) as (string | null)[], status: m.scoreStatus, by: m.confirmedBy };
}

/** A net round robin of one match kept on full cards, zzAnn Moor (20.6) v zzBea Holt (10.0), on the course given. */
async function oneMatch(club: rf.Club, name: string, course: { id: string; name: string }) {
  const { event, stages, players, flights } = await rf.makeEvent(club, name, {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "net" }],
    players: 2,
    flights: 1,
    event: { format: "match", customPars: "", customStrokeIndex: "", course: course.name, courseId: course.id },
  });
  await rf.prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await rf.prisma.stage.update({ where: { id: stages[0].id }, data: { scoreInput: "gross-cards", matchKeptBy: "cards", handicapAllowance: 100 } });
  for (const [i, [who, handicap]] of ([["zzAnn Moor", 20.6], ["zzBea Holt", 10]] as const).entries()) {
    await rf.prisma.player.update({ where: { id: players[i].id }, data: { name: who, handicap } });
  }
  const match = await rf.prisma.match.create({
    data: {
      eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1, playerAId: players[0].id, playerBId: players[1].id, teamAId: "", teamBId: "",
      holes: JSON.stringify(new Array(18).fill(null)),
    },
  });
  return { event, match };
}

const addCards = (eventId: string, matchId: string, ann: (number | null)[]) =>
  rf.prisma.matchScorecard.createMany({
    data: [
      { eventId, matchId, slot: "A", strokes: JSON.stringify(ann) },
      { eventId, matchId, slot: "B", strokes: JSON.stringify(new Array(18).fill(4)) },
    ],
  });

/**
 * 1. By hand (Rules of Handicapping 6.1a: Index x Slope / 113 + Course Rating - par, rounded once, the whole difference given):
 *
 *   zzAnn  20.6 x 125 / 113 = 22.79, less 0.9 = 21.89, 22        zzBea  10.0 x 125 / 113 = 11.06, less 0.9 = 10.16, 10
 *
 * zzAnn has twelve strokes, on stroke indexes 1 to 12. She takes five at every hole and zzBea four, so a hole with a stroke is
 * halved and the six without are zzBea's: indexes 13 to 18 are holes 9, 18, 5, 14, 7 and 16. Four up with three to play at the
 * 15th (holes 5, 7, 9 and 14): 4&3. Corrected, hole 14 has index 11 and hole 17 index 16, so 14 is halved and 17 is zzBea's:
 * three up after the 15th, four up after the 16th: 4&2.
 */
const OLD_CARD = bWins(5, 7, 9, 14, 16, 18);
const NEW_CARD = bWins(5, 7, 9, 16, 17, 18);

test("a card is corrected after its match was confirmed: the match waits to be confirmed again, and the completed tournament is named and left", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "recard", page, async (club) => {
    const home = await rowanHill(club, false);
    const { event, match } = await oneMatch(club, "Summer League", home);
    await addCards(event.id, match.id, Array.from({ length: 18 }, (_, i) => (i < 17 ? 5 : null)));
    // Last winter's, finished on the same course and the same card: its result is its own.
    const winter = await oneMatch(club, "Winter League", home);
    await addCards(winter.event.id, winter.match.id, new Array(18).fill(5));
    await rf.prisma.match.update({ where: { id: winter.match.id }, data: { holes: JSON.stringify(OLD_CARD), scoreStatus: "confirmed", confirmedBy: "Rowan Secretary" } });
    await rf.prisma.event.update({ where: { id: winter.event.id }, data: { status: "completed", completedAt: new Date() } });
    await rf.signIn(context, baseURL!, club, event.id);
    // The open card's own mark: the list of matches beside it may carry one too.
    const tag = (label: string) => page.locator("main .tag", { hasText: label }).last();
    const confirm = page.getByRole("button", { name: "Confirm result", exact: true });

    await test.step("the last hole is typed, and the secretary confirms the 4&3", async () => {
      await openMatch(page, "zzAnn");
      const last = page.getByLabel(`zzAnn Moor, hole 18, par ${PARS[17]}`, { exact: true });
      await live(last, "the last score box");
      await last.fill("5");
      await expect.poll(async () => (await held(match.id)).holes, { message: "the cards are in and the match has not its result", timeout: 30_000 }).toEqual(OLD_CARD);
      await openMatch(page, "zzAnn");
      await expect(page.getByText(/zzBea 4&3(?!\d)/).locator("visible=true").first(), "Score entry does not read 4&3").toBeVisible();
      await rf.centre(confirm);
      await answered(page, () => confirm.click());
      await expect(tag("Confirmed"), "the match does not read Confirmed").toBeVisible({ timeout: 20_000 });
      await expect.poll(() => held(match.id), { message: "the confirmation was not stored", timeout: 20_000 }).toEqual({ holes: OLD_CARD, status: "confirmed", by: "Rowan Secretary" });
    });

    await test.step("the course's card is corrected and Re-score is pressed: the completed tournament is named", async () => {
      const courses = await coursesOnEvent(page);
      const edit = courses.locator("tbody tr").filter({ hasText: home.name }).first().getByRole("button", { name: "Edit" });
      await rf.centre(edit);
      await live(edit, "the course's Edit");
      await edit.click();
      const index = (hole: number) => courses.getByLabel(`Stroke index, hole ${hole}`, { exact: true });
      await expect(index(14), "the card does not open as it is stored").toHaveValue("16");
      await expect(index(17)).toHaveValue("11");
      await index(14).fill("11");
      await index(17).fill("16");
      await courses.getByRole("button", { name: "Save course" }).click();
      const rescore = courses.getByRole("button", { name: "Re-score them on the new card" });
      await expect(rescore, "a card with scores on it is changed without asking").toBeVisible({ timeout: 20_000 });
      await expect(courses, "the secretary is not told that the completed tournament stays as it was, and how to change it").toContainText(
        `${winter.event.name} is completed, so its results, prizes, side games and season points stay as they are, on the card it was played on. If that card was wrong on the day, reopen the tournament first.`,
      );
      await rescore.click();
      const said = courses.getByText(`${home.name} saved to the`);
      await expect(said, "the secretary is told nothing").toBeVisible({ timeout: 30_000 });
      await expect(said, "the completed tournament is not named as left alone").toContainText(`Nothing changed in ${winter.event.name}: it is completed.`);
    });

    await test.step("the live match is 4&2, nobody has confirmed that, and Score entry asks for it", async () => {
      expect(await held(match.id), "the confirmation of 4&3 was carried over to 4&2, or the match was not worked again").toEqual({ holes: NEW_CARD, status: "pending", by: "" });
      await openMatch(page, "zzAnn");
      await expect(page.getByText(/zzBea 4&2(?!\d)/).locator("visible=true").first(), "Score entry does not read 4&2").toBeVisible();
      await expect(tag("Pending confirmation"), "the new result does not read as waiting").toBeVisible({ timeout: 20_000 });
      await rf.centre(confirm);
      await answered(page, () => confirm.click());
      await expect(tag("Confirmed")).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => held(match.id), { message: "the new result could not be confirmed", timeout: 20_000 }).toEqual({ holes: NEW_CARD, status: "confirmed", by: "Rowan Secretary" });
    });

    expect(await held(winter.match.id), "the completed tournament's result moved").toEqual({ holes: OLD_CARD, status: "confirmed", by: "Rowan Secretary" });
  });
});

/**
 * 2. By hand, off White (70.1 / 125, par 71):   zzAnn  20.6 is 22, as above        zzCat  15.0 x 125 / 113 = 16.59, less 0.9 = 15.69, 16
 *
 * Off Gold, which has no rating, each plays off the bare index: 21 and 15. On the card, 22 is a stroke on every hole and a second
 * on stroke indexes 1 to 4, which are holes 2, 1, 3 and 11. With 21 the 11th has one.
 */
test("a course left for later, then one venue ticked: Score entry gives the strokes of that course, its first set of tees unrated", async ({ page, context, baseURL }, testInfo) => {
  await withClub(testInfo, "later", page, async (club) => {
    const home = await rowanHill(club, true);
    const { event, stages, players } = await rf.makeEvent(club, "Midweek Medal", {
      status: "live",
      stages: [{ scoringBasis: "net" }],
      players: 2,
      event: { course: "", customPars: "", customStrokeIndex: "" },
    });
    await rf.prisma.stage.update({ where: { id: stages[0].id }, data: { handicapAllowance: 100 } });
    for (const [i, [name, handicap]] of ([["zzAnn Moor", 20.6], ["zzCat Reed", 15]] as const).entries()) {
      await rf.prisma.player.update({ where: { id: players[i].id }, data: { name, handicap } });
    }
    await rf.signIn(context, baseURL!, club, event.id);

    await test.step("the secretary ticks the one course on Event set-up", async () => {
      const courses = await coursesOnEvent(page);
      const tick = courses.getByRole("checkbox", { name: `Use ${home.name}`, exact: true });
      await expect(tick).toBeVisible({ timeout: 20_000 });
      await expect(tick, "the course is already the tournament's, and this walk proves nothing").not.toBeChecked();
      await rf.centre(tick);
      await live(tick, "the course's tick");
      await answered(page, () => tick.click());
      await expect
        .poll(async () => (await rf.prisma.eventCourse.findMany({ where: { eventId: event.id } })).map((c) => c.courseId), { message: "the course was not stored", timeout: 20_000 })
        .toEqual([home.id]);
    });
    // What the walk is about: one venue, and no course named on the tournament or its round.
    expect((await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).courseId, "the tournament now names a course, and this walk proves nothing").toBeNull();
    expect((await rf.prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id } })).courseId).toBeNull();

    await test.step("Score entry's list of players: 22 and 16", async () => {
      await page.goto(`/entry?round=${stages[0].id}&bust=${Date.now()}`);
      const picker = page.locator(`[id="${stages[0].id}-entry-player"]`);
      await expect(picker, "Score entry draws no list of the players").toBeVisible({ timeout: 30_000 });
      const options = (await textContentsOf(picker.locator("option"))).map((t) => t.trim()).sort();
      expect(options, "the players are not given the strokes of the rated White").toEqual(["zzAnn Moor (Index 20.6 · plays off 22)", "zzCat Reed (Index 15.0 · plays off 16)"]);
      await live(picker, "the list of players");
      await picker.selectOption(players[0].id);
    });

    await test.step("zzAnn's card: a stroke on every hole, and a second on the 1st, 2nd, 3rd and 11th", async () => {
      await wholeCard(page);
      const scores = page.locator("table.sc").first().locator("tbody tr").last();
      const shots = async () => {
        const cells: number[] = [];
        for (let i = 0, n = await scores.locator("td").count(); i < n; i++) {
          const shot = scores.locator("td").nth(i).locator("[data-shots]");
          cells.push((await shot.count()) ? Number((await shot.first().getAttribute("data-shots")) ?? 0) : 0);
        }
        // Label, nine holes, Out, nine holes, In, Total.
        return [...cells.slice(1, 10), ...cells.slice(11, 20)];
      };
      await expect
        .poll(shots, { message: "the card does not give the 22 strokes of the rated White", timeout: 20_000 })
        .toEqual([2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 1]);
    });
  });
});
