import { createHmac } from "node:crypto";
import { test, expect, type Page } from "./coverage";
import { PrismaClient } from "@prisma/client";
import { watchPageErrors } from "./page-errors";
import { pageLive } from "./live";
import { seed, teardown } from "../scripts/seed-club.mjs";
import { makeClub as makeFixtureClub, makeEvent as makeFixtureEvent, dropClub as dropFixtureClub, signIn as signInFixture, dayIn, CARD_PARS } from "./rounds-fixture";
import { openScreen } from "./console";
import { ScoreEntryPage } from "./console/scoreEntry";
import { LeaderboardPage } from "./console/leaderboard";

/**
 * THE ORGANIZER'S BOARD AND THE PUBLIC BOARD GIVE EVERY PLAYER THE SAME PLACE.
 *
 * Step 9 of `docs/one-rule-one-place.md`: two screens never give different
 * answers. The class no screen test can see — every screen right on its own
 * terms, and a member reading T1 on the link the club sent while the secretary
 * reads 2nd. On 2026-10-14 the team boards and the Modified Stableford board
 * were moved to countback and their places decided once
 * (`TeamStanding.place`, `ModStablefordRow.place`); this holds the screens a
 * club actually compares to that, on every round of the seeded club that has a
 * public board and results in it.
 *
 * For each such round, asked of both by `?round=`:
 *
 *   the console's board, as the secretary     the last table with a # column
 *   the public link, signed out               its list (`li[data-flip-key]`) or
 *                                             its table, for a team round
 *
 * every name on both carries the same place text — "T1" against "T1", "3"
 * against "3", "–" against "–".
 *
 * And a member's own board on their phone (`/me/board`), in every one of those
 * tournaments the seeded member is in, is held to the console the same way.
 *
 * WHAT IT CANNOT SEE: a tournament whose board is not public, and a knockout or
 * cup, whose results are a draw, not places. It reads; it changes nothing.
 */

const prisma = new PrismaClient();
const sign = (v: string) => `${v}.${createHmac("sha256", process.env.AUTH_SECRET ?? "dev-secret").update(v).digest("base64url")}`;

type Club = Awaited<ReturnType<typeof seed>>;
let club: Club;
test.beforeAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "desktop") return;
  club = await seed();
});
test.afterAll(async ({}, testInfo) => {
  if (testInfo.project.name === "desktop") await teardown();
  await prisma.$disconnect();
});

/** The places a table with a # column prints: the first line of the name cell → the # cell. */
async function tablePlaces(page: Page): Promise<Map<string, string> | null> {
  const tables = page.locator("main table", { has: page.locator("thead th", { hasText: /^#$/ }) });
  const n = await tables.count();
  if (n === 0) return null;
  // The round's own table is the last: a total over several rounds comes first.
  const table = tables.nth(n - 1);
  const heads = (await table.locator("thead th").allInnerTexts()).map((h) => h.trim().toLowerCase());
  const at = heads.findIndex((h) => h === "#");
  const nameAt = heads.findIndex((h) => h === "player" || h === "side" || h === "team" || h === "name");
  if (at < 0 || nameAt < 0) return null;
  const rows = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => [...tr.querySelectorAll("td, th")].map((td) => ((td as HTMLElement).innerText ?? "").trim().split("\n")[0].trim())),
  );
  const out = new Map<string, string>();
  for (const r of rows) if (r[nameAt]) out.set(r[nameAt], r[at] ?? "");
  return out;
}

/** The places the public list prints: each row's name → the place in front of it. */
async function listPlaces(page: Page): Promise<Map<string, string> | null> {
  const rows = page.locator("li[data-flip-key]");
  if ((await rows.count()) === 0) return null;
  const pairs = await rows.evaluateAll((lis) =>
    lis.map((li) => {
      const spans = li.querySelectorAll(":scope > div > span");
      const place = ((spans[0] as HTMLElement | undefined)?.innerText ?? "").trim();
      const name = ((spans[1]?.querySelector("span") as HTMLElement | null)?.innerText ?? "").trim();
      return [name, place] as const;
    }),
  );
  return new Map(pairs.filter(([name]) => name));
}

const norm = (p: string) => (p === "-" || p === "—" || p === "" ? "–" : p);

test("every player and side has the same place on the secretary's board and on the public link", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one size: a place does not depend on the width of the screen");
  test.setTimeout(420_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await context.addCookies([{ name: "ng_session", value: club.organizer.session, url: baseURL! }]);
  const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const outside = await visitor.newPage();
  watchPageErrors(outside, errors, "visitor");
  // A member, on their own phone's board: the third screen a club compares.
  const memberCtx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  await memberCtx.addCookies([{ name: "ng_session", value: club.player.session, url: baseURL! }]);
  const member = await memberCtx.newPage();
  watchPageErrors(member, errors, "member");
  let memberRounds = 0;

  const disagree: string[] = [];
  const said: string[] = [];
  let compared = 0;
  let rounds = 0;
  let shared = 0;

  try {
    for (const ev of club.events) {
      const event = await prisma.event.findUniqueOrThrow({ where: { id: ev.id } });
      if (event.leaderboardVisibility !== "public") continue;
      const stages = await prisma.stage.findMany({ where: { eventId: ev.id }, orderBy: { position: "asc" } });
      await context.addCookies([{ name: "ng_active_event", value: sign(ev.id), url: baseURL! }]);
      for (const stage of stages) {
        const cards =
          (await prisma.scorecard.count({ where: { stageId: stage.id } })) + (await prisma.teamScorecard.count({ where: { stageId: stage.id } }));
        if (cards === 0) continue;

        await page.goto(`/leaderboard?round=${stage.id}&bust=${Date.now()}`);
        // Read once, so read a board that has arrived whole and that its script has drawn.
        await pageLive(page, `the console's board for ${ev.slug}`);
        const inside = await tablePlaces(page);

        await outside.goto(`/live/${event.shareToken}?round=${stage.id}&bust=${Date.now()}`);
        await pageLive(outside, `the public board for ${ev.slug}`);
        const shown = (await listPlaces(outside)) ?? (await tablePlaces(outside));

        const label = `${ev.slug} ${stage.description || `round ${stage.position + 1}`} (${stage.format})`;
        if (!inside || !shown) {
          said.push(`${label}: NOT COMPARED — ${!inside ? "no table with places on the console" : "no places on the public link"}`);
          continue;
        }
        rounds += 1;
        for (const [name, place] of inside) {
          const there = shown.get(name);
          if (there === undefined) continue;
          compared += 1;
          if (norm(place).startsWith("T")) shared += 1;
          if (norm(place) !== norm(there)) disagree.push(`${label}: ${name} is ${place} on the console and ${there} on the public link`);
        }

        // And on a member's own board, where they are in this tournament.
        await memberCtx.addCookies([{ name: "ng_active_event", value: sign(ev.id), url: baseURL! }]);
        await member.goto(`/me/board?round=${stage.id}&bust=${Date.now()}`);
        await pageLive(member, `a member's board for ${ev.slug}`);
        const theirs = (await listPlaces(member)) ?? (await tablePlaces(member));
        if (!theirs) continue;
        memberRounds += 1;
        for (const [name, place] of inside) {
          const there = theirs.get(name);
          if (there === undefined) continue;
          if (norm(place) !== norm(there)) disagree.push(`${label}: ${name} is ${place} on the console and ${there} on a member's board`);
        }
      }
    }
  } finally {
    await visitor.close();
    await memberCtx.close();
  }

  console.log([`${rounds} rounds compared, ${compared} places, ${shared} of them shared; ${memberRounds} on a member's board too`, ...said].join("\n"));
  // CONTROL: the seeded member is in some of these tournaments, so their board must have been read.
  expect(memberRounds, "no member's board was compared").toBeGreaterThanOrEqual(1);
  // CONTROL: the seeded club has public boards with results, so a comparison of nothing is a broken instrument.
  expect(rounds, "no round was compared — the readers cannot see the boards").toBeGreaterThanOrEqual(3);
  expect(compared, "no place was compared").toBeGreaterThanOrEqual(20);
  expect(disagree, "the same player in two places").toEqual([]);
  expect(errors).toEqual([]);
});

/**
 * @redesign: THE LEADERBOARD'S OWN BOARD AND THE PUBLIC LINK AGREE AFTER A CARD IS ENTERED (R11). The redesigned board draws
 * the same table as before under its tabs, so the place it gives a player is still the place the public link gives. The
 * secretary enters two cards on Score entry (par plus one, par plus two), then reads the board's default view after a reload and
 * the public `/live` link signed out: every player on both carries the same place.
 *
 * A throwaway medal (a zz- club, deleted after) with its own public board, so it does not read the seeded club the walk
 * above compares. Saves through the app, so the service worker is blocked. Two browser contexts, about 250 MB.
 */
test.describe("@redesign the board and the public link agree after a card is entered", () => {
  test("two cards entered on Score entry give the same places on the leaderboard view and on /live", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "one size: a place does not depend on the width of the screen");
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = "zz-boards-agree-rd";
    const fx = await makeFixtureClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const made = await makeFixtureEvent(fx, "Saturday Medal", {
        status: "live",
        stages: [{ playedOn: dayIn(""), format: "Stroke Play", scoringBasis: "net" }],
        players: 3,
        event: { leaderboardVisibility: "public" },
      });
      const round = made.stages[0].id;
      await signInFixture(secretary, baseURL!, fx, made.event.id);
      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");

      // Two cards, entered where they are entered: the first player at par plus one, the second at par plus two.
      for (const [i, over] of [1, 2].entries()) {
        await openScreen(page, ScoreEntryPage.path(round));
        const picker = page.getByLabel("Player", { exact: true });
        const value = await picker.locator("option", { hasText: made.players[i].name }).first().getAttribute("value");
        await picker.selectOption(value!);
        const full = page.getByRole("button", { name: "Full card" });
        if (await full.count()) await full.click();
        for (const [h, par] of CARD_PARS.entries()) await page.getByLabel(`Hole ${h + 1}, par ${par}`).fill(String(par + over));
        await page.getByRole("button", { name: /^Save scorecard/ }).click();
        await expect(page.getByText(/Saved/).first()).toBeVisible({ timeout: 20_000 });
      }

      // The board's default view, on a fresh load.
      const board = new LeaderboardPage(page);
      await board.open(undefined, round);
      await page.reload();
      await board.region().waitFor({ state: "visible" });
      await expect(board.tabs(), "a medal drew tabs for one board").toHaveCount(0);
      await expect(board.region()).toContainText(made.players[0].name, { timeout: 20_000 });
      const inside = await tablePlaces(page);
      expect(inside, "the board has no table with places").not.toBeNull();

      // The public link, signed out.
      const outside = await visitor.newPage();
      watchPageErrors(outside, errors, "visitor");
      await outside.goto(`/live/${made.event.shareToken}?round=${round}&bust=${Date.now()}`);
      await expect(outside.locator("body")).toContainText(made.players[0].name, { timeout: 30_000 });
      const shown = (await listPlaces(outside)) ?? (await tablePlaces(outside));
      expect(shown, "the public link has no places").not.toBeNull();

      let compared = 0;
      const disagree: string[] = [];
      for (const p of made.players.slice(0, 2)) {
        const here = inside!.get(p.name);
        const there = shown!.get(p.name);
        if (here === undefined || there === undefined) continue;
        compared += 1;
        if (norm(here) !== norm(there)) disagree.push(`${p.name} is ${here} on the board and ${there} on the public link`);
      }
      expect(compared, "neither player was on both boards").toBe(2);
      expect(disagree, "the same player in two places").toEqual([]);
    } finally {
      await secretary.close();
      await visitor.close();
      await dropFixtureClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
