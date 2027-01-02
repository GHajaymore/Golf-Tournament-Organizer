import type { Page, TestInfo } from "@playwright/test";
import { test, expect } from "./coverage";
import { innerTextsOf } from "./firefox-two-worlds";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signIn } from "./rounds-fixture";

/**
 * THE ONLY WAITING REPORT TURNED DOWN ON THE BRACKET, AND THE SAME SPOT TAPPED AGAIN (2 Jan 2027).
 *
 * When the answer comes the list of reports goes and the page under it moves up, the flights panel with it: "Draw again" drew every
 * flight again at one press, so it asks first. A finger comes down where it came down before, so each second tap is `page.mouse` on a REMEMBERED PIXEL,
 * 250 ms after the list has left, and the truth is the club's own rows: who is in which flight, in which order (the ties are drawn from
 * that order, first against last), and whether the report was turned down.
 *
 * Three flights of four, drawn at random, one report on a tie of each in turn, its names on one line or on more,
 * the button where the screen puts it or low under a thumb. One test for each place on "Turn down" the finger may take: its middle,
 * its left side, its top left corner. What every second tap came down on is written on the test.
 */

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const HELD_BACK_MS = 1_500;
const AFTER_IT_LEFT_MS = 250;
const SHORT = ["Ada Fen", "Bo Lark", "Cy Moss", "Di Reed", "Ed Tarn", "Flo Wick", "Gus Yew", "Hal Birch", "Ivy Cole", "Jo Dell", "Kit Elm", "Lou Ford"];
const LONG = SHORT.map((n) => `${n.replace(" ", "-Marguerite ")}-Featherstonehaugh`);
/** As the app names three flights it has divided. */
const FLIGHTS = ["Championship flight", "First flight", "Second flight"];
/** The semi-final of each flight that its first and fourth players stand in, as the club files a report of it. */
const TIES = ["winners-0-0", "consolation-0-0", "flight3-0-0"];

/** The yes of the question "Draw again" asks. */
const DRAWS = "Draw every flight again";

type Spot = (b: { x: number; y: number; width: number; height: number }) => { x: number; y: number };
const PLACES: { name: string; spot: Spot }[] = [
  { name: "its middle", spot: (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 }) },
  { name: "its left side", spot: (b) => ({ x: b.x + 14, y: b.y + b.height / 2 }) },
  { name: "its top left corner", spot: (b) => ({ x: b.x + 14, y: b.y + 6 }) },
];

async function aKnockoutInThreeFlights(what: string, { page, baseURL }: { page: Page; baseURL?: string }, testInfo: TestInfo, work: (k: Knockout) => Promise<void>) {
  const mark = `zz-drawagain-${what}-${testInfo.project.name}`;
  const club = await makeClub(mark);
  try {
    const { event, players } = await makeEvent(club, "Club Knockout", {
      status: "live", players: 12, stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
      event: { shape: "knockout", format: "match", bracketMode: "flights" },
    });
    await signIn(page.context(), baseURL!, club, event.id);
    await work({ event: event.id, ids: players.map((p) => p.id) });
  } finally {
    await dropClub(mark);
  }
}
type Knockout = { event: string; ids: string[] };

/** The three flights as first drawn, one report waiting, and the Bracket open with it. */
async function aReportWaits(page: Page, { event, ids }: Knockout, flight: number, names: string[]) {
  for (const [i, id] of ids.entries()) await prisma.player.update({ where: { id }, data: { name: names[i], handicap: i } });
  const flights = FLIGHTS.map((name, k) => ({ name, playerIds: ids.slice(k * 4, k * 4 + 4) }));
  await prisma.event.update({ where: { id: event }, data: { bracketDraw: JSON.stringify({ v: 2, criterion: "random", flights }) } });
  await prisma.auditLog.deleteMany({ where: { eventId: event } });
  await prisma.bracketReport.deleteMany({ where: { eventId: event } });
  const [a, b] = [ids[flight * 4], ids[flight * 4 + 3]];
  await prisma.bracketReport.create({ data: { eventId: event, key: TIES[flight], winnerId: a, result: "3&2", reportedById: a, reportedBy: names[flight * 4], players: `${a}|${b}` } });
  await page.goto(`/bracket?bust=${Date.now()}`);
  const down = page.getByRole("button", { name: `Turn down the report of ${names[flight * 4]} v ${names[flight * 4 + 3]}` });
  await expect(down, "CONTROL: the report is not on the screen").toBeVisible({ timeout: 20_000 });
  await live(down, "Turn down");
  return down;
}

/** Who is in which flight, in the order drawn, by their place in the field; and the two ties of each, first against last. */
async function drawn({ event, ids }: Knockout): Promise<string> {
  const { bracketDraw } = await prisma.event.findUniqueOrThrow({ where: { id: event }, select: { bracketDraw: true } });
  const { flights } = JSON.parse(bracketDraw) as { flights: { name: string; playerIds: string[] }[] };
  const no = (id: string) => ids.indexOf(id) + 1;
  return flights.map((f) => `${f.name}: ${no(f.playerIds[0])} v ${no(f.playerIds[3])}, ${no(f.playerIds[1])} v ${no(f.playerIds[2])}`).join("; ");
}
const AS_DRAWN = "Championship flight: 1 v 4, 2 v 3; First flight: 5 v 8, 6 v 7; Second flight: 9 v 12, 10 v 11";
const record = async (event: string) => (await prisma.auditLog.findMany({ where: { eventId: event }, orderBy: { createdAt: "asc" } })).map((a) => a.action);

/** The saves this page sends: how many, and how many are still out. Each answer is kept back a while. */
async function holdsTheAnswerBack(page: Page) {
  const saves = { sent: 0, out: 0 };
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    saves.sent++;
    saves.out++;
    const answer = await route.fetch();
    await new Promise((ok) => setTimeout(ok, HELD_BACK_MS));
    await route.fulfill({ response: answer });
    saves.out--;
  });
  return saves;
}

/** What stands at a pixel: the control there by role and name, or that there is none; and how far off "Draw again" is. */
const standsAt = (page: Page, at: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const words = (n: Element) => (n.getAttribute("aria-label") ?? n.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    const here = document.elementFromPoint(x, y);
    const control = here?.closest("button, a, select, input, summary");
    const draw = [...document.querySelectorAll("button")].find((b) => words(b) === "Draw again")?.getBoundingClientRect();
    const off = (from: number, to: number, v: number) => Math.round(v < from ? from - v : v > to ? v - to : 0);
    return `${control ? `the ${control.tagName.toLowerCase()} "${words(control)}"` : "no control"}; Draw again ${draw ? `${off(draw.left, draw.right, x)} px across and ${off(draw.top, draw.bottom, y)} px down from it` : "is not on the screen"}`;
  }, at);

const saidOnScreen = async (page: Page) => (await innerTextsOf(page.getByRole("main").locator('[role="status"], [role="alert"]'))).map((t) => t.trim()).filter(Boolean).join(" / ") || "nothing";

test.describe("the only report turned down, and the same spot tapped again", () => {
  test.beforeEach(({ page }, testInfo) => {
    test.skip(!["phone", "small-phone"].includes(testInfo.project.name), "walked at phone and small phone size");
    test.setTimeout(240_000);
    page.setDefaultTimeout(20_000);
  });

  for (const [n, place] of PLACES.entries())
    test(`tapped at ${place.name}: every flight stays as it was drawn`, async ({ page, baseURL }, testInfo) => {
      await aKnockoutInThreeFlights(`place${n}`, { page, baseURL }, testInfo, async (k) => {
        const saves = await holdsTheAnswerBack(page);
        const redrawn: string[] = [];
        const metAt: string[] = [];
        for (const names of [SHORT, LONG])
          for (const flight of [0, 1, 2])
            for (const low of [false, true]) {
              const down = await aReportWaits(page, k, flight, names);
              expect(await drawn(k), "CONTROL: the flights do not start as drawn").toBe(AS_DRAWN);
              await down.scrollIntoViewIfNeeded();
              if (low) await page.evaluate((top) => scrollBy(0, top - innerHeight * 0.8), (await down.boundingBox())!.y);
              await page.waitForTimeout(250);
              const spot = place.spot((await down.boundingBox())!);
              const before = saves.sent;
              await page.mouse.click(spot.x, spot.y);
              await page.locator('[aria-labelledby="reported-results"]').waitFor({ state: "detached" });
              await page.waitForTimeout(AFTER_IT_LEFT_MS);
              const there = await standsAt(page, spot);
              metAt.push(there);
              await page.mouse.click(spot.x, spot.y);
              await page.waitForTimeout(300);
              await expect.poll(() => saves.out, { timeout: 20_000, message: "a save is still out" }).toBe(0);
              await page.waitForTimeout(300);
              expect(await prisma.bracketReport.count({ where: { eventId: k.event } }), "CONTROL: the report was not turned down").toBe(0);
              let asks = "";
              for (const yes of ["Undo the flights", DRAWS])
                if ((await page.getByRole("button", { name: yes }).count()) > 0) asks = `; it asks "${yes}", and a third tap there meets ${await standsAt(page, spot)}`;
              const now = await drawn(k);
              const line =
                `${FLIGHTS[flight]}, ${names === SHORT ? "short" : "long"} names, ${low ? "low under a thumb" : "as the screen puts it"}: the second tap came down on ${there}; ` +
                `${saves.sent - before} saves; ${now === AS_DRAWN ? "nothing redrawn" : `REDRAWN to ${now}`}; on the record: ${(await record(k.event)).join(", ")}; the screen said: ${await saidOnScreen(page)}${asks}`;
              testInfo.annotations.push({ type: now === AS_DRAWN ? "stands" : "redrawn", description: line });
              if (now !== AS_DRAWN) redrawn.push(line);
            }
        expect(redrawn, `a second tap on ${place.name} drew the flights again, and nobody asked for it`).toEqual([]);
        // The corner is where the fault was seen at both sizes: there the press must have come up under the finger, or this says nothing.
        if (place.name === "its top left corner")
          expect(metAt.some((t) => t.startsWith('the button "Draw again"')), `CONTROL: no second tap came down on Draw again, so nothing is proved. They met: ${[...new Set(metAt)].join(" / ")}`).toBe(true);
      });
    });

  test("CONTROL: Draw again pressed on purpose: refused while the report waits; once it is turned down, it asks, and the yes draws every flight again", async ({ page, baseURL }, testInfo) => {
    await aKnockoutInThreeFlights("control", { page, baseURL }, testInfo, async (k) => {
      const down = await aReportWaits(page, k, 0, SHORT);
      const again = page.getByRole("button", { name: "Draw again" });
      await again.click();
      await page.getByRole("button", { name: DRAWS }).click();
      await expect(page.getByRole("alert").filter({ hasText: "so the flights were not changed" })).toBeVisible({ timeout: 20_000 });
      testInfo.annotations.push({ type: "refused", description: `while it waits: ${await saidOnScreen(page)}` });
      expect(await drawn(k)).toBe(AS_DRAWN);
      await down.click();
      await expect(down).toHaveCount(0, { timeout: 20_000 });
      expect(await prisma.bracketReport.count({ where: { eventId: k.event } })).toBe(0);
      await expect(again).toBeEnabled();
      await again.click();
      await page.getByRole("button", { name: "Keep", exact: true }).click();
      await expect(again).toBeVisible();
      expect(await drawn(k), "Keep draws nothing").toBe(AS_DRAWN);
      await again.click();
      await page.getByRole("button", { name: DRAWS }).click();
      await expect.poll(() => drawn(k), { timeout: 20_000, message: "CONTROL: Draw again drew nothing" }).not.toBe(AS_DRAWN);
      await expect(again).toBeEnabled({ timeout: 20_000 });
      testInfo.annotations.push({ type: "drawn", description: `${AS_DRAWN} became ${await drawn(k)}; on the record: ${(await record(k.event)).join(", ")}; the screen said: ${await saidOnScreen(page)}` });
    });
  });
});
