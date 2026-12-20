import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { EventScreen } from "./console/event";
import { pressRadio } from "./press-radio";
import { makeCommitteeCorrection } from "./committee-correction";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre, gotoStages, openRound, type Club } from "./rounds-fixture";

/**
 * WHERE A MATCH IS PLAYED DECIDES WHICH HOLES ITS STROKES FALL ON (13 Dec 2026, H4).
 *
 * Four things the secretary does, each read back from the rows and from Score entry after a reload:
 *
 *   the round moves        a match with no course of its own goes with its round; one the secretary gave another course stays there
 *   the only venue         a net match is scored off the tournament's one venue, with no course chosen on the tournament
 *   a correction           "Change for this match" after the cards are in works the result again from those cards; once the
 *                          tournament is completed the same press is refused in words and nothing moves
 *   after the first card   the round's first card freezes everybody's handicap at the round's course; a match at another course
 *                          still gives the strokes of its own, and that course cannot then be taken off the tournament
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
 * The fourth has rated tees, and is worked beside it.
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
async function netMatches(club: Club, players: 2 | 4, event: Record<string, unknown>) {
  const made = await makeEvent(club, "Matchplay League", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "net" }],
    players,
    flights: 1,
    event: { format: "match", customPars: "", customStrokeIndex: "", ...event },
  });
  await prisma.stage.update({ where: { id: made.stages[0].id }, data: { scoreInput: "gross-cards", matchKeptBy: "cards" } });
  for (const [i, p] of made.players.entries()) {
    await prisma.player.update({ where: { id: p.id }, data: { name: PLAYERS[i][0], handicap: PLAYERS[i][1] } });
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
