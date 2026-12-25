import { test, expect, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, dropClub, makeEvent, signIn, centre } from "./rounds-fixture";
import { noResult } from "../src/lib/domain/clear-scores";
import { marginToHoles } from "../src/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "../src/lib/domain/result-only";

/**
 * A SCORE TYPED AS AN EARLIER SAVE IS ANSWERED STAYS ON THE CARD (24 Dec 2026, the 5 lost at the 16th on the iPhone's engine).
 *
 * The secretary types one player's card of a match straight down on Score entry's full card. Every hole is saved as it is typed,
 * one save at a time, and each answer redraws the card. Here the club has each save at once and its ANSWER waits, and is let go
 * just as the next box is typed into: so every box but the first is typed as the card is redrawn.
 *
 *   text put in     `fill`: the text arrives with no key pressed before it, as a paste, a password keeper or a voice puts it in
 *   real keys       `pressSequentially`: a key goes down, the figure is written, the key comes up, as at a desk
 *
 * Both must leave eighteen figures on the screen and the same eighteen at the club. One red and the other green says which of the
 * two a person can reach. The message counts the blank boxes and names their holes.
 *
 * WHAT IT CANNOT PROMISE: the moment inside the browser is the browser's own. Each box is one chance, so a green run on a card
 * that loses figures is possible; the case with nothing left to chance is `a-figure-the-box-was-put-back-over.test.tsx`.
 */
const WALKED = ["desktop", "phone"];
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [2, 1, 3, 10, 15, 5, 17, 9, 13, 8, 4, 12, 6, 16, 7, 18, 11, 14];
/** One figure a hole and never a 1, which waits for a second: so each box is one score, and one save. */
const SCORES = [5, 6, 4, 5, 4, 5, 3, 4, 6, 5, 4, 3, 5, 7, 4, 5, 6, 4];
const ANN = "zzAnn Moor";
const BEA = "zzBea Holt";

test.describe.configure({ timeout: 120_000 });
// The answers are held by `page.route`, which a service worker would go round.
test.use({ actionTimeout: 15_000, serviceWorkers: "block" });
test.beforeAll(async () => {
  await dropClub("zz-stays-").catch(() => {});
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

/** A live net match of two players on one course, kept on full cards. */
async function oneMatch(mark: string) {
  const club = await makeClub(mark);
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${mark} Rowan Hill`,
      city: "Invented Bay",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(PARS.map((p) => p * 95)),
      strokeIndex: JSON.stringify(SI),
      source: "manual",
    },
  });
  const { event, stages, flights, players } = await makeEvent(club, "Matchplay League", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "net" }],
    players: 2,
    flights: 1,
    event: { format: "match", course: course.name, courseId: course.id, customPars: "", customStrokeIndex: "" },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await prisma.stage.update({ where: { id: stages[0].id }, data: { scoreInput: "gross-cards", matchKeptBy: "cards" } });
  await prisma.player.update({ where: { id: players[0].id }, data: { name: ANN, handicap: 6 } });
  await prisma.player.update({ where: { id: players[1].id }, data: { name: BEA, handicap: 9 } });
  const match = await prisma.match.create({
    data: {
      eventId: event.id,
      stageId: stages[0].id,
      groupId: flights[0].id,
      round: 1,
      playerAId: players[0].id,
      playerBId: players[1].id,
      teamAId: "",
      teamBId: "",
      holes: JSON.stringify(new Array(18).fill(null)),
    },
  });
  return { club, event, match };
}

/** The match opened on Score entry, with its whole card drawn: a phone opens a hole at a time. */
async function openFullCard(page: Page) {
  await page.goto("/entry");
  const inList = page.locator("button.match-row").filter({ hasText: "zzAnn" });
  await expect(inList, "Score entry does not list the match").toBeVisible({ timeout: 20_000 });
  await live(inList, "the match");
  await inList.click();
  await expect(inList, "the match did not open").toHaveAttribute("aria-current", "true");
  const whole = page.getByRole("button", { name: "Full card", exact: true });
  await expect(whole, "the match offers no full card").toBeVisible({ timeout: 20_000 });
  await centre(whole);
  await whole.click();
  await expect(whole).toHaveAttribute("aria-pressed", "true");
}

/** The club takes every save of this match at once; its answer waits for `letOneGo`, one at a time, until `letAllGo`. */
async function holdTheAnswers(page: Page, matchId: string) {
  const waiting: (() => void)[] = [];
  let open = false;
  await page.route(/\/entry(?:\?.*)?$/, async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !(req.postData() ?? "").includes(matchId)) return route.fallback();
    const response = await route.fetch();
    if (!open) await new Promise<void>((go) => void waiting.push(go));
    // The page may be closed by now, where the test has already failed.
    await route.fulfill({ response }).catch(() => undefined);
  });
  return {
    /** The next answer is here, and only has to be let go. */
    ready: (hole: number) =>
      expect
        .poll(() => waiting.length, { timeout: 20_000, intervals: [20], message: `CONTROL: no answer was waiting as hole ${hole} came to be typed` })
        .toBeGreaterThan(0),
    letOneGo: () => waiting.shift()?.(),
    letAllGo: () => {
      open = true;
      for (const go of waiting.splice(0)) go();
    },
  };
}

const WAYS: { how: string; name: string; type: (box: Locator, figure: string) => Promise<void> }[] = [
  { how: "fill", name: "text put into the box", type: (box, figure) => box.fill(figure) },
  { how: "keys", name: "real keys", type: (box, figure) => box.pressSequentially(figure) },
];

for (const way of WAYS) {
  test(`every score typed as the save before it is answered stays on the card and is at the club: ${way.name}`, async ({ page, context, baseURL }, info) => {
    test.skip(!WALKED.includes(info.project.name), "typed at laptop and phone size");
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = `zz-stays-${way.how}-${info.project.name}`;
    let letAllGo = () => {};
    try {
      const { club, event, match } = await oneMatch(mark);
      await signIn(context, baseURL!, club, event.id);
      await openFullCard(page);
      const answers = await holdTheAnswers(page, match.id);
      letAllGo = answers.letAllGo;

      const box = (i: number) => page.getByLabel(`${ANN}, hole ${i + 1}, par ${PARS[i]}`, { exact: true });
      const onScreen = async () => {
        const shown: string[] = [];
        for (let i = 0; i < 18; i += 1) shown.push(await box(i).inputValue());
        return shown;
      };
      const figures = SCORES.map(String);
      const blank = (shown: string[]) => {
        const holes = shown.flatMap((v, i) => (v === "" ? [i + 1] : []));
        return `${holes.length} of 18 boxes are blank${holes.length > 0 ? `: hole ${holes.join(", ")}` : ""}`;
      };
      await live(box(0), "the first score box");

      // How many saves are out. A score that never reached the card is never sent, so there is no answer of its to wait for.
      let out = 0;
      let released = 0;
      for (const [i, figure] of figures.entries()) {
        const next = box(i);
        await centre(next);
        const answered = out > 0;
        if (answered) await answers.ready(i + 1);
        // Let go a little before the typing, or with it: which of the two meets the figure differs from one engine to another.
        if (answered && i % 2 === 1) answers.letOneGo();
        const typing = way.type(next, figure);
        if (answered && i % 2 === 0) answers.letOneGo();
        await typing;
        if (answered) {
          out -= 1;
          released += 1;
        }
        if ((await next.inputValue()) === figure) out += 1;
      }

      const typed = await onScreen();
      expect(typed, `${way.name}, just typed: ${blank(typed)}`).toEqual(figures);
      expect(released, "CONTROL: an answer was let go as each box after the first was typed into").toBe(17);

      answers.letAllGo();
      const atTheClub = async () => {
        const row = await prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId: match.id, slot: "A" } } });
        return JSON.parse(row?.strokes ?? "[]") as (number | null)[];
      };
      await expect.poll(atTheClub, { timeout: 20_000, message: `${way.name}: the club does not hold all 18 scores` }).toEqual(SCORES);
      const after = await onScreen();
      expect(after, `${way.name}, with every save answered: ${blank(after)}`).toEqual(figures);
    } finally {
      letAllGo();
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

/** The Golf Product Lead's words, for a result this page still showed after another desk had cleared it. */
const TAKEN_OFF = "The result shown here has been taken off the match since. Reload to see it. If the match has been played, enter the result again.";

/**
 * THE CARD STAYS UNDER HER FINGER (24 Dec 2026). Another desk clears a result this page still shows, and she types the card over it. The
 * first figure brings the sentence that says so, above the card, and the boxes go down once. Each figure after that put "Saving…" in its place
 * while its save was out, one line for three, so the boxes went up and came back at every figure.
 *
 * Each answer is held until the box has been measured, so nobody has to be quick. The height is taken from the match in the list above
 * the card, so it is where the box is on the page, however the page was scrolled.
 */
test("a card typed over a cleared result: the first score box stays at one height through the three figures after the first", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "phone", "on a phone the sentence is above the card and takes several lines");
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-stays-still-${info.project.name}`;
  let letAllGo = () => {};
  try {
    const { club, event, match } = await oneMatch(mark);
    const won = marginToHoles("A", "3&2", 18);
    await prisma.match.update({ where: { id: match.id }, data: { holes: JSON.stringify(won), resultOnly: resultOnlyColumn(won, NO_NINES), scoredAt: new Date() } });
    await signIn(context, baseURL!, club, event.id);
    await openFullCard(page);
    const main = page.getByRole("main");
    await expect(main.getByText("Final", { exact: true }).first(), "CONTROL: the page does not show the result").toBeVisible();
    // The other desk's Clear, as every Clear writes it.
    await prisma.match.update({ where: { id: match.id }, data: noResult(18) });

    const box = (i: number) => page.getByLabel(`${ANN}, hole ${i + 1}, par ${PARS[i]}`, { exact: true });
    const sentence = main.getByText(TAKEN_OFF);
    const saving = main.getByRole("status").filter({ hasText: "Saving…" });
    await live(box(0), "the first score box");
    await box(0).fill(String(SCORES[0]));
    await expect(sentence, "CONTROL: the first figure did not bring the sentence").toHaveCount(1, { timeout: 20_000 });
    await expect(saving, "CONTROL: the first figure is still being saved").toHaveCount(0);

    const heights: { when: string; px: number }[] = [];
    const measure = async (when: string) => {
      // `boundingBox`, never `evaluate`: a labelled box read in the page's own world can end the tests' Firefox (B183, e2e-traps.md).
      const rows = page.locator("button.match-row");
      if ((await rows.count()) === 0) throw new Error("the list of matches is not on the page");
      const [first, list] = await Promise.all([box(0).boundingBox(), rows.first().boundingBox()]);
      if (!list) throw new Error("the list of matches is not on the page");
      if (!first) throw new Error("the first score box is not on the page");
      heights.push({ when, px: Math.round(first.y - list.y) });
    };
    const answers = await holdTheAnswers(page, match.id);
    letAllGo = answers.letAllGo;
    for (const i of [1, 2, 3]) {
      await centre(box(i));
      await measure(`before hole ${i + 1}`);
      await box(i).fill(String(SCORES[i]));
      await answers.ready(i + 1);
      await expect(saving, `CONTROL: hole ${i + 1} is not being saved`).toHaveCount(1);
      await measure(`hole ${i + 1} on its way`);
      answers.letOneGo();
      await expect(saving, `CONTROL: hole ${i + 1} was not answered`).toHaveCount(0, { timeout: 20_000 });
      await expect(sentence, "CONTROL: the match has no result still, and the sentence has gone").toHaveCount(1);
      await measure(`hole ${i + 1} saved`);
    }
    const said = heights.map(({ when, px }) => `${when}: ${px}`).join(", ");
    expect(heights, "CONTROL: the box was measured before, during and after each").toHaveLength(9);
    const tops = heights.map(({ px }) => px);
    expect(Math.max(...tops) - Math.min(...tops), `the first score box moved as she typed (${said})`).toBeLessThanOrEqual(1);
  } finally {
    letAllGo();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
