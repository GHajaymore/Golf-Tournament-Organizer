import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { consoleUrl } from "../src/lib/console-url";
import { clubToday } from "../src/lib/domain/club-clock";
import { addDays } from "../src/lib/domain/round-dates";
import * as events from "./console/events";
import { faceTold } from "./console/which";
import { innerTextsOf } from "./firefox-two-worlds";
import { watchPageErrors } from "./page-errors";
import { pageSidewaysPx } from "./overflow";
import { dropClub, makeClub, makeEvent, returnCard, sessionOf, signInWith, type Club } from "./rounds-fixture";
import { prisma, statusFixture } from "./status-fixture";

/**
 * THE NEW EVENT ROOMS, HELD TO WHAT THEY SAY (RD-06, RD-07, RD-08, RD-15): a press leads where it says it does, a word agrees with the line under
 * it, and nothing offered on the old screens is missing. Walked at a desk and on a phone, and read back from the database where it saves.
 *
 *   assistant     Rounds & formats says the next job, and never sends an assistant to a room that is the organizer's
 *   casual round  a casual round is sent to Score entry from Event details and from Rounds & formats, in the new look as in the old
 *   finished      the results are final: no "Done", no "Locked because", over a date that still has its Change
 *   close         "Close Round 1" opens Round 1 where it is closed, though Round 2 is being played
 *   card          a course whose card nobody has checked is said on Rounds & formats
 *   Events        the bin is inside the table at 834 wide, and each event its organizer runs carries Copy
 *   Events, 834   at the address everybody has: the table as it was while the rooms are off, a card for each event once they are on
 *   New event     a team cup from the list of starting points, in three presses, with its two teams to name; and the way to a casual round
 *   field limit   twenty entered and the limit lowered to sixteen: nobody is taken out, and Entries says the field is four over
 *
 * The rooms are drawn by the preview's address where they are still off. Two things can only be seen with the rooms on and no other screen
 * of the redesign (`Close Round 1`, and what the bar marks): there, a run with the rooms off looks at the old screen instead.
 *
 * Invented names, `zz-` marks, `@example.invalid`; every club is dropped in a `finally`. Memory: one context and one page a test.
 */
const ZONE = process.env.E2E_TZ || "America/New_York";
const TODAY = clubToday(ZONE);
const NO_STORE = { storageState: { cookies: [], origins: [] }, serviceWorkers: "block" as const };
const medal = (playedOn: string) => ({ type: "Stroke Play Round", format: "Stroke Play", playedOn });
const card = (page: Page) => page.locator('main [data-look="card"]').first();

test.describe("the new rooms keep their word", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at desk and phone size");
    test.setTimeout(180_000);
  });

  test("an assistant reads the next job on Rounds & formats and is never sent to the organizer's own rooms", async ({ browser, baseURL }, testInfo) => {
    const f = await statusFixture(browser, baseURL, testInfo, { family: "word-assistant", event: { startOn: addDays(TODAY, 9), endOn: addDays(TODAY, 9) }, rounds: [medal(addDays(TODAY, 9))] });
    const errors: string[] = [];
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, ...NO_STORE });
    const user = await prisma.user.create({ data: { email: `${f.mark}-helper@example.invalid`, name: "Zz Status Helper", password: "x:unusable", emailVerifiedAt: new Date() } });
    try {
      // The event's course has gone: the next job is the organizer's, on Event details.
      await prisma.event.update({ where: { id: f.eventId }, data: { course: "", courseId: null } });
      await prisma.account.create({ data: { eventId: f.eventId, name: "Zz Status Helper", email: user.email, role: "assistant" } });
      const ways = async (page: Page) => {
        const all = card(page).locator("a[href]");
        const to: string[] = [];
        for (let i = 0; i < (await all.count()); i++) to.push(new URL((await all.nth(i).getAttribute("href"))!, baseURL).pathname);
        return to;
      };
      const organizer = await f.ctx.newPage();
      await organizer.goto(consoleUrl("/stages", "build"));
      await expect(card(organizer).locator(".r-dock")).toContainText("Next:");
      expect(await ways(organizer), "CONTROL: the organizer has the way to Event details").toContain("/event");
      const says = (await innerTextsOf(card(organizer).locator(".r-dock")))[0].split("\n")[0];

      await signInWith(ctx, baseURL!, sessionOf(user.id), f.eventId);
      const page = await ctx.newPage();
      watchPageErrors(page, errors);
      await page.goto(consoleUrl("/stages", "build"));
      await expect(card(page).locator(".r-dock"), "the assistant is not told what is next").toContainText(says);
      const offered = await ways(page);
      for (const href of offered) {
        await page.goto(consoleUrl(href, "build"));
        expect(new URL(page.url()).search, `${href} turned the assistant away`).not.toContain("denied");
      }
      expect(offered).not.toContain("/event");
      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
      await f.done();
      await prisma.user.deleteMany({ where: { id: user.id } });
    }
  });

  test("a casual round is sent to Score entry from both rooms, in the new look as in the old", async ({ browser, baseURL }, testInfo) => {
    const f = await statusFixture(browser, baseURL, testInfo, { family: "word-casual", players: 2, event: { shape: "match", status: "live" }, rounds: [medal("")] });
    try {
      const page = await f.ctx.newPage();
      for (const path of ["/event", "/stages", consoleUrl("/event", "build"), consoleUrl("/stages", "build")]) {
        await page.goto(path);
        await expect(page, path).toHaveURL(/\/entry/, { timeout: 30_000 });
        await expect(page.getByRole("heading", { level: 1, name: "The round" }), path).toBeVisible({ timeout: 30_000 });
        await expect(page.locator(".r-dock"), `${path}: a dock with nothing to say`).toHaveCount(0);
      }
    } finally {
      await f.done();
    }
  });

  test("the results are final: Event details says what is fixed, and no word over it says otherwise", async ({ browser, baseURL }, testInfo) => {
    const day = addDays(TODAY, -3);
    const f = await statusFixture(browser, baseURL, testInfo, { family: "word-final", event: { startOn: day, endOn: day, status: "completed" }, rounds: [medal(day)] });
    try {
      await prisma.stage.updateMany({ where: { eventId: f.eventId }, data: { closedAt: new Date() } });
      const page = await f.ctx.newPage();
      await page.goto(consoleUrl("/event", "build"));
      await expect(card(page)).toContainText("The name, the course and the tees were fixed when the results were made final.");
      await expect(card(page)).not.toContainText("Locked because");
      await expect(card(page).getByRole("button", { name: "Change Date" }), "the date is not changeable after all: the words above are wrong").toBeVisible();
      await expect(card(page).locator(".c-band")).not.toContainText("Done");
    } finally {
      await f.done();
    }
  });

  test("Close Round 1 opens Round 1 where it is closed, though Round 2 is being played", async ({ browser, baseURL }, testInfo) => {
    const f = await statusFixture(browser, baseURL, testInfo, {
      family: "word-close",
      event: { startOn: addDays(TODAY, -1), endOn: TODAY, status: "live" },
      rounds: [medal(addDays(TODAY, -1)), medal(TODAY)],
      saves: true,
    });
    try {
      for (const stageId of f.stageIds) for (const playerId of f.playerIds) await returnCard(f.eventId, stageId, playerId);
      const [r1, r2] = f.stageIds;
      const page = await f.ctx.newPage();
      await page.goto(`/stages?round=${r1}&open=close`);
      await expect(page.getByRole("heading", { name: "Rounds & formats" }).first()).toBeVisible({ timeout: 30_000 });
      if ((await page.locator("[data-rounds-screen]").count()) === 0) {
        // The old screen, while the new one is off: the same address opens the round's own box, as it always has.
        await expect(page.locator(`[id="round-${r1}"] button[aria-expanded]`).first(), "the address opens nothing on the old screen").toHaveAttribute("aria-expanded", "true");
        return;
      }
      const line = card(page).locator('[data-setup-row="on-the-day"]');
      await expect(line, "the press opened another line").toHaveClass(/is-open/);
      await expect(line.getByLabel("Which round?"), "it is on the round being played, not the one named").toHaveValue(r1);
      // Nobody signed the cards the fixture returned, so the tick asks once before it closes the round.
      await line.getByRole("checkbox").first().click();
      await line.getByRole("button", { name: "Close anyway" }).click();
      await expect.poll(async () => (await prisma.stage.findUniqueOrThrow({ where: { id: r1 } })).closedAt, { message: "the tick did not close Round 1" }).not.toBeNull();
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: r2 } })).closedAt, "Round 2 was closed by it").toBeNull();

      // CONTROL: the same address without its last word opens the round's own line.
      await page.goto(`/stages?round=${r2}`);
      await expect(card(page).locator(`[data-setup-row="round-${r2}"]`)).toHaveClass(/is-open/);
    } finally {
      await f.done();
    }
  });

  test("Event details is marked where she is, and Courses, which is a part of it, is not", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the bar across the top is a desk's");
    const f = await statusFixture(browser, baseURL, testInfo, { family: "word-here", rounds: [medal(addDays(TODAY, 9))] });
    try {
      const page = await f.ctx.newPage();
      await page.goto("/event");
      await expect(page.locator("main.app-main")).toBeVisible();
      if ((await page.locator(".sh-bar").count()) === 0) return void (await expect(page.locator(".sidebar, aside").first(), "neither the bar nor the old menu is drawn").toBeVisible());
      await expect(page.locator('.sh-rail a[aria-current="page"]')).toHaveText(["Event details"]);
      expect(await innerTextsOf(page.locator('.sh-bar a[aria-current="page"]')), "the bar marks a second place").toEqual([]);
    } finally {
      await f.done();
    }
  });

  test("a course whose card nobody has checked is said on Rounds & formats, with the way to it", async ({ browser, baseURL }, testInfo) => {
    // A net round: the fixture gives it a course of the club's own, with nobody's word that the card is right.
    const f = await statusFixture(browser, baseURL, testInfo, { family: "word-card", rounds: [{ ...medal(addDays(TODAY, 9)), scoringBasis: "net" }] });
    try {
      const page = await f.ctx.newPage();
      const said = () => card(page).locator('[data-rounds-note="check-card"]');
      await prisma.course.updateMany({ where: { organizationId: f.orgId }, data: { source: "directory", verifiedAt: null } });
      await page.goto(consoleUrl("/stages", "build"));
      await expect(said()).toHaveCount(1);
      await expect(said()).toContainText(`${f.mark} Home: check its card`);
      // The reason and the way to it are behind the ⓘ, as on every screen that says this.
      const why = said().locator("summary").first();
      await expect(async () => {
        if (!(await said().getByRole("link").first().isVisible())) await why.click({ timeout: 2_000 });
        await expect(said().getByRole("link").first()).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await said().getByRole("link").first().click();
      await expect(page).toHaveURL(/\/(courses|event)\?.*course=/, { timeout: 30_000 });
      // CONTROL: once somebody has checked it, there is nothing to say.
      await prisma.course.updateMany({ where: { organizationId: f.orgId }, data: { verifiedAt: new Date(), verifiedBy: "Zz Status Organizer" } });
      await page.goto(consoleUrl("/stages", "build"));
      await expect(card(page)).toBeVisible();
      await expect(said()).toHaveCount(0);
    } finally {
      await f.done();
    }
  });

  test.describe("the club's events", () => {
    const withClub = async (what: string, project: string, run: (club: Club) => Promise<void>) => {
      const mark = `zz-word-${what}-${project}`;
      const club = await makeClub(mark);
      await prisma.user.update({ where: { id: club.userId }, data: { emailVerifiedAt: new Date() } });
      try {
        await run(club);
      } finally {
        await dropClub(mark);
      }
    };

    test("the bin is on the screen whatever the width, and each event its organizer runs has a Copy", async ({ page, context, baseURL }, testInfo) => {
      await withClub("bin", testInfo.project.name, async (club) => {
        const names = ["Autumn Medal in aid of the Greenkeepers' Fund", "Spring Four-Ball"];
        const made = [];
        for (const n of names) made.push(await makeEvent(club, n, { stages: [medal(TODAY)] }));
        await signInWith(context, baseURL!, club.session, made[0].event.id);
        for (const width of testInfo.project.name === "desktop" ? [821, 834, 1024, 1280] : [390]) {
          await page.setViewportSize({ width, height: 1112 });
          await page.goto(consoleUrl("/tournaments", "build"));
          for (const n of names) {
            const row = page.locator(".events-table tbody tr").filter({ hasText: n });
            const bin = row.getByRole("button", { name: `Delete ${club.mark} ${n}`, exact: true });
            await expect(bin).toBeVisible();
            const [b, w] = [(await bin.boundingBox())!, (await page.locator(".table-scroll").filter({ has: page.locator(".events-table") }).boundingBox())!];
            const cut = Math.round(Math.max(b.x + b.width - Math.min(w.x + w.width, width), w.x - b.x));
            expect(cut, `at ${width} the bin of "${n}" is ${cut}px past the table's edge`).toBeLessThanOrEqual(0);
            await expect(row.getByRole("button", { name: /^Copy/ }), `"${n}" has no Copy`).toHaveCount(1);
          }
          expect(await pageSidewaysPx(page), `the page scrolls sideways at ${width}`).toBeLessThanOrEqual(0);
        }
      });
    });

    // At the address everybody has. With the rooms off the live table at 834 is a table, as on main (UI/UX Lead, 28 Dec 2026: no live repair).
    test("Events on a tablet at 834: the table it has always been, and a card for each event once the new rooms are on", async ({ page, context, baseURL }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "the tablet's width is set here, once");
      await withClub("tablet", testInfo.project.name, async (club) => {
        const names = ["Autumn Medal in aid of the Greenkeepers' Fund", "Spring Four-Ball"];
        const made = [];
        for (const n of names) made.push(await makeEvent(club, n, { stages: [medal(TODAY)] }));
        await signInWith(context, baseURL!, club.session, made[0].event.id);
        await page.setViewportSize({ width: 834, height: 1112 });
        await page.goto(`/tournaments?bust=${Date.now()}`);
        const rows = page.locator(".events-table tbody tr");
        await expect(rows).toHaveCount(2);
        const drawn = () =>
          page.evaluate(() => {
            const el = document.querySelector(".events-table") as HTMLElement;
            const show = (s: string) => [...new Set([...el.querySelectorAll(s)].map((x) => getComputedStyle(x).display))];
            const heads = [...el.querySelectorAll("thead th")].map((h) => Math.round(h.getBoundingClientRect().height));
            return { table: getComputedStyle(el).display, rows: show("tbody tr"), cells: show("tbody td"), headings: heads.length > 0 && heads.every((h) => h > 1) };
          });
        if (faceTold(page.url(), "frame") === "old") {
          expect(await drawn()).toEqual({ table: "table", rows: ["table-row"], cells: ["table-cell"], headings: true });
          return;
        }
        expect(await drawn()).toMatchObject({ table: "block", rows: ["block"], cells: ["block"] });
        const cut = await page.evaluate(() => {
          const box = document.querySelector(".events-scroll") as HTMLElement;
          const edge = box.getBoundingClientRect();
          return [...box.querySelectorAll<HTMLElement>("td, button, a")]
            .map((el) => ({ says: (el.innerText || el.getAttribute("aria-label") || el.tagName).slice(0, 40), r: el.getBoundingClientRect() }))
            .filter(({ r }) => r.width > 0 && (r.right > edge.right + 1 || r.left < edge.left - 1))
            .map(({ says, r }) => `${says}: ${Math.round(r.right - edge.right)}px`);
        });
        expect(cut, "cut at the edge of the list").toEqual([]);
        expect(await pageSidewaysPx(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
      });
    });

    test("New event: a team cup is three presses from the list of starting points, and its two teams are next to be named", async ({ page, context, baseURL }, testInfo) => {
      await withClub("cup", testInfo.project.name, async (club) => {
        const errors: string[] = [];
        watchPageErrors(page, errors);
        await signInWith(context, baseURL!, club.session, "");
        const create = await events.open(page, "new");
        await expect(create.getByRole("link", { name: "Start a casual round" })).toHaveAttribute("href", /^\/match\/new/);
        await create.getByRole("button", { name: "Start from a template" }).click();
        const list = create.getByLabel("Start from", { exact: true });
        await expect(list, "the keyboard is not on the list that opened").toBeFocused();
        await expect(list.locator("option", { hasText: "Copy" }), "an earlier event is offered here").toHaveCount(0);
        await list.selectOption("team-cup");
        await expect(events.row(create, "what")).toContainText("team cup");
        await expect(events.row(create, "what")).toContainText("3 rounds");
        expect(await pageSidewaysPx(page)).toBeLessThanOrEqual(0);
        await create.getByRole("button", { name: "Create tournament", exact: true }).click();
        await page.waitForURL(/\/registration/, { timeout: 30_000 });
        const made = await prisma.event.findFirstOrThrow({ where: { organizationId: club.orgId }, include: { stages: { orderBy: { position: "asc" } } } });
        expect([made.name, made.status, made.shape]).toEqual(["Team Cup", "draft", "series"]);
        expect(made.stages.map((s) => [s.type, s.format])).toEqual([["Team Session", "Four-Ball"], ["Team Session", "Foursomes"], ["Team Session", "Match Play"]]);
        expect(made.stages.map((s) => s.playedOn)).toEqual([made.startOn, addDays(made.startOn, 1), addDays(made.startOn, 1)]);
        await page.goto("/cup");
        const teams = page.getByRole("form", { name: "Make the two teams" });
        await expect(teams.getByLabel("First team")).toBeVisible();
        await expect(teams.getByLabel("Second team")).toBeVisible();
        expect(errors).toEqual([]);
      });
    });

    test("twenty entered and the limit lowered to sixteen: nobody is taken out, and Entries says the field is over", async ({ page, context, baseURL }, testInfo) => {
      await withClub("limit", testInfo.project.name, async (club) => {
        const { event } = await makeEvent(club, "Members Day", { stages: [medal(addDays(TODAY, 9))], players: 20, event: { capacity: 24 } });
        await signInWith(context, baseURL!, club.session, event.id);
        await page.goto("/registration");
        await expect(page.locator("main")).toContainText("of 24 capacity");
        const terms = page.getByRole("region", { name: "Entry terms" });
        const places = terms.getByLabel("Places in the field (players)");
        await expect(async () => {
          await places.fill("16");
          await terms.getByRole("button", { name: "Save entry terms" }).click({ timeout: 5_000 });
        }).toPass({ timeout: 30_000 });
        await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).capacity).toBe(16);
        await page.goto("/registration");
        await expect(page.locator("main")).toContainText("of 16 capacity · 4 over");
        expect(await prisma.player.count({ where: { eventId: event.id, status: "confirmed" } }), "the lower limit took somebody out").toBe(20);
      });
    });
  });
});
