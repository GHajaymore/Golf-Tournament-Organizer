import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signIn, type Club } from "./rounds-fixture";
import { middleOf, saidOf, savesOf, settled, stand, standsAt } from "./remembered-spot";

/**
 * FLIGHTS, THREE ROWS OF TODAY'S SCREEN (page 81, rows 1, 4 and 5; QA 80.2 b and c; 1 Jan 2027).
 *
 * A draw made by hand: eight players, Flight A and Flight B of four, the rule Manual, nothing drawn and nothing scored.
 *
 *   Row 1. The first player of Flight A is moved to Flight B, and the same spot is pressed again with the same choice.
 *          ONLY HE MOVED. A dropdown is opened by a finger and its list is the phone's own, which no test can tap: so the second
 *          press is made on WHATEVER DROPDOWN STANDS ON THE REMEMBERED PIXEL, found there and not by its name, and is given the
 *          same choice. On his own line (or on words) nothing more is pressed.
 *   Row 4. The secretary has sorted the flights by hand (one move, on the screen) and presses Generate flights.
 *          IT ASKS, and until she answers the flights are as she sorted them.
 *   Row 5. Random is chosen. NO PLAYER'S NAME is in the preview before the press: the names are dealt when she presses, so any
 *          name shown beforehand is not what will be made. CONTROL: the preview does name players under the rule it came with.
 *
 * Who is in which flight is read from the club's rows, by the flight's name.
 */

test.use({ storageState: { cookies: [], origins: [] } });

let club: Club;
let mark = "";

test.beforeAll(async ({}, testInfo) => {
  mark = `zz-flights-today-${testInfo.project.name}-${testInfo.workerIndex}`;
  club = await makeClub(mark);
});
test.afterAll(async () => {
  await dropClub(mark);
});

/** A draft event of eight in two flights of four, made by hand. */
async function heath(name: string) {
  const made = await makeEvent(club, `Heath ${name}`, { stages: [{}], players: 8, flights: 2, event: { formationRule: "manual" } });
  return { event: made.event.id, names: made.players.map((p) => p.name) };
}

/** Flight by flight, who the club holds in it: "Flight A: x, y | Flight B: z". Somebody in no flight is said too. */
async function flightsOf(eventId: string): Promise<string> {
  const groups = await prisma.group.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, name: true } });
  const players = await prisma.player.findMany({ where: { eventId }, select: { name: true, groupId: true } });
  const inFlight = (id: string | null) => players.filter((p) => p.groupId === id).map((p) => p.name).sort().join(", ");
  const known = new Set(groups.map((g) => g.id));
  const loose = players.filter((p) => !p.groupId || !known.has(p.groupId)).map((p) => p.name).sort().join(", ");
  return [...groups.map((g) => `${g.name}: ${inFlight(g.id)}`), ...(loose ? [`in no flight: ${loose}`] : [])].join(" | ");
}

const moves = (page: Page) => page.getByRole("main").getByRole("combobox", { name: /^Move .* to another flight$/ });
const moverOf = (label: string) => label.replace(/^Move /, "").replace(/ to another flight$/, "");

/** The Flights screen, live, with the first player's dropdown where a thumb would be. */
async function arrive(page: Page, names: string[]) {
  await page.goto(`/grouping?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Flights" })).toBeVisible({ timeout: 30_000 });
  await expect(moves(page), "CONTROL: the screen does not offer a move for each of the eight").toHaveCount(names.length);
  await live(moves(page));
  await stand(page, moves(page).first());
  const first = moverOf((await moves(page).first().getAttribute("aria-label")) ?? "");
  expect(names, `CONTROL: the first line's dropdown names "${first}", who is not in the field`).toContain(first);
  return { first, spot: await middleOf(moves(page).first()) };
}

/** The first player sent to Flight B by his own dropdown, and the answer in. Answers the flights as they should now stand. */
async function moveTheFirst(page: Page, eventId: string, first: string, saves: ReturnType<typeof savesOf>): Promise<string> {
  const before = await flightsOf(eventId);
  expect(before, `CONTROL: "${first}" is not in Flight A to be moved out of it`).toMatch(new RegExp(`^Flight A: [^|]*${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  await moves(page).first().selectOption({ label: "Flight B" });
  await expect.poll(() => flightsOf(eventId), { timeout: 20_000, message: `CONTROL: "${first}" was not moved to Flight B` }).not.toBe(before);
  await settled(page, saves, "the move");
  const moved = await flightsOf(eventId);
  expect(moved, `CONTROL: the move did not put "${first}" in Flight B`).toMatch(new RegExp(`Flight B: [^|]*${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  return moved;
}

test("the first player is moved to Flight B and the same spot pressed again: only he moved", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const { event, names } = await heath("moved");
  await signIn(context, baseURL!, club, event);
  const saves = savesOf(page);
  const { first, spot } = await arrive(page, names);
  const moved = await moveTheFirst(page, event, first, saves);

  const there = await standsAt(page, spot);
  const another = there.kind === "select" && /^Move .* to another flight$/.test(there.name) && moverOf(there.name) !== first;
  if (another) {
    await page.getByRole("main").getByRole("combobox", { name: there.name, exact: true }).selectOption({ label: "Flight B" });
    await settled(page, saves, "the second press");
  }
  const now = await flightsOf(event);
  const said = `"${first}" was moved to Flight B; on the same spot then stood ${saidOf(there)}${another ? ", which was given the same choice" : ", so nothing more was pressed"}; the club holds ${now}`;
  testInfo.annotations.push({ type: "seen", description: said });
  expect(now, `a second press on the spot of the first move sent somebody else to Flight B: ${said}`).toBe(moved);
});

test("Manual, flights sorted by hand: Generate flights asks, and the flights stand as she sorted them", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const { event, names } = await heath("by hand");
  await signIn(context, baseURL!, club, event);
  const saves = savesOf(page);
  const { first } = await arrive(page, names);
  const sorted = await moveTheFirst(page, event, first, saves);

  const generate = page.getByRole("main").getByRole("button", { name: /Generate flights$/ });
  await expect(generate, "CONTROL: Generate flights is not offered").toBeEnabled();
  const sent = saves.sent;
  await generate.click();
  await expect.poll(() => saves.sent, { timeout: 20_000, message: "CONTROL: Generate flights sent nothing" }).toBeGreaterThan(sent);
  await settled(page, saves, "Generate flights");
  const asked = await page.getByRole("main").getByRole("button", { name: "Keep the flights" }).isVisible();
  const now = await flightsOf(event);
  testInfo.annotations.push({ type: "seen", description: `sorted by hand: ${sorted}; after Generate flights: ${now}; ${asked ? "she was asked" : "nothing was asked"}` });
  expect({ asked, flights: now }, `Generate flights dealt again over flights sorted by hand (she had moved "${first}" to Flight B)`).toEqual({ asked: true, flights: sorted });
});

test("Random is chosen: no player's name is shown before the press", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const { event, names } = await heath("random");
  await signIn(context, baseURL!, club, event);
  await page.goto(`/grouping?bust=${Date.now()}`);
  await expect(page.getByRole("heading", { level: 1, name: "Flights" })).toBeVisible({ timeout: 30_000 });
  const how = page.locator(".card", { has: page.getByText("Formation rule", { exact: true }) }).last();
  const random = how.getByRole("button", { name: /Random$/ });
  await live(random, "the Random rule");
  await expect(how.getByText(names[0], { exact: true }).first(), "CONTROL: under the rule it came with, the preview names nobody, so this row could not see a name").toBeVisible();

  await random.click();
  await expect(how.getByText("Shuffles the whole field and deals players evenly across the flights."), "CONTROL: Random was not chosen").toBeVisible();
  const shown: string[] = [];
  for (const name of names) if ((await how.getByText(name, { exact: true }).count()) > 0) shown.push(name);
  testInfo.annotations.push({ type: "seen", description: shown.length ? `named before the press: ${shown.join(", ")}` : "nobody is named before the press" });
  expect(shown, "under Random the preview names players before Generate flights is pressed, and the names are dealt only when it is").toEqual([]);
});
