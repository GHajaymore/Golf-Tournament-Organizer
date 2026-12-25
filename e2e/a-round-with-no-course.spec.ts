import { test, expect, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { expectFitsAt320, overflowing, pageSidewaysPx } from "./overflow";
import { statusCard } from "./end-early";
import { CORRECTION_REASON, keepFixtureCorrectionsOpen, openCorrectionFor } from "./committee-correction";
import { clubZoneFor } from "./club-zone";
import { keepCardOf } from "./keep-on-play";
import { EventScreen } from "./console/event";
import { ScoreEntryPage } from "./console/scoreEntry";
import { CARD_PARS, NAMES, centre, dayIn, dropClub, makeClub, makeEvent, memberSession, openRound, prisma, returnCard, signIn, signInWith, type Club } from "./rounds-fixture";

/**
 * A ROUND NOBODY CHOSE A COURSE FOR, as the secretary meets it (the golf ruling, 19 Dec 2026). The tournament has two courses.
 *
 *   before a score   Score entry says why scores cannot go in, and draws no card. One press leads to the round; she chooses its
 *                    course there; Score entry then takes a score.
 *   after a score    Home says the strokes may be wrong. FOUR PRESSES, TWO SCREENS: Choose the course, the course and tees, See what
 *                    changes, Yes. Nothing is written before Yes. A player who was given other strokes is then told on his card.
 *   on a phone       a player in by the Round Code types three holes before the course is chosen: refused in words, kept on the phone,
 *                    none on the club's card. She chooses the course, and the same three go in with nothing pressed on the phone.
 *   a closed round   no course on the tournament at all, and Round 2 is closed gross singles with a birdie pot: the choice for Round 1
 *                    is refused and names what to untick. She unticks it on Score entry, under its course prompt, and the choice goes in.
 *                    That prompt fits a screen 320 wide with a long course name on it, its boxes folded and open, and Round 2's line takes a press.
 *                    So does Round 2's own screen once it has a course: "Gross scoring" ran past the edge there, and its line could not be pressed.
 *   a typed card     her typing box is still open when another desk saves a card, Round 1 is scored on it and closed: her card is refused in the
 *                    words of the ruling of 20 Dec 2026 and the stored one stays. Then those words are followed, each press as a person makes it:
 *                    untick, a correction, clear Round 1, a correction, choose the course. She ends at that course with no scores.
 *   one round kept   Round 1 is scored at the tournament's own course and Round 2 is to play. On a screen 320 wide she chooses another course on
 *                    Event details: one press, and the same line says Round 1 stays and Round 2 has moved (the ruling of 20 Dec 2026, row 40).
 *   120 players      on a screen 320 wide, all in a flight with tees of its own, at a course whose name is longer than the screen: the
 *                    question names every one of them, nothing runs past the edge (its "Yes, use <course>" included), both its buttons
 *                    can still be pressed, and Not now leaves the strokes and the round as they were.
 *
 * BY HAND (Rules of Handicapping 6.1a), White 72.1 / 128 on a par of 71: index x 128 / 113 + 1.1, rounded once.
 *   6.0  7.896  8      9.4  11.748  12      12.8  15.599  16      16.2  19.450  19
 * Scored with no course they had their bare index: 6, 9, 13 and 16.
 *
 * Fixture: one club per test and screen size, marked `zz-nocourse-`, invented names, `@example.invalid`, dropped in a `finally`.
 * Service workers blocked. Memory: at most two contexts, about 250 MB. WHAT IT CANNOT SEE: the other doors a score comes through, a
 * match worked again, a phone closed and opened again in between, the way from the refusal to Score entry (she goes there by address),
 * and every refusal (`a-round-with-no-course-is-not-scored.audit.test.ts`, `a-round-scored-with-no-course-is-put-right.audit.test.ts`).
 */
const ZONE = clubZoneFor(undefined);
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const PAR = CARD_PARS.reduce((a, b) => a + b, 0);
const BARE = [6, 9, 13, 16];
const AT_WHITE = [8, 12, 16, 19];

const markFor = (what: string, info: TestInfo) => `zz-nocourse-${what}-${info.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;

async function courseWith(club: Club, name: string, courseRating: number, slopeRating: number) {
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId, name: `${club.mark} ${name}`, city: "", pars: JSON.stringify(CARD_PARS),
      yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: JSON.stringify(SI),
    },
  });
  await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating, slopeRating, par: PAR } });
  return course;
}

/** A live net medal of one round today, on two courses, with neither chosen and no card typed on the tournament. */
async function medalOnTwoCourses(mark: string) {
  const club = await makeClub(mark);
  const day = dayIn(ZONE);
  const ardmore = await courseWith(club, "Ardmore", 72.1, 128);
  const brae = await courseWith(club, "Brae", 69.4, 117);
  const { event, stages, players } = await makeEvent(club, "Two Course Medal", {
    status: "live",
    stages: [{ playedOn: day }],
    players: 4,
    event: { dates: "Today", startOn: day, endOn: day, moneyMode: "none", customPars: "", customStrokeIndex: "" },
  });
  for (const c of [ardmore, brae]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: c.id } });
  await prisma.stage.update({ where: { id: stages[0].id }, data: { handicapAllowance: 100 } });
  return { club, ardmore, brae, eventId: event.id, stageId: stages[0].id, players };
}

/** Round 1 as it was scored before its course was asked for: every card in, and each player's strokes his bare index. */
async function scoredOnBareIndexes(t: Awaited<ReturnType<typeof medalOnTwoCourses>>) {
  for (const [i, p] of t.players.entries()) {
    await returnCard(t.eventId, t.stageId, p.id);
    await prisma.roundHandicap.create({
      data: {
        eventId: t.eventId, stageId: t.stageId, playerId: p.id, frozen: BARE[i], frozenExact: p.handicap, frozenParStrokes: 0, frozenPar: 0,
        frozenIndex: p.handicap, frozenAt: new Date(),
      },
    });
  }
}
/** A field of 120, every one scored on a bare index and in one flight that plays White: the longest the question gets. */
async function aFieldOf120(t: Awaited<ReturnType<typeof medalOnTwoCourses>>) {
  await scoredOnBareIndexes(t);
  const { eventId, stageId } = t;
  const white = await prisma.tee.findFirstOrThrow({ where: { courseId: t.ardmore.id }, select: { id: true } });
  const flight = await prisma.group.create({ data: { eventId, name: "Flight A", position: 0, teeId: white.id } });
  await prisma.event.update({ where: { id: eventId }, data: { teePolicy: "flight" } });
  await prisma.player.createMany({
    data: Array.from({ length: 116 }, (_, i) => ({
      eventId, name: `Zz Golfer ${i + 5}`, email: `${t.club.mark}-q${i + 5}@example.invalid`, handicap: 10, seed: i + 5, status: "confirmed",
    })),
  });
  await prisma.player.updateMany({ where: { eventId }, data: { groupId: flight.id } });
  const more = await prisma.player.findMany({ where: { eventId, id: { notIn: t.players.map((p) => p.id) } }, select: { id: true } });
  await prisma.scorecard.createMany({
    data: more.map((p) => ({ eventId, stageId, playerId: p.id, strokes: JSON.stringify(CARD_PARS.map((s) => s + 1)), status: "entered" })),
  });
  await prisma.roundHandicap.createMany({
    data: more.map((p) => ({ eventId, stageId, playerId: p.id, frozen: 10, frozenExact: 10, frozenParStrokes: 0, frozenPar: 0, frozenIndex: 10, frozenAt: new Date() })),
  });
}
const strokesNow = async (t: Awaited<ReturnType<typeof medalOnTwoCourses>>) => {
  const rows = await prisma.roundHandicap.findMany({ where: { stageId: t.stageId }, select: { playerId: true, frozen: true } });
  return t.players.map((p) => rows.find((r) => r.playerId === p.id)?.frozen);
};

/** Round 2 of the same day: one gross singles match, played and closed, with $5 each in its birdie pot. */
async function closedSinglesToo(t: Awaited<ReturnType<typeof medalOnTwoCourses>>): Promise<string> {
  const eventId = t.eventId;
  const [a, b] = t.players;
  const { id: stageId } = await prisma.stage.create({
    data: {
      eventId, position: 1, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", handicapAllowance: 100,
      playedOn: dayIn(ZONE), closedAt: new Date(),
    },
  });
  const flight = await prisma.group.create({ data: { eventId, name: "Flight A", position: 0 } });
  const match = await prisma.match.create({
    data: { eventId, stageId, groupId: flight.id, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(new Array<string>(18).fill("A")) },
  });
  for (const [slot, strokes] of [["A", CARD_PARS], ["B", CARD_PARS.map((p) => p + 1)]] as const) {
    await prisma.matchScorecard.create({ data: { eventId, matchId: match.id, slot, strokes: JSON.stringify(strokes) } });
  }
  await prisma.sideGame.create({
    data: { eventId, stageId, kind: "birdies", buyInCents: 500, entrants: { create: [{ playerId: a.id }, { playerId: b.id }] } },
  });
  return stageId;
}

/** She opens the round on Rounds & formats and chooses its course there. */
async function chooseRoundsCourse(page: Page, t: { stageId: string; ardmore: { id: string; name: string } }) {
  const card = await openRound(page, t.stageId);
  const picker = card.locator('input[role="combobox"][aria-label="Course"]');
  await expect(picker, "the round does not ask which course").toHaveCount(1);
  await centre(picker);
  await expect(picker).toBeEnabled();
  await live(picker, "the round's Course");
  await picker.click();
  await picker.fill(t.ardmore.name);
  const option = card.getByRole("option", { name: new RegExp(t.ardmore.name) }).first();
  await expect(option, "the course is not offered").toBeVisible();
  await option.click();
  await expect
    .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { courseId: true } })).courseId, {
      timeout: 20_000,
      message: "the round's course was not stored",
    })
    .toBe(t.ardmore.id);
}

const contextFor = (browser: Browser, baseURL: string | undefined, info: TestInfo) =>
  browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });

/** Where hole 1's score is typed: the hole view's box on a phone, the full card's box on a wide screen. */
const holeOneBox = (page: Page): Locator =>
  page
    .getByLabel("Strokes on hole 1", { exact: true })
    .or(page.getByLabel(`Hole 1, par ${CARD_PARS[0]}`, { exact: true }))
    .first();

/** Nothing on the page runs past its right edge, and the page does not scroll sideways (the screen is 320 wide). */
const nothingPastTheEdge = async (page: Page, when: string) => {
  expect(await overflowing(page), `${when}: something runs past the edge at 320px`).toEqual([]);
  expect(await pageSidewaysPx(page), `${when}: the page scrolls sideways at 320px`).toBeLessThanOrEqual(0);
};

test.describe.configure({ timeout: 180_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("Score entry says a round has no course, and the press beside it leads to choosing one", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("first", testInfo);
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const t = await medalOnTwoCourses(mark);
    ctx = await contextFor(browser, baseURL, testInfo);
    await signIn(ctx, baseURL!, t.club, t.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const owed = page.getByText("Round 1 has no course yet, so scores can't go in. Choose its course on Rounds & formats first.");

    await test.step("no card is drawn, and the reason is", async () => {
      await page.goto(`/entry?bust=${Date.now()}`);
      await expect(owed, "Score entry does not say the round has no course").toBeVisible({ timeout: 30_000 });
      await expect(holeOneBox(page), "a card was drawn that no score can be kept on").toHaveCount(0);
    });

    await test.step("the press beside it opens the round; she chooses its course", async () => {
      const way = page.getByRole("link", { name: "Choose Round 1's course" });
      await live(way);
      await way.click();
      await page.waitForURL(new RegExp(`/stages\\?.*round=${t.stageId}`), { timeout: 30_000 });
      await chooseRoundsCourse(page, t);
    });

    await test.step("Score entry takes a score now", async () => {
      await page.goto(`/entry?bust=${Date.now()}`);
      const box = holeOneBox(page);
      await expect(box, "there is still no card to score on").toBeVisible({ timeout: 30_000 });
      await expect(owed, "the round has its course and is still said to have none").toHaveCount(0);
      await live(box);
      await box.fill(String(CARD_PARS[0] + 1));
      await page.getByRole("button", { name: /^Save scorecard/ }).click();
      await expect
        .poll(async () => (await prisma.scorecard.findMany({ where: { stageId: t.stageId }, select: { strokes: true } })).map((c) => JSON.parse(c.strokes)[0]), {
          timeout: 20_000,
          message: "the score was not kept",
        })
        .toEqual([CARD_PARS[0] + 1]);
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

test("a round scored with no course is put right from Home in four presses, and the player is told on his card", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("after", testInfo);
  const errors: string[] = [];
  const open: BrowserContext[] = [];
  try {
    const t = await medalOnTwoCourses(mark);
    await scoredOnBareIndexes(t);
    const ctx = await contextFor(browser, baseURL, testInfo);
    open.push(ctx);
    await signIn(ctx, baseURL!, t.club, t.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const wrong = "Round 1 was scored with no course chosen, so its handicap strokes may be wrong. Choose the course it was played on.";
    const ask = page.getByRole("region", { name: "The course Round 1 was played on" });

    await test.step("press 1: Home says it, and leads to where it is chosen", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      const needs = page.getByRole("region", { name: "Needs you now" });
      await expect(needs.getByText(wrong), "Home does not say the round's strokes may be wrong").toBeVisible({ timeout: 30_000 });
      const way = needs.getByRole("link", { name: "Choose the course" });
      await live(way);
      await way.click();
      await page.waitForURL(/\/stages/, { timeout: 30_000 });
      await expect(ask, "the press leads to a screen with nothing to choose").toBeInViewport({ timeout: 30_000 });
      await expect(ask.getByText(wrong)).toBeVisible();
    });

    await test.step("presses 2 and 3: the course with its tees, and what it changes, with nothing written", async () => {
      const which = ask.getByLabel("Course and tees Round 1 was played from");
      await live(which);
      await which.selectOption({ label: `${t.ardmore.name}, White tees` });
      await ask.getByRole("button", { name: "See what changes" }).click();
      await expect(ask.getByText(`Was Round 1 played at ${t.ardmore.name}, White tees?`), "nothing was asked").toBeVisible({ timeout: 20_000 });
      const list = ask.getByText(`4 players' strokes change: ${NAMES[0]} ${BARE[0]}, now ${AT_WHITE[0]}.`);
      await expect(list, "the question does not say whose strokes change").toBeVisible();
      await list.click();
      await expect(ask.getByRole("listitem")).toHaveText(NAMES.slice(0, 4).map((name, i) => `${name} ${BARE[i]}, now ${AT_WHITE[i]}`));
      expect(await strokesNow(t), "strokes were changed before anybody said yes").toEqual(BARE);
    });

    await test.step("press 4: yes, and the strokes are the ones she was shown", async () => {
      await ask.getByRole("button", { name: `Yes, use ${t.ardmore.name}` }).click();
      await expect(page.getByText(`Round 1 is now scored at ${t.ardmore.name}, White tees. 4 players' strokes changed.`), "nothing says it is done").toBeVisible({ timeout: 20_000 });
      await expect(ask, "the round is still asked for its course").toHaveCount(0, { timeout: 20_000 });
      expect(await strokesNow(t)).toEqual(AT_WHITE);
      const cards = await prisma.scorecard.findMany({ where: { stageId: t.stageId }, select: { strokes: true } });
      expect(new Set(cards.map((c) => c.strokes)), "a score was changed").toEqual(new Set([JSON.stringify(CARD_PARS.map((p) => p + 1))]));
    });

    await test.step("Home has nothing left to say about it", async () => {
      await page.goto(`/dashboard?bust=${Date.now()}`);
      await expect(statusCard(page).locator(".tag").first(), "Home has not drawn").toHaveText(/\S/, { timeout: 30_000 });
      await expect(page.getByText(wrong), "Home still says the course is owed").toHaveCount(0);
    });

    await test.step("a player opens his card and is told his strokes were worked out again", async () => {
      const his = await contextFor(browser, baseURL, testInfo);
      open.push(his);
      await signInWith(his, baseURL!, (await memberSession(t.eventId, t.players[0].email, t.players[0].name)).session, t.eventId);
      const card = await his.newPage();
      watchPageErrors(card, errors, "player");
      await card.goto(`/me/card?round=${t.stageId}&bust=${Date.now()}`);
      await expect(
        card.getByText(`has now chosen the course for Round 1, so your handicap strokes were worked out again: ${AT_WHITE[0]}, not ${BARE[0]}.`),
        "his strokes moved and his card does not say so",
      ).toBeVisible({ timeout: 30_000 });
    });
    expect(errors).toEqual([]);
  } finally {
    for (const c of open) await c.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

test("with 120 players on a screen 320 wide both answers can be pressed, and Not now leaves the strokes as they were", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("field", testInfo);
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const t = await medalOnTwoCourses(mark);
    // A club's name as long as they run, and the answer "Yes, use <course>" carries it: about 100 characters at 13.5px, twice the
    // width of a 320 screen on every browser. With "<mark> Ardmore" it fitted Chromium by a few pixels and failed Firefox (nightly, 23 Dec).
    const course = `${mark} Royal Upper Hollinsmere Golf & Country Club – Championship Course`;
    await prisma.course.update({ where: { id: t.ardmore.id }, data: { name: course } });
    await aFieldOf120(t);
    const asItStands = async () => ({
      round: await prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { courseId: true, teeId: true } }),
      strokes: await prisma.roundHandicap.findMany({ where: { stageId: t.stageId }, orderBy: { playerId: "asc" } }),
    });
    const before = await asItStands();
    expect(before.strokes, "fixture: 120 players scored with no course").toHaveLength(120);
    ctx = await browser.newContext({
      ...testInfo.project.use, viewport: { width: 320, height: 640 }, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] },
    });
    await signIn(ctx, baseURL!, t.club, t.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const ask = page.getByRole("region", { name: "The course Round 1 was played on" });
    const which = ask.getByLabel("Course and tees Round 1 was played from");
    const yes = ask.getByRole("button", { name: `Yes, use ${course}` });
    const notNow = ask.getByRole("button", { name: "Not now", exact: true });

    await test.step("the question names every player whose flight decides the tees", async () => {
      await page.goto(`/stages?bust=${Date.now()}`);
      await live(which);
      await which.selectOption({ label: `${course}, White tees` });
      await ask.getByRole("button", { name: "See what changes" }).click();
      const strokes = ask.getByText("120 players' strokes change:");
      await expect(strokes, "nothing was asked").toBeVisible({ timeout: 30_000 });
      await strokes.click();
      await expect(ask.getByRole("listitem")).toHaveCount(120);
      const flights = ask.getByText("The flights for Round 1 were not kept, so today's flights decide the tees: White for ");
      await expect(flights).toContainText("If that is not where they played from, choose Not now.");
      for (const name of [NAMES[0], "Zz Golfer 5", "Zz Golfer 120"]) await expect(flights).toContainText(name);
    });

    await test.step("with the question open and its names unfolded, nothing runs past the edge", async () => {
      await expect(yes, "the answer is not drawn").toBeVisible();
      await nothingPastTheEdge(page, "the question open, 120 names unfolded");
    });

    await test.step("under all of it, both buttons come into view whole and take a press", async () => {
      for (const button of [yes, notNow]) {
        await button.scrollIntoViewIfNeeded();
        await expect(button).toBeInViewport({ ratio: 1 });
        // Everything a press does but the press: nothing may lie over the button.
        await button.click({ trial: true });
      }
    });

    await test.step("Not now: the question goes, and nothing was written", async () => {
      await notNow.click();
      await expect(which, "the question did not go").toBeVisible();
      await expect(yes).toHaveCount(0);
      expect(await asItStands()).toEqual(before);
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

test("a closed round of singles in the way is opened on Score entry, as the refusal says, and then the course goes in", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("closed", testInfo);
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const t = await medalOnTwoCourses(mark);
    // No course on the tournament at all: only then does choosing Round 1's give Round 2 a card too.
    await prisma.eventCourse.deleteMany({ where: { eventId: t.eventId } });
    await scoredOnBareIndexes(t);
    const two = await closedSinglesToo(t);
    const closedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: two }, select: { closedAt: true } })).closedAt;
    ctx = await contextFor(browser, baseURL, testInfo);
    await signIn(ctx, baseURL!, t.club, t.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const ask = page.getByRole("region", { name: "The course Round 1 was played on" });
    const which = ask.getByLabel("Course and tees Round 1 was played from");
    const screen = new ScoreEntryPage(page);

    await test.step("Rounds & formats says what is in the way, names the pot and what to untick, and offers no choice", async () => {
      await page.goto(`/stages?bust=${Date.now()}`);
      await expect(
        ask.getByText(
          "Round 2 is closed. Choosing Round 1's course would change Round 2's side-game money: Birdie pot. Untick “This round is finished” on Round 2 first.",
        ),
        "the refusal is not on the screen",
      ).toBeVisible({ timeout: 30_000 });
      await expect(which, "a choice is offered that would be refused").toHaveCount(0);
    });

    await test.step("Score entry asks for a course and still draws Round 2's tick, saying what unticking it does", async () => {
      await screen.open(two);
      await expect(page.getByText("Set up this course"), "fixture: Score entry has a course to score on").toBeVisible();
      await expect(screen.closeLine(), "the tick she was sent to is not on the screen").toContainText("Round 2 is closed");
      const section = await screen.openClose();
      await expect(screen.finishedTick(section)).toBeChecked();
      // A round robin can be ticked again (18 Dec 2026), so it is never told the tick goes, as an open knockout's does.
      await expect(section).toContainText("Closed. Untick it to correct a match — nothing is lost either way.");
      await screen.finishedTick(section).click();
      await expect.poll(closedAt, { timeout: 20_000, message: "Round 2 was not opened" }).toBeNull();
      // With no course to score on, this screen draws a round's tick only to open a closed one.
      await expect(screen.closeSection(), "the section stayed after the round was opened").toHaveCount(0, { timeout: 20_000 });
    });

    await test.step("she chooses the course, and the strokes are worked out", async () => {
      await page.goto(`/stages?bust=${Date.now()}`);
      await expect(which, "the choice is still refused").toBeVisible({ timeout: 30_000 });
      await live(which);
      await which.selectOption({ label: `${t.ardmore.name}, White tees` });
      await ask.getByRole("button", { name: "See what changes" }).click();
      await ask.getByRole("button", { name: `Yes, use ${t.ardmore.name}` }).click({ timeout: 20_000 });
      await expect(page.getByText(`Round 1 is now scored at ${t.ardmore.name}, White tees. 4 players' strokes changed.`), "nothing says it is done").toBeVisible({ timeout: 20_000 });
      expect(await strokesNow(t)).toEqual(AT_WHITE);
    });

    await test.step("with a course to score on, the match's own screen fits a phone 320 wide", async () => {
      await screen.open(two);
      const main = page.getByRole("main");
      await expectFitsAt320(page, main, "Score entry of an open round of gross singles", [
        main.getByText("Gross scoring — lowest strokes wins the hole"),
        screen.closeLine(),
      ]);
    });

    await test.step("Round 2 is open on Score entry, with the tick to close it again", async () => {
      await screen.open(two);
      await expect(screen.closeLine(), "an open round robin of singles is not headed for closing it").toContainText("Close Round 2");
      const section = await screen.openClose();
      await expect(screen.finishedTick(section), "nothing to close the round robin again with").toBeVisible();
      await expect(screen.finishedTick(section)).not.toBeChecked();
      expect(await closedAt(), "choosing Round 1's course closed Round 2").toBeNull();
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

test("Score entry's course prompt fits a screen 320 wide, its boxes folded and open, and the closed round's line takes a press", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("narrow", testInfo);
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const t = await medalOnTwoCourses(mark);
    await prisma.eventCourse.deleteMany({ where: { eventId: t.eventId } });
    // Longer than a phone is wide on every screen size this runs on, with a town after it.
    const longName = `${mark} Old Links at Upper Hollins Moss and Ardmore`;
    await prisma.course.update({ where: { id: t.ardmore.id }, data: { name: longName, city: "Lower Ardmoreshire" } });
    await scoredOnBareIndexes(t);
    const two = await closedSinglesToo(t);
    ctx = await browser.newContext({
      ...testInfo.project.use, viewport: { width: 320, height: 568 }, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] },
    });
    await signIn(ctx, baseURL!, t.club, t.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const screen = new ScoreEntryPage(page);
    const main = page.getByRole("main");
    const city = main.getByLabel("City", { exact: true });

    await test.step("with the card's boxes folded", async () => {
      await screen.open(two);
      await expect(main.getByText("Set up this course"), "fixture: Score entry has a course to score on").toBeVisible();
      await expectFitsAt320(page, main, "Score entry's course prompt", [
        main.getByRole("combobox", { name: "Search for a course by name or town" }),
        main.getByRole("button", { name: longName }),
        main.getByLabel("Course name", { exact: true }),
        city,
        main.getByLabel(/^Paste the card/),
        main.getByRole("button", { name: "Save course & start scoring" }),
        screen.closeLine(),
      ]);
    });

    await test.step("with the card's boxes open, and the ninth hole can be reached", async () => {
      await live(city);
      await main.getByText("Or type the card in by hand", { exact: true }).click();
      const ninth = main.getByLabel("Par, hole 9", { exact: true });
      await expect(ninth, "the boxes did not open").toBeVisible();
      await nothingPastTheEdge(page, "the card's boxes open");
      await ninth.scrollIntoViewIfNeeded();
      await expect(ninth, "the ninth hole's box cannot be reached").toBeInViewport({ ratio: 0.9 });
      await nothingPastTheEdge(page, "at the ninth hole");
    });

    await test.step("Round 2's line takes a press, and what it opens fits too", async () => {
      await expect(screen.closeLine()).toContainText("Round 2 is closed");
      const section = await screen.openClose();
      await expect(screen.finishedTick(section)).toBeChecked();
      await nothingPastTheEdge(page, "the closed round's section open");
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

test("a phone's card refused for want of a course is kept on it, and goes in by itself once the course is chosen", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("phone", testInfo);
  const errors: string[] = [];
  const open: BrowserContext[] = [];
  try {
    const t = await medalOnTwoCourses(mark);
    const letters = "ABCDEFGHJKMNPQRTWXYZ2346789";
    const code = "ZZ" + Array.from({ length: 6 }, () => letters[Math.floor(Math.random() * letters.length)]).join("");
    await prisma.event.update({ where: { id: t.eventId }, data: { playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during" } });
    await prisma.stage.update({ where: { id: t.stageId }, data: { accessCode: code } });
    const typed = [5, 6, 4];
    /** Holes 1 to 3 as the club holds them, or null with no card at all. */
    const clubHolds = async () => {
      const card = await prisma.scorecard.findFirst({ where: { stageId: t.stageId, playerId: t.players[0].id }, select: { strokes: true } });
      return card ? (JSON.parse(card.strokes) as (number | null)[]).slice(0, 3) : null;
    };

    const his = await contextFor(browser, baseURL, testInfo);
    open.push(his);
    const phone = await his.newPage();
    watchPageErrors(phone, errors, "the player's phone");
    const hole = (n: number) => phone.locator(".hole-nav-btn").nth(n - 1);
    const box = (n: number) => phone.getByLabel(`Strokes on hole ${n}`, { exact: true });

    await test.step("he is in by the Round Code and types three holes", async () => {
      await phone.goto("/play");
      await expect(phone.getByLabel("Your code"), "/play has not drawn its code box").toBeEnabled({ timeout: 20_000 });
      await phone.getByLabel("Your code").fill(code);
      await phone.getByRole("button", { name: "Continue" }).click();
      await keepCardOf(phone, NAMES[0]);
      await expect(box(1), "his card did not open").toBeEnabled({ timeout: 30_000 });
      for (const [i, strokes] of typed.entries()) {
        await hole(i + 1).click();
        await expect(box(i + 1)).toBeEnabled();
        await box(i + 1).fill(String(strokes));
        await expect(box(i + 1)).toHaveValue(String(strokes));
      }
    });

    await test.step("refused in words, kept on the phone, and no card at the club", async () => {
      const said = phone.getByRole("status").filter({ hasText: "no course has been chosen for Round 1" });
      await expect(said, "his phone does not say why the scores did not go in").toBeVisible({ timeout: 20_000 });
      await expect(said).toContainText("Your holes are kept on this phone");
      for (const n of [1, 2, 3]) await expect(hole(n), `hole ${n} does not read as not sent`).toHaveAttribute("data-sync", "refused", { timeout: 20_000 });
      expect(await clubHolds(), "a card was written on a round with no course").toBeNull();
    });

    await test.step("the secretary chooses the course", async () => {
      const hers = await contextFor(browser, baseURL, testInfo);
      open.push(hers);
      await signIn(hers, baseURL!, t.club, t.eventId);
      const page = await hers.newPage();
      watchPageErrors(page, errors, "secretary");
      await page.goto(`/stages?round=${t.stageId}&bust=${Date.now()}`);
      await chooseRoundsCourse(page, t);
    });

    await test.step("the same three holes go in, with nothing pressed on the phone", async () => {
      // The phone sends what it kept again every 15 seconds (`RETRY_EVERY_MS`).
      await expect.poll(clubHolds, { timeout: 45_000, message: "the scores kept on the phone never reached the club" }).toEqual(typed);
      await expect(phone.getByRole("status").filter({ hasText: "Sent — 3 of 18 holes in" }), "his phone does not say they are in").toBeVisible({ timeout: 20_000 });
      for (const [i, strokes] of typed.entries()) {
        await hole(i + 1).click();
        await expect(box(i + 1), `hole ${i + 1} changed on his phone`).toHaveValue(String(strokes));
      }
    });
    expect(errors).toEqual([]);
  } finally {
    for (const c of open) await c.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

/** Round 1 scored on a card typed on the tournament, then closed; the club has two courses and the tournament offers neither. */
async function scoredOnATypedCardAndClosed(t: Awaited<ReturnType<typeof medalOnTwoCourses>>) {
  await prisma.event.update({ where: { id: t.eventId }, data: { customPars: JSON.stringify(CARD_PARS), customStrokeIndex: JSON.stringify(SI) } });
  await scoredOnBareIndexes(t);
  await prisma.stage.update({ where: { id: t.stageId }, data: { closedAt: new Date() } });
}
const typedPars = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { customPars: true } })).customPars;

test("a card typed over the one a closed round was scored on is refused, and says the way out", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("typedcard", testInfo);
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const t = await medalOnTwoCourses(mark);
    await prisma.eventCourse.deleteMany({ where: { eventId: t.eventId } });
    ctx = await contextFor(browser, baseURL, testInfo);
    await signIn(ctx, baseURL!, t.club, t.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const save = page.getByRole("button", { name: /Save course & start scoring/ });

    await test.step("she types a card while there is none", async () => {
      await new ScoreEntryPage(page).open(t.stageId);
      await expect(page.getByText("Set up this course"), "fixture: Score entry has a course to score on").toBeVisible();
      await live(save, "Save course");
      // Her 2nd hole is a shot longer or shorter than the card the other desk is about to save.
      const hers = CARD_PARS.map((par, i) => (i === 1 ? (par === 5 ? 4 : par + 1) : par));
      await page.getByLabel(/^Paste the card/).fill(`${hers.join(" ")}\n${SI.join(" ")}`);
      await expect(page.getByText("Read 18 pars, 18 stroke indexes."), "fixture: her card was not read").toBeVisible();
    });

    await test.step("another desk saved a card, and Round 1 was scored on it and closed: hers is refused, and the stored one stays", async () => {
      await scoredOnATypedCardAndClosed(t);
      await centre(save);
      await save.click();
      await expect(
        page.getByText(
          "Somebody has already entered scores in Round 1, so your card was not saved. Those scores and their card have not changed. If that card is wrong, untick “This round is finished” on Round 1 first. Then clear Round 1's scores on Score entry and choose the right course in Event details. Clearing and choosing each need a committee correction, because the tournament is published.",
        ),
        "her card was not refused in the ruled words",
      ).toBeVisible({ timeout: 20_000 });
      expect(await typedPars(t.eventId), "her card took the place of the one Round 1 was scored on").toBe(JSON.stringify(CARD_PARS));
      expect(await prisma.scorecard.count({ where: { stageId: t.stageId } }), "a refused card took scores with it").toBe(4);
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

test("the way out of a wrong typed card can be pressed from the first step to the last", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("wayout", testInfo);
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const t = await medalOnTwoCourses(mark);
    await prisma.eventCourse.deleteMany({ where: { eventId: t.eventId } });
    await scoredOnATypedCardAndClosed(t);
    ctx = await contextFor(browser, baseURL, testInfo);
    await signIn(ctx, baseURL!, t.club, t.eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const entry = new ScoreEntryPage(page);
    const details = new EventScreen(page);
    const stage = () => prisma.stage.findUniqueOrThrow({ where: { id: t.stageId }, select: { closedAt: true } });
    const cards = () => prisma.scorecard.count({ where: { stageId: t.stageId } });
    /** The press beside what is locked, and its question answered. Pressed until the question is there: a press before React has it is lost. */
    const correct = async (press: Locator, opens: string) => {
      const dialog = page.getByRole("dialog", { name: "Make a committee correction" });
      await expect(async () => {
        if (!(await dialog.isVisible())) await press.click();
        await expect(dialog).toBeVisible({ timeout: 2000 });
      }, `no correction can be pressed for the ${opens}`).toPass({ timeout: 30_000 });
      await dialog.getByLabel("Why").fill(CORRECTION_REASON);
      await dialog.getByRole("button", { name: "Open it for a correction" }).click();
      await expect(dialog, "the correction was not opened").toBeHidden({ timeout: 20_000 });
      expect((await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { correctionScope: true } })).correctionScope).toBe(opens);
      await keepFixtureCorrectionsOpen();
    };

    await test.step("untick “This round is finished” on Round 1", async () => {
      await entry.open(t.stageId);
      const section = await entry.openClose();
      await expect(entry.finishedTick(section), "fixture: Round 1 is not closed").toBeChecked();
      await live(entry.finishedTick(section), "This round is finished");
      await entry.finishedTick(section).click();
      await expect.poll(async () => (await stage()).closedAt, { timeout: 20_000, message: "Round 1 was not opened" }).toBeNull();
      await expect(entry.finishedTick(section)).not.toBeChecked({ timeout: 20_000 });
      expect(await cards(), "opening the round took its scores").toBe(4);
    });

    await test.step("clear Round 1's scores on Score entry, with a correction to the rounds", async () => {
      await entry.open(t.stageId);
      const clear = page.getByRole("button", { name: "Clear scores", exact: true });
      await live(clear, "Clear scores");
      await clear.click();
      const panel = page.locator(".card").filter({ has: page.getByText("Clear scores — Round 1", { exact: true }) }).last();
      await expect(panel.getByText("The rounds are locked, so scores can't be cleared."), "CONTROL: nothing says the rounds are locked").toBeVisible();
      await correct(panel.getByRole("button", { name: "Make a committee correction" }), "rounds");
      await panel.getByRole("button", { name: "Clear the whole round" }).click({ timeout: 20_000 });
      await panel.getByRole("button", { name: "Yes — clear every score in Round 1" }).click();
      await expect(panel.getByText("Cleared 4 cards.")).toBeVisible({ timeout: 20_000 });
      expect(await cards(), "Round 1 still has scores").toBe(0);
      expect(await typedPars(t.eventId), "clearing scores took the typed card too").toBe(JSON.stringify(CARD_PARS));
    });

    await test.step("choose the right course in Event details, with a correction to the details", async () => {
      await details.open();
      await expect(details.row("course"), "CONTROL: the course can be changed with no correction to the details").toHaveAttribute("data-row-state", "locked");
      await correct(details.lockNotes().getByRole("button", { name: "Make a committee correction" }).first(), "details");
      await expect(details.changePress("course"), "the correction did not open the Course line").toBeVisible({ timeout: 20_000 });
      const where = await details.change("course");
      await where.getByRole("combobox", { name: "Golf course" }).click();
      await page.getByRole("option").filter({ hasText: t.ardmore.name }).click();
      await details.saveAndWait("course");
      const now = await prisma.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { courseId: true, customPars: true } });
      expect(now, "the tournament is not at the course she chose, or keeps the wrong card").toEqual({ courseId: t.ardmore.id, customPars: "" });
      await details.reload();
      await expect(details.row("course")).toContainText(t.ardmore.name);
    });

    await test.step("Round 1 is open at that course with no scores, and takes one", async () => {
      await entry.open(t.stageId);
      await expect(holeOneBox(page), "Score entry draws no card at the course she chose").toBeVisible({ timeout: 30_000 });
      expect(await cards()).toBe(0);
      expect((await stage()).closedAt).toBeNull();
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});

test("the tournament's course is changed with Round 1 scored and Round 2 to play: at 320 wide Event details says what stayed and what moved", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("kept", testInfo);
  const errors: string[] = [];
  let ctx: BrowserContext | null = null;
  try {
    const t = await medalOnTwoCourses(mark);
    const { eventId, stageId, ardmore, brae } = t;
    // One course on the tournament, its own: with two on it the Course line sends her to Courses and has nothing to choose from.
    await prisma.eventCourse.deleteMany({ where: { eventId, courseId: brae.id } });
    await prisma.event.update({ where: { id: eventId }, data: { courseId: ardmore.id, course: ardmore.name } });
    const { id: two } = await prisma.stage.create({
      data: { eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: dayIn(ZONE) },
    });
    for (const [i, p] of t.players.entries()) {
      await returnCard(eventId, stageId, p.id);
      await prisma.roundHandicap.create({
        data: { eventId, stageId, playerId: p.id, frozen: AT_WHITE[i], frozenExact: AT_WHITE[i], frozenParStrokes: 0, frozenPar: PAR, frozenIndex: p.handicap, frozenAt: new Date() },
      });
    }
    await openCorrectionFor(prisma, eventId, "details");
    ctx = await browser.newContext({
      ...testInfo.project.use, viewport: { width: 320, height: 568 }, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] },
    });
    await signIn(ctx, baseURL!, t.club, eventId);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "secretary");
    const details = new EventScreen(page);

    await test.step("she chooses the other course, and it is saved", async () => {
      await details.open();
      await expect(details.row("course"), "fixture: the tournament is not at its own course").toContainText(ardmore.name);
      const where = await details.change("course");
      await where.getByRole("combobox", { name: "Golf course" }).click();
      await page.getByRole("option").filter({ hasText: brae.name }).click();
      await details.saveAndWait("course");
    });

    await test.step("the line says what stayed and what moved, and it fits", async () => {
      await expect(details.said(), "it is not said once").toHaveCount(1);
      await expect(details.said(), "nothing says which round stayed and which moved").toHaveText(
        `Course saved for this event. Round 1 stays at ${ardmore.name}, because it already has scores. Round 2 is now at ${brae.name}.`,
      );
      await expect(details.refusal(), "it is said to be saved and refused at once").toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(details.row("course"), "she is not left on Event details").toContainText(brae.name);
      expect(await overflowing(page), "something runs past the edge at 320px").toEqual([]);
      expect(await pageSidewaysPx(page), "the page scrolls sideways at 320px").toBeLessThanOrEqual(0);
    });

    await test.step("Round 1 is stored at the course it was scored at, and Round 2 follows the tournament", async () => {
      const rounds = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, courseId: true } });
      const { courseId } = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { courseId: true } });
      const offered = await prisma.eventCourse.findMany({ where: { eventId }, select: { courseId: true } });
      expect({ rounds, courseId, offered: offered.map((c) => c.courseId).sort() }).toEqual({
        rounds: [{ id: stageId, courseId: ardmore.id }, { id: two, courseId: null }], courseId: brae.id, offered: [ardmore.id, brae.id].sort(),
      });
      expect(await strokesNow(t), "a player's strokes moved in the round that stayed").toEqual(AT_WHITE);
    });
    expect(errors).toEqual([]);
  } finally {
    await ctx?.close().catch(() => {});
    await dropClub(mark).catch(() => {});
  }
});
