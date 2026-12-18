import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, dayIn } from "./rounds-fixture";
import { defaultClubZone } from "./club-zone";
import { watchPageErrors } from "./page-errors";

/**
 * PACE OF PLAY READS THE CLUB'S CLOCK, NOT THE VIEWER'S DEVICE (#1648).
 *
 * The browser is in the run's zone (`E2E_TZ`, else this machine's). The club is made in a zone
 * ON ANOTHER CALENDAR DAY from it (Kiritimati UTC+14 or Pago Pago UTC-11, whichever is). Its round
 * is today AT THE CLUB, so a panel that took today from the device would vanish; and a group that
 * teed off 40 minutes ago by the club's wall would read hours behind or not started by the device's.
 * What must show: the panel, the group 40 minutes out (25 minutes behind on a 14.17-minute hole, thru 0,
 * inside three holes' time so still measured), and the "Due in" column naming club time.
 *
 * The CONTROL is the same club in the browser's own zone: the same panel, the same figure, and no
 * "club time" label, because the two clocks agree.
 *
 * Fixtures: `zz-pace-clock` club, invented names, `@example.invalid`, dropped in a `finally`. The tee
 * time is taken off the club's own wall at the moment of building, an instant, never a day helper's input.
 * Light spec: one club, one page, no scoring, nothing heavy for memory; runs on every project.
 */
const MARK = "zz-pace-clock";
const markFor = (projectName: string, tag: string) =>
  `${MARK}-${projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${tag}`;

/** Minutes since midnight on the club's wall right now. */
function wallMinutes(zone: string, at = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return get("hour") * 60 + get("minute");
}

async function run(browser: import("@playwright/test").Browser, baseURL: string, projectUse: object, mark: string, clubZone: string) {
  const errors: string[] = [];
  const context = await browser.newContext({ ...projectUse, baseURL, serviceWorkers: "block" });
  try {
    const now = wallMinutes(clubZone);
    test.skip(now < 45, "within 45 minutes of the club's midnight a tee time 40 minutes ago would be yesterday's");
    const tee = now - 40;
    const club = await makeClub(mark, { timeZone: clubZone });
    const made = await makeEvent(club, "Pace Medal", { status: "live", stages: [{ playedOn: dayIn(clubZone) }], players: 4 });
    await prisma.stage.update({
      where: { id: made.stages[0].id },
      data: {
        teeSheetPublished: true,
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            {
              name: "Group 1",
              startHole: 1,
              time: `${String(Math.floor(tee / 60)).padStart(2, "0")}:${String(tee % 60).padStart(2, "0")}`,
              playerIds: made.players.map((p) => p.id),
            },
          ],
        }),
      },
    });
    await signIn(context, baseURL, club, made.event.id);
    const page = await context.newPage();
    watchPageErrors(page, errors, "secretary");
    await page.goto(`/dashboard?bust=${Date.now()}`);
    const heading = page.getByRole("heading", { level: 2, name: /Pace of play/ });
    await expect(heading, "the pace panel did not show: today was taken from the device, not the club").toBeVisible({ timeout: 45_000 });
    const row = page.getByRole("row").filter({ hasText: "Group 1" });
    // 40 minutes out minus one hole's 14.17 is 25; a minute or two may pass while the page loads.
    await expect(row, "the group does not read by the club's clock").toContainText(/\b(25|26|27|28) min behind/);
    return { header: page.getByRole("columnheader", { name: /^Due in/ }), errors, context };
  } catch (e) {
    await context.close();
    await dropClub(mark);
    throw e;
  }
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a club a calendar day from the viewer's device: the panel shows and the group reads by the club's clock", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const deviceZone = defaultClubZone();
  const clubZone = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find((z) => dayIn(z) !== dayIn(deviceZone))!;
  expect(clubZone, "no zone is on another day from the browser's").toBeTruthy();
  const mark = markFor(testInfo.project.name, "away");
  const r = await run(browser, baseURL!, testInfo.project.use, mark, clubZone);
  try {
    await expect(r.header, "the column does not say whose time it is").toHaveText(/club time/);
    expect(r.errors, r.errors.join("\n")).toEqual([]);
  } finally {
    await r.context.close();
    await dropClub(mark);
  }
});

test("control: the club in the viewer's own zone shows the same panel and the same figure, with no club-time label", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const mark = markFor(testInfo.project.name, "own");
  const r = await run(browser, baseURL!, testInfo.project.use, mark, defaultClubZone());
  try {
    await expect(r.header).not.toHaveText(/club time/);
    expect(r.errors, r.errors.join("\n")).toEqual([]);
  } finally {
    await r.context.close();
    await dropClub(mark);
  }
});
