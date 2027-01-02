import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signIn, type Club } from "./rounds-fixture";

/**
 * TWO TAPS ON ONE SPOT OF PRIZES & SIDE GAMES (page 82, rows 1 and 2; QA 80.1 and 80.2 a; 1 Jan 2027).
 *
 * A finger does not find a button again by its name: it comes down where it came down before. So every second tap here is
 * `page.mouse` on a REMEMBERED PIXEL, and the truth is read from the club's own rows, never from the screen.
 *
 *   Row 1. Three people have asked to join a game. The organizer taps the first one's tick-in button, and the same spot again.
 *          ONE person is in: the one whose name was on the button.
 *          (i)  the second tap within 300 ms of the first. Red here means the greying comes too late: SERIOUS (QA 80.2 a).
 *          (ii) the second tap after the answer has come back. The known fault: the next name has moved up under the thumb.
 *          In a skins pot, in a contest, and in a side game the cards settle (birdies): the third door on the same list,
 *          `confirmSideGameEntry` (second-tap class, row 12).
 *   Row 2. Three prizes. The first is removed (the bin, then "Remove it"), and the spot of that last press is tapped again.
 *          Two remain; and (page 82, 6.3) the tap asks to remove no other prize.
 *
 * Each try is written on the test: how far apart the taps were, when the answer came, what the second tap came down on, and who
 * the club holds.
 */

test.use({ storageState: { cookies: [], origins: [] } });

/** ms between the two taps of row 1 (i): one straight after the other, a quick double tap, a slow one. */
const GAPS = [0, 120, 250];
const QUICK_MS = 300;

type Game = { event: string; round: string; asked: { id: string; name: string }[]; inIt: () => Promise<string[]>; askAgain: () => Promise<unknown> };

let club: Club;
let mark = "";
let skins: Game;
let contest: Game;
let sideGame: Game;
let prizes: { event: string; round: string };

/** An event of four with one round, money answered, nothing on it yet. */
async function heath(name: string) {
  const made = await makeEvent(club, `Heath ${name}`, { stages: [{}], players: 4, event: { moneyMode: "split" } });
  const nameOf = new Map(made.players.map((p) => [p.id, p.name]));
  return { event: made.event.id, round: made.stages[0].id, asked: made.players.slice(0, 3).map((p) => ({ id: p.id, name: p.name })), nameOf };
}

test.beforeAll(async ({}, testInfo) => {
  mark = `zz-two-taps-${testInfo.project.name}-${testInfo.workerIndex}`;
  club = await makeClub(mark);

  const s = await heath("skins");
  const pot = await prisma.skinsPot.create({ data: { eventId: s.event, stageId: s.round, net: true, scope: "full", groupKey: "", buyInCents: 500 } });
  await prisma.skinsEntry.createMany({ data: s.asked.map((p) => ({ potId: pot.id, playerId: p.id, confirmed: false })) });
  skins = {
    ...s,
    inIt: async () => (await prisma.skinsEntry.findMany({ where: { potId: pot.id, confirmed: true } })).map((e) => s.nameOf.get(e.playerId) ?? e.playerId).sort(),
    askAgain: () => prisma.skinsEntry.updateMany({ where: { potId: pot.id }, data: { confirmed: false } }),
  };

  const c = await heath("contest");
  const kp = await prisma.contest.create({ data: { eventId: c.event, stageId: c.round, kind: "closest-pin", name: `${mark} nearest the pin`, hole: 7, buyInCents: 500, createdBy: "zz" } });
  await prisma.contestEntry.createMany({ data: c.asked.map((p) => ({ contestId: kp.id, playerId: p.id, confirmed: false })) });
  contest = {
    ...c,
    inIt: async () => (await prisma.contestEntry.findMany({ where: { contestId: kp.id, confirmed: true, excluded: false } })).map((e) => c.nameOf.get(e.playerId) ?? e.playerId).sort(),
    askAgain: () => prisma.contestEntry.updateMany({ where: { contestId: kp.id }, data: { confirmed: false, excluded: false, won: false } }),
  };

  const b = await heath("side game");
  const birdies = await prisma.sideGame.create({ data: { eventId: b.event, stageId: b.round, kind: "birdies", buyInCents: 500, groupKey: "", createdBy: "zz" } });
  await prisma.sideGameEntry.createMany({ data: b.asked.map((p) => ({ sideGameId: birdies.id, playerId: p.id, confirmed: false })) });
  sideGame = {
    ...b,
    inIt: async () => (await prisma.sideGameEntry.findMany({ where: { sideGameId: birdies.id, confirmed: true, excluded: false } })).map((e) => b.nameOf.get(e.playerId) ?? e.playerId).sort(),
    askAgain: () => prisma.sideGameEntry.updateMany({ where: { sideGameId: birdies.id }, data: { confirmed: false, excluded: false } }),
  };

  const p = await heath("prizes");
  prizes = { event: p.event, round: p.round };
});

test.afterAll(async () => {
  await dropClub(mark);
});

const middleOf = async (button: Locator) => {
  const r = (await button.boundingBox())!;
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
};
const until = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at - Date.now())));

/** The saves this page sends from now on: how many, how many are still out, and when the last answer came. */
type Saves = { sent: number; out: number; heard: number };
function savesOf(page: Page): Saves {
  const saves: Saves = { sent: 0, out: 0, heard: 0 };
  const mine = new Set<unknown>();
  page.on("request", (req) => {
    if (req.method() !== "POST" || !req.headers()["next-action"]) return;
    mine.add(req);
    saves.sent++;
    saves.out++;
  });
  const done = (req: unknown) => {
    if (!mine.delete(req)) return;
    saves.out--;
    saves.heard = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return saves;
}
/** Every save answered, and the screen given time to draw the answer. */
const settled = (saves: Saves, what: string) => expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 600, { timeout: 30_000, message: `${what}: a save is still out` }).toBe(true);

/** What each tap came down on, written by the page as it happens. */
async function noteTaps(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { zzLanded: string[] };
    w.zzLanded = [];
    addEventListener(
      "pointerdown",
      (e) => {
        const b = document.elementFromPoint(e.clientX, e.clientY)?.closest("button");
        w.zzLanded.push(b ? `"${(b.getAttribute("aria-label") ?? b.textContent ?? "").trim()}"${b.disabled ? " (greyed)" : ""}` : "no button");
      },
      true,
    );
  });
}
const landed = (page: Page) => page.evaluate(() => (window as unknown as { zzLanded: string[] }).zzLanded);

/** The control a finger is about to tap, a little under the middle of the screen, and the page held still. */
async function stand(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const { y } = await middleOf(control);
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), y);
  await page.waitForTimeout(250);
}

/** Today's screen, and the room that takes its place, which stands behind its switch. */
type Look = { where: string; at: (path: string) => string };
const LOOKS: Look[] = [
  { where: "", at: (path) => path },
  { where: "@redesign, in the room: ", at: (path) => consoleUrl(path, "build") },
];

/* ── Row 1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

const ticks = (page: Page) => page.getByRole("main").getByRole("button", { name: /^Tick in / });

/** The game's screen with its three asks, the first tick-in button where a thumb would be. Answers whose name it carries. */
async function arrive(page: Page, game: Game, look: Look): Promise<{ first: string; at: { x: number; y: number } }> {
  await game.askAgain();
  await page.goto(look.at(`/prizes?round=${game.round}&bust=${Date.now()}`));
  await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
  await expect(ticks(page), "CONTROL: the screen does not offer the three who asked").toHaveCount(3);
  await live(ticks(page));
  await stand(page, ticks(page).first());
  const words = ((await ticks(page).first().textContent()) ?? "").trim();
  const first = game.asked.find((p) => words === `Tick in ${p.name}`)?.name;
  expect(first, `CONTROL: the first button reads "${words}", which is none of the three who asked`).toBeTruthy();
  await noteTaps(page);
  return { first: first!, at: await middleOf(ticks(page).first()) };
}

type Try = { gap: number; answered: number; landed: string[]; held: string[] };
const saidOf = (first: string) => (t: Try) =>
  `taps ${t.gap} ms apart, the first answered after ${t.answered} ms: tapped "Tick in ${first}" and the same spot again; the taps came down on ${t.landed.join(" then ") || "nothing the page saw"}; in the game: ${t.held.join(", ") || "nobody"}`;

for (const look of LOOKS) for (const [what, game] of [["a skins pot", () => skins], ["a contest", () => contest], ["a side game", () => sideGame]] as const) {
  test(`${look.where}three asked to join ${what}, the first one's tick-in tapped twice within 300 ms: one is in`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const g = game();
    await signIn(context, baseURL!, club, g.event);
    const saves = savesOf(page);
    const tries: (Try & { first: string })[] = [];
    for (const gap of GAPS) {
      const { first, at } = await arrive(page, g, look);
      const sentBefore = saves.sent;
      const t0 = Date.now();
      await page.mouse.click(at.x, at.y);
      await until(t0 + gap);
      const t1 = Date.now();
      await page.mouse.click(at.x, at.y);
      await expect.poll(() => saves.sent, { timeout: 20_000, message: "CONTROL: the first tap sent nothing" }).toBeGreaterThan(sentBefore);
      await settled(saves, what);
      tries.push({ first, gap: t1 - t0, answered: saves.heard - t0, landed: await landed(page), held: await g.inIt() });
    }
    const said = tries.map((t) => saidOf(t.first)(t));
    testInfo.annotations.push({ type: "tries", description: said.join("\n") });
    // A second tap that came later than a double tap is row (ii)'s case and is judged there.
    const quick = tries.filter((t) => t.gap < QUICK_MS);
    const wrong = quick.filter((t) => t.held.join("|") !== t.first).map((t) => saidOf(t.first)(t));
    expect(wrong, `a double tap on one tick-in button of ${what} left somebody else in the game, or nobody`).toEqual([]);
    expect(tries.length - quick.length, `CONTROL: ${tries.length - quick.length} of ${tries.length} second taps left this machine later than ${QUICK_MS} ms after the first; those say nothing about a double tap`).toBe(0);
  });

  test(`${look.where}three asked to join ${what}, the first one's tick-in tapped, and the same spot again after its answer: one is in`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const g = game();
    await signIn(context, baseURL!, club, g.event);
    const saves = savesOf(page);
    const { first, at } = await arrive(page, g, look);
    const t0 = Date.now();
    await page.mouse.click(at.x, at.y);
    await expect.poll(g.inIt, { timeout: 20_000, message: "CONTROL: the first tap put nobody in the game" }).toEqual([first]);
    await settled(saves, what);
    await expect(page.getByRole("main").getByRole("button", { name: `Tick in ${first}`, exact: true }), "CONTROL: the answer has come and the first is still offered to be ticked in").toHaveCount(0);
    const answered = saves.heard - t0;
    const t1 = Date.now();
    await page.mouse.click(at.x, at.y);
    // A second save, where there is one, has left by now; `settled` then waits for its answer.
    await page.waitForTimeout(700);
    await settled(saves, what);
    const t: Try = { gap: t1 - t0, answered, landed: await landed(page), held: await g.inIt() };
    testInfo.annotations.push({ type: "tries", description: saidOf(first)(t) });
    expect(t.held, `a second tap on the spot where "Tick in ${first}" stood put somebody in the game who was not tapped: ${saidOf(first)(t)}`).toEqual([first]);
  });
}

/* ── Row 2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Three prizes, the first removed by its bin and "Remove it", and the spot of that last press tapped again. */
async function removeTheFirstAndTapAgain(page: Page, look: Look): Promise<{ removed: string; kept: string[]; cameDownOn: string[] }> {
  const three = ["Best gross", "Best net", "Nearest the pin"].map((c) => `${mark} ${c}`);
  await prisma.prize.deleteMany({ where: { eventId: prizes.event } });
  await prisma.prize.createMany({ data: three.map((category, i) => ({ eventId: prizes.event, position: i + 1, category, amount: 10 * (i + 1) })) });
  const saves = savesOf(page);
  await page.goto(look.at(`/prizes?round=${prizes.round}&bust=${Date.now()}`));
  await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
  const main = page.getByRole("main");
  const amounts = main.getByLabel(/^Amount for /).locator("visible=true");
  await expect(amounts, "CONTROL: the screen does not list the three prizes").toHaveCount(3);
  const removed = ((await amounts.first().getAttribute("aria-label")) ?? "").replace(/^Amount for /, "");
  expect(three, `CONTROL: the first prize on the screen is "${removed}", which is none of the three`).toContain(removed);
  const bins = main.getByRole("button", { name: "Remove prize" }).locator("visible=true");
  await live(bins);
  await stand(page, bins.first());
  await noteTaps(page);

  const bin = await middleOf(bins.first());
  await page.mouse.click(bin.x, bin.y);
  const sure = main.getByRole("button", { name: /^Remove( it)?$/ }).locator("visible=true");
  await expect(sure, "CONTROL: the bin did not ask before removing").toHaveCount(1);
  // A question's yes takes no tap in its first 0.6 s (`useSecondTap`): this one is meant.
  await expect(sure).not.toHaveAttribute("aria-disabled", "true");
  const spot = await middleOf(sure);
  await page.mouse.click(spot.x, spot.y);
  await expect
    .poll(async () => (await prisma.prize.findMany({ where: { eventId: prizes.event } })).map((p) => p.category), { timeout: 20_000, message: "CONTROL: the first prize was not removed" })
    .not.toContain(removed);
  await settled(saves, "the removal");
  await expect(amounts, "CONTROL: the answer has come and the screen does not list two prizes").toHaveCount(2);

  await page.mouse.click(spot.x, spot.y);
  await page.waitForTimeout(700);
  await settled(saves, "the second tap");
  const kept = (await prisma.prize.findMany({ where: { eventId: prizes.event }, orderBy: { position: "asc" } })).map((p) => p.category);
  return { removed, kept, cameDownOn: await landed(page) };
}

for (const look of LOOKS) {
  test(`${look.where}the first of three prizes removed, and the same spot tapped again: two remain`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await signIn(context, baseURL!, club, prizes.event);
    const { removed, kept, cameDownOn } = await removeTheFirstAndTapAgain(page, look);
    const said = `removed "${removed}"; the taps came down on ${cameDownOn.join(" then ") || "nothing the page saw"}; the club holds ${kept.join(", ") || "no prize"}`;
    testInfo.annotations.push({ type: "tries", description: said });
    expect(kept.length, `a tap on the spot where "Remove it" stood removed a prize nobody chose: ${said}`).toBe(2);
  });

  test(`${look.where}the first of three prizes removed, and the same spot tapped again: the tap asks to remove no other prize`, async ({ page, context, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await signIn(context, baseURL!, club, prizes.event);
    const { removed, kept, cameDownOn } = await removeTheFirstAndTapAgain(page, look);
    const said = `removed "${removed}"; the taps came down on ${cameDownOn.join(" then ") || "nothing the page saw"}; the club holds ${kept.join(", ") || "no prize"}`;
    testInfo.annotations.push({ type: "tries", description: said });
    const main = page.getByRole("main");
    await expect(main.getByLabel(/^Amount for /).locator("visible=true"), "CONTROL: the prizes left are not on the screen").toHaveCount(kept.length);
    await expect(main.getByRole("button", { name: /^Remove( it)?$/ }).locator("visible=true"), `the next prize's bin came up under the thumb and now asks to be removed: ${said}`).toHaveCount(0);
  });
}
