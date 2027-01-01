import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, dayIn, memberSession, signInWith, type Club } from "./rounds-fixture";

/**
 * A QUICK TAP ON PURPOSE IS TAKEN (1 Jan 2027): the other side of `a-second-tap-takes-nobody-else.spec.ts`.
 *
 * The app takes no repeat tap on a spot for 0.6 s after something ELSE has come to stand there, so that a thumb coming down twice
 * does not answer for the next person in a list. Three places are worked quickly at ONE spot by somebody who means every tap, and
 * the guard must lose none of them:
 *
 *   1. My match, won or halved hole by hole: the same side given two holes running. The card moves on 160 ms after an answer and
 *      takes none for 400 ms after that tap (its own rule, B117, far older than the guard: a tap at 300 ms is dropped BY THE CARD,
 *      with its note). So the second tap comes at 300 ms or as soon after as the card takes an answer again, which is well inside
 *      the guard's 0.6 s of the card moving. Both holes are read from the club's own row.
 *   2. The strip of holes above that card: a tap on a hole brings it to the middle, so the next hole comes to stand where the
 *      finger was. Three taps on one spot, 250 ms apart, walk three holes on. Nothing is stored: the screen is read, and the
 *      club's row is read to be as it was.
 *   3. Setting up an event by a few questions, on a phone: Next and Next again 250 ms later, on two questions running that leave
 *      Next on one spot, moves on two questions.
 *
 * Every tap is a finger on a REMEMBERED PIXEL (`page.touchscreen` where the project has touch, `page.mouse` on a laptop), never a
 * button found again. The page writes down what each tap came down on and which of them it was given: a tap that came down and
 * was never given to the page was held by the guard, and the failure says so.
 *
 * NOT HERE: two pad keys 200 ms apart on a card kept for a side. The pad's own 400 ms drops the second on every card, which is
 * the pad's rule and not the guard's; as fast as the pad takes a key is the last row of the other spec.
 *
 * Own club `zz-quick-tap-*`, invented names, `@example.invalid`, dropped when the file is done.
 */

// The service worker is kept out of the way of the match's saves.
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

/** ms between two taps that are a walk along one spot. */
const GAP_MS = 250;
/** Later than this and the machine was slow: the taps were no quick walk, and the row says nothing. */
const STILL_QUICK_MS = 450;
/** The card moves on 160 ms after an answer and the guard holds a changed spot for 600: a tap later than their sum was never the guard's. */
const INSIDE_THE_GUARD_MS = 760;
/** Longer than the guard holds a spot, so that nothing done to set a row up is part of it. */
const GUARD_IS_OVER_MS = 700;

let club: Club;
/** A second club with no tournament yet: the one that is asked the set-up questions. */
let newClub: Club;
let mark = "";
let match = { event: "", id: "", session: "", me: "", other: "" };

/** The club's row of the match, a letter a hole and "." for none. */
const HELD_BEFORE = ["H", ...new Array<null>(17).fill(null)];
const atTheClub = async () => (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes) as (string | null)[]).map((h) => h ?? ".").join("");

test.beforeAll(async ({}, testInfo) => {
  mark = `zz-quick-tap-${testInfo.project.name}-${testInfo.workerIndex}`;
  club = await makeClub(mark);
  newClub = await makeClub(`${mark}-new`);
  // A round robin of two played today, launched, players keeping their own match by who won each hole.
  const { timeZone } = await prisma.organization.findUniqueOrThrow({ where: { id: club.orgId }, select: { timeZone: true } });
  const m = await makeEvent(club, "Singles", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18, playedOn: dayIn(timeZone) }],
    players: 2,
    flights: 1,
    event: { launchedAt: new Date(), format: "match", scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  const [me, other] = m.players;
  const row = await prisma.match.create({
    data: { eventId: m.event.id, stageId: m.stages[0].id, groupId: m.flights[0].id, round: 1, playerAId: me.id, playerBId: other.id, holes: JSON.stringify(HELD_BEFORE) },
  });
  const { session } = await memberSession(m.event.id, me.email, me.name);
  match = { event: m.event.id, id: row.id, session, me: me.name, other: other.name };
});

test.afterAll(async () => {
  await dropClub(mark);
});

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const middleOf = async (button: Locator) => {
  const r = (await button.boundingBox())!;
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
};
const until = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at - Date.now())));
/** A finger, or a laptop's pointer, on one pixel. */
const tapAt = (page: Page, at: { x: number; y: number }, touch: boolean) => (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));

/**
 * From now on the page writes down the button each tap came down on, and the button of each tap it was given. The guard listens
 * first and stops a tap it holds, so a tap that came down and is not among those given was held by the guard.
 */
async function noteTaps(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { zzDown: string[]; zzGiven: string[] };
    w.zzDown = [];
    w.zzGiven = [];
    const said = (e: Event) => {
      const b = e.target instanceof Element ? e.target.closest("button") : null;
      return b ? `"${(b.getAttribute("aria-label") ?? b.textContent ?? "").trim()}"` : "no button";
    };
    window.addEventListener("pointerdown", (e) => w.zzDown.push(said(e)), true);
    window.addEventListener("click", (e) => w.zzGiven.push(said(e)), true);
  });
}
async function tapsOf(page: Page) {
  const { down, given } = await page.evaluate(() => {
    const w = window as unknown as { zzDown: string[]; zzGiven: string[] };
    return { down: w.zzDown, given: w.zzGiven };
  });
  const held = down.length - given.length;
  const said = `the taps came down on ${down.join(" then ") || "nothing the page saw"}; the page was given ${given.join(" then ") || "none of them"}${
    held > 0 ? ` (${held} held by the second-tap guard)` : ""
  }`;
  return { down, given, said };
}

/** The control a finger is about to tap, a little under the middle of the screen, and the page held still. */
async function stand(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const { y } = await middleOf(control);
  await page.evaluate((top) => window.scrollBy(0, top - innerHeight * 0.55), y);
  await page.waitForTimeout(250);
}

/** One hole of the strip above the card. */
const chip = (page: Page, hole: number) => page.getByRole("main").getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
/** The answer that gives a hole to the player whose phone this is. */
const mine = (page: Page, hole: number) =>
  page.getByRole("group", { name: `Who won hole ${hole}`, exact: true }).getByRole("button", { name: new RegExp(`^Hole ${hole} to ${literal(match.me)}`) });

/** My match opened as the club holds it: the 1st halved, so the card stands on the 2nd and the line of the score is already drawn. */
async function myMatch(page: Page) {
  await prisma.match.update({ where: { id: match.id }, data: { holes: JSON.stringify(HELD_BEFORE) } });
  await page.goto(`/me/match?m=${encodeURIComponent(match.id)}&bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(literal(match.other)) }), "CONTROL: My match did not draw").toBeVisible({ timeout: 30_000 });
  await expect(mine(page, 2), "CONTROL: the card is not on the 2nd, the first hole with no result").toBeVisible();
  await live(mine(page, 2), "the card's answers");
}

test("My match: the same side given two holes running on one spot, as fast as the card takes the next hole, and the club holds both", async ({ page, context, baseURL, hasTouch }, testInfo) => {
  test.setTimeout(90_000);
  await signInWith(context, baseURL!, match.session, match.event);
  await myMatch(page);
  await stand(page, mine(page, 2));
  const at = await middleOf(mine(page, 2));
  await noteTaps(page);
  /** The card is on this hole and takes an answer again: its own hold, 400 ms from the last answer, is over. */
  const takesAnAnswer = (hole: number) =>
    page.waitForFunction(
      (label) => {
        const asked = document.querySelector(`[role="group"][aria-label="${label}"]`);
        return !!asked && !asked.querySelector('button[aria-disabled="true"]');
      },
      `Who won hole ${hole}`,
      { polling: "raf", timeout: 10_000 },
    );

  const t0 = Date.now();
  await tapAt(page, at, !!hasTouch);
  // 300 ms on, or when the card itself takes the 3rd: a tap the card refuses is the card's, and says nothing of the guard.
  await until(t0 + 300);
  await takesAnAnswer(3);
  const gap = Date.now() - t0;
  await tapAt(page, at, !!hasTouch);
  await page.waitForTimeout(300);
  const taps = await tapsOf(page);
  testInfo.annotations.push({ type: "tries", description: `${gap} ms apart: ${taps.said}` });
  expect(gap, `CONTROL: the second tap left this machine ${gap} ms after the first, past the guard's 0.6 s of the card moving: ${taps.said}`).toBeLessThan(INSIDE_THE_GUARD_MS);
  expect(taps.down[1] ?? "", `CONTROL: the second tap did not come down on the 3rd's answer for the same side, so the card moved under the finger: ${taps.said}`).toContain(`Hole 3 to ${match.me}`);

  // By the card: the 1st was halved before anybody tapped, and the 2nd and the 3rd went to the side that was tapped, A as drawn.
  await expect.poll(async () => (await atTheClub()).slice(0, 4), { timeout: 20_000, message: `a hole given on purpose was not stored, ${gap} ms after the one before: ${taps.said}` }).toBe("HAA.");
});

test("the strip of holes: one spot tapped three times, 250 ms apart, walks three holes on", async ({ page, context, baseURL, hasTouch }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the strip moves under a finger where it is wider than the screen, at the phone sizes");
  test.setTimeout(90_000);
  await signInWith(context, baseURL!, match.session, match.event);
  await myMatch(page);
  // The 6th is brought to the middle, slowly: the 7th then stands one place to its right, and that place is the spot.
  await chip(page, 6).click();
  await expect(chip(page, 6), "CONTROL: the strip did not open the 6th").toHaveAttribute("aria-current", "true");
  await stand(page, chip(page, 7));
  await page.waitForTimeout(GUARD_IS_OVER_MS);
  const at = await middleOf(chip(page, 7));
  await noteTaps(page);

  const t0 = Date.now();
  const left: number[] = [];
  for (const nth of [0, 1, 2]) {
    await until(t0 + nth * GAP_MS);
    left.push(Date.now() - t0);
    await tapAt(page, at, !!hasTouch);
  }
  await page.waitForTimeout(300);
  const taps = await tapsOf(page);
  const paces = [left[1] - left[0], left[2] - left[1]];
  testInfo.annotations.push({ type: "tries", description: `${paces.join(" and ")} ms apart: ${taps.said}` });
  expect(Math.max(...paces), `CONTROL: this machine was too slow for a quick walk (${paces.join(" and ")} ms apart): ${taps.said}`).toBeLessThan(STILL_QUICK_MS);
  expect(taps.down[0] ?? "", `CONTROL: the first tap did not come down on the 7th: ${taps.said}`).toContain("Hole 7,");
  expect(taps.down[1] ?? "", `CONTROL: the strip did not bring the 8th to the spot the 7th was tapped on, so the row says nothing: ${taps.said}`).toContain("Hole 8,");

  await expect(chip(page, 9), `three taps on one spot of the strip did not walk three holes on: ${taps.said}`).toHaveAttribute("aria-current", "true", { timeout: 10_000 });
  await expect(page.getByRole("group", { name: "Who won hole 9", exact: true }), "the strip is on the 9th and the card is not").toBeVisible();
  expect(await atTheClub(), "a walk along the strip stored something").toBe(`H${".".repeat(17)}`);
});

test("setting up an event by a few questions: Next, and Next again 250 ms later on the same spot, moves on two questions", async ({ page, context, baseURL, hasTouch }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "a laptop shows every question on one screen, with no Next");
  test.skip(testInfo.project.name === "small-phone", "at 320 no two questions running leave Next on one spot (measured 1 Jan 2027), so there is no second tap to lose");
  test.setTimeout(150_000);
  await context.addCookies([{ name: "ng_session", value: newClub.session, url: baseURL! }]);
  await page.goto(`/choose?stay=1&bust=${Date.now()}`);
  await page.getByRole("link", { name: "Set up with a few questions" }).click();
  await expect(page.getByRole("heading", { name: "Set up with a few questions" }), "CONTROL: the questions did not draw").toBeVisible({ timeout: 30_000 });
  const questions = page.getByRole("region", { name: "Set up with a few questions" });
  const next = questions.getByRole("button", { name: "Next" });
  const back = questions.getByRole("button", { name: "Back" });
  await live(next, "Next");
  const where = async () => ((await questions.getByText(/^Question \d+ of \d+$/).textContent()) ?? "").trim();
  const total = Number((await where()).split(" of ")[1]);
  expect(total, `CONTROL: "${await where()}" leaves no two presses of Next running`).toBeGreaterThanOrEqual(3);
  const on = (q: number) => expect(questions.getByText(`Question ${q} of ${total}`, { exact: true }), `the questions are not on ${q} of ${total}`).toBeVisible();
  await on(1);
  const forwardFrom = async (q: number) => {
    await next.click();
    await on(q + 1);
  };
  const backTo = async (q: number) => {
    await back.click();
    await on(q);
  };
  const nextStands = async () => {
    const r = (await next.boundingBox())!;
    return { top: Math.round(r.y), bottom: Math.round(r.y + r.height), x: Math.round(r.x + r.width / 2) };
  };

  // WHERE THE QUESTION ALLOWS IT: questions are not all of one height, so Next does not always stay under the finger. Each pair
  // of questions running is measured slowly, there and back until the page stands still, and the first pair that leaves at
  // least 20 px of Next on one spot is the one walked quickly.
  const screen = page.viewportSize()!;
  const measured: string[] = [];
  let spot: { q: number; x: number; y: number } | null = null;
  for (let q = 1; q + 2 <= total && !spot; q++) {
    if (q > 1) await forwardFrom(q - 1);
    for (let again = 0; again < 2; again++) {
      await next.scrollIntoViewIfNeeded();
      await forwardFrom(q);
      await backTo(q);
    }
    const here = await nextStands();
    await forwardFrom(q);
    const then = await nextStands();
    await backTo(q);
    const hereAgain = await nextStands();
    const top = Math.max(here.top, then.top);
    const bottom = Math.min(here.bottom, then.bottom);
    measured.push(`question ${q}: Next from ${here.top} to ${here.bottom} px, then from ${then.top} to ${then.bottom} px on question ${q + 1}`);
    if (hereAgain.top === here.top && here.top >= 0 && here.bottom <= screen.height && bottom - top >= 20) spot = { q, x: here.x, y: Math.round((top + bottom) / 2) };
  }
  testInfo.annotations.push({ type: "measured", description: measured.join("; ") });
  expect(spot, `CONTROL: no two questions running leave Next on one spot at this size, so the row says nothing of the guard: ${measured.join("; ")}`).not.toBeNull();
  const { q, x, y } = spot!;

  await page.waitForTimeout(GUARD_IS_OVER_MS);
  await noteTaps(page);
  const t0 = Date.now();
  await tapAt(page, { x, y }, !!hasTouch);
  await until(t0 + GAP_MS);
  const gap = Date.now() - t0;
  await tapAt(page, { x, y }, !!hasTouch);
  await page.waitForTimeout(300);
  const taps = await tapsOf(page);
  testInfo.annotations.push({ type: "tries", description: `from question ${q}, ${gap} ms apart: ${taps.said}` });
  expect(gap, `CONTROL: the second press left this machine ${gap} ms after the first, which is no quick press: ${taps.said}`).toBeLessThan(STILL_QUICK_MS);
  expect(taps.down[1] ?? "", `CONTROL: the second press did not come down on Next: ${taps.said}`).toContain("Next");
  await expect.poll(where, { timeout: 10_000, message: `Next pressed twice from question ${q} did not move on two questions: ${taps.said}` }).toBe(`Question ${q + 2} of ${total}`);
});
