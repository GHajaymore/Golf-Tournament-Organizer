import { randomBytes } from "node:crypto";
import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signInWith } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { addDays } from "../src/lib/domain/round-dates";

/**
 * PICTURES OF THE DESKTOP FRAME FOR THE SIGN-OFF (RD-15, first set, 14 Dec 2026). Never merged.
 * Each is the window, not the whole page. Club, course, event and players are invented; the mark stays in ids, and a picture with
 * "zz" on it, in its words or in a box, is refused. The club is deleted by id, because its name no longer starts with the mark.
 */
const ROOMS = [["home", "/dashboard"], ["event-details", "/event"], ["entries", "/registration"], ["score-entry", "/entry"]] as const;
const SIZES = [[1024, 768], [1280, 900], [1440, 900]] as const;
const STATES = ["before", "playing", "completed"] as const;

for (const ground of ["light", "dark"]) {
  for (const state of STATES) {
    test(`pictures: ${state} ${ground}`, async ({ page, context, baseURL }, testInfo) => {
      test.setTimeout(300_000);
      const mark = `zz-pic15-${state}-${ground}`;
      const club = await makeClub(mark);
      try {
        const org = await prisma.organization.update({ where: { id: club.orgId }, data: { name: "Larchmere Golf Club", themeAppearance: ground } });
        const today = clubToday(org.timeZone);
        const first = { before: addDays(today, 12), playing: today, completed: addDays(today, -2) }[state];
        const { event, stages, players } = await makeEvent(club, "Larchmere Autumn Championship", {
          status: { before: "draft", playing: "live", completed: "completed" }[state],
          stages: [{ playedOn: first }, { playedOn: addDays(first, 1) }],
          players: 8,
          event: {
            name: "Larchmere Autumn Championship", course: "Larchmere Links", startOn: first, endOn: addDays(first, 1), dates: "",
            shareToken: `larchmere-${randomBytes(6).toString("hex")}`,
            ...(state === "before" ? {} : { launchedAt: new Date() }),
          },
        });
        for (const [i, p] of players.entries()) await prisma.player.update({ where: { id: p.id }, data: { email: `entry-${i + 1}-${randomBytes(3).toString("hex").replace(/z/g, "y")}@example.invalid` } });
        for (const stage of state === "completed" ? stages : state === "playing" ? stages.slice(0, 1) : []) {
          for (const p of state === "completed" ? players : players.slice(0, 3)) await returnCard(event.id, stage.id, p.id);
        }
        await signInWith(context, baseURL!, club.session, event.id);
        for (const [name, path] of ROOMS) {
          await page.setViewportSize({ width: 1280, height: 900 });
          await page.goto(`${path}?stepper=1&build=1`);
          await expect(page.locator(".sh-rail"), `${path} is not in the frame`).toBeVisible({ timeout: 30_000 });
          for (const [w, h] of SIZES) {
            await page.setViewportSize({ width: w, height: h });
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.waitForTimeout(400);
            const read = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((i) => ` ${i.value}`).join(""));
            expect(read, "the fixture's mark can be read in the picture").not.toMatch(/zz-/i);
            await page.screenshot({ path: testInfo.outputPath(`${state}-${name}-${w}-${ground}.png`) });
          }
        }
      } finally {
        await prisma.organization.deleteMany({ where: { id: club.orgId } });
        await dropClub(mark);
      }
    });
  }
}
