import type { BrowserContext, Request } from "@playwright/test";
import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { innerTextsOf } from "./firefox-two-worlds";
import { ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession, dayIn, CARD_PARS, type Club } from "./rounds-fixture";
import { pendingKey, pressOrderKey, SEND_PATIENCE_MS } from "../src/lib/domain/pending-card";

/**
 * TWO LATE SAVES, SEEN (Test Engineer, 26 Dec 2026). The QA Director graded both on reading alone; these rows find out. Each prints
 * the club's figure, the phone's, the words on the screen and the card's state at every step (`ROW3-SEEN`, `ROW4-SEEN`).
 *
 *   3a  a save that says NO ORDER of its presses is on its way when she chooses the club's figure with "Use theirs", and lands
 *       after it. Its answer then comes to the page that sent it. What stands at the club, and is she told?
 *   3b  the same save, from a page that is gone, so its answer reaches nobody. What does Certify do?
 *   4   the desk enters the very figure her phone had landed; then her choice of the club's old figure goes over it.
 *
 * READ BY QA, and asserted: 3, the club ends on her own first entry, and the page says so when it hears; Certify asks the club before
 * it signs. 4, her last press stands, the club and her phone agree, and the desk is not told.
 * SERIOUS, each with its own assertion: (a) a figure nobody pressed stands at the club; (b) the phone stays silent after the answer
 * has arrived.
 *
 * WHO SAYS NO ORDER. A page from before the press order (24 Dec 2026), and a page of today that took up a copy such a page left on the
 * phone, until the club has taken a save. 3a is the second, and nothing sent is changed: the order is taken off the PHONE, where an old
 * page never wrote one. 3b is the first: this build has no old page to open, so the captured request goes with its order taken out.
 *
 * WHY 3a TAPS "My card" WITH A SAVE HANGING. Next sends one page's saves one at a time, so nothing else leaves while one hangs. A tap on
 * a tab lets the queue go on (as leaving does in `a-save-held-on-the-way.spec.ts`, case 67), and the card stays where it is. Without it
 * the late answer can only be a lost one, which is 3b.
 *
 * `holdTheFirstSave` is the hold of `a-save-held-on-the-way.spec.ts`, whose own is not exported, with landing and answer let go apart.
 * One medal, invented people, `@example.invalid`, marked `zz-late-seen`, removed afterwards. Phone project only.
 */

test.use({ serviceWorkers: "block" });

const MARK = "zz-late-seen";
const HOLE = 1;
/** Hole 1 is a par 4, and the club holds a 4 there: the figure "theirs" is, each time. */
const CLUBS = 4;
const ids = { event: "", round: "", player: "", name: "" };
let club: Club | null = null;
let herSession = "";

const markOf = (project: string, worker: number) => `${MARK}-${project}-${worker}`;
const onlyThePhone = (project: string) => test.skip(project !== "phone", "a player on a phone, and the desk beside her: walked once, at phone size");

test.beforeAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "phone") return;
  club = await makeClub(markOf(testInfo.project.name, testInfo.workerIndex), { timeZone: "UTC" });
  const { event, stages, players } = await makeEvent(club, "Boxing Day Medal", {
    status: "live",
    stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
    players: 2,
    event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  Object.assign(ids, { event: event.id, round: stages[0].id, player: players[0].id, name: players[0].name });
  herSession = (await memberSession(event.id, players[0].email, players[0].name)).session;
});

test.afterAll(async ({}, testInfo) => {
  if (club) await dropClub(markOf(testInfo.project.name, testInfo.workerIndex));
});

/** Her whole card is at the club, par on every hole, so it can be signed. A new row each time: nothing is kept of an earlier test's presses. */
async function herCardIsIn() {
  expect(CARD_PARS[0], "CONTROL: hole 1 is not the par 4 these figures are worked for").toBe(CLUBS);
  await prisma.scorecard.deleteMany({ where: { stageId: ids.round, playerId: ids.player } });
  await prisma.scorecard.create({
    data: { eventId: ids.event, stageId: ids.round, playerId: ids.player, strokes: JSON.stringify(CARD_PARS), pickUpMarks: JSON.stringify(CARD_PARS.map(() => false)), status: "entered" },
  });
}
async function atTheClub(): Promise<{ hole1: string; status: string }> {
  const row = await prisma.scorecard.findFirstOrThrow({ where: { stageId: ids.round, playerId: ids.player }, select: { strokes: true, status: true } });
  return { hole1: String((JSON.parse(row.strokes) as (number | null)[])[0]), status: row.status };
}

/* ── The saves ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** A save of her card, hers or the desk's, and not a signature: its body starts with the round, the player and the strokes. */
const isCardSave = (req: Request) => req.method() === "POST" && (req.postData() ?? "").startsWith(`["${ids.round}","${ids.player}",[`);
/** `saveScorecard(round, player, strokes, revision, read, says)`: the last two are where an order goes, with the card it was read on. */
const argsOf = (body: string) => JSON.parse(body) as unknown[];
const orderIn = (body: string) => (argsOf(body)[5] as { from?: { n?: (number | null)[] } }).from;

/** Does something that sends her card, and waits for the whole answer of that save. */
async function savedBy(page: Page, what: string, act: () => Promise<void>): Promise<Request> {
  const coming = page.waitForResponse((r) => isCardSave(r.request()), { timeout: 45_000 }).catch(() => null);
  await act();
  const answer = await coming;
  if (!answer) throw new Error(`CONTROL: ${what}: no save was answered, so this step did not run`);
  await answer.finished();
  return answer.request();
}

type Held = { left: number; url: string; headers: Record<string, string>; body: string; land: () => Promise<void>; answer: () => void; lose: () => void };
/** Holds her first save before it reaches the club. `land`: the club has it, and its answer waits for `answer`. `lose`: it fails here. */
async function holdTheFirstSave(page: Page) {
  let held: Held | null = null;
  let taken = false;
  await page.route("**/me/card**", async (route) => {
    const req = route.request();
    if (taken || !isCardSave(req)) return route.fallback();
    taken = true;
    const left = Date.now();
    const headers = await req.allHeaders();
    let decide: (what: "land" | "lose") => void = () => {};
    const decided = new Promise<"land" | "lose">((go) => (decide = go));
    let answer: () => void = () => {};
    const answered = new Promise<void>((go) => (answer = go));
    let hasLanded: () => void = () => {};
    let hasNot: (e: unknown) => void = () => {};
    const landed = new Promise<void>((yes, no) => {
      hasLanded = yes;
      hasNot = no;
    });
    held = {
      left,
      url: req.url(),
      headers,
      body: req.postData() ?? "",
      land: () => {
        decide("land");
        return landed;
      },
      answer: () => answer(),
      lose: () => decide("lose"),
    };
    if ((await decided) === "lose") return route.abort("internetdisconnected").catch(() => undefined);
    const response = await route.fetch().catch((e: unknown) => {
      hasNot(e);
      return null;
    });
    if (!response) return route.abort().catch(() => undefined);
    hasLanded();
    await answered;
    return route.fulfill({ response }).catch(() => undefined);
  });
  return {
    first: async (): Promise<Held> => {
      await expect.poll(() => held !== null, { timeout: 30_000, message: "CONTROL: her save never left the phone, so nothing was held" }).toBe(true);
      return held as unknown as Held;
    },
    /** Nothing is left hanging when the test ends. */
    done: () => {
      held?.lose();
      held?.answer();
    },
  };
}

/** The old request reaches the club by hand, as `stale-match-save.spec.ts` says why, less what the request context sets itself. */
async function arrivesLate(page: Page, save: Held, body: string) {
  const headers = Object.fromEntries(Object.entries(save.headers).filter(([k]) => !["host", "content-length", "cookie", "connection"].includes(k.toLowerCase())));
  const res = await page.request.post(save.url, { headers, data: body });
  expect(res.status(), "CONTROL: the late save did not reach the action").toBe(200);
}

/**
 * The same save as an old page sends it. Its call is `saveScorecard(round, player, strokes, revision, undefined, { pickUps, drawnFor })`
 * (`PlayerCard.tsx` on main 8e1734469), and it is this build's own for a save that says no order: no card read, no order.
 */
function asAnOldPageSendsIt(body: string): string {
  const args = argsOf(body);
  expect(args.length, "CONTROL: a save of her card no longer has the six parts this row takes the order out of").toBe(6);
  expect(orderIn(body), "CONTROL: the captured save said no order, so there was nothing to take out").toBeTruthy();
  const says = { ...(args[5] as Record<string, unknown>) };
  delete says.from;
  delete says.readPickUps;
  return JSON.stringify([...args.slice(0, 4), "$undefined", says]);
}

/* ── Her phone ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const errors: string[] = [];
/** A save the test lost is the step's own doing. */
const noOtherErrors = () => expect(errors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
const scoreBox = (page: Page) => page.getByLabel(`Strokes on hole ${HOLE}`, { exact: true });
const certify = (page: Page) => page.getByRole("button", { name: /^(?:Certify my card|Certified)$/ });
const question = (page: Page) => page.getByRole("alertdialog");

async function herPhone(page: Page, baseURL: string) {
  await page.context().clearCookies();
  await signInWith(page.context(), baseURL, herSession, ids.event);
}
/** Her card, live: its keys are dead until the page's script runs. */
async function openHerCard(page: Page) {
  watchPageErrors(page, errors, "the player");
  await page.goto("/me/card");
  await expect(page.getByRole("group", { name: /^Score for hole \d+$/ }).getByRole("button").first(), "her card is not on the screen with its pad live").toBeEnabled({ timeout: 30_000 });
}
/** She goes to hole 1 and presses a figure. */
async function press(page: Page, strokes: number) {
  await chip(page, HOLE).click();
  const key = page.getByRole("group", { name: `Score for hole ${HOLE}`, exact: true }).getByRole("button", { name: new RegExp(`^${strokes}\\s*\\D`) });
  await expect(key, `the pad for hole 1 has no ${strokes} key`).toBeEnabled({ timeout: 20_000 });
  await expect(key, "the pad for hole 1 is still holding taps").not.toHaveAttribute("aria-disabled", "true", { timeout: 5_000 });
  await key.click();
}
async function shownOnHerPhone(page: Page): Promise<string> {
  await chip(page, HOLE).click();
  await expect(scoreBox(page)).toBeVisible();
  return scoreBox(page).inputValue();
}
const saysSent = (page: Page) => expect(chip(page, HOLE), "hole 1 is never called Sent").toHaveAccessibleName(/, sent$/, { timeout: 45_000 });
/** Is she told, in any of the app's own ways: a question, or the sentences that a hole was changed? */
const isTold = async (page: Page) => (await question(page).count()) > 0 || (await page.getByText(/changed at the club or on another phone/).count()) > 0;

/** She has typed `mine`, the club holds a 4 somebody else put there since, and she takes the club's. */
async function asksAndSheTakesTheirs(page: Page, mine: number, then: "it goes" | "nothing goes") {
  const asked = page.getByRole("alertdialog", { name: "This card was changed somewhere else" });
  await expect(asked, "CONTROL: she was not asked, so there is no Use theirs to press").toBeVisible({ timeout: 30_000 });
  await expect(asked.getByRole("row", { name: /^Mine/ })).toContainText(String(mine));
  await expect(asked.getByRole("row", { name: /^Theirs/ })).toContainText(String(CLUBS));
  const choose = () => asked.getByRole("button", { name: "Use theirs" }).click();
  if (then === "it goes") {
    const sent = await savedBy(page, "Use theirs", choose);
    // The road QA read: the choice is a press of its own, and the club, which holds that figure already, keeps the press.
    expect(orderIn(sent.postData() ?? "")?.n?.[HOLE - 1] ?? null, "CONTROL: Use theirs went with no press on hole 1, which is not the road QA read").not.toBeNull();
  } else await choose();
  await chip(page, HOLE).click(); // an entry moves the card on to hole 2
  await expect(scoreBox(page), "the club's figure she chose is not on her card").toHaveValue(String(CLUBS), { timeout: 20_000 });
  await saysSent(page);
}

/* ── The desk ──────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const deskHole = (page: Page) => page.getByLabel(`Hole ${HOLE}, par ${CARD_PARS[0]}`, { exact: true });
/** The organizer opens her card on Score entry. */
async function openAtTheDesk(page: Page) {
  await new ScoreEntryPage(page).open(ids.round);
  const picker = page.getByLabel("Player", { exact: true });
  const value = await picker.locator("option", { hasText: ids.name }).first().getAttribute("value");
  await live(picker, "the player picker");
  await picker.selectOption(value!);
  const full = page.getByRole("button", { name: "Full card" });
  if (await full.count()) await full.click();
  await expect(deskHole(page), "her card is not open at the desk").toBeVisible({ timeout: 20_000 });
}
async function deskEnters(page: Page, strokes: number) {
  await savedBy(page, `the desk's ${strokes}`, async () => {
    await deskHole(page).fill(String(strokes));
    await page.getByRole("button", { name: /^Save scorecard/ }).click();
  });
  await expect(page.getByText("Saved.").first(), `the desk is not told its ${strokes} is saved`).toBeVisible({ timeout: 20_000 });
  expect((await atTheClub()).hole1, `CONTROL: the club does not hold the desk's ${strokes}`).toBe(String(strokes));
}

/* ── What is seen, and what is asserted ────────────────────────────────────────────────────────────────────────────────── */

const squash = (texts: string[]) => texts.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean).join(" / ") || "nothing";

/** One line in the log: the club, her phone, the words, the signature, and the desk where it is open. */
async function seen(mark: "ROW3-SEEN" | "ROW4-SEEN", step: string, page: Page, desk?: Page) {
  const { hole1, status } = await atTheClub();
  const phone = await shownOnHerPhone(page);
  const parts = [
    `club: hole 1 is ${hole1}, card ${status}`,
    `phone: hole 1 shows ${phone} (${await chip(page, HOLE).getAttribute("aria-label")})`,
    `phone says: ${squash(await innerTextsOf(page.getByRole("status")))}`,
    `changed line: ${squash(await innerTextsOf(page.locator("[data-changed-hole]")))}`,
    `question: ${squash(await innerTextsOf(question(page)))}`,
    `button: ${squash(await innerTextsOf(certify(page)))}`,
    ...(desk ? [`desk: hole 1 shows ${await deskHole(desk).inputValue()}, says: ${squash(await innerTextsOf(desk.getByRole("status")))}`] : []),
  ];
  console.log(`${mark} | ${step} | ${parts.join(" | ")}`);
}

/** The figure at the club: (a) somebody pressed it, and then that it is the one QA read, with whose it is. */
async function stands(expected: number, whose: Record<number, string>, when: string) {
  const { hole1 } = await atTheClub();
  expect(Object.keys(whose), `SERIOUS (a): ${when}, the club holds ${hole1} on hole 1, a figure NOBODY PRESSED`).toContain(hole1);
  expect(hole1, `${when}, not what QA read (${expected}, ${whose[expected]}): the club holds ${hole1}, ${whose[Number(hole1)]}`).toBe(String(expected));
}

/** (b): the answer has arrived, so she is told, or her phone and the club say the same. */
async function neverSilent(page: Page, when: string) {
  await expect
    .poll(
      async () => {
        const phone = await shownOnHerPhone(page);
        const { hole1 } = await atTheClub();
        return phone === hole1 || (await isTold(page)) ? "told, or the two agree" : `the club holds ${hole1}, her phone shows ${phone}, and nothing is said`;
      },
      { timeout: 45_000, message: `SERIOUS (b): ${when}, the phone stays SILENT` },
    )
    .toBe("told, or the two agree");
}

/** The ruled sentence (22 Dec 2026, Q1), whole: her chosen 4 is not on the card, and the first 6 is. */
const HOLE_1_IS_6 = "Hole 1 is 6, changed at the club or on another phone. Your 4 is not on the card. If 4 is right, enter it again.";

async function withTheDesk(context: BrowserContext, run: (desk: Page) => Promise<void>) {
  try {
    const desk = await context.newPage();
    watchPageErrors(desk, errors, "the organizer");
    await run(desk);
  } finally {
    await context.close();
  }
}

test("late save row 3a: a save with no order lands after Use theirs, and its answer comes to the page that sent it", async ({ page, browser, baseURL }, testInfo) => {
  onlyThePhone(testInfo.project.name);
  test.setTimeout(300_000);
  errors.length = 0;
  const WHOSE = {
    4: "the club's figure, which she chose last with Use theirs",
    5: "the desk's slip, put right at once",
    6: "her own first entry, sent with no order",
    7: "her second entry, which the desk had put right",
    8: "her last entry, given up for the club's",
  };
  await herCardIsIn();
  await herPhone(page, baseURL!);

  // The page from before the order: a 6 with no signal, kept on the phone. It never wrote an order, so there is none to find.
  let lost = 0;
  await page.route("**/me/card**", async (route) => {
    if (!isCardSave(route.request())) return route.fallback();
    lost += 1;
    return route.abort("internetdisconnected");
  });
  await openHerCard(page);
  await press(page, 6);
  await expect.poll(() => lost, { timeout: 30_000, message: "CONTROL: the 6 was never tried" }).toBeGreaterThan(0);
  const keys = { copy: pendingKey(ids.round, ids.player), order: pressOrderKey(ids.round, ids.player) };
  const copyKept = await page.evaluate(({ copy, order }) => {
    window.localStorage.removeItem(order);
    return window.localStorage.getItem(copy);
  }, keys);
  expect(copyKept, "CONTROL: the 6 is not kept on the phone").not.toBeNull();
  const context = page.context();
  await page.close();

  // Today's page is opened over that copy. She sends the hole it asks about, and that save hangs.
  const phone = await context.newPage();
  const saves = await holdTheFirstSave(phone);
  const deskContext = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    await signInWith(deskContext, baseURL!, club!.session, ids.event);
    await openHerCard(phone);
    const found = phone.getByRole("alertdialog", { name: "Holes on this phone were never sent" });
    await expect(found, "CONTROL: the 6 kept on the phone is not asked about").toBeVisible({ timeout: 30_000 });
    await seen("ROW3-SEEN", "3a.1 opened again over an old page's 6", phone);
    await found.getByRole("button", { name: "Send these holes" }).click();
    const first = await saves.first();
    expect(orderIn(first.body), "CONTROL: that save said its order, so it is not an old page's").toBeUndefined();
    expect(argsOf(first.body)[4], "CONTROL: that save named the card it read hole by hole, which an old page's does not").toBe("$undefined");

    // It hangs, so she taps the tab she is on. Then, once the phone takes that save for lost, she makes it a 7: that one is answered.
    await chip(phone, 3).click();
    await phone.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "My card" }).click();
    await expect.poll(() => Date.now() - first.left, { timeout: SEND_PATIENCE_MS + 20_000, message: "the phone's own patience with a save" }).toBeGreaterThan(SEND_PATIENCE_MS + 500);
    await expect(chip(phone, 3), "CONTROL: the tap on the tab opened the card anew, so the late answer has no page to come to").toHaveAttribute("aria-current", "true");
    await savedBy(phone, "the 7 pressed while the first save hangs", () => press(phone, 7));
    await saysSent(phone);
    expect((await atTheClub()).hole1, "CONTROL: the 7 is not at the club").toBe("7");
    await seen("ROW3-SEEN", "3a.2 her 7 is in, the 6 still on its way", phone);

    await withTheDesk(deskContext, async (desk) => {
      // The desk puts it right. Her next figure is asked about, and she takes the club's 4: somebody else's for certain, so nothing goes.
      await openAtTheDesk(desk);
      await deskEnters(desk, CLUBS);
      await savedBy(phone, "her 8 over the desk's 4", () => press(phone, 8));
      await asksAndSheTakesTheirs(phone, 8, "nothing goes");
      await seen("ROW3-SEEN", "3a.3 the desk put 4, she took it", phone, desk);
      // The desk slips and puts it right. She tries the 8 once more and takes the club's 4 again: the club had said 4 before, so it goes.
      await deskEnters(desk, 5);
      await deskEnters(desk, CLUBS);
      await savedBy(phone, "her 8 once more", () => press(phone, 8));
      await asksAndSheTakesTheirs(phone, 8, "it goes");
      await stands(CLUBS, WHOSE, "CONTROL: after Use theirs, before the first save lands");
      await seen("ROW3-SEEN", "3a.4 Use theirs went as a press", phone, desk);

      await first.land();
      await seen("ROW3-SEEN", "3a.5 the first save has landed, its answer not yet here", phone, desk);
      await savedBy(phone, "the first save's own answer", async () => first.answer());
      await neverSilent(phone, "the first save's answer has arrived");
      await seen("ROW3-SEEN", "3a.6 its answer has arrived", phone, desk);
    });
    await stands(6, WHOSE, "the save with no order has landed after Use theirs and been answered");
    await expect(phone.getByText(HOLE_1_IS_6), "she is not told, in the ruled words, that the 4 she chose is not on the card").toBeVisible();
    expect(await shownOnHerPhone(phone), "her phone does not show what the club holds").toBe("6");

    // She signs what she has been told: what is signed is what she was looking at.
    await certify(phone).click();
    await expect.poll(async () => (await atTheClub()).status, { timeout: 30_000, message: "the card was not signed" }).toBe("certified");
    await seen("ROW3-SEEN", "3a.7 Certify, with the change on the screen", phone);
    expect((await atTheClub()).hole1, "what was signed is not what was on the screen").toBe(await shownOnHerPhone(phone));
    noOtherErrors();
  } finally {
    saves.done();
    await deskContext.close();
  }
});

test("late save row 3b: the same save lands from a page that is gone, so nobody hears its answer, and she presses Certify", async ({ page, browser, baseURL }, testInfo) => {
  onlyThePhone(testInfo.project.name);
  test.setTimeout(240_000);
  errors.length = 0;
  const WHOSE = {
    4: "the club's figure, which she chose last with Use theirs",
    5: "the desk's slip, put right at once",
    6: "her own first entry, sent with no order",
    8: "her last entry, given up for the club's",
  };
  await herCardIsIn();
  await herPhone(page, baseURL!);

  // A 6 by mistake: its save fails on the phone and is still on its way. She puts the 4 back, that is saved, and the page is closed.
  const saves = await holdTheFirstSave(page);
  await openHerCard(page);
  await press(page, 6);
  const mistake = await saves.first();
  mistake.lose();
  await savedBy(page, "the 4 put back", () => press(page, CLUBS));
  await saysSent(page);
  await expect
    .poll(() => page.evaluate((copy) => window.localStorage.getItem(copy) === null, pendingKey(ids.round, ids.player)), { timeout: 30_000, message: "CONTROL: the phone still has a copy waiting to go" })
    .toBe(true);
  const context = page.context();
  await page.close();

  const phone = await context.newPage();
  const deskContext = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    await signInWith(deskContext, baseURL!, club!.session, ids.event);
    await openHerCard(phone);
    await seen("ROW3-SEEN", "3b.1 the card opened again", phone);
    await withTheDesk(deskContext, async (desk) => {
      await openAtTheDesk(desk);
      await deskEnters(desk, 5);
      await deskEnters(desk, CLUBS);
    });
    await savedBy(phone, "her 8 over a hole the desk has written since", () => press(phone, 8));
    await asksAndSheTakesTheirs(phone, 8, "it goes");
    await stands(CLUBS, WHOSE, "CONTROL: after Use theirs, before the old save lands");
    await seen("ROW3-SEEN", "3b.2 Use theirs went as a press", phone);

    await arrivesLate(phone, mistake, asAnOldPageSendsIt(mistake.body));
    await seen("ROW3-SEEN", "3b.3 the old save has landed, and its answer went to nobody", phone);
    await stands(6, WHOSE, "the old page's save has landed after Use theirs");

    // Certify sends the card first, and that is the answer she gets.
    await savedBy(phone, "Certify's own save", () => certify(phone).click());
    await neverSilent(phone, "Certify has heard from the club");
    await seen("ROW3-SEEN", "3b.4 Certify pressed once", phone);
    await expect(phone.getByText(HOLE_1_IS_6), "Certify does not say, in the ruled words, that the 4 she chose is not on the card").toBeVisible();
    expect((await atTheClub()).status, "Certify SIGNED a card whose hole 1 was not the one she was looking at").toBe("entered");
    await stands(6, WHOSE, "Certify has been pressed once");

    // She does what the sentence says, and signs.
    await savedBy(phone, "the 4 entered again", () => press(phone, CLUBS));
    await saysSent(phone);
    await certify(phone).click();
    await expect.poll(async () => (await atTheClub()).status, { timeout: 30_000, message: "the card was not signed" }).toBe("certified");
    await seen("ROW3-SEEN", "3b.5 the 4 entered again, and Certify", phone);
    await stands(CLUBS, WHOSE, "she has entered the 4 again and signed");
    noOtherErrors();
  } finally {
    saves.done();
    await deskContext.close();
  }
});

test("late save row 4: the desk enters the 6 her phone had landed, and then the 4 she chooses goes over it", async ({ page, browser, baseURL }, testInfo) => {
  onlyThePhone(testInfo.project.name);
  test.setTimeout(240_000);
  errors.length = 0;
  const WHOSE = { 4: "the club's old figure, which she chose last on her phone", 6: "her first entry, and the desk's own after it" };
  await herCardIsIn();
  await herPhone(page, baseURL!);
  const deskContext = await browser.newContext({ ...testInfo.project.use, baseURL: baseURL!, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const saves = await holdTheFirstSave(page);
  try {
    await signInWith(deskContext, baseURL!, club!.session, ids.event);
    await withTheDesk(deskContext, async (desk) => {
      // The desk has her card open, with the 4 on it.
      await openAtTheDesk(desk);
      await expect(deskHole(desk)).toHaveValue(String(CLUBS), { timeout: 20_000 });

      // Her 6 fails on the phone and is still on its way. The card is opened again, drawn while the club has the 4, and asks.
      await openHerCard(page);
      await press(page, 6);
      const six = await saves.first();
      expect(orderIn(six.body)?.n?.[HOLE - 1] ?? null, "CONTROL: her 6 went with no order, which is the other row").not.toBeNull();
      six.lose();
      await expect(chip(page, HOLE)).toHaveAccessibleName(/, on your phone$/);
      const context = page.context();
      await page.close();
      const phone = await context.newPage();
      await openHerCard(phone);
      const found = phone.getByRole("alertdialog", { name: "Holes on this phone were never sent" });
      await expect(found, "CONTROL: the 6 kept on the phone is not asked about").toBeVisible({ timeout: 30_000 });
      await seen("ROW4-SEEN", "4.1 the card opened again asks: her 6, the club's 4", phone, desk);

      // The 6 lands with the question open. She has told the desk as well, and the desk types it over the 4 it is looking at.
      await arrivesLate(phone, six, six.body);
      expect((await atTheClub()).hole1, "CONTROL: her 6 did not land").toBe("6");
      await seen("ROW4-SEEN", "4.2 her 6 has landed, the question still open", phone, desk);
      await deskEnters(desk, 6);
      await seen("ROW4-SEEN", "4.3 the desk entered 6 and was told Saved", phone, desk);

      // She takes what the question shows as the club's: the 4.
      const chosen = await savedBy(phone, "the club's 4, chosen", () => found.getByRole("button", { name: "Discard them" }).click());
      expect(orderIn(chosen.postData() ?? "")?.n?.[HOLE - 1] ?? null, "CONTROL: her choice went with no press on hole 1, which is not the road QA read").not.toBeNull();
      await neverSilent(phone, "the answer to her choice has arrived");
      await seen("ROW4-SEEN", "4.4 she took the club's 4", phone, desk);
      await stands(CLUBS, WHOSE, "the desk entered 6 and she then chose 4");
      expect(await shownOnHerPhone(phone), "her phone does not show what the club holds").toBe(String(CLUBS));
      await saysSent(phone);
      expect(await deskHole(desk).inputValue(), "the desk's open card no longer shows its 6: it was told after all, which QA did not read").toBe("6");

      // What the desk sees when it looks again.
      await openAtTheDesk(desk);
      await expect(deskHole(desk), "opened again, the desk does not show what the club holds").toHaveValue(String(CLUBS), { timeout: 20_000 });
      await seen("ROW4-SEEN", "4.5 the desk opened her card again", phone, desk);
    });
    noOtherErrors();
  } finally {
    saves.done();
    await deskContext.close();
  }
});
