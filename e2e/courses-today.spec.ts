import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signIn, type Club } from "./rounds-fixture";
import { middleOf, saidOf, savesOf, settled, stand, standsAt, type Saves } from "./remembered-spot";

/**
 * THE CLUB'S COURSES, TWO ROWS OF TODAY'S SCREEN (page 84, rows 1 and 2; 1 Jan 2027).
 *
 * Today the club's courses are the "Courses" card of Tournament details. Three courses with a whole card each, none checked.
 * Every second tap is `page.mouse` on a REMEMBERED PIXEL, as a finger is; the truth is the club's rows.
 *
 *   Row 1. "Verify card" on the first course, and the same spot again: THE CARD IS STILL VERIFIED.
 *          (i)  the second tap within 300 ms of the first: a double tap;
 *          (ii) the second tap after the answer has come (page 84, 6.1: "Verify card" must not become "Unverify" under the
 *               same finger).
 *   Row 2. The first of three is removed ("Remove", then "Remove the course"), and the spot of that last press is tapped again.
 *          TWO REMAIN; and (6.2) the tap asks to remove no other course.
 */

test.use({ storageState: { cookies: [], origins: [] } });

/** A card that passes the club's own check: pars not sorted, every stroke index once. */
const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
const YARDS = [385, 512, 401, 362, 168, 534, 155, 410, 377, 394, 421, 181, 356, 508, 388, 432, 172, 541];
/** ms between the two taps of row 1 (i). */
const GAPS = [0, 120, 250];
const QUICK_MS = 300;

let club: Club;
let mark = "";
let eventId = "";
let three: string[] = [];

test.beforeAll(async ({}, testInfo) => {
  mark = `zz-courses-today-${testInfo.project.name}-${testInfo.workerIndex}`;
  club = await makeClub(mark);
  eventId = (await makeEvent(club, "Heath Medal", { stages: [{}], players: 2 })).event.id;
  three = ["Heath Park", "Ling Common", "Marram Links"].map((n) => `${mark} ${n}`);
});
test.afterAll(async () => {
  await dropClub(mark);
});

/** The three courses as they were: all there, none checked. */
async function threeCourses() {
  await prisma.course.deleteMany({ where: { organizationId: club.orgId } });
  for (const name of three) {
    await prisma.course.create({
      data: { organizationId: club.orgId, name, city: "Invented Heath", source: "manual", distanceUnit: "yards", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
    });
  }
}
const courses = () => prisma.course.findMany({ where: { organizationId: club.orgId }, orderBy: { name: "asc" }, select: { name: true, verifiedAt: true } });
const verified = async () => (await courses()).filter((c) => c.verifiedAt !== null).map((c) => c.name);
const kept = async () => (await courses()).map((c) => c.name);

const library = (page: Page): Locator => page.locator(".card", { has: page.locator(".card-title", { hasText: /^Courses$/ }) }).first();

/** The Courses card with its three, and `control` of the first course where a thumb would be. Answers whose course that is. */
async function arrive(page: Page, name: string): Promise<{ first: string; button: Locator }> {
  await threeCourses();
  await page.goto(`/event?bust=${Date.now()}`);
  const buttons = library(page).getByRole("button", { name, exact: true });
  await expect(buttons, `CONTROL: the screen does not offer "${name}" on each of the three courses`).toHaveCount(3);
  await live(buttons);
  await stand(page, buttons.first());
  const line = (await buttons.first().locator("xpath=ancestor::tr[1]").textContent()) ?? "";
  const first = three.find((c) => line.includes(c));
  expect(first, `CONTROL: the first line reads "${line.trim().slice(0, 60)}", which is none of the three courses`).toBeTruthy();
  return { first: first!, button: buttons.first() };
}

/* ── Row 1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

test("Verify card tapped twice within 300 ms: the card is still verified", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  await signIn(context, baseURL!, club, eventId);
  const saves = savesOf(page);
  const until = (at: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, at - Date.now())));
  const tries: { first: string; gap: number; answered: number; held: string[] }[] = [];
  for (const gap of GAPS) {
    const { first, button } = await arrive(page, "Verify card");
    const spot = await middleOf(button);
    const sent = saves.sent;
    const t0 = Date.now();
    await page.mouse.click(spot.x, spot.y);
    await until(t0 + gap);
    const t1 = Date.now();
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(() => saves.sent, { timeout: 20_000, message: "CONTROL: the first tap sent nothing" }).toBeGreaterThan(sent);
    await settled(page, saves, "Verify card");
    tries.push({ first, gap: t1 - t0, answered: saves.heard - t0, held: await verified() });
  }
  const said = tries.map((t) => `taps ${t.gap} ms apart, the last answer ${t.answered} ms after the first tap: "Verify card" on ${t.first} and the same spot again; verified now: ${t.held.join(", ") || "no course"}`);
  testInfo.annotations.push({ type: "tries", description: said.join("\n") });
  const quick = tries.map((t, i) => ({ ...t, said: said[i] })).filter((t) => t.gap < QUICK_MS);
  expect(quick.filter((t) => t.held.join("|") !== t.first).map((t) => t.said), "a double tap on Verify card left the card unverified, or another card verified").toEqual([]);
  expect(tries.length - quick.length, `CONTROL: ${tries.length - quick.length} of ${tries.length} second taps left this machine later than ${QUICK_MS} ms after the first; those say nothing about a double tap`).toBe(0);
});

test("Verify card tapped, and the same spot again after its answer: the card is still verified", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await signIn(context, baseURL!, club, eventId);
  const saves = savesOf(page);
  const { first, button } = await arrive(page, "Verify card");
  const spot = await middleOf(button);
  await page.mouse.click(spot.x, spot.y);
  await expect.poll(verified, { timeout: 20_000, message: "CONTROL: the first tap did not verify the card" }).toEqual([first]);
  await settled(page, saves, "Verify card");
  await expect(library(page).getByRole("button", { name: "Verify card", exact: true }), "CONTROL: the answer has come and the screen still offers to verify all three").toHaveCount(2);
  const there = await standsAt(page, spot);
  await page.mouse.click(spot.x, spot.y);
  await settled(page, saves, "the second tap");
  const held = await verified();
  const said = `"Verify card" on ${first}; when its answer had come, the same spot held ${saidOf(there)} and was tapped; verified now: ${held.join(", ") || "no course"}`;
  testInfo.annotations.push({ type: "tries", description: said });
  expect(held, `a second tap on the spot of Verify card took the check off again, or checked another card: ${said}`).toEqual([first]);
});

/* ── Row 2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The first course removed by "Remove" and "Remove the course", and the spot of that last press tapped again. */
async function removeTheFirstAndTapAgain(page: Page, saves: Saves): Promise<{ removed: string; left: string[]; said: string }> {
  const { first, button } = await arrive(page, "Remove");
  const bin = await middleOf(button);
  await page.mouse.click(bin.x, bin.y);
  const sure = library(page).getByRole("button", { name: "Remove the course", exact: true });
  await expect(sure, "CONTROL: Remove did not ask before removing").toHaveCount(1);
  const spot = await middleOf(sure);
  await page.mouse.click(spot.x, spot.y);
  await expect.poll(kept, { timeout: 20_000, message: "CONTROL: the first course was not removed" }).toEqual(three.filter((c) => c !== first));
  await settled(page, saves, "the removal");
  await expect(library(page).getByRole("button", { name: "Remove", exact: true }), "CONTROL: the answer has come and the screen does not list two courses").toHaveCount(2);
  const there = await standsAt(page, spot);
  await page.mouse.click(spot.x, spot.y);
  await settled(page, saves, "the second tap");
  const left = await kept();
  return { removed: first, left, said: `removed ${first}; the same spot then held ${saidOf(there)} and was tapped; the club holds ${left.join(", ") || "no course"}` };
}

test("the first of three courses removed, and the same spot tapped again: two remain", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await signIn(context, baseURL!, club, eventId);
  const { removed, left, said } = await removeTheFirstAndTapAgain(page, savesOf(page));
  testInfo.annotations.push({ type: "tries", description: said });
  expect(left, `a tap on the spot where "Remove the course" stood removed a course nobody chose: ${said}`).toEqual(three.filter((c) => c !== removed));
});

test("the first of three courses removed, and the same spot tapped again: the tap asks to remove no other course", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await signIn(context, baseURL!, club, eventId);
  const { left, said } = await removeTheFirstAndTapAgain(page, savesOf(page));
  testInfo.annotations.push({ type: "tries", description: said });
  await expect(library(page).locator("tbody tr").filter({ hasText: left[0] ?? "no course is left" }).first(), "CONTROL: the courses left are not on the screen").toBeVisible();
  await expect(library(page).getByRole("button", { name: "Remove the course", exact: true }), `the next course's Remove came up under the thumb and now asks to be removed: ${said}`).toHaveCount(0);
});
