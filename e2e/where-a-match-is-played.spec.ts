import { test, expect, closeAll, type Browser, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { EventScreen } from "./console/event";
import { pressRadio } from "./press-radio";
import { keepCardOf } from "./keep-on-play";
import { makeCommitteeCorrection } from "./committee-correction";
import { overflowing, pageSidewaysPx } from "./overflow";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre, gotoStages, openRound, type Club } from "./rounds-fixture";

/**
 * WHERE A MATCH IS PLAYED DECIDES WHICH HOLES ITS STROKES FALL ON (13 Dec 2026, H4).
 *
 * Seven things the secretary does, each read back from the rows and, but for the last, from Score entry after a reload:
 *
 *   the round moves        a match with no course of its own goes with its round; one the secretary gave another course stays there
 *   the only venue         a net match is scored off the tournament's one venue, with no course chosen on the tournament
 *   a correction           "Change for this match" after the cards are in works the result again from those cards; once the
 *                          tournament is completed the same press is refused in words and nothing moves
 *   after the first card   the round's first card freezes everybody's handicap at the round's course; a match at another course
 *                          still gives the strokes of its own, and that course cannot then be taken off the tournament
 *   a second course        players choose their course and a match has been scored at the only one ticked: another is ticked, the
 *                          scored match keeps its course, strokes and result, and a pair still to play may name either
 *   a corrected card       the course's stroke index is put right with scores in: left for later nothing moves, re-scored it does
 *   a long name            "Where was this played?" on a phone, 320 and 393 wide, with a course whose name is longer than the
 *                          screen: nothing slides sideways, the boxes for another set of tees are drawn only when asked for, and
 *                          "Use this course" stores the course and the set
 *
 * A PHONE OPENS A HOLE AT A TIME ("Hole by hole"), with the whole card one press away ("Full card"): there the par row is not
 * drawn until it is asked for. So the whole card is opened before it is read, as a person would (`openMatch`).
 *
 * The strokes, by hand. In the first three no course has rated tees, so each player plays off their index: zzAnn 6, zzBea 9, and Bea is
 * given three, on the holes of S.I. 1, 2 and 3. Every score is a five, so Bea wins those three holes and the rest are halved:
 *   home    S.I. 1-3 are holes 1, 2 and 3       3 up with 2 to play after the 16th, so 3&2
 *   away    S.I. 1-3 are holes 16, 17 and 18    level to the 15th, 2 up with 1 to play after the 17th, so 2&1
 *
 * WHAT IT CANNOT SEE: a casual round moved to another course. No screen of a casual round offers that press (`/stages` sends it
 * to Score entry), so it is held on rows in `casual-round-strokes-by-hand.audit.test.ts`.
 *
 * The fourth has rated tees, and is worked beside it. So are the two about a course changed after the scores are in, which run
 * at all three screen sizes.
 *
 * Memory: one light page a test. The service worker is blocked (a save it sends never meets the page's requests on WebKit).
 */

const WALKED = ["desktop", "phone"];
const markFor = (what: string, project: string) => `zz-wmp-${what}-${project}`;

/** Three cards that differ on most holes, in par and in stroke index. */
const CARD = {
  home: { name: "Rowan Hill", pars: [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4], si: [2, 1, 3, 10, 15, 5, 17, 9, 13, 8, 4, 12, 6, 16, 7, 18, 11, 14] },
  away: { name: "Craigmore Links", pars: [5, 3, 4, 4, 3, 5, 4, 4, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4], si: [18, 10, 12, 4, 16, 6, 14, 8, 13, 17, 9, 11, 5, 15, 7, 3, 1, 2] },
  third: { name: "Dunholm Heath", pars: [3, 4, 5, 3, 4, 4, 5, 4, 4, 5, 3, 4, 4, 4, 3, 4, 4, 5], si: [9, 4, 16, 12, 1, 7, 18, 3, 14, 6, 17, 2, 11, 8, 15, 5, 13, 10] },
} as const;
const FIVES = new Array(18).fill(5);
const bWins = (...holes: number[]) => Array.from({ length: 18 }, (_, i) => (holes.includes(i + 1) ? "B" : "H"));
const PLAYERS = [["zzAnn Moor", 6], ["zzBea Holt", 9], ["zzCat Reed", 6], ["zzDan Frost", 9]] as const;

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000, serviceWorkers: "block" });
test.beforeAll(async () => {
  await dropClub("zz-wmp-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

async function course(club: Club, which: keyof typeof CARD) {
  const { name, pars, si } = CARD[which];
  return prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${club.mark} ${name}`,
      city: "Invented Bay",
      pars: JSON.stringify(pars),
      yards: JSON.stringify(pars.map((p) => p * 95)),
      strokeIndex: JSON.stringify(si),
      source: "manual",
    },
  });
}

/** A live net round robin, kept on full cards: one match for every two players. */
async function netMatches(club: Club, players: 2 | 4 | 6, event: Record<string, unknown>, who: readonly (readonly [string, number])[] = PLAYERS) {
  const made = await makeEvent(club, "Matchplay League", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "net" }],
    players,
    flights: 1,
    event: { format: "match", customPars: "", customStrokeIndex: "", ...event },
  });
  await prisma.stage.update({ where: { id: made.stages[0].id }, data: { scoreInput: "gross-cards", matchKeptBy: "cards" } });
  for (const [i, p] of made.players.entries()) {
    await prisma.player.update({ where: { id: p.id }, data: { name: who[i][0], handicap: who[i][1] } });
  }
  const matches = [];
  for (let i = 0; i < players; i += 2) {
    matches.push(
      await prisma.match.create({
        data: {
          eventId: made.event.id,
          stageId: made.stages[0].id,
          groupId: made.flights[0].id,
          round: 1,
          playerAId: made.players[i].id,
          playerBId: made.players[i + 1].id,
          teamAId: "",
          teamBId: "",
          holes: JSON.stringify(new Array(18).fill(null)),
        },
      }),
    );
  }
  return { ...made, matches };
}

const row = (id: string) => prisma.match.findUniqueOrThrow({ where: { id }, select: { courseId: true, holes: true } });
const holesOf = async (id: string) => JSON.parse((await row(id)).holes) as (string | null)[];

/** Score entry, on one match of the round, with its card drawn. */
async function openMatch(page: Page, name: string) {
  await page.goto(`/entry?bust=${Date.now()}`);
  const inList = page.locator("button.match-row").filter({ hasText: name });
  await expect(inList, `Score entry does not list ${name}'s match`).toBeVisible({ timeout: 20_000 });
  await live(inList, `${name}'s match`);
  await inList.click();
  await expect(inList, `${name}'s match did not open`).toHaveAttribute("aria-current", "true");
  // A phone opens a hole at a time: the whole card, with its pars and stroke indexes, is the other of the two.
  const whole = page.getByRole("button", { name: "Full card", exact: true });
  await expect(whole, `${name}'s match offers no full card`).toBeVisible({ timeout: 20_000 });
  await centre(whole);
  await whole.click();
  await expect(whole).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("tr.sc-par").first().locator("td").first()).toBeVisible({ timeout: 20_000 });
}

/** The pars and the stroke indexes on the open match's card, hole by hole (the Out and In columns left out). */
async function cardOnScreen(page: Page) {
  const cells = async (r: ReturnType<Page["locator"]>) => {
    const t = await r.locator("td").allInnerTexts();
    return [...t.slice(1, 10), ...t.slice(11, 20)].map((c) => Number(c.trim()));
  };
  const refs = page.locator("table.sc").first().locator("tr.sc-ref");
  return { pars: await cells(refs.nth(0)), si: await cells(refs.nth(1)) };
}
const cardOf = (which: keyof typeof CARD) => ({ pars: [...CARD[which].pars], si: [...CARD[which].si] });

/** "Change for this match", and the course chosen by its name. `before` happens in another tab, with the list open. */
async function playedAt(page: Page, which: keyof typeof CARD, before?: () => Promise<unknown>) {
  const change = page.getByRole("button", { name: "Change for this match" });
  await centre(change);
  await live(change, "Change for this match");
  await change.click();
  // The match's own picker: the round's, where one is drawn, says "Not set".
  const picker = page.locator('input[role="combobox"][aria-label="Played at"]:not([placeholder="Not set"])');
  await expect(picker).toHaveCount(1);
  await centre(picker);
  await picker.click();
  await picker.fill(CARD[which].name);
  const option = page.getByRole("option", { name: new RegExp(CARD[which].name) }).first();
  await expect(option, `${CARD[which].name} is not offered`).toBeVisible();
  await before?.();
  await option.click();
}

test("the secretary moves the round to another course: its matches go with it, and one given its own course stays there", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("round", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const [home, away, third] = [await course(club, "home"), await course(club, "away"), await course(club, "third")];
    const { event, stages, matches } = await netMatches(club, 4, { course: home.name, courseId: home.id });
    await prisma.eventCourse.createMany({ data: [home, away, third].map((c) => ({ eventId: event.id, courseId: c.id })) });
    const [follows, stays] = matches;
    await signIn(context, baseURL!, club, event.id);

    await test.step("zzCat and zzDan played away: the secretary says so on their match", async () => {
      await openMatch(page, "zzCat");
      expect(await cardOnScreen(page), "the match does not start on the tournament's card").toEqual(cardOf("home"));
      await playedAt(page, "away");
      await expect.poll(async () => (await row(stays.id)).courseId, { message: "the match's course was not stored", timeout: 20_000 }).toBe(away.id);
    });

    await test.step("the round is moved to a third course on Rounds & formats", async () => {
      await gotoStages(page);
      const card = await openRound(page, stages[0].id);
      const picker = card.locator('input[role="combobox"][aria-label="Course"]');
      await expect(picker, "the round does not ask which course").toHaveCount(1);
      await centre(picker);
      await expect(picker).toBeEnabled();
      await live(picker, "the round's Course");
      await picker.click();
      await picker.fill(CARD.third.name);
      const option = card.getByRole("option", { name: new RegExp(CARD.third.name) }).first();
      await expect(option, "the third course is not offered").toBeVisible();
      await option.click();
      await expect
        .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id } })).courseId, { message: "the round's course was not stored", timeout: 20_000 })
        .toBe(third.id);
    });

    expect((await row(follows.id)).courseId, "a match following its round was given a course of its own").toBeNull();
    expect((await row(stays.id)).courseId, "the match the secretary placed was moved with the round").toBe(away.id);
    await openMatch(page, "zzAnn");
    expect(await cardOnScreen(page), "the match did not go with its round").toEqual(cardOf("third"));
    await openMatch(page, "zzCat");
    expect(await cardOnScreen(page), "the match played away lost its card").toEqual(cardOf("away"));
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a net match is scored off the tournament's one venue, with no course chosen on the tournament", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("venue", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const home = await course(club, "home");
    const { event, matches } = await netMatches(club, 2, { course: "" });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: home.id } });
    // Read from the fixture: one venue, and none chosen on the tournament or the round.
    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).courseId).toBeNull();
    await signIn(context, baseURL!, club, event.id);
    await openMatch(page, "zzAnn");
    expect(await cardOnScreen(page)).toEqual(cardOf("home"));

    await typeFives(page, "home", ["zzAnn Moor", "zzBea Holt"]);
    await expect.poll(() => holesOf(matches[0].id), { message: "the cards are in and the match has not its result", timeout: 30_000 }).toEqual(bWins(1, 2, 3));
    await openMatch(page, "zzAnn");
    await expect(page.getByText(/zzBea 3&2/).locator("visible=true").first(), "Score entry does not say who won").toBeVisible();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/** One set of rated tees on a course: Course Rating and Slope, and the card's own par. */
const rate = (courseId: string, which: keyof typeof CARD, courseRating: number, slopeRating: number) =>
  prisma.tee.create({ data: { courseId, name: "White", courseRating, slopeRating, par: CARD[which].pars.reduce((a, b) => a + b, 0), position: 0 } });

/** Both players' cards typed as they come off the course, a five on every hole, on the match that is open. */
async function typeFives(page: Page, which: keyof typeof CARD, who: string[]) {
  const box = (name: string, i: number) => page.getByLabel(`${name}, hole ${i + 1}, par ${CARD[which].pars[i]}`, { exact: true });
  await live(box(who[0], 0), "the first score box");
  for (const name of who) for (let i = 0; i < 18; i += 1) await box(name, i).fill("5");
}

/**
 * The strokes, by hand: index x Slope / 113 + (Course Rating - par), rounded, and the difference between the two.
 *   home, par 71, 70.3 / 124    6 is 5.88, so 6     9 is 9.18, so 9      three strokes, S.I. 1-3: holes 1, 2 and 3
 *   away, par 72, 73.6 / 138    6 is 8.93, so 9     9 is 12.59, so 13    four strokes, S.I. 1-4: holes 17, 18, 16 and 4
 * Ann and Bea's cards come in first and freeze the whole round at the home course. Counted from that, Dan would have three
 * strokes at the away course and lose the 4th.
 */
test("the round's first card is in: a match at another course still gives that course's strokes, and the course stays on the tournament", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("frozen", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const [home, away] = [await course(club, "home"), await course(club, "away")];
    await rate(home.id, "home", 70.3, 124);
    await rate(away.id, "away", 73.6, 138);
    const { event, stages, players, matches } = await netMatches(club, 4, { course: home.name, courseId: home.id });
    await prisma.eventCourse.createMany({ data: [home, away].map((c) => ({ eventId: event.id, courseId: c.id })) });
    const [atHome, atAway] = matches;
    await signIn(context, baseURL!, club, event.id);

    await test.step("zzCat and zzDan are to play at the away course: the secretary says so", async () => {
      await openMatch(page, "zzCat");
      await playedAt(page, "away");
      await expect.poll(async () => (await row(atAway.id)).courseId, { message: "the match's course was not stored", timeout: 20_000 }).toBe(away.id);
    });

    await test.step("zzAnn and zzBea's cards, at home, are the round's first: three strokes, and everybody is frozen", async () => {
      await openMatch(page, "zzAnn");
      await typeFives(page, "home", ["zzAnn Moor", "zzBea Holt"]);
      await expect.poll(() => holesOf(atHome.id), { message: "the home match has not its result", timeout: 30_000 }).toEqual(bWins(1, 2, 3));
      const dan = await prisma.roundHandicap.findFirstOrThrow({ where: { stageId: stages[0].id, playerId: players[3].id } });
      expect([dan.frozen, dan.frozenIndex], "zzDan, who has not played, is not frozen at the round's course").toEqual([9, 9]);
    });

    await test.step("zzCat and zzDan's cards, at the away course: four strokes, not three", async () => {
      await openMatch(page, "zzCat");
      expect(await cardOnScreen(page), "the match is not on the away card").toEqual(cardOf("away"));
      await typeFives(page, "away", ["zzCat Reed", "zzDan Frost"]);
      await expect.poll(() => holesOf(atAway.id), { message: "the away match is not worked from its own course", timeout: 30_000 }).toEqual(bWins(4, 16, 17, 18));
      await openMatch(page, "zzCat");
      await expect(page.getByText(/zzDan 3&1/).locator("visible=true").first(), "Score entry does not say who won").toBeVisible();
    });

    await test.step("one course alone on Event details: refused where it was pressed, and the match keeps the away course", async () => {
      const screen = new EventScreen(page);
      await screen.open();
      // Live, so the courses are in words until the committee opens the part that holds them.
      await makeCommitteeCorrection(page);
      await screen.ready();
      await expect(screen.row("course")).toContainText(away.name, { timeout: 30_000 });
      const courses = await screen.change("courses");
      await expect(courses.getByRole("checkbox", { name: away.name })).toBeChecked();
      await pressRadio(courses.getByRole("radio", { name: /^One course/ }));
      await screen.save("courses").click();
      await expect(screen.refusal(), "the refusal was not said over the Save").toContainText(`was played at ${away.name}`, { timeout: 30_000 });
      await expect(screen.row("course"), "the line reads what was refused").toContainText(away.name);
      expect((await row(atAway.id)).courseId, "the match lost the course it was played at").toBe(away.id);
      expect(await prisma.eventCourse.count({ where: { eventId: event.id } })).toBe(2);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the secretary corrects where a match was played after its cards are in: the result is worked again, and a completed tournament refuses", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("again", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const [home, away] = [await course(club, "home"), await course(club, "away")];
    const { event, matches } = await netMatches(club, 2, { course: home.name, courseId: home.id });
    await prisma.eventCourse.createMany({ data: [home, away].map((c) => ({ eventId: event.id, courseId: c.id })) });
    const match = matches[0];
    // Both cards in, and the result they give on the home card.
    await prisma.matchScorecard.createMany({
      data: ["A", "B"].map((slot) => ({ eventId: event.id, matchId: match.id, slot, strokes: JSON.stringify(FIVES) })),
    });
    await prisma.match.update({ where: { id: match.id }, data: { holes: JSON.stringify(bWins(1, 2, 3)) } });
    await signIn(context, baseURL!, club, event.id);

    await test.step("it was played away: the result moves from 3&2 to 2&1, here and in the rows", async () => {
      await openMatch(page, "zzAnn");
      await expect(page.getByText(/zzBea 3&2/).locator("visible=true").first()).toBeVisible();
      await playedAt(page, "away");
      await expect(page.getByText("The result was worked out again from the two cards.", { exact: false }), "the secretary is not told the result was worked again").toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/zzBea 2&1/).locator("visible=true").first(), "the screen still shows the old result").toBeVisible();
      expect((await row(match.id)).courseId).toBe(away.id);
      expect(await holesOf(match.id)).toEqual(bWins(16, 17, 18));
      await openMatch(page, "zzAnn");
      expect(await cardOnScreen(page), "the card is not the away course's").toEqual(cardOf("away"));
      await expect(page.getByText(/zzBea 2&1/).locator("visible=true").first(), "the new result did not survive a reload").toBeVisible();
    });

    await test.step("the tournament is completed in another tab: the same press is refused in words, and nothing moves", async () => {
      await playedAt(page, "home", () => prisma.event.update({ where: { id: event.id }, data: { status: "completed", completedAt: new Date() } }));
      await expect(page.getByText(/to change where a match was played\./), "a completed tournament did not refuse in words").toBeVisible({ timeout: 20_000 });
      expect((await row(match.id)).courseId, "a completed tournament's match was moved").toBe(away.id);
      expect(await holesOf(match.id), "a completed tournament's result was worked again").toEqual(bWins(16, 17, 18));
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * THE COURSE IS CHANGED AFTER THE SCORES ARE IN (19 Dec 2026). Two walks, at all three screen sizes.
 *
 * Every pair is an index of 20.6 against 10.0. Rule 6.1a and the WHS course handicap: index x Slope / 113 + (Course Rating - par),
 * a singles match at 100%, rounded once, and the higher is given the difference.
 *   home, par 71, 70.1 / 125    20.6 is 22.788 - 0.9 = 21.888, so 22     10.0 is 11.062 - 0.9 = 10.162, so 10     12 strokes
 *   away, par 72, 72.9 / 131    20.6 is 23.881 + 0.9 = 24.781, so 25     10.0 is 11.593 + 0.9 = 12.493, so 12     13 strokes
 *   no course at all            the bare indexes, 21 and 10                                                       11 strokes
 *
 * The one receiving takes 5 on every hole and the other 4, so a hole with a stroke is halved and one without is lost.
 *   12 at home      none on S.I. 13-18: holes 5, 7, 9, 14, 16 and 18. Four down after the 14th, the 15th halved: 4&3.
 *   13              the 9th (S.I. 13) is halved too: four down after the 16th, 4&2.
 *   11              the 12th (S.I. 12) is lost too: five down after the 14th, 5&4.
 *   home corrected  the S.I. of holes 14 and 17 the other way round, 11 and 16. Still 12, now none on 5, 7, 9, 16, 17 and 18.
 *                   Three down after the 15th, four down after the 16th: 4&2.
 */
const PAIRS = [["zzAnn Moor", 20.6], ["zzBea Holt", 10], ["zzCat Reed", 20.6], ["zzDan Frost", 10], ["zzEve Lamb", 20.6], ["zzFay Nunn", 10]] as const;
const CORRECTED_SI = CARD.home.si.map((s, i) => (i === 13 ? 11 : i === 16 ? 16 : s));

/** The club's Courses list on Event set-up, where a course is ticked for the tournament and its card is corrected. */
async function coursesOnEvent(page: Page): Promise<Locator> {
  await page.goto(`/event?bust=${Date.now()}`);
  const card = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Courses$/ }) }).first();
  await expect(card, "Event set-up has no list of courses").toBeVisible({ timeout: 20_000 });
  return card;
}

/** One match on Score entry, from a fresh load: the course and its card, the strokes given, and the result if it has one. */
async function matchReads(page: Page, name: string, which: keyof typeof CARD, strokes: number, result?: RegExp, si: readonly number[] = CARD[which].si) {
  await openMatch(page, name);
  expect(await cardOnScreen(page), `${name}'s match is not on the ${which} card`).toEqual({ pars: [...CARD[which].pars], si: [...si] });
  await expect(page.getByText(CARD[which].name).locator("visible=true").first(), `${name}'s match does not name its course`).toBeVisible();
  await expect(page.getByTitle(new RegExp(` receives ${strokes} shots over the round$`)).first(), `${name}'s match does not give ${strokes} strokes`).toBeVisible();
  if (result) await expect(page.getByText(result).locator("visible=true").first(), `${name}'s match does not read ${result}`).toBeVisible();
}

/** A match with no course yet, opened on Score entry: it asks where it was played. */
async function askedWherePlayed(page: Page, name: string) {
  await page.goto(`/entry?bust=${Date.now()}`);
  const inList = page.locator("button.match-row").filter({ hasText: name });
  await expect(inList, `Score entry does not list ${name}'s match`).toBeVisible({ timeout: 20_000 });
  await live(inList, `${name}'s match`);
  await inList.click();
  await expect(inList, `${name}'s match did not open`).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("Where was this played?"), `${name}'s match, still to play, is not asked where`).toBeVisible({ timeout: 20_000 });
}

/** The question answered: the secretary presses one of the club's courses, then "Use this course". */
async function saysWherePlayed(page: Page, name: string, which: keyof typeof CARD) {
  await askedWherePlayed(page, name);
  const choice = page.getByRole("button", { name: new RegExp(CARD[which].name) });
  await centre(choice);
  await choice.click();
  const use = page.getByRole("button", { name: "Use this course" });
  await expect(use).toBeEnabled();
  await centre(use);
  await use.click();
}

/** The player on their own phone, with the round's code: one hole scored on a card they have begun. */
async function bogeysOnPhone(browser: Browser, baseURL: string, use: { viewport?: { width: number; height: number } | null; userAgent?: string }, at: { code: string; matchId: string; name: string; hole: number }, errors: string[]) {
  const { code, matchId, name, hole } = at;
  const phone = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: use.viewport ?? { width: 393, height: 851 },
    userAgent: use.userAgent,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  try {
    const page = await phone.newPage();
    watchPageErrors(page, errors, "player");
    await page.goto("/play");
    await expect(page.getByLabel("Your code"), "/play has not drawn its code box").toBeEnabled({ timeout: 20_000 });
    await page.getByLabel("Your code").fill(code);
    await page.getByRole("button", { name: "Continue" }).click();
    await keepCardOf(page, name);
    const mark = page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
    await expect(mark, "the player's card never opened").toBeVisible({ timeout: 30_000 });
    await live(mark, `hole ${hole} on the player's card`);
    await mark.click();
    await expect(page.getByLabel(`Strokes on hole ${hole}`)).toBeVisible({ timeout: 10_000 });
    const bogey = page.getByRole("button", { name: /Bogey$/ });
    await expect(bogey).toBeEnabled();
    await bogey.click();
    // Read back from the rows before the phone is put away: closing it would end a save still on its way.
    await expect
      .poll(async () => JSON.parse((await prisma.matchScorecard.findUniqueOrThrow({ where: { matchId_slot: { matchId, slot: "A" } } })).strokes)[hole - 1], {
        message: `the player's hole ${hole} did not land`,
        timeout: 20_000,
      })
      .toBe(5);
  } finally {
    await closeAll(phone);
  }
}

test("players choose their course, one is ticked and a match is scored there: a second course ticked leaves it as it was, and a pair still to play may name either", async ({ page, context, browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("choose", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const [home, away] = [await course(club, "home"), await course(club, "away")];
    await rate(home.id, "home", 70.1, 125);
    await rate(away.id, "away", 72.9, 131);
    const { event, stages, matches } = await netMatches(
      club,
      6,
      { course: "", courseMode: "open", playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during" },
      PAIRS,
    );
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: home.id } });
    const letters = "ABCDEFGHJKMNPQRTWXYZ2346789";
    const code = "ZZ" + Array.from({ length: 6 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
    await prisma.stage.update({ where: { id: stages[0].id }, data: { accessCode: code, lineupPublished: true } });
    const [scored, second, third] = matches;
    // The match is walked in from the 15th: Bea's card is in, and Ann has the 15th to write down.
    await prisma.matchScorecard.createMany({
      data: [
        { eventId: event.id, matchId: scored.id, slot: "A", strokes: JSON.stringify(new Array(18).fill(null).map((_, i) => (i < 14 ? 5 : null))) },
        { eventId: event.id, matchId: scored.id, slot: "B", strokes: JSON.stringify(new Array(18).fill(null).map((_, i) => (i < 15 ? 4 : null))) },
      ],
    });
    const fourAndThree = bWins(5, 7, 9, 14).map((h, i) => (i < 15 ? h : null));

    await test.step("zzAnn writes down the 15th on her phone: twelve strokes at the one course ticked, beaten 4&3", async () => {
      await bogeysOnPhone(browser, baseURL!, testInfo.project.use, { code, matchId: scored.id, name: "zzAnn Moor", hole: 15 }, errors);
      await expect.poll(() => holesOf(scored.id), { message: "the match has not the result its cards give at the home course", timeout: 30_000 }).toEqual(fourAndThree);
      // Nobody said where it was played, so ticking another course is what could lose it.
      expect((await row(scored.id)).courseId, "the match already names a course, and this walk proves nothing").toBeNull();
    });

    await signIn(context, baseURL!, club, event.id);
    await test.step("the secretary ticks the second course on Event set-up", async () => {
      const courses = await coursesOnEvent(page);
      const tick = courses.getByRole("checkbox", { name: `Use ${away.name}`, exact: true });
      await expect(courses.getByRole("checkbox", { name: `Use ${home.name}`, exact: true })).toBeChecked();
      await expect(tick).not.toBeChecked();
      await centre(tick);
      await live(tick, "the second course's tick");
      await tick.click();
      await expect
        .poll(async () => (await prisma.eventCourse.findMany({ where: { eventId: event.id } })).map((c) => c.courseId).sort(), { message: "the second course was not stored", timeout: 20_000 })
        .toEqual([home.id, away.id].sort());
      await expect(tick).toBeChecked();
    });

    await test.step("the match already scored keeps its course, its twelve strokes and its 4&3", async () => {
      await matchReads(page, "zzAnn", "home", 12, /zzBea 4&3(?!\d)/);
      expect(await row(scored.id), "the scored match does not keep the course it was played at").toEqual({ courseId: home.id, holes: JSON.stringify(fourAndThree) });
      expect([(await row(second.id)).courseId, (await row(third.id)).courseId], "a pair still to play was given a course nobody named").toEqual([null, null]);
    });

    await test.step("a pair still to play is asked where, and says the second course: thirteen strokes", async () => {
      await saysWherePlayed(page, "zzCat", "away");
      await expect.poll(async () => (await row(second.id)).courseId, { message: "the second course was not stored on the match", timeout: 20_000 }).toBe(away.id);
      await matchReads(page, "zzCat", "away", 13);
    });

    await test.step("the last pair says the first course: twelve", async () => {
      await saysWherePlayed(page, "zzEve", "home");
      await expect.poll(async () => (await row(third.id)).courseId, { message: "the first course was not stored on the match", timeout: 20_000 }).toBe(home.id);
      await matchReads(page, "zzEve", "home", 12);
    });

    await test.step("and the scored match is still as it was", async () => {
      await matchReads(page, "zzAnn", "home", 12, /zzBea 4&3(?!\d)/);
      expect(await row(scored.id)).toEqual({ courseId: home.id, holes: JSON.stringify(fourAndThree) });
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * There is no "Decide later" button: the way to leave the question is its Cancel, which also leaves the card uncorrected. So the
 * question is found again by correcting the card again, and that is what is walked.
 */
test("a course's card is corrected with scores in: left for later nothing moves and the question comes back, and Re-score works the result again", async ({ page, context, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("recard", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const home = await course(club, "home");
    await rate(home.id, "home", 70.1, 125);
    // The course was left for later when the tournament was made: none is chosen on it, and one is ticked.
    const { event, stages, matches } = await netMatches(club, 2, { course: "" }, PAIRS);
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: home.id } });
    const match = matches[0];
    await prisma.matchScorecard.createMany({
      data: [
        { eventId: event.id, matchId: match.id, slot: "A", strokes: JSON.stringify(new Array(18).fill(5).map((s, i) => (i < 17 ? s : null))) },
        { eventId: event.id, matchId: match.id, slot: "B", strokes: JSON.stringify(new Array(18).fill(4)) },
      ],
    });
    /** Everything a correction could move: the course's card, the result, both players' cards and what each was frozen at. */
    const held = async () => ({
      si: JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: home.id } })).strokeIndex) as number[],
      holes: await holesOf(match.id),
      cards: (await prisma.matchScorecard.findMany({ where: { matchId: match.id }, orderBy: { slot: "asc" } })).map((c) => JSON.parse(c.strokes) as number[]),
      frozen: (await prisma.roundHandicap.findMany({ where: { stageId: stages[0].id }, orderBy: { frozen: "desc" } })).map((h) => h.frozen),
    });
    await signIn(context, baseURL!, club, event.id);

    await test.step("the secretary types the last hole of zzAnn's card: twelve strokes, beaten 4&3", async () => {
      await openMatch(page, "zzAnn");
      const last = page.getByLabel(`zzAnn Moor, hole 18, par ${CARD.home.pars[17]}`, { exact: true });
      await live(last, "the last score box");
      await last.fill("5");
      await expect.poll(() => holesOf(match.id), { message: "the cards are in and the match has not its result", timeout: 30_000 }).toEqual(bWins(5, 7, 9, 14, 16, 18));
      await matchReads(page, "zzAnn", "home", 12, /zzBea 4&3(?!\d)/);
    });
    const before = await held();
    expect(before).toEqual({ si: [...CARD.home.si], holes: bWins(5, 7, 9, 14, 16, 18), cards: [FIVES, new Array(18).fill(4)], frozen: [22, 10] });

    /** The card opened and corrected: holes 14 and 17 the other way round, then Save, which asks about the scores already in. */
    const correct = async () => {
      const courses = await coursesOnEvent(page);
      const edit = courses.locator("tbody tr").filter({ hasText: home.name }).first().getByRole("button", { name: "Edit" });
      await centre(edit);
      await live(edit, "the course's Edit");
      await edit.click();
      const index = (hole: number) => courses.getByLabel(`Stroke index, hole ${hole}`, { exact: true });
      await expect(index(14), "the card does not open as it is stored").toHaveValue("16");
      await expect(index(17)).toHaveValue("11");
      await index(14).fill("11");
      await index(17).fill("16");
      await courses.getByRole("button", { name: "Save course" }).click();
      const question = courses.getByRole("button", { name: "Re-score them on the new card" });
      await expect(question, "a card with scores on it is changed without asking").toBeVisible({ timeout: 20_000 });
      await expect(courses, "the question does not name the tournament").toContainText(`changing them re-scores ${event.name}`);
      expect(await held(), "something moved before anybody answered").toEqual(before);
      return { courses, question };
    };

    await test.step("left for later: the card, the result, the strokes and both cards are as they were", async () => {
      const { courses, question } = await correct();
      await courses.getByRole("button", { name: "Cancel", exact: true }).first().click();
      await expect(question, "the question did not close").toHaveCount(0);
      await matchReads(page, "zzAnn", "home", 12, /zzBea 4&3(?!\d)/);
      expect(await held(), "leaving the question moved something").toEqual(before);
    });

    await test.step("the question is found again, and Re-score is pressed: 4&2, still twelve strokes, and it says it is saved", async () => {
      const { courses, question } = await correct();
      await question.click();
      await expect(courses.getByText(`${home.name} saved to the`), "the secretary is told nothing").toBeVisible({ timeout: 30_000 });
      expect(await held(), "the result is not the one the corrected card gives, or the players' cards moved").toEqual({
        ...before,
        si: CORRECTED_SI,
        holes: bWins(5, 7, 9, 16, 17, 18),
      });
      await matchReads(page, "zzAnn", "home", 12, /zzBea 4&2(?!\d)/, CORRECTED_SI);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * Both widths are set here, so one screen size runs it. Two matches still to play: the first is answered at 320, the second at
 * 393. The width is read with the club's courses offered, with the long one chosen, and with the boxes for another set open.
 */
test("where was this played, on a phone: a long course name does not widen the page, and the tee boxes are drawn only for another set", async ({ page, context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "a phone's question, asked here at 320 and at 393 wide");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("wide", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const [home, away] = [await course(club, "home"), await course(club, "away")];
    await rate(home.id, "home", 70.1, 125);
    const white = await rate(away.id, "away", 72.9, 131);
    const longName = `${mark} Craigmore Links and Invented Bay Golf and Country Club, the Old Championship Course by the Northern Shore`;
    await prisma.course.update({ where: { id: away.id }, data: { name: longName } });
    const { event, matches } = await netMatches(club, 4, { course: "", courseMode: "open" }, PAIRS);
    await prisma.eventCourse.createMany({ data: [home, away].map((c) => ({ eventId: event.id, courseId: c.id })) });
    await signIn(context, baseURL!, club, event.id);

    for (const { width, height, name, match } of [
      { width: 320, height: 568, name: "zzAnn", match: matches[0] },
      { width: 393, height: 851, name: "zzCat", match: matches[1] },
    ]) {
      await test.step(`${width} wide: ${name}'s match is given the long-named course`, async () => {
        const fits = async (when: string) => {
          const over = await pageSidewaysPx(page);
          expect(over, `${width} wide, ${when}: the page slides sideways by ${over}px. Past the edge: ${JSON.stringify((await overflowing(page)).slice(0, 3))}`).toBeLessThanOrEqual(0);
        };
        await page.setViewportSize({ width, height });
        await askedWherePlayed(page, name);
        const question = page.locator(".card").filter({ has: page.getByLabel("Golf course", { exact: true }) }).last();
        const offered = question.getByRole("button", { name: longName });
        await expect(offered, "the long-named course is not offered").toBeVisible();
        await fits("with the courses offered");

        await centre(offered);
        await offered.click();
        await expect(question.getByText(`saved card for ${longName}`), "the question does not say whose card it uses").toBeVisible();
        const set = question.getByLabel("This course’s tees");
        await expect(set, "the course's own set is not the one chosen").toHaveValue(white.id);
        const boxes = ["Tees", "Rating", "Slope"].map((label) => question.getByLabel(label, { exact: true }));
        for (const box of boxes) await expect(box, "a box for another set is drawn under a set already chosen").toHaveCount(0);
        await fits("with the long name chosen");

        await set.selectOption({ label: "Another set — enter it below" });
        for (const box of boxes) await expect(box, "another set is asked for and a box is missing").toBeVisible();
        await fits("with the boxes for another set");
        await boxes[0].fill("Red");
        await set.selectOption({ label: "White" });
        await expect(set).toHaveValue(white.id);
        for (const box of boxes) await expect(box, "the boxes stay once the course's own set is chosen again").toHaveCount(0);

        const use = question.getByRole("button", { name: "Use this course" });
        await expect(use).toBeEnabled();
        await centre(use);
        await use.click();
        await expect
          .poll(() => prisma.match.findUniqueOrThrow({ where: { id: match.id }, select: { courseId: true, teeId: true } }), { message: "the course and its set were not stored on the match", timeout: 20_000 })
          .toEqual({ courseId: away.id, teeId: white.id });
        await expect(question, "the match is still asked where it was played").toHaveCount(0);
      });
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
