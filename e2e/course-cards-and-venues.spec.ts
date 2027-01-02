import { test, expect, type Locator, type Page } from "./coverage";
import { createHmac } from "node:crypto";
import { watchPageErrors } from "./page-errors";
import { signedInNow } from "../scripts/session-cookie.mjs";
import { prisma, makeClub, dropClub, makeEvent, memberSession, signIn, signInWith, sessionOf, saidBeside, centre, gotoStages, openRound, openCustomize, NAMES, type Club } from "./rounds-fixture";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { openCourses, backLink, courseLine, openCourse } from "./console/courses";
import { COURSE_KEEPER_WORDS } from "../src/lib/domain/course-words";
import { justScored, playersMatchClosedRound } from "../src/lib/domain/course-after-scores-words";
import { pressedWhileHeld } from "../src/lib/__tests__/pressed-while-held";

/**
 * A COURSE'S CARD, GIVEN FOUR WAYS, AND A MATCH PLAYED AWAY (2026-10-21).
 *
 * Four actions no browser test performed (the reach report): the card typed on
 * Score entry when a tournament has none (`saveCustomCourse`), a card pasted
 * into the club's library (`importClubCourseCard`), a match moved to another of
 * the club's courses (`setMatchCourse`) and a venue named by the player who
 * played there, in a league with no fixed course (`nameMatchVenue`). Each is
 * done by the person who would, each refusal is pressed where it is met, and
 * each result is read from the rows and from the screen after a reload:
 *
 *   saveCustomCourse      a card whose pars add to 90 → refused beside the
 *                         button, by the SERVER (every box passes the screen's
 *                         own checks); nothing stored. A real card → stored on
 *                         the tournament, and Score entry opens on it
 *   importClubCourseCard  a name the library already holds → refused beside
 *                         Add course; no second row. A new one → in the
 *                         library, imported and unverified, after a reload
 *   setMatchCourse        the secretary moves a match to the away course → the
 *                         match's card reads the AWAY course's pars after a
 *                         reload. A course taken out of the library in another
 *                         tab → refused beside the picker; the match stays put
 *   nameMatchVenue        the player names a course new to the club, with a
 *                         card in sorted order → refused by the server beside
 *                         "Use this course"; nothing stored. The real card and
 *                         tees → a course, a set of tees, the match on both,
 *                         and the card reads that course's pars after a reload
 *   setStageCourse        the secretary moves a published net round to a course
 *                         with no card → refused beside the picker, nothing
 *                         stored; to a course with one → the round is there.
 *                         And Round 1 of two moved to a second course, where the
 *                         tournament names none → Round 2 still says the first
 *                         course, and its player still has the strokes of its
 *                         rated tees (19 Dec)
 *   scores meanwhile      the secretary chooses a round's course while another
 *                         desk's first scores for it are being saved → refused
 *                         beside the picker, by name; the round and the scores
 *                         stay (20 Dec)
 *   a closed round        a player says where he played, and that course would
 *                         change Round 1, closed and scored with no card →
 *                         refused beside "Use this course", with who to ask,
 *                         and it can be read at phone width; nothing is stored
 *
 * `importClubCourseCard` makes no outbound request (it parses the pasted rows
 * and writes a row; the directory and its allowance are other actions), so it
 * is safe to perform here. The card camera beside it is not pressed.
 *
 * WHAT IT CANNOT SEE: a nine-hole venue (which nine is asked for and stored,
 * but no board here is read off it), and a match played on a course the library
 * holds with no card — `cardless-venue.audit.test.ts` holds both.
 */

const WALKED = ["desktop", "phone"];
const secret = process.env.AUTH_SECRET ?? "dev-secret";
const sign = (v: string) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
const markFor = (what: string, project: string) => `zz-ccv-${what}-${project}`;

/** A home card (par 71, the fixture's) and an away card that differs from it on most holes (par 72). */
const HOME_PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const AWAY_PARS = [5, 3, 4, 4, 3, 5, 4, 4, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const YARDS = AWAY_PARS.map((p) => (p === 3 ? 165 : p === 4 ? 390 : 515));

test.describe.configure({ timeout: 180_000 });
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  await dropClub("zz-ccv-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** The `.field` whose own label reads `label` — the card forms label their boxes without `for`. */
function field(scope: Locator, label: RegExp): Locator {
  return scope.locator(".field").filter({ has: scope.page().locator("label", { hasText: label }) }).first();
}

async function openEntry(page: Page, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`/entry?bust=${Date.now()}`);
  await expect(page.locator("main h1").first()).toBeVisible();
  if (ready) await expect(ready, "Score entry has not drawn what the next step reads").toBeVisible({ timeout: 20_000 });
}

/** The pars printed on a match card's Par row, hole by hole (the Out and In totals left out). */
async function parRow(page: Page): Promise<number[]> {
  const cells = await page.locator("tr.sc-par").first().locator("td").allInnerTexts();
  // Par | 1..9 | Out | 10..18 | In
  const holes = [...cells.slice(1, 10), ...cells.slice(11, 20)];
  return holes.map((c) => Number(c.trim()));
}

async function course(club: Club, name: string, pars: number[]) {
  return prisma.course.create({
    data: {
      organizationId: club.orgId,
      name,
      city: "Invented Bay",
      pars: JSON.stringify(pars),
      yards: JSON.stringify(pars.map((p) => p * 95)),
      strokeIndex: JSON.stringify(SI),
      source: "manual",
    },
  });
}

/** A round robin of one match, in a tournament the club runs. */
async function matchEvent(club: Club, name: string, event: Record<string, unknown>) {
  const made = await makeEvent(club, name, {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }],
    players: 2,
    flights: 1,
    event: { format: "match", customPars: "", customStrokeIndex: "", ...event },
  });
  const match = await prisma.match.create({
    data: {
      eventId: made.event.id,
      stageId: made.stages[0].id,
      groupId: made.flights[0].id,
      round: 1,
      playerAId: made.players[0].id,
      playerBId: made.players[1].id,
      teamAId: "",
      teamBId: "",
      holes: JSON.stringify(new Array(18).fill(null)),
    },
  });
  return { ...made, match };
}

test("Score entry asks for the card, refuses one no course plays beside the button, and opens on the real one", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("custom", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    // A net medal, and no card anywhere: not on the tournament, and no venue.
    const { event } = await makeEvent(club, "Spring Medal", {
      status: "live",
      stages: [{ scoringBasis: "net" }],
      event: { course: `${mark} Rowan Hill`, customPars: "", customStrokeIndex: "" },
    });
    await signIn(context, baseURL!, club, event.id);
    await openEntry(page);
    await expect(page.getByText("Set up this course"), "Score entry did not ask for a card").toBeVisible();

    const typeCard = async (pars: number[]) => {
      const summary = page.getByText("Or type the card in by hand");
      if ((await page.locator("details").first().getAttribute("open")) === null) await summary.click();
      for (let h = 0; h < 18; h++) {
        await page.getByLabel(`Par, hole ${h + 1}`, { exact: true }).fill(String(pars[h]));
        await page.getByLabel(new RegExp(`^(Yards|Metres), hole ${h + 1}$`)).fill(String(YARDS[h]));
        await page.getByLabel(`S.I., hole ${h + 1}`, { exact: true }).fill(String(SI[h]));
      }
    };

    await test.step("pars that add to 90: every box passes the screen, and the server refuses beside the button", async () => {
      await typeCard(new Array(18).fill(5));
      const save = page.getByRole("button", { name: /Save course & start scoring/ });
      await centre(save);
      await save.click();
      const refused = page.getByText("These pars add up to 90, which no 18-hole course plays.", { exact: false });
      await expect(refused, "a card no course plays was not refused in words").toBeVisible({ timeout: 20_000 });
      await saidBeside(refused, save, "a card adding to 90");
      const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { customPars: true } });
      expect(row.customPars, "the refused card was stored").toBe("");
    });

    await test.step("the real card: stored on the tournament, and Score entry opens on it after a reload", async () => {
      await typeCard(AWAY_PARS);
      await page.getByRole("button", { name: /Save course & start scoring/ }).click();
      await expect
        .poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { customPars: true } })).customPars, {
          message: "the card was not stored on the tournament",
          timeout: 20_000,
        })
        .toBe(JSON.stringify(AWAY_PARS));
      const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { customStrokeIndex: true, customYards: true, course: true } });
      expect(row.customStrokeIndex).toBe(JSON.stringify(SI));
      expect(row.customYards).toBe(JSON.stringify(YARDS));
      expect(row.course).toBe(`${mark} Rowan Hill`);
      // A net medal, not a match: its entry draws the Hole by hole / Full card switch (the Par row is a match card's).
      await openEntry(page, page.getByRole("button", { name: "Hole by hole" }).or(page.locator("tr.sc-par").first().locator("td").first()).first());
      await expect(page.getByText("Set up this course"), "Score entry still asks for a card it has").toHaveCount(0);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a published round is not moved to a course with no card: refused beside the picker, and it moves to one that has its card", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("moved", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const home = await course(club, `${mark} Rowan Hill`, HOME_PARS);
    const away = await course(club, `${mark} Craigmore Links`, AWAY_PARS);
    // In the library by name, with nobody's card typed yet.
    const bare = await prisma.course.create({
      data: { organizationId: club.orgId, name: `${mark} Dunholm Heath`, city: "Invented Bay", pars: "", yards: "", strokeIndex: "", source: "manual" },
    });
    const { event, stages } = await makeEvent(club, "Autumn Medal", {
      status: "live",
      stages: [{ scoringBasis: "net" }],
      event: { course: home.name, courseId: home.id, customPars: "", customStrokeIndex: "" },
    });
    await prisma.eventCourse.createMany({ data: [home, away, bare].map((c) => ({ eventId: event.id, courseId: c.id })) });
    const playedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id }, select: { courseId: true } })).courseId;
    await signIn(context, baseURL!, club, event.id);
    await gotoStages(page);
    const card = await openRound(page, stages[0].id);
    const picker = card.locator('input[role="combobox"][aria-label="Course"]');
    const choose = async (name: string) => {
      await expect(picker, "the round does not ask which course").toHaveCount(1);
      await centre(picker);
      await expect(picker).toBeEnabled();
      await live(picker, "the round's Course");
      await picker.click();
      await picker.fill(name);
      const option = card.getByRole("option", { name: new RegExp(name) }).first();
      await expect(option, `${name} is not offered`).toBeVisible();
      await option.click();
    };
    const refused = card.getByText("has no course card its format can score against", { exact: false });

    await test.step("a course with no card: refused beside the picker, by name, and the round stays at the home course", async () => {
      await choose(bare.name);
      await expect(refused, "a round was moved where it cannot be scored, and nobody said so").toBeVisible({ timeout: 20_000 });
      await expect(refused).toContainText(bare.name);
      await saidBeside(refused, picker, "a course with no card");
      expect(await playedAt(), "the refused course was stored").toBeNull();
    });

    await test.step("a course with its card: the round is there", async () => {
      await choose(away.name);
      await expect.poll(playedAt, { message: "the round's course was not stored", timeout: 20_000 }).toBe(away.id);
      await expect(refused, "the refusal outlived the move that was made").toHaveCount(0);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("scores come in while the secretary is choosing the round's course: refused beside the picker, and the round and the scores stay", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("meanwhile", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const home = await course(club, `${mark} Rowan Hill`, HOME_PARS);
    const away = await course(club, `${mark} Craigmore Links`, AWAY_PARS);
    const { event, stages, players } = await makeEvent(club, "Winter Medal", {
      status: "live",
      stages: [{ scoringBasis: "net" }],
      event: { course: home.name, courseId: home.id, customPars: "", customStrokeIndex: "" },
    });
    await prisma.eventCourse.createMany({ data: [home, away].map((c) => ({ eventId: event.id, courseId: c.id })) });
    const stageId = stages[0].id;
    await signIn(context, baseURL!, club, event.id);
    await gotoStages(page);
    const card = await openRound(page, stageId);
    const picker = card.locator('input[role="combobox"][aria-label="Course"]');
    await expect(picker, "the round does not ask which course").toHaveCount(1);
    await centre(picker);
    await expect(picker, "fixture: the round is shut before anything is scored").toBeEnabled();
    await live(picker, "the round's Course");
    await picker.click();
    await picker.fill(away.name);
    const option = card.getByRole("option", { name: new RegExp(away.name) }).first();
    await expect(option, "the away course is not offered").toBeVisible();

    // The other desk has the tournament and has written the first card. Her press waits for it, so it is answered from what is there then.
    const strokes = JSON.stringify(HOME_PARS.map((par) => par + 1));
    const { waited } = await pressedWhileHeld(
      prisma,
      event.id,
      (tx) => tx.scorecard.create({ data: { eventId: event.id, stageId, playerId: players[0].id, strokes, status: "entered" } }),
      () => option.click(),
      400,
    );
    expect(waited, "fixture: her press never waited for the other desk").toBe(true);

    const says = justScored({ round: "Round 1", course: home.name, knockout: false, published: true }, false, false);
    const refused = card.getByText(says);
    await expect(refused, "a round was moved from under its scores, or nobody said why it was not").toBeVisible({ timeout: 20_000 });
    await saidBeside(refused, picker, "a course chosen as scores came in");
    const round = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { courseId: true } });
    expect(round.courseId, "the refused course was stored").toBeNull();
    const cards = await prisma.scorecard.findMany({ where: { stageId }, select: { strokes: true } });
    expect(cards.map((c) => c.strokes), "the scores that came in were changed").toEqual([strokes]);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("Round 1 is moved to a second course: Round 2 stays at the first, and its players keep their strokes", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("stays", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    // Par 71, off White 70.1 / 125. An index of 20.6 is 20.6 x 125 / 113 - 0.9 = 21.888: 22 strokes. The set listed first has no
    // rating, and off that it is the bare index: 21.
    expect(HOME_PARS.reduce((a, b) => a + b, 0)).toBe(71);
    const home = await course(club, `${mark} Rowan Hill`, HOME_PARS);
    const away = await course(club, `${mark} Craigmore Links`, AWAY_PARS);
    for (const [name, position, courseRating, slopeRating] of [["Gold", 0, 0, 0], ["White", 1, 70.1, 125]] as const) {
      await prisma.tee.create({ data: { courseId: home.id, name, gender: "any", position, courseRating, slopeRating, par: 71 } });
    }
    const { event, stages, players } = await makeEvent(club, "Weekend Medal", {
      status: "live",
      stages: [{ scoringBasis: "net" }, { scoringBasis: "net" }],
      players: 2,
      event: { course: "", customPars: "", customStrokeIndex: "" },
    });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: home.id } });
    await prisma.stage.updateMany({ where: { eventId: event.id }, data: { handicapAllowance: 100 } });
    await prisma.player.update({ where: { id: players[0].id }, data: { handicap: 20.6 } });
    await signIn(context, baseURL!, club, event.id);

    /** What Round 2's own list of players says this player plays off, read from a fresh load. */
    const strokesInRoundTwo = async () => {
      await gotoStages(page);
      const card = await openRound(page, stages[1].id);
      await openCustomize(card);
      const opener = card.getByRole("button", { name: "Change a player's handicap" });
      await centre(opener);
      await live(opener, "Change a player's handicap");
      await opener.click();
      const row = card.locator("div").filter({ has: page.locator("span", { hasText: players[0].name }) }).filter({ hasText: "plays off" }).last();
      await expect(row).toBeVisible({ timeout: 20_000 });
      return { card, row };
    };

    await test.step("one course: Round 2 gives 22 strokes", async () => {
      const { row } = await strokesInRoundTwo();
      await expect(row).toContainText(/plays off 22(?!\d)/);
    });

    await test.step("on Score entry, Round 1 is played at the second course", async () => {
      await page.goto(`/entry?round=${stages[0].id}`);
      const picker = page.locator('input[role="combobox"][aria-label="Played at"]');
      await expect(picker, "Score entry does not ask where the round is played").toHaveCount(1, { timeout: 20_000 });
      await centre(picker);
      await expect(picker).toBeEnabled();
      await live(picker, "the round's Played at");
      await picker.click();
      await picker.fill("Craigmore Links");
      const option = page.getByRole("option", { name: /Craigmore Links/ }).first();
      await expect(option, "the club's other course is not offered").toBeVisible();
      await option.click();
      await expect
        .poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id }, select: { courseId: true } })).courseId, {
          message: "Round 1's course was not stored",
          timeout: 20_000,
        })
        .toBe(away.id);
    });

    await test.step("Round 2 still says the first course, and still gives 22", async () => {
      const { card, row } = await strokesInRoundTwo();
      await expect(card.locator('input[role="combobox"][aria-label="Course"]'), "Round 2 does not say which course it is on").toHaveAttribute("placeholder", home.name);
      await expect(row, "Round 2 lost its rated tees when Round 1 moved").toContainText(/plays off 22(?!\d)/);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a card pasted into the library: a name it already holds is refused beside Add course, a new one is added", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("import", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const held = await course(club, `${mark} Rowan Hill`, HOME_PARS);
    const { event } = await makeEvent(club, "Summer Stableford", { stages: [{}] });
    await signIn(context, baseURL!, club, event.id);
    const openLibrary = async () => {
      await page.goto(`/event?bust=${Date.now()}`);
      await expect(page.getByRole("button", { name: "Paste a card" }), "the course library has not drawn Paste a card").toBeVisible({ timeout: 20_000 });
    };
    await openLibrary();
    await page.getByRole("button", { name: "Paste a card" }).click();
    const card = page.locator(".card", { has: page.getByText("Paste a course card", { exact: true }) }).last();
    const paste = async (name: string) => {
      await field(card, /^Course name$/).locator("input").fill(name);
      await field(card, /^Par$/).locator("textarea").fill(`Par ${AWAY_PARS.slice(0, 9).join(" ")} 36 ${AWAY_PARS.slice(9).join(" ")} 36 72`);
      await field(card, /^Stroke index$/).locator("textarea").fill(`S.I. ${SI.join(" ")}`);
      await field(card, /^Yards/).locator("textarea").fill(`Yards ${YARDS.join(" ")}`);
      await field(card, /^Where it came from/).locator("input").fill("https://rowanhill.example.invalid/card");
      await expect(card.getByText(/Reads as\s+par 72/), "the pasted card was not read as par 72").toBeVisible();
    };

    await test.step("a name the library already holds: refused beside Add course, and no second row", async () => {
      await paste(held.name.toUpperCase());
      const add = card.getByRole("button", { name: "Add course" });
      await centre(add);
      await add.click();
      const refused = card.getByText(`${held.name} is already in your course library.`);
      await expect(refused, "a second card under one name was not refused in words").toBeVisible({ timeout: 20_000 });
      await saidBeside(refused, add, "a name already in the library");
      expect(await prisma.course.count({ where: { organizationId: club.orgId } }), "a second course was made under one name").toBe(1);
    });

    await test.step("a new course: stored as an imported, unverified card, and in the library after a reload", async () => {
      await field(card, /^Course name$/).locator("input").fill(`${mark} Craigmore Links`);
      await card.getByRole("button", { name: "Add course" }).click();
      await expect
        .poll(async () => prisma.course.findFirst({ where: { organizationId: club.orgId, name: `${mark} Craigmore Links` } }), { message: "the pasted course was not stored", timeout: 20_000 })
        .not.toBeNull();
      const made = await prisma.course.findFirstOrThrow({ where: { organizationId: club.orgId, name: `${mark} Craigmore Links` } });
      expect(JSON.parse(made.pars), "the pars stored are not the pars pasted").toEqual(AWAY_PARS);
      expect(JSON.parse(made.strokeIndex)).toEqual(SI);
      expect(JSON.parse(made.yards)).toEqual(YARDS);
      expect(made.source).toBe("imported");
      expect(made.verifiedAt, "a pasted card was marked checked").toBeNull();
      expect(made.sourceUrl).toBe("https://rowanhill.example.invalid/card");
      await openLibrary();
      await expect(page.getByText(`${mark} Craigmore Links`).first(), "the pasted course is not in the library after a reload").toBeVisible();
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the secretary moves a match to the away course and its card reads the away pars; a course gone from the library is refused beside the picker", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("away", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const home = await course(club, `${mark} Rowan Hill`, HOME_PARS);
    const away = await course(club, `${mark} Craigmore Links`, AWAY_PARS);
    const spare = await course(club, `${mark} Dunholm Heath`, AWAY_PARS);
    const { event, match } = await matchEvent(club, "Matchplay League", { course: home.name });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: home.id } });
    await signIn(context, baseURL!, club, event.id);
    const stored = async () => (await prisma.match.findUniqueOrThrow({ where: { id: match.id }, select: { courseId: true } })).courseId;

    await openEntry(page, page.locator("tr.sc-par").first().locator("td").first());
    await expect(page.getByText(home.name, { exact: true }).locator("visible=true").first(), "the match does not say it is played at the home course").toBeVisible();
    expect(await parRow(page), "the match card does not read the home pars").toEqual(HOME_PARS);

    const choose = async (name: string, before?: () => Promise<void>) => {
      await page.getByRole("button", { name: "Change for this match" }).click();
      // The MATCH's picker. Once the away course is one of the tournament's venues the round's
      // own "Played at" is drawn too, with nothing chosen ("Not set").
      const picker = page.locator('input[role="combobox"][aria-label="Played at"]:not([placeholder="Not set"])');
      await expect(picker).toHaveCount(1);
      await centre(picker);
      await picker.click();
      await picker.fill(name.slice(mark.length + 1));
      const option = page.getByRole("option", { name: new RegExp(name.slice(mark.length + 1)) }).first();
      await expect(option, `${name} is not offered`).toBeVisible();
      await before?.();
      await option.click();
      return picker;
    };

    await test.step("moved to the away course: stored, and the card reads the away pars after a reload", async () => {
      await choose(away.name);
      await expect.poll(stored, { message: "the match's venue was not stored", timeout: 20_000 }).toBe(away.id);
      expect(await prisma.eventCourse.count({ where: { eventId: event.id, courseId: away.id } }), "the away course was not made one of the tournament's venues").toBe(1);
      await openEntry(page);
      await expect(page.getByText(away.name, { exact: true }).locator("visible=true").first(), "the match does not say it was played away").toBeVisible();
      expect(await parRow(page), "the match card does not read the away course's pars").toEqual(AWAY_PARS);
    });

    await test.step("a course taken out of the library in another tab: refused beside the picker, and the match stays away", async () => {
      const picker = await choose(spare.name, async () => {
        await prisma.course.delete({ where: { id: spare.id } });
      });
      const refused = page.getByText("That course isn't in this club's library.");
      await expect(refused, "a course no longer in the library was not refused in words").toBeVisible({ timeout: 20_000 });
      // Beside the picker that was pressed — soft, so the rows are still read when it is not.
      const [a, b] = [await refused.boundingBox(), await picker.boundingBox()];
      const gap = a && b ? Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height)) : Infinity;
      await expect.soft(refused, "a course gone from the library: the refusal is not on the screen").toBeInViewport();
      expect.soft(gap, `a course gone from the library: the refusal is ${Math.round(gap)}px from the picker that was pressed`).toBeLessThanOrEqual(200);
      expect(await stored(), "the refused course was stored").toBe(away.id);
      await openEntry(page, page.locator("tr.sc-par").first().locator("td").first());
      expect(await parRow(page), "the match card moved off the away course").toEqual(AWAY_PARS);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a player says where he played, and that course would change closed Round 1: refused beside the button, and it can be read on his phone", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "player");
  const mark = markFor("closed", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const away = await course(club, `${mark} Craigmore Links`, AWAY_PARS);
    // Round 1 is a net medal, scored with no course anywhere and closed. Round 2 is matches, and players say where they played.
    const { event, stages, players, flights } = await makeEvent(club, "Open League", {
      status: "live",
      stages: [{ scoringBasis: "net" }, { type: "Round Robin", format: "Match Play", scoringBasis: "gross" }],
      players: 2,
      flights: 1,
      event: { courseMode: "open", course: "", customPars: "", customStrokeIndex: "" },
    });
    const [one, two] = stages;
    const strokes = JSON.stringify(HOME_PARS.map((par) => par + 1));
    for (const p of players) {
      await prisma.scorecard.create({ data: { eventId: event.id, stageId: one.id, playerId: p.id, strokes, status: "entered" } });
      await prisma.roundHandicap.create({
        data: {
          eventId: event.id, stageId: one.id, playerId: p.id, frozen: Math.round(p.handicap), frozenExact: p.handicap, frozenParStrokes: 0, frozenPar: 0,
          frozenIndex: p.handicap, frozenAt: new Date(),
        },
      });
    }
    await prisma.stage.update({ where: { id: one.id }, data: { closedAt: new Date() } });
    const match = await prisma.match.create({
      data: {
        eventId: event.id, stageId: two.id, groupId: flights[0].id, round: 1, playerAId: players[0].id, playerBId: players[1].id, teamAId: "", teamBId: "",
        holes: JSON.stringify(new Array(18).fill(null)),
      },
    });
    const { session } = await memberSession(event.id, players[0].email, players[0].name);
    await signInWith(context, baseURL!, session, event.id);

    await page.goto(`/entry?round=${two.id}&bust=${Date.now()}`);
    const prompt = page.locator(".card", { has: page.getByText("Where was this played?") });
    await expect(prompt, "the player was not asked where the match was played").toBeVisible({ timeout: 20_000 });
    const choice = prompt.getByRole("button", { name: new RegExp(away.name) });
    await live(choice, "the away course");
    await choice.click();
    const use = prompt.getByRole("button", { name: /Use this course/ });
    await expect(use).toBeEnabled();
    await centre(use);
    await use.click();

    const refused = prompt.getByText(playersMatchClosedRound("Round 1"));
    await expect(refused, "the course was stored over closed Round 1, or he is not told why it was not").toBeVisible({ timeout: 20_000 });
    await saidBeside(refused, use, "a course that would change a closed round");
    await expect(refused, "the sentence runs off his screen").toBeInViewport({ ratio: 1 });
    expect(await pageSidewaysPx(page), "the refusal made his screen slide sideways").toBeLessThanOrEqual(0);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id }, select: { courseId: true } })).courseId, "the refused course was stored").toBeNull();
    expect(await prisma.eventCourse.count({ where: { eventId: event.id } }), "the refused course was put on the tournament").toBe(0);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("in a league with no fixed course the player names where they played: a card in sorted order is refused beside the button, the real one is kept", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "player");
  const mark = markFor("venue", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, match } = await matchEvent(club, "Open League", { courseMode: "open", course: "" });
    // The player of the match, signed in as themselves.
    const me = await prisma.user.create({ data: { email: `${mark}-p0@example.invalid`, name: NAMES[0], password: "x:unusable" } });
    await prisma.account.create({ data: { eventId: event.id, email: me.email, name: NAMES[0], role: "player" } });
    await context.addCookies([
      { name: "ng_session", value: sign(signedInNow(me.id)), url: baseURL! },
      { name: "ng_active_event", value: sign(event.id), url: baseURL! },
    ]);
    const NAME = `${mark} Craigmore Links`;
    await openEntry(page);
    const prompt = page.locator(".card", { has: page.getByText("Where was this played?") });
    await expect(prompt, "the player was not asked where the match was played").toBeVisible();

    const typeCard = async (pars: number[]) => {
      for (let h = 0; h < 18; h++) {
        await prompt.getByLabel(`Par hole ${h + 1}`, { exact: true }).fill(String(pars[h]));
        await prompt.getByLabel(`Stroke index hole ${h + 1}`, { exact: true }).fill(String(SI[h]));
      }
    };
    await field(prompt, /^Golf course$/).locator("input").fill(NAME);
    await expect(prompt.getByText(/New to this/), "a course new to the club was not said to be new").toBeVisible();
    await field(prompt, /^Tees$/).locator("input").fill("Blue");
    await field(prompt, /^Rating$/).locator("input").fill("70.1");
    await field(prompt, /^Slope$/).locator("input").fill("125");
    await expect(prompt.locator("label", { hasText: /^Par$/ }), "a par is asked for that the card already says (F3)").toHaveCount(0);

    await test.step("a card in sorted order: passes the screen, refused by the server beside the button; nothing stored", async () => {
      await typeCard([3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5]);
      const use = prompt.getByRole("button", { name: /Use this course/ });
      await centre(use);
      await use.click();
      const refused = prompt.getByText("These pars are in sorted order rather than hole order", { exact: false });
      await expect(refused, "a card in sorted order was not refused in words").toBeVisible({ timeout: 20_000 });
      await saidBeside(refused, use, "a card in sorted order");
      expect(await prisma.course.count({ where: { organizationId: club.orgId } }), "the refused card was stored as a course").toBe(0);
      expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).courseId).toBeNull();
    });

    await test.step("the real card and tees: a course, its tees, the match on both — and the card reads its pars after a reload", async () => {
      await typeCard(AWAY_PARS);
      const use = prompt.getByRole("button", { name: /Use this course/ });
      await use.click();
      const pointed = async () => (await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).courseId;
      /**
       * WITHOUT YARDAGES, which the screen labels "optional" — and which nothing scores off
       * (CLAUDE.md, "Course cards": yardage "must never be why a card is thrown away"). Asserted
       * softly so that, when the server refuses it, the walk goes on with the lengths typed in.
       */
      const yardage = prompt.getByText("That yardage looks wrong for a golf hole.", { exact: false });
      await expect.poll(async () => (await pointed()) !== null || (await yardage.isVisible()), { timeout: 20_000 }).toBe(true);
      expect.soft(await yardage.isVisible(), "a card with its optional yardages left empty was refused: \"That yardage looks wrong for a golf hole\"").toBe(false);
      if ((await pointed()) === null && (await yardage.isVisible())) {
        for (let h = 0; h < 18; h++) await prompt.getByLabel(`Yards hole ${h + 1}`, { exact: true }).fill(String(YARDS[h]));
        await use.click();
      }
      await expect.poll(pointed, { message: "the match was not pointed at the course named", timeout: 20_000 }).not.toBeNull();
      const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
      const made = await prisma.course.findUniqueOrThrow({ where: { id: m.courseId! }, include: { tees: true } });
      expect(made.name).toBe(NAME);
      expect(made.organizationId, "the course did not join the club's library").toBe(club.orgId);
      expect(JSON.parse(made.pars)).toEqual(AWAY_PARS);
      expect(JSON.parse(made.strokeIndex)).toEqual(SI);
      expect(made.tees.map((t) => [t.name, t.courseRating, t.slopeRating, t.par]), "the tees played were not kept").toEqual([["Blue", 70.1, 125, 72]]);
      expect(m.teeId, "the match is not pointed at the tees played").toBe(made.tees[0].id);
      expect(await prisma.eventCourse.count({ where: { eventId: event.id, courseId: made.id } }), "the course was not made one of the tournament's venues").toBe(1);
      await openEntry(page, page.locator("tr.sc-par").first().locator("td").first());
      await expect(page.getByText("Where was this played?"), "the player is asked again after answering").toHaveCount(0);
      await expect(page.getByText(NAME, { exact: true }).first()).toBeVisible();
      expect(await parRow(page), "the match card does not read the named course's pars").toEqual(AWAY_PARS);
    });
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * THE CLUB'S COURSES SCREEN (R2, the redesign), reached at its building address (`/courses?stepper=1&build=1`).
 * The same library, through the screen's page object (`e2e/console/courses.ts`); the tests above are not edited.
 * Deleted with the old half at R17.
 */
test.describe("@redesign", () => {
  test("a club with no tournament: its owner opens Courses, pastes a card, and the course is in the club's library", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("rd-none", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      // Signed in as the club's owner, and with NO tournament open: the person this screen is for.
      expect(await prisma.event.count({ where: { organizationId: club.orgId } }), "the fixture club has a tournament").toBe(0);
      await context.addCookies([{ name: "ng_session", value: club.session, url: baseURL! }]);
      const library = await openCourses(page);
      expect(new URL(page.url()).pathname, "the screen sent a club with no tournament elsewhere").toBe("/courses");
      // A club with no course yet: the room says so, with the look-up open and the other two ways under it (page 84, section 5).
      await expect(library.getByText("No courses yet."), "the empty room does not say so").toBeVisible();
      await expect(library.getByRole("checkbox"), "the club's screen draws a tick to use a course for a tournament").toHaveCount(0);

      await library.getByRole("button", { name: "Paste a card" }).click();
      const card = page.locator(".card", { has: page.getByText("Paste a course card", { exact: true }) }).last();
      await field(card, /^Course name$/).locator("input").fill(`${mark} Craigmore Links`);
      await field(card, /^Par$/).locator("textarea").fill(`Par ${AWAY_PARS.slice(0, 9).join(" ")} 36 ${AWAY_PARS.slice(9).join(" ")} 36 72`);
      await field(card, /^Stroke index$/).locator("textarea").fill(`S.I. ${SI.join(" ")}`);
      await field(card, /^Yards/).locator("textarea").fill(`Yards ${YARDS.join(" ")}`);
      await expect(card.getByText(/Reads as\s+par 72/), "the pasted card was not read as par 72").toBeVisible();
      await card.getByRole("button", { name: "Add course" }).click();
      await expect
        .poll(async () => prisma.course.findFirst({ where: { organizationId: club.orgId, name: `${mark} Craigmore Links` } }), { message: "the pasted course was not stored for a club with no tournament", timeout: 20_000 })
        .not.toBeNull();
      const made = await prisma.course.findFirstOrThrow({ where: { organizationId: club.orgId, name: `${mark} Craigmore Links` } });
      expect(JSON.parse(made.pars), "the pars stored are not the pars pasted").toEqual(AWAY_PARS);
      expect(made.verifiedAt, "a pasted card was marked checked").toBeNull();

      // Checked there too: the card is marked, and who checked it is kept.
      await openCourses(page);
      const row = courseLine(page, `${mark} Craigmore Links`);
      const open = await openCourse(page, `${mark} Craigmore Links`);
      await open.getByRole("button", { name: "Verify card" }).click();
      await expect
        .poll(async () => !!(await prisma.course.findFirstOrThrow({ where: { id: made.id } })).verifiedAt, { message: "the card was not marked checked", timeout: 20_000 })
        .toBe(true);
      // Looked at again: the course is still in the club's library, marked checked, after a reload.
      await page.reload();
      await expect(page.locator("h1").first()).toBeVisible();
      await expect(row, "the pasted course is not listed after a reload").toBeVisible({ timeout: 20_000 });
      const again = await openCourse(page, `${mark} Craigmore Links`);
      await expect(again.locator("[data-verified]"), "the check did not survive a reload").toContainText("Verified by", { timeout: 20_000 });
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("sent from Rounds & formats, Back lands there; an address that is not a screen draws no way back", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("rd-from", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Summer Stableford", { stages: [{}] });
      await signIn(context, baseURL!, club, event.id);
      await openCourses(page, "/stages");
      const back = backLink(page, "Rounds & formats");
      await expect(back, "no way back to the screen the person was sent from").toBeVisible();
      await back.click();
      await expect.poll(() => new URL(page.url()).pathname, { message: "Back did not land on the screen the person came from" }).toBe("/stages");

      for (const from of ["https://example.invalid/stages", "//example.invalid", "/not-a-screen"]) {
        await openCourses(page, from);
        await expect(page.getByRole("link", { name: /^Back to/ }), `${from} drew a way back`).toHaveCount(0);
      }
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("an organizer who is not the club's staff reads the courses and is told why nothing can be pressed", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "guest organizer");
    const mark = markFor("rd-guest", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      await course(club, `${mark} Rowan Hill`, HOME_PARS);
      const { event } = await makeEvent(club, "Summer Stableford", { stages: [{}] });
      // Added to ONE tournament as its organizer, with no place in the club: the upward leak the club's
      // rules closed. They may open the screen; they may not change the club's courses.
      const email = `${mark}-guest@example.invalid`;
      const user = await prisma.user.create({ data: { email, name: "Wren Guest", password: "x:unusable" } });
      await prisma.account.create({ data: { eventId: event.id, name: "Wren Guest", email, role: "admin" } });
      await signInWith(context, baseURL!, sessionOf(user.id), event.id);
      const library = await openCourses(page);
      await expect(page.getByText(COURSE_KEEPER_WORDS), "no read-only sentence").toBeVisible();
      await expect(library.getByText(`${mark} Rowan Hill`, { exact: true }), "the course is not listed to read").toBeVisible();
      await expect(library.getByRole("button", { name: "Add a course" }), "a control the press would refuse").toHaveCount(0);
      await expect(library.getByRole("button", { name: "Paste a card" })).toHaveCount(0);
      await expect(library.getByRole("button", { name: "Verify card" })).toHaveCount(0);
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
