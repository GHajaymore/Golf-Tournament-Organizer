import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, dropClub, signInWith, type Club } from "./rounds-fixture";

/**
 * A TAP ON ITS WAY, AND THE MATCH CARD UNDER IT (Score entry, 31 Dec 2026).
 *
 * The three answers of a hole stand one above the other, 32 px each. Lines above the card used to come and go as a save was
 * sent and answered, and the card moved with them by 24 to 76 px: a thumb already on its way to one answer came down on
 * another, and the club stored it. Nothing that changes while a match is scored stands over the card now.
 *
 *   1. THE CARD STANDS STILL: 0 px between a press and its answer, for a match's first hole, a match begun earlier, a Clear, a
 *      Clear whose answer was lost, the hole that decides the match and a Clear at the very end of the page, with names of
 *      ordinary and of great length; and for the first hole after a match's nine was chosen.
 *   2. TWO PRESSES: the answer of the first is held, and lands so long before the second, which comes down on a REMEMBERED
 *      PIXEL and not on a button found again: where it stood before the first press, or while the answer was out. Red only
 *      when the club holds a side nobody tapped; a tap that came down on nothing is counted and written on the test.
 *
 * CLEAR ASKS FIRST (1 Jan 2027), on the line under it. The press measured is its yes: the question is opened before, and both the yes
 * and the hole to be tapped are on the screen.
 *
 * SCROLL ANCHORING IS OFF HERE. Where a browser has it, it hides a card that moves at some places of the page and not at others;
 * a browser without it shows every one.
 */

test.use({ serviceWorkers: "block" });

const HOLES = 18;
/** ms from the first press to the second. */
const PACES = [300, 600, 1000];
/** ms from the first press's answer to the second press. */
const LEADS = [0, 100, 300];

type Side = "A" | "B";
type Match = { event: string; round: string; match: string; a: string; b: string };
/** A match as the club holds it, a letter a hole and "-" for a blank. */
const card = (letters: string, holes = HOLES) => JSON.stringify(Array.from({ length: holes }, (_, i) => (letters[i] ?? "-").replace("-", "") || null));

let club: Club;
let mark = "";
let ordinary: Match;
let long: Match;
/** A round of nine holes, whose nine nobody has said. */
let nine: Match;

async function singles(name: string, a: string, b: string, holes = HOLES): Promise<Match> {
  const event = await prisma.event.create({
    data: {
      organizationId: club.orgId, name: `${mark} ${name}`, status: "live", shape: "single", format: "match", dates: "", course: "Home",
      city: "", address: "", regDeadline: "", shareToken: `${mark}-${name}`, scoreEntryBy: "players", scoreEntryWindow: "during",
      customPars: JSON.stringify(new Array(HOLES).fill(4)),
      customYards: JSON.stringify(new Array(HOLES).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: HOLES }, (_, i) => i + 1)),
    },
  });
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes } });
  const group = await prisma.group.create({ data: { eventId: event.id, name: "Group A", position: 0 } });
  const [pa, pb] = await Promise.all(
    [a, b].map((player, i) =>
      prisma.player.create({ data: { eventId: event.id, groupId: group.id, name: player, email: `${mark}-${name}-${i}@example.invalid`, status: "confirmed", seed: i + 1, handicap: 0 } }),
    ),
  );
  const match = await prisma.match.create({
    data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: pa.id, playerBId: pb.id, teamAId: "", teamBId: "", holes: card("", holes) },
  });
  return { event: event.id, round: stage.id, match: match.id, a, b };
}

test.beforeAll(async ({}, testInfo) => {
  mark = `zz-card-moves-${testInfo.project.name}-${testInfo.workerIndex}`;
  club = await makeClub(mark);
  ordinary = await singles("ordinary", "Zz Ailsa Muir", "Zz Bram Hale");
  long = await singles("long", "Zz Bartholomew Featherstonehaugh-Carmichael", "Zz Wilhelmina Throckmorton-Abercrombie");
  nine = await singles("nine", "Zz Ailsa Muir", "Zz Bram Hale", 9);
});

test.afterAll(async () => {
  await dropClub(mark);
});

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "small-phone", "walked at phone and desktop size");
  if (testInfo.project.name === "phone") await page.setViewportSize({ width: 393, height: 852 });
});

const hole = (page: Page, m: Match, n: number, side: Side) => page.getByRole("button", { name: `Hole ${n} to ${side === "A" ? m.a : m.b}`, exact: true });
const clearButton = (page: Page) => page.getByRole("button", { name: "Clear", exact: true });
const middleOf = async (button: Locator) => {
  const r = (await button.boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const yesClear = (page: Page) => page.getByRole("button", { name: "Clear the match", exact: true });
/** Clear pressed, its question open, and the page drawn up until its yes is clear of the foot of the screen (the tab bar stands there). */
async function askedToClear(page: Page) {
  await clearButton(page).click();
  await expect(yesClear(page), "Clear did not ask").toBeVisible();
  await page.evaluate((y) => window.scrollBy(0, Math.max(0, y - (innerHeight - 140))), (await middleOf(yesClear(page))).y);
  await page.waitForTimeout(250);
}
const pressAt = (page: Page, at: { x: number; y: number }, touch: boolean) => (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
const until = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at - Date.now())));

/** The match's saves on this page. `next`: what becomes of the answer of the next one; the club has it either way. */
type Saves = { next: "answered" | "held" | "lost"; out: number; heard: number; letGo: () => void };
async function savesOf(page: Page, m: Match): Promise<Saves> {
  const saves: Saves = { next: "answered", out: 0, heard: 0, letGo: () => {} };
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route("**/entry**", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !(req.postData() ?? "").startsWith(`["${m.match}"`)) return route.fallback();
    const { next } = saves;
    saves.next = "answered";
    saves.out++;
    const gone = next === "answered" ? Promise.resolve() : new Promise<void>((ok) => (saves.letGo = ok));
    const response = await route.fetch();
    await gone;
    await (next === "lost" ? route.abort("connectionreset") : route.fulfill({ response }));
    saves.out--;
    saves.heard = Date.now();
  });
  return saves;
}
const settled = (saves: Saves) => expect.poll(() => saves.out === 0 && Date.now() - saves.heard > 400, { timeout: 20_000, message: "a save is still out" }).toBe(true);

/** The match opened as the club holds it, with the hole to be tapped halfway down the screen. */
async function opened(page: Page, m: Match, held: string, n: number): Promise<Saves> {
  const begun = /[ABH]/.test(held);
  await prisma.match.update({
    where: { id: m.match },
    data: { holes: card(held, m === nine ? 9 : HOLES), scoreStatus: "pending", scoredAt: begun ? new Date() : null, enteredBy: begun ? "Rowan Secretary" : "" },
  });
  await page.goto(`/entry?round=${m.round}`);
  await page.addStyleTag({ content: "* { overflow-anchor: none !important }" });
  const saves = await savesOf(page, m);
  await live(hole(page, m, n, "A"));
  await stand(page, m, n);
  return saves;
}
const stand = async (page: Page, m: Match, n: number) => {
  await hole(page, m, n, "A").scrollIntoViewIfNeeded();
  const { y } = await middleOf(hole(page, m, n, "A"));
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), y);
  await page.waitForTimeout(250);
};

/* ── 1. The card stands still ──────────────────────────────────────────────────────────────────────────────────────── */

const PRESSES: { press: string; held: string; hole: number; clear?: true; back?: true; answer: "held" | "lost"; atTheEnd?: true }[] = [
  { press: "a match's first hole", held: "", hole: 1, answer: "held" },
  { press: "a hole of a match begun earlier", held: "---A", hole: 1, answer: "held" },
  { press: "a Clear", held: "ABA", hole: 1, clear: true, answer: "held" },
  { press: "a Clear whose answer was lost", held: "ABA", hole: 1, clear: true, answer: "lost" },
  { press: "the hole that decides the match", held: "AAAAAAAAA", hole: 10, answer: "held" },
  // What stands under the card goes with a Clear, and a page scrolled to its end that grows shorter pulls the card down.
  { press: "the only hole taken back, the page at its end", held: "A", hole: 1, back: true, answer: "held", atTheEnd: true },
  { press: "a Clear of a decided match, the page at its end", held: "AAAAAAAAAA", hole: 1, clear: true, answer: "held", atTheEnd: true },
  // The offer to record a concession goes as the card decides the match, and is taller than what comes.
  { press: "the hole that decides the match, the page at its end", held: "AAAAAAAAA", hole: 10, answer: "held", atTheEnd: true },
];

for (const names of ["ordinary", "long"] as const)
  for (const { press, held, hole: n, clear, back, answer, atTheEnd } of PRESSES) {
    test(`the card stands still, ${names} names: ${press}`, async ({ page, context, baseURL, hasTouch }, testInfo) => {
      test.setTimeout(90_000);
      const m = names === "ordinary" ? ordinary : long;
      await signInWith(context, baseURL!, club.session, m.event);
      const saves = await opened(page, m, held, n);
      if (clear) await askedToClear(page);
      if (atTheEnd) await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const y = async () => Math.round((await middleOf(hole(page, m, n, "A"))).y);
      const before = await y();
      saves.next = answer;
      await pressAt(page, await middleOf(clear ? yesClear(page) : hole(page, m, n, "A")), !!hasTouch);
      await expect.poll(() => saves.out, { message: "the press sent nothing" }).toBe(1);
      await page.waitForTimeout(300);
      const out = await y();
      saves.letGo();
      await settled(saves);
      const answered = await y();
      // What was pressed is what happened: a card nobody touched stands still too.
      const now = (await prisma.match.findUniqueOrThrow({ where: { id: m.match } })).holes;
      expect(now, "CONTROL: the club does not hold what was pressed").toBe(clear || back ? card("") : card(`${held.slice(0, n - 1)}A${held.slice(n)}`));
      testInfo.annotations.push({ type: "moved", description: `${out - before} px while the answer was out, ${answered - out} px when it came` });
      expect({ out: out - before, answered: answered - out }, "the card moved under the hand").toEqual({ out: 0, answered: 0 });
    });
  }

test("the card stands still: the first hole after its nine was chosen", async ({ page, context, baseURL, hasTouch }, testInfo) => {
  await signInWith(context, baseURL!, club.session, nine.event);
  const saves = await opened(page, nine, "", 1);
  const which = page.locator("label", { hasText: "Nine" }).locator("select");
  await live(which);
  await which.selectOption("front");
  await expect.poll(async () => (await prisma.match.findUniqueOrThrow({ where: { id: nine.match } })).nine).toBe("front");
  await settled(saves);
  await stand(page, nine, 1);
  const y = async () => Math.round((await middleOf(hole(page, nine, 1, "A"))).y);
  const before = await y();
  await pressAt(page, await middleOf(hole(page, nine, 1, "A")), !!hasTouch);
  const pressed = await y();
  await expect.poll(async () => (await prisma.match.findUniqueOrThrow({ where: { id: nine.match } })).holes, { message: "CONTROL: the club does not hold what was pressed" }).toContain("A");
  await settled(saves);
  const answered = await y();
  testInfo.annotations.push({ type: "moved", description: `${pressed - before} px at the press, ${answered - pressed} px at its answer` });
  expect({ pressed: pressed - before, answered: answered - pressed }, "the card moved under the hand").toEqual({ pressed: 0, answered: 0 });
});

test("Clear does not come up to the hand as Save them now is pressed and goes", async ({ page, context, baseURL, hasTouch }, testInfo) => {
  await signInWith(context, baseURL!, club.session, ordinary.event);
  const saves = await opened(page, ordinary, "", 1);
  saves.next = "lost";
  await pressAt(page, await middleOf(hole(page, ordinary, 1, "A")), !!hasTouch);
  await expect.poll(() => saves.out, { message: "the press sent nothing" }).toBe(1);
  saves.letGo();
  const again = page.getByRole("button", { name: "Save them now", exact: true });
  await live(again);
  await settled(saves);
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.4), (await middleOf(again)).y);
  await page.waitForTimeout(250);
  const y = async () => Math.round((await middleOf(clearButton(page))).y);
  const before = await y();
  saves.next = "held";
  await pressAt(page, await middleOf(again), !!hasTouch);
  await expect.poll(() => saves.out, { message: "Save them now sent nothing" }).toBe(1);
  await expect(again, "CONTROL: the button went as it was pressed").toHaveCount(0);
  const out = await y();
  saves.letGo();
  await settled(saves);
  const answered = await y();
  testInfo.annotations.push({ type: "moved", description: `Clear ${out - before} px at the press, ${answered - out} px at its answer` });
  expect(out, "Clear came up as Save them now went").toBeGreaterThanOrEqual(before);
  expect(answered, "Clear came up as the answer came").toBeGreaterThanOrEqual(out);
});

test("two taps on Save them now clear nothing, and Clear pressed once only asks", async ({ page, context, baseURL, hasTouch }) => {
  await signInWith(context, baseURL!, club.session, ordinary.event);
  const held = async () => (await prisma.match.findUniqueOrThrow({ where: { id: ordinary.match } })).holes;
  const saves = await opened(page, ordinary, "-B", 1);
  saves.next = "lost";
  await pressAt(page, await middleOf(hole(page, ordinary, 1, "A")), !!hasTouch);
  await expect.poll(() => saves.out, { message: "the press sent nothing" }).toBe(1);
  saves.letGo();
  const again = page.getByRole("button", { name: "Save them now", exact: true });
  await live(again);
  await settled(saves);
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.4), (await middleOf(again)).y);
  await page.waitForTimeout(250);
  const at = await middleOf(again);
  await pressAt(page, at, !!hasTouch);
  await until(Date.now() + 300);
  await pressAt(page, at, !!hasTouch);
  await page.waitForTimeout(500);
  await settled(saves);
  expect(await held(), "the second tap took a hole off").toBe(card("AB"));

  // Clear on its own takes nothing off: it asks, by both names, and Keep stands where it stood.
  await clearButton(page).click();
  await expect(page.getByText(/Every hole, the result and both cards are taken off\.$/)).toContainText(ordinary.a);
  await page.waitForTimeout(1500);
  expect(await held(), "one press of Clear cleared the match").toBe(card("AB"));
  await page.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(yesClear(page)).toHaveCount(0);
  await expect(clearButton(page)).toBeVisible();
  expect(await held()).toBe(card("AB"));
});

/* ── 2. Two presses, the second on a remembered pixel ──────────────────────────────────────────────────────────────── */

type Aim = "before" | "waiting";
type Try = { pace: number; lead: number; tapped: Side; landed: string; shown: string; held: string; moved: number };

async function twoPresses(page: Page, m: Match, touch: boolean, o: { held: string; clear?: true; settledFirst?: true; aim: Aim; pace: number; lead: number; side: Side }): Promise<Try> {
  const n = o.clear ? 1 : 2;
  const saves = await opened(page, m, o.held, n);
  if (o.settledFirst) {
    await hole(page, m, 4, "A").click();
    await settled(saves);
    await stand(page, m, n);
  }
  if (o.clear) await askedToClear(page);
  const target = hole(page, m, n, o.side);
  await expect(target, "CONTROL: the hole to be tapped is not on the screen").toBeInViewport();
  // What the second press came down on, written by the page as it happens.
  await page.evaluate(() => {
    const w = window as unknown as { zzLanded: string[] };
    w.zzLanded = [];
    addEventListener("click", (e) => w.zzLanded.push((e.target as Element).closest("button")?.getAttribute("aria-label") ?? "no button"), true);
  });
  const before = await middleOf(target);
  const first = await middleOf(o.clear ? yesClear(page) : hole(page, m, 1, "A"));
  saves.next = "held";
  await pressAt(page, first, touch);
  const t0 = Date.now();
  await until(t0 + Math.max(60, o.pace - o.lead - 60));
  const waiting = await middleOf(target);
  await until(t0 + o.pace - o.lead);
  saves.letGo();
  await until(t0 + o.pace);
  const at = o.aim === "before" ? before : waiting;
  await pressAt(page, at, touch);
  await page.waitForTimeout(300);
  await settled(saves);
  const landed = await page.evaluate(() => (window as unknown as { zzLanded: string[] }).zzLanded.slice(1).join(", ") || "nothing");
  const pressed = async (name: string) => (await page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed")) === "true";
  const shown = (await pressed(`Hole ${n} to ${m.a}`)) ? "A" : (await pressed(`Hole ${n} to ${m.b}`)) ? "B" : (await pressed(`Hole ${n} halved`)) ? "H" : "-";
  const holes = JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: m.match } })).holes) as (string | null)[];
  return { pace: o.pace, lead: o.lead, tapped: o.side, landed, shown, held: holes[n - 1] ?? "-", moved: Math.round((await middleOf(target)).y - at.y) };
}

const ROWS: { title: string; held: string; clear?: true; settledFirst?: true; aim: Aim }[] = [
  { title: "a match's first hole saved, hole 2 tapped where it stood before", held: "", aim: "before" },
  { title: "a match's first hole saved, hole 2 tapped where it stood while the answer was out", held: "", aim: "waiting" },
  { title: "a match cleared, hole 1 tapped where it stood before", held: "---A", clear: true, aim: "before" },
  { title: "a match cleared, hole 1 tapped where it stood while the answer was out", held: "---A", clear: true, aim: "waiting" },
  { title: "a match begun earlier, the first tap on this screen, hole 2 tapped where it stood before", held: "---A", aim: "before" },
  { title: "CONTROL: a hole already saved on this screen, hole 2 tapped where it stood before", held: "", settledFirst: true, aim: "before" },
];

for (const { title, ...row } of ROWS) {
  test(`${title}: the club never holds a side nobody tapped`, async ({ page, context, baseURL, hasTouch }, testInfo) => {
    test.setTimeout(300_000);
    await signInWith(context, baseURL!, club.session, ordinary.event);
    const tries: Try[] = [];
    for (const pace of PACES) for (const lead of LEADS) for (const side of ["A", "B"] as const) tries.push(await twoPresses(page, ordinary, !!hasTouch, { ...row, pace, lead, side }));
    const said = tries.map((t) => `${t.pace} ms, answer ${t.lead} ms before: tapped ${t.tapped}, came down on ${t.landed}, screen ${t.shown}, club ${t.held}, card moved ${t.moved} px`);
    const wrong = said.filter((_, i) => tries[i].held !== "-" && tries[i].held !== tries[i].tapped);
    const lost = tries.filter((t) => t.held === "-").length;
    testInfo.annotations.push({ type: "tries", description: [`${tries.length} tries: ${wrong.length} stored wrong, ${lost} lost, ${tries.length - wrong.length - lost} right`, ...said].join("\n") });
    expect(wrong, "the club holds a side nobody tapped").toEqual([]);
    // The control has to have pressed something: every tap goes in, on a card that stands still.
    if (row.settledFirst) expect(tries.map((t) => [t.held, t.shown, t.moved]), "the control did not enter every tap").toEqual(tries.map((t) => [t.tapped, t.tapped, 0]));
  });
}
