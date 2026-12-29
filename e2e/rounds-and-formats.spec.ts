import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import {
  prisma,
  makeClub,
  dropClub,
  makeEvent,
  returnCard,
  signIn,
  gotoStages,
  openRound,
  openCustomize,
  saidBeside,
  pick,
  centre,
  addDays,
  dayIn,
  NAMES,
  CARD_PARS,
} from "./rounds-fixture";
import { RoundsScreen, newRoundsDrawn } from "./console/rounds";
import { live } from "./live";
import { pressRadio } from "./press-radio";

/**
 * ROUNDS & FORMATS, SET UP AS A SECRETARY SETS IT UP — and each setting read
 * back from the database and from the screen after a reload.
 *
 * Seven of the round card's own actions had never been performed by any
 * browser test (the reach report, round G226-1): the format, the holes, the
 * day a round is played, dating a season in one go, the day cards are due and
 * closing or reopening a round's scoring, a cut taken per flight, and carrying
 * one round's handicap on to the rounds after it. Each test here builds the
 * club it needs and drops it afterwards:
 *
 *   format          a medal becomes a Stableford, which is off handicap and is
 *                   said so; a stroke round is not offered match play; a round
 *                   with a card in it is REFUSED (J12, PR 7b), the picker shut
 *                   and the reason said beneath it
 *                   And once published, at a course with pars and no stroke
 *                   index: Stableford is refused under the picker, naming the
 *                   course; a round already in that state shows the words and
 *                   no points, to staff and to a visitor
 *   holes           a nine counts back over the last six, three and one —
 *                   not the last nine; a round with cards is REFUSED (8 Nov)
 *   played on       the day moves; on the free Par plan a second week is
 *                   refused beside the date, and the box goes back
 *   season dates    every undated round is dated a week apart in running
 *                   order, a dated one is left alone; Par refuses a
 *                   fortnight beside the button
 *   cards in by and the club's DAY, not the server's: cards due today at the
 *   the scoring     club are still open there, due yesterday are closed;
 *   window          Keep it open, Close now and Follow the date, on a live
 *                   tournament whose setup is locked
 *   cut scope       the top two in each of two flights is four of eight
 *   handicap to     a figure for one round reaches the next eighteen-hole
 *   later rounds    round and NOT a nine (Rules of Handicapping 6.1: a course
 *                   handicap belongs to one length of round)
 *   which nine      choosing Which nine keeps the tees the round was given on
 *   keeps the tees  Score entry (`setStageCourse` wrote them as null on every call
 *                   that did not restate them, 14 Nov)
 *
 * WHAT IT CANNOT SEE: a card being scored off any of these (the boards are
 * held to the Rules by `boards-by-the-rules.spec.ts` and the stroke-cut by
 * `the-cut-a-round-is-played-for.spec.ts`), and which nine is played
 * (`setStageCourse`, not one of these actions).
 */

const WALKED = ["desktop", "phone"];
const markFor = (what: string, project: string) => `zz-rnf-${what}-${project}`;

test.describe.configure({ timeout: 150_000 });
// A press that cannot land says so in seconds, not at the end of the test's whole allowance.
test.use({ actionTimeout: 15_000 });
// From clean: a run killed inside a test leaves its club behind, and the next run should not trip on it.
test.beforeAll(async () => {
  await dropClub("zz-rnf-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a round's format is changed on its card and kept, and a round with a card in it asks first", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("format", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Spring Medal", { stages: [{}, {}] });
    await signIn(context, baseURL!, club, event.id);
    const stored = async (i: number) => prisma.stage.findUniqueOrThrow({ where: { id: stages[i].id } });

    await gotoStages(page);
    let rounds = await newRoundsDrawn(page);
    let card = rounds ? await rounds.change(rounds.round("Round 1")) : await openRound(page, stages[0].id);
    const picker = card.getByLabel(rounds ? "Format" : "Format for Round 1", { exact: rounds !== null });
    await expect(picker).toHaveValue("Stroke Play");
    // Only what a stroke round can be scored in: match play is a round robin's or a knockout's.
    const offered = await picker.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    expect(offered, "a stroke round offers no Stableford").toContain("Stableford");
    expect(offered, "a stroke round is offered match play, which it cannot be scored in").not.toContain("Match Play");

    await live(picker);
    await picker.selectOption("Stableford");
    if (rounds) await rounds.saveAndWait("Save Round 1", "Round 1 saved.");
    await expect.poll(async () => (await stored(0)).format, { message: "the format chosen was not stored" }).toBe("Stableford");
    // A Stableford is played off handicap (`basisFor`): stored net, and said so where Gross / Net was.
    expect((await stored(0)).scoringBasis, "a Stableford round was stored off scratch").toBe("net");

    await gotoStages(page);
    rounds = await newRoundsDrawn(page);
    if (rounds) {
      card = await rounds.change(rounds.round("Round 1"));
      await expect(card.getByLabel("Format", { exact: true }), "the format did not survive a reload").toHaveValue("Stableford");
      // Scoring speaks for every round: points off handicap for Round 1, and Gross, chosen there, is Round 2's alone.
      await expect(rounds.row("scoring"), "Scoring does not say Round 1 is points, off handicap").toContainText("Round 1: points, net. Round 2: net.");
      await pressRadio((await rounds.change("scoring")).getByRole("radio", { name: /^Gross No handicap strokes/ }));
      await rounds.save("Save scoring").click();
      await expect.poll(async () => (await stored(1)).scoringBasis, { message: "CONTROL: Gross was stored for no round" }).toBe("gross");
      expect((await stored(0)).scoringBasis, "a Stableford was put on Gross").toBe("net");
      await expect(rounds.row("scoring"), "a Stableford reads Gross").toContainText("Round 1: points, net. Round 2: gross.");
    } else {
      card = await openRound(page, stages[0].id);
      await expect(card.getByLabel("Format for Round 1"), "the format did not survive a reload").toHaveValue("Stableford");
      await expect(card.getByText(/Off handicap — points are worked out after each player/)).toBeVisible();
      await expect(card.getByRole("radiogroup", { name: "Handicap for Round 1" }), "a Stableford is offered Gross").toHaveCount(0);
    }

    // ── a round with a card in it: its format is NOT changed (J12, state machine PR 7b; the Golf Pro's
    //    Q5 — refused both ways), and the reason is said under the picker, which is shut ──
    await returnCard(event.id, stages[1].id, players[0].id);
    const why = "Round 2 was scored as Stroke Play; its cards would mean something else. Clear its scores on Score entry first.";
    await gotoStages(page);
    rounds = await newRoundsDrawn(page);
    if (rounds) {
      // The line opens for the round's day: its format is a sentence with the reason after it, and there is no picker.
      const line = rounds.round("Round 2");
      card = await rounds.change(line);
      const said = card.locator("[data-round-settings-text]");
      await centre(said);
      await expect(said).toContainText(`Stroke play, 18 holes. ${why}`);
      await expect(card.getByRole("combobox", { name: /format/i }), "a played round's format is offered to be changed").toHaveCount(0);
      await saidBeside(said, line.locator(".c-lab").first(), "the format of a round with a card in it");
    } else {
      card = await openRound(page, stages[1].id);
      const second = card.getByLabel("Format for Round 2");
      await centre(second);
      await expect(second, "a played round's format is offered to be changed").toBeDisabled();
      await expect(second).toHaveValue("Stroke Play");
      const refused = card.getByTestId("format-door");
      await expect(refused).toHaveText(why);
      await saidBeside(refused, second, "the format of a round with a card in it");
    }
    expect((await stored(1)).format, "a played round's format changed").toBe("Stroke Play");
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a published round is not made Stableford at a course with no stroke index, and one already so shows words in place of points", async ({ page, context, baseURL, browser }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("no-index", testInfo.project.name);
  const club = await makeClub(mark);
  // A visitor with no sign-in, on a phone or a laptop of his own.
  const anon = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const links = await prisma.course.create({
      data: { organizationId: club.orgId, name: `${mark} links`, city: "", pars: JSON.stringify(CARD_PARS), yards: "[]", strokeIndex: JSON.stringify(CARD_PARS.map(() => 0)), source: "imported" },
    });
    const { event, stages, players } = await makeEvent(club, "Spring Medal", {
      status: "live",
      stages: [{ scoringBasis: "gross" }],
      event: { courseId: links.id, course: links.name, customPars: "", customStrokeIndex: "", leaderboardVisibility: "public" },
    });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: links.id } });
    await signIn(context, baseURL!, club, event.id);
    const stored = async () => prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id }, select: { format: true, scoringBasis: true } });

    await test.step("she chooses Stableford: refused under the picker, which goes back, and nothing is written", async () => {
      const why = `Round 1 stays Stroke Play: ${links.name} has no course card with par and stroke index. Add the card in the course library on Event details, then change the format again.`;
      await gotoStages(page);
      const rounds = await newRoundsDrawn(page);
      if (rounds) {
        // The new look stores nothing until Save: refused beside that press, and the choice she had not saved goes with Cancel.
        const line = rounds.round("Round 1");
        const chosen = (await rounds.change(line)).getByLabel("Format", { exact: true });
        await expect(chosen).toHaveValue("Stroke Play");
        await live(chosen);
        await chosen.selectOption("Stableford");
        await rounds.save("Save Round 1").click();
        await expect(rounds.refusal(), "the change was not refused in words").toHaveText(why, { timeout: 20_000 });
        await saidBeside(rounds.refusal(), rounds.save("Save Round 1"), "a format the course card cannot score");
        expect(await stored()).toEqual({ format: "Stroke Play", scoringBasis: "gross" });
        await rounds.dock().getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(line, "the line shows a format the round has not got").toContainText("Stroke play, 18 holes");
        return;
      }
      const card = await openRound(page, stages[0].id);
      const picker = card.getByLabel("Format for Round 1");
      await centre(picker);
      await expect(picker).toHaveValue("Stroke Play");
      await live(picker);
      await picker.selectOption("Stableford");
      const refused = card.getByText(why, { exact: true });
      await expect(refused, "the change was not refused in words").toBeVisible({ timeout: 20_000 });
      await saidBeside(refused, picker, "a format the course card cannot score");
      await expect(picker, "the picker shows a format the round has not got").toHaveValue("Stroke Play");
      expect(await stored()).toEqual({ format: "Stroke Play", scoringBasis: "gross" });
    });

    // A round changed before that was asked, with two cards in: as the rows of 24 Dec 2026 hold one.
    await prisma.stage.update({ where: { id: stages[0].id }, data: { format: "Stableford", scoringBasis: "net", handicapAllowance: 100 } });
    for (const p of players.slice(0, 2)) await returnCard(event.id, stages[0].id, p.id);
    const words = `Round 1's points can't be worked out yet: ${links.name} has no stroke index on its card. The scores entered are kept.`;

    await test.step("the leaderboard says so, and gives nobody points", async () => {
      await page.goto(`/leaderboard?bust=${Date.now()}`);
      await expect(page.locator("[data-board-waits]"), "the leaderboard shows points nobody was given strokes for").toHaveText(words, { timeout: 30_000 });
      await expect(page.locator("table.table"), "a table stands beside the words").toHaveCount(0);
    });

    await test.step("so does the board a visitor opens", async () => {
      const visitor = await anon.newPage();
      watchPageErrors(visitor, errors, "visitor");
      await visitor.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
      await expect(visitor.locator("[data-board-waits]"), "the public board shows points nobody was given strokes for").toHaveText(words, { timeout: 30_000 });
      await expect(visitor.locator("li[data-flip-key]"), "somebody is placed on it").toHaveCount(0);
    });
  } finally {
    await anon.close().catch(() => {});
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a round made nine holes counts back over a nine, and a round with cards keeps its length", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("holes", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages, players } = await makeEvent(club, "Twilight Medal", { stages: [{}, {}] });
    await returnCard(event.id, stages[1].id, players[0].id);
    await returnCard(event.id, stages[1].id, players[1].id);
    await signIn(context, baseURL!, club, event.id);
    const holesOf = async (i: number) => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[i].id } })).holes;
    const tieLine = (card: ReturnType<typeof page.locator>) => card.locator("span", { hasText: /^Level on the round/ }).first();

    await gotoStages(page);
    const rounds = await newRoundsDrawn(page);
    if (rounds) {
      const lengthOf = async (label: string) => (await rounds.change(rounds.round(label))).getByRole("radiogroup", { name: "How many holes?" });
      const tie = async () => rounds.change("ties");
      // Eighteen holes count back over the last nine, six, three and one.
      await expect(await tie()).toContainText("the last 9 holes, the last 6, the last 3, and the final hole.");
      await pressRadio((await lengthOf("Round 1")).getByRole("radio", { name: /^9\sholes$/ }));
      await rounds.saveAndWait("Save Round 1", "Round 1 saved.");
      expect(await holesOf(0), "nine holes was not stored").toBe(9);

      await rounds.reload();
      await expect((await lengthOf("Round 1")).getByRole("radio", { name: /^9\sholes$/ }), "nine holes did not survive a reload").toBeChecked();
      // A nine is played on one of the two nines, and the line says which.
      await expect(rounds.editorOf(rounds.round("Round 1")).getByRole("radio", { name: "Front nine" })).toBeChecked();
      // And a nine counts back over the last six, three and one: there is no "last nine" of a nine. Each length has its own words.
      const nine = (await tie()).locator(".r-part").filter({ has: page.getByRole("heading", { name: "Round 1", exact: true }) });
      await expect(nine, "a nine-hole round's countback").toContainText("the last 6 holes, the last 3, and the final hole.");
      await expect(nine).not.toContainText("last 9");

      // ── the round with two cards in it: its length is read there, shut, with the reason once under it and the way to Score entry ──
      const holes2 = await lengthOf("Round 2");
      await centre(holes2);
      await expect(holes2.getByRole("radio", { name: /^9\sholes$/ }), "a played round's holes are offered to be changed").toBeDisabled();
      await expect(holes2.getByRole("radio", { name: /^18\sholes$/ })).toBeDisabled();
      await expect(holes2.getByRole("radio", { name: /^18\sholes$/ })).toBeChecked();
      const why = rounds.editorOf(rounds.round("Round 2")).locator("[data-holes-door]");
      await expect(why).toHaveText("Round 2 has scores; at another length its cards would mean something else. Clear its scores on Score entry first.");
      await expect(why.getByRole("link", { name: "Score entry", exact: true })).toHaveAttribute("href", new RegExp(`^/entry\\?round=${stages[1].id}`));
      await saidBeside(why, holes2, "the holes of a round with cards in it");
      expect(await holesOf(1), "a played round's holes changed").toBe(18);
      expect(errors, errors.join("\n")).toEqual([]);
      return;
    }
    let card = await openRound(page, stages[0].id);
    await openCustomize(card);
    // Eighteen holes count back over the last nine, six, three and one.
    await expect(tieLine(card)).toContainText("the better last nine, then the last six, the last three and the last hole");
    await pick(card.getByRole("radiogroup", { name: "Holes for Round 1" }), "9");
    await expect.poll(() => holesOf(0), { message: "nine holes was not stored" }).toBe(9);

    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(card.getByRole("radiogroup", { name: "Holes for Round 1" }).getByRole("radio", { name: "9", exact: true }), "nine holes did not survive a reload").toBeChecked();
    // A nine is played on one of the two nines, and the card says which.
    await expect(card.getByLabel("Which nine")).toHaveValue("front");
    // And a nine counts back over the last six, three and one — there is no "last nine" of a nine.
    await openCustomize(card);
    await expect(tieLine(card), "a nine-hole round's countback").toContainText("the better last six, then the last three and the last hole");
    await expect(tieLine(card)).not.toContainText("last nine");

    // ── the round with two cards in it: its holes are NOT changed (8 Nov, format-like under the
    //    rounds rule) — the choice is shut, and the reason said beside it ──
    card = await openRound(page, stages[1].id);
    const holes2 = card.getByRole("radiogroup", { name: "Holes for Round 2" });
    await centre(holes2);
    await expect(holes2.getByRole("radio", { name: "9", exact: true }), "a played round's holes are offered to be changed").toBeDisabled();
    await expect(holes2.getByRole("radio", { name: "18", exact: true })).toBeChecked();
    const refused = card.getByTestId("holes-door");
    await expect(refused).toHaveText("Round 2 has scores; at another length its cards would mean something else. Clear its scores on Score entry first.");
    await saidBeside(refused, holes2, "the holes of a round with cards in it");
    expect(await holesOf(1), "a played round's holes changed").toBe(18);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a round's day is moved, and on the free plan a day a week away is refused beside the date", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("played", testInfo.project.name);
  // A new club on the free plan, which the Par terms apply to: a tournament's rounds fall within seven days.
  const club = await makeClub(mark, { plan: "free", planTermsApply: true });
  try {
    const first = addDays(dayIn(""), 20);
    const { event, stages } = await makeEvent(club, "Captain’s Day", { stages: [{ playedOn: first }, {}] });
    await signIn(context, baseURL!, club, event.id);
    const playedOn = async (i: number) => (await prisma.stage.findUniqueOrThrow({ where: { id: stages[i].id } })).playedOn;

    await gotoStages(page);
    const rounds = await newRoundsDrawn(page);
    if (rounds) {
      // The new look: the day is on the round's line and is stored by its Save; a refusal is said beside that press.
      const dayOf = async (label: string) => (await rounds.change(rounds.round(label))).getByLabel("Day", { exact: true });
      let day = await dayOf("Round 1");
      await expect(day).toHaveValue(first);
      await day.fill(addDays(first, 1));
      await rounds.saveAndWait("Save Round 1", "Round 1 saved.");
      expect(await playedOn(0), "the new day was not stored").toBe(addDays(first, 1));
      await rounds.reload();
      await expect(await dayOf("Round 1"), "the day did not survive a reload").toHaveValue(addDays(first, 1));
      await rounds.dock().getByRole("button", { name: "Cancel", exact: true }).click();

      day = await dayOf("Round 2");
      await day.fill(addDays(first, 13));
      await rounds.save("Save Round 2").click();
      await expect(rounds.refusal(), "a date the plan refuses was not refused in words").toContainText("rounds fall within 7 days", { timeout: 20_000 });
      await saidBeside(rounds.refusal(), rounds.save("Save Round 2"), "a date outside the free plan's week");
      expect(await playedOn(1), "the refused date was stored").toBe("");
      await rounds.dock().getByRole("button", { name: "Cancel", exact: true }).click();
      day = await dayOf("Round 2");
      await expect(day, "the refused date stayed in the box").toHaveValue("");

      await day.fill(addDays(first, 5));
      await rounds.saveAndWait("Save Round 2", "Round 2 saved.");
      expect(await playedOn(1), "a date within the week was not stored").toBe(addDays(first, 5));
      await expect(rounds.refusal(), "the refusal stayed after an accepted date").toHaveCount(0);
      expect(errors, errors.join("\n")).toEqual([]);
      return;
    }
    let card = await openRound(page, stages[0].id);
    const day1 = card.getByLabel("Date Round 1 is played");
    await expect(day1).toHaveValue(first);
    await day1.fill(addDays(first, 1));
    await expect.poll(() => playedOn(0), { message: "the new day was not stored" }).toBe(addDays(first, 1));
    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(card.getByLabel("Date Round 1 is played"), "the day did not survive a reload").toHaveValue(addDays(first, 1));

    // ── a second round twelve days after the first: refused, and said beside the date ──
    card = await openRound(page, stages[1].id);
    const day2 = card.getByLabel("Date Round 2 is played");
    await centre(day2);
    await day2.fill(addDays(first, 13));
    const refused = card.getByRole("alert").filter({ hasText: "rounds fall within 7 days" });
    await expect(refused, "a date the plan refuses was not refused in words").toBeVisible();
    await saidBeside(refused, day2, "a date outside the free plan's week");
    await expect(day2, "the refused date stayed in the box").toHaveValue("");
    expect(await playedOn(1), "the refused date was stored").toBe("");

    // Within the week: kept.
    await day2.fill(addDays(first, 5));
    await expect.poll(() => playedOn(1), { message: "a date within the week was not stored" }).toBe(addDays(first, 5));
    await expect(refused, "the refusal stayed after an accepted date").toBeHidden();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("every undated round is dated in one go, in running order, and the free plan refuses a fortnight beside the button", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("season", testInfo.project.name);
  const parMark = markFor("season-par", testInfo.project.name);
  const club = await makeClub(mark);
  const par = await makeClub(parMark, { plan: "free", planTermsApply: true });
  try {
    const start = addDays(dayIn(""), 9);
    const fixed = addDays(start, 40);
    // Round 2 already has its day; Rounds 1 and 3 have none.
    const { event, stages } = await makeEvent(club, "Thursday League", { stages: [{}, { playedOn: fixed }, {}] });
    await signIn(context, baseURL!, club, event.id);
    const days = async () =>
      (await prisma.stage.findMany({ where: { eventId: event.id }, orderBy: { position: "asc" } })).map((s) => s.playedOn);

    const parEvent = await makeEvent(par, "Open Week", { stages: [{}, {}] });
    const parDays = async () =>
      (await prisma.stage.findMany({ where: { eventId: parEvent.event.id }, orderBy: { position: "asc" } })).map((s) => s.playedOn);
    const DATED = /^2 rounds dated, the first on .+\. Players now see them on their calendar\.$/;

    await gotoStages(page);
    const rounds = await newRoundsDrawn(page);
    if (rounds) {
      await expect(rounds.row("dates"), "Rounds & formats does not say two rounds have no day").toContainText(/2\srounds\shave\sno\sday/);
      const dates = await rounds.change("dates");
      await dates.getByLabel("First round on").fill(start);
      await expect(dates.getByLabel("How often")).toHaveValue("7");
      await dates.getByRole("button", { name: "Date 2 rounds", exact: true }).click();
      const answer = rounds.root().getByRole("status").filter({ hasText: DATED });
      await expect(answer, "dating the rounds said nothing on the screen").toBeVisible({ timeout: 20_000 });
      await expect(answer, "the answer is not where Date 2 rounds was pressed").toBeInViewport();
      // Running order, a week apart; the round that had a day keeps it.
      await expect.poll(days, { message: "the undated rounds were not dated a week apart, in order" }).toEqual([start, fixed, addDays(start, 7)]);
      await expect(rounds.row("dates"), "the line is still there with every round dated").toHaveCount(0);
      // Said once: its words leave the address, no press puts them away, and a fresh load does not say them again.
      await expect.poll(() => new URL(page.url()).searchParams.has("dated"), { message: "the answer's words stayed on the address" }).toBe(false);
      await rounds.reload();
      await expect(rounds.round("Round 1")).toBeVisible();
      await expect(answer, "a reload said the answer again").toHaveCount(0);
      const dayOf = async (label: string) => (await rounds.change(rounds.round(label))).getByLabel("Day", { exact: true });
      await expect(await dayOf("Round 3"), "Round 3's day did not survive a reload").toHaveValue(addDays(start, 7));
      await expect(await dayOf("Round 2"), "a round that had its day was moved").toHaveValue(fixed);

      // ── the free plan: a fortnight apart is refused, beside the button; a week is not ──
      await signIn(context, baseURL!, par, parEvent.event.id);
      await gotoStages(page);
      await rounds.ready();
      const week = await rounds.change("dates");
      await week.getByLabel("First round on").fill(start);
      await week.getByLabel("How often").selectOption("14");
      const go = week.getByRole("button", { name: "Date 2 rounds", exact: true });
      await centre(go);
      await go.click();
      const no = week.getByRole("alert").filter({ hasText: "rounds fall within 7 days" });
      await expect(no, "a fortnight's season on the free plan was not refused in words").toBeVisible();
      await saidBeside(no, go, "dating a season the free plan refuses");
      expect(await parDays(), "a refused season was stored").toEqual(["", ""]);
      await week.getByLabel("How often").selectOption("7");
      await go.click();
      await expect.poll(parDays, { message: "a week's season on the free plan was not dated" }).toEqual([start, addDays(start, 7)]);
      expect(errors, errors.join("\n")).toEqual([]);
      return;
    }
    const notice = page.getByRole("button", { name: /2 rounds have no date/ });
    await expect(notice, "Rounds & formats does not say two rounds have no date").toBeVisible();
    await notice.click();
    await page.getByLabel("First round on").fill(start);
    await expect(page.getByLabel("How often")).toHaveValue("7");
    const go = page.getByRole("button", { name: "Date 2 rounds", exact: true });
    await go.click();
    // THE ANSWER IS SAID WHERE THE PRESS WAS (2026-10-21). It was drawn inside the notice "2 rounds
    // have no date", which dating removed, so it was never seen; the notice now stays as the answer.
    const said = page.getByRole("status").filter({ hasText: DATED });
    await expect(said, "dating the rounds said nothing on the screen").toBeVisible({ timeout: 20_000 });
    await expect(said, "the answer is not where Date 2 rounds was pressed").toBeInViewport();
    // Running order, a week apart; the round that had a day keeps it.
    await expect.poll(days, { message: "the undated rounds were not dated a week apart, in order" }).toEqual([start, fixed, addDays(start, 7)]);
    // OK puts the answer away; the notice that was untrue is gone.
    await page.getByRole("link", { name: "OK", exact: true }).click();
    await expect(said).toHaveCount(0);

    await gotoStages(page);
    await expect(page.locator(`[id="round-${stages[0].id}"]`), "Rounds & formats has not drawn Round 1's card").toBeAttached();
    await expect(page.getByRole("button", { name: /rounds? (has|have) no date/ }), "the notice is still there with every round dated").toHaveCount(0);
    const r3 = await openRound(page, stages[2].id);
    await expect(r3.getByLabel("Date Round 3 is played"), "Round 3's day did not survive a reload").toHaveValue(addDays(start, 7));
    const r2 = await openRound(page, stages[1].id);
    await expect(r2.getByLabel("Date Round 2 is played"), "a round that had its day was moved").toHaveValue(fixed);

    // ── the free plan: a fortnight apart is refused, beside the button; a week is not ──
    await signIn(context, baseURL!, par, parEvent.event.id);
    await gotoStages(page);
    await page.getByRole("button", { name: /2 rounds have no date/ }).click();
    await page.getByLabel("First round on").fill(start);
    await page.getByLabel("How often").selectOption("14");
    const parGo = page.getByRole("button", { name: "Date 2 rounds", exact: true });
    await centre(parGo);
    await parGo.click();
    const refused = page.getByRole("alert").filter({ hasText: "rounds fall within 7 days" });
    await expect(refused, "a fortnight's season on the free plan was not refused in words").toBeVisible();
    await saidBeside(refused, parGo, "dating a season the free plan refuses");
    expect(await parDays(), "a refused season was stored").toEqual(["", ""]);

    await page.getByLabel("How often").selectOption("7");
    await parGo.click();
    await expect.poll(parDays, { message: "a week's season on the free plan was not dated" }).toEqual([start, addDays(start, 7)]);
  } finally {
    await dropClub(mark);
    await dropClub(parMark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("cards are due on the club's day, and a live round's scoring is kept open, closed early and put back", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("window", testInfo.project.name);
  // A club whose calendar day is not the server's right now, so a screen that asked the server what
  // day it is would draw a different answer from one that asked the club (CLAUDE.md, "The club's clock").
  const serverDay = dayIn("");
  const zone = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find((z) => dayIn(z) !== serverDay)!;
  const today = dayIn(zone);
  const yesterday = addDays(today, -1);
  testInfo.annotations.push({ type: "club clock", description: `${zone}: ${today} at the club, ${serverDay} at the server` });
  const club = await makeClub(mark, { timeZone: zone });
  try {
    // Live, played YESTERDAY at the club, and no card in yet: both days the walk moves the
    // deadline between are on or after the round's own day, which is all a deadline may be
    // (`dueBeforePlayed`, 2026-10-30).
    const { event, stages } = await makeEvent(club, "Monthly Medal", { status: "live", stages: [{ playedOn: yesterday, deadline: yesterday }] });
    await signIn(context, baseURL!, club, event.id);
    const row = async () => prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id } });
    const tag = (card: ReturnType<typeof page.locator>) => card.locator(".tag", { hasText: /Open —|Closed|Extended/ }).first();

    await gotoStages(page);
    const rounds = await newRoundsDrawn(page);
    if (rounds) {
      const onTheDay = () => rounds.change("on-the-day");
      const window = async (says: RegExp, when: string) => expect((await onTheDay()).locator(".tag").filter({ hasText: /Open —|Closed|Extended/ }).first(), when).toHaveText(says);
      const again = async () => {
        await gotoStages(page);
        await rounds.ready();
      };
      const ONCE = "Locked because the tournament is live.";
      // Launched, and nobody has scored: the round's format is still offered. What launch holds is said once, under the card's title.
      await expect((await rounds.change(rounds.round("Round 1"))).getByLabel("Format", { exact: true }), "launch alone shut an unscored round's format").toBeEnabled();
      await expect(rounds.root().locator("[data-rounds-locked]"), "the launched Rounds screen does not say why the rest is fixed").toHaveText(ONCE);
      await expect(rounds.root().getByText(ONCE), "the reason is said more than once").toHaveCount(1);
      await window(/Closed — the deadline has passed/, "cards were due yesterday at the club");

      // ── Cards in by: today at the club is still open there ──
      let due = (await rounds.change("deadlines")).getByLabel("Cards in by");
      await expect(due, "the day cards are due is behind the lock on a live round").toBeEnabled();
      await expect(due).toHaveValue(yesterday);
      await due.fill(today);
      await expect.poll(async () => (await row()).deadline, { message: "the day cards are due was not stored" }).toBe(today);
      await again();
      await window(/Open — scores can be entered/, `cards due ${today}, which is today at the club`);
      due = (await rounds.change("deadlines")).getByLabel("Cards in by");
      await expect(due, "the day cards are due did not survive a reload").toHaveValue(today);
      await due.fill(yesterday);
      await expect.poll(async () => (await row()).deadline).toBe(yesterday);

      // ── a day before the round is refused beside the box, and the box goes back ──
      await expect(due, "the box is still saving").toBeEnabled();
      await due.fill(addDays(yesterday, -1));
      await expect(rounds.editorOf(rounds.row("deadlines")).getByText("That's before the round is played. Pick the round's day or later.")).toBeVisible();
      await expect(due, "a refused date is left in the box as if it were kept").toHaveValue(yesterday);
      expect((await row()).deadline, "a deadline before the round's day was stored").toBe(yesterday);

      // ── the window: Keep it open, Close now, Follow the date ──
      await again();
      await window(/Closed — the deadline has passed/, "cards due yesterday again, after a reload");
      await (await onTheDay()).getByRole("button", { name: "Keep it open", exact: true }).click();
      await expect.poll(async () => (await row()).deadlineOverride, { message: "Keep it open stored nothing" }).toBe(false);
      await again();
      await window(/Extended past the deadline/, "kept open past the day, after a reload");
      await expect((await onTheDay()).getByText("Overriding the date", { exact: true })).toBeVisible();
      await (await onTheDay()).getByRole("button", { name: "Close Round 1 now" }).click();
      await expect.poll(async () => (await row()).deadlineOverride, { message: "Close Round 1 now stored nothing" }).toBe(true);
      await again();
      await window(/Closed early by the organizer/, "closed early, after a reload");
      await expect((await onTheDay()).getByText("No further scores for this round, whatever the date says.")).toBeVisible();
      await (await onTheDay()).getByRole("button", { name: "Follow the date", exact: true }).click();
      await expect.poll(async () => (await row()).deadlineOverride, { message: "Follow the date did not clear the override" }).toBe(null);
      await again();
      await window(/Closed — the deadline has passed/, "following the date again");
      await expect((await onTheDay()).getByRole("button", { name: "Follow the date", exact: true }), "Follow the date is offered while already following it").toBeDisabled();
      expect(errors, errors.join("\n")).toEqual([]);
      return;
    }
    let card = await openRound(page, stages[0].id);
    // Launched, and nobody has scored: the round's format is still offered, and so are the day's
    // controls. Until J12 PR 7b launch alone shut the format; now the rounds rule judges a change by
    // what it would invalidate, and an unscored round's format invalidates nothing (the PR's
    // decision 4). A SCORED round's format is shut, with its reason: the first test in this file,
    // and `round-changes-after-scores.spec.ts`. What launch still holds is said on the banner.
    await expect(card.getByLabel("Format for Round 1"), "launch alone shut an unscored round's format").toBeEnabled();
    await expect(card.getByTestId("format-door"), "an unscored round's format gives a reason it is shut").toHaveCount(0);
    await expect(page.getByRole("region", { name: "Locked" }), "the launched Rounds screen does not say what stays locked").toContainText("Locked because the tournament is live.");
    await expect(tag(card), "cards were due yesterday at the club").toHaveText(/Closed — the deadline has passed/);

    // ── Cards in by: today at the club is still open there ──
    await openCustomize(card);
    const due = card.getByLabel("Cards in by");
    await expect(due, "the day cards are due is behind the lock on a live round").toBeEnabled();
    await expect(due).toHaveValue(yesterday);
    await due.fill(today);
    await expect.poll(async () => (await row()).deadline, { message: "the day cards are due was not stored" }).toBe(today);
    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(tag(card), `cards due ${today}, which is today at the club`).toHaveText(/Open — scores can be entered/);
    await openCustomize(card);
    await expect(card.getByLabel("Cards in by"), "the day cards are due did not survive a reload").toHaveValue(today);
    await card.getByLabel("Cards in by").fill(yesterday);
    await expect.poll(async () => (await row()).deadline).toBe(yesterday);
    await expect(tag(card)).toHaveText(/Closed — the deadline has passed/);

    // ── a day before the round is refused beside the box, and the box goes back ──
    await card.getByLabel("Cards in by").fill(addDays(yesterday, -1));
    await expect(card.getByText("That's before the round is played. Pick the round's day or later.")).toBeVisible();
    await expect(card.getByLabel("Cards in by"), "a refused date is left in the box as if it were kept").toHaveValue(yesterday);
    expect((await row()).deadline, "a deadline before the round's day was stored").toBe(yesterday);

    // ── the window: Keep it open, Close now, Follow the date ──
    await card.getByRole("button", { name: "Keep it open", exact: true }).click();
    await expect.poll(async () => (await row()).deadlineOverride, { message: "Keep it open stored nothing" }).toBe(false);
    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(tag(card), "kept open past the day, after a reload").toHaveText(/Extended past the deadline/);
    await expect(card.getByText("Overriding the date", { exact: true })).toBeVisible();

    await card.getByRole("button", { name: "Close Round 1 now" }).click();
    await expect.poll(async () => (await row()).deadlineOverride, { message: "Close Round 1 now stored nothing" }).toBe(true);
    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(tag(card), "closed early, after a reload").toHaveText(/Closed early by the organizer/);
    await expect(card.getByText("No further scores for this round, whatever the date says.")).toBeVisible();

    await card.getByRole("button", { name: "Follow the date", exact: true }).click();
    await expect.poll(async () => (await row()).deadlineOverride, { message: "Follow the date did not clear the override" }).toBe(null);
    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(tag(card)).toHaveText(/Closed — the deadline has passed/);
    await expect(card.getByRole("button", { name: "Follow the date", exact: true }), "Follow the date is offered while already following it").toBeDisabled();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a cut taken per flight is the top two of each of two flights, and back across the field", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("cut", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const { event, stages } = await makeEvent(club, "Club Championship", { stages: [{}, {}], players: 8, flights: 2 });
    await signIn(context, baseURL!, club, event.id);
    const next = async () => prisma.stage.findUniqueOrThrow({ where: { id: stages[1].id } });

    await gotoStages(page);
    const rounds = await newRoundsDrawn(page);
    if (rounds) {
      let cut = await rounds.change("cut");
      await pressRadio(cut.getByRole("radio", { name: /^The top players\b/ }));
      await cut.getByLabel("How many go through").fill("2");
      await pressRadio(cut.getByRole("radiogroup", { name: "Where is the cut counted?" }).getByRole("radio", { name: "In each flight" }));
      expect((await next()).cutEnabled, "CONTROL: nothing is stored before Save").toBe(false);
      await rounds.saveAndWait("Save the cut", "The cut is saved.");
      expect(await next(), "the cut was not stored as chosen").toMatchObject({ cutEnabled: true, cutMode: "count", cutCount: 2, cutScope: "perFlight" });
      // Two from each of two flights is four of the eight entered.
      for (const when of ["after Save", "after a reload"]) {
        await expect(rounds.row("cut"), when).toContainText(/^Cut\s*Top\s2\sin\seach\sflight\sand\sties\splay\sRound\s2/);
        await expect(rounds.row("cut"), when).toContainText("4 of the 8 entered");
        await rounds.reload();
      }
      cut = await rounds.change("cut");
      await expect(cut.getByRole("radio", { name: "In each flight" }), "the flights did not survive a reload").toBeChecked();
      await pressRadio(cut.getByRole("radio", { name: "Across the field" }));
      await rounds.saveAndWait("Save the cut", "The cut is saved.");
      expect((await next()).cutScope, "Across the field was not stored").toBe("overall");
      await rounds.reload();
      await expect(rounds.row("cut")).toContainText("2 of the 8 entered");
      expect(errors, errors.join("\n")).toEqual([]);
      return;
    }
    let card = await openRound(page, stages[0].id);
    await live(card.getByRole("checkbox", { name: "Cut the field for Round 2" }));
    await card.getByRole("checkbox", { name: "Cut the field for Round 2" }).check();
    await expect.poll(async () => (await next()).cutEnabled, { message: "the cut was not switched on" }).toBe(true);
    const count = card.getByLabel("Players who make the cut for Round 2");
    await count.fill("2");
    await count.blur();
    await expect.poll(async () => (await next()).cutCount).toBe(2);

    const where = card.getByRole("radiogroup", { name: "Where the cut for Round 2 applies" });
    await pick(where, "Per flight");
    await expect.poll(async () => (await next()).cutScope, { message: "Per flight was not stored" }).toBe("perFlight");
    // Two from each of two flights is four of the eight entered.
    const sentence = card.getByText(/The top 2 in each of 2 flights play Round 2 — 4 of the 8 entered/);
    await expect(sentence).toBeVisible();

    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(card.getByRole("radiogroup", { name: "Where the cut for Round 2 applies" }).getByRole("radio", { name: "Per flight", exact: true }), "Per flight did not survive a reload").toBeChecked();
    await expect(card.getByText(/The top 2 in each of 2 flights play Round 2 — 4 of the 8 entered/)).toBeVisible();

    await pick(card.getByRole("radiogroup", { name: "Where the cut for Round 2 applies" }), "Overall");
    await expect.poll(async () => (await next()).cutScope, { message: "Overall was not stored" }).toBe("overall");
    await gotoStages(page);
    card = await openRound(page, stages[0].id);
    await expect(card.getByText(/^2 of the 8 entered play Round 2/)).toBeVisible();
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("a handicap set for one round is used in the later eighteen-hole round and not in a nine", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("hcp", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    // Two eighteens and a nine. A course handicap is strokes for one length of round (Rules of
    // Handicapping 6.1), so an eighteen-hole figure carried onto a nine would be the wrong number.
    const { event, stages, players } = await makeEvent(club, "Summer Series", { stages: [{}, {}, { holes: 9 }], players: 3 });
    await signIn(context, baseURL!, club, event.id);
    const who = players[1];
    const overrideIn = async (i: number) =>
      (await prisma.roundHandicap.findFirst({ where: { stageId: stages[i].id, playerId: who.id } }))?.override ?? null;
    /** The round's own handicaps: under Customize on its card, or the Handicaps line of the new look with that round chosen. */
    const handicapsOf = async (i: number) => {
      const rounds = await newRoundsDrawn(page);
      if (!rounds) {
        const card = await openRound(page, stages[i].id);
        await openCustomize(card);
        return card;
      }
      const line = await rounds.change("handicaps");
      const which = line.getByLabel("Which round?");
      await live(which);
      await which.selectOption(stages[i].id);
      await expect(line.locator(`[data-round-part="${stages[i].id}"]`), `the handicaps are not Round ${i + 1}'s`).toBeVisible();
      return line;
    };
    const editorFor = async (card: ReturnType<typeof page.locator>) => {
      const open = card.getByRole("button", { name: "Change a player's handicap", exact: true });
      await open.click();
      await card.getByRole("button", { name: `Change ${who.name}'s handicap`, exact: true }).click();
    };

    await gotoStages(page);
    let card = await handicapsOf(0);
    await editorFor(card);
    await card.getByRole("textbox", { name: "Strokes in Round 1", exact: true }).fill("14");
    await card.getByRole("button", { name: "Save for Round 1", exact: true }).click();
    await expect.poll(() => overrideIn(0), { message: "the round's figure was not stored" }).toBe(14);
    await expect(card.getByText(`Done. ${who.name} plays off 14 in Round 1.`)).toBeVisible();

    await card.getByRole("button", { name: `Change ${who.name}'s handicap`, exact: true }).click();
    const carry = card.getByRole("button", { name: "Use in later rounds too", exact: true });
    await carry.click();
    await expect.poll(() => overrideIn(1), { message: "the figure did not reach the next eighteen-hole round" }).toBe(14);
    expect(await overrideIn(2), "an eighteen-hole figure was carried onto a nine-hole round").toBe(null);
    // The nine is left for its length, and the sentence says so — it used to say "has cards in or is
    // on other tees", neither of which the nine is (2026-10-21).
    const said = card.getByRole("status").filter({
      hasText: "Set on 1 later round; 1 is on another course, other tees or a different number of holes, where these strokes mean something else.",
    });
    await expect(said, "the carry did not say what it did, or gave the wrong reason for the round it left").toBeVisible();
    await saidBeside(said, card.getByText(who.name, { exact: true }).first(), "what Use in later rounds too did");

    // Read back on the rounds themselves.
    await gotoStages(page);
    card = await handicapsOf(1);
    await card.getByRole("button", { name: "Change a player's handicap", exact: true }).click();
    const line = card.locator("div", { has: page.locator("span", { hasText: who.name }) }).last();
    await expect(line, "Round 2 does not say the figure was set for it").toContainText("set for this round, in place of");
    card = await handicapsOf(2);
    await card.getByRole("button", { name: "Change a player's handicap", exact: true }).click();
    const nineLine = card.locator("div", { has: page.locator("span", { hasText: who.name }) }).last();
    await expect(nineLine, "the nine says a figure was set for it").not.toContainText("set for this round");
    expect(NAMES).toContain(who.name);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/**
 * WHICH NINE KEEPS THE ROUND'S TEES (QA Director, item 1, 14 Nov). The secretary sets a
 * nine-hole round's tees on Score entry, then chooses Which nine on Rounds & formats. That
 * screen sends the course and the nine and no tees, and `setStageCourse` used to write the
 * tees as null on every such call: the round fell back to the tournament's set, and a player
 * of 18.4 played off 10 where the committee's Blue gives 12 (worked in
 * `a-rounds-tees-survive-its-nine.audit.test.ts`). Read back from the database and from
 * Score entry after the nine changes, both ways.
 */
test("choosing Which nine keeps the tees the round was given on Score entry", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = markFor("ninetees", testInfo.project.name);
  const club = await makeClub(mark);
  try {
    const course = await prisma.course.create({
      data: {
        organizationId: club.orgId,
        name: `${mark} Ferny Rigg`,
        pars: JSON.stringify(CARD_PARS),
        yards: JSON.stringify(CARD_PARS.map((p) => p * 100)),
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    });
    const set = (name: string, courseRating: number, slopeRating: number, position: number) =>
      prisma.tee.create({ data: { courseId: course.id, name, courseRating, slopeRating, par: CARD_PARS.reduce((a, b) => a + b, 0), position } });
    const [blue, white] = await Promise.all([set("Blue", 73.4, 135, 0), set("White", 71.2, 126, 1)]);
    const { event, stages } = await makeEvent(club, "Twilight Nine", {
      status: "live",
      stages: [{ holes: 9, format: "Stableford" }],
      event: { courseId: course.id, defaultTeeId: white.id, course: course.name },
    });
    await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
    const round = stages[0];
    await prisma.stage.update({ where: { id: round.id }, data: { courseId: course.id, nine: "front" } });
    const stored = async () => prisma.stage.findUniqueOrThrow({ where: { id: round.id }, select: { nine: true, teeId: true, courseId: true } });
    // Read from the fixture: a nine on the front, at the course, on no tees of its own, no card in.
    expect(await stored()).toEqual({ nine: "front", teeId: null, courseId: course.id });
    expect(await prisma.scorecard.count({ where: { stageId: round.id } })).toBe(0);
    await signIn(context, baseURL!, club, event.id);

    /** Score entry's Tees box for the round. */
    const entryTees = async () => {
      await page.goto(`/entry?round=${round.id}&bust=${Date.now()}`);
      await expect(page.locator("main h1")).toBeVisible();
      const tees = page.locator("main label").filter({ hasText: "decides the shots" }).locator("select");
      await expect(tees, "Score entry draws no Tees box for this round").toHaveCount(1);
      await centre(tees);
      return tees;
    };

    // Score entry: the round goes on Blue.
    let tees = await entryTees();
    await expect(tees).toBeEnabled();
    await live(tees);
    await tees.selectOption(blue.id);
    await expect.poll(async () => (await stored()).teeId, { timeout: 20_000, message: "Score entry did not store Blue" }).toBe(blue.id);

    // Rounds & formats: Which nine → Back, then → Front.
    for (const nine of ["back", "front"]) {
      await gotoStages(page);
      const rounds = await newRoundsDrawn(page);
      if (rounds) {
        const line = await rounds.change(rounds.round("Round 1"));
        await pressRadio(line.getByRole("radio", { name: nine === "back" ? "Back nine" : "Front nine" }));
        await rounds.saveAndWait("Save Round 1", "Round 1 saved.");
      } else {
        const card = await openRound(page, round.id);
        const which = card.getByLabel("Which nine");
        await centre(which);
        await expect(which).toBeEnabled();
        await live(which);
        await which.selectOption(nine);
      }
      await expect.poll(async () => (await stored()).nine, { timeout: 20_000, message: `the ${nine} nine was not stored` }).toBe(nine);
      expect((await stored()).teeId, `choosing the ${nine} nine wiped the round's tees`).toBe(blue.id);
    }

    // And Score entry still names Blue, not the tournament's White.
    tees = await entryTees();
    await expect(tees, "Score entry no longer shows the tees the round was given").toHaveValue(blue.id);
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

// RD-08: the same job through the redesigned card (`consoleUrl("/stages", "build")`). The old screen's tests above go with it at R17.
test.describe("@redesign", () => {
  test("a round's format and holes are changed on its line and kept", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("redesign-format", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event, stages } = await makeEvent(club, "Spring Medal", { stages: [{ playedOn: "2099-06-12" }, { playedOn: "2099-06-13" }] });
      await signIn(context, baseURL!, club, event.id);
      const stored = async () => prisma.stage.findUniqueOrThrow({ where: { id: stages[0].id } });
      const screen = new RoundsScreen(page);
      await screen.open();
      const editor = await screen.change(screen.round("Round 1"));
      const format = editor.getByLabel("Format", { exact: true });
      await expect(format).toHaveValue("Stroke Play");
      await live(format);
      await format.selectOption("Stableford");
      await pressRadio(editor.getByRole("radio", { name: "9 holes" }));
      expect((await stored()).format, "the choice was written before Save was pressed").toBe("Stroke Play");
      await screen.saveAndWait("Save Round 1", "Round 1 saved.");
      await expect.poll(async () => (await stored()).format, { message: "the format chosen was not stored" }).toBe("Stableford");
      await expect.poll(async () => (await stored()).holes, { message: "nine holes was not stored before the reload" }).toBe(9);
      await screen.reload();
      await expect(screen.round("Round 1"), "the format and holes did not survive a reload").toContainText("Stableford, 9 holes");
      await expect(screen.round("Round 2"), "Round 2 was changed with it").toContainText("Stroke play, 18 holes");
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  // The old builder explained its types behind an ⓘ. The card asks what is being played, and says what each answer is beside it.
  test("adding matches asks how they are made, says so when Save is pressed too soon, and adds what was chosen", async ({ page, context, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor("redesign-info", testInfo.project.name);
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Medal", { stages: [{}] });
      await signIn(context, baseURL!, club, event.id);
      const rounds = () => prisma.stage.findMany({ where: { eventId: event.id }, orderBy: { position: "asc" }, select: { type: true, format: true } });
      const screen = new RoundsScreen(page);
      await screen.open();
      const adding = await screen.add();
      await pressRadio(adding.getByRole("radio", { name: /^Match play\b/ }));
      await screen.save("Add Round 2").click();
      await expect(screen.refusal()).toContainText("Choose how the matches are made: a knockout, or everybody plays everybody.");
      expect(await rounds(), "a round was added before its matches were chosen").toHaveLength(1);

      await pressRadio(adding.getByRole("radio", { name: /^Everybody plays everybody\b/ }));
      await expect(adding.getByLabel("Format", { exact: true })).toHaveValue("Match Play");
      await adding.getByLabel("Day", { exact: true }).fill("2099-06-13");
      await screen.saveAndWait("Add Round 2", "The round is added.");
      await expect.poll(rounds, { message: "the round robin was not added before the reload" }).toHaveLength(2);
      await screen.reload();
      await expect(screen.round("Round 2")).toContainText("Round robin, match play, 18 holes");
      expect((await rounds())[1]).toEqual({ type: "Round Robin", format: "Match Play" });
    } finally {
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
