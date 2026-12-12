import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page, TestInfo } from "@playwright/test";
import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signInWith, memberSession } from "./rounds-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { watchPageErrors } from "./page-errors";
import { projectTag } from "./journey";
import { expectAtLeastPx } from "./at-least-px";
import { GROUNDS, animationsUnderReducedMotion, axeSeriousFaults, axeVerdict, firstResponseMs, firstResponseVerdict, noPageScrollX, scrollXVerdict, stillMovingVerdict } from "./the-bar";
import { keyOn, padOn, padTop, scoreFor, scoreLit, tileOf, tiles } from "./score-pad";

/**
 * FOUR CARDS ON ONE MEMBER'S PHONE (C2b, 11 Dec 2026). What only a browser can show:
 *
 *   four players round eighteen holes are 72 presses, the light and the hole moving by themselves, and the server
 *   holds each player's own card, hole for hole;
 *   the keys never move: the same place on every hole, for every player, scored or blank, with a long name lit, and
 *   with a save refused;
 *   every key is at least 52 x 44 and every name at least 48 high at 393 and at 320, the last key ends above the tab
 *   bar of a phone's browser (y 662, measured at 393x727), the four names are one row above the keys, 52 high each, and
 *   the two Kiris are not shown as the same words, the first answer is inside 100 ms, axe finds nothing serious on either ground;
 *   a second tap 120 or 300 ms after the first is dropped, for a score and for Picked up, and 450 ms after is a score;
 *   a wrong score is put right by tapping the name, and nothing else changes;
 *   with no signal the score is kept on the phone and goes when there is one, and a partner's is still there after a look
 *   at the player's own card and back.
 *
 * Fixture: `zz-group-pad-<project>-…`, a live round, its tee sheet published with one group of four invented members at
 * `@example.invalid`, dropped in a `finally`. Pars are read off the event. Service workers are blocked (a save spec, for
 * WebKit). One context and one page a test. Not run where it was written (no browsers there): CI runs it.
 */

const ZONE = "UTC";
const axeSource = readFileSync(join(process.cwd(), "node_modules", "axe-core", "axe.min.js"), "utf8");

/** The pictures UI/UX signs from: the folder CI keeps on a green run too (ci.yml, round.yml). */
const PICTURES = join("test-results", "standard-setup-under-ten-group-pad");
async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(PICTURES, { recursive: true });
  await page.screenshot({ path: join(PICTURES, `${name}.png`) });
}

test.use({ actionTimeout: 20_000, navigationTimeout: 60_000 });
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "scored on a phone, hole by hole");
});
test.afterAll(async () => {
  await prisma.$disconnect();
});

interface Group {
  page: Page;
  stageId: string;
  names: string[];
  pars: number[];
  /** One player's card as the server holds it. */
  stored: (name: string) => Promise<(number | null)[]>;
}

/** The first of the four, signed in on their phone with the Group view open on the 1st, and everything made dropped after. */
async function withGroup(
  { browser, baseURL }: { browser: Browser; baseURL: string | undefined },
  testInfo: TestInfo,
  tag: string,
  stage: { format?: string; scoringBasis: string },
  walk: (g: Group) => Promise<void>,
  /** Held from before the page loads, so a test says exactly how far apart two taps are. */
  holdClock = false,
) {
  const mark = `zz-group-pad-${projectTag(testInfo.project.name)}-${tag}`;
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: ZONE });
    const made = await makeEvent(club, "Spring Fourball", {
      status: "live",
      stages: [{ playedOn: clubToday(ZONE), ...stage }],
      players: 4,
      event: { playerAccess: "both", scoreEntryBy: "players" },
    });
    // Two of the four share a first name and an initial, so each is named in full on the card: the longest the line has to hold.
    await prisma.player.update({ where: { id: made.players[2].id }, data: { name: "Kiri Waititi-Moss" } });
    await prisma.player.update({ where: { id: made.players[3].id }, data: { name: "Kiri Wetherby-Stonehouse" } });
    const four = await prisma.player.findMany({ where: { eventId: made.event.id }, orderBy: { seed: "asc" }, select: { id: true, name: true, email: true } });
    const stageId = made.stages[0].id;
    await prisma.stage.update({
      where: { id: stageId },
      data: {
        teeSheetPublished: true,
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [{ name: "Group 1", startHole: 1, time: "09:00", playerIds: four.map((p) => p.id) }],
        }),
      },
    });
    const pars = JSON.parse(made.event.customPars ?? "[]") as number[];
    expect(pars, "the fixture's card has no eighteen pars").toHaveLength(18);
    const { session } = await memberSession(made.event.id, four[0].email!, four[0].name);
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      await signInWith(ctx, baseURL!, session, made.event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, "the scorer");
      if (holdClock) await page.clock.install();
      await page.goto("/me/card");
      // The card's script is running once its own pad takes a press; a choice made before that can be put back.
      await expect(page.getByLabel("Strokes on hole 1", { exact: true }), "the card is not on the 1st with its pad live").toBeEnabled({ timeout: 30_000 });
      await page.getByText("Group (4)", { exact: true }).click();
      await expect(tiles(page), "the four are not on the card").toHaveCount(4);
      const names = four.map((p) => p.name);
      await expect(tileOf(page, names[0], 1), "the card does not open on its first player").toHaveAttribute("aria-current", "true");
      await walk({
        page,
        stageId,
        names,
        pars,
        stored: async (name) => {
          const row = await prisma.scorecard.findFirst({ where: { stageId, playerId: four.find((p) => p.name === name)!.id }, select: { strokes: true } });
          const raw = row ? (JSON.parse(row.strokes) as (number | null)[]) : [];
          return Array.from({ length: 18 }, (_, i) => raw[i] ?? null);
        },
      });
    } finally {
      await ctx.close();
    }
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
}

/** Every key and every name big enough for a gloved thumb, and the last key above the tab bar. */
async function measure(page: Page, project: string, what: string) {
  const keys = padOn(page, 1).getByRole("button");
  await expect(keys, "seven figures round par, and Other beside them").toHaveCount(7);
  for (const cell of [...(await keys.all()), padOn(page, 1).getByRole("textbox")]) {
    const name = ((await cell.getAttribute("aria-label")) ?? (await cell.innerText())).replace(/\s+/g, " ");
    const at = (await cell.boundingBox())!;
    expectAtLeastPx(at.width, 52, `“${name}”, width`);
    expectAtLeastPx(at.height, 44, `“${name}”, height`);
  }
  // The row of four, ruled 12 Dec 2026: 52 high whatever the names are, all four tops equal, and the two Kiris (one first
  // name, one initial) not the same words.
  const row = await tiles(page).evaluateAll((all) => all.map((b) => ({ label: b.getAttribute("aria-label") ?? "", words: (b.querySelector("span")?.textContent ?? "").trim(), box: b.getBoundingClientRect() })));
  expect(row, "the four are one row").toHaveLength(4);
  for (const t of row) expectAtLeastPx(t.box.height, 52, `${t.label}, height`);
  for (const t of row) expect(Math.round(t.box.height), `${t.label} is not 52 high`).toBe(52);
  expect(new Set(row.map((t) => Math.round(t.box.top))).size, "the four tiles do not share one top (a second row at this width?)").toBe(1);
  expect(new Set(row.map((t) => t.words.toLowerCase())).size, `two tiles show the same words: ${row.map((t) => t.words).join(" | ")}`).toBe(4);
  const pad = (await padOn(page, 1).boundingBox())!;
  expect(Math.max(...row.map((t) => t.box.bottom)), "the row is not above the keys").toBeLessThanOrEqual(pad.y);
  const last = await padOn(page, 1).evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY);
  console.log("[dbg] " + JSON.stringify(await tiles(page).first().evaluate((el) => { const card = el.closest(".card")!; const r = (e: Element) => { const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; }; return [r(card), ...Array.from(card.children).map((c) => [c.tagName, c.className, ...r(c), ...Array.from(c.children).slice(0, 4).map((g) => r(g))])]; })));
  console.log(`[bar] group score pad, ${what} (${project}): last key ends at ${Math.round(last)}`);
  // The tab bar of a phone's browser starts at 662 (393x727), not the 771 of a full-screen app.
  if (project === "phone") expect(last, "the last key is under the tab bar of a 393x727 phone browser").toBeLessThanOrEqual(662);
}

test("four cards round eighteen holes in 72 presses, each player's own score on the server, and no key moves", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const project = testInfo.project.name;
  await withGroup({ browser, baseURL }, testInfo, "medal", { scoringBasis: "net" }, async ({ page, stageId, names, pars, stored }) => {
    await measure(page, project, "a medal");
    for (const ground of GROUNDS) {
      await page.emulateMedia({ colorScheme: ground });
      const where = `/me/card's group pad (${project}, ${ground})`;
      expect(scrollXVerdict(await noPageScrollX(page), where)).toBeNull();
      expect(axeVerdict(await axeSeriousFaults(page, axeSource), [], where)).toBeNull();
      await shoot(page, `group-blank-${projectTag(project)}-${ground}`);
    }

    // The light on each of the four in turn, the longest name among them, moves no key.
    const top = await padTop(page, 1);
    for (const name of [names[3], names[1], names[2], names[0]]) {
      await tileOf(page, name, 1).click();
      await expect(tileOf(page, name, 1)).toHaveAttribute("aria-current", "true");
      expect(await padTop(page, 1), `the keys moved when ${name} was lit`).toBe(top);
    }

    // Birdie, par, bogey or double, a different run for each of them: a score on the wrong card cannot look right.
    const cardOf = (i: number) => pars.map((par, h) => par - 1 + ((h + i) % 4));
    const ms = await firstResponseMs(page, () => keyOn(page, 1, cardOf(0)[0]).click(), padOn(page, 1));
    console.log(`[bar] F1 pad key, group card (${project}): ${ms === null ? "no change within 2 s" : `${Math.round(ms)} ms`}`);
    expect(firstResponseVerdict(ms, "a score on the group's pad")).toBeNull();
    expect(stillMovingVerdict(await animationsUnderReducedMotion(page), "the group's pad after a press")).toBeNull();
    await shoot(page, `group-one-scored-${projectTag(project)}`);
    let presses = 1;
    for (let hole = 1; hole <= 18; hole += 1) {
      for (const [i, name] of names.entries()) {
        if (hole === 1 && i === 0) continue;
        presses += 1;
        // The third player's last score, on a hole still blank for them at the club, with no signal. Then Me, and back.
        const lookAway = hole === 18 && i === 2;
        if (lookAway) await page.context().setOffline(true);
        try {
          await scoreLit(page, name, hole, cardOf(i)[hole - 1]);
          if (!lookAway) continue;
          const chip = page.getByRole("button", { name: /^Hole 18,/ });
          await expect(chip, "a score with no signal does not say it is on the phone").toHaveAttribute("data-sync", "phone");
          await page.locator("label.seg-opt").filter({ hasText: /^\s*Me\s*$/ }).click();
          await expect(page.getByLabel("Strokes on hole 18", { exact: true }), "the player's own card is not open").toBeVisible();
          await page.getByText("Group (4)", { exact: true }).click();
          await chip.click();
          await expect(tileOf(page, name, 18), "a score kept on the phone was lost by looking away").toHaveAttribute("aria-label", new RegExp(`: ${cardOf(i)[17]}\\b`));
          expect((await stored(name))[17], "CONTROL: nothing got out").toBeNull();
        } finally {
          if (lookAway) await page.context().setOffline(false);
        }
      }
      // Read with the hole part-scored and, after it, blank: both are holes a thumb is already on its way to.
      if (hole < 18) {
        await expect(tileOf(page, names[0], hole + 1), "the group did not move on by itself").toBeVisible();
        expect(await padTop(page, hole + 1), `the keys moved between hole ${hole} and hole ${hole + 1}`).toBe(top);
      }
    }
    expect(presses).toBe(72);
    for (const [i, name] of names.entries()) {
      await expect.poll(() => stored(name), { message: `${name}'s card on the server is not what was pressed`, timeout: 30_000 }).toEqual(cardOf(i));
    }

    await test.step("an earlier player's score put right: their cell and nobody else's, and the group stays", async () => {
      const chip = page.getByRole("button", { name: /^Hole 7,/ });
      await chip.click();
      const wrong = cardOf(1)[6];
      await scoreFor(page, names[1], 7, wrong + 1);
      await expect(tileOf(page, names[1], 7)).toHaveAttribute("aria-label", new RegExp(`: ${wrong + 1}\\b`));
      const want = cardOf(1).map((v, h) => (h === 6 ? v + 1 : v));
      await expect.poll(() => stored(names[1]), { message: "the correction is not on the server", timeout: 30_000 }).toEqual(want);
      await expect(chip, "putting a score right moved the group on").toHaveAttribute("aria-current", "true");
      expect(await padTop(page, 7), "the keys sit elsewhere on a scored hole").toBe(top);
      for (const i of [0, 2, 3]) expect(await stored(names[i]), `${names[i]}'s card changed too`).toEqual(cardOf(i));
    });

    await test.step("no signal: kept on the phone, said so at the hole, and sent when there is one", async () => {
      const chip = page.getByRole("button", { name: /^Hole 9,/ });
      await chip.click();
      const was = cardOf(2)[8];
      await page.context().setOffline(true);
      try {
        await scoreFor(page, names[2], 9, was === pars[8] ? was + 1 : pars[8]);
        await expect(chip, "a score with no signal does not say it is on the phone").toHaveAttribute("data-sync", "phone");
        expect((await stored(names[2]))[8], "CONTROL: nothing got out").toBe(was);
      } finally {
        await page.context().setOffline(false);
      }
      await expect(chip, "the kept score never went").toHaveAttribute("data-sync", "sent", { timeout: 60_000 });
      expect((await stored(names[2]))[8]).toBe(was === pars[8] ? was + 1 : pars[8]);
    });

    await test.step("the last hole, refused: the reason is under the keys, and the keys stay where they are", async () => {
      await page.getByRole("button", { name: /^Hole 18,/ }).click();
      expect(await padTop(page, 18)).toBe(top);
      // At the desk meanwhile, the committee closes the round.
      await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
      await scoreFor(page, names[0], 18, cardOf(0)[17] === pars[17] ? pars[17] + 1 : pars[17]);
      const said = page.locator('[data-hole-sync="refused"]');
      await expect(said, "CONTROL: the refusal is on the screen").toContainText("Not sent", { timeout: 30_000 });
      expect(await padTop(page, 18), "the refusal pushed the keys down under the thumb").toBe(top);
      const under = await padOn(page, 18).evaluate((el) => el.getBoundingClientRect().bottom);
      expect((await said.boundingBox())!.y, "the refusal is above the keys").toBeGreaterThanOrEqual(under - 1);
    });
  });
});

test("a double tap is one score: the next player and the next hole stay blank, and a pick-up is not taken back", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(150_000);
  const project = testInfo.project.name;
  await withGroup(
    { browser, baseURL },
    testInfo,
    "points",
    { format: "Stableford", scoringBasis: "net" },
    async ({ page, names, pars, stored }) => {
      await measure(page, project, "points, with Picked up");
      const top = await padTop(page, 1);
      const par = (hole: number) => keyOn(page, hole, pars[hole - 1]);
      const note = page.getByTestId("tap-not-taken");
      await page.clock.pauseAt(new Date(Date.now() + 5_000));
      try {
        // 120 ms: the card has not moved. The same score on the same card, and no more than that.
        await par(1).click();
        await page.clock.runFor(120);
        await par(1).dispatchEvent("click");
        await page.clock.runFor(1_000);
        await expect(tileOf(page, names[1], 1), "the light did not go to the second player").toHaveAttribute("aria-current", "true");
        await expect(tileOf(page, names[0], 1), "a double tap on par is not a par").toHaveAttribute("aria-label", /: \d+, par\b/);
        await expect(tileOf(page, names[1], 1), "the second tap scored the second player").toHaveAttribute("aria-label", /not scored/);

        // 300 ms: the third player is lit. The tap is dropped, the note says so, and it moves nothing.
        await par(1).click();
        await page.clock.runFor(300);
        await expect(tileOf(page, names[2], 1)).toHaveAttribute("aria-current", "true");
        await expect(par(1), "the pad did not say it was holding").toHaveAttribute("aria-disabled", "true");
        // The event goes to the key itself: a plain click would wait for the pad under the held clock.
        await par(1).dispatchEvent("click");
        await expect(note, "a dropped tap said nothing").toContainText("that tap came too fast to count");
        expect(await padTop(page, 1), "the note pushed the keys down").toBe(top);
        await expect(tileOf(page, names[2], 1), "the second tap scored the third player").toHaveAttribute("aria-label", /not scored/);

        // 450 ms after the press: a score, meant.
        await page.clock.runFor(150);
        await expect(par(1)).toBeEnabled();
        await par(1).click();
        await expect(tileOf(page, names[2], 1), "CONTROL: a tap 450 ms after the last was not taken").toHaveAttribute("aria-label", /: \d+, par\b/);
        await page.clock.runFor(450);

        // Picked up finishes the hole. Its second tap finds hole 2 open, and is dropped there too.
        await expect(tileOf(page, names[3], 1)).toHaveAttribute("aria-current", "true");
        await page.getByRole("button", { name: `${names[3]} picked up on hole 1`, exact: true }).click();
        await page.clock.runFor(300);
        await expect(tileOf(page, names[0], 2), "the pick-up did not finish the hole").toHaveAttribute("aria-current", "true");
        await page.getByRole("button", { name: `${names[0]} picked up on hole 2`, exact: true }).dispatchEvent("click");
        await expect(note).toContainText("Hole 2");
        await expect(tileOf(page, names[0], 2), "the second tap picked the next player up").toHaveAttribute("aria-label", /not scored/);
        expect(await padTop(page, 2), "the keys moved between the holes").toBe(top);
      } finally {
        await page.clock.resume();
      }
      for (const name of names.slice(0, 3)) {
        await expect.poll(async () => (await stored(name)).slice(0, 2), { message: `${name}'s card on the server`, timeout: 30_000 }).toEqual([pars[0], null]);
      }
      // A pick-up is recorded as net double bogey: at least two over, and never blank.
      await expect.poll(async () => (await stored(names[3]))[0] ?? 0, { message: "the pick-up is not on the server", timeout: 30_000 }).toBeGreaterThanOrEqual(pars[0] + 2);
      expect((await stored(names[3]))[1]).toBeNull();
    },
    true,
  );
});
