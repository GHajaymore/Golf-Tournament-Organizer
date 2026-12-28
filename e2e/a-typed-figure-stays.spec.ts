import type { Browser, TestInfo } from "@playwright/test";
import { test, expect, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { ScoreEntryPage } from "./console/scoreEntry";
import { keepCardOf } from "./keep-on-play";
import { holdTheDate } from "./the-pages-date";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, dayIn, centre, type Club } from "./rounds-fixture";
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
 *
 * The last six are a player's own card on a phone, where the answer brings another phone's score to the hole she is scoring.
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

/** The club takes every save that names this match (or player) at once; its answer waits for `letOneGo`, one at a time, until `letAllGo`. */
async function holdTheAnswers(page: Page, named: string, screen: "/entry" | "/me/card" | "/play" = "/entry") {
  const waiting: (() => void)[] = [];
  let open = false;
  await page.route((url) => url.pathname === screen, async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !(req.postData() ?? "").includes(named)) return route.fallback();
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

/*
 * THE SAME MOMENT, AND ANOTHER PHONE'S SCORE IN IT (26 Dec 2026; the QA Director's list of 24 Dec, 2C). Ann keeps her own card. Her
 * save of the 1st is out. The secretary, on another phone, has put a 4 on her 2nd, and the answer to Ann's save brings it, just as Ann
 * gives the 2nd a 6. Two people have each given the hole a score, and Ann has not seen the other one: so she is asked, and the club
 * keeps the 4 until she answers.
 *
 * THE CASE A PERSON REACHES is a key of the pad, pressed just after the 4 is drawn and before anybody could have read it. The row presses it in
 * the first frame that shows the 4. Its CONTROL lets her read it first: what she then presses is a correction, and goes in unasked.
 * The page's date is held as the 4 comes (`the-pages-date.ts`), and is moved on by half a second for the CONTROL: no machine is too slow for either.
 *
 * TWO ROWS FORCE AN ORDER that nobody has been shown to reach. The browser writes the 6 in the box, the answer redraws the card with the
 * 4 over it, and only then is the page told of the 6: its "input" event is stopped at the window and given in the first frame that shows
 * the 4. A browser does the two together for a real key. A figure lost once in a while under automation on the iPhone's engine was put
 * down to this order, which nobody has traced. The rows say what the app does if it happens, and not that it does.
 *
 * Both are done inside the page, a frame at a time: a wait out here looks only now and then, and could come back after she had read it.
 */
const FOURS = new Array<number>(18).fill(4);
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const roundCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

/** A figure the browser has written into a box, and has not told the page of. */
type Untold = { box: HTMLInputElement; wrote: string; data: string | null; inputType: string };
/** The next figure typed is written into its box, and the page is not told. */
const keepTheNextFigure = (page: Page) =>
  page.evaluate(() => {
    const here = window as unknown as { zzUntold?: Untold };
    here.zzUntold = undefined;
    window.addEventListener(
      "input",
      (e) => {
        const { data, inputType } = e as InputEvent;
        const box = e.target as HTMLInputElement;
        e.stopImmediatePropagation();
        here.zzUntold = { box, wrote: box.value, data, inputType };
      },
      { capture: true, once: true },
    );
  });
/** What the browser wrote, and says was typed. */
const theUntold = (page: Page) =>
  page.evaluate(() => {
    const { zzUntold: kept } = window as unknown as { zzUntold?: Untold };
    return kept ? { wrote: kept.wrote, data: kept.data } : null;
  });
type Does = "is told of the 6" | "has its 6 pressed";
/** What came of it, and the page's date as it was done. */
type Met = { came: string; at: number };
/** From now on, in the first frame that shows the 4 in the box: the page hears of the figure it was not told of, or the pad's 6 is pressed. */
const inTheFrameThatShowsTheFour = (page: Page, does: Does) =>
  page.evaluate((what) => {
    const here = window as unknown as { zzUntold?: Untold; zzMet?: Promise<Met> };
    here.zzMet = new Promise<Met>((met) => {
      const start = performance.now();
      const act = (): string => {
        if (what === "is told of the 6") {
          const kept = here.zzUntold;
          if (!kept?.box.isConnected) return "the box she typed in has left the page";
          kept.box.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: kept.data, inputType: kept.inputType }));
          return "done";
        }
        const six = [...document.querySelectorAll<HTMLButtonElement>(".sc-pad button")].filter((key) => key.querySelector("b")?.textContent === "6");
        if (six.length !== 1) return six.length + " keys say 6";
        if (six[0].disabled || six[0].getAttribute("aria-disabled") === "true") return "the pad takes no press";
        six[0].click();
        return "done";
      };
      const look = () => {
        const now = performance.now();
        const box = what === "is told of the 6" ? here.zzUntold?.box : document.querySelector<HTMLInputElement>(".sc-pad input");
        if (box?.value === "4") {
          const at = Date.now();
          met({ came: act(), at });
        } else if (now - start > 30_000) met({ came: "the 4 never came to the box", at: Date.now() });
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
  }, does);
const whatCameOfIt = (page: Page): Promise<Met> =>
  page.evaluate(async () => (await (window as unknown as { zzMet?: Promise<Met> }).zzMet) ?? { came: "nobody was looking", at: Date.now() });

/** The secretary's phone: a 4 on Ann's 2nd, at Score entry, and saved. */
async function secretaryPutsFour(browser: Browser, info: TestInfo, baseURL: string, at: { club: Club; eventId: string; stageId: string; errors: string[] }) {
  const phone = await browser.newContext({ ...info.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    await signIn(phone, baseURL, at.club, at.eventId);
    const page = await phone.newPage();
    watchPageErrors(page, at.errors, "the secretary");
    await new ScoreEntryPage(page).open(at.stageId);
    const picker = page.getByLabel("Player", { exact: true });
    const anns = await picker.locator("option", { hasText: ANN }).first().getAttribute("value");
    await live(picker, "the player picker");
    await picker.selectOption(anns!);
    const second = page.getByLabel("Hole 2, par 4", { exact: true });
    const whole = page.getByRole("button", { name: "Full card", exact: true });
    await expect(whole.or(second).first(), "Ann's card is not open at Score entry").toBeVisible({ timeout: 20_000 });
    if (await whole.isVisible()) await whole.click();
    await second.fill("4");
    await page.getByRole("button", { name: /^Save scorecard/ }).click();
    await expect.poll(() => firstTwo(at.stageId), { timeout: 30_000, message: "CONTROL: the secretary's 4 never reached the club" }).toEqual([null, 4]);
  } finally {
    await phone.close();
  }
}
/** Ann's 1st and 2nd as the club holds them. Nobody else has a card in this round. */
async function firstTwo(stageId: string): Promise<(number | null)[]> {
  const row = await prisma.scorecard.findFirst({ where: { stageId }, select: { strokes: true } });
  const strokes = JSON.parse(row?.strokes ?? "[]") as (number | null)[];
  return [strokes[0] ?? null, strokes[1] ?? null];
}

/** How Ann gives the 2nd her 6: by the box, or by a key of the pad. */
type Gives = "nothing" | "typed just before" | "typed in the same redraw" | "a key as it is drawn" | "a key once she has read it";
const MEETINGS: { door: "/me/card" | "/play"; gives: Gives; title: string }[] = [
  { door: "/me/card", gives: "nothing", title: "CONTROL: another phone's 4 arrives on hole 2 and nothing is typed: the box shows the 4, it is said, and the club keeps it" },
  { door: "/me/card", gives: "typed just before", title: "CONTROL: another phone's 4 arrives on hole 2 just after a 6 is typed there: the player is asked, and the club keeps the 4" },
  { door: "/me/card", gives: "typed in the same redraw", title: "another phone's 4 arrives on hole 2 in the same redraw as a 6 is typed there, signed in: the player is asked, and the club keeps the 4" },
  { door: "/play", gives: "typed in the same redraw", title: "another phone's 4 arrives on hole 2 in the same redraw as a 6 is typed there, by round code: the player is asked, and the club keeps the 4" },
  { door: "/me/card", gives: "a key as it is drawn", title: "another phone's 4 arrives on hole 2 and the pad's 6 is pressed as it is drawn: the player is asked, and the club keeps the 4" },
  { door: "/me/card", gives: "a key once she has read it", title: "CONTROL: another phone's 4 arrives on hole 2, and the pad's 6 is pressed once she has read it: it goes in, and nobody is asked" },
];

for (const [n, { door, gives, title }] of MEETINGS.entries()) {
  test(title, async ({ page, browser, baseURL }, info) => {
    test.skip(info.project.name !== "phone", "a player's own card on a phone: nothing here is about a width");
    test.setTimeout(180_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "Ann");
    const mark = `zz-stays-meets-${n}`;
    let letAllGo = () => {};
    try {
      const club = await makeClub(mark, { timeZone: "UTC" });
      const { event, stages, players } = await makeEvent(club, "Winter Medal", {
        status: "live",
        stages: [{ scoringBasis: "gross", holes: 9, ...(door === "/me/card" ? { playedOn: dayIn("UTC") } : {}) }],
        players: 2,
        flights: 1,
        event: {
          launchedAt: new Date(),
          customPars: JSON.stringify(FOURS),
          customYards: JSON.stringify(FOURS.map((p) => p * 95)),
          customStrokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)),
          scoreEntryBy: "players",
          scoreEntryWindow: "during",
          ...(door === "/play" ? { playerAccess: "code" } : {}),
        },
      });
      const stageId = stages[0].id;
      const ann = players[0];
      await prisma.player.update({ where: { id: ann.id }, data: { name: ANN } });

      await page.context().clearCookies();
      await page.clock.install();
      if (door === "/play") {
        const code = roundCode();
        await prisma.stage.update({ where: { id: stageId }, data: { accessCode: code, nine: "front" } });
        await page.goto("/play");
        await expect(page.getByLabel("Your code")).toBeEnabled({ timeout: 20_000 });
        await page.getByLabel("Your code").fill(code);
        await page.getByRole("button", { name: "Continue" }).click();
        await keepCardOf(page, ANN);
      } else {
        const { session } = await memberSession(event.id, ann.email!, ANN);
        await signInWith(page.context(), baseURL!, session, event.id);
        await page.goto("/me/card");
      }
      const box = (hole: number) => page.getByLabel(`Strokes on hole ${hole}`, { exact: true });
      const keys = (hole: number) => page.getByRole("group", { name: `Score for hole ${hole}`, exact: true }).getByRole("button");
      const asked = page.getByRole("alertdialog");
      await expect(box(1), "Ann's card is not open on the 1st with its pad live").toBeEnabled({ timeout: 30_000 });

      // Her card was drawn with nothing on it. The 4 is at the club after that, and before her 5.
      await secretaryPutsFour(browser, info, baseURL!, { club, eventId: event.id, stageId, errors });
      const answers = await holdTheAnswers(page, ann.id, door);
      letAllGo = answers.letAllGo;
      await keys(1).filter({ hasText: /^5/ }).click();
      await answers.ready(2);
      expect(await firstTwo(stageId), "CONTROL: the club has her 5 beside the 4, and only its answer waits").toEqual([5, 4]);
      // The card has moved on by itself, and its keys take a press again: nothing redraws it now but the answer.
      await expect(box(2), "CONTROL: her phone knew of the 4 before the answer").toHaveValue("");
      await expect(keys(2).first()).not.toHaveAttribute("aria-disabled", "true");

      const nothingLeftToSend = () =>
        expect
          .poll(() => page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:")).length), {
            timeout: 30_000,
            message: "the phone still has a card to send",
          })
          .toBe(0);
      const typed = gives === "typed just before" || gives === "typed in the same redraw";
      if (typed) await box(2).click();
      if (gives === "typed in the same redraw") await keepTheNextFigure(page);
      if (typed) await box(2).pressSequentially("6");
      if (gives === "typed just before") await expect(box(2), "CONTROL: the page did not hear of the 6").toHaveValue("6");
      if (gives === "typed in the same redraw") {
        expect(await theUntold(page), "CONTROL: the browser did not write the 6, or the page has heard of it").toEqual({ wrote: "6", data: "6" });
        await inTheFrameThatShowsTheFour(page, "is told of the 6");
      }
      if (gives === "a key as it is drawn") await inTheFrameThatShowsTheFour(page, "has its 6 pressed");
      const date = await holdTheDate(page);
      answers.letAllGo();

      if (gives === "nothing") {
        await expect(box(2), "CONTROL: the answer did not bring the other phone's 4 to the box").toHaveValue("4", { timeout: 20_000 });
        await date.runsAgain();
        await expect(page.getByText("Hole 2 is now 4.").first(), "nobody told her that the 4 is another phone's").toBeVisible();
        await nothingLeftToSend();
        await expect(box(2)).toHaveValue("4");
        await expect(asked, "she typed nothing there, and is asked").toHaveCount(0);
      } else if (gives === "a key once she has read it") {
        await expect(box(2), "CONTROL: the answer did not bring the other phone's 4 to the box").toHaveValue("4", { timeout: 20_000 });
        // She reads it: half a second later a press is no longer made before it.
        await date.on(500);
        await keys(2).filter({ hasText: /^6/ }).click();
        await date.runsAgain();
        await expect.poll(() => firstTwo(stageId), { timeout: 30_000, message: "she corrected a figure she could see, and it did not go in" }).toEqual([5, 6]);
        await nothingLeftToSend();
        await expect(asked, "she had read the 4, and is asked about it").toHaveCount(0);
      } else {
        if (gives !== "typed just before") {
          const met = await whatCameOfIt(page);
          expect(met.came, "CONTROL: the 6 did not meet the 4 in the page").toBe("done");
          test.skip(met.at !== date.at(), `INCOMPLETE: the 6 was given ${met.at - date.at()} ms after the moment the page's date was held at, so the case was not made`);
        }
        await date.runsAgain();
        const outcome = async () => {
          if (await asked.isVisible()) return "asked";
          const [, second] = await firstTwo(stageId);
          return second === 6 ? "her 6 is at the club over the other phone's 4, and nobody was asked" : `nobody is asked, and the club holds ${second}`;
        };
        await expect.poll(outcome, { timeout: 30_000, message: "two people gave hole 2 a score, and she has not seen the other one" }).toBe("asked");
      }
      const second = gives === "a key once she has read it" ? 6 : 4;
      expect(await firstTwo(stageId), "the 2nd at the club").toEqual([5, second]);
    } finally {
      letAllGo();
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}
