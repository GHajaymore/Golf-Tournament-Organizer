import { test, expect, type Page } from "./coverage";
import { seedTeeTimesDay, dropTeeTimesDay, withTeeTimes, type TeeTimesDay } from "./console/teeTimes";
import { prisma, makeClub, dropClub, makeEvent, returnCard, sessionOf, signInWith, signIn, addDays, dayIn, NAMES, type Club } from "./rounds-fixture";
import { watchPageErrors } from "./page-errors";

/**
 * "REPLACE …" ON A TEE-SHEET SLOT — a no-show, a last-minute cancellation (B43).
 *
 * Pressed as the people who would: the ORGANIZER replaces a player with a member of the field who is not
 * playing that week, and an ASSISTANT replaces another with a GUEST typed in with no handicap. The week's
 * sheet is the round's own, in an opt-out league, a day ahead (so no group has teed off whatever the hour,
 * on the club's UTC clock). Read back from the database: the stored sheet has one name changed and the
 * times, the other groups and the published state are as they were; the absentee is marked out "replaced
 * by" and the sub in; the guest is a guest entry with the typed index (the round is net, so a blank is refused).
 *
 *   organizer  → "Replace…" opens a panel beside the name; somebody already in a group is listed greyed
 *                with the reason; a member is chosen; the confirm states in one sentence what will happen;
 *                the answer is said on the screen
 *   assistant  → the same press with "A guest (not a member)…", "Type the handicap the committee gives…" (net round)
 *   a card in  → the group with a card in draws no Replace at all
 *
 * Fixture facts are read from the fixture. Service workers blocked (a save spec's rule on WebKit).
 * Memory: one browser context and one page each, about 150 MB.
 */

const ZONE = "UTC";
const MARK = "zz-sheetreplace";

type Saved = Array<{ name: string; time: string; startHole: number; playerIds: string[] }>;
const readSheet = async (stageId: string) => {
  const s = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true, teeSheetPublished: true } });
  return { groups: (JSON.parse(s?.teeSheet || "{}").groups ?? []) as Saved, published: s?.teeSheetPublished ?? false };
};

async function open(page: Page, stageId: string, ready?: ReturnType<Page["locator"]>) {
  await page.goto(`/foursomes?round=${stageId}&bust=${Date.now()}`);
  await expect(page.getByRole("heading", { name: "Tee times & draw", exact: true }).first()).toBeVisible();
  if (ready) await expect(ready, "the tee sheet has not drawn the control the next step uses").toBeVisible({ timeout: 20_000 });
}

test.describe("tee sheet replace: a league week", () => {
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
      stages: [{ playedOn: addDays(dayIn(ZONE), 1) }],
      players: 8,
      event: { attendanceMode: "opt-out" },
    });
    eventId = made.event.id;
    stageId = made.stages[0].id;
    ids = made.players.map((p) => p.id);
    // Six on the sheet in two groups; two more are in the field and on no group (free to step in).
    await prisma.stage.update({
      where: { id: stageId },
      data: {
        teeSheetPublished: true,
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "6:30 PM", playerIds: ids.slice(0, 3) },
            { name: "Group 2", startHole: 1, time: "6:40 PM", playerIds: ids.slice(3, 6) },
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

  test("the organizer replaces a player with a member, and an assistant with a guest with a typed index", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    const before = await readSheet(stageId);

    // 1. The ORGANIZER: Ffion out, the first free member in.
    {
      const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
      await signIn(context, baseURL!, club, eventId);
      try {
        const page = await context.newPage();
        watchPageErrors(page, errors, "organizer");
        await open(page, stageId, page.getByRole("button", { name: `Replace ${NAMES[0]}`, exact: true }));
        await page.getByRole("button", { name: `Replace ${NAMES[0]}`, exact: true }).click();
        const picker = page.getByLabel(`Who replaces ${NAMES[0]}`, { exact: true });
        // Somebody already playing is listed, greyed, with the reason.
        const busy = picker.locator("option", { hasText: NAMES[3] });
        // An <option> has no ARIA disabled state Playwright reads, so read the real attribute the page sets
        // (not toHaveJSProperty: that reads in the main world, and Firefox 159 crashes on a second world's
        // read of a named element; firefox-two-worlds.ts; tripwire at Playwright 1.66).
        await expect(busy).toHaveAttribute("disabled", "");
        await expect(busy).toContainText("Already in Group 2.");
        await picker.selectOption({ value: ids[6] });
        await expect(page.getByText(`${NAMES[6]} takes ${NAMES[0]}’s place in Group 1, 6:30 PM`, { exact: false })).toBeVisible();
        await page.getByRole("button", { name: `Replace ${NAMES[0]}`, exact: true }).click();
        await expect(page.getByRole("status").filter({ hasText: `${NAMES[6]} is in Group 1, 6:30 PM, in place of ${NAMES[0]}.` })).toBeVisible({ timeout: 20_000 });
      } finally {
        await context.close();
      }
      const after = await readSheet(stageId);
      expect(after.groups.map((g) => g.playerIds), "one name changed, in place").toEqual([[ids[6], ids[1], ids[2]], ids.slice(3, 6)]);
      expect(after.groups.map((g) => `${g.name}|${g.time}|${g.startHole}`)).toEqual(before.groups.map((g) => `${g.name}|${g.time}|${g.startHole}`));
      expect(after.published, "the replacement unpublished the sheet").toBe(true);
      const out = await prisma.roundAttendance.findUnique({ where: { stageId_playerId: { stageId, playerId: ids[0] } } });
      expect(out?.status).toBe("out");
      expect(out?.decidedBy).toContain(`replaced by ${NAMES[6]}`);
      expect((await prisma.roundAttendance.findUnique({ where: { stageId_playerId: { stageId, playerId: ids[6] } } }))?.status).toBe("in");
      expect(await prisma.player.findUnique({ where: { id: ids[0] } }), "the absentee's row was deleted").not.toBeNull();
      const line = await prisma.auditLog.findFirst({ where: { eventId, action: "replaced" } });
      expect(line?.detail).toContain(`Replaced ${NAMES[0]} with ${NAMES[6]}`);
    }

    // 2. An ASSISTANT: Mirela out, a guest in with no handicap typed.
    {
      const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
      await signInWith(context, baseURL!, assistantSession, eventId);
      try {
        const page = await context.newPage();
        watchPageErrors(page, errors, "assistant");
        await open(page, stageId, page.getByRole("button", { name: `Replace ${NAMES[5]}`, exact: true }));
        await page.getByRole("button", { name: `Replace ${NAMES[5]}`, exact: true }).click();
        await page.getByLabel(`Who replaces ${NAMES[5]}`, { exact: true }).selectOption({ label: "A guest (not a member)…" });
        await expect(page.getByText("this round is scored net.", { exact: false })).toBeVisible();
        await page.getByLabel(/Guest.s name/).fill("Hollis Verity");
        // A round scored net takes a guest only with a figure: the button waits for it.
        await expect(page.getByRole("button", { name: `Replace ${NAMES[5]}`, exact: true })).toBeDisabled();
        await page.getByLabel("Handicap index").fill("14.2");
        await page.getByLabel(`Why ${NAMES[5]} is replaced`, { exact: true }).selectOption({ label: "Cancelled" });
        await expect(page.getByText("playing off 14.2", { exact: false })).toBeVisible();
        await page.getByRole("button", { name: `Replace ${NAMES[5]}`, exact: true }).click();
        await expect(page.getByRole("status").filter({ hasText: "Hollis Verity is in Group 2, 6:40 PM" })).toBeVisible({ timeout: 20_000 });
      } finally {
        await context.close();
      }
      const guest = await prisma.player.findFirst({ where: { eventId, name: "Hollis Verity" } });
      expect(guest, "no guest entry").not.toBeNull();
      expect(guest).toMatchObject({ standing: "guest", handicapSource: "manual", handicap: 14.2, email: "", status: "confirmed" });
      expect((await readSheet(stageId)).groups[1].playerIds).toEqual([ids[3], ids[4], guest!.id]);
      const line = await prisma.auditLog.findFirst({ where: { eventId, action: "replaced", detail: { contains: "Hollis Verity" } } });
      expect(line?.actor).toBe("Corin Abernethy");
      expect(line?.detail).toContain("reason cancelled, handicap used 14.2");
    }

    // 3. A card in Group 2: it has started, so its players draw no Replace.
    await returnCard(eventId, stageId, ids[4]);
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");
      await open(page, stageId);
      await expect(page.getByRole("note").filter({ hasText: "Group 2 has a card in." })).toBeVisible();
      await expect(page.getByRole("button", { name: `Replace ${NAMES[4]}`, exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: `Replace ${NAMES[1]}`, exact: true })).toBeVisible();
    } finally {
      await context.close();
    }
    expect(errors, "the page threw").toEqual([]);
  });
});

/**
 * A GUEST WHO WOULD JOIN A NET SIDE GAME IN A GROSS ROUND (B59 N1). The round is scored GROSS and holds an OPT-OUT
 * low-net game offered to Group 1 only. A guest made now joins the field, and an opt-out game holds everybody it is
 * offered to who has not said otherwise, so a guest stepping into Group 1 is in the game, priced net, and has no
 * index: the strokes are the Committee's (Rules of Golf 3.3b(4)). The organizer is told so where they type, the
 * button waits for a figure, and with one the guest is taken. CONTROL: the same press in Group 2, which the game is
 * not offered to, says "Leave blank: they play gross only." and takes the blank — true there.
 * Fixture facts read from the fixture. Service workers blocked. Memory: one browser context and one page, about 150 MB.
 */
test.describe("tee sheet replace: a guest and a net side game in a gross round", () => {
  const LOWNET_MARK = "zz-lownetreplace";
  let club: Club;
  let eventId = "";
  let stageId = "";
  let ids: string[] = [];

  test.beforeAll(async () => {
    await dropClub(LOWNET_MARK);
    club = await makeClub(LOWNET_MARK, { timeZone: ZONE });
    const made = await makeEvent(club, "Saturday Medal", {
      status: "live",
      stages: [{ playedOn: addDays(dayIn(ZONE), 1), scoringBasis: "gross" }],
      players: 4,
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
            { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ids.slice(0, 2) },
            { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ids.slice(2, 4) },
          ],
        }),
      },
    });
    await prisma.sideGame.create({ data: { eventId, stageId, kind: "low-net", entryMode: "opt-out", buyInCents: 500, groupKey: "Group 1" } });
  });
  test.afterAll(async () => {
    await dropClub(LOWNET_MARK);
  });

  test("a guest with no handicap stepping into the low-net group is asked for the committee's figure; the other group takes a blank", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    // The fixture's facts, read, not assumed: the round is gross and the game is opt-out low net for Group 1.
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).scoringBasis).toBe("gross");
    expect(await prisma.sideGame.findFirst({ where: { stageId }, select: { kind: true, entryMode: true, groupKey: true } })).toEqual({ kind: "low-net", entryMode: "opt-out", groupKey: "Group 1" });
    const [inGame, inGroup2] = await Promise.all([ids[0], ids[2]].map((id) => prisma.player.findUniqueOrThrow({ where: { id }, select: { name: true } })));

    const context = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    await signIn(context, baseURL!, club, eventId);
    try {
      const page = await context.newPage();
      watchPageErrors(page, errors, "organizer");

      // 1. Group 1: the guest would join the low-net game. Told where they type; the button waits.
      await open(page, stageId, page.getByRole("button", { name: `Replace ${inGame.name}`, exact: true }));
      await page.getByRole("button", { name: `Replace ${inGame.name}`, exact: true }).click();
      const panel = page.getByRole("group", { name: `Replace ${inGame.name}`, exact: true });
      await panel.getByLabel(`Who replaces ${inGame.name}`, { exact: true }).selectOption({ label: "A guest (not a member)…" });
      await panel.getByLabel(/Guest.s name/).fill("Peregrine Ashdown");
      const asked = panel.getByText("Type the handicap the committee gives Peregrine Ashdown — they would join a net side game in this round.", { exact: true });
      await expect(asked).toBeVisible();
      await expect(asked, "the reason is said where the organizer types, on screen").toBeInViewport();
      await expect(panel.getByText("gross only", { exact: false }), "a guest in a net game was told gross only").toHaveCount(0);
      await expect(panel.getByRole("button", { name: `Replace ${inGame.name}`, exact: true })).toBeDisabled();
      // With the committee's figure the guest is taken.
      await panel.getByLabel("Handicap index").fill("16.2");
      await expect(panel.getByText("playing off 16.2", { exact: false })).toBeVisible();
      await panel.getByRole("button", { name: `Replace ${inGame.name}`, exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "Peregrine Ashdown is in Group 1, 8:00 AM" })).toBeVisible({ timeout: 20_000 });

      // 2. CONTROL — Group 2 is not offered the game: a blank is gross only, and the press is open.
      await open(page, stageId, page.getByRole("button", { name: `Replace ${inGroup2.name}`, exact: true }));
      await page.getByRole("button", { name: `Replace ${inGroup2.name}`, exact: true }).click();
      const control = page.getByRole("group", { name: `Replace ${inGroup2.name}`, exact: true });
      await control.getByLabel(`Who replaces ${inGroup2.name}`, { exact: true }).selectOption({ label: "A guest (not a member)…" });
      await control.getByLabel(/Guest.s name/).fill("Linnea Greaves");
      await expect(control.getByText("Leave blank: they play gross only.", { exact: true })).toBeVisible();
      await expect(control.getByText("net side game", { exact: false })).toHaveCount(0);
      await expect(control.getByRole("button", { name: `Replace ${inGroup2.name}`, exact: true })).toBeEnabled();
      await control.getByRole("button", { name: `Replace ${inGroup2.name}`, exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "Linnea Greaves is in Group 2, 8:10 AM" })).toBeVisible({ timeout: 20_000 });
    } finally {
      await context.close();
    }
    const guests = await prisma.player.findMany({ where: { eventId, standing: "guest" }, select: { name: true, handicapSource: true, handicap: true }, orderBy: { name: "asc" } });
    expect(guests).toEqual([
      { name: "Linnea Greaves", handicapSource: "none", handicap: 0 },
      { name: "Peregrine Ashdown", handicapSource: "manual", handicap: 16.2 },
    ]);
    expect(errors, "the page threw").toEqual([]);
  });
});

/**
 * @redesign: REPLACING A PLAYER, ON THE REDESIGNED SCREEN (R9a). "Replace…" is drawn beside each player of a
 * group that has not started, in the DRAW section. Read from the fixture: a published Round 1 tomorrow.
 * Service workers blocked. Memory: one browser context and one page, about 150 MB.
 */
test.describe("@redesign replacing a player on Tee times & draw", () => {
  const REDESIGN_MARK = "zz-rd-replace";
  let day: TeeTimesDay;
  test.beforeAll(async () => {
    day = await seedTeeTimesDay(REDESIGN_MARK);
  });
  test.afterAll(async () => {
    await dropTeeTimesDay(REDESIGN_MARK);
  });

  test("a player in a group that has not started can be replaced from the draw section", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen) => {
      await screen.open(day.round1);
      await expect(screen.section("draw").getByRole("button", { name: `Replace ${day.placed[0].name}` })).toBeVisible();
    });
  });

  test("a player is replaced by the member in no group, and the draw still shows the swap when the screen is opened again", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    await withTeeTimes(browser, baseURL!, testInfo, day, async (screen, page) => {
      const out = day.placed[0];
      const sub = day.unplaced;
      await screen.open(day.round1);
      const draw = screen.section("draw");
      await draw.getByRole("button", { name: `Replace ${out.name}`, exact: true }).click();
      await draw.getByLabel(`Who replaces ${out.name}`, { exact: true }).selectOption({ value: sub.id });
      await draw.getByRole("button", { name: `Replace ${out.name}`, exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: `${sub.name} is in Group 1, 8:00 AM, in place of ${out.name}.` })).toBeVisible({ timeout: 20_000 });
      // Look again, as the secretary would: the substitute holds the slot, and the absentee has no Replace left to press.
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
      await expect(screen.section("draw")).toContainText(sub.name);
      await expect(screen.section("draw").getByRole("button", { name: `Replace ${sub.name}`, exact: true }), "the swap was not kept").toBeVisible();
      await expect(screen.section("draw").getByRole("button", { name: `Replace ${out.name}`, exact: true })).toHaveCount(0);
    });
  });
});
