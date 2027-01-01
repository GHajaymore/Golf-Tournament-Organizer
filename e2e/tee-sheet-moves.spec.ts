import { test, expect, type Browser, type Page, type TestInfo } from "./coverage";
import { seedTeeTimesDay, dropTeeTimesDay, withTeeTimes, type TeeTimesDay } from "./console/teeTimes";
import { prisma, makeClub, dropClub, makeEvent, returnCard, sessionOf, signInWith, signIn, addDays, dayIn, NAMES, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { openMenu, tabTo } from "./console/menu";

/**
 * MOVE ONE PLAYER, MOVE A WHOLE GROUP, ON A SAVED SHEET — no re-draw.
 *
 * Pressed as the people who would: the ORGANIZER on a stroke tournament's
 * published sheet, and an ASSISTANT beside the organizer on a league week's
 * (an opt-out league; the week's sheet is the round's own). Each makes a draft
 * of moves, sees "N changes not saved yet", and saves ONCE; the stored sheet is
 * read back from the database, the times are shown to have stayed with the
 * slots, and the published state to have been kept.
 *
 *   tournament, organizer   → Bea Lindqvist moves to Group 3; Group 3 goes first (two taps up);
 *                             Cancel throws a draft away; a sheet saved under the desk is refused
 *                             in a sentence with nothing half-written; a group with a card in is
 *                             locked and says so
 *   league week, organizer  → one player moves between groups and a group moves up, saved once
 *   league week, assistant  → the same, back again
 *   league week, no-shows   → two players marked out leave a group of two; the organizer moves those two
 *                             into other groups; the draft says the group will be removed; one Save, and
 *                             the group is gone while the others keep their times
 *   changes not saved       → on a draft and on a published sheet: the line over the groups says the draw below is not saved, and
 *                             "Publish this sheet" is not there until Save changes or Cancel (29 Dec 2026). A box already open when
 *                             she moves: the draft's "Publish this sheet", and on a published sheet a player's "Replace…"
 *   another round opened    → a move waiting on Round 2's sheet, then "Tee times & draw" in the menu, which opens Round 1 without
 *                             loading the page again: Round 1's own groups, and what she saves there changes Round 1 only (30 Dec 2026)
 *
 * The club's clock is told: UTC, and the round is tomorrow, so no group has teed off whatever the
 * hour. A teed-off group's rule is `tee-sheet-moves.test.ts` (it needs the club's wall clock).
 * Fixture facts are read from the fixture. Service workers blocked (a save spec's rule on WebKit).
 * Memory: one browser context and one page each, about 150 MB.
 */

const ZONE = "UTC";

type Saved = Array<{ name: string; time: string; startHole: number; playerIds: string[] }>;
const readSheet = async (stageId: string) => {
  const s = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true, teeSheetPublished: true } });
  return { groups: (JSON.parse(s?.teeSheet || "{}").groups ?? []) as Saved, published: s?.teeSheetPublished ?? false, raw: s?.teeSheet ?? "" };
};

async function open(page: Page, stageId: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`/foursomes?round=${stageId}&bust=${Date.now()}`);
  await expect(page.getByRole("heading", { name: "Tee times & draw", exact: true }).first()).toBeVisible();
  if (ready) await expect(ready, "the tee sheet has not drawn the control the next step uses").toBeVisible({ timeout: 20_000 });
}

function sheetOf(ids: string[]) {
  return JSON.stringify({
    savedAt: new Date().toISOString(),
    startType: "tee",
    groups: [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ids.slice(0, 4) },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ids.slice(4, 6) },
      { name: "Group 3", startHole: 1, time: "8:20 AM", playerIds: ids.slice(6, 8) },
    ],
  });
}

test.describe("tee sheet moves: a tournament", () => {
  const MARK = "zz-sheetmoves";
  let club: Club;
  let eventId = "";
  let stageId = "";
  let ids: string[] = [];

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Monthly Medal", {
      status: "live",
      stages: [{ playedOn: addDays(dayIn(ZONE), 1) }],
      players: 8,
    });
    eventId = made.event.id;
    stageId = made.stages[0].id;
    ids = made.players.map((p) => p.id);
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheetPublished: true, teeSheet: sheetOf(ids) } });
  });
  test.afterAll(async () => {
    try {
      await dropClub(MARK);
    } finally {
      await prisma.$disconnect();
    }
  });

  test("the organizer moves a player and a group, cancels, is refused on a stale sheet, and saves once", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      await open(page, stageId, page.getByLabel(`Move ${NAMES[3]} to`, { exact: true }));
      const bea = NAMES[3];
      const before = await readSheet(stageId);

      // Nothing is written per tap: a draft, then Cancel throws it away.
      await live(page.getByLabel(`Move ${bea} to`, { exact: true }));
      await page.getByLabel(`Move ${bea} to`, { exact: true }).selectOption({ label: "Group 3 · 8:20 AM · 2 players" });
      await expect(page.getByText("1 change not saved yet.")).toBeVisible();
      expect((await readSheet(stageId)).raw, "a tap wrote to the stored sheet").toBe(before.raw);
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByText("not saved yet.")).toHaveCount(0);

      // A full group is listed and disabled, with its reason.
      const option = page.getByLabel(`Move ${NAMES[4]} to`, { exact: true }).locator("option", { hasText: "Group 1 · 8:00 AM · 4 players" });
      await expect(option).toBeDisabled();
      await expect(option).toContainText("Group 1 is full.");

      // The draft: Bea to Group 3, then Group 3 earlier twice — it goes first.
      await page.getByLabel(`Move ${bea} to`, { exact: true }).selectOption({ label: "Group 3 · 8:20 AM · 2 players" });
      await page.getByRole("button", { name: "Move Group 3 earlier" }).click();
      await page.getByRole("button", { name: "Move Group 2 earlier" }).click();
      await expect(page.getByText("3 changes not saved yet.")).toBeVisible();
      await expect(page.getByText("Group 2 goes out as a", { exact: false })).toBeVisible();

      // Somebody else saves the sheet under the desk: the press is refused, in a sentence, nothing half-saved.
      const other = JSON.parse(before.raw);
      other.savedAt = new Date(Date.now() + 1000).toISOString();
      await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: JSON.stringify(other) } });
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "The sheet changed while you were choosing." })).toBeVisible();
      expect((await readSheet(stageId)).groups.map((g) => g.playerIds), "a refused save wrote something").toEqual(before.groups.map((g) => g.playerIds));

      // Look again and do it once.
      await open(page, stageId);
      await live(page.getByLabel(`Move ${bea} to`, { exact: true }));
      await page.getByLabel(`Move ${bea} to`, { exact: true }).selectOption({ label: "Group 3 · 8:20 AM · 2 players" });
      await page.getByRole("button", { name: "Move Group 3 earlier" }).click();
      await page.getByRole("button", { name: "Move Group 2 earlier" }).click();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect
        .poll(async () => (await readSheet(stageId)).groups.map((g) => g.playerIds), { timeout: 20_000, message: "the moves were not saved" })
        .toEqual([[ids[6], ids[7], ids[3]], ids.slice(0, 3), ids.slice(4, 6)]);
      const after = await readSheet(stageId);
      expect(after.groups.map((g) => `${g.name}|${g.time}|${g.startHole}`), "the times did not stay with the slots").toEqual(before.groups.map((g) => `${g.name}|${g.time}|${g.startHole}`));
      expect(after.published, "the move unpublished the sheet").toBe(true);
      // J12 (PR 7c): the sheet was published, so the press SAYS what players were told — beside the button, not in a log.
      await expect(page.getByRole("status").filter({ hasText: "Players were already sent their times." })).toContainText(/players?’ times? changed./);

      // A card in locks its group: said on the row, and its players have no move.
      await returnCard(eventId, stageId, ids[4]);
      await open(page, stageId);
      await expect(page.getByRole("note").filter({ hasText: "Group 3 has a card in." })).toBeVisible();
      await expect(page.getByLabel(`Move ${NAMES[4]} to`, { exact: true })).toHaveCount(0);
      await expect(page.getByLabel(`Move ${NAMES[0]} to`, { exact: true }).locator("option", { hasText: "Group 3" })).toBeDisabled();
      // J12 (PR 7c): once the tournament is completed the sheet is final — said where the press was, no control drawn.
      await prisma.event.update({ where: { id: eventId }, data: { status: "completed" } });
      await open(page, stageId);
      const final = "The tournament is completed, so its tee sheets are final. An Organizer can reopen it on the dashboard.";
      await expect(page.getByRole("note").filter({ hasText: final })).toBeVisible();
      await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
      await expect(page.getByLabel(`Move ${NAMES[0]} to`, { exact: true })).toHaveCount(0);
      expect((await readSheet(stageId)).raw, "a completed tournament's sheet was written").toBe(after.raw);
      expect(errors, "the page threw").toEqual([]);
    } finally {
      await context.close();
    }
  });
});

test.describe("tee sheet moves: a league week", () => {
  const MARK = "zz-sheetmovesleague";
  let club: Club;
  let eventId = "";
  let stageId = "";
  let ids: string[] = [];
  let assistantSession = "";

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Thursday League", {
      status: "live",
      stages: [{ playedOn: addDays(dayIn(ZONE), 1) }, { playedOn: addDays(dayIn(ZONE), 8) }],
      players: 8,
      event: { attendanceMode: "opt-out" },
    });
    eventId = made.event.id;
    stageId = made.stages[0].id;
    ids = made.players.map((p) => p.id);
    await prisma.stage.update({
      where: { id: stageId },
      data: {
        teeSheetPublished: true,
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "6:30 PM", playerIds: ids.slice(0, 4) },
            { name: "Group 2", startHole: 1, time: "6:40 PM", playerIds: ids.slice(4, 6) },
          ],
        }),
      },
    });
    const assistant = await prisma.user.create({
      data: { email: `${MARK}-assistant@example.invalid`, name: "Corin Abernethy", password: "x:unusable", emailVerifiedAt: new Date() },
    });
    await prisma.account.create({ data: { eventId, name: "Corin Abernethy", email: assistant.email, role: "assistant" } });
    assistantSession = sessionOf(assistant.id);
  });
  test.afterAll(async () => {
    try {
      await dropClub(MARK);
    } finally {
      await prisma.$disconnect();
    }
  });

  test("the organizer and then an assistant move a player and a group on the week's sheet, saving once each", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    const who = [
      { role: "organizer", session: club.session },
      { role: "assistant", session: assistantSession },
    ];
    const results: string[][][] = [];
    for (const w of who) {
      const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
      await signInWith(context, baseURL!, w.session, eventId);
      try {
        const page = await context.newPage();
        watchPageErrors(page, errors, w.role);
        await open(page, stageId, page.getByRole("button", { name: "Move Group 2 earlier" }));
        const before = await readSheet(stageId);
        const mover = before.groups[0].playerIds[before.groups[0].playerIds.length - 1];
        const moverName = NAMES[ids.indexOf(mover)];
        await live(page.getByLabel(`Move ${moverName} to`, { exact: true }));
        await page.getByLabel(`Move ${moverName} to`, { exact: true }).selectOption({ index: 1 });
        await page.getByRole("button", { name: "Move Group 2 earlier" }).click();
        await expect(page.getByText("2 changes not saved yet.")).toBeVisible();
        await page.getByRole("button", { name: "Save changes" }).click();
        await expect
          .poll(async () => (await readSheet(stageId)).raw, { timeout: 20_000, message: `${w.role}: the moves were not saved` })
          .not.toBe(before.raw);
        const after = await readSheet(stageId);
        expect(after.groups.map((g) => g.time), `${w.role}: times moved with the players`).toEqual(before.groups.map((g) => g.time));
        expect(after.published, `${w.role}: the sheet was unpublished`).toBe(true);
        results.push(after.groups.map((g) => g.playerIds));
      } finally {
        await context.close();
      }
    }
    // The organizer: the fourth of Group 1 joins Group 2, and Group 2 (now of three) goes first.
    expect(results[0]).toEqual([[ids[4], ids[5], ids[3]], ids.slice(0, 3)]);
    // The assistant did the same on what the organizer left: the last of the new Group 1 (the same player) goes to the other group, which goes first — back as it began.
    expect(results[1]).toEqual([ids.slice(0, 4), ids.slice(4, 6)]);
    expect(errors, "the page threw").toEqual([]);
  });

  test("two no-shows leave a two-ball; the organizer moves the two into other groups, and the empty group is removed on Save", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    // Fresh sheet: Group 2 holds four, two of whom (ids 5 and 6) are marked out for the week.
    await prisma.stage.update({
      where: { id: stageId },
      data: {
        teeSheetPublished: true,
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "6:30 PM", playerIds: ids.slice(0, 3) },
            { name: "Group 2", startHole: 1, time: "6:40 PM", playerIds: [ids[3], ids[4], ids[5], ids[6]] },
            { name: "Group 3", startHole: 1, time: "6:50 PM", playerIds: [ids[7]] },
          ],
        }),
      },
    });
    for (const out of [ids[5], ids[6]]) {
      await prisma.roundAttendance.upsert({
        where: { stageId_playerId: { stageId, playerId: out } },
        update: { status: "out" },
        create: { eventId, stageId, playerId: out, status: "out", decidedBy: "zz-sheetmoves" },
      });
    }
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      await open(page, stageId, page.getByLabel(`Move ${NAMES[3]} to`, { exact: true }));
      // The real gaps show at once: the players marked out are not on the card.
      await expect(page.getByText(NAMES[5], { exact: false })).toHaveCount(0);
      await live(page.getByLabel(`Move ${NAMES[3]} to`, { exact: true }));
      await page.getByLabel(`Move ${NAMES[3]} to`, { exact: true }).selectOption({ label: "Group 1 · 6:30 PM · 3 players" });
      await page.getByLabel(`Move ${NAMES[4]} to`, { exact: true }).selectOption({ label: "Group 3 · 6:50 PM · 1 player" });
      await expect(page.getByText("Group 2 will be removed (no players left).")).toBeVisible();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect
        .poll(async () => (await readSheet(stageId)).groups.map((g) => g.playerIds), { timeout: 20_000, message: "the moves were not saved" })
        .toEqual([[ids[0], ids[1], ids[2], ids[3]], [ids[7], ids[4]]]);
      const after = await readSheet(stageId);
      expect(after.groups.map((g) => g.time), "the remaining groups kept their own times").toEqual(["6:30 PM", "6:50 PM"]);
      expect(after.published).toBe(true);
      expect(errors, "the page threw").toEqual([]);
    } finally {
      await context.close();
    }
  });
});

/**
 * CHANGES NOT SAVED ARE NEITHER "THE SHEET YOU SAVED" NOR "THE SHEET THEY HAVE" (29 Dec 2026). She moves a player and saves
 * nothing: the line over the groups says so, and "Publish this sheet", which would publish the stored groups and not the ones she
 * is looking at, is not there. Cancel, or Save changes, brings it back.
 */
test.describe("tee sheet moves: changes not saved", () => {
  const MARK = "zz-sheetunsaved";
  const BOX = "This shows the sheet below to every player, as it is. Publish it?";
  const DRAFT_SAVED = "Saved as a draft — this is the sheet you saved. Re-draw it to change it.";
  const OUT_SAVED = "Published to players — this is the sheet they have. Re-draw it to change it.";
  let club: Club;
  let eventId = "";
  let stageId = "";
  let ids: string[] = [];

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Autumn Medal", { status: "live", stages: [{ playedOn: addDays(dayIn(ZONE), 1) }], players: 8 });
    eventId = made.event.id;
    stageId = made.stages[0].id;
    ids = made.players.map((p) => p.id);
  });
  test.afterAll(async () => {
    try {
      await dropClub(MARK);
    } finally {
      await prisma.$disconnect();
    }
  });

  /** The secretary at the desk, on a sheet just stored: 4, 2 and 2, so Bea in Group 1 has somewhere to go. */
  async function atTheDesk(browser: Browser, baseURL: string, testInfo: TestInfo, published: boolean, run: (page: Page) => Promise<void>) {
    await prisma.stage.update({ where: { id: stageId }, data: { teeSheet: sheetOf(ids), teeSheetPublished: published } });
    const errors: string[] = [];
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL, club, eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      const move = page.getByLabel(`Move ${NAMES[3]} to`, { exact: true });
      await open(page, stageId, move);
      await live(move);
      await run(page);
      expect(errors, "the page threw").toEqual([]);
    } finally {
      await context.close();
    }
  }
  const says = (page: Page) => page.locator("p").filter({ hasText: /^\s*(Saved as a draft|Published to players) — / });
  const publishThis = (page: Page) => page.getByRole("button", { name: "Publish this sheet", exact: true });
  const moveBea = async (page: Page) => {
    await page.getByLabel(`Move ${NAMES[3]} to`, { exact: true }).selectOption({ label: "Group 3 · 8:20 AM · 2 players" });
    await expect(page.getByText("1 change not saved yet.")).toBeVisible();
  };

  test("on a draft: a move takes Publish this sheet and its open box away, and Cancel brings back the press with the box shut", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await atTheDesk(browser, baseURL!, testInfo, false, async (page) => {
      const before = await readSheet(stageId);
      await expect(says(page), "before the move").toHaveText(DRAFT_SAVED);
      await publishThis(page).click();
      await expect(page.getByText(BOX), "the box did not open").toBeVisible();

      await moveBea(page);
      // Each is said on its own, so one run names every part that is wrong.
      await expect.soft(says(page), "the line over changes not saved").toHaveText("Saved as a draft — the draw below is new and not saved. The saved sheet is unchanged until you save this one.");
      await expect.soft(page.getByText(BOX), "the box still offers to publish the sheet below, as it is").toHaveCount(0);
      await expect.soft(publishThis(page), "offered over groups it would not publish").toHaveCount(0);

      await page.getByRole("region", { name: "Move players and groups" }).getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByText("not saved yet.")).toHaveCount(0);
      await expect(publishThis(page), "the press did not come back").toBeVisible();
      await expect(page.getByText(BOX), "the box came back by itself").toHaveCount(0);
      await expect(says(page)).toHaveText(DRAFT_SAVED);
      expect(await readSheet(stageId), "something was stored or published on the way").toEqual(before);
    });
  });

  test("on a published sheet: a move says players still have the published one, and Cancel says it is the sheet they have", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await atTheDesk(browser, baseURL!, testInfo, true, async (page) => {
      const before = await readSheet(stageId);
      await expect(says(page), "before the move").toHaveText(OUT_SAVED);

      await moveBea(page);
      await expect.soft(says(page), "the line over changes not saved").toHaveText("Published to players — the draw below is new and not saved. Players still have the published sheet until you save this one.");
      await expect(publishThis(page)).toHaveCount(0);

      await page.getByRole("region", { name: "Move players and groups" }).getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByText("not saved yet.")).toHaveCount(0);
      await expect(says(page)).toHaveText(OUT_SAVED);
      expect(await readSheet(stageId), "the sheet did not stay out as it was").toEqual(before);
    });
  });

  /** The box that can stand open over a published sheet beside the move controls is a player's "Replace…": the one that publishes is a draft's. */
  test("on a published sheet with a player's Replace box open: a move says players still have the published one, and nothing offers to publish", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await atTheDesk(browser, baseURL!, testInfo, true, async (page) => {
      const before = await readSheet(stageId);
      const replace = page.getByRole("button", { name: `Replace ${NAMES[4]}`, exact: true });
      const box = page.getByRole("group", { name: `Replace ${NAMES[4]}`, exact: true });
      await expect(says(page), "before the move").toHaveText(OUT_SAVED);
      await replace.click();
      await expect(box, "the box did not open").toBeVisible();

      await moveBea(page);
      await expect.soft(says(page), "the line over changes not saved").toHaveText("Published to players — the draw below is new and not saved. Players still have the published sheet until you save this one.");
      await expect.soft(page.getByRole("button", { name: /publish/i }), "a press offers to publish the groups players already have").toHaveCount(0);
      await expect.soft(page.getByText(BOX)).toHaveCount(0);
      await expect.soft(box, "the box still offers a place on the sheet as it was before the move").toHaveCount(0);

      await page.getByRole("region", { name: "Move players and groups" }).getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByText("not saved yet.")).toHaveCount(0);
      await expect(says(page)).toHaveText(OUT_SAVED);
      await expect(replace, "Replace… did not come back, shut").toBeVisible();
      await expect(box, "the box came back by itself").toHaveCount(0);
      expect(await readSheet(stageId), "the sheet did not stay out as it was").toEqual(before);
    });
  });

  test("the way through: a move, Save changes, then Publish this sheet: the sheet players have holds the move", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await atTheDesk(browser, baseURL!, testInfo, false, async (page) => {
      await moveBea(page);
      await page.getByRole("button", { name: "Save changes" }).click();
      const moved = [ids.slice(0, 3), ids.slice(4, 6), [ids[6], ids[7], ids[3]]];
      await expect.poll(async () => (await readSheet(stageId)).groups.map((g) => g.playerIds), { timeout: 20_000, message: "the move was not saved" }).toEqual(moved);
      await expect(page.getByText("not saved yet.")).toHaveCount(0);
      await expect(says(page)).toHaveText(DRAFT_SAVED);
      expect((await readSheet(stageId)).published, "saving published it").toBe(false);

      await publishThis(page).click();
      await page.getByRole("button", { name: "Publish the tee sheet", exact: true }).click();
      await expect(says(page)).toHaveText(OUT_SAVED, { timeout: 20_000 });
      const after = await readSheet(stageId);
      expect({ published: after.published, groups: after.groups.map((g) => g.playerIds) }).toEqual({ published: true, groups: moved });
    });
  });
});

/**
 * MOVES NOT SAVED BELONG TO THEIR OWN ROUND (30 Dec 2026). "Tee times & draw" in the menu opens the next round nobody has started WITHOUT
 * loading the page again; a move waiting on Round 2's sheet stood over Round 1's, and Save changes stored it there. Never by the round
 * links above the sheet: they load the page afresh, and would pass with the fault in.
 *
 * Round 1 goes out in the morning in the order they entered, Round 2 in the afternoon the other way round, so every group on the
 * screen says whose it is.
 */
test.describe("tee sheet moves: another round opened over changes not saved", () => {
  const MARK = "zz-sheetrounds";
  let club: Club;
  let round1 = "";
  let round2 = "";
  let eventId = "";
  let ids: string[] = [];

  test.beforeAll(async () => {
    await dropClub(MARK);
    club = await makeClub(MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Two Day Medal", { status: "live", stages: [1, 2].map((n) => ({ playedOn: addDays(dayIn(ZONE), n) })), players: 8 });
    eventId = made.event.id;
    [round1, round2] = made.stages.map((s) => s.id);
    ids = made.players.map((p) => p.id);
  });
  test.afterAll(async () => {
    try {
      await dropClub(MARK);
    } finally {
      await prisma.$disconnect();
    }
  });

  /** The players named, in place of their ids. */
  const named = (groups: string[][]) => groups.map((g) => g.map((id) => NAMES[ids.indexOf(id)]));
  const storedIn = async (round: string) => named((await readSheet(round)).groups.map((g) => g.playerIds));
  const both = async () => [await readSheet(round1), await readSheet(round2)];
  /** Who is in each group on the screen, read off the "Move … to" beside each player. */
  const onScreen = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll('[id^="group-"]')].map((g) =>
        [...g.querySelectorAll("select")].flatMap((s) => /^Move (.+) to$/.exec(s.getAttribute("aria-label") ?? "")?.[1] ?? []),
      ),
    );
  /** The player is moved to Group 2 or 3, and that is the one change waiting. */
  const moveTo = async (page: Page, who: number, group: number) => {
    await page.getByLabel(`Move ${NAMES[who]} to`, { exact: true }).selectOption(String(group - 1));
    await expect.soft(page.getByText(/\d+ changes? not saved yet\./)).toHaveText("1 change not saved yet.");
  };
  /** "Tee times & draw", as she presses it: the sidebar, the drawer behind the menu, or the tab at the foot. */
  async function byTheMenu(page: Page) {
    const tab = tabTo(page, "/foursomes");
    if (await tab.isVisible()) await tab.click();
    else await (await openMenu(page)).getByRole("link", { name: "Tee times & draw", exact: true }).click();
  }
  /** The round whose first group goes out at this time is the one on the screen. */
  const roundDrawn = (page: Page, time: string) => expect(page.locator("#group-1"), "the other round did not open").toContainText(`Hole 1 · ${time}`, { timeout: 30_000 });

  /** The secretary, on Round 2's sheet, with both sheets just stored. */
  async function onRound2(browser: Browser, baseURL: string, testInfo: TestInfo, run: (page: Page) => Promise<void>) {
    const afternoon = JSON.parse(sheetOf([...ids].reverse()));
    afternoon.groups.forEach((g: { time: string }, i: number) => (g.time = `1:${i}0 PM`));
    await prisma.stage.update({ where: { id: round1 }, data: { teeSheet: sheetOf(ids), teeSheetPublished: false } });
    await prisma.stage.update({ where: { id: round2 }, data: { teeSheet: JSON.stringify(afternoon), teeSheetPublished: false } });
    const errors: string[] = [];
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL, club, eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      const move = page.getByLabel(`Move ${NAMES[4]} to`, { exact: true });
      await open(page, round2, move);
      await live(move);
      await roundDrawn(page, "1:00 PM");
      // A page loaded afresh has dropped the moves whatever the app does: this one must be the same page all through.
      await page.evaluate(() => void ((window as unknown as { zzSamePage?: boolean }).zzSamePage = true));
      await run(page);
      expect(await page.evaluate(() => (window as unknown as { zzSamePage?: boolean }).zzSamePage === true), "the page was loaded afresh on the way").toBe(true);
      expect(errors, "the page threw").toEqual([]);
    } finally {
      await context.close();
    }
  }

  const ROUND_1_GROUPS = () => named([ids.slice(0, 4), ids.slice(4, 6), ids.slice(6, 8)]);
  /** On Round 1's sheet Bea goes to Group 3 and Save changes is pressed: Round 1 holds that move and no other, and Round 2 is as it was. */
  async function savesBeaOnRound1(page: Page, round2Was: Awaited<ReturnType<typeof readSheet>>) {
    await moveTo(page, 3, 3);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect
      .poll(() => storedIn(round1), { timeout: 20_000, message: "Round 1 does not hold her one move and no other" })
      .toEqual(named([ids.slice(0, 3), ids.slice(4, 6), [ids[6], ids[7], ids[3]]]));
    expect(await readSheet(round2), "a move saved on Round 1 changed Round 2").toEqual(round2Was);
  }

  test("with nothing waiting on Round 2, Tee times & draw in the menu opens Round 1 with its own groups, and a move saved there changes Round 1 only", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await onRound2(browser, baseURL!, testInfo, async (page) => {
      const before = await both();
      await byTheMenu(page);
      await roundDrawn(page, "8:00 AM");
      expect(await onScreen(page), "Round 1's groups").toEqual(ROUND_1_GROUPS());
      await savesBeaOnRound1(page, before[1]);
    });
  });

  test("a move waiting on Round 2, then Tee times & draw in the menu: Round 1 opens with its own groups, and a move saved there changes Round 1 only", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await onRound2(browser, baseURL!, testInfo, async (page) => {
      const before = await both();
      await moveTo(page, 4, 3);

      await byTheMenu(page);
      await roundDrawn(page, "8:00 AM");
      // Each is said on its own, so one run names all that came along.
      await expect.soft(page.getByText("not saved yet."), "Round 2's move is waiting on Round 1's sheet").toHaveCount(0);
      expect.soft(await onScreen(page), "Round 1's groups").toEqual(ROUND_1_GROUPS());
      expect(await both(), "opening Round 1 stored something").toEqual(before);

      await savesBeaOnRound1(page, before[1]);
    });
  });
});

/**
 * @redesign: MOVING ON A SAVED SHEET, ON THE REDESIGNED SCREEN (R9a). The move controls are part of the
 * groups in the DRAW section: the region that says nothing is saved until Save changes, and a "Move [name]
 * to…" list beside each player. Read from the fixture: a published Round 1 tomorrow.
 * Service workers blocked. Memory: one browser context and one page, about 150 MB.
 */
test.describe("@redesign moving a player on Tee times & draw", () => {
  const REDESIGN_MARK = "zz-rd-moves";
  let day: TeeTimesDay;
  test.beforeAll(async () => {
    day = await seedTeeTimesDay(REDESIGN_MARK);
  });
  test.afterAll(async () => {
    await dropTeeTimesDay(REDESIGN_MARK);
  });

  test("a saved sheet offers the move controls inside the draw section", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen) => {
      await screen.open(day.round1);
      await expect(screen.section("draw").getByRole("region", { name: "Move players and groups" })).toBeVisible();
      await screen.openGroup("Group 1");
      await expect(screen.section("draw").getByLabel(`Move ${day.placed[0].name} to`)).toBeVisible();
    });
  });

  test("a move is drafted, saved once, and the screen stays Tee times & draw", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen, page) => {
      await screen.open(day.round1);
      const mover = day.placed[3]; // the fourth of Group 1's four; Group 2 holds two (read from the fixture)
      await screen.openGroup("Group 1");
      await live(screen.section("draw").getByLabel(`Move ${mover.name} to`, { exact: true }));
      await screen.section("draw").getByLabel(`Move ${mover.name} to`, { exact: true }).selectOption({ label: "Group 2 · 8:10 AM · 2 players" });
      await expect(page.getByText("1 change not saved yet.")).toBeVisible();
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect
        .poll(async () => {
            const row = await prisma.stage.findUnique({ where: { id: day.round1 }, select: { teeSheet: true } });
            const groups = (JSON.parse(row?.teeSheet || "{}").groups ?? []) as { playerIds: string[] }[];
            return groups[1]?.playerIds ?? [];
          }, { timeout: 20_000, message: "the move was not saved" })
        .toContain(mover.id);
      await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
      await expect(page).toHaveURL(/stepper=1/);
      // Look again, as the secretary would: nothing is left unsaved, and Group 2 now holds three (it held two).
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
      await expect(page.getByText("not saved yet.")).toHaveCount(0);
      await screen.openGroup("Group 1");
      await expect(
        screen.section("draw").getByLabel(`Move ${day.placed[0].name} to`, { exact: true }).locator("option", { hasText: "Group 2 · 8:10 AM · 3 players" }),
        "the move was not kept",
      ).toHaveCount(1);
    });
  });
});
